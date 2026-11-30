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

With no area argument, the collector uses the two active study areas. The hosted Research lab provides the same collector. Weather requests cover a year at a time; MODIS requests cover five composites with a matched quality layer. Published completed periods only. Already saved periods are skipped, records merge by date, and a failed batch preserves earlier work. NASA fill values and rejected MODIS means remain missing. The UI must stay open for its collector; no unattended schedule is connected yet.

## XGBoost + ARIMA research

Download the app's Feature CSV after importing verified prices:

```sh
.research-venv/bin/python research/train_ensemble.py /absolute/path/features.csv --output work/price-model-report.json
```

At least 80 consecutive completed weekly observations are required. The tool compares fixed XGBoost and ARIMA(1,1,1) models, last-price persistence, and an eligible seasonal baseline. Blend weights are selected on 12 validation weeks before a separate 12-week holdout. Training expands at each origin, no random splits or price interpolation. ARIMA non-convergence stops the run. The input file's SHA-256 is included in the report.

The default model uses only lagged price and calendar predictors. `--allow-retrospective-environment` adds weather delayed by an assumed 14 days and MODIS delayed by an assumed 30 days. Historical publication times remain unknown; this mode is explicitly retrospective and cannot establish operational environmental forecast performance. Missing values are passed to XGBoost, not silently imputed. No real model is trained without real price history.

## Earth Engine monthly collection

The 2026-10-12 collection round saved 207 validated monthly observations: 69 per area from January 2021 through September 2026. Each area has 68 months meeting the 50% mapped-cropland coverage threshold. A two-month sample verified the sampling correction before the full job ran. Earlier files with inconsistent coverage were excluded. The full job completed in 31 seconds with reported batch compute usage of 3.3522 EECU-seconds. See `data/earth-engine-collection.json` for export counts and input-file checksums.

The existing 207 monthly observations belong to the previous three areas. The current script and app download target Barbigha and Shekhpura; those locations require new exports.

The collection used a registered Earth Engine Community project. `earth_engine_monthly.js` creates a schema-v2 monthly Sentinel-2 table from January 2021 through the last completed UTC calendar month. NDVI uses harmonized B4/B8 reflectance and SCL 4/5 pixels. Monthly pixel medians are reprojected onto one explicit 10 m UTM grid and masked by WorldCover 2021 class 40. The spatial mean is unweighted; both its pixel count and the denominator use pixel-centre inclusion. Weighted means combined with unweighted counts produced inconsistent boundary coverage in earlier attempts, which were rejected and never imported.

Research lab provides a script download populated from the current study-area settings. Paste it into the [Code Editor](https://code.earthengine.google.com/), select the registered project, run the script, then run **HarvestSignal_Sentinel2_Cropland_Monthly_V2** from Tasks. Download the completed CSV from the HarvestSignal Drive folder and import it in Research lab. All rows validate before a single database batch writes anything; repeated months update by date while disjoint history remains. Changed coordinates hide old results and require a matching export. Script templates are checked against the research source.

The importer checks schema, source/dataset identifiers, scope, complete months, finite NDVI, valid/mapped pixel counts, and coverage within 0–100%. SHA-256 receipts accompany imported points and downloads. These checks do not authenticate a hand-edited file. Monthly medians may combine different acquisition dates; scene counts are granules, not independent clear days. The chart selects at least 50% mapped-cropland coverage and preserves lower-quality rows in the table. Cropland is historical and does not classify paddy. Confirm farm locations before interpreting these approximate market-centred squares.

To prepare a downloaded public export for source-controlled deployment:

```sh
node scripts/import-earth-engine.mjs /absolute/path/HarvestSignal_Sentinel2_Monthly_V2_YYYYMMDD.csv
```

This validates before writing the raw CSV and archive. The app bootstraps the archive only for matching areas. Feature CSVs add retrospective monthly NDVI, coverage, month end, and age; the Python trainer does not yet use these new columns. Historical publication times are unknown, so they cannot establish operational forecast performance. Manual exports work; authenticated server API refresh and unattended scheduling remain pending. Monitor Community compute usage before expanding the scope.

## Candidate boundary provenance

`data/boundary-manifest.json` records the two dataset hashes, IDs, original study coordinates, source year and collection date. The unchanged GeoJSON subsets in `public/boundaries/` contain 3,039 Barbigha and 2,610 Shekhpura candidates from the **2025** FTW / PRUE predictions, derived from **10 m Sentinel-2**. All regional reliability values in these local subsets are null. The source does not establish current farm boundaries, crop, variety or ownership.

The public Bihar source is the [FTW / PRUE catalog item](https://data.source.coop/ftw/global-data/predictions/vectors/alpha/results-by-admin-conf/admin:country_code=IN/IN_BR.json), distributed through [Source Cooperative](https://source.coop/ftw/global-data) under CC BY 4.0. Queries used the original 2 km half-width study squares and exact polygon intersection; edge-crossing shapes are retained whole. Dataset-year selection used UTC. The source-file SHA-256 is the review dataset version.

The reproducible extractor, original item metadata, full collection report and original subsets are saved in the parent workspace under `collections/2026-10-13/remote-boundaries/`. The app bundles those exact subsets, adds evidence records in D1, and exports reviewed copies with `field_confirmed: false`. Geometry remains unchanged. No source polygon has yet been matched against an independently supplied village map; no real reviews are seeded.

Use a full village sheet with readable plot numbers, survey/sheet identifier, scale and recognizable landmarks for comparison. A cadastral parcel can differ from the cultivated field. Record discrepancies as **Needs correction**; do not promote map alignment to crop or farmer confirmation. Parcel-based NDVI extraction is a later step after a suitable reviewed geometry exists.

## Checks

```sh
node --test tests/domain.test.mjs tests/research.test.mjs tests/earth-engine.test.mjs tests/snapshot.test.mjs
node tests/integration.mjs
node tests/research-integration.mjs
node tests/earth-engine-integration.mjs
.research-venv/bin/python -m unittest discover -s research -p 'test_*.py'
```

Integration fixtures are loopback-only, use named QA varieties and a QA participant, and restore study-area settings. Remove fixture rows after tests; never run fixture scripts against a hosted app. Consent history and forecast invalidation are checked without contacting any participant.

## Source references

- NASA ORNL DAAC RESTful service: https://doi.org/10.3334/ORNLDAAC/1600
- NASA POWER daily API: https://power.larc.nasa.gov/docs/services/api/temporal/daily/
- Earth Search: https://element84.com/earth-search/examples/
- Sentinel scene classification: https://sentiwiki.copernicus.eu/web/s2-processing
- ESA WorldCover 2021 v200: https://doi.org/10.5281/zenodo.7254221
- Rasterio windowed reads: https://rasterio.readthedocs.io/en/stable/topics/windowed-rw.html
- Earth Engine harmonized Sentinel collection: https://developers.google.com/earth-engine/datasets/catalog/COPERNICUS_S2_SR_HARMONIZED
