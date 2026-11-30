"""Account-free, small-area Sentinel-2 COG processing. Never labels SCL land as paddy."""
import argparse
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import math
import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.vrt import WarpedVRT
from rasterio.warp import transform
from rasterio.windows import from_bounds, Window
import requests

REGIONS = [dict(id='barbigha', latitude=25.21839, longitude=85.73651, radius_km=2),
           dict(id='shekhpura', latitude=25.13994, longitude=85.84096, radius_km=2)]

def masked_ndvi(red, nir, scl, red_scale, red_offset, nir_scale, nir_offset):
    r = red.astype('float64') * red_scale + red_offset
    n = nir.astype('float64') * nir_scale + nir_offset
    # SCL vegetation (4) and bare soil (5); cloud/shadow/cirrus/snow/water/unclassified excluded.
    valid = np.isin(scl, [4, 5]) & (red > 0) & (nir > 0) & (r >= 0) & (n >= 0) & ((r+n) > 0)
    values = np.full(red.shape, np.nan)
    values[valid] = (n[valid] - r[valid]) / (n[valid] + r[valid])
    return values

def process_scene(region, feature):
    assets = feature['assets']; red_asset = assets['red']; nir_asset = assets['nir']; scl_asset = assets['scl']
    def metadata(asset):
        band = asset.get('raster:bands', [{}])[0]
        if 'scale' not in band or 'offset' not in band:
            raise ValueError('Missing reflectance scale/offset; refusing an assumed correction.')
        return float(band['scale']), float(band['offset'])
    rs, ro = metadata(red_asset); ns, no = metadata(nir_asset)
    env = dict(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', CPL_VSIL_CURL_ALLOWED_EXTENSIONS='.tif',
               GDAL_HTTP_TIMEOUT='30', GDAL_HTTP_MAX_RETRY='2', GDAL_CACHEMAX=64)
    with rasterio.Env(**env), rasterio.open(red_asset['href']) as red_src:
        x, y = transform('EPSG:4326', red_src.crs, [region['longitude']], [region['latitude']])
        radius = region['radius_km'] * 1000
        requested = from_bounds(x[0]-radius, y[0]-radius, x[0]+radius, y[0]+radius, red_src.transform)
        window = requested.round_offsets().round_lengths()
        # Require the entire study square; partial tile coverage is not comparable.
        if window.col_off < 0 or window.row_off < 0 or window.col_off+window.width > red_src.width or window.row_off+window.height > red_src.height:
            raise ValueError('Study square crosses the tile boundary; a mosaic is required.')
        if abs(red_src.res[0]-10) > .01 or abs(red_src.res[1]-10) > .01:
            raise ValueError('Unexpected red-band resolution.')
        red = red_src.read(1, window=window)
        with rasterio.open(nir_asset['href']) as src:
            if src.crs != red_src.crs or src.transform != red_src.transform or src.shape != red_src.shape:
                raise ValueError('Red and NIR grids are not aligned.')
            nir = src.read(1, window=window)
        with rasterio.open(scl_asset['href']) as src:
            with WarpedVRT(src, crs=red_src.crs, transform=red_src.transform, width=red_src.width,
                           height=red_src.height, resampling=Resampling.nearest) as vrt:
                scl = vrt.read(1, window=window)
        values = masked_ndvi(red, nir, scl, rs, ro, ns, no)
        count = int(np.isfinite(values).sum()); total = values.size
        tile_lat=math.floor(region['latitude']/3)*3;tile_lon=math.floor(region['longitude']/3)*3
        tile=f"N{tile_lat:02d}E{tile_lon:03d}"
        landcover_url=f'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_{tile}_Map.tif'
        with rasterio.open(landcover_url) as src:
            with WarpedVRT(src,crs=red_src.crs,transform=red_src.transform,width=red_src.width,height=red_src.height,resampling=Resampling.nearest) as vrt:
                cover=vrt.read(1,window=window)
        crop=cover==40;crop_total=int(crop.sum());crop_valid=crop & np.isfinite(values);crop_count=int(crop_valid.sum())
        return dict(scene=feature['id'], date=feature['properties']['datetime'],
                    publishedAt=feature['properties'].get('created'), processedAt=datetime.now(timezone.utc).isoformat(),
                    ndvi=round(float(np.nanmean(values)), 4) if count else None,
                    validPixels=count, totalPixels=total, coverage=round(count/total*100, 2),
                    resolution=10, sclResolution=20, crs=str(red_src.crs),
                    croplandNDVI=round(float(np.mean(values[crop_valid])),4) if crop_count else None,
                    croplandPixels=crop_total,validCroplandPixels=crop_count,
                    croplandCoverage=round(crop_count/crop_total*100,2) if crop_total else 0,
                    landcover=dict(product='ESA WorldCover 2021 v200',classValue=40,url=landcover_url,citation='https://doi.org/10.5281/zenodo.7254221'),
                    reflectance=dict(redScale=rs, redOffset=ro, nirScale=ns, nirOffset=no),
                    assets={k: assets[k]['href'] for k in ['red', 'nir', 'scl']})

def collect(region, scenes=3):
    now = datetime.now(timezone.utc); dy = region['radius_km']/111.32
    dx = dy/math.cos(math.radians(region['latitude']))
    bbox = [region['longitude']-dx, region['latitude']-dy, region['longitude']+dx, region['latitude']+dy]
    params = dict(collections='sentinel-2-l2a', bbox=','.join(map(str, bbox)), limit=30,
                  datetime=f"{(now-timedelta(days=60)).strftime('%Y-%m-%dT00:00:00Z')}/{now.strftime('%Y-%m-%dT23:59:59Z')}")
    response = requests.get('https://earth-search.aws.element84.com/v1/search', params=params, timeout=45)
    response.raise_for_status(); features = response.json()['features']
    features.sort(key=lambda f: f['properties']['datetime'], reverse=True)
    points = []; errors = []
    for f in features:
        if len(points) >= scenes: break
        if f['properties'].get('eo:cloud_cover', 100) > 60: continue
        try:
            points.append(process_scene(region, f)); print(region['id'], f['id'], points[-1]['coverage'], 'percent valid', flush=True)
        except Exception as exc:
            errors.append(dict(scene=f['id'], error=str(exc))); print(region['id'], f['id'], 'skipped:', exc, flush=True)
        if len(errors) >= 5: break
    return dict(scope=f"{region['latitude']}:{region['longitude']}:{region['radius_km']}", points=points,
                errors=errors, request=response.url,
                notice='10 m red/NIR NDVI; 20 m SCL nearest-neighbour mask retains classes 4/5. Cropland means additionally retain ESA WorldCover 2021 v200 class 40. This historical cropland map does not identify paddy or establish 2026 land use. Square is projected in the tile UTM CRS around the approximate market centre. Coverage denominators differ for all land versus mapped cropland. © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium. Dataset: https://doi.org/10.5281/zenodo.7254221')

if __name__ == '__main__':
    parser = argparse.ArgumentParser(); parser.add_argument('--output', default='data/sentinel-summaries.json')
    parser.add_argument('--scenes', type=int, choices=range(1, 7), default=3)
    args = parser.parse_args(); output = Path(args.output); output.parent.mkdir(parents=True, exist_ok=True)
    result = json.loads(output.read_text()) if output.exists() else {'regions': {}}
    result['generatedAt'] = datetime.now(timezone.utc).isoformat()
    for region in REGIONS:
        result['regions'][region['id']] = collect(region, args.scenes)
        output.write_text(json.dumps(result, indent=2, allow_nan=False)+'\n')
