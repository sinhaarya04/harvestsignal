import { REGION_IDS } from '../lib/intelligence/domain.ts';
import { mkdir, writeFile } from 'node:fs/promises';
const base=process.env.HARVEST_TEST_URL??'http://127.0.0.1:5180';
if(!['localhost','127.0.0.1'].includes(new URL(base).hostname))throw Error('Export public data from the loopback workspace only.');
const archive={generatedAt:new Date().toISOString(),regions:{}};
for(const id of REGION_IDS){
 const response=await fetch(`${base}/api/intelligence?region=${id}`);if(!response.ok)throw Error('Unable to export observations.');const bundle=await response.json();
 // Deliberately whitelist public provider observations. Never serialize participants, prices, feedback, or runtime secrets.
 archive.regions[id]={scope:[bundle.region.latitude,bundle.region.longitude,bundle.region.radius_km].join(':'),weather:bundle.weather,vegetation:bundle.vegetation};
}
await mkdir('data',{recursive:true});await writeFile('data/public-history.json',JSON.stringify(archive)+'\n');
console.log('Saved public provider observations for deployment bootstrap.');
