import { z } from 'zod';

export const ATLAS_SCOPE = 'barbigha-shekhpura-10km-v1';
export const ATLAS_SCOPE_HASH = 'f48d860cbfd1743e48defb788306350bef538e707aae85923eee9f236fcde761';
export const MAX_TILE_BYTES = 5 * 1024 * 1024;
export const MAX_MANIFEST_BYTES = 256 * 1024;
export const RUN_ID = /^s2-[a-z0-9-]{1,120}$/;
export const TILE_FILE = /^r\d{2}-c\d{2}\.png$/;
const timestamp = z.string().datetime({ offset: true });
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const count = z.number().int().nonnegative();
const coverageFields = {
  scope_pixels: count.positive(), observed_pixels: count, screened_pixels: count,
  observed_percent: z.number().min(99.9).max(100),
  screened_percent: z.number().min(90).max(100),
};
const bounds = z.tuple([z.number(), z.number(), z.number(), z.number()])
  .refine(([w, s, e, n]) => w >= 85 && e <= 87 && s >= 24 && n <= 26 && w < e && s < n, 'Invalid atlas tile bounds');

export const atlasManifestSchema = z.object({
  schema_version: z.literal(1), scope_version: z.literal(ATLAS_SCOPE),
  scope_sha256: z.literal(ATLAS_SCOPE_HASH), id: z.string().regex(RUN_ID),
  acquired_at: timestamp, collected_at: timestamp,
  source: z.string().min(1).max(200), native_resolution_m: z.literal(10), scl_resolution_m: z.literal(20),
  accepted_scl_classes: z.tuple([z.literal(4), z.literal(5), z.literal(6)]),
  source_items: z.array(z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/), url: z.string().url(), acquired_at: timestamp })).length(1),
  coverage: z.object({
    ...coverageFields, scope_km2: z.number().min(564.14).max(564.15),
    per_area: z.array(z.object({ ...coverageFields, id: z.enum(['barbigha', 'shekhpura']) })).length(2),
  }),
  tiles: z.array(z.object({
    id: z.string().regex(/^r\d{2}-c\d{2}$/), file: z.string().regex(TILE_FILE),
    bounds_wgs84: bounds, sha256: hash, size_bytes: count.min(33).max(MAX_TILE_BYTES),
    width: count.min(1).max(512), height: count.min(1).max(512),
    scope_pixels: count.positive(), screened_pixels: count,
  })).min(1).max(64),
  selection_note: z.string().max(2000), attribution: z.string().max(500),
  display: z.string().max(2000), coverage_method: z.string().max(2000),
  validation: z.object({
    all_scope_pixels_tiled_exactly_once: z.literal(true), png_round_trips_verified: z.literal(true),
    web_scope_pixels: count.positive(), web_screened_pixels: count,
    native_scope_pixels: count.positive(), native_screened_pixels: count,
    web_crs: z.literal('EPSG:3857'), web_pixel_size_m: z.literal(11),
  }).passthrough(),
}).superRefine((m, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message });
  if (Date.parse(m.acquired_at) > Date.parse(m.collected_at) || Date.parse(m.collected_at) > Date.now() + 300000) fail('Invalid acquisition/collection chronology');
  const source = m.source_items[0];
  if (source.acquired_at !== m.acquired_at || source.url !== `https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items/${source.id}`) fail('Source must identify the same single acquisition');
  if (new Set(m.coverage.per_area.map(a => a.id)).size !== 2) fail('Both study areas must have coverage evidence');
  for (const c of [m.coverage, ...m.coverage.per_area]) {
    if (c.screened_pixels > c.observed_pixels || c.observed_pixels > c.scope_pixels ||
      Math.abs(100 * c.observed_pixels / c.scope_pixels - c.observed_percent) > 0.00001 ||
      Math.abs(100 * c.screened_pixels / c.scope_pixels - c.screened_percent) > 0.00001) fail('Coverage percentages do not match pixel counts');
  }
  if (new Set(m.tiles.map(t => t.file)).size !== m.tiles.length) fail('Duplicate imagery tiles');
  for (const tile of m.tiles) {
    if (tile.file !== `${tile.id}.png` || tile.screened_pixels > tile.scope_pixels || tile.scope_pixels > tile.width * tile.height) fail('Invalid tile identity or pixel counts');
  }
  const v = m.validation;
  if (m.tiles.reduce((sum, t) => sum + t.scope_pixels, 0) !== v.web_scope_pixels ||
      m.tiles.reduce((sum, t) => sum + t.screened_pixels, 0) !== v.web_screened_pixels ||
      v.native_scope_pixels !== m.coverage.scope_pixels || v.native_screened_pixels !== m.coverage.screened_pixels) fail('Tile coverage is incomplete');
});

export type AtlasImageryManifest = z.infer<typeof atlasManifestSchema>;
export const imageryCheckSchema = z.object({
  last_checked_at: timestamp,
  outcome: z.enum(['updated', 'unchanged', 'unavailable', 'failed']),
  message: z.string().max(500),
});
export const atlasImageryStateSchema = z.object({
  manifest: atlasManifestSchema.nullable(), check: imageryCheckSchema.nullable(),
});
export type AtlasImageryState = z.infer<typeof atlasImageryStateSchema>;

export function collectionCheck(input: unknown): z.infer<typeof imageryCheckSchema> {
  const report = z.object({
    checked_at: timestamp, status: z.enum(['updated', 'unchanged', 'unavailable', 'failed']),
    read_failures: count.optional(),
  }).parse(input);
  if (Date.parse(report.checked_at) > Date.now() + 300000) throw Error('Collection check is in the future');
  const outcome = report.read_failures ? 'failed' : report.status;
  const messages = {
    updated: 'A qualifying whole-area acquisition was collected.',
    unchanged: 'No newer acquisition passed the whole-area quality thresholds.',
    unavailable: 'No acquisition passed the whole-area quality thresholds.',
    failed: 'Collection could not complete. The last published imagery is retained.',
  };
  return { last_checked_at: report.checked_at, outcome, message: messages[outcome] };
}

export function imageryAsset(asset: string): { id: string; file: string } | null {
  const parts = asset.split('/');
  return parts.length === 2 && RUN_ID.test(parts[0]) && TILE_FILE.test(parts[1])
    ? { id: parts[0], file: parts[1] } : null;
}

export async function sha256(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

export function pngDimensions(bytes: Uint8Array): { width: number; height: number } {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 33 || bytes.length > MAX_TILE_BYTES || signature.some((b, i) => bytes[i] !== b) ||
      String.fromCharCode(...bytes.slice(12, 16)) !== 'IHDR' || bytes[24] !== 8 || bytes[25] !== 6) throw Error('Expected a bounded RGBA PNG tile');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16), height = view.getUint32(20);
  if (!width || !height || width > 512 || height > 512) throw Error('Invalid imagery tile dimensions');
  return { width, height };
}
