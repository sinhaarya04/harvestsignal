import { z } from 'zod';
import { getRegion } from '@/db/intelligence';
import { boundaryData, boundaryHistory, saveBoundaryReview } from '@/db/boundaries';
import { REVIEW_STATUSES } from '@/lib/intelligence/boundaries';
import { PRIMARY_REGION_ID, REGION_IDS } from '@/lib/intelligence/domain';
export const dynamic='force-dynamic';
const regionId=z.enum(REGION_IDS);
const schema=z.object({region:regionId,scope:z.string().max(100),datasetVersion:z.string().regex(/^[a-f0-9]{64}$/),featureId:z.string().min(1).max(80),status:z.enum(REVIEW_STATUSES),evidenceSource:z.string().trim().min(8).max(600),notes:z.string().trim().min(10).max(1200),reviewer:z.string().trim().min(2).max(100),reviewDate:z.string().max(10),evidenceCompared:z.literal(true)}).strict();
const json=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
export async function GET(request:Request){try{
  const url=new URL(request.url),region=await getRegion(regionId.parse(url.searchParams.get('region')??PRIMARY_REGION_ID));
  if(url.searchParams.has('feature'))return json({history:await boundaryHistory(region,z.string().min(1).max(80).parse(url.searchParams.get('feature')))});
  return json(await boundaryData(region));
}catch(e){return json({error:e instanceof Error?e.message:'Unable to load candidate boundaries.'},400);}}
export async function POST(request:Request){
  const origin=request.headers.get('origin');if(origin&&origin!==new URL(request.url).origin)return json({error:'Cross-origin writes are not accepted.'},403);
  try{
    const raw=await request.text();if(raw.length>10000)return json({error:'Request is too large.'},413);
    const input=schema.parse(JSON.parse(raw)),region=await getRegion(input.region);
    await saveBoundaryReview(region,input);
    return json({ok:true,...await boundaryData(region)});
  }catch(e){return json({error:e instanceof z.ZodError?e.issues.map(i=>`${i.path.join('.')}: ${i.message}`).join('; '):e instanceof Error?e.message:'Unable to save boundary review.'},400);}
}
