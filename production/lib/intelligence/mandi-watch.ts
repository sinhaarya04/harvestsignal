// Only exact study-series observations enter the mandi price archive.
const FEEDS = {
  history: '35985678-0d79-46b4-9ed6-6f13308a1d24',
  daily: '9ef84268-d588-465a-a308-a864a43d0070',
} as const;
export const MANDI_UNIT_SOURCE = 'https://agmarknet.gov.in/DailyDataEntry/UserManual.pdf';
const MARKETS: Record<string,string> = {barbigha:'Barbigha APMC', shekhpura:'Shekhpura APMC'};
type Feed = keyof typeof FEEDS;
type RegionIdentity = {id:string; name:string; district:string; commodity:string; variety:string};
type Evidence = {source_url:string; resource:string; source_file_sha256:string; source_record_index:number; offset:number};
export type MandiRow = Evidence & {
  date:string; state:'Bihar'; district:string; market:string; commodity:string; variety:string; grade:'FAQ';
  min_price:number; modal_price:number; max_price:number; unit:'INR/quintal';
};
type Receipt = {offset:number; count:number; sha256:string};
export type MandiSourceCheck = {
  feed:Feed; complete:boolean; url:string; matchingRows:number; reportedTotal:number|null;
  pages:Receipt[]; error?:string;
};
export type MandiCollection = {
  checkedAt:string; status:'complete'|'partial'|'error'; rows:MandiRow[];
  conflicts:string[]; sources:MandiSourceCheck[]; monthly:MandiMonthlyCheck; lastWeek:MandiWeekCheck;
};

const LIMIT = 1000;
const MAX_PAGES = 12;
const MAX_BYTES = 2 * 1024 * 1024;
const HEADERS = {Accept:'application/json','User-Agent':'HarvestSignal/1.0 market data watcher'};
class SourceError extends Error {}

function integer(value: unknown): number {
  if ((typeof value !== 'number' && typeof value !== 'string') || !/^\d+$/.test(String(value)) ||
      !Number.isSafeInteger(Number(value))) throw new SourceError('Invalid provider pagination');
  return Number(value);
}

function toDate(value:unknown, today:string) {
  const input = String(value ?? '').trim();
  const local = /^(\d{2})([/-])(\d{2})\2(\d{4})$/.exec(input);
  const iso = local ? [local[4],local[3],local[1]].join('-') : input;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !Number.isFinite(Date.parse(iso)) ||
      new Date(iso).toISOString().slice(0,10) !== iso || iso > today) {
    throw new SourceError('Invalid or future arrival date for the matching price series');
  }
  return iso;
}

function price(value:unknown) {
  const n = Number(value);
  if ((typeof value !== 'string' && typeof value !== 'number') ||
      !/^\d+(?:\.\d+)?$/.test(String(value).trim()) || !Number.isFinite(n) || n <= 0) {
    throw new SourceError('Missing or invalid price for the matching series');
  }
  return n;
}

function observation(region:RegionIdentity, raw:unknown, today:string, evidence:Evidence):MandiRow|null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SourceError('Invalid provider row');
  const v: Record<string,unknown> = Object.fromEntries(Object.entries(raw)
    .map(([key,value])=>[key.toLowerCase().replaceAll('_x0020_', '_'),value]));
  const dims = {state:'Bihar',district:region.district,market:region.name,commodity:region.commodity,variety:region.variety,grade:'FAQ'} as const;
  for (const [k,expected] of Object.entries(dims)) {
    if (typeof v[k] !== 'string' || !(v[k] as string).trim()) throw new SourceError('Missing source identity fields');
    if ((v[k] as string).trim().toLowerCase() !== expected.toLowerCase()) return null;
  }
  const date = toDate(v.arrival_date,today);
  const min_price=price(v.min_price), modal_price=price(v.modal_price), max_price=price(v.max_price);
  if (min_price>modal_price || modal_price>max_price) throw new SourceError('Price range is internally inconsistent');
  if (v.unit && !['inr/quintal','rs/quintal','rs./quintal'].includes(String(v.unit).trim().toLowerCase())) {
    throw new SourceError('Unexpected reported price unit');
  }
  return {...dims,...evidence,date,min_price,modal_price,max_price,unit:'INR/quintal'};
}

