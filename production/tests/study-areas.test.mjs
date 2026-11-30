import assert from 'node:assert/strict';
import test from 'node:test';
import { ACTIVE_REGION_IDS, DEFAULT_REGIONS, aggregateWeeks, contiguousTail, } from '../lib/intelligence/domain.ts';
import { pilotPriceArchive } from '../lib/intelligence/price-archive.ts';

test('new study areas use exact checked government series with uninterrupted weekly prices',()=>{
  for(const id of ACTIVE_REGION_IDS){
    const region=DEFAULT_REGIONS.find(r=>r.id===id),archive=pilotPriceArchive(region);
    assert.equal(archive.rows.length,103);assert.equal(archive.info.grade,'FAQ');
    assert.equal(archive.rows.at(-1).date,'2026-03-31');
    assert.equal(contiguousTail(aggregateWeeks(archive.rows,'2026-10-13')).length,18);
    assert.ok(archive.rows.every(r=>r.source.includes('source SHA256')));
    assert.equal(pilotPriceArchive({...region,variety:'Common'}),null);
    assert.equal(pilotPriceArchive({...region,name:'Another market'}),null);
  }
});
test('original satellite areas remain separate from new market areas',()=>{
  for(const id of ['gulabbagh','bikramganj','bihar-sharif']){
    const region=DEFAULT_REGIONS.find(r=>r.id===id);
    assert.ok(region);assert.equal(pilotPriceArchive(region),null);
  }
});
