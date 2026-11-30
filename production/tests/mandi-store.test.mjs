import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { DEFAULT_REGIONS } from '../lib/intelligence/domain.ts';

const bindings=registerHooks({
  resolve(specifier,context,next) {
    if(specifier==='./intelligence' && context.parentURL?.endsWith('/db/mandi-watch.ts')) {
      return {url:'data:text/javascript,export const db=()=>globalThis.mockMandiD1;export const runtimeSecrets=()=>({})',shortCircuit:true};
    }
    return next(specifier,context);
  },
});
const {saveMandiCheck, readMandiCheck}=await import('../db/mandi-watch.ts');
bindings.deregister();

test('mandi checks preserve corrections and only invalidate models for newly saved dates',async()=>{
  const sqlite=new DatabaseSync(':memory:');
  for(const file of ['0000_graceful_namorita.sql','0001_wide_misty_knight.sql']) {
    sqlite.exec(readFileSync(new URL('../drizzle/'+file,import.meta.url),'utf8'));
  }
  globalThis.mockMandiD1={
    prepare(query){return {bind(...args){return {query,args}}}},
    async batch(statements){
      sqlite.exec('BEGIN');
      try {
        const result=statements.map(({query,args})=>({results:sqlite.prepare(query).all(...args)}));
        sqlite.exec('COMMIT');
        return result;
      }catch(err){sqlite.exec('ROLLBACK');throw err}
    },
  };
  try {
    const region=DEFAULT_REGIONS.find(r=>r.id==='barbigha');
    const makeCheck=(minute,rows=[],extra={})=>({checkedAt:`2026-11-30T09:${minute}:00.000Z`,rows,status:'complete',sources:[],conflicts:[],...extra});
    const row={date:'2026-11-29',state:'Bihar',district:region.district,market:region.name,commodity:region.commodity,
      variety:region.variety,grade:'FAQ',unit:'INR/quintal',min_price:2250,modal_price:2400,max_price:2500,
      source_url:'https://api.data.gov.in/resource/unit-test',resource:'unit-test',offset:0,source_record_index:2,source_file_sha256:'a'.repeat(64)};
    const modelTables=['forecast_runs','research_evaluations'];
    for(const table of modelTables) {
      sqlite.prepare(`INSERT INTO ${table}(id,region_id,commodity,variety,payload,created_at) VALUES('test',?,?,?,'{}','2026-11-01')`)
        .run(region.id,region.commodity,region.variety);
    }
    let result=await saveMandiCheck(region,makeCheck('03',[row]));
    assert.equal(result.added,1);
    assert.equal(result.latestDate,row.date);
    assert.equal(result.latestPrice,2400);
    const savedSource=JSON.parse(sqlite.prepare('SELECT source FROM market_prices').get().source);
    assert.equal(savedSource.min_price,2250);
    assert.equal(savedSource.source_file_sha256,row.source_file_sha256);
    assert.equal(savedSource.unit,'INR/quintal');
    for(const table of modelTables){
      assert.ok(sqlite.prepare(`SELECT invalidated_at FROM ${table}`).get().invalidated_at);
      sqlite.exec(`UPDATE ${table} SET invalidated_at=NULL`);
    }
    result=await saveMandiCheck(region,makeCheck('04',[row]));
    assert.equal(result.added,0);
    assert.deepEqual(result.conflicts,[]);
    result=await saveMandiCheck(region,makeCheck('05',[{...row,min_price:2100}]));
    assert.equal(result.status,'partial');
    assert.deepEqual(result.conflicts,[row.date]);
    sqlite.exec("UPDATE market_prices SET price=2300,source='local correction'");
    result=await saveMandiCheck(region,makeCheck('06',[row]));
    assert.deepEqual(result.conflicts,[row.date]);
    assert.equal(result.latestPrice,2300);
    result=await saveMandiCheck(region,makeCheck('08',[],{status:'error'}));
    assert.equal(result.status,'error');
    assert.equal(result.latestPrice,2300);
    const obsolete=await saveMandiCheck(region,makeCheck('07',[row]));
    assert.equal(obsolete.status,'error');
    assert.equal(obsolete.checkedAt,result.checkedAt);
    result=await saveMandiCheck(region,makeCheck('09',[],{status:'error',monthly:{complete:true,reportedMonthlyPrice:4000}}));
    assert.equal(result.status,'partial');
    assert.equal(result.monthly.reportedMonthlyPrice,4000);
    assert.equal(result.latestPrice,2300);
    assert.equal(result.savedRows,1);
    for(const table of modelTables)assert.equal(sqlite.prepare(`SELECT invalidated_at FROM ${table}`).get().invalidated_at,null);
    assert.equal(await readMandiCheck({...region,variety:'changed'}),null);
  }finally{sqlite.close();delete globalThis.mockMandiD1}
});
