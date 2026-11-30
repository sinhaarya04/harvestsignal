import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { snapshotUpsert } from '../db/snapshot-sql.ts';
for(const provider of ['vegetation','earth_engine'])test(`SQLite ${provider} merge retains disjoint history and updates overlapping dates`,()=>{
 const code=`import json,sqlite3,sys
c=sqlite3.connect(':memory:')
c.execute('CREATE TABLE snapshots (id TEXT,region_id TEXT,scope TEXT,provider TEXT,payload TEXT,fetched_at TEXT,UNIQUE(region_id,scope,provider))')
sql=sys.stdin.read()
for points in [[{'date':'2021-01-01','ndvi':None},{'date':'2021-01-17','ndvi':.4}],[{'date':'2022-01-01','ndvi':.6}],[{'date':'2021-01-17','ndvi':.5}]]:
 payload={'points':points,'firstDate':points[0]['date'],'lastDate':points[-1]['date'],'provenance':{'requests':[points[0]['date']]}}
 c.execute(sql,['id','area','scope','${provider}',json.dumps(payload),'time'])
d=json.loads(c.execute('SELECT payload FROM snapshots').fetchone()[0])
assert [p['date'] for p in d['points']]==['2021-01-01','2021-01-17','2022-01-01']
assert d['points'][0]['ndvi'] is None
assert d['points'][1]['ndvi']==.5
assert d['firstDate']=='2021-01-01' and d['lastDate']=='2022-01-01'
assert len(d['provenance']['requests'])==3
print('atomic merge passed')`;
 const result=spawnSync('python3',['-c',code],{input:snapshotUpsert,encoding:'utf8'});assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/passed/);
});
