import { issuedBeforeTarget } from '../src/domain/quant/ledgerMaturity';
import { cyclePriceState, DAY } from '../src/features/overview/cycleSignals';

type CycleEntry = {
  dateUtc: string; timestampUtc: string; createdAt?: number; modelVerHash: string;
  currentPrice: number; confluenceScore: number; hashVerified?: boolean;
};

// Preflight only. Hash verification and target maturity alone do not establish a
// six-pillar vintage, a comparable venue or a forecast probability.
export function eligibleLedgerPairs(entries: CycleEntry[], h: number, now: number) {
  const map = new Map<string, CycleEntry | null>();
  for (const entry of entries) map.set(entry.dateUtc, map.has(entry.dateUtc) ? null : entry);
  const stamp = (row: CycleEntry) => ({
    date_utc: row.dateUtc, timestamp_utc: row.timestampUtc, created_at: row.createdAt,
  });
  const valid = (row: CycleEntry | null | undefined): row is CycleEntry => !!row &&
    row.hashVerified === true && !!row.modelVerHash && Number.isFinite(row.currentPrice) && row.currentPrice > 0;
  let eligible = 0;
  for (const entry of map.values()) {
    if (!valid(entry) || !Number.isFinite(entry.confluenceScore) ||
        entry.confluenceScore < 0 || entry.confluenceScore > 100) continue;
    const due = Date.parse(entry.timestampUtc) + h * DAY;
    if (!Number.isFinite(due) || due > now) continue;
    const target = map.get(new Date(due).toISOString().slice(0,10));
    if (valid(target) && target.modelVerHash === entry.modelVerHash &&
        issuedBeforeTarget(stamp(entry), stamp(target), now, h)) eligible++;
  }
  return eligible;
}

export type Day = { date: string; open: number; close: number; mvrv?: number | null };
type Observation = Day & { state: string; discounted: boolean; belowWeekly: boolean };
type Result = Observation & { up: boolean; ret: number; drawdown: number; entry: number; dca: number };
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const round = (x: number) => Number(x.toFixed(4));

export function features(rows: Day[]): (Observation | null)[] {
  const closes = rows.map(d => d.close);
  const weekly: number[] = [];
  return rows.map((row, i) => {
    const ms = Date.parse(row.date);
    if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== row.date ||
        (i > 0 && ms - Date.parse(rows[i-1].date) !== DAY) ||
        ![row.open, row.close].every(v => Number.isFinite(v) && v > 0)) {
      throw new Error('Invalid or non-consecutive daily archive at ' + row.date);
    }
    // Last 200 complete Monday-Sunday weeks within the same venue.
    if (new Date(ms).getUTCDay() === 0 && i >= 6) weekly.push(row.close);
    const signal = cyclePriceState(closes, i);
    if (!signal || weekly.length < 200) return null;
    return { ...row, state: signal.state, discounted: signal.basisGap < 0, belowWeekly: row.close < mean(weekly.slice(-200)) };
  });
}

// Decisions are made after the UTC close t. Returns and drawdowns use t..t+h.
// Simulations start at the next open, with the same total USD and final liquidation.
export function outcome(rows: readonly Day[], t: number, h: number) {
  if (!Number.isInteger(h) || h <= 0 || t < 0 || t + h >= rows.length) return null;
  const start = rows[t].close, end = rows[t+h].close;
  let peak = start, drawdown = 0, units = 0;
  for (let j = t + 1; j <= t + h; j++) {
    peak = Math.max(peak, rows[j].close);
    drawdown = Math.min(drawdown, rows[j].close / peak - 1);
    units += (1 / h) / rows[j].open;
  }
  return { up: end > start, ret: 100 * (end / start - 1), drawdown: 100 * drawdown,
    entry: end / rows[t+1].open, dca: end * units };
}

