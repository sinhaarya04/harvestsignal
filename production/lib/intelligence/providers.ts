import { z } from 'zod';
import type { Region } from './types';

async function getJSON(url:string, init:RequestInit={}) {
  for(let attempt=0;attempt<3;attempt++){
    try{const response=await fetch(url,{...init,headers:{Accept:'application/json',...init.headers},signal:AbortSignal.timeout(45000)});
      if(!response.ok){if(attempt<2&&(response.status===429||response.status>=500))continue;throw new Error(`Upstream service returned HTTP ${response.status}. Try again later.`);}return await response.json();
    }catch(e){if(attempt===2)throw e;}
  }
  throw Error('The upstream provider did not respond.');
}
const ogd=z.object({records:z.array(z.record(z.string())),total:z.union([z.number(),z.string()]).optional()});
export async function fetchMarket(region:Region,key:string) {
  if(!key)throw new Error('A data.gov.in API key is needed. You can import historical prices from CSV now.');
  const records:Record<string,string>[]=[];
  for(let offset=0;offset<5000;offset+=1000){
    const params=new URLSearchParams({api_key:key,format:'json',offset:String(offset),limit:'1000','filters[state]':'Bihar','filters[market]':region.name,'filters[commodity]':region.commodity,'filters[variety]':region.variety});
    const data=ogd.parse(await getJSON(`https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070?${params}`));records.push(...data.records);
    if(data.records.length<1000||records.length>=Number(data.total??Infinity))break;
    if(offset===4000)throw new Error('The current feed exceeds the import limit. Narrow the market/variety selection.');
  }
  // Keys never appear in saved provenance, logs, or browser responses.
  return records.filter(r=>r.state==='Bihar'&&r.market.toLowerCase()===region.name.toLowerCase()&&r.commodity===region.commodity&&r.variety.toLowerCase()===region.variety.toLowerCase());
}
