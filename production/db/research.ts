import { db } from './intelligence';
import { DAY, today } from '@/lib/intelligence/domain';
import { informationDraft, normalizePhone } from '@/lib/intelligence/pilot';
import type { Evaluation, MessageDraft, Participant, PilotFeedback, Region } from '@/lib/intelligence/types';
export async function researchData(region:Region) {
  const [evaluation,participants,feedback,drafts]=await Promise.all([
    db().prepare('SELECT id,payload,created_at FROM research_evaluations WHERE region_id=? AND commodity=? AND variety=? AND invalidated_at IS NULL ORDER BY created_at DESC LIMIT 1').bind(region.id,region.commodity,region.variety).first<{id:string;payload:string;created_at:string}>(),
    db().prepare('SELECT * FROM participants WHERE region_id=? ORDER BY created_at DESC').bind(region.id).all<Participant>(),
    db().prepare('SELECT f.* FROM pilot_feedback f JOIN participants p ON p.id=f.participant_id WHERE p.region_id=? ORDER BY f.created_at DESC LIMIT 100').bind(region.id).all<PilotFeedback>(),
    db().prepare('SELECT * FROM message_drafts WHERE region_id=? ORDER BY created_at DESC LIMIT 100').bind(region.id).all<MessageDraft>(),
  ]);
  const e:Evaluation|null=evaluation?{...JSON.parse(evaluation.payload),id:evaluation.id,created_at:evaluation.created_at}:null;
  if(e)e.stale=e.target<today()||Date.parse(today())-Date.parse(e.asOf)>14*DAY;
  return {evaluation:e,participants:participants.results,feedback:feedback.results,drafts:drafts.results};
}
export async function saveEvaluation(region:Region,evaluation:Evaluation){const id=crypto.randomUUID(),created_at=new Date().toISOString();await db().prepare('INSERT INTO research_evaluations (id,region_id,commodity,variety,payload,created_at) VALUES (?,?,?,?,?,?)').bind(id,region.id,region.commodity,region.variety,JSON.stringify(evaluation),created_at).run();return {...evaluation,id,created_at};}
export async function confirmArea(region:Region,evidence:string){await db().prepare('UPDATE regions SET confirmed_at=?,area_evidence=? WHERE id=?').bind(new Date().toISOString(),evidence,region.id).run();}
export async function addParticipant(region:Region,input:{name:string;phone:string;language:string;evidence:string}) {
  const phone=normalizePhone(input.phone),id=crypto.randomUUID(),at=new Date().toISOString();
  const prior=await db().prepare('SELECT id FROM participants WHERE phone=?').bind(phone).first();if(prior)throw Error('This mobile number is already registered. Update its consent record instead.');
  await db().batch([
    db().prepare('INSERT INTO participants (id,region_id,name,phone,language,consent,consent_at,consent_evidence,created_at) VALUES (?,?,?,?,?,?,?,?,?)').bind(id,region.id,input.name,phone,input.language,'granted',at,input.evidence,at),
    db().prepare('INSERT INTO consent_events (id,participant_id,consent,evidence,created_at) VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),id,'granted',input.evidence,at),
  ]);return id;
}
export async function participantInRegion(region:Region,id:string){const p=await db().prepare('SELECT * FROM participants WHERE id=? AND region_id=?').bind(id,region.id).first<Participant>();if(!p)throw Error('Participant not found in this study area.');return p;}
export async function changeConsent(region:Region,id:string,consent:string,evidence:string){await participantInRegion(region,id);const at=new Date().toISOString();const statements=[
  db().prepare('UPDATE participants SET consent=?,consent_at=?,consent_evidence=? WHERE id=?').bind(consent,at,evidence,id),
  db().prepare('INSERT INTO consent_events (id,participant_id,consent,evidence,created_at) VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),id,consent,evidence,at),
];if(consent==='withdrawn')statements.push(db().prepare("UPDATE message_drafts SET status='revoked' WHERE participant_id=? AND status='draft'").bind(id));await db().batch(statements);}
export async function createDraft(region:Region,id:string){const p=await participantInRegion(region,id);const text=informationDraft(p,region.name);const existing=await db().prepare("SELECT id FROM message_drafts WHERE participant_id=? AND text=? AND status='draft'").bind(id,text).first();if(existing)return existing;
  const draftId=crypto.randomUUID();await db().prepare('INSERT INTO message_drafts (id,participant_id,region_id,text,language,status,created_at) VALUES (?,?,?,?,?,?,?)').bind(draftId,id,region.id,text,p.language,'draft',new Date().toISOString()).run();return {id:draftId};}
export async function addFeedback(region:Region,id:string,input:{kind:string;note:string;sale_price?:number;sale_date?:string}){const p=await participantInRegion(region,id);if(p.consent!=='granted')throw Error('Record fresh consent before collecting participant feedback.');await db().prepare('INSERT INTO pilot_feedback (id,participant_id,kind,note,sale_price,sale_date,created_at) VALUES (?,?,?,?,?,?,?)').bind(crypto.randomUUID(),id,input.kind,input.note,input.sale_price??null,input.sale_date??null,new Date().toISOString()).run();}
export async function backupData(region:Region){const tables=['regions','snapshots','ingestion_runs','market_prices','forecast_runs','research_evaluations','participants','message_drafts','boundary_reviews'];const result:Record<string,unknown>={schemaVersion:3,exportedAt:new Date().toISOString(),regionId:region.id};
  for(const table of tables){const condition=table==='regions'?'id':'region_id';result[table]=(await db().prepare(`SELECT * FROM ${table} WHERE ${condition}=?`).bind(region.id).all()).results;}
  for(const table of ['consent_events','pilot_feedback'])result[table]=(await db().prepare(`SELECT f.* FROM ${table} f JOIN participants p ON p.id=f.participant_id WHERE p.region_id=?`).bind(region.id).all()).results;
  return result;
}
