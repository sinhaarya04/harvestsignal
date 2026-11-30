"use client";
import { useEffect, useRef, useState } from 'react';
import type * as Leaflet from 'leaflet';
import type { FeatureCollection } from 'geojson';
import type { BoundaryArea, BoundaryCollection, BoundaryReview, ReviewStatus } from '@/lib/intelligence/boundaries';

const colors:Record<ReviewStatus,string>={candidate:'#18745a',map_reviewed:'#246bb3',needs_correction:'#c16e14',excluded:'#667581'};
export function BoundaryMap({collection,area,reviews,selectedId,visibleIds,onSelect}:{collection:BoundaryCollection;area:BoundaryArea;reviews:BoundaryReview[];selectedId:string;visibleIds:Set<string>;onSelect:(id:string)=>void}) {
  const container=useRef<HTMLDivElement>(null),map=useRef<Leaflet.Map|null>(null),tile=useRef<Leaflet.TileLayer|null>(null),layers=useRef(new Map<string,Leaflet.Path>()),L=useRef<typeof Leaflet|null>(null);
  const select=useRef(onSelect);select.current=onSelect;
  const [ready,setReady]=useState(false),[error,setError]=useState(''),[tilesFailed,setTilesFailed]=useState(false),[showStreets,setShowStreets]=useState(true);
  useEffect(()=>{
    let cancelled=false;
    import('leaflet').then(lib=>{
      if(cancelled||!container.current)return;
      L.current=lib;
      const instance=lib.map(container.current,{preferCanvas:true,scrollWheelZoom:false,minZoom:11,maxZoom:19});map.current=instance;
      const bounds:Leaflet.LatLngBoundsExpression=[[area.bbox[1],area.bbox[0]],[area.bbox[3],area.bbox[2]]];
      instance.fitBounds(bounds,{padding:[12,12]});
      tile.current=lib.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',referrerPolicy:'strict-origin-when-cross-origin'}).addTo(instance);
      tile.current.on('tileerror',()=>{if(!cancelled)setTilesFailed(true);});
      lib.rectangle(bounds,{color:'#98702d',weight:1.5,dashArray:'6 5',fill:false,interactive:false}).addTo(instance);
      lib.circleMarker([area.centre[1],area.centre[0]],{radius:5,color:'#a66013',fillOpacity:1,weight:2}).bindTooltip('Provisional town centre').addTo(instance);
      lib.control.scale({imperial:false}).addTo(instance);
      instance.attributionControl.addAttribution('<a href="https://source.coop/ftw/global-data">FTW / PRUE</a> · CC BY 4.0');
      lib.geoJSON(collection as unknown as FeatureCollection,{style:{color:colors.candidate,weight:1,fillOpacity:.18},onEachFeature:(feature,layer)=>{
        const id=String(feature.id);layers.current.set(id,layer as Leaflet.Path);layer.on('click',()=>select.current(id));
      }}).addTo(instance);
      setReady(true);
    }).catch(()=>{if(!cancelled)setError('The interactive map could not load. Use the candidate list and GeoJSON export below.');});
    return()=>{cancelled=true;setReady(false);map.current?.remove();map.current=null;tile.current=null;layers.current.clear();};
    // Dataset geometry is immutable for a loaded collection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[collection]);
  useEffect(()=>{
    if(!ready||!map.current)return;
    const latest=new Map(reviews.map(r=>[r.feature_id,r.status]));
    for(const [id,layer] of layers.current){
      const visible=visibleIds.has(id);
      if(visible&&!map.current.hasLayer(layer))layer.addTo(map.current);
      else if(!visible&&map.current.hasLayer(layer))map.current.removeLayer(layer);
      layer.setStyle({color:id===selectedId?'#b3347b':colors[latest.get(id)??'candidate'],weight:id===selectedId?3:1,fillOpacity:id===selectedId?.45:.18});
      if(id===selectedId&&visible)layer.bringToFront();
    }
  },[ready,reviews,selectedId,visibleIds]);
  useEffect(()=>{
    if(!ready||!selectedId||!map.current)return;
    const layer=layers.current.get(selectedId) as Leaflet.Polygon|undefined;
    if(layer)map.current.fitBounds(layer.getBounds(),{padding:[60,60],maxZoom:18,animate:false});
  },[ready,selectedId]);
  useEffect(()=>{if(!ready||!map.current||!tile.current)return;if(showStreets)tile.current.addTo(map.current);else map.current.removeLayer(tile.current);},[ready,showStreets]);
  function fit(){if(map.current&&L.current)map.current.fitBounds([[area.bbox[1],area.bbox[0]],[area.bbox[3],area.bbox[2]]],{padding:[12,12],animate:false});}
  return <div className="boundary-map-shell"><div className="boundary-map-tools"><button type="button" className="button secondary" onClick={fit} disabled={!ready}>Fit study area</button><label className="check-field"><input type="checkbox" checked={showStreets} onChange={e=>setShowStreets(e.target.checked)}/>Street basemap</label><span>Click a shape or choose a candidate below</span></div><div ref={container} className="boundary-map" role="region" aria-label={`${area.name} candidate boundary map`}/>{error&&<p className="panel-callout" role="alert">{error}</p>}{tilesFailed&&showStreets&&<p className="panel-note">Some street tiles could not load. Candidate geometry and the list remain available.</p>}<div className="boundary-legend">{Object.entries(colors).map(([status,color])=><span key={status}><i style={{background:color}}/>{status==='candidate'?'Candidate':status==='map_reviewed'?'Map reviewed':status==='needs_correction'?'Needs correction':'Excluded'}</span>)}<span><i style={{background:'#b3347b'}}/>Selected</span></div></div>;
}
