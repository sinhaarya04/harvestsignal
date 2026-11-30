import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
const base=process.env.HARVEST_TEST_URL??'http://127.0.0.1:5180';
if(!['127.0.0.1','localhost'].includes(new URL(base).hostname))throw Error('Review test fixtures are loopback-only.');
const marker='__QA_BOUNDARY_REVIEW__';
async function get(path){const r=await fetch(base+path);assert.equal(r.status,200);return r.json();}
async function post(body,expected=200,origin){const r=await fetch(base+'/api/boundaries',{method:'POST',headers:{'Content-Type':'application/json',...(origin?{Origin:origin}:{})},body:JSON.stringify(body)});const raw=await r.text();let d;try{d=JSON.parse(raw);}catch{d={error:raw};}assert.equal(r.status,expected,JSON.stringify(d));return d;}
const first=await get('/api/boundaries?region=barbigha'),second=await get('/api/boundaries?region=shekhpura');
assert.equal(first.area.count,3039);assert.equal(second.area.count,2610);
const geometry=await get(first.area.file),featureId=String(geometry.features[0].id);
const before=await get('/api/intelligence?region=barbigha');
const body={region:'barbigha',scope:first.area.scope,datasetVersion:first.area.datasetVersion,featureId,status:'map_reviewed',evidenceSource:marker+' synthetic map reference',notes:marker+' fixture only; no real map review',reviewer:marker,reviewDate:new Date().toISOString().slice(0,10),evidenceCompared:true};
try{
 await post({...body,evidenceCompared:false},400);
 await post({...body,field_confirmed:true},400);
 await post({...body,evidenceSource:''},400);
 await post({...body,featureId:'invalid-feature'},400);
 await post({...body,datasetVersion:'0'.repeat(64)},400);
 await post({...body,scope:'25:85:2'},400);
 await post({...body,region:'shekhpura'},400);
 await post(body,403,'https://untrusted.example');
 await post(body);
 let data=await get('/api/boundaries?region=barbigha');
 assert.equal(data.reviews.find(r=>r.feature_id===featureId).status,'map_reviewed');
 await post({...body,status:'needs_correction',notes:marker+' discrepancy found during synthetic re-review'});
 data=await get('/api/boundaries?region=barbigha');
 assert.equal(data.reviews.filter(r=>r.feature_id===featureId).length,1);
 assert.equal(data.reviews.find(r=>r.feature_id===featureId).status,'needs_correction');
 const history=await get('/api/boundaries?region=barbigha&feature='+featureId);
 assert.equal(history.history.filter(r=>r.reviewer===marker).length,2);
 assert.equal((await get('/api/boundaries?region=shekhpura')).reviews.some(r=>r.reviewer===marker),false);
 const after=await get('/api/intelligence?region=barbigha');
 assert.equal(after.region.confirmed_at,before.region.confirmed_at);
 assert.deepEqual(after.prices,before.prices);assert.deepEqual(after.weather,before.weather);
 const backup=await get('/api/research?region=barbigha&export=backup');assert.equal(backup.boundary_reviews.filter(r=>r.reviewer===marker).length,2);
 assert.equal((await get('/api/boundaries?region=gulabbagh')).area,null);
 console.log('Boundary integration passed: persistence, history, exact dataset/area guards, separate farm confirmation, unchanged observations and backup coverage.');
}finally{
 execFileSync(process.execPath,['--import','./scripts/sites-env.mjs','./node_modules/wrangler/bin/wrangler.js','d1','execute','DB','--local','--config','dist/server/wrangler.json','--persist-to','.wrangler/state','--command',`DELETE FROM boundary_reviews WHERE reviewer='${marker}'`],{stdio:'pipe'});
}
