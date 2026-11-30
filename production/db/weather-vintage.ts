import type { Weather } from '../lib/intelligence/types';

export function indiaWeatherDay(instant: string) {
  return new Date(Date.parse(instant) + 330 * 60_000).toISOString().slice(0, 10);
}

const archiveScope = (scope: string) => scope + '/daily-weather';

// The first successful routine fetch on an India calendar day is the weather
// window available to prospective tests. Backfills only update the chart.
export function weatherCaptureInsert(database: D1Database, region: string, scope: string, payload: string, capturedAt: string) {
  return database.prepare(`INSERT INTO snapshots (id,region_id,scope,provider,payload,fetched_at)
    VALUES (?,?,?,?,?,?) ON CONFLICT(region_id,scope,provider) DO NOTHING`)
    .bind(crypto.randomUUID(), region, archiveScope(scope), indiaWeatherDay(capturedAt), payload, capturedAt);
}

export async function readWeatherCapture(database: D1Database, region: string, scope: string, asOf: string) {
  const row = await database.prepare(`SELECT provider,fetched_at,payload FROM snapshots
    WHERE region_id=? AND scope=? AND fetched_at<=? ORDER BY fetched_at DESC LIMIT 1`)
    .bind(region, archiveScope(scope), asOf)
    .first<{ provider: string; fetched_at: string; payload: string }>();
  if (!row) return null;
  return {
    kind: 'historical-gridded-weather' as const,
    collectionDayIndia: row.provider,
    capturedAt: row.fetched_at,
    weather: JSON.parse(row.payload) as Weather,
  };
}
