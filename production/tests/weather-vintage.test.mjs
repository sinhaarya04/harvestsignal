import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { indiaWeatherDay, readWeatherCapture, weatherCaptureInsert } from '../db/weather-vintage.ts';

test('weather captures replay only the first routine window saved by the cutoff for that location', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE snapshots(id TEXT PRIMARY KEY, region_id TEXT, scope TEXT,
    provider TEXT, payload TEXT, fetched_at TEXT, UNIQUE(region_id,scope,provider))`);
  const database = { prepare(sql) {
    const query = sqlite.prepare(sql);
    return { bind(...args) { return { run: () => query.run(...args), first: () => query.get(...args) }; } };
  } };
  const before = '2026-11-30T18:28:59.999Z';
  const first = '2026-11-30T18:29:00.000Z';
  const retry = '2026-11-30T18:29:59.999Z';
  const next = '2026-11-30T18:30:00.000Z';
  const write = (at, rain, scope='pilot-coordinates') => {
    const payload = { points: [{ date: '2026-11-16', rainfall: rain, temperature: null }] };
    return weatherCaptureInsert(database,'barbigha',scope,JSON.stringify(payload),at).run();
  };
  const read = asOf => readWeatherCapture(database,'barbigha','pilot-coordinates',asOf);
  try {
    write(first, 0);
    write(retry, 99);
    write(next, 2);
    write(next, 49, 'different-coordinates');
    assert.equal(await read(before), null);
    assert.equal((await read(retry)).capturedAt, first);
    assert.deepEqual((await read(retry)).weather.points[0], {date:'2026-11-16',rainfall:0,temperature:null});
    const current = await read(next);
    assert.equal(current.kind, 'historical-gridded-weather');
    assert.equal(current.weather.points[0].rainfall, 2);
    assert.equal(current.collectionDayIndia, '2026-12-01');
    assert.equal(indiaWeatherDay(retry), '2026-11-30');
    assert.equal(await readWeatherCapture(database,'shekhpura','pilot-coordinates',next), null);
  } finally { sqlite.close(); }
});
