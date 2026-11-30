// Local-only integration check. Uses a clearly named QA variety, restores settings, and never seeds a hosted database.
import assert from 'node:assert/strict';
const base=process.env.HARVEST_TEST_URL??'http://127.0.0.1:5180';
if(!['127.0.0.1','localhost'].includes(new URL(base).hostname))throw Error('Integration fixtures are restricted to loopback.');
const region='bihar-sharif';
async function get(){const r=await fetch(`${base}/api/intelligence?region=${region}`);assert.equal(r.status,200);return r.json();}
async function post(body,expected=200,headers={}){const r=await fetch(`${base}/api/intelligence`,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify({region,...body})});const raw=await r.text();let data;try{data=JSON.parse(raw);}catch{data={error:raw};}assert.equal(r.status,expected,JSON.stringify(data));return data;}
const original=(await get()).region;
try{
 await post({action:'settings',...original,variety:'__QA_INTEGRATION__'});
 const before=(await get()).prices.length;
 await post({action:'import',source:'Integration test fixture',csv:'date,price\n2023-01-02,2000\n2023-01-09,-1'},400);
 assert.equal((await get()).prices.length,before,'Invalid file must have no partial writes.');
 const rows=Array.from({length:20},(_,i)=>`${new Date(Date.UTC(2025,0,6)+i*7*86400000).toISOString().slice(0,10)},${2000+i*10}`);
 const csv='date,price\n'+rows.join('\n');
 await post({action:'import',source:'Integration test fixture',csv});
 assert.equal((await get()).prices.length,20);
 const forecast=await post({action:'forecast'});assert.equal(forecast.forecast.tests.length,12);assert.equal(forecast.forecast.stale,true);
 assert.ok((await get()).forecast?.id,'Forecast must survive another request.');
 await post({action:'import',source:'Integration test fixture',csv});
 assert.equal((await get()).prices.length,20,'Repeated import must upsert, not duplicate.');
 assert.equal((await get()).forecast,null,'Changing the price series must invalidate its current forecast.');
 const exported=await(await fetch(`${base}/api/intelligence?region=${region}&export=features`)).text();
 assert.match(exported,/publication_times_known/);assert.match(exported,/false/);
 await post({action:'forecast'},403,{Origin:'https://untrusted.example'});
 console.log('PASS: atomic validation, price persistence/upserts, saved forecast, forecast invalidation, retrospective export, cross-origin protection.');
}finally{await post({action:'settings',...original});}
