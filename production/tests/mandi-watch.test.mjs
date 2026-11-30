import assert from 'node:assert/strict';
import {test} from 'node:test';
import {collectMandi} from '../lib/intelligence/mandi-watch.ts';

const region={id:'barbigha',name:'Barbigha APMC',district:'Sheikhpura',commodity:'Paddy(Common)',variety:'Super Ponni'};
const row={state:'Bihar',district:'Sheikhpura',market:'Barbigha APMC',commodity:'Paddy(Common)',variety:'Super Ponni',grade:'FAQ',arrival_date:'16/11/2026',min_price:'2300',modal_price:'2370',max_price:'2400'};
const key='TEST-DUMMY-CREDENTIAL';
function page(url,rows,options={}) {
  const resource=url.pathname.split('/').pop();
  return Response.json({index_name:resource,status:'ok',offset:url.searchParams.get('offset'),total:rows.length,count:rows.length,records:rows,...options});
}
function monthly(u) {
  const year=u.searchParams.get('year'), month=Number(u.searchParams.get('month'));
  const name=new Date(Date.UTC(Number(year),month-1,1)).toLocaleString('en-US',{month:'long',timeZone:'UTC'});
  const key='prices_'+name.toLowerCase()+'_'+year;
  return Response.json({success:true,title:'Paddy(Common) in Sheikhpura, Bihar – '+name+', '+year,data:[{columns:[{key,title:'Prices (Rs./Quintal)'}]}],rows:[{market:region.name,variety:region.variety,[key]:2800}]});
}
function mock(t,serve) {
  t.mock.method(globalThis,'fetch',(input,opts)=>{
    const u=new URL(input);
    if (u.pathname.endsWith('/lastweek')) {
      assert(['3955','1492'].includes(u.searchParams.get('marketId')));
      const dates=Array.from({length:7},(_,i)=>new Date(Date.now()-(7-i)*86400000).toISOString().slice(0,10));
      return Response.json({success:true,title:'Market-wise Prices during last week Commodity: Paddy(Common), State/UT: Bihar',
        columns:dates.map(key=>({key})),data:[{variety:'Unknown',...Object.fromEntries(dates.map(d=>[d,'NR']))}]});
    }
    if (u.hostname==='api.agmarknet.gov.in') {assert(!u.searchParams.has('api-key'));return monthly(u);}
    assert.equal(u.hostname,'api.data.gov.in');
    assert.equal(opts.redirect,'manual');
    assert.equal(u.searchParams.get('api-key'),key);
    const history=u.pathname.includes('35985678');
    assert.equal(u.searchParams.get(history?'filters[District]':'filters[district]'),region.district);
    return serve(u,history);
  });
}
test('complete feeds coalesce identical exact dates, exclude other series and keep source lineage',async t=>{
  mock(t,(u,hist)=>{
    if(!hist) return page(u,[{...row,market:'Shekhpura APMC'},{...row,grade:'Other'},{...row,variety:'Common'},row]);
    const capitalized=Object.fromEntries(Object.entries(row).map(([k,v])=>[k.split('_').map(x=>x[0].toUpperCase()+x.slice(1)).join('_'),v]));
    return page(u,[capitalized]);
  });
  const result=await collectMandi(region,key);
  assert.equal(result.status,'complete');assert.equal(result.rows.length,1);assert.equal(result.monthly.reportedMonthlyPrice,2800);assert(result.lastWeek.complete);assert.deepEqual(result.lastWeek.varietyQuotes,[]);
  assert.equal(result.rows[0].date,'2026-11-16');assert.equal(result.rows[0].unit,'INR/quintal');
  assert.match(result.rows[0].source_file_sha256,/^[0-9a-f]{64}$/);
  assert.equal(result.rows[0].source_record_index,0);
  assert(!JSON.stringify(result).includes(key));
});
test('partial report includes no observations from a failed later page and safely reports HTTP errors',async t=>{
  mock(t,(u,hist)=>{
    if (!hist) return new Response('Rejected '+key,{status:403});
    return u.searchParams.get('offset')==='0' ? page(u,[row],{total:2}):page(u,[],{total:2,count:0});
  });
  const result=await collectMandi(region,key);
  assert.equal(result.status,'error');assert.deepEqual(result.rows,[]);
  assert.equal(result.sources[0].pages.length,1);assert.match(result.sources[1].error,/403/);
  assert(!JSON.stringify(result).includes(key));
});
test('disagreeing source ranges are reviewed even when modal prices agree',async t=>{
  mock(t,(u,hist)=>page(u,[hist?{...row,min_price:'2100'}:row]));
  const result=await collectMandi(region,key);
  assert.equal(result.status,'partial');assert.deepEqual(result.rows,[]);assert.deepEqual(result.conflicts,['2026-11-16']);
});
test('malformed dates and out-of-range prices fail the reporting feed',async t=>{
  mock(t,(u,hist)=>page(u,[hist?{...row,arrival_date:'31/02/2026'}:{...row,max_price:'1800'}]));
  const result=await collectMandi(region,key);
  assert.equal(result.status,'error');assert.deepEqual(result.rows,[]);
});
test('successful empty responses are distinct from a failure, and missing credentials never send a request',async t=>{
  mock(t,u=>page(u,[]));
  const none=await collectMandi(region,'');
  assert.equal(none.status,'error');assert(none.monthly.complete);
  const result=await collectMandi(region,key);
  assert.equal(result.status,'complete');assert.deepEqual(result.rows,[]);assert(result.sources.every(s=>s.reportedTotal===0));
});

test('redirects from upstream are never followed, including on the Worker runtime', async () => {
  const previous = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init) => {
    calls.push(new URL(input).hostname);
    // Workers support manual and follow. Manual keeps the OGD key at the source.
    assert.equal(init.redirect, 'manual');
    return new Response(null, {status: 302, headers: {location:'https://invalid.example/next'}});
  };
  try {
    const result = await collectMandi(region, key);
    assert.equal(result.status, 'error');
    assert.equal(calls.length, 4);
    assert(result.sources.every(s => s.error === 'Provider returned HTTP 302'));
    assert.equal(result.monthly.error, 'Provider returned HTTP 302');
    assert.equal(result.lastWeek.error, 'Provider returned HTTP 302');
  } finally { globalThis.fetch = previous; }
});
