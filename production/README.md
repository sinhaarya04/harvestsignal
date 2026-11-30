# HarvestSignal — real-data workspace

This is the separate real-data product workspace. The original professor demo remains at the [repository root](../README.md). Public provider observations are collected and preserved with their source URLs. No invented prices or demo farmers are seeded in the deployed app.

## Active study areas — October 13, 2026

The default price study now uses **Barbigha APMC** and **Shekhpura APMC**, both in Sheikhpura district, for `Paddy(Common)` / `Super Ponni` / `FAQ`. Each has 103 checked government observations and 18 consecutive reported weeks from December 2025 through March 31, 2026. These are historical research inputs; neither series provides current prices or meets the 40-week model-comparison / 80-week ensemble thresholds. Older similarly named market/commodity labels have not been merged into these series.

`data/pilot-prices.json` retains the original minimum/modal/maximum prices, source record indexes, raw-page SHA-256, and unit evidence. D1 initializes missing dates without overwriting subsequent corrections. INR/quintal follows the documented DMI standard; the API does not provide a per-row unit. Source archive dates and grade are visible in the app.

The two new areas each have 637 daily NASA POWER rows and 40 MODIS composites collected from January 2025 through September 2026. Three recent Sentinel-2 scene records per area were processed independently; cloud-free coverage is low and rejected means stay missing. Existing Gulabbagh, Bikramganj and Bihar Sharif records remain accessible as **Previous area** selections. Their 207 monthly Earth Engine observations are not transferred to the new locations. The downloadable Earth Engine script now targets the two active areas; their monthly exports remain pending.