function params(feed:Feed,region:RegionIdentity,offset:number,key?:string) {
  const p = new URLSearchParams({format:'json',limit:String(LIMIT),offset:String(offset)});
  const filters:Record<string,string> = {state:'Bihar',district:region.district,commodity:region.commodity};
  // History only exposes State, District, Commodity and Arrival_Date for filtering.
  if (feed==='daily') filters.market=region.name;
  for (const [field,value] of Object.entries(filters)) {
    const name=feed==='history'?field[0].toUpperCase()+field.slice(1):field;
    p.set('filters['+name+']',value);
  }
  if (key) p.set('api-key',key);
  return p;
}

async function payload(response:Response) {
  if (!response.body || Number(response.headers.get('content-length'))>MAX_BYTES) throw new SourceError('Missing or oversized source page');
  const reader=response.body.getReader();
  const chunks:Uint8Array[]=[];
  let size=0;
  try {
    while (true) {
      const {value,done}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if (size>MAX_BYTES) {await reader.cancel();throw new SourceError('Oversized source page');}
      chunks.push(value);
    }
  } finally {reader.releaseLock();}
  const bytes=new Uint8Array(size);
  let at=0;
  for (const chunk of chunks) {bytes.set(chunk,at);at+=chunk.byteLength;}
  return bytes;
}
async function hash(bytes:Uint8Array<ArrayBuffer>) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
}

async function collectSource(feed:Feed,region:RegionIdentity,key:string,today:string) {
  const url='https://api.data.gov.in/resource/'+FEEDS[feed];
  const check:MandiSourceCheck={feed,url,complete:false,matchingRows:0,reportedTotal:null,pages:[]};
  const rows:MandiRow[]=[];
  const pageSignatures=new Set<string>();
  let offset=0;
  try {
    if (!key.trim()) throw new SourceError('Missing data.gov.in credential');
    while (check.pages.length<MAX_PAGES) {
      const response=await fetch(url+'?'+params(feed,region,offset,key),{
        headers:HEADERS,redirect:'manual',signal:AbortSignal.timeout(15000),
      });
      if (!response.ok) {await response.body?.cancel();throw new SourceError('Provider returned HTTP '+response.status);}
      const bytes=await payload(response);
      const raw=new TextDecoder().decode(bytes);
      if (raw.includes(key)) throw new SourceError('Provider included credentials in its payload');
      let page;
      try {page=JSON.parse(raw);} catch {throw new SourceError('Provider returned non-JSON data');}
      if (page?.status!=='ok' || page.index_name!==FEEDS[feed]) throw new SourceError('Request rejected or dataset mismatch');
      const count=integer(page.count),total=integer(page.total);
      if (!Array.isArray(page.records) || count!==page.records.length || integer(page.offset)!==offset ||
          count>LIMIT || count+offset>total || (!count && offset<total) ||
          (check.reportedTotal!==null && check.reportedTotal!==total)) throw new SourceError('Incomplete or inconsistent pagination');
      check.reportedTotal=total;
      const signature=await hash(new TextEncoder().encode(JSON.stringify(page.records)));
      if (pageSignatures.has(signature)) throw new SourceError('Repeated page during collection');
      pageSignatures.add(signature);
      const sha256=await hash(bytes);
      for (const [i,record] of page.records.entries()) {
        const row=observation(region,record,today,{source_url:url,resource:FEEDS[feed],source_file_sha256:sha256,source_record_index:i,offset});
        if(row)rows.push(row);
      }
      check.pages.push({offset,count,sha256});
      offset+=count;
      if (offset===total) {
        check.complete=true;
        check.matchingRows=rows.length;
        return {check,rows};
      }
    }
    throw new SourceError('Page limit reached before collection completed');
  } catch(e) {
    check.error=e instanceof SourceError ? e.message : 'Network connection failed or timed out';
    return {check,rows:[]};
  }
}

