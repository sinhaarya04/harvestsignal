import { env } from 'cloudflare:workers';
import { ACTIVE_REGION_IDS, aggregateWeeks, DAY, DEFAULT_REGIONS, scopeFor, today } from '@/lib/intelligence/domain';
import { pilotPriceArchive } from '@/lib/intelligence/price-archive';
import type { Bundle, DailyPrice, EarthEngineMonthly, Forecast, Provider, Region, Run } from '@/lib/intelligence/types';
import { processedSentinel } from '@/lib/intelligence/processed';
import publicHistory from '@/data/public-history.json';
import earthEngineHistory from '@/data/earth-engine-history.json';
import { snapshotUpsert } from './snapshot-sql';
import { weatherCaptureInsert } from './weather-vintage';
export function db(){if(!env.DB)throw new Error('Database binding DB is missing.');return env.DB;}
export function runtimeSecrets(){return env as unknown as Record<string,string|undefined>;}
export async function getRegions():Promise<Region[]> {
  await db().batch(DEFAULT_REGIONS.map(r=>db().prepare('INSERT OR IGNORE INTO regions (id,name,district,latitude,longitude,radius_km,commodity,variety,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').bind(r.id,r.name,r.district,r.latitude,r.longitude,r.radius_km,r.commodity,r.variety,new Date().toISOString())));
  return (await db().prepare('SELECT * FROM regions ORDER BY id').all<Region>()).results.map(r=>({...r,study_role:ACTIVE_REGION_IDS.includes(r.id)?'active' as const:'previous' as const})).sort((a,b)=>Number(b.study_role==='active')-Number(a.study_role==='active')||a.name.localeCompare(b.name));
}
export async function getRegion(id:string){const regions=await getRegions();const region=regions.find(r=>r.id===id);if(!region)throw new Error('Unknown study area.');return region;}
export async function getBundle(id:string):Promise<Bundle> {
  const regions=await getRegions(),region=regions.find(r=>r.id===id);if(!region)throw new Error('Unknown study area.');
  await bootstrapPublicHistory(region);
  const priceArchive=pilotPriceArchive(region);
  if(priceArchive)await bootstrapPrices(region,priceArchive.rows);
  const [snaps,priceRows,runs,forecast]=await Promise.all([
    db().prepare('SELECT provider,payload FROM snapshots WHERE region_id=? AND scope=?').bind(id,scopeFor(region)).all<{provider:string;payload:string}>(),
    db().prepare('SELECT date,price,source,ingested_at FROM market_prices WHERE region_id=? AND commodity=? AND variety=? ORDER BY date').bind(id,region.commodity,region.variety).all<DailyPrice>(),
    db().prepare('SELECT * FROM ingestion_runs WHERE region_id=? ORDER BY created_at DESC LIMIT 15').bind(id).all<Run>(),
    db().prepare('SELECT id,payload,created_at FROM forecast_runs WHERE region_id=? AND commodity=? AND variety=? AND invalidated_at IS NULL ORDER BY created_at DESC LIMIT 1').bind(id,region.commodity,region.variety).first<{id:string;payload:string;created_at:string}>(),
  ]);
  const data=Object.fromEntries(snaps.results.map(s=>[s.provider,JSON.parse(s.payload)])),secrets=runtimeSecrets();
  const saved:Forecast|null=forecast?{...JSON.parse(forecast.payload),id:forecast.id,created_at:forecast.created_at}:null;
  if(saved)saved.stale=saved.target<today()||Date.parse(today())-Date.parse(saved.asOf)>14*DAY;
  return {regions,region,priceArchive:priceArchive?.info??null,vegetation:data.vegetation??null,sentinel:data.sentinel??null,processedSentinel:processedSentinel(region),earthEngine:data.earth_engine??null,weather:data.weather??null,prices:priceRows.results,weeks:aggregateWeeks(priceRows.results),forecast:saved,runs:runs.results,connections:{market:!!secrets.DATA_GOV_IN_API_KEY,earthEngine:false,telecom:false}};
}
async function bootstrapPrices(region:Region,rows:DailyPrice[]){
  const saved=await db().prepare('SELECT date FROM market_prices WHERE region_id=? AND commodity=? AND variety=?').bind(region.id,region.commodity,region.variety).all<{date:string}>();
  const dates=new Set(saved.results.map(r=>r.date)),missing=rows.filter(r=>!dates.has(r.date));
  if(!missing.length)return;
  const now=new Date().toISOString();
  // Preserve any later corrections already in D1; only initialize absent dates.
  const inserts=[];
  for(let i=0;i<missing.length;i+=10){const chunk=missing.slice(i,i+10);inserts.push(db().prepare(`INSERT OR IGNORE INTO market_prices (id,region_id,commodity,variety,date,price,source,ingested_at) VALUES ${chunk.map(()=>'(?,?,?,?,?,?,?,?)').join(',')}`).bind(...chunk.flatMap(r=>[crypto.randomUUID(),region.id,region.commodity,region.variety,r.date,r.price,r.source,now])));}
  await db().batch([...inserts,
    db().prepare('UPDATE forecast_runs SET invalidated_at=? WHERE region_id=? AND commodity=? AND variety=? AND invalidated_at IS NULL').bind(now,region.id,region.commodity,region.variety),
    db().prepare('UPDATE research_evaluations SET invalidated_at=? WHERE region_id=? AND commodity=? AND variety=? AND invalidated_at IS NULL').bind(now,region.id,region.commodity,region.variety),
    runStatement(region.id,'market','success',missing.length,'Initialized checked government price archive: Super Ponni / FAQ; historical observations ending March 2026.',now)]);
}
async function bootstrapPublicHistory(region:Region){
  const base=(publicHistory.regions as Record<string,{scope:string;weather:unknown;vegetation:unknown}>)[region.id];
  const monthly=(earthEngineHistory.regions as Record<string,EarthEngineMonthly>)[region.id];
  const archive={scope:scopeFor(region),weather:base?.scope===scopeFor(region)?base.weather:null,vegetation:base?.scope===scopeFor(region)?base.vegetation:null,earth_engine:monthly?.scope===scopeFor(region)?monthly:null};
  if(!archive||archive.scope!==scopeFor(region))return;
  for(const provider of ['weather','vegetation','earth_engine'] as const){
    const seed=archive[provider] as {points:{date:string}[];provenance:{requests:string[];fetchedAt:string};firstDate:string;lastDate:string}|null;
    if(!seed?.points.length)continue;
    const saved=await db().prepare('SELECT id,payload FROM snapshots WHERE region_id=? AND scope=? AND provider=?').bind(region.id,scopeFor(region),provider).first<{id:string;payload:string}>();
    const existing=saved?JSON.parse(saved.payload):null;
    const dates=new Set<string>(existing?.points?.map((p:{date:string})=>p.date)??[]);
    if(seed.points.every(p=>dates.has(p.date)))continue;
    const points=new Map<string,{date:string}>();for(const p of [...seed.points,...(existing?.points??[])])points.set(p.date,p);
    const payload=structuredClone(existing??seed);payload.points=[...points.values()].sort((a,b)=>a.date.localeCompare(b.date));payload.firstDate=payload.points[0].date;payload.lastDate=payload.points.at(-1).date;
    payload.provenance.requests=[...new Set([...seed.provenance.requests,...(existing?.provenance.requests??[])])].slice(-200);
    const at=payload.provenance.fetchedAt;
    await db().batch([db().prepare(snapshotUpsert).bind(saved?.id??crypto.randomUUID(),region.id,scopeFor(region),provider,JSON.stringify(payload),at),runStatement(region.id,provider,'success',seed.points.filter(p=>!dates.has(p.date)).length,'Initialized real public observations collected with this source release.',at)]);
  }
}
export async function saveSnapshot(region:Region,provider:Provider,payload:unknown,count:number,collection?:'routine-sync') {
  const now=new Date().toISOString();
  const scope=scopeFor(region),serialized=JSON.stringify(payload);
  await db().batch([
    db().prepare(snapshotUpsert).bind(crypto.randomUUID(),region.id,scope,provider,serialized,now),
    ...(provider==='weather'&&collection==='routine-sync'?[weatherCaptureInsert(db(),region.id,scope,serialized,now)]:[]),
    runStatement(region.id,provider,'success',count,'Fetched from the upstream API and saved.',now),
  ]);
}
export async function saveEarthEngineImports(regions:Region[],payloads:Record<string,EarthEngineMonthly>){
  const now=new Date().toISOString(),statements=[];
  for(const [id,payload] of Object.entries(payloads)){
    const region=regions.find(r=>r.id===id);if(!region||scopeFor(region)!==payload.scope)throw Error('Study-area scope changed before import.');
    statements.push(db().prepare(snapshotUpsert).bind(crypto.randomUUID(),id,payload.scope,'earth_engine',JSON.stringify(payload),now),runStatement(id,'earth_engine','success',payload.points.length,'Validated Earth Engine CSV imported; monthly dates merged.',now));
  }
  await db().batch(statements);
}
function runStatement(id:string,provider:string,status:string,count:number,message:string,at=new Date().toISOString()){return db().prepare('INSERT INTO ingestion_runs (id,region_id,provider,status,count,message,created_at) VALUES (?,?,?,?,?,?,?)').bind(crypto.randomUUID(),id,provider,status,count,message.slice(0,400),at);}
export async function saveFailure(id:string,provider:Provider,message:string){await runStatement(id,provider,'error',0,message).run();}
export async function savePrices(region:Region,rows:DailyPrice[]) {
  const now=new Date().toISOString();
  // D1 batches execute as transactions; the entire validated file is accepted or rejected.
  await db().batch([...rows.map(r=>db().prepare('INSERT INTO market_prices (id,region_id,commodity,variety,date,price,source,ingested_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(region_id,commodity,variety,date) DO UPDATE SET price=excluded.price,source=excluded.source,ingested_at=excluded.ingested_at').bind(crypto.randomUUID(),region.id,region.commodity,region.variety,r.date,r.price,r.source,now)),
    db().prepare('UPDATE forecast_runs SET invalidated_at=? WHERE region_id=? AND commodity=? AND variety=? AND invalidated_at IS NULL').bind(now,region.id,region.commodity,region.variety),
    db().prepare('UPDATE research_evaluations SET invalidated_at=? WHERE region_id=? AND commodity=? AND variety=? AND invalidated_at IS NULL').bind(now,region.id,region.commodity,region.variety),
    runStatement(region.id,'market','success',rows.length,'Validated market prices imported; existing dates updated.',now),
  ]);
}
export async function saveForecast(region:Region,result:Forecast){const id=crypto.randomUUID(),created_at=new Date().toISOString();await db().prepare('INSERT INTO forecast_runs (id,region_id,commodity,variety,payload,created_at) VALUES (?,?,?,?,?,?)').bind(id,region.id,region.commodity,region.variety,JSON.stringify(result),created_at).run();return {...result,id,created_at};}
export async function updateRegion(region:Region){const prior=await getRegion(region.id);const moved=scopeFor(prior)!==scopeFor(region);await db().prepare('UPDATE regions SET latitude=?,longitude=?,radius_km=?,variety=?,updated_at=?,confirmed_at=?,area_evidence=? WHERE id=?').bind(region.latitude,region.longitude,region.radius_km,region.variety,new Date().toISOString(),moved?null:prior.confirmed_at??null,moved?null:prior.area_evidence??null,region.id).run();}
