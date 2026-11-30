import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { DEFAULT_REGIONS } from '../lib/intelligence/domain.ts';
import { boundaryMetadata, validateBoundaryReview, reviewedBoundaryExport } from '../lib/intelligence/boundaries.ts';
const region=DEFAULT_REGIONS.find(r=>r.id==='barbigha');
const area=boundaryMetadata(region).area;
const collection=JSON.parse(readFileSync(new URL(`../public${area.file}`,import.meta.url),'utf8'));
const input={region:region.id,scope:area.scope,datasetVersion:area.datasetVersion,featureId:String(collection.features[0].id),status:'map_reviewed',evidenceSource:'TEST map sheet reference',notes:'TEST compared map evidence',reviewer:'Test reviewer',reviewDate:'2026-10-13'};
test('Bundled candidate counts, provenance and hashes match the collected geometry',()=>{
 for(const id of ['barbigha','shekhpura']){
  const meta=boundaryMetadata(DEFAULT_REGIONS.find(r=>r.id===id));const data=readFileSync(new URL(`../public${meta.area.file}`,import.meta.url));const geo=JSON.parse(data);
  assert.equal(createHash('sha256').update(data).digest('hex'),meta.area.datasetVersion);
  assert.equal(geo.features.length,id==='barbigha'?3039:2610);
  assert.equal(new Set(geo.features.map(f=>f.id)).size,geo.features.length);
  assert.ok(geo.features.every(f=>f.properties.field_confirmed===false&&f.properties.crop===null&&f.properties.source_year===2025));
 }
});
test('Moved or uncollected areas never inherit old candidate geometry',()=>{
 assert.equal(boundaryMetadata({...region,latitude:region.latitude+.01}).area,null);
 assert.equal(boundaryMetadata({...region,radius_km:3}).area,null);
 assert.equal(boundaryMetadata(DEFAULT_REGIONS[0]).area,null);
});
test('Review saves require exact area, dataset, candidate and valid evidence date',()=>{
 assert.equal(validateBoundaryReview(region,input).count,3039);
 assert.throws(()=>validateBoundaryReview(region,{...input,datasetVersion:'0'.repeat(64)}),/version changed/);
 assert.throws(()=>validateBoundaryReview(region,{...input,scope:'25:85:2'}),/version changed/);
 assert.throws(()=>validateBoundaryReview(region,{...input,featureId:'unknown-candidate'}),/does not belong/);
 assert.throws(()=>validateBoundaryReview(region,{...input,status:'field_confirmed'}),/Unknown review/);
 assert.throws(()=>validateBoundaryReview(region,{...input,reviewDate:'2026-02-30'}),/Invalid date/);
 assert.throws(()=>validateBoundaryReview(region,{...input,reviewDate:'2099-01-01'}),/future/);
});
test('Map-reviewed exports retain original shape and never promote crop or farm confirmation',()=>{
 const before=JSON.stringify(collection.features[0].geometry);
 const review={feature_id:input.featureId,status:'map_reviewed',evidence_source:input.evidenceSource,notes:input.notes,reviewer:input.reviewer,review_date:input.reviewDate,created_at:'2026-10-13T00:00:00Z'};
 const result=reviewedBoundaryExport(collection,[review],true);
 assert.equal(result.features.length,1);assert.equal(JSON.stringify(result.features[0].geometry),before);
 assert.equal(result.features[0].properties.field_confirmed,false);assert.equal(result.features[0].properties.crop,null);
 assert.equal(result.features[0].properties.review_status,'map_reviewed');
 assert.equal(reviewedBoundaryExport(collection,[{...review,status:'excluded'}],true).features.length,0);
 assert.equal(collection.features[0].properties.review_status,undefined);
});
