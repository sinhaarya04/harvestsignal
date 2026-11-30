import assert from 'node:assert/strict';
import { sha256 } from '../lib/intelligence/atlas-imagery.ts';

const base = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:5181');
if (!['127.0.0.1', 'localhost'].includes(base.hostname)) throw Error('Integration fixtures may only run on loopback');
const token = 'local-test-only-not-a-production-secret';
const url = new URL('/api/atlas-imagery', base);
const call = (body, authorized = true) => fetch(url, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...(authorized ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
});
const initialResponse = await fetch(url);
assert.equal(initialResponse.status, 200);
assert.match(initialResponse.headers.get('content-type'), /application\/json/);
assert.equal(initialResponse.headers.get('cache-control'), 'no-store');
const initial = await initialResponse.json();
assert.ok(Object.hasOwn(initial, 'manifest') && Object.hasOwn(initial, 'check'));
assert.equal((await call({ action: 'publish' }, false)).status, 403);
assert.equal((await fetch(url, { method: 'PUT', body: 'unauthorized' })).status, 403);
assert.equal((await call({ action: 'publish', manifest: {} })).status, 400);
assert.equal((await fetch(new URL('/api/atlas-imagery?asset=../private', base))).status, 404);
assert.equal((await fetch(url, { method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: new Uint8Array(5 * 1024 * 1024 + 1) })).status, 413);
assert.deepEqual(await (await fetch(url)).json(), initial, 'Rejected writes must not change published state');

if (initial.manifest) {
  const m = initial.manifest;
  for (const tile of m.tiles) {
    const response = await fetch(new URL(`/api/atlas-imagery?asset=${encodeURIComponent(`${m.id}/${tile.file}`)}`, base));
    assert.equal(response.status, 200); assert.equal(response.headers.get('content-type'), 'image/png');
    assert.match(response.headers.get('cache-control'), /private.*immutable/);
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.equal(bytes.length, tile.size_bytes); assert.equal(await sha256(bytes), tile.sha256);
  }
  const invalid = structuredClone(m); invalid.scope_sha256 = '0'.repeat(64);
  assert.equal((await call({ action: 'publish', manifest: invalid })).status, 400);
  const incomplete = structuredClone(m); incomplete.id += '-incomplete';
  const nextDate = new Date(Date.parse(m.acquired_at) + 1000).toISOString();
  incomplete.acquired_at = incomplete.source_items[0].acquired_at = nextDate;
  assert.equal((await call({ action: 'publish', manifest: incomplete })).status, 409);
  assert.equal((await (await fetch(url)).json()).manifest.id, m.id);
  assert.equal((await call({ action: 'publish', manifest: m })).status, 200, 'Exact publication retry is idempotent');
  console.log(`Atlas HTTP checks passed; ${m.tiles.length} published PNGs verified against their hashes.`);
} else console.log('Atlas HTTP checks passed for empty storage. Run again after a local fixture publication.');
