import { env } from 'cloudflare:workers';
import { z } from 'zod';
import { MAX_MANIFEST_BYTES, MAX_TILE_BYTES, sha256 } from '@/lib/intelligence/atlas-imagery';
import { ImageryError, publishImagery, readImagery, readImageryTile, saveCollectionCheck, uploadTile } from '@/lib/intelligence/atlas-imagery-store';

export const dynamic = 'force-dynamic';
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
function bucket() {
  if (!env.BUCKET) throw new ImageryError('Imagery storage is not connected', 503);
  return env.BUCKET;
}
function failure(error: unknown) {
  if (error instanceof ImageryError) return json({ error: error.message }, error.status);
  if (error instanceof z.ZodError || error instanceof SyntaxError) return json({ error: 'Invalid imagery manifest or collection report' }, 400);
  return json({ error: 'Imagery storage could not complete this request. Previously published imagery is retained.' }, 503);
}
async function authorize(request: Request) {
  const secret = (env as unknown as Record<string, unknown>).ATLAS_PUBLISH_TOKEN;
  const received = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? '';
  if (typeof secret !== 'string' || secret.length < 32 || !request.headers.get('authorization')?.startsWith('Bearer ') || received.length < 32 || received.length > 256) throw new ImageryError('Publication is not authorized', 403);
  const [a, b] = await Promise.all([sha256(new TextEncoder().encode(secret)), sha256(new TextEncoder().encode(received))]);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  if (difference) throw new ImageryError('Publication is not authorized', 403);
}
async function boundedBody(request: Request, limit: number) {
  if (Number(request.headers.get('content-length')) > limit) throw new ImageryError('Imagery request exceeds its size limit', 413);
  const reader = request.body?.getReader();
  if (!reader) throw new ImageryError('Request body is required');
  const chunks: Uint8Array[] = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    size += value.length;
    if (size > limit) { await reader.cancel(); throw new ImageryError('Imagery request exceeds its size limit', 413); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}
export async function GET(request: Request) {
  try {
    const asset = new URL(request.url).searchParams.get('asset');
    return asset === null ? json(await readImagery(bucket())) : await readImageryTile(bucket(), asset);
  } catch (error) { return failure(error); }
}
export async function PUT(request: Request) {
  try {
    await authorize(request);
    const asset = new URL(request.url).searchParams.get('asset') ?? '';
    const bytes = await boundedBody(request, MAX_TILE_BYTES);
    try { return json({ ok: true, ...await uploadTile(bucket(), asset, bytes) }); }
    catch (error) { if (error instanceof Error && !(error instanceof ImageryError) && /PNG|dimensions/.test(error.message)) throw new ImageryError(error.message); throw error; }
  } catch (error) { return failure(error); }
}
export async function POST(request: Request) {
  try {
    await authorize(request);
    const body = JSON.parse(new TextDecoder().decode(await boundedBody(request, MAX_MANIFEST_BYTES)));
    if (body.action === 'publish') return json({ ok: true, ...await publishImagery(bucket(), body.manifest) });
    if (body.action === 'check') { await saveCollectionCheck(bucket(), body.report); return json({ ok: true }); }
    throw new ImageryError('Unknown imagery action');
  } catch (error) { return failure(error); }
}
