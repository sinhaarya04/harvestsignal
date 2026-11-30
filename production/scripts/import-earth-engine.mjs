// Validate a downloaded public EE CSV and prepare the source archive for deployment.
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parseEarthEngineCSV } from '../lib/intelligence/earth-engine.ts';
import { DEFAULT_REGIONS } from '../lib/intelligence/domain.ts';
const file=process.argv[2];if(!file)throw Error('Pass the downloaded CSV path.');
const csv=await readFile(file,'utf8'),regions=parseEarthEngineCSV(csv,DEFAULT_REGIONS);
const hash=createHash('sha256').update(csv).digest('hex');for(const payload of Object.values(regions)){payload.inputSha256=hash;for(const point of payload.points)point.inputSha256=hash;}
await writeFile(new URL('../data/earth-engine-history.json',import.meta.url),JSON.stringify({version:1,inputSha256:hash,regions},null,2)+'\n');
await writeFile(new URL('../data/earth-engine-monthly.csv',import.meta.url),csv);
console.log(JSON.stringify({inputSha256:hash,regions:Object.fromEntries(Object.entries(regions).map(([id,p])=>[id,{months:p.points.length,first:p.firstDate,last:p.lastDate,usable:p.points.filter(x=>x.ndvi!==null&&x.coverage>=50).length}]))}));
