import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_REGIONS, shiftDate, aggregateWeeks } from '../lib/intelligence/domain.ts';
import { autoregression, evaluatePrices, readiness } from '../lib/intelligence/research.ts';
import { informationDraft, normalizePhone } from '../lib/intelligence/pilot.ts';
const prices=Array.from({length:90},(_,i)=>({date:shiftDate('2023-01-02',i*7),price:2000+i*3+40*Math.sin(i*.2),source:'QA fixture'}));
test('model choice uses validation only, while held-out outcomes can change reported errors',()=>{
  const original=evaluatePrices(prices,'2026-10-12');
  const altered=evaluatePrices(prices.map((p,i)=>i>=78?{...p,price:p.price+1000}:p),'2026-10-12');
  assert.equal(original.selected,altered.selected);
  for(const score of original.scores){const next=altered.scores.find(s=>s.model===score.model);assert.equal(score.validationMAE,next.validationMAE);assert.equal(score.tests[0].predicted,next.tests[0].predicted);assert.equal(score.tests.length,12);}
  assert.ok(original.scores.some(s=>s.model==='Seasonal 52-week'));
  assert.equal(original.stale,true);assert.throws(()=>evaluatePrices(prices.slice(0,39)));
});
test('constant-price autoregression stays finite and calendar gaps prevent comparison',()=>{
  assert.equal(autoregression(Array(30).fill(2100)),2100);
  assert.throws(()=>evaluatePrices(prices.filter((_,i)=>i!==65)));
});
test('readiness exposes sparse and missing price weeks rather than inventing coverage',()=>{
  const rows=prices.filter((_,i)=>i!==20),bundle={region:DEFAULT_REGIONS[0],prices:rows,weeks:aggregateWeeks(rows),vegetation:null,weather:null};
  const report=readiness(bundle);assert.equal(report.missingWeeks,1);assert.equal(report.sparseWeeks,89);assert.equal(report.featureWeeks,0);assert.ok(report.issues.some(x=>x.includes('field confirmation')));
});
test('consent controls drafts and phone normalization preserves Indian mobile identity',()=>{
  assert.equal(normalizePhone('70123 45678'),'+917012345678');assert.equal(normalizePhone('+91 70123 45678'),'+917012345678');assert.throws(()=>normalizePhone('123'));
  const p={consent:'granted',language:'en'};assert.match(informationDraft(p,'Gulabbagh'),/Sale advice is not available/);assert.match(informationDraft(p,'Gulabbagh'),/STOP/);assert.throws(()=>informationDraft({...p,consent:'withdrawn'},'Gulabbagh'));
});
