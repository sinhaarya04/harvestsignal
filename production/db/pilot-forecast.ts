import { median, shiftDate } from '../lib/intelligence/domain.ts';
import { pilotPriceArchive } from '../lib/intelligence/price-archive.ts';
import type { Region } from '../lib/intelligence/types';

const prefix = 'pilot-forecast-v1/';
const issued = 'shadow-issued';
const scored = 'shadow-outcome';
const skipped = 'shadow-skip';
const resources = new Set(['35985678-0d79-46b4-9ed6-6f13308a1d24','9ef84268-d588-465a-a308-a864a43d0070']);
const targetDefinition = 'Median of the reported daily Super Ponni FAQ paddy modal prices (INR/quintal) for the named market, Monday–Sunday IST. Requires three distinct target-week dates recorded before midnight IST following a further seven reporting days.';
type Price = {id:string; date:string; price:number; source:string; ingested_at:string};
type Quote = {date:string; price:number; source:string; ingestedAt:string};
type Prediction = {targetStart:string; targetEnd:string; closesAt:string; issuedAt:string; prediction:number; input:Quote};
type Outcome = {scoredAt:string; result:'scored'|'insufficient_outcome'; median:number|null; absoluteError:number|null; observations:Quote[]};
type Stored = {scope:string; provider:string; payload:string};
type Entry = Prediction & {outcome:Outcome|null};

export function targetWeek(asOf:string) {
  const day = new Date(Date.parse(asOf) + 330*60000).toISOString().slice(0,10);
  const offset = (new Date(day).getUTCDay()+6)%7;
  const targetStart = shiftDate(day,7-offset);
  return {day, targetStart, targetEnd:shiftDate(targetStart,6),
    closesAt:new Date(shiftDate(targetStart,14)+'T00:00:00+05:30').toISOString()};
}

// A free-form CSV citation cannot establish grade or units. The two supported receipts
// come from the validated bundled archive and the exact-series mandi collector.
function eligibleQuote(row:Price, region:Region, archive:Map<string,{price:number;source:string}>):Quote|null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !Number.isFinite(Date.parse(row.date)) ||
      new Date(row.date).toISOString().slice(0,10)!==row.date || !Number.isFinite(row.price) || row.price<=0 ||
      !Number.isFinite(Date.parse(row.ingested_at)) || new Date(row.ingested_at).toISOString()!==row.ingested_at) return null;
  const bundled = archive.get(row.date);
  if (!bundled || row.price!==bundled.price || row.source!==bundled.source) {
    if (!/^[a-f0-9-]{36}:/i.test(row.id) || row.id.slice(37)!==row.date) return null;
    let evidence;
    try {evidence=JSON.parse(row.source);} catch {return null;}
    if (evidence?.provider!=='mandi-watch' || evidence.state!=='Bihar' || evidence.district!==region.district ||
      evidence.market!==region.name || evidence.commodity!==region.commodity || evidence.variety!==region.variety ||
      evidence.grade!=='FAQ' || evidence.unit!=='INR/quintal' || evidence.date!==row.date ||
      evidence.modal_price!==row.price || !(evidence.min_price>0 && evidence.min_price<=row.price && evidence.max_price>=row.price) ||
      !resources.has(evidence.resource) || evidence.source_url!=='https://api.data.gov.in/resource/'+evidence.resource ||
      !/^[a-f0-9]{64}$/i.test(evidence.source_file_sha256) ||
      !Number.isSafeInteger(evidence.source_record_index) || evidence.source_record_index<0) return null;
  }
  return {date:row.date,price:row.price,source:row.source,ingestedAt:row.ingested_at};
}

function entriesFrom(rows:Stored[]):Entry[] {
  const outcomes=new Map(rows.filter(r=>r.provider===scored).map(r=>[r.scope,JSON.parse(r.payload) as Outcome]));
  return rows.filter(r=>r.provider===issued).map(r=>({...JSON.parse(r.payload) as Prediction,outcome:outcomes.get(r.scope)??null}));
}

