import verifiedSnapshot from '@/data/bihar-paddy-procurement.json';
import { db } from '@/db/intelligence';
import { collectProcurement, indiaDate } from '@/lib/intelligence/bihar-procurement';

export const dynamic = 'force-dynamic';
const provider = 'bihar-paddy-procurement';
type Report = Awaited<ReturnType<typeof collectProcurement>>;

function json(body: unknown, status = 200) {
  return Response.json(body, {status, headers: {'Cache-Control': 'no-store'}});
}

async function latest(): Promise<Report | null> {
  // The same immutable district report is filed under both pilot regions in one transaction.
  const row = await db().prepare('SELECT payload FROM snapshots WHERE region_id=? AND provider=? ORDER BY scope DESC LIMIT 1')
    .bind('barbigha', provider).first<{payload: string}>();
  return row ? JSON.parse(row.payload) : null;
}

export async function GET() {
  try {
    const saved = await latest();
    return json({report: saved ?? verifiedSnapshot, archive: saved ? 'database' : 'bundled'});
  }
  catch {return json({error:'Could not read the procurement archive.', report:verifiedSnapshot, archive:'bundled'}, 503);}
}

export async function POST(request: Request) {
  if (request.headers.has('origin') && request.headers.get('origin') !== new URL(request.url).origin) {
    return json({error:'Cross-origin refreshes are disabled.'}, 403);
  }
  let saved: Report | null = null;
  try {
    saved = await latest();
    if (saved?.date === indiaDate(new Date())) return json({report:saved, cached:true, archive:'database'});
    const report = await collectProcurement();
    const database = db();
    const statement = database.prepare(`INSERT INTO snapshots (id,region_id,scope,provider,payload,fetched_at)
      VALUES (?,?,?,?,?,?) ON CONFLICT(region_id,scope,provider) DO NOTHING`);
    await database.batch(report.blocks.map(b => statement.bind(crypto.randomUUID(), b.pilotId, report.date,
      provider, JSON.stringify(report), report.fetchedAt)));
    return json({report: await latest(), cached:false, archive:'database'});
  } catch {
    return json({error:'No new procurement snapshot was saved. Check the public Bihar report and retry.', report:saved ?? verifiedSnapshot, archive:saved ? 'database' : 'bundled'}, 503);
  }
}
