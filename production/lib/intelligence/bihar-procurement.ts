// Public Bihar Cooperative Department report. Only administrative block aggregates are retained.
import { parse, type HTMLElement } from 'node-html-parser';

export const procurementSource = 'https://esahkari.bihar.gov.in/coop/MIS/Procurement/Report/ProgressRptToViewQTY.aspx';
const field = 'ctl00$ContentPlaceHolder1$';
const id = '#ctl00_ContentPlaceHolder1_';
const maxBytes = 600_000;
const pilots = { barbigha: 'Barbigha', shekhpura: 'Sheikhpura' } as const;
const district = 'SHEIKHPURA';
const headers = ['', 'No. Of Farmers', 'Paddy from Farmers (Qty in MT)', 'Paddy to Rice Mill (Qty in MT)',
  'Advance CMR From Rice Mill (Qty in MT)', 'To SFC CMR (Qty in MT)'];

export function indiaDate(at: Date) {
  return new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

function requireReport(condition: unknown): asserts condition {
  if (!condition) throw Error('Missing or inconsistent Bihar procurement report.');
}

function text(node: HTMLElement | undefined | null) {
  return node?.text.replace(/\s+/g, ' ').trim() ?? '';
}

function dateAt(page: HTMLElement, selector: string, expected: string) {
  const value = text(page.querySelector(id + selector));
  const m = /^(\d{2})\/(\d{2})\/(\d{4}) ([01]\d|2[0-3]):([0-5]\d):([0-5]\d)$/.exec(value);
  requireReport(m && [m[3], m[2], m[1]].join('-') === expected);
  return value;
}

function form(page: HTMLElement, seasonCode: string) {
  const params = new URLSearchParams();
  // Only the framework fields used by the public report form are submitted.
  for (const name of ['__VIEWSTATE', '__VIEWSTATEGENERATOR', '__VIEWSTATEENCRYPTED', '__EVENTVALIDATION']) {
    const input = page.querySelector('input[type="hidden"][name="' + name + '"]');
    if (input) params.set(name, input.getAttribute('value') ?? '');
  }
  requireReport(params.get('__VIEWSTATE'));
  params.set(field + 'ddlFinYear', seasonCode);
  return params;
}

function tableRows(page: HTMLElement, selector: string, leading: string[]) {
  const lines = page.querySelector(id + selector)?.querySelectorAll('tr');
  requireReport(lines && lines.length > 3);
  const rows = lines.map(tr => tr.querySelectorAll('td, th'));
  const columns = [...leading, ...Array.from({length: 5}, () => ['On Date', 'Till Date']).flat()];
  requireReport(JSON.stringify(rows[0].map(text)) === JSON.stringify(headers));
  requireReport(JSON.stringify(rows[1].map(text)) === JSON.stringify(columns));
  return rows.slice(2);
}

function quantity(s: string) {
  requireReport(/^\d{1,9}(?:\.\d{1,3})?$/.test(s));
  return Number(s);
}

function totals(row: HTMLElement[], start: number) {
  const todayMt = quantity(text(row[start])), seasonToDateMt = quantity(text(row[start + 1]));
  requireReport(todayMt <= seasonToDateMt);
  return {todayMt, seasonToDateMt};
}

export function parseDistrict(html: string, season: string, date: string) {
  const page = parse(html);
  dateAt(page, 'lblPrintDate', date);
  requireReport(text(page.querySelector(id + 'lblFYear')) === season);
  const rows = tableRows(page, 'gvData', ['Sl. No.', 'District', 'Total Selected Societies']);
  const matches = rows.filter(row => text(row[1]) === district);
  requireReport(matches.length === 1 && matches[0].length === 13);
  const href = matches[0][1].querySelector('a')?.getAttribute('href') ?? '';
  const match = /^javascript:__doPostBack\('(ctl00\$ContentPlaceHolder1\$gvData\$ctl\d+\$lnkDistrict)',''\)$/.exec(href);
  requireReport(match);
  return { page, event: match[1], quantities: totals(matches[0], 5) };
}

export function parseBlocks(html: string, season: string, date: string, districtTotals: ReturnType<typeof totals>) {
  const page = parse(html);
  const printedAt = dateAt(page, 'Label3', date);
  requireReport(text(page.querySelector(id + 'Label5')) === district && text(page.querySelector(id + 'Label15')) === season);
  const rows = tableRows(page, 'gvBlock', ['Sl. No.', 'Block', 'Total Selected PACS', 'Total Selected Vyapar Mandal']);
  const entries = rows.slice(0, -1);
  requireReport(entries.length > 1 && entries.every(row => row.length === 14));
  const byBlock = new Map(entries.map(row => [text(row[1]), totals(row, 6)]));
  requireReport(byBlock.size === entries.length);
  // Sum to kilograms before comparing the district's independent published totals.
  for (const key of ['todayMt','seasonToDateMt'] as const) {
    const summed = [...byBlock.values()].reduce((sum, t) => sum + Math.round(t[key] * 1000), 0);
    requireReport(summed === Math.round(districtTotals[key] * 1000));
  }
  const blocks = Object.entries(pilots).map(([pilotId, name]) => {
    const q = byBlock.get(name); requireReport(q);
    return {pilotId, name, ...q};
  });
  return {printedAt, blocks};
}

async function reportPage(request: typeof fetch, params?: URLSearchParams) {
  const response = await request(procurementSource, { method: params ? 'POST' : 'GET', body: params,
    redirect: 'manual', signal: AbortSignal.timeout(15_000), headers: { Accept: 'text/html' } });
  if (!response.ok || !response.body || !response.headers.get('content-type')?.toLowerCase().includes('text/html')) {
    await response.body?.cancel();
    throw Error('Public procurement report is unavailable.');
  }
  const reader = response.body.getReader(), parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) { await reader.cancel(); throw Error('Procurement page exceeds its size limit.'); }
      parts.push(value);
    }
  } finally {reader.releaseLock();}
  const bytes = new Uint8Array(size);
  let pos = 0; for (const part of parts) {bytes.set(part, pos); pos += part.length;}
  return bytes;
}

async function sha256(bytes: Uint8Array<ArrayBuffer>) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
}

export async function collectProcurement(request = fetch, now = new Date()) {
  const date = indiaDate(now);
  const startYear = Number(date.slice(0,4)) - (Number(date.slice(5,7)) < 10 ? 1 : 0);
  const season = startYear + '-' + (startYear + 1), code = season.slice(2,4) + season.slice(-2);
  const decode = new TextDecoder('utf-8');
  const first = parse(decode.decode(await reportPage(request)));
  requireReport(text(first.querySelector(id + 'ddlFinYear option[value="' + code + '"]')) === season);
  const show = form(first, code); show.set(field + 'btnView','View');
  const ds = await reportPage(request, show);
  const summary = parseDistrict(decode.decode(ds), season, date);
  const drill = form(summary.page, code);
  drill.set('__EVENTTARGET', summary.event); drill.set('__EVENTARGUMENT', '');
  const bs = await reportPage(request, drill);
  const {printedAt, blocks} = parseBlocks(decode.decode(bs), season, date, summary.quantities);
  return {date, season, district, printedAtLocal: printedAt, fetchedAt: new Date().toISOString(),
    source: procurementSource, measure: 'Paddy purchased from farmers by PACS and Vyapar Mandals', unit: 'metric tonnes',
    districtPageSha256: await sha256(ds), blockPageSha256: await sha256(bs), districtTotals: summary.quantities, blocks};
}
