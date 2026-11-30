import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aggregateWeeks, contiguousTail, csvText, dateISO, DEFAULT_REGIONS, featureRows, forecastPrices, parsePriceRows, qualityNDVI, shiftDate } from '../lib/intelligence/domain.ts';
const region=DEFAULT_REGIONS[0];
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
