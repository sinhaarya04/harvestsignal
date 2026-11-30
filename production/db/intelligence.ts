import { env } from 'cloudflare:workers';
import { ACTIVE_REGION_IDS, aggregateWeeks, DEFAULT_REGIONS } from '@/lib/intelligence/domain';
import { pilotPriceArchive } from '@/lib/intelligence/price-archive';
import type { DailyPrice, Region } from '@/lib/intelligence/types';

export function db(){if(!env.DB)throw new Error('Database binding DB is missing.');return env.DB;}
export function runtimeSecrets(){return env as unknown as Record<string,string|undefined>;}
export async function getRegions():Promise<Region[]> {
  await db().batch(DEFAULT_REGIONS.map(r=>db().prepare('INSERT OR IGNORE INTO regions (id,name,district,latitude,longitude,radius_km,commodity,variety,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').bind(r.id,r.name,r.district,r.latitude,r.longitude,r.radius_km,r.commodity,r.variety,new Date().toISOString())));
  return (await db().prepare('SELECT * FROM regions ORDER BY id').all<Region>()).results.map(r=>({...r,study_role:ACTIVE_REGION_IDS.includes(r.id)?'active' as const:'previous' as const})).sort((a,b)=>Number(b.study_role==='active')-Number(a.study_role==='active')||a.name.localeCompare(b.name));
}
export async function getRegion(id:string){const regions=await getRegions();const region=regions.find(r=>r.id===id);if(!region)throw new Error('Unknown study area.');return region;}
export async function getBundle(id: string) {
  const regions = await getRegions();
  const region = regions.find(item => item.id === id);
  if (!region) throw new Error('Unknown study area.');
  const archive = pilotPriceArchive(region);
  if (archive) await bootstrapPrices(region, archive.rows);
  const result = await db().prepare(
    'SELECT date,price,source,ingested_at FROM market_prices WHERE region_id=? AND commodity=? AND variety=? ORDER BY date'
  ).bind(id, region.commodity, region.variety).all<DailyPrice>();
  return {
    region, regions, priceArchive: archive?.info ?? null, prices: result.results,
    weeks: aggregateWeeks(result.results), connections: {market: !!runtimeSecrets().DATA_GOV_IN_API_KEY}
  };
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
function runStatement(id:string,provider:string,status:string,count:number,message:string,at=new Date().toISOString()){return db().prepare('INSERT INTO ingestion_runs (id,region_id,provider,status,count,message,created_at) VALUES (?,?,?,?,?,?,?)').bind(crypto.randomUUID(),id,provider,status,count,message.slice(0,400),at);}
export async function savePrices(region:Region,rows:DailyPrice[]) {
  const now=new Date().toISOString();
  // D1 batches execute as transactions; the entire validated file is accepted or rejected.
  await db().batch([...rows.map(r=>db().prepare('INSERT INTO market_prices (id,region_id,commodity,variety,date,price,source,ingested_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(region_id,commodity,variety,date) DO UPDATE SET price=excluded.price,source=excluded.source,ingested_at=excluded.ingested_at').bind(crypto.randomUUID(),region.id,region.commodity,region.variety,r.date,r.price,r.source,now)),
    db().prepare('UPDATE forecast_runs SET invalidated_at=? WHERE region_id=? AND commodity=? AND variety=? AND invalidated_at IS NULL').bind(now,region.id,region.commodity,region.variety),
    db().prepare('UPDATE research_evaluations SET invalidated_at=? WHERE region_id=? AND commodity=? AND variety=? AND invalidated_at IS NULL').bind(now,region.id,region.commodity,region.variety),
    runStatement(region.id,'market','success',rows.length,'Validated market prices imported; existing dates updated.',now),
  ]);
}
