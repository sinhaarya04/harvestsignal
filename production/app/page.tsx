"use client";
import { useEffect, useState } from 'react';
import { ACTIVE_REGION_IDS, DEFAULT_REGIONS, PRIMARY_REGION_ID } from '@/lib/intelligence/domain';
import type { DailyPrice, PriceArchiveInfo, Region, Week } from '@/lib/intelligence/types';

type MarketData = {
  prices: DailyPrice[];
  region: Region;
  priceArchive: PriceArchiveInfo | null;
  weeks: Week[];
  connections: {market: boolean};
};
const markets = DEFAULT_REGIONS.filter(region => ACTIVE_REGION_IDS.includes(region.id));

export default function Home() {
  const [market, setMarket] = useState(PRIMARY_REGION_ID);
  const [data, setData] = useState<MarketData | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState('');
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch('/api/intelligence?region=' + encodeURIComponent(market), {cache: 'no-store', signal: controller.signal});
        const result = await response.json() as MarketData & {error?: string};
        if (!response.ok) throw new Error(result.error);
        if (!controller.signal.aborted) setData(result);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Unable to load prices.');
      }
    }
    void load();
    return () => controller.abort();
  }, [market, revision]);

  async function submit(action: 'import' | 'sync') {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      if (action === 'import' && (!file || file.size > 1500000)) throw new Error('Choose a CSV of at most 1.5 MB.');
      const body = action === 'import'
        ? {action, region: market, csv: await file!.text(), source}
        : {action, region: market, provider: 'market'};
      const response = await fetch('/api/intelligence', {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)
      });
      const result = await response.json() as {count: number; error?: string};
      if (!response.ok) throw new Error(result.error);
      setNotice(result.count + ' observations saved.');
      setRevision(value => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save observations.');
    } finally {
      setSaving(false);
    }
  }

  return <main>
    <header><p>HarvestSignal · Bihar</p><h1>Mandi prices</h1></header>
    <label>Study market <select value={market} disabled={saving} onChange={event => {
      setMarket(event.target.value); setData(null); setFile(null); setSource(''); setError(''); setNotice('');
    }}>{markets.map(region => <option key={region.id} value={region.id}>{region.name}</option>)}</select></label>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!data && !error && <p>Loading saved prices…</p>}
    {data && <>
      <section><h2>{data.region.name} · {data.region.variety}</h2>
        <p>{data.prices.length} daily observations across {data.weeks.length} completed weeks.</p>
        {data.priceArchive && <p>Government archive from {data.priceArchive.firstDate} to {data.priceArchive.lastDate}. Grade {data.priceArchive.grade}. <a href={data.priceArchive.sourceUrl}>View source</a></p>}
        <table><thead><tr><th>Arrival date</th><th>Modal price (₹/quintal)</th></tr></thead>
          <tbody>{data.prices.slice().reverse().map(record => <tr key={record.date}>
            <td>{record.date}</td><td>{record.price.toLocaleString('en-IN')}</td>
          </tr>)}</tbody></table>
      </section>
      <section key={market}><h2>Import market prices</h2>
        <p>Use a CSV with date and price or arrival_date and modal_price. Supply prices in rupees per quintal.</p>
        <label>Price CSV <input type="file" accept=".csv,text/csv" disabled={saving} onChange={event => setFile(event.target.files?.[0] ?? null)}/></label>
        <label>Source citation <input value={source} maxLength={600} disabled={saving} onChange={event => setSource(event.target.value)}/></label>
        <button disabled={saving || !file || !source.trim()} onClick={() => void submit('import')}>Validate and save prices</button>
        {data.connections.market && <button disabled={saving} onClick={() => void submit('sync')}>Fetch current reported prices</button>}
      </section>
    </>}
  </main>;
}
