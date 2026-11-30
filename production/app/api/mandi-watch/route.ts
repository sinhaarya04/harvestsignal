import { getRegion } from '@/db/intelligence';
import { readMandiCheck, refreshMandi } from '@/db/mandi-watch';
import { ACTIVE_REGION_IDS } from '@/lib/intelligence/domain';

export const dynamic = 'force-dynamic';

function json(body: unknown, status = 200) {
  return Response.json(body, {status, headers: {'Cache-Control': 'no-store'}});
}

async function check(request: Request, refresh: boolean) {
  const url = new URL(request.url);
  const area = url.searchParams.get('region') ?? '';
  if (!ACTIVE_REGION_IDS.includes(area)) return json({error: 'Choose Barbigha or Shekhpura.'}, 400);
  if (refresh && request.headers.has('origin') && request.headers.get('origin') !== url.origin) {
    return json({error: 'Cross-origin refreshes are disabled.'}, 403);
  }
  try {
    const region = await getRegion(area);
    if (region.variety !== 'Super Ponni' || region.commodity !== 'Paddy(Common)') {
      return json({error: 'This monitor tracks the Super Ponni paddy series.'}, 409);
    }
    const result = refresh ? await refreshMandi(region) : await readMandiCheck(region);
    return json({region: area, check: result});
  } catch {
    return json({error: 'Could not read or save the mandi check. Try again later.'}, 503);
  }
}

export const GET = (request: Request) => check(request, false);
export const POST = (request: Request) => check(request, true);
