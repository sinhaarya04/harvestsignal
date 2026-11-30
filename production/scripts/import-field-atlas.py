"""Package the collected field atlas as bounded, same-origin web assets.

Run with: .research-venv/bin/python scripts/import-field-atlas.py
Reads the original collection without modifying it. No network or publishing.
"""
from __future__ import annotations

import csv
import hashlib
import json
import re
import shutil
from pathlib import Path

from shapely.geometry import Point, shape

PRODUCTION = Path(__file__).resolve().parents[1]
SOURCE = PRODUCTION.parent / 'collections/2026-10-23/city-field-scan'
DEST = PRODUCTION / 'public/field-atlas'
MAX_FILE_BYTES = 25 * 1024 * 1024
EXPECTED_FIELDS = 133218
EXPECTED_TILES = 628
EXPECTED_IMAGES = 12


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as source:
        for block in iter(lambda: source.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def read(path: Path):
    return json.loads(path.read_text())


def write(path: Path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, separators=(',', ':'), allow_nan=False) + '\n')


def rounded_coordinates(value):
    if isinstance(value, list):
        return [rounded_coordinates(child) for child in value]
    return round(value, 6)


def main():
    report = read(SOURCE / 'field-collection-report.json')
    summary = read(SOURCE / 'scan-summary.json')
    index = read(SOURCE / 'viewer/scan-index.json')
    imagery = read(SOURCE / 'imagery/imagery-index.json')
    assert report['unique_candidate_polygons'] == EXPECTED_FIELDS
    assert index['summary']['unique_candidates'] == EXPECTED_FIELDS
    assert len(index['grid']['features']) == EXPECTED_TILES
    assert len(index['chips']) == len(imagery['chips']) == EXPECTED_IMAGES
    assert sha256(SOURCE / 'field-locations.csv') == summary['location_csv_sha256']
    assert sha256(SOURCE / 'source-item.json') == report['source_item_sha256']

    source_hashes = []
    all_ids = set()
    memberships = {}
    for area in report['areas']:
        path = SOURCE / area['file']
        assert sha256(path) == area['sha256'], f'Source hash mismatch: {path.name}'
        source_hashes.append({'file': path.name, 'sha256': area['sha256']})
        collection = read(path)
        ids = {str(f['properties']['source_id']) for f in collection['features']}
        assert len(ids) == len(collection['features']) == area['candidate_polygons']
        for field_id in ids:
            memberships.setdefault(field_id, set()).add(area['id'])
        all_ids.update(ids)
        del collection
    assert len(all_ids) == EXPECTED_FIELDS

    DEST.mkdir(parents=True, exist_ok=True)
    (DEST / 'tiles').mkdir(exist_ok=True)
    (DEST / 'imagery').mkdir(exist_ok=True)
    tile_ids = {cell['id'] for cell in index['grid']['features']}
    tile_files = {p.stem for p in (SOURCE / 'viewer/tiles').glob('*.json')}
    assert tile_files == tile_ids and len(tile_ids) == EXPECTED_TILES
    seen = set()
    checked_geometry_ids = set()
    original_precision_ids = set()
    tile_input_hashes = []
    total_intersections = 0
    for cell in index['grid']['features']:
        tile_id = cell['id']
        assert re.fullmatch(r'e-?\d+-n-?\d+', tile_id), tile_id
        path = SOURCE / 'viewer/tiles' / f'{tile_id}.json'
        tile = read(path)
        tile_input_hashes.append({'file': f'viewer/tiles/{path.name}', 'sha256': sha256(path)})
        assert tile['type'] == 'FeatureCollection'
        assert len(tile['features']) == cell['properties']['candidate_count']
        local_ids = set()
        for feature in tile['features']:
            props = feature['properties']
            source_id = str(props['source_id'])
            assert source_id in all_ids and source_id not in local_ids
            assert str(feature['id']) == source_id
            assert props['source_year'] == 2025
            assert props['boundary_status'] == 'satellite_candidate'
            assert props['review_status'] == 'not_reviewed' and props['field_confirmed'] is False
            assert set(props['study_areas']) == memberships[source_id]
            local_ids.add(source_id)
            seen.add(source_id)
            # Display precision only; original geometry and marker coordinates remain in collection.
            original_coordinates = feature['geometry']['coordinates']
            if source_id not in original_precision_ids:
                feature['geometry']['coordinates'] = rounded_coordinates(original_coordinates)
            if source_id not in checked_geometry_ids:
                geom = shape(feature['geometry'])
                if not geom.is_valid or geom.is_empty or not geom.covers(Point(props['representative_point'])):
                    # Keep exact source geometry if rounding would invalidate it or exclude its marker.
                    original_precision_ids.add(source_id)
                    feature['geometry']['coordinates'] = original_coordinates
                    geom = shape(feature['geometry'])
                assert geom.is_valid and not geom.is_empty
                assert geom.covers(Point(props['representative_point'])), source_id
                checked_geometry_ids.add(source_id)
        total_intersections += len(local_ids)
        write(DEST / 'tiles' / f'{tile_id}.json', tile)
    assert seen == all_ids
    for stale in (DEST / 'tiles').glob('*.json'):
        if stale.stem not in tile_ids:
            stale.unlink()

    image_ids = set()
    packaged_imagery = {k: v for k, v in imagery.items() if k not in ('chips', 'stac_item')}
    packaged_imagery['chips'] = []
    metadata_by_id = {chip['id']: chip for chip in imagery['chips']}
    for chip in index['chips']:
        meta = metadata_by_id[chip['id']]
        assert chip['id'] not in image_ids
        image_ids.add(chip['id'])
        name = Path(meta['overlay_png']).name
        assert name == meta['overlay_png'] and name.endswith('-overlay-3857.png')
        source_path = SOURCE / 'imagery' / name
        assert sha256(SOURCE / 'imagery' / meta['geotiff']) == meta['geotiff_sha256']
        assert source_path.read_bytes().startswith(b'\x89PNG\r\n\x1a\n')
        shutil.copyfile(source_path, DEST / 'imagery' / name)
        chip['overlay_url'] = '/field-atlas/imagery/' + name
        copied = {k: v for k, v in meta.items() if k not in ('geotiff', 'rgb_png', 'unscreened_png')}
        copied['overlay_url'] = chip['overlay_url']
        copied['overlay_sha256'] = sha256(source_path)
        copied['native_geotiff_in_local_collection'] = meta['geotiff']
        packaged_imagery['chips'].append(copied)
    assert len(image_ids) == EXPECTED_IMAGES
    for name in ('barbigha-spotchecks.jpg', 'shekhpura-spotchecks.jpg'):
        shutil.copyfile(SOURCE / 'imagery' / name, DEST / 'imagery' / name)
    write(DEST / 'scan-index.json', index)
    write(DEST / 'imagery/imagery-index.json', packaged_imagery)
    write(DEST / 'imagery/spotcheck-notes.json', read(SOURCE / 'imagery/spotcheck-notes.json'))

    csv_ids = set()
    csv_path = DEST / 'field-locations.csv'
    with (SOURCE / 'field-locations.csv').open(newline='') as infile, csv_path.open('w', newline='') as outfile:
        reader = csv.DictReader(infile)
        columns = [c for c in reader.fieldnames if c != 'source_url'] + ['source_name']
        writer = csv.DictWriter(outfile, fieldnames=columns)
        writer.writeheader()
        for row in reader:
            source_id = row['source_id']
            assert source_id in all_ids and source_id not in csv_ids
            assert row['source_year'] == '2025' and row['field_confirmed'].lower() == 'false'
            assert row['boundary_status'] == 'satellite_candidate' and row['review_status'] == 'not_reviewed'
            assert row.pop('source_url') == report['source_data_url']
            row['source_name'] = 'FTW/PRUE'
            writer.writerow(row)
            csv_ids.add(source_id)
    assert csv_ids == all_ids
    packaged_summary = dict(summary, location_csv_sha256=sha256(csv_path))
    write(DEST / 'scan-summary.json', packaged_summary)
    provenance = {
        'schema_version': 1,
        'source': {'name': 'Fields of the World / PRUE', 'year': 2025,
                   'resolution_m': 10, 'license': report['license'], 'citation': report['citation'],
                   'item_url': report['source_item_url'], 'data_url': report['source_data_url'],
                   'collected_at': report['collected_at'], 'source_item_sha256': report['source_item_sha256'],
                   'collection_files': source_hashes},
        'imagery': {'source': imagery['source'], 'scene_id': imagery['scene_id'],
                    'acquisition': imagery['acquisition'], 'source_item_url': imagery['source_item_url'],
                    'attribution': imagery['attribution'], 'windows': EXPECTED_IMAGES,
                    'display_note': imagery['display'], 'scope': imagery['scope']},
        'scope': {'radius_m': report['radius_m'], 'selection_crs': report['selection_crs'],
                  'selection_union_area_km2': report['selection_union_area_km2'],
                  'description': report['scope'], 'grid': summary['grid_semantics']},
        'candidate_count': EXPECTED_FIELDS, 'confirmed_farms': 0, 'reviewed_fields': 0,
        'coordinate_rounding': 'Hosted polygon geometry is normally rounded to six decimal degrees for display (~0.1 m). Original precision is retained when rounding would invalidate a geometry or exclude its unchanged representative point. Source resolution is 10 m; this does not improve positional accuracy. Representative points and other properties are preserved.',
        'original_precision_geometry_count': len(original_precision_ids),
        'limits': report['limitations'], 'source_tile_sha256': tile_input_hashes,
        'original_location_csv_sha256': summary['location_csv_sha256'],
        'packaged_location_csv_sha256': sha256(csv_path),
        'source_viewer_index_sha256': sha256(SOURCE / 'viewer/scan-index.json'),
        'source_imagery_index_sha256': sha256(SOURCE / 'imagery/imagery-index.json'),
    }
    write(DEST / 'provenance.json', provenance)
    files = list(p for p in DEST.rglob('*') if p.is_file() and p.name != 'import-summary.json')
    for path in files:
        assert path.stat().st_size < MAX_FILE_BYTES, f'Asset exceeds25MiB: {path}'
    result = {'unique_candidates': len(seen), 'tiles': len(tile_ids), 'tile_intersections': total_intersections,
              'display_overlays': len(image_ids), 'csv_rows': len(csv_ids),
              'source_hashes_verified': True, 'rounded_geometries_valid': True,
              'original_precision_geometry_count': len(original_precision_ids),
              'representative_points_inside_display_geometries': True,
              'all_candidates_represented_in_tiles': True,
              'asset_count_excluding_this_report': len(files),
              'total_bytes_excluding_this_report': sum(p.stat().st_size for p in files),
              'largest_asset': str(max(files, key=lambda p:p.stat().st_size).relative_to(DEST)),
              'largest_asset_bytes': max(p.stat().st_size for p in files),
              'per_file_limit_bytes': MAX_FILE_BYTES}
    write(DEST / 'import-summary.json', result)
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    main()