// This independent government report can be queried without a key. It has no
// daily arrival date or grade, so its prices must never enter the daily series.
export type MandiMonthlyCheck = {
  url:string; period:string; complete:boolean; reportedMonthlyPrice:number|null;
  unit:'INR/quintal'; sha256?:string; error?:string;
};
async function checkMonthly(region:RegionIdentity,today:string):Promise<MandiMonthlyCheck> {
  const period=today.slice(0,7), [year,month]=period.split('-');
  const monthName=new Intl.DateTimeFormat('en-US',{month:'long',timeZone:'UTC'}).format(new Date(period+'-01T00:00:00Z'));
  const column='prices_'+monthName.toLowerCase()+'_'+year;
  const url=new URL('https://api.agmarknet.gov.in/v1/price-trend/varietywise-prices-monthly');
  url.search=new URLSearchParams({report_mode:'Marketwise',commodity:'2',year,month:String(Number(month)),state:'5',district:'87',export:'false'}).toString();
  const result:MandiMonthlyCheck={url:url.href,period,complete:false,reportedMonthlyPrice:null,unit:'INR/quintal'};
  try {
    const response=await fetch(url.href,{headers:HEADERS,redirect:'manual',signal:AbortSignal.timeout(12000)});
    if (!response.ok) {await response.body?.cancel(); throw new SourceError('Provider returned HTTP '+response.status);}
    const bytes=await payload(response);
    let data;
    try {data=JSON.parse(new TextDecoder().decode(bytes));} catch {throw new SourceError('Provider returned non-JSON data');}
    if(data?.success!==true || !Array.isArray(data.rows) || typeof data.title!=='string' ||
       !data.title.includes('Paddy(Common) in Sheikhpura, Bihar') || !data.title.includes(monthName+', '+year) ||
       !Array.isArray(data.data) || !data.data.some((g:{columns?:{key:string;title:string}[]})=>Array.isArray(g?.columns) &&
         g.columns.some(c=>c.key===column && /Rs\.\/Quintal/i.test(c.title)))) {
      throw new SourceError('Monthly report did not match the requested district, commodity, month and unit');
    }
    const matches=data.rows.filter((r:{market?:string;variety?:string})=>r.market===region.name && r.variety===region.variety);
    if(matches.length>1) throw new SourceError('Duplicate monthly price series');
    if(matches.length && !(column in matches[0])) throw new SourceError('Missing monthly price column');
    if(matches.length && matches[0][column]!==null) result.reportedMonthlyPrice=price(matches[0][column]);
    result.sha256=await hash(bytes);
    result.complete=true;
  } catch(e) {
    result.error=e instanceof SourceError ? e.message : 'Monthly report unavailable or timed out';
  }
  return result;
}

