import archive from '../../data/pilot-prices.json' with {type:'json'};
import { dateISO } from './domain.ts';
import type { DailyPrice, PriceArchiveInfo, Region } from './types.ts';

type SavedSeries = typeof archive.regions.barbigha;
export function pilotPriceArchive(region:Region):{rows:DailyPrice[];info:PriceArchiveInfo}|null {
  const series=(archive.regions as Record<string,SavedSeries>)[region.id];
  if(!series||series.market!==region.name||series.district!==region.district||series.commodity!==region.commodity||series.variety!==region.variety)return null;
  const seen=new Set<string>();
  const rows=series.records.map(record=>{
    const date=dateISO(record.date);
    if(record.issues.length||record.state!=='Bihar'||record.market!==series.market||record.district!==series.district||record.commodity!==series.commodity||record.variety!==series.variety||record.grade!==series.grade||record.unit!=='INR/quintal'||seen.has(date)||![record.min_price,record.modal_price,record.max_price].every(p=>Number.isFinite(p)&&p>0&&p<=100000)||record.min_price>record.modal_price||record.modal_price>record.max_price)throw Error('Bundled government price history failed validation.');
    seen.add(date);
    return {date,price:record.modal_price,source:`${archive.sourceUrl} · ${series.market} · ${series.variety} · ${series.grade} · INR/quintal (DMI standard) · source SHA256 ${record.source_file_sha256} · record ${record.source_record_index}`};
  }).sort((a,b)=>a.date.localeCompare(b.date));
  return {rows,info:{sourceUrl:archive.sourceUrl,unitBasis:archive.unitBasis,grade:series.grade,rows:rows.length,firstDate:rows[0].date,lastDate:rows.at(-1)!.date}};
}
