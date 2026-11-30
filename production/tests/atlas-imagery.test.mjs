import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { atlasManifestSchema, collectionCheck, imageryAsset, pngDimensions } from '../lib/intelligence/atlas-imagery.ts';
import { IMAGERY_PREFIX, publishImagery, readImagery, readImageryTile, saveCollectionCheck, uploadTile } from '../lib/intelligence/atlas-imagery-store.ts';
import { commitImagerySwap } from '../lib/intelligence/imagery-swap.ts';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/atlas-manifest.json', import.meta.url)));
const clone = () => structuredClone(fixture);
class Bucket {
  objects = new Map(); counter = 0; beforePut;
  async get(key) {
    const object = this.objects.get(key);
    if (!object) return null;
    return { ...object, body: new Blob([object.bytes]).stream(), json: async () => JSON.parse(new TextDecoder().decode(object.bytes)) };
  }
  async head(key) { return this.get(key); }
  async put(key, value, options = {}) {
    if (this.beforePut) await this.beforePut(key);
    const prior = this.objects.get(key), condition = options.onlyIf;
    if (condition?.etagDoesNotMatch === '*' && prior) return null;
    if (condition?.etagMatches && condition.etagMatches !== prior?.etag) return null;
    const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value);
    const etag = String(++this.counter);
    const object = { bytes, size: bytes.length, etag, httpEtag: `"${etag}"`, customMetadata: options.customMetadata, httpMetadata: options.httpMetadata };
    this.objects.set(key, object); return object;
  }
}
function seedTiles(bucket, manifest) {
  for (const tile of manifest.tiles) bucket.objects.set(`${IMAGERY_PREFIX}runs/${manifest.id}/${tile.file}`, {
    size: tile.size_bytes, customMetadata: { sha256: tile.sha256, width: String(tile.width), height: String(tile.height) },
  });
}

test('manifest rejects wrong scope, partial coverage, mixed acquisition dates, and missing or duplicate tiles', () => {
  assert.equal(atlasManifestSchema.parse(clone()).tiles.length, 30);
  for (const mutate of [
    m => { m.scope_sha256 = '0'.repeat(64); },
    m => { m.coverage.per_area[0].screened_percent = 85; },
    m => { m.source_items[0].acquired_at = '2026-10-22T00:00:00.000Z'; },
    m => { m.tiles.pop(); }, m => { m.tiles[1] = m.tiles[0]; },
    m => { m.tiles[0].file = '../secret'; },
  ]) { const m = clone(); mutate(m); assert.throws(() => atlasManifestSchema.parse(m)); }
});
test('collection reports map to UI state and failed reads never look like a successful unchanged check', () => {
  const check = collectionCheck({ checked_at: '2026-11-17T00:00:00Z', status: 'unchanged', read_failures: 2, reason: '/private/path' });
  assert.equal(check.outcome, 'failed'); assert.equal(check.message.includes('/private'), false);
  assert.equal(collectionCheck({ checked_at: '2026-11-17T00:00:00Z', status: 'updated' }).outcome, 'updated');
});
test('empty store is explicit and incomplete publication preserves the current acquisition', async () => {
  const bucket = new Bucket(); assert.deepEqual(await readImagery(bucket), { manifest: null, check: null });
  await assert.rejects(publishImagery(bucket, clone()), /missing/);
  assert.equal((await readImagery(bucket)).manifest, null);
  seedTiles(bucket, fixture); await publishImagery(bucket, fixture);
  const newer = clone(); newer.id += '-new'; newer.acquired_at = newer.source_items[0].acquired_at = '2026-10-24T00:00:00.000Z';
  await assert.rejects(publishImagery(bucket, newer), /missing/);
  assert.equal((await readImagery(bucket)).manifest.id, fixture.id);
});
test('publication is idempotent, immutable, and cannot move backwards in time', async () => {
  const bucket = new Bucket(); seedTiles(bucket, fixture); await publishImagery(bucket, fixture);
  assert.equal((await publishImagery(bucket, fixture)).unchanged, true);
  const changed = clone(); changed.attribution += ' changed';
  await assert.rejects(publishImagery(bucket, changed), /immutable/);
  const older = clone(); older.id += '-old'; older.acquired_at = older.source_items[0].acquired_at = '2026-10-20T00:00:00.000Z';
  await assert.rejects(publishImagery(bucket, older), /newer acquisition/);
});
test('concurrent publication cannot overwrite a pointer advanced by another writer', async () => {
  const bucket = new Bucket(); seedTiles(bucket, fixture);
  const other = clone(); other.id += '-other';
  bucket.beforePut = async key => {
    if (key === `${IMAGERY_PREFIX}current.json`) {
      bucket.beforePut = null; await bucket.put(key, JSON.stringify(other));
    }
  };
  await assert.rejects(publishImagery(bucket, fixture), /changed during publication/);
  assert.equal((await readImagery(bucket)).manifest.id, other.id);
});
test('older collection checks cannot replace newer failure status', async () => {
  const bucket = new Bucket();
  await saveCollectionCheck(bucket, { checked_at: '2026-11-17T00:00:00Z', status: 'failed' });
  await saveCollectionCheck(bucket, { checked_at: '2026-11-16T00:00:00Z', status: 'updated' });
  assert.equal((await readImagery(bucket)).check.outcome, 'failed');
});
test('asset reads are limited to declared tiles and PNG uploads are immutable', async () => {
  const bucket = new Bucket();
  for (const path of ['../x', `${fixture.id}/../secret`, `${fixture.id}/manifest.json`, 'https://example.org/file']) {
    assert.equal(imageryAsset(path), null); await assert.rejects(readImageryTile(bucket, path), /not found/);
  }
  const bytes = new Uint8Array(33); bytes.set([137,80,78,71,13,10,26,10], 0); bytes.set([73,72,68,82], 12);
  bytes[19] = 1; bytes[23] = 1; bytes[24] = 8; bytes[25] = 6;
  assert.deepEqual(pngDimensions(bytes), { width: 1, height: 1 });
  const asset = `${fixture.id}/r00-c00.png`;
  const first = await uploadTile(bucket, asset, bytes); assert.deepEqual(await uploadTile(bucket, asset, bytes), first);
  bytes[32] = 1; await assert.rejects(uploadTile(bucket, asset, bytes), /different bytes/);
  await assert.rejects(readImageryTile(bucket, asset), /acquisition not found/);
});
test('failed or cancelled replacement keeps the old imagery; success commits only after every tile', async () => {
  let visible = 'old', discarded = 0; const controller = new AbortController();
  assert.equal(await commitImagerySwap([Promise.resolve(), Promise.reject(Error('tile failure'))], controller.signal, () => { visible = 'new'; }, () => discarded++), false);
  assert.equal(visible, 'old');
  let resolve; const pending = new Promise(done => { resolve = done; });
  const swap = commitImagerySwap([Promise.resolve(), pending], controller.signal, () => { visible = 'new'; }, () => discarded++);
  await Promise.resolve(); assert.equal(visible, 'old'); resolve(); assert.equal(await swap, true); assert.equal(visible, 'new');
  const aborted = commitImagerySwap([new Promise(() => {})], controller.signal, () => { visible = 'wrong'; }, () => discarded++);
  controller.abort(); assert.equal(await aborted, false); assert.equal(visible, 'new'); assert.equal(discarded, 3);
});
