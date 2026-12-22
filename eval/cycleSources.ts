// Parsers for snapshots in the private research cache. Reject changed units/schema
// and duplicates rather than coalescing a revised observation with another day.
import { DAY } from '../src/features/overview/cycleSignals';

export const iso = (ms: number) => new Date(ms).toISOString().slice(0,10);
export type Release = { published: string; period: string; yoy: number };
type Source = 'price' | 'true_market_mean' | 'realized_price' | 'fear' | 'miners' | 'profit_loss';
export type Daily = Map<string, number>;

function put(out: Daily, ms: number, raw: unknown, kind: Source) {
  const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  if (!Number.isSafeInteger(ms) || ms % DAY || typeof n !== 'number' || !Number.isFinite(n) ||
      ((kind === 'fear' || kind === 'profit_loss') ? (n < 0 || n > 100) : n <= 0)) {
    throw Error('Invalid UTC observation: ' + kind);
  }
  const date = iso(ms);
  if (out.has(date)) throw Error('Duplicate ' + kind + ' date ' + date);
  out.set(date, n);
}

export function parseDaily(kind: Source, body: unknown, field?: 'IssTotUSD'|'HashRate') {
  const out: Daily = new Map();
  const doc = body as { data?: Record<string, unknown>[]; next_page_token?: unknown };
  if (kind === 'price' || kind === 'miners' || kind === 'fear') {
    if (!Array.isArray(doc?.data) || doc.next_page_token) throw Error('Incomplete ' + kind);
    for (const row of doc.data) {
      if (kind === 'fear') {
        if (typeof row.timestamp !== 'string' || !/^\d{10}$/.test(row.timestamp)) throw Error('Invalid fear timestamp');
        put(out, Number(row.timestamp) * 1000, row.value, kind);
      } else {
        if (row.asset !== 'btc' || typeof row.time !== 'string' || !row.time.endsWith('Z')) throw Error('Wrong asset or time');
        const ms = Date.parse(row.time);
        if (!Number.isFinite(ms) || iso(ms) !== row.time.slice(0,10)) throw Error('Invalid date');
        put(out, ms, row[field ?? 'PriceUSD'], kind);
      }
    }
  } else {
    if (!Array.isArray(body)) throw Error('Expected time/value pairs');
    for (const pair of body) {
      if (!Array.isArray(pair) || pair.length !== 2) throw Error('Bad on-chain observation');
      put(out, pair[0], pair[1], kind);
    }
  }
  if (!out.size) throw Error('Empty ' + kind);
  return out;
}

export function releaseDates(list: { Months: { Dates: string[] }[] }[]) {
  const releases = list.flatMap(year => year.Months.map(month =>
    month.Dates.map(d=>d.slice(0,8)).sort().at(-1)!))
    .filter(d => /^\d{8}$/.test(d) && d >= '20180101' && d <= '20261031').sort();
  if (releases.length !== 106 || releases.some((d,i) => {
    const month = new Date(Date.UTC(2018, i, 1)).toISOString().slice(0,7).replace('-','');
    return !d.startsWith(month);
  })) throw Error('Expected final H.6 release for each month 2018-01 through 2026-10');
  return releases;
}

export function parseH6(day: string, html: string): Release {
  const title = html.match(/Release Date: ([A-Za-z]+ \d+, \d{4})/i)?.[1];
  const published = iso(Date.parse(title + ' 00:00:00 GMT'));
  const table = html.match(/<table[^>]*id="t1tg1"[\s\S]*?<\/table>/i)?.[0];
  if (published.replaceAll('-', '') !== day || !table ||
      !/id="t1tg1a2"[^>]*>Seasonally adjusted/i.test(table) ||
      !/id="t1tg1b2"[^>]*headers="t1tg1a2"[^>]*>M2\b/.test(table)) {
    throw Error('Unexpected Table 1, seasonally adjusted M2, in ' + day);
  }
  const values: Daily = new Map();
  for (const row of table.match(/<tr\b[\s\S]*?<\/tr>/gi) ?? []) {
    const period = row.replace(/<\/?strong>/gi, '').replace(/>\s+/g, '>').match(/<th[^>]*>([a-zA-Z]+)\.? (\d{4})<\/th>/);
    if (!period) continue;
    const month = 'JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(period[1].slice(0,3));
    const date = iso(Date.UTC(+period[2], month / 3, 1));
    const cell = row.match(/<td[^>]*headers="t1tg1a2 t1tg1b2 t1tg1r\d+"[^>]*>\s*([\d,.]+)\s*<\/td>/);
    const n = Number(cell?.[1].replaceAll(',', ''));
    if (month < 0 || month % 3 || !(n > 0) || !Number.isFinite(n) || values.has(date)) throw Error('Invalid M2 in ' + day);
    values.set(date, n);
  }
  const previousMonth = (back: number) => iso(Date.UTC(+day.slice(0,4), +day.slice(4,6) - 1 - back, 1));
  const period = previousMonth(1);
  const recent = values.get(period), prior = values.get(previousMonth(13));
  if (!recent || !prior) throw Error('Missing year-over-year pair in ' + day);
  return { published, period, yoy: Number((100 * (recent / prior - 1)).toFixed(2)) };
}
