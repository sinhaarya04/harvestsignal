import { z } from 'zod';
import { getRegions, saveEarthEngineImports } from '@/db/intelligence';
import { earthEngineScript, parseEarthEngineCSV } from '@/lib/intelligence/earth-engine';
export const dynamic='force-dynamic';
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(request:Request){
  const origin=request.headers.get('origin');if(origin&&origin!==new URL(request.url).origin)return json({error:'Cross-origin writes are not accepted.'},403);
  try{
    const raw=await request.text();if(raw.length>1700000)return json({error:'Request is too large.'},413);
    const {csv}=z.object({csv:z.string().min(1).max(1500000)}).parse(JSON.parse(raw));
    const regions=await getRegions(),payloads=parseEarthEngineCSV(csv,regions);
    const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(csv)))].map(v=>v.toString(16).padStart(2,'0')).join('');
    for(const payload of Object.values(payloads)){payload.inputSha256=hash;for(const point of payload.points)point.inputSha256=hash;}
    await saveEarthEngineImports(regions,payloads);
    return json({ok:true,counts:Object.fromEntries(Object.entries(payloads).map(([id,p])=>[id,p.points.length])),inputSha256:hash});
  }catch(e){return json({error:e instanceof Error?e.message:'Earth Engine import failed.'},400);}
}

export async function GET(){
  return new Response(earthEngineScript((await getRegions()).filter(r=>r.study_role==='active')),{headers:{'Content-Type':'application/javascript; charset=utf-8','Content-Disposition':'attachment; filename=HarvestSignal_Earth_Engine.js','Cache-Control':'no-store'}});
}
