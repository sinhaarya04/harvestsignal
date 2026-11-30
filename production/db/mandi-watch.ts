import { collectMandi, MANDI_UNIT_SOURCE, type MandiCollection, type MandiRow } from '../lib/intelligence/mandi-watch.ts';
import type { Region } from '../lib/intelligence/types';
import archive from '../data/pilot-prices.json' with { type: 'json' };
import { db, runtimeSecrets } from './intelligence';

type Context = Partial<Omit<MandiCollection, 'checkedAt' | 'status' | 'rows' | 'conflicts' | 'sources'>>;
type Report = Pick<MandiCollection, 'checkedAt' | 'status' | 'conflicts' | 'sources'> & Context & { added: number };
export type MandiCheck = Report & {
  latestDate: string | null;
  latestPrice: number | null;
  savedRows: number;
  cached: boolean;
};

const PROVIDER = 'mandi-watch';
const SCOPE = 'Bihar/Sheikhpura/Paddy(Common)/Super Ponni/FAQ/INR-per-quintal';
const SERIES = 'region_id=? AND commodity=? AND variety=?';

function seriesFor(region: Region) {
  const key = region.id;
  if (key !== 'barbigha' && key !== 'shekhpura') return null;
  const series = archive.regions[key];
  return region.name === series.market && region.district === series.district &&
    region.commodity === series.commodity && region.variety === series.variety ? series : null;
}

export async function readMandiCheck(region: Region): Promise<MandiCheck | null> {
  if (!seriesFor(region)) return null;
  // One D1 batch gives the report and current series from the same database snapshot.
  const database = db();
  const [snap, latest, count] = await database.batch<Record<string, unknown>>([
    database.prepare('SELECT payload FROM snapshots WHERE region_id=? AND scope=? AND provider=?')
      .bind(region.id, SCOPE, PROVIDER),
    database.prepare(`SELECT date,price FROM market_prices WHERE ${SERIES} ORDER BY date DESC LIMIT 1`)
      .bind(region.id, region.commodity, region.variety),
    database.prepare(`SELECT count(*) AS n FROM market_prices WHERE ${SERIES}`)
      .bind(region.id, region.commodity, region.variety),
  ]);
  if (!snap.results.length) return null;
  const report: Report = JSON.parse(String(snap.results[0].payload));
  const row = latest.results[0];
  return {...report, latestDate: row ? String(row.date) : null, latestPrice: row ? Number(row.price) : null,
    savedRows: Number(count.results[0].n), cached: false};
}

// A unique prefix identifies exactly the prices inserted by this transaction,
// even when another refresh already reported some of the same dates.
const RUN_ROWS = 'SELECT id FROM market_prices WHERE id >= ? AND id < ?';
const reportUpdate = `
  WITH candidates AS (
    SELECT json_extract(value,'$[0]') date, json_extract(value,'$[1]') lo,
      json_extract(value,'$[2]') modal, json_extract(value,'$[3]') hi FROM json_each(?)
  ), saved AS (
    SELECT date, price, CASE WHEN json_valid(source) THEN source ELSE '{}' END evidence
    FROM market_prices WHERE ${SERIES}
  ), conflicts AS (
    SELECT value date FROM json_each(?)
    UNION
    SELECT c.date FROM candidates c JOIN saved s ON s.date=c.date WHERE s.price<>c.modal
      OR (json_extract(s.evidence,'$.provider')='mandi-watch' AND
        (json_extract(s.evidence,'$.min_price')<>c.lo OR json_extract(s.evidence,'$.max_price')<>c.hi))
  ), counter AS (SELECT count(*) n FROM (${RUN_ROWS}))
  INSERT INTO snapshots (id,region_id,scope,provider,payload,fetched_at)
  SELECT ?,?,?,?,json_set(?, '$.added',(SELECT n FROM counter),
    '$.conflicts',json((SELECT json_group_array(date) FROM (SELECT date FROM conflicts ORDER BY date))),
    '$.status',CASE WHEN EXISTS(SELECT 1 FROM conflicts) AND ?='complete' THEN 'partial' ELSE ? END),?
  WHERE true
  ON CONFLICT(region_id,scope,provider) DO UPDATE SET
    id=excluded.id,payload=excluded.payload,fetched_at=excluded.fetched_at
  WHERE excluded.fetched_at > snapshots.fetched_at
`;

type Collection = Pick<MandiCollection,'checkedAt'|'rows'|'status'|'sources'|'conflicts'> & Context;

