import { z } from 'zod';
import { getBundle, getRegion, runtimeSecrets, savePrices } from '@/db/intelligence';
import { PRIMARY_REGION_ID, REGION_IDS, csvText, parsePriceRows } from '@/lib/intelligence/domain';
import { fetchMarket } from '@/lib/intelligence/providers';

export const dynamic = 'force-dynamic';

const regionId = z.enum(REGION_IDS);
const inputs = z.discriminatedUnion('action', [
  z.object({ action: z.literal('sync'), region: regionId, provider: z.literal('market') }),
  z.object({ action: z.literal('import'), region: regionId, csv: z.string().min(1).max(1500000), source: z.string().min(1).max(600) }),
]);

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function GET(request: Request) {
  try {
    const value = new URL(request.url).searchParams.get('region') ?? PRIMARY_REGION_ID;
    return json(await getBundle(regionId.parse(value)));
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : 'Unable to load market data.' }, 400);
  }
}

export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return json({ error: 'Cross-origin writes are not accepted.' }, 403);
  try {
    const raw = await request.text();
    if (raw.length > 1700000) return json({ error: 'Request is too large.' }, 413);
    const input = inputs.parse(JSON.parse(raw));
    const region = await getRegion(input.region);
    if (input.action === 'import') {
      const rows = parsePriceRows(input.csv, input.source, region);
      await savePrices(region, rows);
      return json({ ok: true, count: rows.length });
    }
    const records = await fetchMarket(region, runtimeSecrets().DATA_GOV_IN_API_KEY ?? '');
    if (!records.length) return json({error: 'The current-day feed has no matching rows.'}, 502);
    const csv = csvText(records.map(row => ({
      date: row.arrival_date, price: row.modal_price, market: row.market, commodity: row.commodity, variety: row.variety
    })));
    const source = 'data.gov.in · Agmarknet current-day feed · https://www.data.gov.in/resource/current-daily-price-various-commodities-various-markets-mandi';
    const rows = parsePriceRows(csv, source, region);
    await savePrices(region, rows);
    return json({ok: true, count: rows.length});
  } catch (error) {
    return json({error: error instanceof Error ? error.message : 'Unable to import market prices.'}, 400);
  }
}
