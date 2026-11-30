import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { pilotForecast, targetWeek } from '../db/pilot-forecast.ts';
import { DEFAULT_REGIONS } from '../lib/intelligence/domain.ts';
import { pilotPriceArchive } from '../lib/intelligence/price-archive.ts';

const region=DEFAULT_REGIONS.find(r=>r.id==='barbigha');
const resource='9ef84268-d588-465a-a308-a864a43d0070';

function database(t) {
  const sql=new DatabaseSync(':memory:');
  t.after(()=>sql.close());
  sql.exec(readFileSync(new URL('../drizzle/0000_graceful_namorita.sql',import.meta.url),'utf8'));
  let now='2026-11-29T17:00:00.000Z';
  sql.function('strftime',(_format,_now)=>now);
  sql.function('date',(_now,_offset)=>targetWeek(now).day);
  const d1={
    prepare(query) {
      const stmt=sql.prepare(query);
      const bound=args=>({bind:(...next)=>bound(next),first:async()=>stmt.get(...args)??null,
        all:async()=>({results:stmt.all(...args)}),run:()=>({meta:stmt.run(...args)})});
      return bound([]);
    },
    async batch(statements) {
      sql.exec('BEGIN');
      try {
        const results=statements.map(s=>s.run());
        sql.exec('COMMIT');return results;
      } catch(e) {sql.exec('ROLLBACK');throw e;}
    }
  };
  function add(date,price,{source,grade='FAQ',ingested=now}={}) {
    const evidence={provider:'mandi-watch',date,state:'Bihar',district:region.district,market:region.name,
      commodity:region.commodity,variety:region.variety,grade,unit:'INR/quintal',modal_price:price,
      min_price:price-10,max_price:price+10,resource,source_url:'https://api.data.gov.in/resource/'+resource,
      source_record_index:5,source_file_sha256:'a'.repeat(64)};
    sql.prepare('INSERT INTO market_prices VALUES (?,?,?,?,?,?,?,?)').run(randomUUID()+':'+date,
      region.id,region.commodity,region.variety,date,price,source??JSON.stringify(evidence),ingested);
  }
  return {sql,add,at:v=>{now=v;},run:(commit=true)=>pilotForecast(d1,region,commit)};
}

test('uses Indian midnight and targets a strictly future Monday with a reporting deadline',()=>{
  assert.deepEqual(targetWeek('2026-11-29T18:29:59.999Z'),{day:'2026-11-29',targetStart:'2026-11-30',
    targetEnd:'2026-12-06',closesAt:'2026-12-13T18:30:00.000Z'});
  assert.equal(targetWeek('2026-11-29T18:30:00.000Z').targetStart,'2026-12-07');
});

test('GET is read only; checks show absent, stale, unverified, not-yet-known and conflicted prices',async t=>{
  const db=database(t);
  assert.equal((await db.run(false)).status,'no_verified_price');
  assert.equal(db.sql.prepare('SELECT COUNT(*) n FROM snapshots').get().n,0);
  const bundled=pilotPriceArchive(region).rows.at(-1);
  db.add(bundled.date,bundled.price,{source:bundled.source,ingested:'2026-10-01T01:00:00.000Z'});
  db.add('2026-11-22',2401);
  db.add('2026-11-23',2440,{grade:'Other'});
  db.add('2026-11-24',2441,{source:'Verified by phone'});
  db.add('2026-11-25',2442,{ingested:'2026-11-30T00:00:00.000Z'});
  db.add('2026-11-26',2443);
  db.sql.prepare('INSERT INTO snapshots VALUES (?,?,?,?,?,?)').run('check',region.id,'Bihar/Sheikhpura/Paddy(Common)/Super Ponni/FAQ/INR-per-quintal',
    'mandi-watch',JSON.stringify({conflicts:['2026-11-26']}),'2026-11-29T10:00:00.000Z');
  const report=await db.run();
  assert.equal(report.status,'stale_price');assert.equal(report.latestVerified.date,'2026-11-22');
  assert.equal(report.history.length,0);
  await db.run();
  assert.equal(db.sql.prepare("SELECT COUNT(*) n FROM snapshots WHERE provider='shadow-skip'").get().n,1);
  db.add('2026-11-28',2450);
  assert.equal((await db.run(false)).status,'eligible');
  const [first,retry]=await Promise.all([db.run(),db.run()]);
  assert.deepEqual([first.status,retry.status].sort(),['already_issued','issued']);
  assert.equal(first.history[0].prediction,2450);
  db.add('2026-11-29',2999);
  assert.equal((await db.run()).history[0].prediction,2450);
});

test('only scores adjudicated weeks from three comparable dates; freezes outcomes and excludes late evidence',async t=>{
  const db=database(t);
  db.add('2026-11-29',2350);
  const origin=(await db.run()).history[0];
  assert.equal(origin.targetStart,'2026-11-30');assert.equal(origin.outcome,null);
  db.at('2026-12-02T13:00:00.000Z');
  db.add('2026-11-30',2300);db.add('2026-12-01',2450);db.add('2026-12-02',2550);
  db.add('2026-12-03',9000,{ingested:origin.closesAt});
  assert.equal((await db.run()).history.at(-1).outcome,null);
  db.at('2026-12-13T18:29:59.999Z');
  assert.equal((await db.run()).history.at(-1).outcome,null);
  db.at(origin.closesAt);
  const f=(await db.run()).history.at(-1);
  assert.equal(f.outcome.median,2450);assert.equal(f.outcome.absoluteError,100);assert.equal(f.outcome.observations.length,3);
  db.sql.prepare("UPDATE market_prices SET price=1 WHERE date='2026-12-02'").run();
  assert.deepEqual((await db.run()).history.at(-1),f);
  db.at('2026-12-21T14:00:00.000Z');
  const next=(await db.run()).history.find(row=>row.targetStart==='2026-12-07');
  assert.equal(next.outcome.result,'insufficient_outcome');assert.equal(next.outcome.median,null);assert.equal(next.outcome.absoluteError,null);
});