function describe(sample: Result[], horizon: number) {
  if (!sample.length) return null;
  const gains = sample.map(r => r.ret).sort((a, b) => a-b);
  const mid = Math.floor(gains.length / 2);
  let until = -Infinity, disjoint = 0;
  for (const row of sample) {
    const issued = Date.parse(row.date);
    if (issued >= until) { disjoint++; until = issued + horizon * DAY; }
  }
  // 10 bps on each buy and sale is a sensitivity scenario, not an observed fee.
  const net = (key: 'entry' | 'dca') => round(100 * (mean(sample.map(r => r[key] * 0.999 ** 2)) - 1));
  const wins = sample.filter(r => r.up).length;
  return { n: sample.length, wins, disjoint, positivePct: round(100 * wins / sample.length),
    medianPct: round((gains[mid] + gains[Math.floor((gains.length-1)/2)]) / 2),
    worstDrawdownPct: round(Math.min(...sample.map(r => r.drawdown))),
    singleNetPct: net('entry'), dailyNetPct: net('dca') };
}

// Expanding empirical frequencies. No live model or score is converted into a probability.
export function forecastOrigins(rows: Result[], h: number, useMvrv: boolean) {
  const groups: Record<string, [number, number]> = Object.create(null);
  const keys = (r: Result) => ['all', 'trend-' + r.state, 'weekly-' + r.belowWeekly, 'discount-' + r.discounted,
    ...(useMvrv ? ['mv-' + (r.mvrv! < 1)] : [])];
  let next = 0;
  const forecasts = [];
  for (let i = 0; i < rows.length; i++) {
    // Labels must be available strictly before t. All origins are consecutive UTC days.
    while (next + h < i) {
      const known = rows[next++];
      for (const k of keys(known)) {
        const group = groups[k] ??= [0, 0];
        group[0] += Number(known.up);
        group[1]++;
      }
    }
    if (next < 365) continue;
    const probabilities = keys(rows[i]).map(k => {
      const [positive, n] = groups[k] ?? groups.all;
      return positive / n;
    });
    forecasts.push({ date: rows[i].date, lastLabel: rows[next - 1 + h].date,
      probabilities, y: Number(rows[i].up) });
  }
  return forecasts;
}

function compare(sample: Result[], h: number, useMvrv: boolean) {
  const f = forecastOrigins(sample, h, useMvrv);
  if (!f.length) return null;
  const losses = f[0].probabilities.map((_, k) => mean(f.map(row => (row.probabilities[k] - row.y) ** 2)));
  const skill = (k: number) => losses[0] > 0 ? round(1 - losses[k] / losses[0]) : null;
  return { n: f.length, first: f[0].date, last: f[f.length - 1].date,
    disjoint: Math.ceil(f.length / h), baselineBrier: round(losses[0]), trendBrier: round(losses[1]),
    trendSkill: skill(1), weeklySkill: skill(2), discountSkill: skill(3), discountBrier: round(losses[3]),
    ...(useMvrv ? { mvrvSkill: skill(4) } : {}) };
}

export function cycleAudit(rows: Day[], useMvrv = false) {
  const states = features(rows);
  const start = states.findIndex(row => !!row);
  if (start < 0) throw new Error('No complete 200-week window');
  if (useMvrv && states.slice(start).some(s => !s || !Number.isFinite(s.mvrv) || !(s.mvrv! > 0))) {
    throw new Error('Incomplete MVRV comparator on common origins');
  }
  return [30, 90, 180, 365].map(h => {
    const sample: Result[] = [];
    for (let i = start; i + h < rows.length; i++) {
      sample.push({ ...states[i]!, ...outcome(rows, i, h)! });
    }
    if (!sample.length) throw new Error('No mature origins');
    return { h, first: sample[0].date, last: sample[sample.length - 1].date,
      all: describe(sample, h), reclaim: describe(sample.filter(r => r.state === 'reclaim'), h),
      discount: describe(sample.filter(r => r.discounted), h),
      forecast: compare(sample, h, useMvrv) };
  });
}
