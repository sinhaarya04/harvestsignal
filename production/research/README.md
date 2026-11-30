# HarvestSignal research tools

These tools work on real public inputs. They do not supply historical mandi prices, enrol farmers, or send messages. Outputs are exploratory until the study area and price series are confirmed.

## Python environment

Use Python 3.12 and an isolated environment:

```sh
python3.12 -m venv .research-venv
.research-venv/bin/python -m pip install -r research/requirements.txt
```

The current laptop environment is `.research-venv`. It is ignored by Git. No account credentials are stored in this directory's source files.

## Sentinel processing without an account

```sh
.research-venv/bin/python research/sentinel_ndvi.py --scenes 3
```

Defaults to the active Barbigha and Shekhpura squares, preserving other areas already saved in the output file. Queries Earth Search for up to 30 scenes in the last 60 days, screens whole-tile cloud coverage at 60%, then reads small cloud-optimized GeoTIFF windows over the configured square. Red and NIR grids must align and contain explicit reflectance scale and offset metadata. The 20 m SCL layer is projected onto the 10 m band grid with nearest-neighbour resampling. Only vegetation and bare-ground classes 4/5 survive; zero or negative corrected reflectances are rejected. Partial tile coverage is skipped rather than reported as a whole-area observation.

Outputs both land NDVI and cropland NDVI using ESA WorldCover **2021 v200, class 40**. The mask is historical, does not identify paddy, and does not establish current land use. Cloud-free coverage is reported separately over all sampled pixels and mapped cropland. Multiple tiles on the same acquisition date are separate scene observations, not independent dates. Scene publication, processing time, COG URLs, CRS, scale/offset, pixel counts, and source citation are retained in `data/sentinel-summaries.json`.

The app displays these source-controlled results only when the selected coordinates and radius match the processing scope. Re-run and deploy to update them. Discovering new scenes does not silently reprocess pixels.

## Public historical backfills

With the local application running:

```sh
node scripts/backfill-public.mjs 2021
node scripts/backfill-public.mjs 2025 barbigha,shekhpura
```

With no area argument, the collector uses the two active study areas. The Observation history view provides the same collector. Weather requests cover a year at a time; MODIS requests cover five composites with a matched quality layer. Published completed periods only. Already saved periods are skipped, records merge by date, and a failed batch preserves earlier work. NASA fill values and rejected MODIS means remain missing. The UI must stay open for its collector; no unattended schedule is connected yet.

## Source references

- NASA ORNL DAAC RESTful service: https://doi.org/10.3334/ORNLDAAC/1600
- NASA POWER daily API: https://power.larc.nasa.gov/docs/services/api/temporal/daily/
- Earth Search: https://element84.com/earth-search/examples/
- Sentinel scene classification: https://sentiwiki.copernicus.eu/web/s2-processing
- ESA WorldCover 2021 v200: https://doi.org/10.5281/zenodo.7254221
- Rasterio windowed reads: https://rasterio.readthedocs.io/en/stable/topics/windowed-rw.html