// A seven-day report can show a market/variety quote, but omits grade and
// min/max prices. It is retained as a diagnostic alongside the monthly report.
export type MandiWeekCheck = {
  url:string; complete:boolean; from:string|null; through:string|null; currentWindow:boolean;
  varietyQuotes:{date:string;value:number;reportedUnit:string}[]; sha256?:string; error?:string;
};
async function checkWeek(region:RegionIdentity,today:string):Promise<MandiWeekCheck> {
  const marketId=region.id==='barbigha'?'3955':'1492';
  const url=new URL('https://api.agmarknet.gov.in/v1/prices-and-arrivals/market-price/lastweek');
  url.search=new URLSearchParams({marketId,stateId:'5',commodityId:'2',includeExcel:'false'}).toString();
  const result:MandiWeekCheck={url:url.href,complete:false,from:null,through:null,currentWindow:false,varietyQuotes:[]};
  try {
    const response=await fetch(url.href,{headers:HEADERS,redirect:'manual',signal:AbortSignal.timeout(12000)});
    if(!response.ok) {await response.body?.cancel(); throw new SourceError('Provider returned HTTP '+response.status);}
    const bytes=await payload(response);
    let report;
    try {report=JSON.parse(new TextDecoder().decode(bytes));} catch {throw new SourceError('Provider returned non-JSON data');}
    if(report?.success!==true || report.title!=='Market-wise Prices during last week Commodity: Paddy(Common), State/UT: Bihar' ||
       !Array.isArray(report.data) || !Array.isArray(report.columns)) throw new SourceError('Unexpected last-week report');
    const dates:string[]=report.columns.map((c:{key:string})=>c.key).filter((k:string)=>/^\d{4}-\d{2}-\d{2}$/.test(k))
      .map((d:string)=>toDate(d,today)).sort();
    if(dates.length!==7 || dates.some((day,i)=>i>0&&Date.parse(day)-Date.parse(dates[i-1])!==86400000)) {
      throw new SourceError('Incomplete seven-day reporting window');
    }
    const quotes:MandiWeekCheck['varietyQuotes']=[];
    const expectedLabels=[region.variety,region.name+' - '+region.variety].map(v=>v.toLowerCase());
    const matching=report.data.filter((r:{variety?:string})=>expectedLabels.includes(String(r.variety).trim().toLowerCase()));
    if(matching.length>1) throw new SourceError('Duplicate variety entries in weekly price report');
    for(const row of matching) for(const day of dates) {
      if(!(day in row)) throw new SourceError('Missing report date');
      if(row[day]===null || row[day]==='NR' || row[day]==='-') continue;
      quotes.push({date:day,value:price(row[day]),reportedUnit:String(row.unitOfPrice ?? 'unknown').slice(0,50)});
    }
    result.from=dates[0];result.through=dates[6];
    result.currentWindow=Date.parse(today)-Date.parse(dates[6])<=7*86400000;
    result.varietyQuotes=quotes;result.sha256=await hash(bytes);result.complete=true;
  } catch(e) {result.error=e instanceof SourceError ? e.message : 'Weekly report unavailable or timed out';}
  return result;
}

export async function collectMandi(region:RegionIdentity,key:string):Promise<MandiCollection> {
  if (!Object.prototype.hasOwnProperty.call(MARKETS,region.id) || MARKETS[region.id]!==region.name || region.district!=='Sheikhpura' ||
      region.commodity!=='Paddy(Common)' || region.variety!=='Super Ponni') throw Error('Unsupported mandi price series');
  const checkedAt=new Date().toISOString();
  const today=new Date(Date.parse(checkedAt)+330*60_000).toISOString().slice(0,10);
  const [batches,monthly,lastWeek]=await Promise.all([
    Promise.all((Object.keys(FEEDS) as Feed[]).map(f=>collectSource(f,region,key,today))),
    checkMonthly(region,today),checkWeek(region,today),
  ]);
  const byDate=new Map<string,MandiRow>(), conflicts=new Set<string>();
  for(const batch of batches) for(const row of batch.rows) {
    const prior=byDate.get(row.date);
    if(prior && (row.min_price!==prior.min_price || row.modal_price!==prior.modal_price || row.max_price!==prior.max_price)) {
      conflicts.add(row.date);
    } else if(!prior) byDate.set(row.date,row);
  }
  for(const d of conflicts) byDate.delete(d);
  const sources=batches.map(b=>b.check);
  const status=sources.every(s=>s.complete) && !conflicts.size ? 'complete' : sources.some(s=>s.complete) ? 'partial' : 'error';
  return {checkedAt,status,rows:[...byDate.values()].sort((a,b)=>a.date.localeCompare(b.date)),conflicts:[...conflicts].sort(),sources,monthly,lastWeek};
}
