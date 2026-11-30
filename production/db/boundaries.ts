import { db } from './intelligence';
import { boundaryMetadata, validateBoundaryReview } from '@/lib/intelligence/boundaries';
import type { BoundaryReview, ReviewInput } from '@/lib/intelligence/boundaries';
import type { Region } from '@/lib/intelligence/types';

export async function boundaryData(region:Region) {
  const metadata=boundaryMetadata(region);
  if(!metadata.area)return {...metadata,reviews:[]};
  const {scope,datasetVersion}=metadata.area;
  const reviews=await db().prepare(`SELECT * FROM boundary_reviews WHERE id IN (
    SELECT MAX(id) FROM boundary_reviews WHERE region_id=? AND scope=? AND dataset_version=? GROUP BY feature_id
  ) ORDER BY id DESC`).bind(region.id,scope,datasetVersion).all<BoundaryReview>();
  return {...metadata,reviews:reviews.results};
}
export async function saveBoundaryReview(region:Region,input:ReviewInput) {
  validateBoundaryReview(region,input);
  await db().prepare('INSERT INTO boundary_reviews (region_id,scope,dataset_version,feature_id,status,evidence_source,notes,reviewer,review_date,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(region.id,input.scope,input.datasetVersion,input.featureId,input.status,input.evidenceSource.trim(),input.notes.trim(),input.reviewer.trim(),input.reviewDate,new Date().toISOString()).run();
}
export async function boundaryHistory(region:Region,featureId:string) {
  const metadata=boundaryMetadata(region);
  if(!metadata.area)return [];
  return (await db().prepare('SELECT * FROM boundary_reviews WHERE region_id=? AND scope=? AND dataset_version=? AND feature_id=? ORDER BY id DESC')
    .bind(region.id,metadata.area.scope,metadata.area.datasetVersion,featureId).all<BoundaryReview>()).results;
}
