import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const publicRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../public');
const atlasRoot = join(publicRoot, 'field-atlas');
const expected = {
  unique: 133218,
  overlap: 15953,
  gridCells: 628,
  tileIntersections: 140951,
  areas: { barbigha: 70632, shekhpura: 78539 },
};
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
let cachedIndex;
const index = () => cachedIndex ??= readJson(join(atlasRoot, 'scan-index.json'));
let cachedCandidates;

function candidates() {
  if (cachedCandidates) return cachedCandidates;
  const byId = new Map();
  const members = { barbigha: new Set(), shekhpura: new Set() };
  let overlap = 0;
  let tileIntersections = 0;
  for (const cell of index().grid.features) {
    assert.match(cell.id, /^e\d+-n\d+$/, 'Grid IDs must be safe local filenames');
    const tile = readJson(join(atlasRoot, 'tiles', `${cell.id}.json`));
    assert.equal(tile.type, 'FeatureCollection');
    assert.equal(tile.features.length, cell.properties.candidate_count, `${cell.id}: advertised coverage differs from tile`);
    assert.equal(new Set(tile.features.map(feature => feature.id)).size, tile.features.length, `${cell.id}: duplicate within one tile`);
    tileIntersections += tile.features.length;
    for (const feature of tile.features) {
      const props = feature.properties;
      assert.equal(typeof feature.id, 'string', 'Source IDs must remain strings');
      assert.equal(feature.id, props.source_id);
      // Edge-crossing candidates belong in every intersected tile, with identical source identity.
      if (byId.has(feature.id)) {
        assert.deepEqual(feature, byId.get(feature.id), `Candidate ${feature.id} differs across view tiles`);
        continue;
      }
      assert.ok(props.study_areas.length >= 1 && props.study_areas.length <= 2);
      assert.equal(new Set(props.study_areas).size, props.study_areas.length);
      for (const area of props.study_areas) {
        assert.ok(Object.hasOwn(members, area), `Unexpected area ${area}`);
        members[area].add(feature.id);
      }
      if (props.study_areas.length === 2) overlap++;
      byId.set(feature.id, feature);
    }
  }
  return cachedCandidates = { byId, members, overlap, tileIntersections };
}

function assertCoordinates(geometry) {
  assert.ok(['Polygon', 'MultiPolygon'].includes(geometry.type));
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  assert.ok(polygons.length > 0);
  for (const polygon of polygons) {
    assert.ok(polygon.length > 0);
    for (const ring of polygon) {
      assert.ok(ring.length >= 4);
      assert.deepEqual(ring[0], ring.at(-1), 'Polygon rings must remain closed after packaging');
      for (const [lon, lat] of ring) {
        assert.ok(Number.isFinite(lon) && lon > 85 && lon < 87);
        assert.ok(Number.isFinite(lat) && lat > 24 && lat < 26);
      }
    }
  }
}

// The compact export contains machine fields, not free-text notes; permit normal CSV quoting.
function parseCsvLine(line) {
  const fields = [];
  let field = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (char === ',' && !quoted) { fields.push(field); field = ''; }
    else field += char;
  }
  assert.equal(quoted, false, 'Unterminated CSV value');
  fields.push(field);
  return fields;
}

test('Published atlas declares the deduplicated historical candidate scope', () => {
  const data = index();
  const provenance = readJson(join(atlasRoot, 'provenance.json'));
  assert.equal(provenance.source.year, 2025);
  assert.equal(provenance.source.resolution_m, 10);
  assert.equal(provenance.source.license, 'CC-BY-4.0');
  assert.equal(new URL(provenance.source.data_url).hostname, 'data.source.coop');
  assert.equal(provenance.scope.radius_m, 10000);
  assert.equal(provenance.scope.selection_crs, 'EPSG:32645');
  assert.equal(provenance.candidate_count, expected.unique);
  assert.equal(provenance.confirmed_farms, 0);
  assert.equal(provenance.reviewed_fields, 0);
  assert.equal(data.summary.unique_candidates, expected.unique);
  assert.equal(data.summary.source_year, 2025);
  assert.equal(data.summary.resolution_m, 10);
  assert.equal(data.summary.confirmed_farms, 0);
  assert.equal(data.summary.reviewed_fields, 0);
  assert.equal(data.summary.missing_regional_score, expected.unique);
  assert.equal(data.summary.grid_cells, expected.gridCells);
  assert.ok(Math.abs(data.summary.scan_area_km2 - 564.1452865380066) < 0.01);
  assert.equal(data.areas.length, 2);
  assert.deepEqual(Object.fromEntries(data.areas.map(a => [a.id, a.candidate_count])), expected.areas);
  assert.equal(data.grid.type, 'FeatureCollection');
  assert.equal(data.grid.features.length, expected.gridCells);
  assert.equal(new Set(data.grid.features.map(cell => cell.id)).size, expected.gridCells);
  for (const cell of data.grid.features) {
    assert.equal(cell.properties.review_status, 'not_reviewed');
    assert.ok(Number.isInteger(cell.properties.candidate_count) && cell.properties.candidate_count >= 0);
  }
});

