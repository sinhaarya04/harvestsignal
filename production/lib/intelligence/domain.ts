import type { DailyPrice, EarthEnginePoint, Forecast, Region, VegetationPoint, WeatherPoint, Week } from './types';
export const DAY = 86400000;
export const PRIMARY_REGION_ID = 'barbigha';
export const ACTIVE_REGION_IDS = ['barbigha','shekhpura'];
export const DEFAULT_REGIONS: Region[] = [
  {id:'gulabbagh',name:'Gulabbagh',district:'Purnia',latitude:25.81,longitude:87.51,radius_km:2,commodity:'Paddy(Dhan)(Common)',variety:'Common'},
  {id:'bikramganj',name:'Bikramganj',district:'Rohtas',latitude:25.21,longitude:84.26,radius_km:2,commodity:'Paddy(Dhan)(Common)',variety:'Common'},
  {id:'bihar-sharif',name:'Bihar Sharif',district:'Nalanda',latitude:25.20,longitude:85.52,radius_km:2,commodity:'Paddy(Dhan)(Common)',variety:'Common'},
  {id:'barbigha',name:'Barbigha APMC',district:'Sheikhpura',latitude:25.21839,longitude:85.73651,radius_km:2,commodity:'Paddy(Common)',variety:'Super Ponni'},
  {id:'shekhpura',name:'Shekhpura APMC',district:'Sheikhpura',latitude:25.13994,longitude:85.84096,radius_km:2,commodity:'Paddy(Common)',variety:'Super Ponni'},
];
export const REGION_IDS = DEFAULT_REGIONS.map(r=>r.id) as [string,...string[]];
export function scopeFor(r: Region) {return [r.latitude,r.longitude,r.radius_km].join(':');}
export function dateISO(value: string): string {
  let iso=value.trim();
  if(/^\d{2}\/\d{2}\/\d{4}$/.test(iso)){const [d,m,y]=iso.split('/');iso=`${y}-${m}-${d}`;}
  if(!/^\d{4}-\d{2}-\d{2}$/.test(iso)||!Number.isFinite(Date.parse(iso))||new Date(iso).toISOString().slice(0,10)!==iso)throw new Error(`Invalid date: ${value}. Use YYYY-MM-DD or DD/MM/YYYY.`);
  return iso;
}
export function shiftDate(date: string, days: number) {return new Date(Date.parse(date)+days*DAY).toISOString().slice(0,10);}
export function today() {return new Date().toISOString().slice(0,10);}
export function median(numbers: number[]) {const a=[...numbers].sort((a,b)=>a-b);return a.length%2?a[(a.length-1)/2]:(a[a.length/2-1]+a[a.length/2])/2;}
export function parseCSV(input: string) {
  if(input.length>1500000)throw new Error('Keep each CSV under 1.5 MB.');
  const rows:string[][]=[];let row:string[]=[],cell='',quoted=false;
  for(let i=0;i<input.length;i++){const c=input[i];if(c==='"'){if(quoted&&input[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(c===','&&!quoted){row.push(cell.trim());cell='';}else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&input[i+1]==='\n')i++;row.push(cell.trim());if(row.some(Boolean))rows.push(row);row=[];cell='';}else cell+=c;}
  if(quoted)throw new Error('CSV has an unclosed quotation mark.');row.push(cell.trim());if(row.some(Boolean))rows.push(row);
  const headers=rows.shift()?.map(h=>h.replace(/^\uFEFF/,'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,''))??[];
  if(!headers.length||new Set(headers).size!==headers.length)throw new Error('CSV needs unique column names.');
  if(rows.length>5000)throw new Error('Import at most 5,000 observations per file.');
  return rows.map((r,i)=>{if(r.length!==headers.length)throw new Error(`Row ${i+2} has the wrong number of columns.`);return Object.fromEntries(headers.map((h,j)=>[h,r[j]]));});
}
export function parsePriceRows(input: string, source: string, region: Region): DailyPrice[] {
  if(!source.trim()||source.length>600)throw new Error('Provide a source citation (up to 600 characters).');
  const rows=parseCSV(input);if(!rows.length)throw new Error('The CSV is empty.');const dates=new Set<string>();
  return rows.map((r,i)=>{
    const date=dateISO(r.date??r.arrival_date??r.price_date??'');
    if(date>today())throw new Error(`Row ${i+2}: future price observations are not allowed.`);
    const value=r.price??r.modal_price??r.modal_price_rs_quintal??r.modal_price_rs_quintal_;
    const price=Number(value?.replace(/,/g,''));
    if(!value?.trim()||!Number.isFinite(price)||price<=0||price>100000)throw new Error(`Row ${i+2}: price must be between 0 and 100,000 INR/quintal.`);
    for(const [field,expected] of [['state','Bihar'],['market',region.name],['commodity',region.commodity],['variety',region.variety]] as const)if(r[field]&&r[field].toLowerCase()!==expected.toLowerCase())throw new Error(`Row ${i+2}: ${field} does not match ${expected}. Import one market, commodity, and variety at a time.`);
    const unit=r.unit??r.units??r.price_unit;
    if(unit&&!/^(inr|rs\.?|₹)\s*\/\s*(quintal|qtl)$/i.test(unit))throw new Error(`Row ${i+2}: price units must be INR/quintal. Convert and document other units before importing.`);
    if(dates.has(date))throw new Error(`Duplicate date ${date}. Aggregate grades to one observation per date first.`);dates.add(date);
    return {date,price,source:source.trim()};
  });
}
export function aggregateWeeks(prices: DailyPrice[], asOf=today()): Week[] {
  const buckets=new Map<string,number[]>();
  for(const p of prices){const weekday=(new Date(`${p.date}T00:00:00Z`).getUTCDay()+6)%7;const start=shiftDate(p.date,-weekday);if(shiftDate(start,6)>=asOf)continue;const vals=buckets.get(start)??[];vals.push(p.price);buckets.set(start,vals);}
  return [...buckets].sort(([a],[b])=>a.localeCompare(b)).map(([start,vals])=>({start,end:shiftDate(start,6),price:median(vals),observations:vals.length}));
}
export function contiguousTail(weeks: Week[]) {let from=weeks.length-1;while(from>0&&Date.parse(weeks[from].start)-Date.parse(weeks[from-1].start)===7*DAY)from--;return weeks.slice(Math.max(0,from));}
export function trend(values:number[]) {const a=values.slice(-4);const last=a.at(-1)!;const slope=(last-a[0])/(a.length-1);return Math.round(last+Math.max(-last*.025,Math.min(last*.025,slope)));}
export function forecastPrices(prices:DailyPrice[], asOf=today()):Forecast {
  const history=contiguousTail(aggregateWeeks(prices,asOf));
  if(history.length<16)throw new Error(`Need 16 consecutive completed weeks; the latest uninterrupted series has ${history.length}. Missing weeks are not filled.`);
  const vals=history.map(w=>w.price),tests=[];
  for(let i=Math.max(4,vals.length-12);i<vals.length;i++)tests.push({date:history[i].end,actual:vals[i],prediction:trend(vals.slice(0,i)),naive:vals[i-1]});
  const mae=tests.reduce((s,t)=>s+Math.abs(t.prediction-t.actual),0)/tests.length;
  const naiveMae=tests.reduce((s,t)=>s+Math.abs(t.naive-t.actual),0)/tests.length;
  const last=history.at(-1)!;
  return {model:'Four-week trend baseline',current:vals.at(-1)!,predicted:trend(vals),target:shiftDate(last.end,7),asOf:last.end,stale:shiftDate(last.end,7)<asOf||Date.parse(asOf)-Date.parse(last.end)>14*DAY,mae:Math.round(mae*100)/100,naiveMae:Math.round(naiveMae*100)/100,weeks:history.length,history,tests,note:'Price-only research baseline. Twelve chronological holdouts; no interpolated weeks. NDVI and weather are not yet trained predictors. Farmer sale reports are not treated as mandi prices.'};
}
export function qualityNDVI(ndvi: number[], qa: number[], date: string):VegetationPoint {
  if(ndvi.length!==qa.length||!ndvi.length)throw new Error('NDVI and quality arrays must cover the same pixels.');
  const values=ndvi.filter((v,i)=>Number.isFinite(v)&&v>=-2000&&v<=10000&&qa[i]===0).map(v=>v*.0001);
  const usable=ndvi.filter((v,i)=>Number.isFinite(v)&&v>=-2000&&v<=10000&&(qa[i]===0||qa[i]===1)).map(v=>v*.0001);
  const mean=(a:number[])=>a.length?Math.round(a.reduce((s,v)=>s+v,0)/a.length*10000)/10000:null;
  return {date,compositeEnd:shiftDate(date,15),ndvi:mean(values),validPixels:values.length,totalPixels:ndvi.length,coverage:Math.round(values.length/ndvi.length*1000)/10,marginalNDVI:mean(usable),usablePixels:usable.length,usableCoverage:Math.round(usable.length/ndvi.length*1000)/10};
}
export function featureRows(weeks:Week[],weather:WeatherPoint[],vegetation:VegetationPoint[],monthly:EarthEnginePoint[]=[]) {
  return weeks.map(w=>{
    // Retrospective features only. Unknown publication times mean these cannot be called point-in-time backtest inputs.
    const days=weather.filter(p=>p.date>=w.start&&p.date<=w.end);
    const temps=days.flatMap(p=>p.temperature===null?[]:[p.temperature]),rains=days.flatMap(p=>p.rainfall===null?[]:[p.rainfall]);
    const vi=vegetation.filter(p=>p.compositeEnd<=w.end&&p.ndvi!==null).at(-1);
    const s2=monthly.filter(p=>p.monthEnd<=w.end&&p.ndvi!==null&&p.coverage>=50).at(-1);
    return {week_end:w.end,price_inr_quintal:w.price,price_observations:w.observations,temperature_c:temps.length?temps.reduce((s,v)=>s+v,0)/temps.length:null,temperature_days:temps.length,rainfall_mm:rains.length===7?rains.reduce((s,v)=>s+v,0):null,rainfall_days:rains.length,ndvi:vi?.ndvi??null,ndvi_good_pixel_coverage:vi?.coverage??null,ndvi_composite_end:vi?.compositeEnd??null,ndvi_age_days:vi?Math.round((Date.parse(w.end)-Date.parse(vi.compositeEnd))/DAY):null,sentinel_monthly_ndvi:s2?.ndvi??null,sentinel_monthly_coverage:s2?.coverage??null,sentinel_month_end:s2?.monthEnd??null,sentinel_age_days:s2?Math.round((Date.parse(w.end)-Date.parse(s2.monthEnd))/DAY):null,publication_times_known:false};
  });
}
export function csvText(rows:Record<string,unknown>[]) {if(!rows.length)return '';const keys=Object.keys(rows[0]);const q=(value:unknown)=>{let s=String(value??'');if(typeof value==='string'&&/^[=+@\-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};return [keys,...rows.map(r=>keys.map(k=>r[k]))].map(r=>r.map(q).join(',')).join('\r\n');}
