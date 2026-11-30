"use client";
import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, ExternalLink, LoaderCircle, Map as MapIcon, Search, TriangleAlert } from 'lucide-react';
import { BoundaryMap } from './boundary-map';
import { REVIEW_LABELS, REVIEW_STATUSES, reviewedBoundaryExport } from '@/lib/intelligence/boundaries';
import type { BoundaryBundle, BoundaryCollection, BoundaryReview, ReviewStatus } from '@/lib/intelligence/boundaries';
import type { Region } from '@/lib/intelligence/types';

const statusLabel=(status:ReviewStatus)=>REVIEW_LABELS[status];
const utcDate=()=>new Date().toISOString().slice(0,10);
export function BoundaryWorkspace({region}:{region:Region}) {
  const [bundle,setBundle]=useState<BoundaryBundle|null>(null),[collection,setCollection]=useState<BoundaryCollection|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState('');
  const [selectedId,setSelectedId]=useState(''),[search,setSearch]=useState(''),[filter,setFilter]=useState('all'),[minArea,setMinArea]=useState(0),[page,setPage]=useState(0);
  const [status,setStatus]=useState<ReviewStatus>('candidate'),[evidence,setEvidence]=useState(''),[notes,setNotes]=useState(''),[reviewer,setReviewer]=useState(''),[reviewDate,setReviewDate]=useState(utcDate()),[acknowledged,setAcknowledged]=useState(false),[saving,setSaving]=useState(false),[notice,setNotice]=useState('');
  const [history,setHistory]=useState<BoundaryReview[]>([]),[historyError,setHistoryError]=useState('');
  const selectedRef=useRef(selectedId);selectedRef.current=selectedId;
  useEffect(()=>{
    const controller=new AbortController();
    (async()=>{try{
      const r=await fetch(`/api/boundaries?region=${region.id}`,{cache:'no-store',signal:controller.signal});const d=await r.json() as BoundaryBundle & {error?:string};if(!r.ok)throw Error(d.error);setBundle(d);
      if(d.area){const g=await fetch(d.area.file,{signal:controller.signal});if(!g.ok)throw Error('The candidate geometry file could not load.');const geometry=await g.json() as BoundaryCollection;if(geometry.type!=='FeatureCollection'||geometry.features.length!==d.area.count)throw Error('The candidate layer does not match its recorded count.');setCollection(geometry);}
    }catch(e){if(!controller.signal.aborted)setError((e as Error).message);}finally{if(!controller.signal.aborted)setLoading(false);}})();
    return()=>controller.abort();
  },[region.id]);
  const reviews=useMemo(()=>new Map((bundle?.reviews??[]).map(r=>[r.feature_id,r])),[bundle?.reviews]);
  const counts=useMemo(()=>{const counts={candidate:bundle?.area?.count??0,map_reviewed:0,needs_correction:0,excluded:0};for(const review of reviews.values())if(review.status!=='candidate'){counts.candidate--;counts[review.status]++;}return counts;},[reviews,bundle?.area?.count]);
  const selected=useMemo(()=>collection?.features.find(f=>String(f.id)===selectedId),[collection,selectedId]);
  const visible=useMemo(()=>[...(collection?.features??[])].filter(f=>String(f.id).includes(search.trim())&&f.properties.source_area_m2>=minArea*10000&&(filter==='all'||(reviews.get(String(f.id))?.status??'candidate')===filter)).sort((a,b)=>b.properties.source_area_m2-a.properties.source_area_m2),[collection,search,filter,minArea,reviews]);
  const visibleIds=useMemo(()=>new Set(visible.map(f=>String(f.id))),[visible]);
  useEffect(()=>setPage(0),[search,filter,minArea]);
  useEffect(()=>{if(page>0&&page*20>=visible.length)setPage(0);},[page,visible.length]);
  useEffect(()=>{
    const saved=reviews.get(selectedId);setStatus(saved?.status??'candidate');setEvidence(saved?.evidence_source??'');setNotes(saved?.notes??'');setReviewer(saved?.reviewer??'');setReviewDate(saved?.review_date??utcDate());setAcknowledged(false);setHistory([]);setHistoryError('');
    if(!selectedId)return;
    const controller=new AbortController();
    fetch(`/api/boundaries?region=${region.id}&feature=${encodeURIComponent(selectedId)}`,{cache:'no-store',signal:controller.signal}).then(async r=>{const d=await r.json() as {history:BoundaryReview[];error?:string};if(!r.ok)throw Error(d.error);if(!controller.signal.aborted)setHistory(d.history);}).catch(e=>{if(!controller.signal.aborted)setHistoryError(e.message);});
    return()=>controller.abort();
  },[selectedId,region.id,reviews]);
  function choose(id:string){if(saving)return;setSelectedId(id);setError('');setNotice('');}
  async function save(e:React.FormEvent){
    e.preventDefault();if(!bundle?.area||!selected||!acknowledged)return;
    const id=selectedId;setSaving(true);setError('');setNotice('');
    try{const r=await fetch('/api/boundaries',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({region:region.id,scope:bundle.area.scope,datasetVersion:bundle.area.datasetVersion,featureId:id,status,evidenceSource:evidence,notes,reviewer,reviewDate,evidenceCompared:true})});const result=await r.json() as BoundaryBundle & {error?:string};if(!r.ok)throw Error(result.error);setBundle(result);if(selectedRef.current===id)setNotice('Review saved with its source and date. Original geometry is retained.');}
    catch(e){setError((e as Error).message);}finally{setSaving(false);}
  }
  function download(onlyReviewed:boolean){if(!collection||!bundle)return;const data=reviewedBoundaryExport(collection,bundle.reviews,onlyReviewed);const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/geo+json'}));const a=document.createElement('a');a.href=url;a.download=`${region.id}-${onlyReviewed?'map-reviewed':'candidate'}-boundaries-2025.geojson`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  if(loading)return <div className="loading-panel"><LoaderCircle className="spin"/> Loading candidate geometry…</div>;
  if(!bundle?.area||!collection)return <section className="panel"><div className="empty"><MapIcon/><strong>Boundary layer unavailable</strong><p>{error||bundle?.reason||'Try loading the study area again.'}</p></div></section>;
  return <div className="boundary-workspace">
    <div className="metrics three boundary-metrics"><div className="metric"><span>Satellite candidate shapes</span><strong>{bundle.area.count.toLocaleString()}</strong><small>{bundle.sourceYear} imagery · {bundle.resolutionM} m source pixels</small></div><div className="metric"><span>Map-reviewed shapes</span><strong>{counts.map_reviewed.toLocaleString()}</strong><small>{counts.needs_correction} need correction · {counts.excluded} excluded</small></div><div className="metric"><span>Field confirmation</span><strong className="text-value">Pending</strong><small>Crop, farm identity and current boundaries need separate evidence.</small></div></div>
    <div className="panel-callout boundary-caution"><TriangleAlert size={18}/><div><strong>Start with remote review</strong><p>These shapes may split or merge actual fields. All {bundle.area.missingConfidence.toLocaleString()} local confidence scores are missing. Compare selected shapes with a detailed village map before using them as field boundaries. Street-map detail is context, not validation.</p></div></div>
    {error&&<div className="alert error" role="alert">{error}</div>}
    <section className="panel"><div className="panel-header"><div><p className="eyebrow">FIELD BOUNDARIES / REMOTE REVIEW</p><h2>Explore the candidate fields</h2><p>{region.name} · original study square · source year {bundle.sourceYear}</p></div><button className="button secondary" onClick={()=>download(false)}><Download size={16}/>Export all candidates</button></div>
      <BoundaryMap collection={collection} area={bundle.area} reviews={bundle.reviews} selectedId={selectedId} visibleIds={visibleIds} onSelect={choose}/>
      <div className="panel-note">Boundary source: <a href={bundle.sourceUrl} target="_blank" rel="noreferrer">{bundle.source} · CC BY 4.0</a>. Collected {bundle.collectedAt.slice(0,10)}. The dashed square marks collection coverage; edge-crossing polygons keep their complete source shape.</div>
    </section>
    <div className="boundary-review-grid"><section className="panel boundary-list-panel"><div className="panel-header"><div><p className="eyebrow">CANDIDATE LIST</p><h2>Choose a shape</h2><p>Largest first · {visible.length.toLocaleString()} matching filters</p></div></div>
      <div className="boundary-filters"><label className="field"><span><Search size={13}/> Candidate ID</span><input aria-label="Search candidate ID" value={search} placeholder="Search source ID" onChange={e=>setSearch(e.target.value)}/></label><label className="field">Review status<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All statuses</option>{REVIEW_STATUSES.map(s=><option key={s} value={s}>{statusLabel(s)}</option>)}</select></label><label className="field">Minimum shape area<select value={minArea} onChange={e=>setMinArea(Number(e.target.value))}><option value={0}>Any area</option><option value={.1}>0.1 hectares</option><option value={.25}>0.25 hectares</option><option value={.5}>0.5 hectares</option><option value={1}>1 hectare</option></select></label></div>
      <div className="candidate-list" aria-label="Boundary candidates">{visible.slice(page*20,page*20+20).map(f=>{const id=String(f.id),s=reviews.get(id)?.status??'candidate';return <button key={id} type="button" className={`candidate-row${selectedId===id?' selected':''}`} aria-pressed={selectedId===id} disabled={saving} onClick={()=>choose(id)}><span><strong>Candidate {id}</strong><small>{statusLabel(s)}{f.properties.crosses_study_area_edge?' · crosses study edge':''}</small></span><b>{(f.properties.source_area_m2/10000).toFixed(3)}<small> hectares</small></b></button>;})}{!visible.length&&<p className="boundary-empty">No candidates match these filters.</p>}</div>
      <div className="boundary-pagination"><button className="button secondary" onClick={()=>setPage(p=>p-1)} disabled={page===0}>Previous</button><span>{visible.length?`${page*20+1}–${Math.min((page+1)*20,visible.length)} of ${visible.length}`:'0 results'}</span><button className="button secondary" onClick={()=>setPage(p=>p+1)} disabled={(page+1)*20>=visible.length}>Next</button></div>
    </section>
    <section className="panel boundary-detail"><div className="panel-header"><div><p className="eyebrow">EVIDENCE RECORD</p><h2>{selected?`Candidate ${selected.id}`:'Review a selected shape'}</h2></div>{selected&&<span className="status waiting">{statusLabel(reviews.get(selectedId)?.status??'candidate')}</span>}</div>
      {!selected?<div className="empty"><MapIcon size={30}/><strong>Select a polygon or candidate</strong><p>A detailed village map with readable plot numbers, sheet details and identifiable landmarks provides the next reference. Save a review only after comparing evidence.</p></div>:<>
      <div className="boundary-facts"><div><span>Source shape area</span><strong>{(selected.properties.source_area_m2/10000).toFixed(3)} ha</strong></div><div><span>Regional confidence</span><strong>Unavailable</strong></div><div><span>Crop / variety</span><strong>Unconfirmed</strong></div><div><span>Source method</span><strong>Satellite model · 2025</strong></div></div>
      {selected.properties.crosses_study_area_edge&&<p className="panel-note">This polygon crosses the collection square. Its area describes the full source shape.</p>}
      {!visibleIds.has(selectedId)&&<p className="panel-note">The selected shape is hidden by the current filters.</p>}
      <form className="form-body" onSubmit={e=>void save(e)}>
        <label className="field">Review outcome<select value={status} onChange={e=>setStatus(e.target.value as ReviewStatus)} disabled={saving}>{REVIEW_STATUSES.map(s=><option key={s} value={s}>{statusLabel(s)}</option>)}</select></label>
        <label className="field">Map or evidence reference<input required minLength={8} maxLength={600} value={evidence} onChange={e=>setEvidence(e.target.value)} placeholder="Village, survey and sheet number; document or source URL" disabled={saving}/></label>
        <label className="field">Review notes<textarea required minLength={10} maxLength={1200} rows={3} value={notes} onChange={e=>setNotes(e.target.value)} placeholder="Record the matched plot number, landmarks, alignment quality, or discrepancies." disabled={saving}/></label>
        <div className="coordinate-inputs"><label className="field">Reviewer<input required minLength={2} maxLength={100} value={reviewer} onChange={e=>setReviewer(e.target.value)} disabled={saving}/></label><label className="field">Review date<input required type="date" max={utcDate()} value={reviewDate} onChange={e=>setReviewDate(e.target.value)} disabled={saving}/></label></div>
        <label className="check-field"><input required type="checkbox" checked={acknowledged} onChange={e=>setAcknowledged(e.target.checked)} disabled={saving}/>I compared the evidence described above. This record does not establish crop, ownership or field confirmation.</label>
        <button className="button primary" type="submit" disabled={saving||!acknowledged}>{saving?<><LoaderCircle className="spin" size={16}/>Saving…</>:'Save boundary review'}</button>
        {notice&&<p className="alert success" role="status">{notice}</p>}
        <small>“Needs correction” flags a discrepancy; saving a review preserves the original polygon. Every saved revision remains in the history.</small>
      </form>
      <details className="research-details"><summary>Review history ({history.length})</summary>{historyError?<p role="alert">{historyError}</p>:!history.length?<p>No review has been recorded for this candidate.</p>:history.map(r=><div key={r.id} className="boundary-history"><strong>{statusLabel(r.status)} · {r.review_date}</strong><p>{r.reviewer} · {r.evidence_source}</p><p>{r.notes}</p><small>Saved {r.created_at}</small></div>)}</details>
      </>}
    </section></div>
    <section className="panel"><div className="panel-header"><div><p className="eyebrow">TAKE THE EVIDENCE WITH YOU</p><h2>Export for map comparison</h2><p>GeoJSON preserves source geometry, candidate IDs and review evidence.</p></div></div><div className="export-actions"><button className="button secondary" onClick={()=>download(false)}><Download size={16}/>All candidates + reviews</button><button className="button secondary" onClick={()=>download(true)} disabled={!counts.map_reviewed}><Download size={16}/>Map-reviewed shapes ({counts.map_reviewed})</button><a className="button secondary" href="https://bhunaksha.bihar.gov.in/10/index.jsp" target="_blank" rel="noreferrer">Bihar village maps <ExternalLink size={15}/></a></div><div className="panel-note">Map review is separate from farm confirmation. A detailed parcel map can help check geometry; the cultivated field, current crop and link to a mandi require their own evidence. Satellite and weather charts continue to describe the existing study square.</div></section>
  </div>;
}
