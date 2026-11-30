# January 2027 price trial

The trial follows the Super Ponni, FAQ grade of Paddy(Common) at Barbigha APMC and Shekhpura APMC, Sheikhpura district, Bihar. The unit is INR per quintal. The test asks whether the latest verified modal price available before the target week is a useful estimate of that week's median reported daily modal price. Keep each market's observations and scores separate.

## Scheduled collection

The existing 19:30 Asia/Kolkata price job checks the two mandi series. The companion evening collection can run on the published private Site with both laptops closed. Use Sites service access on the exact linked Site origin. For each area use its region ID, `barbigha` or `shekhpura`. Use JSON for POST bodies and check the saved result after writing.

| Work | Published API and evidence |
| --- | --- |
| Exact daily prices | POST and GET `/api/mandi-watch?region=<id>`. Inspect the check timestamp, source status, conflicts, observation date and number added. A source error leaves daily coverage unknown. |
| Gridded weather | POST `/api/intelligence` with `{"action":"sync","provider":"weather","region":"<id>"}`. GET `/api/intelligence?region=<id>&export=weather-as-of`. Check the IST collection day, capture timestamp, and last temperature/rainfall observation date. Add `&asOf=<encoded ISO timestamp>` to reproduce the weather available at issue time. |
| Cooperative purchases | POST `/api/procurement-watch` once per run and GET the same path. Record the report date, season and tonnes purchased at the block level. Daily and cumulative quantities have different meanings. A later fetch of an unchanged report does not establish a new day's volume. |
| Trial forecasts | POST then GET `/api/pilot-forecast?region=<id>`. The database assigns issue time. A verified local quote from the preceding seven IST calendar dates permits one immutable estimate for the next Monday–Sunday. A stale or missing price leaves a gap. |
| Satellite context | Once a week for each region, POST `/api/intelligence` with the same sync body used for weather and provider `vegetation` then `sentinel`. GET `/api/intelligence?region=<id>` and check composite dates, quality coverage and catalogue scene dates. This updates MODIS observations and Sentinel scene metadata. The processed field imagery has its own publication workflow. |

Continue independent sources if one fails. Retry a transient failure once. Keep the last successful reading and its original date. Record provider unavailability, a report with no matching entry, and a verified zero quantity distinctly. Routine collection has no reason to send participant messages or publish a new app version.

## Obtaining price evidence

Request a dated daily market report or official export for each APMC, for September 2026 onward and for each new reporting week. Request market and district name, arrival date, crop, variety, grade, unit, minimum, maximum and modal price, and the original source file or URL. Arrival volume, when separately reported by the mandi, needs its own unit. Keep the original file intact. Record when it first became available to the project. A daily bulletin and a farmer's individual sale measure different prices.

The automatic pilot benchmark currently recognizes the bundled official archive and new exact-series observations verified by the mandi collector. The historical CSV importer accepts operator-supplied citations. An operator upload alone does not qualify a price for the trial. Preserve official exports and reconcile their source and conflicting dates before admitting them. The government [AGMARKNET portal](https://agmarknet.gov.in/) and [OGD mandi price catalog](https://data.gov.in/catalog/current-daily-price-various-commodities-various-markets-mandi) are the primary sources.

## Reading the results

Once a target week and its seven-day reporting grace period have closed, the trial scores a forecast only with at least three distinct verified price dates available by that cutoff. The ledger reports the median outcome, absolute error in INR/quintal, and the observations used. Report the number of eligible weeks, issued forecasts, scored weeks and weeks with too little evidence alongside error. Sparse observations can bias which weeks receive scores.

The existing trend baseline requires 16 consecutive completed weeks. For a historical run on January 4, 2027, that means at least one verified reported day in every week from September 14, 2026 through January 3, 2027. A backfill can support retrospective testing. A forecast can count as prospective only when the estimate was actually recorded before its target week. Compare any later weather- or procurement-based model against the same last-price benchmark on the same dates, using only inputs available at prediction time.
