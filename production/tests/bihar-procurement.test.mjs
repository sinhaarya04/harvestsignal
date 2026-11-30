import { test } from 'node:test';
import assert from 'node:assert/strict';
import {collectProcurement, indiaDate, procurementSource} from '../lib/intelligence/bihar-procurement.ts';

const prefix = 'ctl00_ContentPlaceHolder1_';
const hidden = '<input type="hidden" name="__VIEWSTATE" value="public-state">';
const span = (suffix, value) => '<span id="'+prefix+suffix+'">'+value+'</span>';
const row = items => '<tr>'+items.map(x=>'<td>'+x+'</td>').join('')+'</tr>';
const groups = ['', 'No. Of Farmers', 'Paddy from Farmers (Qty in MT)', 'Paddy to Rice Mill (Qty in MT)',
  'Advance CMR From Rice Mill (Qty in MT)', 'To SFC CMR (Qty in MT)'];
const table = (name, fixed, rows) => '<table id="'+prefix+name+'">'+row(groups)+
  row([...fixed,...Array.from({length:5},()=>['On Date','Till Date']).flat()])+rows.map(row).join('')+'</table>';
const link = '<a href="javascript:__doPostBack(\'ctl00$ContentPlaceHolder1$gvData$ctl34$lnkDistrict\',\'\')">SHEIKHPURA</a>';
const pages = [
  hidden+'<select id="'+prefix+'ddlFinYear"><option value="2627">2026-2027</option></select>',
  hidden+span('lblFYear','2026-2027')+span('lblPrintDate','30/11/2026 19:30:00')+
    table('gvData',['Sl. No.','District','Total Selected Societies'],[['32',link,42,7,27,'53.1','144.5',0,0,0,0,0,0],['Total']]),
  span('Label15','2026-2027')+span('Label5','SHEIKHPURA')+span('Label3','30/11/2026 19:30:01')+
    table('gvBlock',['Sl. No.','Block','Total Selected PACS','Total Selected Vyapar Mandal'],
      [[1,'Barbigha',7,1,2,9,'20.100','69.300',0,0,0,0,0,0],[2,'Sheikhpura',13,1,4,13,'33.000','75.200',0,0,0,0,0,0],['Total']])
];
const at = new Date('2026-11-30T14:00:02Z');
function simulate(source) {
  let i=0;
  return collectProcurement(async (url,options) => {
    assert.equal(url,procurementSource); assert.equal(options.redirect,'manual');
    assert.equal(options.method,i===0?'GET':'POST');
    if(i>0) assert.equal(options.body.get('__VIEWSTATE'),'public-state');
    if(i===1) assert.equal(options.body.get('ctl00$ContentPlaceHolder1$ddlFinYear'),'2627');
    if(i===2) assert.equal(options.body.get('__EVENTTARGET'),'ctl00$ContentPlaceHolder1$gvData$ctl34$lnkDistrict');
    return new Response(source[i++],{headers:{'content-type':'text/html'}});
  },at);
}
test('public procurement report yields dated, volume-only block snapshots and source digests',async()=>{
  const r=await simulate(pages);
  assert.equal(r.date,'2026-11-30');assert.equal(r.blocks[0].todayMt,20.1);
  assert.equal(r.blocks[1].seasonToDateMt,75.2);assert.equal(r.districtTotals.todayMt,53.1);
  assert.match(r.blockPageSha256,/^[a-f0-9]{64}$/);
  assert.equal(indiaDate(new Date('2026-11-30T18:31:00Z')),'2026-12-01');
});
test('rejects stale dates, changed units, incorrect district, duplicate blocks and inconsistent totals',async()=>{
  for(const [from,to] of [['30/11/2026','29/11/2026'],['Qty in MT','Qty in quintals'],
      ['SHEIKHPURA','PATNA'],['Barbigha','Sheikhpura'],['20.100','90.000']]){
    await assert.rejects(simulate([pages[0],pages[1],pages[2].replace(from,to)]),/inconsistent/);
  }
});
