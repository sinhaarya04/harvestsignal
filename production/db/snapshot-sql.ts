// Date-keyed merge is inside the UPSERT, so concurrent source requests cannot replace each other's history.
export const snapshotUpsert=`INSERT INTO snapshots (id,region_id,scope,provider,payload,fetched_at) VALUES (?,?,?,?,?,?)
ON CONFLICT(region_id,scope,provider) DO UPDATE SET payload=
CASE WHEN excluded.provider IN ('weather','vegetation','earth_engine') THEN json_set(excluded.payload,
  '$.points', (SELECT json_group_array(json(value)) FROM (
    SELECT value,json_extract(value,'$.date') AS observation_date FROM json_each(excluded.payload,'$.points')
    UNION ALL
    SELECT value,json_extract(value,'$.date') AS observation_date FROM json_each(snapshots.payload,'$.points')
    WHERE json_extract(value,'$.date') NOT IN (SELECT json_extract(value,'$.date') FROM json_each(excluded.payload,'$.points'))
    ORDER BY observation_date
  )),
  '$.firstDate', (SELECT MIN(json_extract(value,'$.date')) FROM (
    SELECT value FROM json_each(snapshots.payload,'$.points') UNION ALL SELECT value FROM json_each(excluded.payload,'$.points')
  )),
  '$.lastDate', (SELECT MAX(json_extract(value,'$.date')) FROM (
    SELECT value FROM json_each(snapshots.payload,'$.points') UNION ALL SELECT value FROM json_each(excluded.payload,'$.points')
  )),
  '$.provenance.requests', (SELECT json_group_array(value) FROM (
    SELECT value FROM json_each(snapshots.payload,'$.provenance.requests') UNION SELECT value FROM json_each(excluded.payload,'$.provenance.requests')
  ))
) ELSE excluded.payload END, fetched_at=excluded.fetched_at`;