test('View tiles cover every unique candidate without changing shared identities or confirmation status', () => {
  const { byId, members, overlap, tileIntersections } = candidates();
  assert.equal(byId.size, expected.unique);
  assert.equal(overlap, expected.overlap);
  assert.equal(tileIntersections, expected.tileIntersections);
  for (const [area, count] of Object.entries(expected.areas)) assert.equal(members[area].size, count);
  assert.equal(members.barbigha.size + members.shekhpura.size - overlap, byId.size);
  for (const feature of byId.values()) {
    const p = feature.properties;
    assert.equal(p.source_year, 2025, feature.id);
    assert.equal(p.boundary_status, 'satellite_candidate', feature.id);
    assert.equal(p.review_status, 'not_reviewed', feature.id);
    assert.equal(p.field_confirmed, false, feature.id);
    assert.equal(p.regional_reliability_score, null, feature.id);
    assert.ok(Number.isFinite(p.area_ha) && p.area_ha > 0, feature.id);
    assert.equal(typeof p.crosses_scan_edge, 'boolean');
    assert.equal(p.representative_point.length, 2);
    assert.ok(p.representative_point.every(Number.isFinite), feature.id);
    assertCoordinates(feature.geometry);
  }
});

test('Downloadable field locations contain the same unique candidates and no confirmation inflation', () => {
  const lines = readFileSync(join(atlasRoot, 'field-locations.csv'), 'utf8').trim().split(/\r?\n/);
  const headers = parseCsvLine(lines.shift());
  const columns = Object.fromEntries(headers.map((name, i) => [name, i]));
  for (const name of ['source_id', 'longitude', 'latitude', 'study_areas', 'source_year', 'boundary_status', 'review_status', 'field_confirmed']) {
    assert.ok(Object.hasOwn(columns, name), `CSV missing ${name}`);
  }
  assert.equal(lines.length, expected.unique);
  const { byId } = candidates();
  const csvIds = new Set();
  for (const line of lines) {
    const values = parseCsvLine(line);
    assert.equal(values.length, headers.length);
    const get = name => values[columns[name]];
    const id = get('source_id');
    const feature = byId.get(id);
    assert.ok(feature, `CSV ID ${id} is absent from the map`);
    assert.equal(csvIds.has(id), false, `Duplicate CSV ID ${id}`);
    csvIds.add(id);
    assert.equal(get('source_year'), '2025');
    assert.equal(get('boundary_status'), 'satellite_candidate');
    assert.equal(get('review_status'), 'not_reviewed');
    assert.equal(get('field_confirmed').toLowerCase(), 'false');
    assert.deepEqual(get('study_areas').split('|').sort(), [...feature.properties.study_areas].sort());
    assert.ok(Math.abs(Number(get('longitude')) - feature.properties.representative_point[0]) < 0.000001);
    assert.ok(Math.abs(Number(get('latitude')) - feature.properties.representative_point[1]) < 0.000001);
  }
  assert.equal(csvIds.size, byId.size);
});

test('Imagery overlays are dated separately from the boundary source and resolve to bundled same-origin PNGs', () => {
  const data = index();
  const provenance = readJson(join(atlasRoot, 'provenance.json'));
  assert.equal(data.chips.length, 12);
  assert.equal(provenance.imagery.windows, data.chips.length);
  assert.match(provenance.imagery.acquisition, /^2026-\d{2}-\d{2}T/);
  assert.equal(new Set(data.chips.map(chip => chip.id)).size, 12);
  for (const area of Object.keys(expected.areas)) assert.equal(data.chips.filter(chip => chip.id.startsWith(`${area}-`)).length, 6);
  for (const chip of data.chips) {
    assert.match(chip.date, /^2026-\d{2}-\d{2}$/);
    assert.equal(chip.date, provenance.imagery.acquisition.slice(0, 10));
    assert.notEqual(Number(chip.date.slice(0, 4)), data.summary.source_year);
    assert.match(chip.overlay_url, /^\/field-atlas\/imagery\/[a-z0-9-]+\.png$/);
    const url = new URL(chip.overlay_url, 'https://harvestsignal.test');
    assert.equal(url.origin, 'https://harvestsignal.test');
    assert.equal(url.search, '');
    assert.equal(url.hash, '');
    const imagePath = resolve(publicRoot, `.${url.pathname}`);
    assert.ok(!relative(atlasRoot, imagePath).startsWith(`..${sep}`));
    const bytes = readFileSync(imagePath);
    assert.deepEqual(bytes.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    assert.equal(chip.bounds_wgs84.length, 4);
    const [west, south, east, north] = chip.bounds_wgs84;
    assert.ok([west, south, east, north].every(Number.isFinite) && west < east && south < north);
  }
});

test('Each atlas deployment asset fits the 25 MiB static asset limit', () => {
  let files = 0;
  function walk(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      assert.equal(entry.isSymbolicLink(), false, `Unexpected linked asset ${path}`);
      if (entry.isDirectory()) walk(path);
      else {
        files++;
        assert.ok(statSync(path).size < 25 * 1024 * 1024, `${relative(atlasRoot, path)} exceeds the deployment limit`);
      }
    }
  }
  walk(atlasRoot);
  assert.ok(files >= expected.gridCells + 14);
});
