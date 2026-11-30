import assert from 'node:assert/strict';
import { ACTIVE_REGION_IDS } from '../lib/intelligence/domain.ts';
const base=process.env.HARVEST_TEST_URL??'http://127.0.0.1:5180';
if(!['127.0.0.1','localhost'].includes(new URL(base).hostname))throw Error('Integration is loopback-only.');
async function bundle(id=''){const r=await fetch(`${base}/api/intelligence${id?`?region=${id}`:''}`);assert.equal(r.status,200);return r.json();}
assert.equal((await bundle()).region.id,'barbigha');
for(const id of ACTIVE_REGION_IDS){
  const first=await bundle(id),second=await bundle(id);
  assert.equal(first.region.study_role,'active');assert.equal(first.region.confirmed_at,null);
  assert.equal(first.prices.length,103);assert.deepEqual(second.prices,first.prices);
  assert.equal(second.runs.filter(r=>r.provider==='market').length,first.runs.filter(r=>r.provider==='market').length);
  assert.equal(first.weeks.length,18);assert.equal(first.weather.firstDate,'2025-01-01');
  assert.ok(first.weather.points.length>=630);assert.ok(first.vegetation.points.length>=40);
  const forecast=await fetch(`${base}/api/intelligence`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({region:id,action:'forecast'})});
  assert.equal(forecast.status,200);assert.equal((await forecast.json()).forecast.stale,true);
  const research=await fetch(`${base}/api/research?region=${id}`).then(r=>r.json());
  assert.equal(research.readiness.consecutiveWeeks,18);
  const comparison=await fetch(`${base}/api/research`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({region:id,action:'evaluate'})});
  assert.equal(comparison.status,400);assert.match((await comparison.json()).error,/40 consecutive/);
  const prices=await fetch(`${base}/api/research?region=${id}&export=prices`).then(r=>r.text());
  assert.match(prices,/Super Ponni/);assert.match(prices,/INR\/quintal/);
}
for(const id of ['gulabbagh','bikramganj','bihar-sharif']){
  const old=await bundle(id);assert.equal(old.region.study_role,'previous');
  assert.equal(old.earthEngine.points.length,69);assert.equal(old.priceArchive,null);
}
const script=await fetch(`${base}/api/earth-engine`).then(r=>r.text());
assert.match(script,/"id": "barbigha"/);assert.match(script,/"id": "shekhpura"/);assert.ok(!script.includes('"id": "gulabbagh"'));
console.log('Study-area integration passed: default selection, 206 preserved price rows, isolated observations, historical baselines, exports and 40-week model guard.');