export async function pilotForecast(database:D1Database, region:Region, commit:boolean) {
  const series=pilotPriceArchive(region);
  if (!series) throw Error('Pilot series unavailable');
  const archive=new Map(series.rows.map(r=>[r.date,r]));
  const clock=await database.prepare("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now') AS stamp").first<{stamp:string}>();
  if (!clock) throw Error('Database clock unavailable');
  const asOf=clock.stamp, nextTarget=targetWeek(asOf);
  const historyQuery=()=>database.prepare('SELECT scope,provider,payload FROM snapshots WHERE region_id=? AND scope GLOB ? AND provider IN (?,?) ORDER BY scope DESC')
    .bind(region.id,prefix+'*',issued,scored).all<Stored>();
  let history=entriesFrom((await historyQuery()).results);
  const due=history.filter(r=>!r.outcome && r.closesAt<=asOf);
  const earliest=due.reduce((min,f)=>f.targetStart<min?f.targetStart:min,shiftDate(nextTarget.day,-6));
  const conflictRow=await database.prepare("SELECT payload FROM snapshots WHERE region_id=? AND provider='mandi-watch' AND scope=? AND fetched_at<=?")
    .bind(region.id,'Bihar/Sheikhpura/Paddy(Common)/Super Ponni/FAQ/INR-per-quintal',asOf).first<{payload:string}>();
  const conflicts=new Set<string>(conflictRow?JSON.parse(conflictRow.payload).conflicts:[]);
  const quotes:Quote[]=[];
  // Seek older pages only when needed to settle an issued week or identify the latest verified price.
  let before=shiftDate(nextTarget.day,1);
  while (true) {
    const {results}=await database.prepare('SELECT id,date,price,source,ingested_at FROM market_prices WHERE region_id=? AND commodity=? AND variety=? AND date<? AND ingested_at<=? ORDER BY date DESC LIMIT 100')
      .bind(region.id,region.commodity,region.variety,before,asOf).all<Price>();
    for (const row of results) {
      const quote=eligibleQuote(row,region,archive);
      if (quote && !conflicts.has(quote.date)) quotes.push(quote);
    }
    if (results.length<100) break;
    before=results[results.length-1].date;
    if (before<=earliest && quotes.length) break;
  }
  const latestVerified=quotes[0]??null;
  const existing=history.find(row=>row.targetStart===nextTarget.targetStart);
  let status=existing?'already_issued':!latestVerified?'no_verified_price':
    latestVerified.date<shiftDate(nextTarget.day,-6)?'stale_price':'eligible';
  const statements:D1PreparedStatement[]=[];
  const insert=(key:string,provider:string,value:unknown)=>database.prepare(
    'INSERT INTO snapshots(id,region_id,scope,provider,payload,fetched_at) VALUES (?,?,?,?,?,?) ON CONFLICT(region_id,scope,provider) DO NOTHING'
  ).bind(crypto.randomUUID(),region.id,prefix+key,provider,JSON.stringify(value),asOf);
  if (commit) {
    if (status==='eligible' && latestVerified) {
      // Enforce the issuance deadline at write time, including a slow request crossing IST midnight.
      const payload:Prediction={targetStart:nextTarget.targetStart,targetEnd:nextTarget.targetEnd,closesAt:nextTarget.closesAt,
        issuedAt:asOf,prediction:latestVerified.price,input:latestVerified};
      statements.push(database.prepare(`INSERT INTO snapshots(id,region_id,scope,provider,payload,fetched_at)
        SELECT ?,?,?,?,json_set(?, '$.issuedAt',strftime('%Y-%m-%dT%H:%M:%fZ','now')),strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE date('now','+330 minutes')=? ON CONFLICT(region_id,scope,provider) DO NOTHING`)
        .bind(crypto.randomUUID(),region.id,prefix+nextTarget.targetStart,issued,JSON.stringify(payload),nextTarget.day));
    } else if (!existing) {
      statements.push(insert('check/'+nextTarget.day,skipped,{asOf,status,targetStart:nextTarget.targetStart,latestVerified}));
    }
    for (const f of due) {
      const observations=quotes.filter(q=>q.date>=f.targetStart && q.date<=f.targetEnd && q.ingestedAt<f.closesAt);
      const actual=observations.length>=3?median(observations.map(q=>q.price)):null;
      const outcome:Outcome={scoredAt:asOf,result:actual===null?'insufficient_outcome':'scored',median:actual,
        absoluteError:actual===null?null:Math.abs(f.prediction-actual),observations};
      statements.push(insert(f.targetStart,scored,outcome));
    }
    if (statements.length) {
      const results=await database.batch(statements);
      history=entriesFrom((await historyQuery()).results);
      if (status==='eligible') {
        if (!history.some(f=>f.targetStart===nextTarget.targetStart)) throw Error('Pilot calendar rolled over; retry');
        status=results[0].meta.changes?'issued':'already_issued';
      }
    }
  }
  const reason:Record<string,string>={issued:'Prospective benchmark saved.',already_issued:'This target already has an immutable benchmark.',
    eligible:'A fresh, verified exact-series modal price is available.',no_verified_price:'No eligible verified daily quote is stored.',
    stale_price:'The last verified price falls outside the seven most recent IST dates.'};
  return {region:region.id,market:region.name,asOf,timezone:'Asia/Kolkata',method:'Last verified modal price; private shadow benchmark',
    targetDefinition,nextTarget,status,reason:reason[status],latestVerified,history:history.slice(0,26)};
}
