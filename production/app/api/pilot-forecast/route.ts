import { db, getRegion } from '@/db/intelligence';
import { pilotForecast } from '@/db/pilot-forecast';
import { ACTIVE_REGION_IDS } from '@/lib/intelligence/domain';

export const dynamic = 'force-dynamic';
const reply = (body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
async function handle(request:Request,commit:boolean) {
  const url=new URL(request.url), id=url.searchParams.get('region')??'';
  if (!ACTIVE_REGION_IDS.includes(id) || [...url.searchParams.keys()].some(k=>k!=='region')) {
    return reply({error:'Choose a pilot region. The server assigns the issuance time.'},400);
  }
  if (commit && request.headers.has('origin') && request.headers.get('origin')!==url.origin) return reply({error:'Cross-origin requests are disabled.'},403);
  try {
    const region=await getRegion(id);
    if (region.variety!=='Super Ponni'||region.commodity!=='Paddy(Common)') return reply({error:'The selected market series has changed.'},409);
    return reply(await pilotForecast(db(),region,commit));
  } catch {return reply({error:'Could not read or record the pilot benchmark. Retry the request.'},503);}
}
export const GET=(request:Request)=>handle(request,false);
export const POST=(request:Request)=>handle(request,true);
