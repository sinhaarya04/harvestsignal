#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { atlasManifestSchema, collectionCheck, pngDimensions, sha256 } from '../lib/intelligence/atlas-imagery.ts';

const { values } = parseArgs({ options: {
  site: { type: 'string' }, manifest: { type: 'string' }, report: { type: 'string' },
  'check-only': { type: 'boolean', default: false },
} });
if (!values.site || !values.report || (!values['check-only'] && !values.manifest)) {
  throw Error('Usage: node scripts/publish-atlas-imagery.mjs --site ORIGIN --manifest FILE --report FILE [--check-only]');
}
const origin = new URL(values.site);
if ((origin.protocol !== 'https:' && !(origin.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(origin.hostname))) ||
    origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) throw Error('Use an HTTPS site origin or loopback preview');
const report = JSON.parse(await readFile(values.report, 'utf8'));
collectionCheck(report);
const manifest = values['check-only'] ? null : atlasManifestSchema.parse(JSON.parse(await readFile(values.manifest, 'utf8')));
const tiles = [];
if (manifest) {
  for (const tile of manifest.tiles) {
    const bytes = new Uint8Array(await readFile(join(dirname(values.manifest), tile.file)));
    const dimensions = pngDimensions(bytes);
    if (await sha256(bytes) !== tile.sha256 || bytes.length !== tile.size_bytes || dimensions.width !== tile.width || dimensions.height !== tile.height) throw Error(`Local integrity check failed: ${tile.file}`);
    tiles.push({ tile, bytes });
  }
}

// Credentials are accepted only on stdin, never in shell arguments or a source file.
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdout.write('Ready for publication credentials JSON on stdin (input is hidden).\n');
const credentials = await new Promise((resolve, reject) => {
  let input = '';
  const timer = setTimeout(() => { process.stdin.pause(); reject(Error('Publication credentials were not supplied')); }, 60000);
  process.stdin.on('data', chunk => {
    input += chunk.toString();
    if (input.length > 16384) { clearTimeout(timer); process.stdin.pause(); reject(Error('Credentials input is too large')); }
    else if (input.includes('\n')) {
      clearTimeout(timer); process.stdin.pause();
      try { resolve(JSON.parse(input.trim())); } catch { reject(Error('Invalid credentials JSON')); }
    }
  });
  process.stdin.resume();
});
if (typeof credentials.publishToken !== 'string' || credentials.publishToken.length < 32) throw Error('A publication token is required');
const headers = { Authorization: `Bearer ${credentials.publishToken}` };
if (credentials.serviceToken) headers['OAI-Sites-Authorization'] = `Bearer ${credentials.serviceToken}`;
async function request(query = '', options = {}) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch(new URL(`/api/atlas-imagery${query}`, origin), {
      ...options, headers: { ...headers, ...options.headers }, redirect: 'error', signal: AbortSignal.timeout(60000),
    });
    if ([429, 502, 503, 504].includes(response.status) && attempt < 2) {
      await response.body?.cancel();
      await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** attempt)); continue;
    }
    if (!response.ok) throw Error(`Imagery request failed with HTTP ${response.status}; no credentials or response body logged`);
    return response;
  }
}
const current = await (await request()).json();
if (manifest) {
  if (current.manifest && current.manifest.id !== manifest.id && Date.parse(current.manifest.acquired_at) >= Date.parse(manifest.acquired_at)) throw Error('A newer acquisition is already published; refusing to roll back');
  for (const { tile, bytes } of tiles) {
    const receipt = await (await request(`?asset=${encodeURIComponent(`${manifest.id}/${tile.file}`)}`, { method: 'PUT', body: bytes, headers: { 'Content-Type': 'image/png' } })).json();
    if (receipt.sha256 !== tile.sha256 || receipt.size_bytes !== tile.size_bytes) throw Error(`Upload verification failed: ${tile.file}`);
  }
  await request('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'publish', manifest }) });
}
await request('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'check', report }) });
const state = await (await request()).json();
if (manifest && state.manifest?.id !== manifest.id) throw Error('Published pointer did not match the requested acquisition');
if (manifest) {
  for (const { tile } of tiles) {
    const bytes = new Uint8Array(await (await request(`?asset=${encodeURIComponent(`${manifest.id}/${tile.file}`)}`)).arrayBuffer());
    if (await sha256(bytes) !== tile.sha256 || bytes.length !== tile.size_bytes) throw Error(`Published readback failed: ${tile.file}`);
  }
}
process.stdout.write(JSON.stringify({ ok: true, id: state.manifest?.id ?? null, verified_tiles: tiles.length, check: state.check }) + '\n');
