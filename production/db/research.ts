import { db } from './intelligence';
import { DAY, today } from '@/lib/intelligence/domain';
import type { Evaluation, Region } from '@/lib/intelligence/types';
export async function researchData(region:Region) {
  const evaluation=await db().prepare('SELECT id,payload,created_at FROM research_evaluations WHERE region_id=? AND commodity=? AND variety=? AND invalidated_at IS NULL ORDER BY created_at DESC LIMIT 1').bind(region.id,region.commodity,region.variety).first<{id:string;payload:string;created_at:string}>();
  const e:Evaluation|null=evaluation?{...JSON.parse(evaluation.payload),id:evaluation.id,created_at:evaluation.created_at}:null;
  if(e)e.stale=e.target<today()||Date.parse(today())-Date.parse(e.asOf)>14*DAY;
  return {evaluation:e};
}
export async function saveEvaluation(region:Region,evaluation:Evaluation){const id=crypto.randomUUID(),created_at=new Date().toISOString();await db().prepare('INSERT INTO research_evaluations (id,region_id,commodity,variety,payload,created_at) VALUES (?,?,?,?,?,?)').bind(id,region.id,region.commodity,region.variety,JSON.stringify(evaluation),created_at).run();return {...evaluation,id,created_at};}
export async function confirmArea(region:Region,evidence:string){await db().prepare('UPDATE regions SET confirmed_at=?,area_evidence=? WHERE id=?').bind(new Date().toISOString(),evidence,region.id).run();}
