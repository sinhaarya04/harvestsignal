"use client";
import { useEffect, useRef, useState } from 'react';
import { Download, Expand, LoaderCircle, MapPin, RefreshCw, Satellite } from 'lucide-react';
import type { AtlasImageryManifest } from '@/lib/intelligence/atlas-imagery';
import { atlasImageryStateSchema } from '@/lib/intelligence/atlas-imagery';
import type { AtlasImageryState } from '@/lib/intelligence/atlas-imagery';
import { commitImagerySwap } from '@/lib/intelligence/imagery-swap';
import type * as Leaflet from 'leaflet';
import type { Feature, FeatureCollection, Geometry } from 'geojson';

type Bounds = [number,number,number,number];
type Candidate = Feature<Geometry,{
  source_id:string;study_areas:string[];source_year:number;area_ha:number;
  representative_point:[number,number];regional_reliability_score:number|null;
  small_geometry:boolean;crosses_scan_edge:boolean;boundary_status:string;
  review_status:string;field_confirmed:false;
}>;
type Chip={id:string;title:string;date:string;bounds_wgs84:Bounds;overlay_url:string;visibility_note:string;review_note:string};
type GridCell=Feature<Geometry,{id:string;candidate_count:number;review_status:string;bbox:Bounds}>;
type Atlas={summary:{unique_candidates:number;scan_area_km2:number;grid_cells:number;source_year:number;resolution_m:number;geometries_under_400_m2:number};areas:{id:string;name:string;centre:[number,number];geometry:Geometry;bbox:Bounds;candidate_count:number}[];scope_geometry:Geometry;grid:FeatureCollection<Geometry,GridCell['properties']>;chips:Chip[]};
const intersect=(a:Bounds,b:Bounds)=>a[0]<=b[2]&&a[2]>=b[0]&&a[1]<=b[3]&&a[3]>=b[1];
const formatted=(n:number)=>n.toLocaleString('en-US',{maximumFractionDigits:2});
const imageDate=(s:string)=>new Date(s).toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});

