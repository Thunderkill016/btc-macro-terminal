// One UTC day per observation. An incomplete window has no estimate.
export const DAY = 86_400_000;
export type CmDay = { time?: string } & Record<string, string | null | undefined>;

export function cleanCoinDays(data: CmDay[], now: number) {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  const rows = data.flatMap(r => {
    const day = r?.time?.slice(0, 10);
    const time = day && Date.parse(day);
    if (!day || !time || !Number.isFinite(time) || new Date(time).toISOString().slice(0,10) !== day ||
        Date.parse(r.time!) !== time || time + DAY > now) return [];
    if (seen.has(day)) duplicates.add(day);
    seen.add(day);
    const number = (name: string, allowZero = false) => {
      const s = r[name];
      const n = s?.trim() ? Number(s) : NaN;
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
  return rows.filter(r => !duplicates.has(r.day)).sort((a, b) => a.ms - b.ms);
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
