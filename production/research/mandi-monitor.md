# Checking the pilot mandi prices

The private Markets workspace checks Barbigha APMC and Shekhpura APMC in Bihar's Sheikhpura district. The price series is Paddy(Common), Super Ponni, FAQ, in INR per quintal. Each monitor run checks both data.gov.in datasets (daily and historical) and the keyless AGMARKNET seven-day and monthly reports. The latter two supply coverage information because they omit grade or report monthly aggregates.

## Run and verify

Use Sites `get_site` for the linked HarvestSignal project. Use its live HTTPS origin and service credential for this origin only, with the header `OAI-Sites-Authorization: Bearer <service credential>`. Keep credentials in memory. The data.gov.in credential is held by the Site as the runtime secret `DATA_GOV_IN_API_KEY`.

For each region, `barbigha` and `shekhpura`, POST to `/api/mandi-watch?region=<region>` and then GET the same path. Check the HTTP status, saved check timestamp, source results, latest observation date and modal price. A short cache can return the last completed attempt. A partial or failed attempt leaves source coverage unresolved. A returned price without a newer observation date is still the earlier price. When an upstream source is unavailable, report which one and the last verified observation.

The collector imports exact daily observations after validating identity, dates, price range and source evidence. Repeats preserve records and existing corrections. A conflict needs review against the original government publication. Confirm third-party copies against an original dated record. Monthly statistics, unspecified grades, farmer sales and MSP belong outside this market series.

Original sources: [data.gov.in daily prices](https://www.data.gov.in/resource/current-daily-price-various-commodities-various-markets-mandi), [variety-wise historical prices](https://www.data.gov.in/resource/variety-wise-daily-market-prices-data-commodity), and [AGMARKNET](https://agmarknet.gov.in/).
