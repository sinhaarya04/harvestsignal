import { aggregateWeeks, contiguousTail, DAY, featureRows, shiftDate, today, trend } from './domain.ts';
import type { Bundle, DailyPrice, Evaluation, ModelScore, Readiness } from './types';
const rounded=(x:number)=>Math.round(x*100)/100;

// Four-lag ridge autoregression. The standardization and coefficients use past observations only.
export function autoregression(values:number[]) {
  const center=values.reduce((a,b)=>a+b,0)/values.length;
  const scale=Math.sqrt(values.reduce((s,v)=>s+(v-center)**2,0)/values.length)||1;
  const z=values.map(v=>(v-center)/scale),p=5;
  const a=Array.from({length:p},()=>Array(p+1).fill(0) as number[]);
  for(let i=4;i<z.length;i++){const x=[1,...z.slice(i-4,i).reverse()];for(let j=0;j<p;j++){for(let k=0;k<p;k++)a[j][k]+=x[j]*x[k];a[j][p]+=x[j]*z[i];}}
  for(let j=1;j<p;j++)a[j][j]+=1; // Fixed regularization, never tuned on the holdout.
  for(let j=0;j<p;j++){let best=j;for(let k=j+1;k<p;k++)if(Math.abs(a[k][j])>Math.abs(a[best][j]))best=k;[a[j],a[best]]=[a[best],a[j]];if(Math.abs(a[j][j])<1e-10)return values.at(-1)!;
    const pivot=a[j][j];for(let k=j;k<=p;k++)a[j][k]/=pivot;
    for(let k=0;k<p;k++)if(k!==j){const factor=a[k][j];for(let l=j;l<=p;l++)a[k][l]-=factor*a[j][l];}}
  const x=[1,...z.slice(-4).reverse()];return Math.max(1,center+scale*x.reduce((s,v,i)=>s+v*a[i][p],0));
}
export function evaluatePrices(prices:DailyPrice[],asOf=today()):Evaluation {
  const history=contiguousTail(aggregateWeeks(prices,asOf)).slice(-260);
  if(history.length<40)throw Error(`Need 40 consecutive completed weeks for separate validation and holdout periods; found ${history.length}.`);
  const values=history.map(w=>w.price),validationStart=values.length-24,holdoutStart=values.length-12;
  const models:[string,(v:number[])=>number][]=[['Last price',v=>v.at(-1)!],['Four-week mean',v=>v.slice(-4).reduce((s,x)=>s+x,0)/4],['Four-week trend',trend],['Ridge AR(4)',autoregression]];
  if(validationStart>=52)models.push(['Seasonal 52-week',v=>v[v.length-52]]);
  const validationErrors=new Map<string,number[]>();
  const scores:ModelScore[]=models.map(([model,predict])=>{
    const errors:number[]=[],tests:ModelScore['tests']=[];
    for(let i=validationStart;i<values.length;i++){
      const prediction=predict(values.slice(0,i));
      if(i<holdoutStart)errors.push(Math.abs(prediction-values[i]));else tests.push({date:history[i].end,actual:values[i],predicted:rounded(prediction),previous:values[i-1]});
    }
    validationErrors.set(model,errors);
    return {model,validationMAE:rounded(errors.reduce((s,x)=>s+x,0)/errors.length),holdoutMAE:rounded(tests.reduce((s,t)=>s+Math.abs(t.actual-t.predicted),0)/tests.length),holdoutRMSE:rounded(Math.sqrt(tests.reduce((s,t)=>s+(t.actual-t.predicted)**2,0)/tests.length)),directionAccuracy:rounded(tests.filter(t=>Math.sign(t.actual-t.previous)===Math.sign(t.predicted-t.previous)).length/tests.length*100),tests};
  });
  // Select using the 12 validation weeks. Held-out results never choose the model.
  const selected=[...scores].sort((a,b)=>a.validationMAE-b.validationMAE)[0].model;
  const predicted=rounded(models.find(([m])=>m===selected)![1](values));
  const residuals=validationErrors.get(selected)!.sort((a,b)=>a-b),radius=residuals[Math.min(residuals.length-1,Math.ceil(.9*residuals.length)-1)];
  const last=history.at(-1)!;
  return {selected,predicted,target:shiftDate(last.end,7),asOf:last.end,stale:shiftDate(last.end,7)<asOf||Date.parse(asOf)-Date.parse(last.end)>14*DAY,weeks:history.length,trainingEnd:history[validationStart-1].end,validationEnd:history[holdoutStart-1].end,holdoutStart:history[holdoutStart].end,scores,interval:[rounded(Math.max(0,predicted-radius)),rounded(predicted+radius)],note:'Price-only research. Expanding training window; fixed candidates selected on 12 validation weeks, reported on a separate 12-week holdout. Seasonal baseline is included only with 52 prior weeks. Range uses the 90th percentile of 12 validation errors; it is descriptive, not calibrated. No farmer recommendation is approved by this test.'};
}
export function readiness(bundle:Bundle):Readiness {
  const weeks=bundle.weeks,consecutive=contiguousTail(weeks).length;
  const possible=weeks.length?Math.round((Date.parse(weeks.at(-1)!.start)-Date.parse(weeks[0].start))/(7*DAY))+1:0;
  const features=featureRows(weeks,bundle.weather?.points??[],bundle.vegetation?.points??[]);
  const last=bundle.prices.at(-1)?.date??null,age=last?Math.floor((Date.parse(today())-Date.parse(last))/DAY):null;
  const issues:string[]=[];
  if(!bundle.region.confirmed_at)issues.push('Farming-area coordinates need field confirmation.');
  if(!last)issues.push('Verified market-price history is missing.');else if(age!>14)issues.push(`Latest price is ${age} days old.`);
  if(consecutive<40)issues.push(`Model comparison needs 40 consecutive completed weeks; ${consecutive} available.`);
  if(possible>weeks.length)issues.push(`${possible-weeks.length} price weeks have no observations.`);
  const strict=(bundle.vegetation?.points??[]).filter(p=>p.ndvi!==null&&p.coverage>=50).length;
  if(!strict)issues.push('No MODIS composites have at least 50% good-quality pixels.');
  issues.push('Historical provider publication times are unknown; environmental model tests remain retrospective.');
  return {observedWeeks:weeks.length,consecutiveWeeks:consecutive,missingWeeks:possible-weeks.length,sparseWeeks:weeks.filter(w=>w.observations<3).length,lastPrice:last,priceAgeDays:age,weatherDays:bundle.weather?.points.length??0,vegetationComposites:bundle.vegetation?.points.length??0,strictComposites:strict,featureWeeks:features.filter(f=>f.rainfall_days===7&&f.temperature_days===7&&f.ndvi!==null&&(f.ndvi_good_pixel_coverage??0)>=50&&f.ndvi_age_days!<=32).length,issues};
}
