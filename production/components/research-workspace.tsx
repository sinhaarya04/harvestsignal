"use client";
import { useState } from 'react';
import { FlaskConical, LoaderCircle, RefreshCw, TriangleAlert } from 'lucide-react';
import { EarthEnginePanel } from './earth-engine-panel';
import type { Bundle } from '@/lib/intelligence/types';
export function ResearchWorkspace({bundle,onRefresh}:{bundle:Bundle;onRefresh:()=>Promise<unknown>}){
  const [busy,setBusy]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [year,setYear]=useState(2021);
  const region=bundle.region.id;
  async function post(body:Record<string,unknown>){const r=await fetch('/api/research',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,region})});const d=await r.json() as {error?:string;count:number;nextCursor?:string|null};if(!r.ok)throw Error(d.error??'Request failed.');return d;}
  async function backfill(){setBusy('history');setError('');setNotice('');let count=0;
    try{for(let y=year;y<=new Date().getUTCFullYear();y++)for(const provider of ['weather','vegetation']){let cursor:string|undefined;
      do{setNotice(`Collecting ${provider==='weather'?'NASA weather':'MODIS vegetation'} · ${y}. ${count} observations saved so far.`);const r=await post({action:'backfill',provider,year:y,cursor});count+=r.count;cursor=r.nextCursor??undefined;}while(cursor);
      await onRefresh();
    }setNotice(`History collection complete: ${count} observations fetched. Existing dates merged without duplicating.`);}catch(e){setError((e as Error).message);setNotice(`${count} observations saved. Run again to resume the selected years; earlier data is retained.`);}finally{setBusy('');}}
  const active=!!busy;
  return <>
    {error&&<div className="alert error" role="alert"><TriangleAlert size={18}/>{error}</div>}{notice&&<div className="alert success" role="status">{busy&&<LoaderCircle size={18} className="spin"/>}{notice}</div>}
      <EarthEnginePanel bundle={bundle} onRefresh={onRefresh}/>
      <div className="two-column equal"><section className="panel"><div className="panel-header"><div><p className="eyebrow">PUBLIC ARCHIVES / NO ACCOUNT REQUIRED</p><h2>Collect the longer history</h2></div><FlaskConical size={23}/></div><div className="form-body"><p>Collect NASA POWER and MODIS for this study area from the selected year through the latest available dates. Batches save as they complete. Keep this tab open while collection runs.</p><label className="field">First year<select value={year} disabled={active} onChange={e=>setYear(Number(e.target.value))}>{Array.from({length:new Date().getUTCFullYear()-2016+1},(_,i)=><option key={i} value={2016+i}>{2016+i}</option>)}</select></label><button className="button primary" disabled={active} onClick={()=>void backfill()}>{busy==='history'?<LoaderCircle size={16} className="spin"/>:<RefreshCw size={16}/>} Collect public history</button><small>MODIS uses five-date batches. Daily weather uses calendar-year batches. Already saved periods are skipped on resume. Recent refreshes retain this archive. Coordinates changing selects a separate archive.</small></div></section></div>
  </>;
}
