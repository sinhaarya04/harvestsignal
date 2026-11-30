import { ACTIVE_REGION_IDS, REGION_IDS } from '../lib/intelligence/domain.ts';
// Loopback only. Hosted backfills use the owner-private Research lab interface.
const base=process.env.HARVEST_TEST_URL??'http://127.0.0.1:5180';
if(!['localhost','127.0.0.1'].includes(new URL(base).hostname))throw Error('Use the private app UI for hosted backfills.');
const start=Number(process.argv[2]??2021),end=new Date().getUTCFullYear();
if(!Number.isInteger(start)||start<2016||start>end)throw Error('Start year must be between 2016 and the current year.');
const selected=process.argv[3]?.split(',')??ACTIVE_REGION_IDS;
if(selected.some(r=>!REGION_IDS.includes(r)))throw Error('Unknown study area.');
for(const region of selected)for(let year=start;year<=end;year++)for(const provider of ['weather','vegetation']){
 let cursor;do{
  let response,data;
  for(let attempt=0;attempt<3;attempt++){
   try{response=await fetch(`${base}/api/research`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'backfill',region,provider,year,cursor})});data=await response.json();break;}
   catch(error){if(attempt===2)throw error;console.log(region,year,provider,'preview connection interrupted; resuming the batch.');}
  }
  if(!response.ok)throw Error(`${region} ${year} ${provider}: ${data.error}`);
  console.log(region,year,provider,data.count,'saved',data.nextCursor??'complete');cursor=data.nextCursor??undefined;
 }while(cursor);
}