export async function saveMandiCheck(region: Region, collection: Collection): Promise<MandiCheck> {
  const series = seriesFor(region);
  if (!series) throw Error('Unsupported mandi price series.');
  const {rows, ...metadata} = collection;
  const conflicts = new Set(metadata.conflicts);
  const archived = new Map(series.records.map(row => [row.date,row]));
  const validRows: MandiRow[] = [];
  for (const row of rows) {
    if (row.state !== 'Bihar' || row.district !== region.district || row.market !== region.name ||
        row.commodity !== region.commodity || row.variety !== region.variety || row.grade !== series.grade ||
        row.unit !== 'INR/quintal') throw Error('Mandi observation does not match the selected series.');
    const old = archived.get(row.date);
    if (old && (old.min_price !== row.min_price || old.modal_price !== row.modal_price || old.max_price !== row.max_price)) {
      conflicts.add(row.date);
    }
    if (!conflicts.has(row.date)) validRows.push(row);
  }
  // A successful supplementary report can establish coverage without establishing
  // a verified daily price. Its figures stay in the report, outside market_prices.
  const hasContext = metadata.monthly?.complete || metadata.lastWeek?.complete;
  const status = metadata.status === 'error' && hasContext ? 'partial' : metadata.status;
  const run = crypto.randomUUID(), low = run + ':', high = run + ';';
  const database = db(), identity = [region.id,region.commodity,region.variety];
  const statements: D1PreparedStatement[] = [];
  // Keep each bound JSON argument small and avoid D1's SQL parameter limit.
  for (let index = 0; index < validRows.length; index += 100) {
    const group = validRows.slice(index,index+100).map(row => ({
      ...row, provider: PROVIDER, unit_source_url: MANDI_UNIT_SOURCE,
    }));
    statements.push(database.prepare(`
      INSERT INTO market_prices(id,region_id,commodity,variety,date,price,source,ingested_at)
      SELECT ? || json_extract(value,'$.date'),?,?,?,json_extract(value,'$.date'),
        json_extract(value,'$.modal_price'),value,? FROM json_each(?) WHERE true
      ON CONFLICT(region_id,commodity,variety,date) DO NOTHING`)
      .bind(low,...identity,metadata.checkedAt,JSON.stringify(group)));
  }
  for (const table of ['forecast_runs','research_evaluations']) {
    statements.push(database.prepare(`UPDATE ${table} SET invalidated_at=?
      WHERE ${SERIES} AND invalidated_at IS NULL AND EXISTS (${RUN_ROWS})`)
      .bind(metadata.checkedAt,...identity,low,high));
  }
  const comparisons = validRows.map(r => [r.date,r.min_price,r.modal_price,r.max_price]);
  statements.push(database.prepare(reportUpdate).bind(JSON.stringify(comparisons),...identity,
    JSON.stringify([...conflicts]),low,high,run,region.id,SCOPE,PROVIDER,JSON.stringify(metadata),
    status,status,metadata.checkedAt));
  statements.push(database.prepare(`INSERT INTO ingestion_runs(id,region_id,provider,status,count,message,created_at)
    SELECT id,region_id,'market',CASE WHEN json_extract(payload,'$.status')='complete' THEN 'success'
      ELSE json_extract(payload,'$.status') END,json_extract(payload,'$.added'),
      'Mandi price check: ' || json_extract(payload,'$.status') || '; dates requiring review: ' ||
      json_array_length(payload,'$.conflicts') || '.',fetched_at FROM snapshots WHERE id=?`).bind(run));
  await database.batch(statements);
  const current = await readMandiCheck(region);
  if (!current) throw Error('Unable to read saved mandi check.');
  return current;
}

export async function refreshMandi(region: Region): Promise<MandiCheck> {
  if (!seriesFor(region)) throw Error('Unsupported mandi price series.');
  const previous = await readMandiCheck(region);
  if (previous) {
    const age = Date.now() - Date.parse(previous.checkedAt);
    const ttl = previous.status === 'complete' ? 5 * 60_000 : 60_000;
    if (age >= 0 && age < ttl) return {...previous,cached:true};
  }
  const started = new Date().toISOString();
  let result: Collection;
  try {
    result = await collectMandi(region,runtimeSecrets().DATA_GOV_IN_API_KEY ?? '');
  } catch {
    result = {checkedAt: started,status:'error',rows:[],sources:[],conflicts:[]};
  }
  return saveMandiCheck(region,result);
}
