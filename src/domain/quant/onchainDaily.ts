// One UTC day per observation. An incomplete window has no estimate.
export const DAY = 86_400_000;
export type CmDay = { time?: string } & Record<string, string | null | undefined>;

function uniqueClosedDays(data: CmDay[], now: number) {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  const rows = data.flatMap(r => {
    if (typeof r?.time !== 'string') return [];
    const day = r.time.slice(0, 10);
    const time = day && Date.parse(day);
    if (!day || !time || !Number.isFinite(time) || new Date(time).toISOString().slice(0,10) !== day ||
        Date.parse(r.time!) !== time || time + DAY > now) return [];
    if (seen.has(day)) duplicates.add(day);
    seen.add(day);
    return [{ r, time, day }];
  });
  return rows.filter(x => !duplicates.has(x.day)).sort((a,b) => a.time - b.time);
}

// The provider can publish PriceUSD before the valuation and flow fields settle.
export function closedPrices(data: CmDay[], now: number) {
  return uniqueClosedDays(data, now).flatMap(({r,day}) => {
    const price = typeof r.PriceUSD === 'string' ? Number(r.PriceUSD) : NaN;
    return price > 0 && Number.isFinite(price) ? [{date:day, price_usd:price}] : [];
  });
}

export function cleanCoinDays(data: CmDay[], now: number) {
  return uniqueClosedDays(data, now).flatMap(({r,time,day}) => {
    const number = (name: string, allowZero = false) => {
      const s = r[name];
      const n = typeof s === 'string' && s.trim() ? Number(s) : NaN;
      return Number.isFinite(n) && (n > 0 || (allowZero && n === 0)) ? n : null;
    };
    const mcap = number('CapMrktCurUSD');
    const mvrv = number('CapMVRVCur');
    if (!mcap || !mvrv) return [];
    const rcap = mcap / mvrv;
    if (!Number.isFinite(rcap) || rcap <= 0) return [];
    const splyEx = number('SplyExNtv', true), splyCur = number('SplyCur');
    const inflow = number('FlowInExNtv', true), outflow = number('FlowOutExNtv', true);
    return [{
      time: r.time!, day, ms: time, mcap, rcap, splyCur, splyEx,
      px: number('PriceUSD'), addr: number('AdrActCnt', true),
      issBtc: number('IssTotNtv'), issUsd: number('IssTotUSD'), feeBtc: number('FeeTotNtv', true),
      flowInUsd: number('FlowInExUSD', true), flowOutUsd: number('FlowOutExUSD', true),
      netflowBtc: inflow != null && outflow != null ? inflow - outflow : null,
      offExSupplyPct: splyCur && splyEx != null && splyEx <= splyCur ? 100 * (1 - splyEx / splyCur) : null,
    }];
  });
}

export function rollingMetrics(rows: ReturnType<typeof cleanCoinDays>) {
  return rows.map((r, i) => {
    if (i < 364 || r.ms - rows[i - 364].ms !== 364 * DAY) return { z: null, puell: null };
    // Welford's sample deviation, using only the 365 days ending on this row.
    let mean = 0, sumSq = 0, issued = 0;
    for (let j = i - 364; j <= i; j++) {
      const x = rows[j];
      const delta = x.mcap - mean;
      mean += delta / (j - i + 365);
      sumSq += delta * (x.mcap - mean);
      issued += x.issUsd ?? NaN;
    }
    const sigma = Math.sqrt(sumSq / 364);
    return {
      z: sigma > 0 ? (r.mcap - r.rcap) / sigma : null,
      puell: r.issUsd && issued > 0 ? r.issUsd / (issued / 365) : null,
    };
  });
}

interface CapDay {
  time: string;
  rcap: number | null;
  flowInUsd: number | null;
  flowOutUsd: number | null;
  issUsd: number | null;
}

// Legacy dimensionless turnover proxy. This is not a spent-output measurement.
export function capDeltaProxy(prev: CapDay, row: CapDay): number | null {
  const { flowInUsd: input, flowOutUsd: output, issUsd, rcap } = row;
  if (Date.parse(row.time) - Date.parse(prev.time) !== 86_400_000 ||
      prev.rcap == null || rcap == null || rcap <= 0 || prev.rcap <= 0 ||
      input == null || output == null || issUsd == null ||
      input < 0 || output < 0 || issUsd <= 0 ||
      ![prev.rcap, rcap, input, output, issUsd].every(Number.isFinite)) return null;
  const turnover = input + output + 8 * issUsd;
  const delta = (rcap - prev.rcap) / Math.max(2e9, 10 * turnover);
  return Number((1 + Math.max(-0.025, Math.min(0.035, delta))).toFixed(4));
}
