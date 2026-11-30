import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { csvText, DEFAULT_REGIONS, featureRows } from '../lib/intelligence/domain.ts';
import { EE_SOURCE, earthEngineScript, parseEarthEngineCSV } from '../lib/intelligence/earth-engine.ts';
const row={schema_version:2,region:'gulabbagh',latitude:25.81,longitude:87.51,radius_m:2000,crs:'EPSG:32645',area_status:'approximate_market_centre',sampling:'pixel_centres_unweighted',grid_transform:'10,0,0,0,-10,0',month_start:'2026-08-01',month_end:'2026-08-31',ndvi:.71,valid_pixels:600,mapped_cropland_pixels:1000,coverage_percent:60,scene_count:8,resolution_m:10,mask_year:2021,publication_times_known:false,exported_at:'2026-10-12T23:00:00.000Z',dataset:'COPERNICUS/S2_SR_HARMONIZED',mask_dataset:'ESA/WorldCover/v200',source:EE_SOURCE};
const parse=rows=>parseEarthEngineCSV(csvText(rows),DEFAULT_REGIONS,'2026-10-12');
test('Earth Engine importer validates scope, metadata and completed months',()=>{
  const points=parse([row]).gulabbagh.points;assert.equal(points.length,1);assert.equal(points[0].coverage,60);
  assert.throws(()=>parse([{...row,latitude:25.82}]),/coordinates/);
  assert.throws(()=>parse([{...row,month_end:'2026-08-30'}]),/completed/);
  assert.throws(()=>parse([{...row,month_start:'2026-10-01',month_end:'2026-10-31'}]),/completed/);
  assert.throws(()=>parse([{...row,dataset:'invented'}]),/metadata/);
  assert.throws(()=>parse([row,row]),/duplicate/);
});
test('Earth Engine coverage inconsistency and missing-pixel means are rejected',()=>{
  assert.throws(()=>parse([{...row,coverage_percent:100.2}]),/coverage/);
  assert.throws(()=>parse([{...row,valid_pixels:1200,coverage_percent:100}]),/exceed/);
  assert.throws(()=>parse([{...row,coverage_percent:61}]),/coverage does not match/);
  assert.throws(()=>parse([{...row,ndvi:''}]),/inconsistent/);
  const p=parse([{...row,ndvi:'',valid_pixels:0,scene_count:0,coverage_percent:0}]).gulabbagh.points[0];assert.equal(p.ndvi,null);
});
test('monthly joins never use an unfinished month or low-coverage observation',()=>{
  const base=parse([row]).gulabbagh.points[0];
  const months=[base,{...base,date:'2026-09-01',monthEnd:'2026-09-30',coverage:10,ndvi:.95}];
  const weeks=[{start:'2026-08-24',end:'2026-08-30',price:2000,observations:3},{start:'2026-09-28',end:'2026-10-04',price:2010,observations:3}];
  const joined=featureRows(weeks,[],[],months);assert.equal(joined[0].sentinel_monthly_ndvi,null);assert.equal(joined[1].sentinel_monthly_ndvi,.71);assert.equal(joined[1].sentinel_month_end,'2026-08-31');assert.equal(joined[1].publication_times_known,false);
});

test('downloaded Earth Engine script tracks the source and current configured areas',()=>{
  const source=readFileSync(new URL('../research/earth_engine_monthly.js',import.meta.url),'utf8');
  const template=JSON.parse(readFileSync(new URL('../data/earth-engine-script.json',import.meta.url),'utf8'));
  assert.equal(template.source,source);
  const generated=earthEngineScript([{...DEFAULT_REGIONS[0],latitude:25.82,radius_km:3}]);
  assert.match(generated,/\"lat\": 25.82/);assert.match(generated,/\"radius\": 3000/);
  assert.ok(!generated.includes("id:'bikramganj'"));assert.ok(generated.includes('mean().unweighted()'));
});
