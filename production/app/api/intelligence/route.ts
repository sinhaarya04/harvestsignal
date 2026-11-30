import { z } from 'zod';
import { db, getBundle, getRegion, runtimeSecrets, saveFailure, saveForecast, savePrices, saveSnapshot, updateRegion } from '@/db/intelligence';
import { PRIMARY_REGION_ID, REGION_IDS, csvText, featureRows, forecastPrices, parsePriceRows, scopeFor } from '@/lib/intelligence/domain';
import { indiaWeatherDay, readWeatherCapture } from '@/db/weather-vintage';
import { refreshMandi } from '@/db/mandi-watch';
import { ACTIVE_REGION_IDS } from '@/lib/intelligence/domain';
import { fetchMarket, fetchSentinel, fetchVegetation, fetchWeather } from '@/lib/intelligence/providers';
export const dynamic='force-dynamic';
const regionId=z.enum(REGION_IDS);
const schema=z.discriminatedUnion('action',[
  z.object({action:z.literal('sync'),region:regionId,provider:z.enum(['vegetation','sentinel','weather','market'])}),
  z.object({action:z.literal('import'),region:regionId,csv:z.string().min(1).max(1500000),source:z.string().min(1).max(600)}),
  z.object({action:z.literal('forecast'),region:regionId}),
  z.object({action:z.literal('settings'),region:regionId,latitude:z.number().min(23).max(29),longitude:z.number().min(82).max(90),radius_km:z.number().int().min(1).max(10),variety:z.string().trim().min(1).max(80)}),
]);
function json(data:unknown,status=200){return Response.json(data,{status,headers:{'Cache-Control':'no-store'}});}
export async function GET(request:Request){try{
  const url=new URL(request.url),id=regionId.parse(url.searchParams.get('region')??PRIMARY_REGION_ID);
  if(url.searchParams.get('export')==='weather-as-of'){
    const raw=url.searchParams.get('asOf')??new Date().toISOString();
    const instant=z.string().datetime({offset:true}).safeParse(raw);
    if(!instant.success||!Number.isFinite(Date.parse(raw)))return json({error:'Provide an ISO timestamp including a timezone.'},400);
    const region=await getRegion(id),asOf=new Date(raw).toISOString();
    const capture=await readWeatherCapture(db(),id,scopeFor(region),asOf);
    return json({region:id,scope:scopeFor(region),asOf,capture});
  }
  const bundle=await getBundle(id);
  if(url.searchParams.get('export')==='features'){const rows=featureRows(bundle.weeks,bundle.weather?.points??[],bundle.vegetation?.points??[],bundle.earthEngine?.points??[]);return new Response(csvText(rows),{headers:{'Content-Type':'text/csv;charset=utf-8','Content-Disposition':`attachment; filename="${id}-retrospective-features.csv"`,'Cache-Control':'no-store'}});}
  return json(bundle);
}catch(e){return json({error:e instanceof Error?e.message:'Unable to load data.'},400);}}
export async function POST(request:Request){
  const origin=request.headers.get('origin');if(origin&&origin!==new URL(request.url).origin)return json({error:'Cross-origin writes are not accepted.'},403);
  try {
    const raw=await request.text();if(raw.length>1700000)return json({error:'Request is too large.'},413);
    const input=schema.parse(JSON.parse(raw)),region=await getRegion(input.region);
    if(input.action==='settings'){await updateRegion({...region,...input});return json({ok:true});}
    if(input.action==='import'){const rows=parsePriceRows(input.csv,input.source,region);await savePrices(region,rows);return json({ok:true,count:rows.length});}
    if(input.action==='forecast'){const bundle=await getBundle(region.id);const forecast=await saveForecast(region,forecastPrices(bundle.prices));return json({ok:true,forecast});}
    try {
      const prior=await getBundle(region.id);const cached=input.provider==='vegetation'?prior.vegetation:input.provider==='sentinel'?prior.sentinel:input.provider==='weather'?prior.weather:null;
      if(cached&&(input.provider!=='vegetation'||('version' in cached&&cached.version===2))&&Date.now()-Date.parse(cached.provenance.fetchedAt)<15*60*1000){
        if(input.provider!=='weather')return json({ok:true,cached:true});
        const now=new Date().toISOString(),capture=await readWeatherCapture(db(),region.id,scopeFor(region),now);
        if(capture?.collectionDayIndia===indiaWeatherDay(now))return json({ok:true,cached:true});
      }
      if(input.provider==='market'){
        if(ACTIVE_REGION_IDS.includes(region.id)) {
          if(region.variety!=='Super Ponni')return json({error:'Select Super Ponni to check the pilot mandi series.'},409);
          const check=await refreshMandi(region);
          return json({ok:check.status==='complete',count:check.added,check,error:check.status==='complete'?undefined:'Some mandi sources were unavailable or conflicting. See source results.'},check.status==='complete'?200:502);
        }
        const records=await fetchMarket(region,runtimeSecrets().DATA_GOV_IN_API_KEY??'');
        if(!records.length)throw new Error('The current-day feed has no matching rows. Market reporting may be sparse; use a verified historical CSV.');
        const csv=csvText(records.map(r=>({date:r.arrival_date,price:r.modal_price,market:r.market,commodity:r.commodity,variety:r.variety})));
        const rows=parsePriceRows(csv,'data.gov.in · Agmarknet current-day feed · https://www.data.gov.in/resource/current-daily-price-various-commodities-various-markets-mandi',region);await savePrices(region,rows);return json({ok:true,count:rows.length});
      }
      const payload=input.provider==='vegetation'?await fetchVegetation(region):input.provider==='sentinel'?await fetchSentinel(region):await fetchWeather(region);
      const count='points' in payload?payload.points.length:payload.scenes.length;await saveSnapshot(region,input.provider,payload,count,'routine-sync');return json({ok:true,count});
    }catch(e){const error=e instanceof Error?e.message:'The provider request failed.';await saveFailure(region.id,input.provider,error);return json({error},502);}
  }catch(e){return json({error:e instanceof z.ZodError?e.issues.map(i=>`${i.path.join('.')}: ${i.message}`).join('; '):e instanceof Error?e.message:'Request failed.'},400);}
}
