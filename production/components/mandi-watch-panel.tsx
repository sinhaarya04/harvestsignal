"use client";

import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { MandiCheck } from '@/db/mandi-watch';

const instant = new Intl.DateTimeFormat('en-IN', {dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'});
const amount = new Intl.NumberFormat('en-IN',{maximumFractionDigits:2});

async function requestCheck(region: string, options: RequestInit) {
  const response = await fetch('/api/mandi-watch?region='+encodeURIComponent(region), {cache:'no-store',...options});
  const result = await response.json() as {check?: MandiCheck | null; error?:string};
  if (!response.ok) throw Error(result.error ?? 'Price check failed.');
  return result.check ?? null;
}

export function MandiWatchPanel({region,onRefresh}:{region:string;onRefresh:()=>Promise<unknown>}) {
  const [check,setCheck]=useState<MandiCheck|null>(null);
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  useEffect(()=>{
    const cancel=new AbortController();
    requestCheck(region,{signal:cancel.signal}).then(setCheck).catch(e=>{if(!cancel.signal.aborted)setError(e.message);})
      .finally(()=>{if(!cancel.signal.aborted)setBusy(false);});
    return ()=>cancel.abort();
  },[region]);
  async function collect() {
    setBusy(true); setError('');
    try { const next=await requestCheck(region,{method:'POST'}); setCheck(next); await onRefresh(); }
    catch (e) {setError(e instanceof Error?e.message:'Cannot check prices.');}
    finally {setBusy(false);}
  }
  return <section className="panel">
    <div className="panel-header"><div><h2>Mandi price monitor</h2>
      <p>Paddy(Common) · Super Ponni · FAQ · ₹ per quintal</p></div>
      <button className="button secondary" disabled={busy} onClick={collect}><RefreshCw size={15} className={busy?'spin':''}/>{busy?'Checking…':'Check mandi prices'}</button>
    </div>
    <div className="form-body" aria-live="polite">
      {error&&<p role="alert">{error}</p>}
      {check?<div>
        <p><strong>{check.latestPrice!=null?'₹'+amount.format(check.latestPrice)+'/quintal':'No saved price'}</strong>{check.latestDate&&' · Last recorded price '+check.latestDate}</p>
        <p>Checked {instant.format(new Date(check.checkedAt))} IST. {check.status==='complete'?(check.added?check.added+' observations added.':'No additional dates found.'):(check.status==='partial'?'Some sources or records could not be verified.':'The sources could not be verified.')}</p>
        <details><summary>Source results</summary><ul>{check.sources.map(source=><li key={source.feed}><a href={source.url} target="_blank" rel="noreferrer">{source.feed==='daily'?'Daily mandi feed':'Variety-wise archive'}</a> · {source.complete?'Checked':source.error??'Unavailable'}</li>)}
          {check.lastWeek&&<li><a href={check.lastWeek.url} target="_blank" rel="noreferrer">AGMARKNET seven-day report</a> · {check.lastWeek.complete?`${check.lastWeek.from} to ${check.lastWeek.through}: ${check.lastWeek.varietyQuotes.length} matching variety quotes. This report omits grade.`:'Unavailable'}</li>}
          {check.monthly&&<li><a href={check.monthly.url} target="_blank" rel="noreferrer">AGMARKNET monthly report</a> · {check.monthly.period}: {check.monthly.complete?(check.monthly.reportedMonthlyPrice===null?'No matching monthly price reported.':'Monthly figure ₹'+amount.format(check.monthly.reportedMonthlyPrice)+'/quintal.'):'Unavailable'}</li>}
        </ul>
        {!!check.conflicts.length&&<p>{check.conflicts.length} conflicting dates need review.</p>}</details>
      </div>:!busy&&!error&&<p>No check has been recorded yet.</p>}
    </div>
  </section>;
}
