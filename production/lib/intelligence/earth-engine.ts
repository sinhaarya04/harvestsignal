import scriptTemplate from '../../data/earth-engine-script.json' with {type:'json'};
import { dateISO, parseCSV, scopeFor, today } from './domain.ts';
import type { EarthEngineMonthly, EarthEnginePoint, Region } from './types.ts';
export const EE_SOURCE='https://developers.google.com/earth-engine/datasets/catalog/COPERNICUS_S2_SR_HARMONIZED';
export const EE_NOTICE='Monthly median of clear Sentinel-2 pixels, averaged over ESA WorldCover 2021 class 40 cropland. SCL classes 4/5; a shared 10 m grid and pixel-centre sampling for both the unweighted NDVI mean and coverage counts. Historical cropland does not identify paddy or current land use. Areas are approximate market-centred squares unless separately field-confirmed. Historical publication times are unknown; this is retrospective research data. Export imports do not establish an unattended API connection.';
export function parseEarthEngineCSV(csv:string,regions:Region[],asOf=today()):Record<string,EarthEngineMonthly>{
  const rows=parseCSV(csv);if(!rows.length)throw Error('The Earth Engine CSV is empty.');
  const known=new Map(regions.map(r=>[r.id,r])),out:Record<string,EarthEngineMonthly>={},seen=new Set<string>();
  for(const [index,row] of rows.entries()){
    const fail=(message:string):never=>{throw Error(`Row ${index+2}: ${message}`);};
    const number=(key:string,min=0,max=Infinity)=>{const text=row[key];const v=Number(text);if(!text?.trim()||!Number.isFinite(v)||v<min||v>max)fail(`invalid ${key}.`);return v;};
    const integer=(key:string)=>{const v=number(key);if(!Number.isSafeInteger(v))fail(`${key} must be an integer.`);return v;};
    const region=known.get(row.region);if(!region)fail('unknown study area.');
    if(row.schema_version!=='2'||row.sampling!=='pixel_centres_unweighted'||row.grid_transform!=='10,0,0,0,-10,0'||row.dataset!=='COPERNICUS/S2_SR_HARMONIZED'||row.mask_dataset!=='ESA/WorldCover/v200'||row.source!==EE_SOURCE||row.mask_year!=='2021'||row.resolution_m!=='10'||row.publication_times_known!=='false'||row.area_status!=='approximate_market_centre')fail('export metadata does not match the HarvestSignal script.');
    const latitude=number('latitude',23,29),longitude=number('longitude',82,90),radius=number('radius_m',1000,10000);
    if(Math.abs(latitude-region!.latitude)>1e-6||Math.abs(longitude-region!.longitude)>1e-6||Math.abs(radius/1000-region!.radius_km)>1e-6)fail('coordinates or radius differ from the configured study area. Update the script and export for the current area.');
    const crs=`EPSG:326${Math.floor((longitude+180)/6)+1}`;if(row.crs!==crs)fail('unexpected projection.');
    const date=dateISO(row.month_start??''),monthEnd=dateISO(row.month_end??'');
    const expectedEnd=new Date(Date.UTC(Number(date.slice(0,4)),Number(date.slice(5,7)),0)).toISOString().slice(0,10);
    if(!date.endsWith('-01')||monthEnd!==expectedEnd||monthEnd>=asOf||date<'2017-03-01')fail('only completed calendar months of Sentinel-2 SR history are accepted.');
    const key=`${row.region}:${date}`;if(seen.has(key))fail('duplicate region and month.');seen.add(key);
    const validPixels=integer('valid_pixels'),mappedCroplandPixels=integer('mapped_cropland_pixels'),sceneCount=integer('scene_count'),coverage=number('coverage_percent',0,100);
    if(validPixels>mappedCroplandPixels)fail('valid pixels exceed mapped cropland pixels.');
    const calculated=mappedCroplandPixels?validPixels/mappedCroplandPixels*100:0;if(Math.abs(coverage-calculated)>.001)fail('coverage does not match the pixel counts.');
    const ndvi=row.ndvi?.trim()?number('ndvi',-1,1):null;
    if((ndvi===null&&validPixels!==0)||(ndvi!==null&&(!validPixels||!sceneCount)))fail('NDVI and usable-pixel counts are inconsistent.');
    const exportedAt=row.exported_at;if(!exportedAt||!Number.isFinite(Date.parse(exportedAt))||Date.parse(exportedAt)>Date.parse(asOf)+86400000||exportedAt.slice(0,10)<=monthEnd)fail('invalid export timestamp.');
    const point:EarthEnginePoint={date,monthEnd,ndvi,validPixels,mappedCroplandPixels,coverage,sceneCount,exportedAt,inputSha256:''};
    const payload=out[row.region]??={version:2,scope:scopeFor(region!),crs,resolution:10,maskYear:2021,publicationTimesKnown:false,inputSha256:'',points:[],firstDate:date,lastDate:date,provenance:{name:'Google Earth Engine',product:'Monthly Sentinel-2 cropland NDVI',docs:EE_SOURCE,requests:[EE_SOURCE,'https://doi.org/10.5281/zenodo.7254221'],fetchedAt:exportedAt,notice:EE_NOTICE}};
    payload.points.push(point);if(exportedAt>payload.provenance.fetchedAt)payload.provenance.fetchedAt=exportedAt;
  }
  for(const payload of Object.values(out)){payload.points.sort((a,b)=>a.date.localeCompare(b.date));payload.firstDate=payload.points[0].date;payload.lastDate=payload.points.at(-1)!.date;}
  return out;
}
export function earthEngineRows(region:Region,payload:EarthEngineMonthly){return payload.points.map(p=>({schema_version:2,region:region.id,latitude:region.latitude,longitude:region.longitude,radius_m:region.radius_km*1000,crs:payload.crs,area_status:'approximate_market_centre',sampling:'pixel_centres_unweighted',grid_transform:'10,0,0,0,-10,0',month_start:p.date,month_end:p.monthEnd,ndvi:p.ndvi,valid_pixels:p.validPixels,mapped_cropland_pixels:p.mappedCroplandPixels,coverage_percent:p.coverage,scene_count:p.sceneCount,resolution_m:10,mask_year:2021,publication_times_known:false,exported_at:p.exportedAt,dataset:'COPERNICUS/S2_SR_HARMONIZED',mask_dataset:'ESA/WorldCover/v200',source:EE_SOURCE,input_sha256:p.inputSha256}));}

export function earthEngineScript(regions:Region[]){
  const areas=regions.map(r=>({id:r.id,lat:r.latitude,lon:r.longitude,radius:r.radius_km*1000,crs:`EPSG:326${Math.floor((r.longitude+180)/6)+1}`}));
  return scriptTemplate.source.replace(/var areas = \[[\s\S]*?\n\];/,`var areas = ${JSON.stringify(areas,null,2)};`);
}
