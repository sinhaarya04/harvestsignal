import { z } from 'zod';
import { getBundle, getRegion, saveFailure, saveSnapshot } from '@/db/intelligence';
import { addFeedback, addParticipant, backupData, changeConsent, confirmArea, createDraft, researchData, saveEvaluation } from '@/db/research';
import { PRIMARY_REGION_ID, REGION_IDS, csvText, dateISO, shiftDate, today } from '@/lib/intelligence/domain';
import { fetchVegetation, fetchWeather } from '@/lib/intelligence/providers';
import { evaluatePrices, readiness } from '@/lib/intelligence/research';
import { earthEngineRows } from '@/lib/intelligence/earth-engine';
export const dynamic='force-dynamic';
const regionId=z.enum(REGION_IDS);
const evidence=z.string().trim().min(8).max(600),participantId=z.string().uuid();
const schema=z.discriminatedUnion('action',[
  z.object({action:z.literal('backfill'),region:regionId,provider:z.enum(['vegetation','weather']),year:z.number().int().min(2016).max(new Date().getUTCFullYear()),cursor:z.string().optional()}),
  z.object({action:z.literal('evaluate'),region:regionId}),
  z.object({action:z.literal('confirm-area'),region:regionId,evidence}),
  z.object({action:z.literal('participant'),region:regionId,name:z.string().trim().min(2).max(100),phone:z.string().max(30),language:z.enum(['hi','en']),evidence,consent:z.literal(true)}),
  z.object({action:z.literal('consent'),region:regionId,id:participantId,consent:z.enum(['granted','withdrawn']),evidence}),
  z.object({action:z.literal('draft'),region:regionId,id:participantId}),
  z.object({action:z.literal('feedback'),region:regionId,id:participantId,kind:z.enum(['useful','unclear','not_useful','sale']),note:z.string().trim().min(1).max(1000),sale_price:z.number().positive().max(100000).optional(),sale_date:z.string().optional()}),
]);
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export async function GET(request:Request){try{
  const url=new URL(request.url),id=regionId.parse(url.searchParams.get('region')??PRIMARY_REGION_ID),bundle=await getBundle(id);
  if(url.searchParams.get('export')==='earth-engine')return new Response(csvText(bundle.earthEngine?earthEngineRows(bundle.region,bundle.earthEngine):[]),{headers:{'Content-Type':'text/csv;charset=utf-8','Content-Disposition':`attachment; filename="${id}-earth-engine-monthly.csv"`,'Cache-Control':'no-store'}});
  if(url.searchParams.get('export')==='backup')return new Response(JSON.stringify(await backupData(bundle.region),null,2),{headers:{'Content-Type':'application/json','Content-Disposition':`attachment; filename="harvestsignal-${id}-backup-${today()}.json"`,'Cache-Control':'no-store'}});
  if(url.searchParams.get('export')==='prices')return new Response(csvText(bundle.prices.map(p=>({...p,market:bundle.region.name,commodity:bundle.region.commodity,variety:bundle.region.variety,unit:'INR/quintal'}))),{headers:{'Content-Type':'text/csv;charset=utf-8','Content-Disposition':`attachment; filename="${id}-prices.csv"`,'Cache-Control':'no-store'}});
  if(url.searchParams.get('export')==='bundle')return json(bundle);
  const pilot=await researchData(bundle.region);
  if(url.searchParams.get('export')==='drafts'){
    const eligible=new Map(pilot.participants.filter(p=>p.consent==='granted').map(p=>[p.id,p]));
    return new Response(csvText(pilot.drafts.filter(d=>d.status==='draft'&&eligible.has(d.participant_id)).map(d=>({draft_id:d.id,participant_id:d.participant_id,phone:eligible.get(d.participant_id)!.phone,language:d.language,text:d.text,status:'draft_not_sent',created_at:d.created_at}))),{headers:{'Content-Type':'text/csv;charset=utf-8','Content-Disposition':`attachment; filename="${id}-message-drafts.csv"`,'Cache-Control':'no-store'}});
  }
  return json({...pilot,readiness:readiness(bundle)});
}catch(e){return json({error:e instanceof Error?e.message:'Unable to load research workspace.'},400);}}
export async function POST(request:Request){
  const origin=request.headers.get('origin');if(origin&&origin!==new URL(request.url).origin)return json({error:'Cross-origin writes are not accepted.'},403);
  try{
    const raw=await request.text();if(raw.length>10000)return json({error:'Request is too large.'},413);
    const input=schema.parse(JSON.parse(raw)),region=await getRegion(input.region);
    if(input.action==='evaluate'){const bundle=await getBundle(region.id);return json({ok:true,evaluation:await saveEvaluation(region,evaluatePrices(bundle.prices))});}
    if(input.action==='confirm-area'){await confirmArea(region,input.evidence);return json({ok:true});}
    if(input.action==='participant')return json({ok:true,id:await addParticipant(region,input)});
    if(input.action==='consent'){await changeConsent(region,input.id,input.consent,input.evidence);return json({ok:true});}
    if(input.action==='draft')return json({ok:true,...await createDraft(region,input.id)});
    if(input.action==='feedback'){
      if(input.kind==='sale'){if(input.sale_price===undefined||!input.sale_date)throw Error('Sale feedback requires both a price in INR/quintal and a sale date.');dateISO(input.sale_date);if(input.sale_date>today())throw Error('Sale date cannot be in the future.');}
      else if(input.sale_price!==undefined||input.sale_date)throw Error('Sale fields are accepted only for sale feedback.');
      await addFeedback(region,input.id,input);return json({ok:true});
    }
    const start=`${input.year}-01-01`,end=`${input.year}-12-31`;
    if(start>shiftDate(today(),-14))throw Error('No publishable history is available in this year yet.');
    if(input.cursor){dateISO(input.cursor);if(input.cursor<start||input.cursor>end)throw Error('Cursor must be within the requested year.');}
    try{
      const prior=await getBundle(region.id);
      const weatherEnd=end<shiftDate(today(),-14)?end:shiftDate(today(),-14);
      if(input.provider==='weather'&&prior.weather){const dates=new Set(prior.weather.points.map(p=>p.date));let complete=true;for(let day=start;day<=weatherEnd;day=shiftDate(day,1))if(!dates.has(day)){complete=false;break;}if(complete)return json({ok:true,count:0,nextCursor:null,cached:true});}
      const payload=input.provider==='weather'?await fetchWeather(region,{start,end}):await fetchVegetation(region,{start,end,cursor:input.cursor,skipDates:prior.vegetation?.points.map(p=>p.date)});
      const count=payload.points.length;
      if(count)await saveSnapshot(region,input.provider,payload,count);
      return json({ok:true,count,nextCursor:'nextCursor' in payload?payload.nextCursor:null});
    }catch(e){await saveFailure(region.id,input.provider,e instanceof Error?e.message:'History request failed.');return json({error:e instanceof Error?e.message:'History request failed.'},502);}
  }catch(e){return json({error:e instanceof z.ZodError?e.issues.map(i=>`${i.path.join('.')}: ${i.message}`).join('; '):e instanceof Error?e.message:'Request failed.'},400);}
}
