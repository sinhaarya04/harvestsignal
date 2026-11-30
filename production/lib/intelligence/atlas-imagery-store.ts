import { atlasManifestSchema, collectionCheck, imageryAsset, imageryCheckSchema, pngDimensions, sha256 } from './atlas-imagery.ts';
import type { AtlasImageryManifest, AtlasImageryState } from './atlas-imagery.ts';

export const IMAGERY_PREFIX = 'atlas-imagery/';
const CURRENT = `${IMAGERY_PREFIX}current.json`;
const CHECK = `${IMAGERY_PREFIX}last-check.json`;
const runKey = (id: string, file: string) => `${IMAGERY_PREFIX}runs/${id}/${file}`;
const jsonMetadata = { contentType: 'application/json', cacheControl: 'no-store' };

export class ImageryError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

export async function readImagery(bucket: R2Bucket): Promise<AtlasImageryState> {
  const [current, check] = await Promise.all([bucket.get(CURRENT), bucket.get(CHECK)]);
  return {
    manifest: current ? atlasManifestSchema.parse(await current.json()) : null,
    check: check ? imageryCheckSchema.parse(await check.json()) : null,
  };
}

export async function uploadTile(bucket: R2Bucket, asset: string, bytes: Uint8Array) {
  const parsed = imageryAsset(asset);
  if (!parsed) throw new ImageryError('Invalid imagery asset', 404);
  const dimensions = pngDimensions(bytes), digest = await sha256(bytes);
  const key = runKey(parsed.id, parsed.file);
  const saved = await bucket.put(key, bytes, {
    onlyIf: { etagDoesNotMatch: '*' }, sha256: digest,
    httpMetadata: { contentType: 'image/png', cacheControl: 'private, max-age=31536000, immutable' },
    customMetadata: { sha256: digest, width: String(dimensions.width), height: String(dimensions.height) },
  });
  if (!saved) {
    const existing = await bucket.head(key);
    if (!existing || existing.size !== bytes.length || existing.customMetadata?.sha256 !== digest) throw new ImageryError('An immutable tile already exists with different bytes', 409);
  }
  return { sha256: digest, size_bytes: bytes.length, ...dimensions };
}

export async function publishImagery(bucket: R2Bucket, input: unknown) {
  const manifest = atlasManifestSchema.parse(input);
  const prior = await bucket.get(CURRENT);
  const old = prior ? atlasManifestSchema.parse(await prior.json()) : null;
  if (old && old.id !== manifest.id && Date.parse(manifest.acquired_at) <= Date.parse(old.acquired_at)) throw new ImageryError('A newer acquisition is already published', 409);
  // Uploaded bytes have server-computed hashes; incomplete uploads cannot advance the pointer.
  for (const tile of manifest.tiles) {
    const object = await bucket.head(runKey(manifest.id, tile.file));
    if (!object || object.size !== tile.size_bytes || object.customMetadata?.sha256 !== tile.sha256 ||
        object.customMetadata?.width !== String(tile.width) || object.customMetadata?.height !== String(tile.height)) throw new ImageryError(`Tile ${tile.file} is missing or does not match the manifest`, 409);
  }
  const serialized = JSON.stringify(manifest), digest = await sha256(new TextEncoder().encode(serialized));
  const key = runKey(manifest.id, 'manifest.json');
  const saved = await bucket.put(key, serialized, { onlyIf: { etagDoesNotMatch: '*' }, customMetadata: { sha256: digest }, httpMetadata: jsonMetadata });
  if (!saved && (await bucket.head(key))?.customMetadata?.sha256 !== digest) throw new ImageryError('An immutable acquisition manifest already exists', 409);
  if (old?.id === manifest.id) return { id: manifest.id, unchanged: true };
  const advanced = await bucket.put(CURRENT, serialized, {
    onlyIf: prior ? { etagMatches: prior.etag } : { etagDoesNotMatch: '*' }, httpMetadata: jsonMetadata,
  });
  if (!advanced) throw new ImageryError('Imagery changed during publication. Read the current acquisition before retrying.', 409);
  return { id: manifest.id, unchanged: false };
}

export async function saveCollectionCheck(bucket: R2Bucket, input: unknown) {
  const check = collectionCheck(input), prior = await bucket.get(CHECK);
  if (prior && Date.parse(imageryCheckSchema.parse(await prior.json()).last_checked_at) >= Date.parse(check.last_checked_at)) return;
  const saved = await bucket.put(CHECK, JSON.stringify(check), {
    onlyIf: prior ? { etagMatches: prior.etag } : { etagDoesNotMatch: '*' }, httpMetadata: jsonMetadata,
  });
  if (!saved) throw new ImageryError('A collection check was saved concurrently. Retry after reading current state.', 409);
}

export async function readImageryTile(bucket: R2Bucket, asset: string): Promise<Response> {
  const parsed = imageryAsset(asset);
  if (!parsed) throw new ImageryError('Imagery asset not found', 404);
  const record = await bucket.get(runKey(parsed.id, 'manifest.json'));
  if (!record) throw new ImageryError('Imagery acquisition not found', 404);
  const manifest: AtlasImageryManifest = atlasManifestSchema.parse(await record.json());
  const tile = manifest.tiles.find(t => t.file === parsed.file);
  if (!tile || manifest.id !== parsed.id) throw new ImageryError('Imagery asset not found', 404);
  const object = await bucket.get(runKey(parsed.id, parsed.file));
  if (!object || object.size !== tile.size_bytes || object.customMetadata?.sha256 !== tile.sha256) throw new ImageryError('Published imagery tile is unavailable', 503);
  return new Response(object.body, { headers: {
    'Content-Type': 'image/png', 'Content-Length': String(object.size),
    'Cache-Control': 'private, max-age=31536000, immutable', ETag: object.httpEtag,
    'X-Content-Type-Options': 'nosniff', 'X-Imagery-SHA256': tile.sha256,
  } });
}
