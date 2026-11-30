import { z } from 'zod';
import { qualityNDVI, shiftDate, today, dateISO } from './domain';
import type { Region, Satellite, Vegetation, Weather } from './types';

async function getJSON(url:string, init:RequestInit={}) {
  for(let attempt=0;attempt<3;attempt++){
    try{const response=await fetch(url,{...init,headers:{Accept:'application/json',...init.headers},signal:AbortSignal.timeout(45000)});
      if(!response.ok){if(attempt<2&&(response.status===429||response.status>=500))continue;throw new Error(`Upstream service returned HTTP ${response.status}. Try again later.`);}return await response.json();
    }catch(e){if(attempt===2)throw e;}
  }
  throw Error('The upstream provider did not respond.');
}
const modisDates=z.object({dates:z.array(z.object({modis_date:z.string(),calendar_date:z.string()}))});
const modisSubset=z.object({scale:z.string().optional(),cellsize:z.number(),nrows:z.number(),ncols:z.number(),subset:z.array(z.object({calendar_date:z.string(),modis_date:z.string(),data:z.array(z.number())}))});
export async function fetchVegetation(region:Region,range?:{start:string;end:string;cursor?:string;skipDates?:string[]}):Promise<Vegetation & {nextCursor?:string | null}> {
  const base='https://modis.ornl.gov/rst/api/v1/MOD13Q1';
  const datesUrl=`${base}/dates?${new URLSearchParams({latitude:String(region.latitude),longitude:String(region.longitude)})}`;
  const skip=new Set(range?.skipDates??[]);
  const all=modisDates.parse(await getJSON(datesUrl)).dates.filter(d=>d.calendar_date>=(range?.cursor??range?.start??shiftDate(today(),-180))&&d.calendar_date<=(range?.end??today())&&shiftDate(d.calendar_date,15)<today()&&!skip.has(d.calendar_date)).sort((a,b)=>a.calendar_date.localeCompare(b.calendar_date));
  const dates=range?all.slice(0,5):all.slice(-10);
  if(range&&!dates.length)return {version:2,points:[],scale:.0001,resolution:250,firstDate:'',lastDate:'',nextCursor:null,provenance:{name:'NASA ORNL DAAC',product:'MOD13Q1 v061',docs:'https://modis.ornl.gov/data/modis_webservice.html',requests:[datesUrl],fetchedAt:new Date().toISOString(),notice:'Requested composites are already saved, or none are published in this range.'}};
  if(!dates.length)throw new Error('No completed MODIS composites are available in the last 180 days for this area.');
  const params=new URLSearchParams({latitude:String(region.latitude),longitude:String(region.longitude),startDate:dates[0].modis_date,endDate:dates.at(-1)!.modis_date,kmAboveBelow:String(region.radius_km),kmLeftRight:String(region.radius_km)});
  const ndviUrl=`${base}/subset?${params}&band=250m_16_days_NDVI`,qaUrl=`${base}/subset?${params}&band=250m_16_days_pixel_reliability`;
  const [vi,qa]=await Promise.all([getJSON(ndviUrl).then(v=>modisSubset.parse(v)),getJSON(qaUrl).then(v=>modisSubset.parse(v))]);
  if(Number(vi.scale)!==0.0001||vi.nrows!==qa.nrows||vi.ncols!==qa.ncols)throw new Error('MODIS scale or quality-grid alignment changed. The data was not saved.');
  const points=vi.subset.map(s=>{const q=qa.subset.find(q=>q.modis_date===s.modis_date);if(!q)throw new Error('Missing quality layer for a MODIS composite.');return qualityNDVI(s.data,q.data,dateISO(s.calendar_date));}).sort((a,b)=>a.date.localeCompare(b.date));
  if(!points.length)throw new Error('The satellite subset is empty.');
  return {version:2,nextCursor:range&&all.length>5?all[5].calendar_date:null,provenance:{name:'NASA ORNL DAAC',product:'MOD13Q1 v061 · Terra · 16-day NDVI',docs:'https://modis.ornl.gov/data/modis_webservice.html',requests:[datesUrl,ndviUrl,qaUrl],fetchedAt:new Date().toISOString(),notice:'Good-only (flag 0) and good + marginal (flags 0–1) means are stored separately. Cloud/snow/fill values are excluded. The chart can include marginal pixels for inspection; research exports use good-only means. Mixed land cover around an approximate market centre; no paddy mask or farm boundaries. Composite dates are period starts. Historical publication timestamps are unknown.'},points,scale:.0001,resolution:250,firstDate:points[0].date,lastDate:points.at(-1)!.date};
}
const stac=z.object({features:z.array(z.object({id:z.string(),properties:z.record(z.unknown()),assets:z.record(z.object({href:z.string(),'raster:bands':z.array(z.object({scale:z.number().optional(),offset:z.number().optional()})).optional()}))}))});
function httpsAsset(value:string|undefined){if(!value)return null;try{const u=new URL(value);return u.protocol==='https:'?u.href:null;}catch{return null;}}
export async function fetchSentinel(region:Region):Promise<Satellite> {
  const dy=region.radius_km/111.32,dx=region.radius_km/(111.32*Math.cos(region.latitude*Math.PI/180));
  const bbox=[region.longitude-dx,region.latitude-dy,region.longitude+dx,region.latitude+dy];
  const url=`https://earth-search.aws.element84.com/v1/search?${new URLSearchParams({collections:'sentinel-2-l2a',bbox:bbox.join(','),datetime:`${shiftDate(today(),-60)}T00:00:00Z/${today()}T23:59:59Z`,limit:'30'})}`;
  const data=stac.parse(await getJSON(url));
  const scenes=data.features.map(f=>({id:f.id,date:String(f.properties.datetime),publishedAt:String(f.properties.created??f.properties.datetime),cloud:typeof f.properties['eo:cloud_cover']==='number'?f.properties['eo:cloud_cover']:null,platform:String(f.properties.platform??'Sentinel-2'),thumbnail:httpsAsset(f.assets.thumbnail?.href),catalog:`https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items/${encodeURIComponent(f.id)}`,red:httpsAsset(f.assets.red?.href),nir:httpsAsset(f.assets.nir?.href),scl:httpsAsset(f.assets.scl?.href),redScale:f.assets.red?.['raster:bands']?.[0]?.scale??.0001,redOffset:f.assets.red?.['raster:bands']?.[0]?.offset??0,nirScale:f.assets.nir?.['raster:bands']?.[0]?.scale??.0001,nirOffset:f.assets.nir?.['raster:bands']?.[0]?.offset??0})).sort((a,b)=>b.date.localeCompare(a.date));
  return {provenance:{name:'Element 84 Earth Search',product:'Sentinel-2 L2A scene catalog',docs:'https://element84.com/earth-search/examples/',requests:[url],fetchedAt:new Date().toISOString(),notice:'Up to 30 recent intersecting scenes, not a complete archive. Cloud percentage and thumbnail cover the whole tile, not your study area. Red/NIR/SCL COG links are available for pixel analysis; catalog discovery alone does not compute 10 m NDVI.'},scenes,bbox};
}
const power=z.object({header:z.object({fill_value:z.number(),sources:z.array(z.string()),time_standard:z.string().optional()}),properties:z.object({parameter:z.object({T2M:z.record(z.number()),PRECTOTCORR:z.record(z.number())})})});
export async function fetchWeather(region:Region,range?:{start:string;end:string}):Promise<Weather> {
  const end=range?.end&&range.end<shiftDate(today(),-14)?range.end:shiftDate(today(),-14),start=range?.start??shiftDate(end,-179);
  const url=`https://power.larc.nasa.gov/api/temporal/daily/point?${new URLSearchParams({parameters:'T2M,PRECTOTCORR',community:'AG',longitude:String(region.longitude),latitude:String(region.latitude),start:start.replaceAll('-',''),end:end.replaceAll('-',''),format:'JSON','time-standard':'LST'})}`;
  const data=power.parse(await getJSON(url));
  const parameters=data.properties.parameter,fill=data.header.fill_value;
  const valid=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)&&n!==fill?n:null;
  const points=Object.keys(parameters.T2M).sort().map(d=>({date:dateISO(`${d.slice(0,4)}-${d.slice(4,6)}-${d.slice(6,8)}`),temperature:valid(parameters.T2M[d]),rainfall:valid(parameters.PRECTOTCORR[d])}));
  const available=points.filter(p=>p.temperature!==null||p.rainfall!==null);
  if(!available.length)throw new Error('NASA POWER returned no valid observations for this date range.');
  return {provenance:{name:'NASA POWER',product:`Daily T2M / PRECTOTCORR · ${data.header.sources.join(', ')}`,docs:'https://power.larc.nasa.gov/docs/services/api/temporal/daily/',requests:[url],fetchedAt:new Date().toISOString(),notice:'Gridded historical meteorology, not a local rain gauge or weather forecast. Requests stop 14 days before today to allow publication lag; any remaining fill values stay missing. Temperatures are °C and daily precipitation is mm.'},points,firstDate:available[0].date,lastDate:available.at(-1)!.date,grid:'Source-native meteorological grid',requestedEnd:end};
}
const ogd=z.object({records:z.array(z.record(z.string())),total:z.union([z.number(),z.string()]).optional()});
export async function fetchMarket(region:Region,key:string) {
  if(!key)throw new Error('A data.gov.in API key is needed. You can import historical prices from CSV now.');
  const records:Record<string,string>[]=[];
  for(let offset=0;offset<5000;offset+=1000){
    const params=new URLSearchParams({api_key:key,format:'json',offset:String(offset),limit:'1000','filters[state]':'Bihar','filters[market]':region.name,'filters[commodity]':region.commodity,'filters[variety]':region.variety});
    const data=ogd.parse(await getJSON(`https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070?${params}`));records.push(...data.records);
    if(data.records.length<1000||records.length>=Number(data.total??Infinity))break;
    if(offset===4000)throw new Error('The current feed exceeds the import limit. Narrow the market/variety selection.');
  }
  // Keys never appear in saved provenance, logs, or browser responses.
  return records.filter(r=>r.state==='Bihar'&&r.market.toLowerCase()===region.name.toLowerCase()&&r.commodity===region.commodity&&r.variety.toLowerCase()===region.variety.toLowerCase());
}