export function FieldAtlasWorkspace(){
  const [atlas,setAtlas]=useState<Atlas|null>(null),[error,setError]=useState(''),[tilesFailed,setTilesFailed]=useState(false);
  const [area,setArea]=useState('both'),[chipId,setChipId]=useState('full'),[showShapes,setShowShapes]=useState(true);
  const [selected,setSelected]=useState<Candidate|null>(null),[status,setStatus]=useState('Loading field atlas…'),[ready,setReady]=useState(false);
  const [imagery,setImagery]=useState<AtlasImageryState>({manifest:null,check:null}),[imageryError,setImageryError]=useState(''),[checking,setChecking]=useState(false),[imageFailures,setImageFailures]=useState(0);
  const [displayedManifest,setDisplayedManifest]=useState<AtlasImageryManifest|null>(null),[loadingImages,setLoadingImages]=useState(false),[imageAttempt,setImageAttempt]=useState(0);
  const visibleAcquisition=useRef<string|null>(null);
  const imageryRequest=useRef<AbortController|null>(null),wholeLayers=useRef<Leaflet.LayerGroup|null>(null),focusKey=useRef('');
  const available=imagery.manifest,whole=displayedManifest??available;
  const node=useRef<HTMLDivElement>(null),map=useRef<Leaflet.Map|null>(null),lib=useRef<typeof Leaflet|null>(null);
  const grid=useRef<Leaflet.GeoJSON|null>(null),shapes=useRef<Leaflet.GeoJSON|null>(null),overlay=useRef<Leaflet.ImageOverlay|null>(null),selectedLayer=useRef<Leaflet.Path|null>(null);
  const cache=useRef(new Map<string,FeatureCollection<Geometry,Candidate['properties']>>()),sequence=useRef(0),controller=useRef<AbortController|null>(null);
  const current=useRef({area,chipId,showShapes});current.current={area,chipId,showShapes};
  const chip=atlas?.chips.find(c=>c.id===chipId);
  const style=()=>({color:current.current.chipId==='none'?'#187858':'#f6df72',weight:1,fillOpacity:current.current.chipId==='none'?0.13:0.03});
  const refreshRef=useRef<()=>void>(()=>{});

  async function loadImagery(){
    imageryRequest.current?.abort();const ac=new AbortController();imageryRequest.current=ac;setChecking(true);
    try{const r=await fetch('/api/atlas-imagery',{signal:ac.signal,cache:'no-store'});if(!r.ok)throw Error('Could not check the latest saved imagery.');const value=atlasImageryStateSchema.parse(await r.json());
      if(ac.signal.aborted)return;
      setImagery(prev=>({...value,manifest:prev.manifest?.id===value.manifest?.id?prev.manifest:value.manifest}));setImageryError('');setImageAttempt(v=>v+1);
    }catch(e){if(!ac.signal.aborted)setImageryError((e as Error).message);}finally{if(!ac.signal.aborted)setChecking(false);}
  }
  useEffect(()=>{void loadImagery();const poll=setInterval(()=>{if(document.visibilityState==='visible')void loadImagery();},300000);const visible=()=>{if(document.visibilityState==='visible')void loadImagery();};document.addEventListener('visibilitychange',visible);return()=>{clearInterval(poll);document.removeEventListener('visibilitychange',visible);imageryRequest.current?.abort();};},[]);

  useEffect(()=>{const ac=new AbortController();fetch('/field-atlas/scan-index.json',{signal:ac.signal}).then(async r=>{if(!r.ok)throw Error('The saved field atlas could not load.');const a=await r.json() as Atlas;if(a.grid.type!=='FeatureCollection'||!a.areas.length||!a.chips.length)throw Error('The atlas index is incomplete.');setAtlas(a);}).catch(e=>{if(!ac.signal.aborted)setError(e.message);});return()=>ac.abort();},[]);

  useEffect(()=>{
    if(!atlas)return;
    let disposed=false;
    async function refresh(){
      const m=map.current,L=lib.current;if(disposed||!m||!L)return;
      const request=++sequence.current;controller.current?.abort();const ac=new AbortController();controller.current=ac;
      if(shapes.current){shapes.current.remove();shapes.current=null;}selectedLayer.current=null;
      if(m.getZoom()<14||!current.current.showShapes){
        if(grid.current&&!m.hasLayer(grid.current))grid.current.addTo(m);
        setStatus(m.getZoom()<14?'Click a 1 km grid cell or zoom in to see individual shapes.':'Candidate shapes hidden.');return;
      }
      grid.current?.remove();const b=m.getBounds().pad(.12);const bounds:Bounds=[b.getWest(),b.getSouth(),b.getEast(),b.getNorth()];
      const cells=atlas!.grid.features.filter(f=>intersect(f.properties.bbox,bounds));
      setStatus(`Loading shapes from ${cells.length} map cells…`);
      try{
        const batches:FeatureCollection<Geometry,Candidate['properties']>[]=[];
        for(let start=0;start<cells.length;start+=8){
          const chunk=await Promise.all(cells.slice(start,start+8).map(async cell=>{
            const id=cell.properties.id;let data=cache.current.get(id);
            if(!data){const r=await fetch(`/field-atlas/tiles/${encodeURIComponent(id)}.json`,{signal:ac.signal});if(!r.ok)throw Error('A field map cell could not load.');data=await r.json() as FeatureCollection<Geometry,Candidate['properties']>;cache.current.set(id,data);}
            else{cache.current.delete(id);cache.current.set(id,data);}
            return data;
          }));batches.push(...chunk);if(disposed||request!==sequence.current)return;
        }
        // Keep browser memory bounded while moving across the complete region.
        while(cache.current.size>64)cache.current.delete(cache.current.keys().next().value!);
        const seen=new Set<string>();const features:Candidate[]=[];
        for(const batch of batches)for(const f of batch.features){const id=String(f.id);if(!seen.has(id)&&(current.current.area==='both'||f.properties.study_areas.includes(current.current.area))){seen.add(id);features.push(f);}}
        if(disposed||request!==sequence.current)return;
        shapes.current=L.geoJSON({type:'FeatureCollection',features} as FeatureCollection,{style:style(),onEachFeature:(f,l)=>{
          l.on('click',()=>{if(selectedLayer.current)selectedLayer.current.setStyle(style());selectedLayer.current=l as Leaflet.Path;selectedLayer.current.setStyle({color:'#b3347b',weight:3,fillOpacity:.3});selectedLayer.current.bringToFront();setSelected(f as Candidate);});
        }}).addTo(m);
        setStatus(`${formatted(features.length)} candidate shapes loaded around this view. Click a shape for its coordinates.`);
      }catch(e){if(!ac.signal.aborted&&!disposed&&request===sequence.current)setStatus((e as Error).message+' Move or zoom to retry.');}
    }
    refreshRef.current=()=>void refresh();
    import('leaflet').then(L=>{
      if(disposed||!node.current)return;lib.current=L;
      const m=L.map(node.current,{preferCanvas:true,minZoom:10,maxZoom:19,zoomSnap:.25,zoomDelta:.5,scrollWheelZoom:false}).setView([25.18,85.79],11);map.current=m;
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',referrerPolicy:'strict-origin-when-cross-origin'}).on('tileerror',()=>{if(!disposed)setTilesFailed(true);}).addTo(m);
      L.geoJSON({type:'FeatureCollection',features:atlas.areas.map(a=>({type:'Feature',geometry:a.geometry,properties:{}}))} as FeatureCollection,{style:{color:'#ad7e27',weight:2,dashArray:'7 5',fill:false},interactive:false}).addTo(m);
      for(const a of atlas.areas)L.circleMarker([a.centre[1],a.centre[0]],{radius:4,color:'#9e6d18',fillOpacity:1}).bindTooltip(`${a.name} pilot centre`).addTo(m);
      grid.current=L.geoJSON(atlas.grid,{style:f=>({color:'#2a805e',weight:.5,fillColor:'#2a805e',fillOpacity:Math.min(.4,.04+Number(f?.properties.candidate_count)/1200)}),onEachFeature:(f,l)=>{l.bindTooltip(`${f.properties.id}: ${formatted(f.properties.candidate_count)} candidate intersections · Unreviewed`);l.on('click',()=>m.fitBounds((l as Leaflet.Polygon).getBounds(),{padding:[25,25],maxZoom:16,animate:false}));}}).addTo(m);
      for(const c of atlas.chips){const [w,s,e,n]=c.bounds_wgs84;L.rectangle([[s,w],[n,e]],{color:'#486baa',weight:1.2,dashArray:'5 5',fill:false}).bindTooltip(c.title).on('click',()=>setChipId(c.id)).addTo(m);}
      L.control.scale({imperial:false}).addTo(m);m.attributionControl.addAttribution('<a href="https://source.coop/ftw/global-data">FTW / PRUE</a> · CC BY 4.0 · Copernicus Sentinel (2026)');
      m.fitBounds(L.geoJSON(atlas.scope_geometry).getBounds(),{padding:[22,22],animate:false});m.on('moveend',()=>void refresh());setReady(true);void refresh();
    }).catch(e=>{if(!disposed)setError(e.message);});
    return()=>{disposed=true;sequence.current++;controller.current?.abort();refreshRef.current=()=>{};setReady(false);map.current?.remove();map.current=null;wholeLayers.current=null;visibleAcquisition.current=null;focusKey.current='';grid.current=null;shapes.current=null;overlay.current=null;selectedLayer.current=null;cache.current.clear();};
  },[atlas]);

  function fit(){if(!atlas||!map.current||!lib.current)return;const geometry=area==='both'?atlas.scope_geometry:atlas.areas.find(a=>a.id===area)!.geometry;map.current.fitBounds(lib.current.geoJSON(geometry).getBounds(),{padding:[22,22],animate:false});refreshRef.current();}
  useEffect(()=>{if(ready){setSelected(null);if(chipId==='none'||chipId==='full')fit();}},[area,ready]); // Selection only; original study settings stay separate.
  useEffect(()=>{
    if(!ready||!map.current||!lib.current)return;
    overlay.current?.remove();overlay.current=null;let active=true;
    const chosen=atlas?.chips.find(c=>c.id===chipId),key=chipId+':'+area,focusChanged=focusKey.current!==key;focusKey.current=key;
    grid.current?.setStyle(f=>({fillOpacity:chipId==='none'?Math.min(.4,.04+Number(f?.properties.candidate_count)/1200):.015,color:chipId==='none'?'#2a805e':'#e6dca7'}));
    if(chipId==='full'&&available){
      if(focusChanged)fit();
      if(visibleAcquisition.current===available.id&&wholeLayers.current){setLoadingImages(false);setImageFailures(0);refreshRef.current();return;}
      const L=lib.current,group=L.layerGroup().addTo(map.current),abort=new AbortController();
      const layers:Leaflet.ImageOverlay[]=[];let committed=false;
      setLoadingImages(true);setImageFailures(0);
      const timeout=setTimeout(()=>abort.abort(),45000);
      const loads=available.tiles.map(tile=>new Promise<void>((resolve,reject)=>{
        const [w,s,e,n]=tile.bounds_wgs84;
        const layer=L.imageOverlay(`/api/atlas-imagery?asset=${encodeURIComponent(available.id+'/'+tile.file)}`,[[s,w],[n,e]],{interactive:false,opacity:0});
        layers.push(layer);layer.once('load',()=>resolve()).once('error',()=>reject(Error('Satellite tile could not load'))).addTo(group).bringToBack();
      }));
      void commitImagerySwap(loads,abort.signal,()=>{
        for(const layer of layers)layer.setOpacity(1);
        wholeLayers.current?.remove();wholeLayers.current=group;visibleAcquisition.current=available.id;
        setDisplayedManifest(available);committed=true;
      },()=>{if(!committed)group.remove();for(const layer of layers)layer.off('load').off('error');}).then(ok=>{
        clearTimeout(timeout);if(active){setLoadingImages(false);if(!ok)setImageFailures(1);}
      });
      refreshRef.current();
      return()=>{active=false;clearTimeout(timeout);abort.abort();};
    }
    if(chipId!=='full'){
      wholeLayers.current?.remove();wholeLayers.current=null;visibleAcquisition.current=null;setDisplayedManifest(null);
      setLoadingImages(false);setImageFailures(0);
    }
    if(chosen){const [w,s,e,n]=chosen.bounds_wgs84;overlay.current=lib.current.imageOverlay(chosen.overlay_url,[[s,w],[n,e]],{interactive:false}).on('error',()=>{if(active)setImageFailures(v=>v+1);}).addTo(map.current);overlay.current.bringToBack();if(focusChanged)map.current.fitBounds([[s,w],[n,e]],{padding:[25,25],animate:false});}
    else if(focusChanged)fit();
    refreshRef.current();return()=>{active=false;};
  },[chipId,ready,atlas,area,available,imageAttempt]);
  useEffect(()=>{if(ready)refreshRef.current();},[showShapes,ready]);
  function inspect(c:Chip){setArea(c.id.startsWith('barbigha')?'barbigha':'shekhpura');setChipId(c.id);node.current?.scrollIntoView({behavior:'smooth',block:'center'});}
  function exportSelected(){if(!selected)return;const url=URL.createObjectURL(new Blob([JSON.stringify({type:'FeatureCollection',source:'FTW / PRUE 2025',license:'CC-BY-4.0',notice:'Unconfirmed satellite candidate. Display coordinates generally rounded to six decimal places; source resolution 10 m.',features:[selected]},null,2)],{type:'application/geo+json'}));const a=document.createElement('a');a.href=url;a.download=`candidate-${selected.id}-2025.geojson`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  if(error)return <section className="panel"><div className="empty"><MapPin/><strong>Field atlas unavailable</strong><p role="alert">{error}</p><a href="/field-atlas/provenance.json">Collection provenance</a></div></section>;
  if(!atlas)return <div className="loading-panel"><LoaderCircle className="spin"/> Loading the expanded field atlas…</div>;
  return <div className="field-atlas">
    <div className="metrics three"><div className="metric"><span>Unique candidate shapes</span><strong>{formatted(atlas.summary.unique_candidates)}</strong><small>2025 satellite predictions · Duplicates removed</small></div><div className="metric"><span>Combined study footprint</span><strong>{formatted(atlas.summary.scan_area_km2)}<em> km²</em></strong><small>10 km around each pilot centre · {atlas.summary.grid_cells} review cells</small></div><div className="metric"><span>Screened imagery coverage</span><strong>{whole?formatted(whole.coverage.screened_percent):'—'}<em>{whole?' %':''}</em></strong><small>{whole?imageDate(whole.acquired_at)+' · 10 m Sentinel-2':'Whole-area collection awaiting publication'}</small></div></div>
    <section className="panel atlas-refresh-panel"><div><p className="eyebrow">WHOLE STUDY AREA / SENTINEL-2</p><h2>{whole?'Continuous coverage across both study circles':'Preparing whole-area imagery'}</h2><p>{whole?`Acquired ${imageDate(whole.acquired_at)}. The satellite footprint covers ${formatted(whole.coverage.observed_percent)}% of the study area; ${formatted(whole.coverage.screened_percent)}% remains after cloud, shadow and no-data screening.`:'The original saved windows remain available while a whole-area collection is prepared.'}</p>{whole&&<div className="atlas-area-coverage">{whole.coverage.per_area.map(a=><span key={a.id}>{a.id==='barbigha'?'Barbigha':'Shekhpura'}: <b>{formatted(a.screened_percent)}%</b> screened pixels</span>)}</div>}<p className="atlas-check-note">This page checks for published imagery every five minutes. New acquisitions currently require a collection and publication run.{imagery.check&&<> Last collection check: {new Date(imagery.check.last_checked_at).toLocaleString()} · {imagery.check.outcome}.</>}</p>{imagery.check?.message&&<p className="atlas-check-note">{imagery.check.message}</p>}{imageryError&&<p className="atlas-inline-warning" role="alert">{imageryError} {displayedManifest?'The last loaded image remains visible.':'The saved image windows are available below.'}</p>}{whole&&<a href="/api/atlas-imagery" target="_blank" rel="noreferrer" className="atlas-provenance-link">View acquisition and processing details</a>}</div><button className="button secondary" disabled={checking} onClick={()=>void loadImagery()}>{checking?<LoaderCircle size={16} className="spin"/>:<RefreshCw size={16}/>}Load saved update</button></section>
    <section className="panel atlas-map-panel"><div className="panel-header"><div><p className="eyebrow">EXPANDED FIELD ATLAS</p><h2>Explore boundaries with satellite imagery</h2><p>Zoom into the grid, choose an image, then select a shape.</p></div><a className="button secondary" href="/field-atlas/field-locations.csv" download><Download size={16}/>Location CSV</a></div>
      <div className="atlas-controls"><label className="field">Map area<select aria-label="Atlas map area" value={area} onChange={e=>{setChipId(chipId==='none'?'none':'full');setArea(e.target.value);}}><option value="both">Both pilot centres</option>{atlas.areas.map(a=><option key={a.id} value={a.id}>{a.name} · 10 km circle</option>)}</select></label><label className="field">Satellite image<select aria-label="Atlas satellite image" value={chipId} onChange={e=>setChipId(e.target.value)}><option value="full">Whole study area{whole?' · '+whole.acquired_at.slice(0,10):' · awaiting collection'}</option><option value="none">Street context only</option>{atlas.chips.filter(c=>area==='both'||c.id.startsWith(area)).map(c=><option key={c.id} value={c.id}>{c.title} · {c.date}</option>)}</select></label><button className="button secondary" disabled={!ready} onClick={fit}><Expand size={16}/>Fit area</button><label className="check-field"><input type="checkbox" checked={showShapes} onChange={e=>setShowShapes(e.target.checked)}/>Candidate outlines</label></div>
      <div className="atlas-map-layout"><div><div ref={node} className="atlas-map" role="region" aria-label="Expanded field locations and satellite image map"/><p className="atlas-map-status" role="status">{status}</p></div><aside className="atlas-detail">{selected?<><span className="source-tag">Satellite candidate · Unreviewed</span><h3>Shape {selected.id}</h3><dl><dt>Source shape area</dt><dd>{selected.properties.area_ha.toFixed(4)} ha</dd><dt>Latitude</dt><dd>{selected.properties.representative_point[1].toFixed(6)}° N</dd><dt>Longitude</dt><dd>{selected.properties.representative_point[0].toFixed(6)}° E</dd><dt>Boundary source year</dt><dd>{selected.properties.source_year}</dd><dt>Regional confidence</dt><dd>Unavailable</dd><dt>Farm confirmed</dt><dd>No</dd></dl>{selected.properties.small_geometry&&<p className="panel-callout">Under 400 m². Check for a fragment of a larger field.</p>}{selected.properties.crosses_scan_edge&&<p>This whole shape crosses the study circle.</p>}<button className="button secondary" onClick={exportSelected}><Download size={15}/>Selected shape</button></>:<><MapPin size={24}/><h3>Select a candidate shape</h3><p>Its interior-point coordinates, estimated area and source year will appear here.</p></>}{chipId==='full'&&whole&&<div className="atlas-image-note"><Satellite size={16}/><strong>Whole-area Sentinel-2</strong><p>{imageDate(whole.acquired_at)} · 10 m pixels</p><p>{formatted(whole.coverage.screened_percent)}% screened coverage. New qualifying observations replace this layer after successful publication and loading.</p></div>}{chip&&<div className="atlas-image-note"><Satellite size={16}/><strong>{chip.title}</strong><p>Saved observation: {imageDate(chip.date)}.</p><p>{chip.visibility_note}</p></div>}</aside></div>
      <div className="boundary-legend"><span><i style={{background:chipId!=='none'?'#d9b948':'#187858'}}/>Candidate</span><span><i style={{background:'#b3347b'}}/>Selected</span><span><i style={{background:'#ad7e27'}}/>Study circle</span><span><i style={{background:'#486baa'}}/>Image window</span></div>
      {loadingImages&&<p className="panel-note" role="status">Loading the complete satellite acquisition…</p>}
      {imageFailures>0&&<p className="panel-note" role="alert">The satellite image could not finish loading. {displayedManifest?'The previous acquisition remains visible.':'Choose one of the saved image windows, or retry.'} <button className="button secondary" onClick={()=>setImageAttempt(v=>v+1)}>Retry imagery</button></p>}
      {chipId==='full'&&whole&&<p className="panel-note">Clouds, shadows and missing pixels are transparent, showing street-map context underneath. This is one dated acquisition, not a live feed or a mix of dates. Newer images must cover at least 99.9% of the footprint with at least 90% screened pixels to replace the saved layer. Boundary shapes still use their separate 2025 source.</p>}
      {tilesFailed&&<p className="panel-note">Some street tiles could not load. Saved imagery and candidate shapes remain available.</p>}
      <div className="panel-note">All {formatted(atlas.summary.unique_candidates)} shapes are unconfirmed; {formatted(atlas.summary.geometries_under_400_m2)} are under 400 m². Shapes can split or merge real fields. This is a candidate count, not a farm count. Source geometry: <a href="https://source.coop/ftw/global-data" target="_blank" rel="noreferrer">FTW / PRUE · 2025 · 10 m · CC BY 4.0</a>.</div>
    </section>
    <section className="panel"><div className="panel-header"><div><p className="eyebrow">SENTINEL-2 / DATED SPOT-CHECKS</p><h2>Original spot-check archive</h2><p>The first twelve saved samples remain available for comparison. Use the whole-area layer above to explore beyond these windows.</p></div></div><div className="atlas-image-grid">{atlas.chips.map(c=><article className="atlas-image-card" key={c.id}><img src={c.overlay_url} alt={`Sentinel-2 observation at ${c.title}, acquired ${c.date}`} loading="lazy"/><div><strong>{c.title}</strong><small>{imageDate(c.date)}</small><p>{c.review_note}</p><button className="button secondary" onClick={()=>inspect(c)}>Inspect on map <Satellite size={14}/></button></div></article>)}</div><div className="panel-note">These images were acquired on {imageDate(atlas.chips[0].date)}. They are saved observations, not a live camera feed. Screening percentages describe retained pixels, not boundary accuracy. Contains modified Copernicus Sentinel data (2026). <a href="/field-atlas/provenance.json" target="_blank" rel="noreferrer">Source and collection details</a>.</div></section>
    <p className="atlas-scope-note">The original pilot review records and environmental time series retain their existing study squares. These expanded circles do not certify municipal coverage, farm ownership or crop identity.</p>
  </div>;
}
