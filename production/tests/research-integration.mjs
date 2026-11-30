import assert from 'node:assert/strict';
const base=process.env.HARVEST_TEST_URL??'http://127.0.0.1:5180';
if(!['127.0.0.1','localhost'].includes(new URL(base).hostname))throw Error('QA fixtures are loopback-only.');
const region='bihar-sharif';
async function call(path,body,expected=200){const r=await fetch(`${base}/api/${path}`,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({region,...body})}:undefined);const raw=await r.text();let data;try{data=JSON.parse(raw);}catch{data={error:raw};}assert.equal(r.status,expected,raw);return data;}
const original=(await call(`intelligence?region=${region}`)).region;
try{
 await call('intelligence',{action:'settings',...original,variety:'__QA_RESEARCH__'});
 const csv='date,price\n'+Array.from({length:90},(_,i)=>`${new Date(Date.UTC(2023,0,2)+i*7*86400000).toISOString().slice(0,10)},${2000+i*3+Math.round(40*Math.sin(i*.2))}`).join('\n');
 await call('intelligence',{action:'import',csv,source:'__QA_INTEGRATION__ test fixture'});
 const result=await call('research',{action:'evaluate'});assert.equal(result.evaluation.scores[0].tests.length,12);
 assert.ok((await call(`research?region=${region}`)).evaluation.id);
 await call('intelligence',{action:'import',csv,source:'__QA_INTEGRATION__ test fixture'});
 assert.equal((await call(`research?region=${region}`)).evaluation,null);
 const backup=await call(`research?region=${region}&export=backup`);assert.ok(backup.research_evaluations.some(e=>e.invalidated_at));
 await call('research',{action:'participant',name:'__QA Participant__',phone:'7012345678',language:'en',evidence:'__QA_INTEGRATION__ fixture consent',consent:false},400);
 const enrolment=await call('research',{action:'participant',name:'__QA Participant__',phone:'7012345678',language:'en',evidence:'__QA_INTEGRATION__ fixture consent',consent:true});
 const id=enrolment.id;await call('research',{action:'draft',id});await call('research',{action:'draft',id});
 let pilot=await call(`research?region=${region}`);assert.equal(pilot.drafts.filter(d=>d.participant_id===id).length,1,'Repeated draft request is idempotent.');
 const count=(await call(`intelligence?region=${region}`)).prices.length;
 await call('research',{action:'feedback',id,kind:'sale',note:'__QA_INTEGRATION__ fixture sale',sale_price:1800,sale_date:'2026-09-01'});
 assert.equal((await call(`intelligence?region=${region}`)).prices.length,count,'Farmer sale feedback must not enter the mandi series.');
 await call('research',{action:'consent',id,consent:'withdrawn',evidence:'__QA_INTEGRATION__ opt-out fixture'});
 pilot=await call(`research?region=${region}`);assert.equal(pilot.drafts.find(d=>d.participant_id===id).status,'revoked');
 await call('research',{action:'draft',id},400);await call('research',{action:'feedback',id,kind:'useful',note:'fixture'},400);
 const exportText=await(await fetch(`${base}/api/research?region=${region}&export=drafts`)).text();assert.ok(!exportText.includes('7012345678'));
 await call('research',{action:'feedback',id:'00000000-0000-4000-8000-000000000000',kind:'useful',note:'fixture'},400);
 const cross=await fetch(`${base}/api/research`,{method:'POST',headers:{Origin:'https://untrusted.example','Content-Type':'application/json'},body:JSON.stringify({action:'evaluate',region})});assert.equal(cross.status,403);
 console.log('PASS: saved evaluations, retained invalidated audit records, explicit consent, idempotent drafts, opt-out revocation, separate sale feedback, study-area identity, cross-origin writes.');
}finally{await call('intelligence',{action:'settings',...original});}