Coordinates are provisional town-centred squares extending 2 km each way, not confirmed farms or exact mandi premises. Barbigha uses [OpenStreetMap node 568472825](https://www.openstreetmap.org/node/568472825) rounded to 25.21839, 85.73651; Sheikhpura uses [GeoNames 1256698](https://www.geonames.org/1256698/sheikhpura.html), 25.13994, 85.84096. Field crop, variety and boundaries require independent confirmation before interpreting them as farm signals.

## Working now

### Whole-area satellite imagery

The expanded field atlas reads a validated, versioned acquisition through `/api/atlas-imagery`.
Images live in the existing `BUCKET` R2 binding. A publication only advances after all
advertised PNGs have matching server-computed SHA-256 hashes, sizes and dimensions.
Acquisitions are immutable, older acquisitions cannot replace newer ones, and conditional
writes protect against concurrent publishers. Reads expose only manifest-listed images.
The browser checks saved state every five minutes and keeps its previous acquisition
visible until every replacement tile loads. Failed updates have a retry control.

Collection is still an explicit job, not an unattended schedule. `scripts/collect-whole-area-imagery.py`
selects one acquisition for the exact two-circle footprint, requiring 99.9% observed
and 90% screened coverage for both the union and each area. Run it with
`.research-venv/bin/python` and `--current-manifest` pointing at the last published
manifest. It writes immutable run directories and `last-check.json` under `work/whole-area-imagery`.

Publish with Node 22.13+:

```sh
node scripts/publish-atlas-imagery.mjs --site SITE_ORIGIN --manifest RUN/manifest.json --report work/whole-area-imagery/last-check.json
```

The script verifies local bytes, waits for credentials JSON on hidden stdin, uploads
tiles, advances the manifest, saves the collection check, and verifies every served
tile. Credentials are `publishToken` (the server's `ATLAS_PUBLISH_TOKEN` runtime secret)
and, for the private hosted site, `serviceToken` obtained through supported Sites access.
Never put credentials in command arguments, source, logs or schedule prompts. A future
unattended runner needs its own secure access to these credentials. Use `--check-only`
without `--manifest` to record an unchanged/failed collection while preserving imagery.
No public write access or scheduled job is enabled by this release.

For HTTP verification, use a disposable local Worker with
`--persist-to .wrangler/atlas-imagery-qa` and
`--var ATLAS_PUBLISH_TOKEN:local-test-only-not-a-production-secret` on port 5181.
Run `npm run test:atlas-api` before and after publishing a real local acquisition.
The checks refuse non-loopback hosts. Existing review and participant records are not modified.

### Remote field-boundary review

Open **Field boundaries** (or `?view=boundaries`) to explore 3,039 Barbigha and 2,610 Shekhpura satellite candidate polygons. The 2025 Fields of the World / PRUE layer is derived from 10 m Sentinel-2 imagery and is licensed CC BY 4.0. All local regional confidence scores are missing. These are unconfirmed candidate shapes, with no crop, variety, ownership or farm identity attached.

The interactive map supports selection, candidate-ID search, review-status and area filters, street context, and GeoJSON export. A reviewer can record a map reference, notes, reviewer and date, and mark a shape as a candidate, map reviewed, needing correction, or excluded. D1 retains every revision; backups include the complete history. Reviews are scoped to the precise study coordinates and source-file hash. Changing the study area hides incompatible shapes and reviews.

Map review preserves the original geometry and never marks a farm confirmed. It is a record of supplied evidence, not independent verification. A detailed village map with readable plot numbers, sheet/survey details and identifiable landmarks is still needed for actual comparisons. Geometry correction and parcel-based satellite extraction are not implemented; environmental charts retain the study-square scope. See [research/README.md](research/README.md#candidate-boundary-provenance) for provenance.

The 2026-10-12 public archive contains 2,097 valid daily weather records (2021-01-01 through 2026-09-28) and 132 MODIS composites (2021-01-01 through 2026-09-14) for each of the three previous study areas. Good-only NDVI is available for 34, 57, and 50 composites respectively; rejected means remain missing. Nine real Sentinel scene windows were processed separately. Earth Engine schema-v2 collection contains 207 validated monthly observations: 69 per area from January 2021 through September 2026. Each area has 68 months with at least 50% mapped-cropland coverage; lower-quality observations remain visible in the records.

- **NASA ORNL DAAC / MOD13Q1 v061:** public, 250 m, 16-day NDVI for a configurable square. Fetches NDVI and pixel reliability separately, verifies alignment and scale, stores good-only (flag 0) and good + marginal (flags 0–1) means separately, and shows missing means and pixel coverage. Research exports retain good-only means and their coverage. Recent refreshes fetch up to ten composites. Research lab backfills use resumable five-date batches, skip already saved periods, and retain earlier history.
- **Sentinel-2 L2A:** public Earth Search scene discovery plus actual 10 m study-area NDVI processed by the local Rasterio tool. Reflectance scale and offsets are explicit; SCL clouds/shadows are masked. Separate cropland means use ESA WorldCover 2021 v200 class 40, with local coverage and an explicit historical-mask limitation. Three real scene observations per previous area are saved with COG URLs, acquisition/publication/processing times, pixel counts, and CRS. Changed coordinates hide incompatible processing results. Pixel processing is a local job, separate from catalog refresh.
- **Earth Engine monthly Sentinel-2:** completed-month cropland NDVI from the registered Community project, with a shared 10 m UTM grid, unweighted pixel-centre means, coverage counts, and ESA WorldCover 2021 class 40. Research lab charts, inspected records, CSV downloads, validated manual imports, and a script download for the configured areas are available. Historical publication times are unknown; this remains retrospective research.
- **NASA POWER:** daily historical temperature and corrected precipitation, with year-by-year backfills and retained archives. Requests end 14 days before today; fill values stay missing. Field charts show the most recent 365 days. This is a gridded product, not a local weather station or forecast.
- **Market prices:** validated CSV imports for one market/commodity/variety, retained citations, upserts by date, weekly medians, explicit gaps, and a saved price-only trend baseline with 12 chronological holdouts against last-price persistence. Requires 16 consecutive completed weeks. Old history is marked stale.
- **Mandi monitoring:** the two active study markets check the daily and historical data.gov.in feeds with the server-side `DATA_GOV_IN_API_KEY`. AGMARKNET seven-day and monthly reports provide additional coverage evidence. The Markets view shows check time, individual source outcomes and the latest recorded daily price. See [running and verifying a price check](research/mandi-monitor.md).
- **Durable D1 storage:** study-area settings, archived observations per area/provider, ingestion logs, market history, forecasts and model comparisons, participant records, consent events, drafts, and feedback. Public observations collected with a source release bootstrap matching areas in the hosted database. Failed sources preserve completed batches. Recent refresh uses a 15-minute cache and bounded retries. Forecasts and comparisons are invalidated on price imports but retained for audit; stale status is recalculated when read.
- **Research lab:** missing and sparse price weeks, feature coverage, explicit field-area confirmation, last-price/mean/trend/ridge-AR/eligible seasonal comparisons with separate 12-week validation and 12-week holdout periods. Model choice uses validation only. CSV exports include price history and retrospective environmental features; JSON backups retain area data and audit records. The Python XGBoost + ARIMA pipeline is ready and tested, requiring verified prices before any real model can be trained.
- **Pilot operations:** genuine staff-entered participant enrolment with explicit consent evidence, Hindi/English preference, idempotent unsent information drafts, opt-outs that revoke drafts, and useful/unclear/sale feedback. Sale reports never become mandi training observations. Eligible draft CSV exports exclude withdrawn consent. There is no telecom sending endpoint.

The deployed app is owner-private. Sites provides the access boundary. Local development binds to loopback. Do not make it public without adding application-level authorization to write endpoints.

## Run locally

Requires Node 22.13+ and npm. Install dependencies, build the Worker configuration, and apply the migration once to a new local database:

```sh
npm ci
npm run build
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0000_graceful_namorita.sql
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0001_wide_misty_knight.sql
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0002_outstanding_wiccan.sql
npm run dev -- --port 5180
```

Open the server's printed URL. Hosted and local databases are separate. Hosted schema migrations are applied by Sites at deployment. To connect data.gov.in later, set `DATA_GOV_IN_API_KEY` as a hosted Sites runtime secret; for local Wrangler development, put it in an ignored `.dev.vars` file. Never put keys in frontend code, CSV citations, Git, or the hosting manifest.

## Price import contract

Use `date,price` or `arrival_date,modal_price`, in INR/quintal. Dates must be YYYY-MM-DD or DD/MM/YYYY. Optional market, commodity, and variety columns must match the selected series. Import at most 5,000 rows/1.5 MB per file. Rejects missing/nonpositive/extreme prices, future or invalid dates, duplicate dates, mixed markets or varieties, and malformed CSV before writing. Files merge by date; replacing existing dates invalidates the current forecast. Citations are user supplied, not proof of independent verification. Regional CEDA aggregates must not be labeled as an individual mandi.

## What this release does not establish

The seeded coordinates are approximate market centres, not surveyed farm polygons. MODIS NDVI averages mixed land cover without a paddy mask. Tile-level Sentinel cloud coverage does not establish cloud conditions over the study area. Neither data source establishes yield, farmer income, or a causal price effect.

Verified historical market prices, field-confirmed farm areas, a trained and validated operational model, approved telecom templates/provider callbacks, staff access grants, unattended scheduling, and field evaluation remain required before farmer advice. The local XGBoost + ARIMA training tools are prepared. An Earth Engine project is registered on Community and export tasks have been executed; imports do not establish an authenticated server connection or unattended refresh. No paid services were purchased.

## Next implementation milestones

1. Confirm actual farmer areas for the new Sheikhpura study, extend Super Ponni price history, and collect recent matching prices.
2. Run the prepared model comparisons on verified history; quantify whether retrospective environmental features add value before establishing publication-aware operational tests.
3. Re-export confirmed study areas in Earth Engine; add server authentication and unattended refresh if operational use requires it.
4. Connect approved telecom templates and delivery callbacks, grant named staff access, configure unattended refreshes, then run a small field-reviewed pilot. Enrolment and feedback storage work now.

## Validation

```sh
node --test tests/*.test.mjs
node tests/integration.mjs
node tests/research-integration.mjs
node tests/earth-engine-integration.mjs
node tests/study-areas-integration.mjs
node tests/boundaries-integration.mjs
.research-venv/bin/python -m unittest discover -s research -p 'test_*.py'
node node_modules/typescript/bin/tsc --noEmit
npm run build
```

Checks cover quality masks, reflectance offsets, calendar/series/unit validation, missing weeks, holdout isolation, composite-end joins, incomplete rainfall, consent enforcement, opt-outs, audit retention, idempotent drafts, separate sale feedback, and safe CSV export. Fixtures run only on loopback and are cleaned after checking. Live public providers and responsive UI are verified separately. See [research/README.md](research/README.md) for processing, backfills, model training, and the Earth Engine export/import workflow.

## Primary documentation

- [NASA ORNL DAAC subsetting API](https://modis.ornl.gov/data/modis_webservice.html)
- [Element 84 Earth Search](https://element84.com/earth-search/examples/)
- [NASA POWER daily API](https://power.larc.nasa.gov/docs/services/api/temporal/daily/)
- [CEDA Agri Market Data](https://agmarknet.ceda.ashoka.edu.in/)
- [Agmarknet current-day resource](https://www.data.gov.in/resource/current-daily-price-various-commodities-various-markets-mandi)
