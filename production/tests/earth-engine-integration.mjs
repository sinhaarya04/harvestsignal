// Loopback-only integration using the actual downloaded public export; no invented hosted rows.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DEFAULT_REGIONS } from '../lib/intelligence/domain.ts';
import { parseEarthEngineCSV } from '../lib/intelligence/earth-engine.ts';
const base=process.env.HARVEST_TEST_URL??'http://127.0.0.1:5180';if(!['127.0.0.1','localhost'].includes(new URL(base).hostname))throw Error('Integration is loopback-only.');
const csv=await readFile(new URL('../data/earth-engine-monthly.csv',import.meta.url),'utf8');
const expected=parseEarthEngineCSV(csv,DEFAULT_REGIONS);
const exportRegions=DEFAULT_REGIONS.filter(r=>expected[r.id]);
const expectedCount=Object.values(expected).reduce((sum,p)=>sum+p.points.length,0);
const request=(body,origin=base)=>fetch(`${base}/api/earth-engine`,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify(body)});
let response=await request({csv});assert.equal(response.status,200,await response.clone().text());
const imported=await response.json();assert.equal(Object.values(imported.counts).reduce((a,b)=>a+b,0),expectedCount);
response=await request({csv});assert.equal(response.status,200);
const before=[];
for(const region of exportRegions){
  const bundle=await fetch(`${base}/api/intelligence?region=${region.id}`).then(r=>r.json());
  const wanted=expected[region.id];
  if(wanted){assert.equal(bundle.earthEngine.points.length,wanted.points.length);assert.equal(bundle.earthEngine.firstDate,wanted.firstDate);assert.equal(bundle.earthEngine.lastDate,wanted.lastDate);assert.ok(bundle.earthEngine.points.every(p=>p.validPixels<=p.mappedCroplandPixels&&p.inputSha256===imported.inputSha256));}
  else assert.equal(bundle.earthEngine,null);
  assert.ok(bundle.weather.points.length>=2097);assert.equal(bundle.prices.length,0);before.push(bundle.earthEngine?.points??null);
  if(wanted){const download=await fetch(`${base}/api/research?region=${region.id}&export=earth-engine`);assert.equal(download.status,200);assert.match(await download.text(),/month_start/);}
}
const sourceDownload=await fetch(`${base}/api/earth-engine`);assert.equal(sourceDownload.status,200);assert.match(await sourceDownload.text(),/mean\(\)\.unweighted\(\)/);
response=await request({csv:csv.replace('25.81','25.82')});assert.equal(response.status,400);
response=await request({csv},'https://unrelated.example');assert.equal(response.status,403);
for(const [i,region] of exportRegions.entries()){const bundle=await fetch(`${base}/api/intelligence?region=${region.id}`).then(r=>r.json());assert.deepEqual(bundle.earthEngine?.points??null,before[i]);}
console.log(`Earth Engine integration passed: ${expectedCount} real rows, idempotent imports, retained weather, CSV and script downloads, atomic rejection, and origin guard.`);
