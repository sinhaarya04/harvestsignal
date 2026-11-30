import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aggregateWeeks, contiguousTail, csvText, dateISO, DEFAULT_REGIONS, featureRows, forecastPrices, parsePriceRows, qualityNDVI, shiftDate } from '../lib/intelligence/domain.ts';
const region=DEFAULT_REGIONS[0];
test('MODIS QA rejects fill, cloud/snow and marginal pixels; all rejected remains null',()=>{
 const point=qualityNDVI([8000,7000,-3000,20000,4000],[0,1,0,0,0],'2026-08-29');
 assert.equal(point.ndvi,.6);assert.equal(point.validPixels,2);assert.equal(point.coverage,40);
 assert.equal(point.usablePixels,3);assert.equal(point.marginalNDVI,.6333);
 assert.equal(qualityNDVI([8000],[1],'2026-08-29').ndvi,null);
 assert.throws(()=>qualityNDVI([8000],[0,0],'2026-08-29'));
 assert.equal(point.compositeEnd,'2026-09-13');
});
test('calendar dates, units, source and single-series identity are validated before import',()=>{
 assert.equal(dateISO('02/09/2026'),'2026-09-02');assert.throws(()=>dateISO('2026-02-30'));
 assert.throws(()=>parsePriceRows('date,price\n2026-09-02,-1','test fixture',region));
 assert.throws(()=>parsePriceRows('date,price\n2026-09-02,2000\n2026-09-02,2100','test fixture',region));
 assert.throws(()=>parsePriceRows('date,price,market\n2026-09-02,2000,Other','test fixture',region));
 assert.throws(()=>parsePriceRows('date,price\n2026-09-02,2000','',region));
 assert.throws(()=>parsePriceRows('date,price,unit\n2026-09-02,2100,INR/kg','test fixture',region));
 assert.equal(parsePriceRows('arrival_date,modal_price\n02/09/2026,"2,100"','test fixture',region)[0].price,2100);
});
test('weekly medians exclude unfinished weeks, preserve gaps, and never interpolate',()=>{
 const rows=[{date:'2026-08-31',price:2100,source:'fixture'},{date:'2026-09-01',price:2300,source:'fixture'},{date:'2026-09-14',price:2400,source:'fixture'},{date:'2026-09-21',price:2500,source:'fixture'}];
 const weeks=aggregateWeeks(rows,'2026-09-22');assert.equal(weeks.length,2);assert.equal(weeks[0].price,2200);assert.equal(weeks[0].end,'2026-09-06');assert.equal(contiguousTail(weeks).length,1);
});
test('forecast holdouts use only earlier prices and stale history stays labeled',()=>{
 const prices=Array.from({length:24},(_,i)=>({date:shiftDate('2025-01-06',i*7),price:2000+i*10,source:'test fixture'}));
 const forecast=forecastPrices(prices,'2026-10-12');assert.equal(forecast.tests.length,12);assert.equal(forecast.stale,true);assert.equal(forecast.target,shiftDate(forecast.asOf,7));
 const changed=prices.map((p,i)=>i===23?{...p,price:5000}:p),next=forecastPrices(changed,'2026-10-12');
 assert.equal(forecast.tests.at(-1).prediction,next.tests.at(-1).prediction);
 assert.throws(()=>forecastPrices(prices.slice(0,10),'2026-10-12'));
});
test('feature join respects composite end and does not invent complete rainfall weeks',()=>{
 const rows=featureRows([{start:'2026-09-07',end:'2026-09-13',price:2000,observations:2}], [{date:'2026-09-07',temperature:30,rainfall:2}], [qualityNDVI([8000],[0],'2026-09-01')]);
 assert.equal(rows[0].ndvi,null);assert.equal(rows[0].rainfall_mm,null);assert.equal(rows[0].rainfall_days,1);assert.equal(rows[0].publication_times_known,false);
 assert.match(csvText([{ndvi:-.1,note:'=formula'}]),/"-0.1","'=formula"/);
});
