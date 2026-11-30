import manifest from '../../data/boundary-manifest.json' with {type:'json'};
import { dateISO, scopeFor, today } from './domain.ts';
import type { Region } from './types';

export const REVIEW_STATUSES = ['candidate', 'map_reviewed', 'needs_correction', 'excluded'] as const;
export type ReviewStatus = typeof REVIEW_STATUSES[number];
export const REVIEW_LABELS: Record<ReviewStatus,string> = {candidate:'Satellite candidate',map_reviewed:'Map reviewed',needs_correction:'Needs correction',excluded:'Excluded'};
export type BoundaryArea = Omit<typeof manifest.areas.barbigha,'featureIds'>;
export type BoundaryReview = {id:number;region_id:string;scope:string;dataset_version:string;feature_id:string;status:ReviewStatus;evidence_source:string;notes:string;reviewer:string;review_date:string;created_at:string};
export type BoundaryMetadata = {source:string;sourceUrl:string;citation:string;license:string;sourceYear:number;resolutionM:number;collectedAt:string;area:BoundaryArea|null;reason:string|null};
export type BoundaryFeature = {type:'Feature';id:string;geometry:{type:'Polygon';coordinates:number[][][]}|{type:'MultiPolygon';coordinates:number[][][][]};properties:{source_id:string;study_area:string;source_year:number;source_area_m2:number;source_perimeter_m:number;regional_reliability_score:number|null;field_confirmed:false;crop:null;variety:null;crosses_study_area_edge:boolean;[key:string]:unknown}};
export type BoundaryCollection = {type:'FeatureCollection';features:BoundaryFeature[];[key:string]:unknown};
export type BoundaryBundle = BoundaryMetadata & {reviews:BoundaryReview[]};
export type ReviewInput = {region:string;scope:string;datasetVersion:string;featureId:string;status:ReviewStatus;evidenceSource:string;notes:string;reviewer:string;reviewDate:string};
const areas=manifest.areas as Record<string,typeof manifest.areas.barbigha>;
const idSets=new Map(Object.entries(areas).map(([id,area])=>[id,new Set(area.featureIds)]));

export function boundaryMetadata(region:Region):BoundaryMetadata {
  const saved=areas[region.id];
  const {areas:_,...source}=manifest;
  if(!saved)return {...source,area:null,reason:'No candidate boundary layer has been collected for this study area.'};
  if(saved.scope!==scopeFor(region))return {...source,area:null,reason:'The study coordinates changed. These candidate boundaries belong to the original square; collect a new layer before reviewing this location.'};
  const {featureIds:__,...area}=saved;
  return {...source,area,reason:null};
}

export function validateBoundaryReview(region:Region,input:ReviewInput) {
  const metadata=boundaryMetadata(region),area=metadata.area;
  if(!area)throw Error(metadata.reason!);
  if(input.region!==region.id||input.scope!==area.scope||input.datasetVersion!==area.datasetVersion)throw Error('Study area or boundary version changed. Reload the boundary view before saving.');
  if(!idSets.get(region.id)?.has(input.featureId))throw Error('This candidate does not belong to the selected study area and dataset.');
  if(!REVIEW_STATUSES.includes(input.status))throw Error('Unknown review status.');
  const reviewDate=dateISO(input.reviewDate);
  if(reviewDate>today())throw Error('Review date cannot be in the future.');
  if(!input.reviewer.trim()||!input.notes.trim()||!input.evidenceSource.trim())throw Error('Provide the reviewer, source/reference and review notes.');
  return area;
}

export function reviewedBoundaryExport(collection:BoundaryCollection,reviews:BoundaryReview[],onlyReviewed=false):BoundaryCollection {
  const latest=new Map(reviews.map(r=>[r.feature_id,r]));
  return {...collection,exportedAt:new Date().toISOString(),notice:'Satellite-derived geometry with recorded review evidence. Map review does not establish farm identity, crop, ownership, or ground confirmation. Original geometry is unchanged.',features:collection.features.filter(f=>!onlyReviewed||latest.get(String(f.id))?.status==='map_reviewed').map(f=>{
    const review=latest.get(String(f.id));
    return {...f,properties:{...f.properties,field_confirmed:false,crop:null,variety:null,review_status:review?.status??'candidate',review_evidence_source:review?.evidence_source??null,review_notes:review?.notes??null,reviewer:review?.reviewer??null,review_date:review?.review_date??null,review_saved_at:review?.created_at??null}};
  })};
}
