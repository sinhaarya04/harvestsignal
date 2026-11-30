"use client";

import { useEffect, useState } from 'react';
import type { pilotForecast } from '@/db/pilot-forecast';
import type { collectProcurement } from '@/lib/intelligence/bihar-procurement';
import type { Weather } from '@/lib/intelligence/types';

type Benchmark = Awaited<ReturnType<typeof pilotForecast>>;
type Purchases = Awaited<ReturnType<typeof collectProcurement>>;
const tonnes = new Intl.NumberFormat('en-IN', {maximumFractionDigits: 3});
const price = new Intl.NumberFormat('en-IN', {maximumFractionDigits: 2});
const date = (day: string) => new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
}).format(new Date(day));

export function PilotForecastPanel({region, weather}: {region: string; weather: Weather | null}) {
  const [result, setResult] = useState<Benchmark | null>(null);
  const [failed, setFailed] = useState(false);
  const [purchases, setPurchases] = useState<Purchases | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/pilot-forecast?region=' + encodeURIComponent(region), {signal: controller.signal, cache: 'no-store'})
      .then(async response => {
        if (!response.ok) throw new Error('Forecast status unavailable');
        const value: Benchmark = await response.json();
        if (!controller.signal.aborted) setResult(value);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    fetch('/api/procurement-watch', {signal: controller.signal, cache: 'no-store'})
      .then(async response => {
        if (!response.ok) return;
        const value: {report?: Purchases} = await response.json();
        if (!controller.signal.aborted) setPurchases(value.report ?? null);
      })
      .catch(() => { /* The source link remains available when a report cannot be loaded. */ });
    return () => controller.abort();
  }, [region]);

  const latestWeather = weather?.points.findLast(point => point.temperature !== null && point.rainfall !== null);
  const block = purchases?.blocks.find(item => item.pilotId === region);
  const prediction = result?.history.find(row => row.targetStart === result.nextTarget.targetStart);
  const scored = result?.history.filter(row => row.outcome?.result === 'scored') ?? [];
  return <section className="panel">
    <div className="panel-header"><div><h2>January forecast trial</h2>
      <p>Can the latest verified mandi price predict next week’s median?</p></div></div>
    <div className="form-body" aria-live="polite">
      {failed && <p role="alert">Forecast trial status could not be loaded.</p>}
      {!failed && !result && <p>Loading trial status…</p>}
      {result && <>
        <p><strong>Week of {date(result.nextTarget.targetStart)}</strong> · {prediction
          ? 'Trial estimate ₹' + price.format(prediction.prediction) + ' per quintal'
          : result.status === 'eligible' ? 'Ready for the next scheduled check' : 'Waiting for a fresh verified price'}</p>
        {result.latestVerified && <p>Last verified quote on {date(result.latestVerified.date)} · ₹{price.format(result.latestVerified.price)} per quintal.</p>}
        <p>Each estimate uses a verified quote from the preceding seven days. We score it against the median of at least three reported days when the week and its seven-day reporting window have closed.</p>
        {!!result.history.length && <details><summary>Trial results · {scored.length} scored</summary>
          <ul>{result.history.map(row => <li key={row.targetStart}>{date(row.targetStart)} · estimated ₹{price.format(row.prediction)} · {row.outcome?.absoluteError != null
            ? 'absolute error ₹' + price.format(row.outcome.absoluteError) + '/quintal'
            : row.outcome ? 'too few reported days to score' : 'awaiting outcome'}</li>)}</ul></details>}
      </>}
      {latestWeather && <p>Temperature and rainfall observations through {date(latestWeather.date)}. <a href={'/api/intelligence?export=weather-as-of&region=' + encodeURIComponent(region)} target="_blank" rel="noreferrer">View the weather available at collection</a></p>}
      <p>{purchases && block && <>Cooperatives in {block.name} block bought {tonnes.format(block.todayMt)} tonnes of paddy on {date(purchases.date)}. </>}
        <a href="/api/procurement-watch" target="_blank" rel="noreferrer">View the procurement report</a></p>
    </div>
  </section>;
}
