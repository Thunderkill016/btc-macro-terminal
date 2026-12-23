import type { HybridOnchainResponse as Hybrid, CointimeUtxoPayload as Cohorts, InstitutionalOnchainFlowsResponse as Flows } from '../../infrastructure/api/institutionalQuantClient';
import { capDeltaProxy, cleanCoinDays, closedPrices, DAY, rollingMetrics, type CmDay } from '../../domain/quant/onchainDaily';
import { utcAge } from './observation';

export type History = Hybrid['history'];
type PriceDay = Pick<History[number], 'date' | 'price_usd'>;
export type CoinSeries = { history: History; prices: PriceDay[] };
export const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
export function dated(day: string | null | undefined, now: number, limit = Infinity) {
  const age = utcAge(day, now);
  return age != null && age >= 0 && age <= limit;
}

// Select each pair together. A later retrieval does not imply a newer observation.
export function mergeCohorts(hybrid: Hybrid | null, other: Cohorts | null, now: number) {
  const base = hybrid?.cointime_utxo;
  if (!hybrid || hybrid.mode !== 'live' || !other || !dated(other.fetchedAtUtc, now) ||
      !['bgeometrics_cointime_cdn','bgeometrics_cointime_hybrid'].includes(other.source)) return hybrid;
  if (!base || base.source === 'unavailable' || base.source === 'd1_cached_cointime') {
    return { ...hybrid, cointime_utxo: other };
  }
  const c = { ...base };
  function newer(day?: string | null, prior?: string | null) {
    return dated(day, now) && (!dated(prior, now) || day! > prior!);
  }
  if (positive(other.trueMarketMeanUtxoUsd) && newer(other.trueMarketMeanUtxoDate, c.trueMarketMeanUtxoDate)) {
    c.trueMarketMeanUtxoDate = other.trueMarketMeanUtxoDate;
    c.trueMarketMeanUtxoUsd = other.trueMarketMeanUtxoUsd;
    c.trueMarketMeanNowcastUsd = other.trueMarketMeanNowcastUsd;
    c.avivRatio = null;
  }
  if (positive(other.lthRealizedPriceUtxoUsd) && newer(other.lthRealizedPriceDate, c.lthRealizedPriceDate)) {
    c.lthRealizedPriceDate = other.lthRealizedPriceDate;
    c.lthRealizedPriceUtxoUsd = other.lthRealizedPriceUtxoUsd;
    c.lthIsLkg = other.lthIsLkg;
  }
  if (positive(other.sthRealizedPriceUtxoUsd) && newer(other.sthRealizedPriceDate, c.sthRealizedPriceDate)) {
    c.sthRealizedPriceDate = other.sthRealizedPriceDate;
    c.sthRealizedPriceUtxoUsd = other.sthRealizedPriceUtxoUsd;
    c.sthStale = other.sthStale;
    c.sthIsLkg = other.sthIsLkg;
  }
  if (positive(other.realizedPriceUtxoUsd) && newer(other.realizedPriceDate, c.realizedPriceDate)) {
    c.realizedPriceDate = other.realizedPriceDate;
    c.realizedPriceUtxoUsd = other.realizedPriceUtxoUsd;
    c.rpIsLkg = other.rpIsLkg;
  }
  if (other.supplyInProfitPct != null && other.supplyInProfitPct >= 0 && other.supplyInProfitPct <= 100 &&
      newer(other.supplyInProfitDate, c.supplyInProfitDate)) {
    c.supplyInProfitDate = other.supplyInProfitDate;
    c.supplyInProfitPct = other.supplyInProfitPct;
    c.supplyInProfitIsLkg = other.supplyInProfitIsLkg;
  }
  return { ...hybrid, cointime_utxo: c };
}

export function historyFromCm(raw: CmDay[], now: number): History {
  const days = cleanCoinDays(raw, now);
  const rolling = rollingMetrics(days);
  return days.slice(364).map((r, i) => {
    const w = rolling[i + 364];
    return {
      date: r.day, price_usd: r.px, market_cap_usd: r.mcap,
      realized_price_usd: r.splyCur ? r.rcap / r.splyCur : null,
      mvrv_zscore: w.z, nupl: 1 - r.rcap / r.mcap, puell_multiple: w.puell,
      realized_cap_b: r.rcap / 1e9, active_addresses: r.addr, exchange_netflow_btc: r.netflowBtc,
      sopr_proxy: capDeltaProxy(days[i + 363], r),
    };
  });
}

// Older Edge snapshots mixed SOPR series. Rebuild from the public daily fields, never relabel a legacy value.
export async function readCoinHistory(first: string, signal: AbortSignal) {
  const from = new Date(Date.parse(first) - 364 * DAY).toISOString().slice(0,10);
  const fields = 'CapMrktCurUSD,CapMVRVCur,PriceUSD,SplyCur,IssTotUSD,FlowInExUSD,FlowOutExUSD,FlowInExNtv,FlowOutExNtv,AdrActCnt';
  const url = 'https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&frequency=1d&page_size=10000&start_time=' + from + '&metrics=' + fields;
  const result = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]), credentials: 'omit' });
  if (!result.ok) throw Error('CM unavailable');
  const json = await result.json();
  if (!Array.isArray(json.data) || json.next_page_url) throw Error('Incomplete CM series');
  const now = Date.now();
  return {
    history: historyFromCm(json.data, now).filter(p => p.date >= first),
    prices: closedPrices(json.data, now).filter(p => p.date >= first),
  };
}

export function trailingDays<T extends { date: string }>(rows: T[], count: number) {
  const slice = rows.slice(-count);
  return slice.length === count && slice.every((r,i) => !i || Date.parse(r.date) - Date.parse(slice[i-1].date) === DAY)
    ? slice : [];
}

export function priceIndicators(history: PriceDay[], now: number) {
  const rows = history.filter(p => (utcAge(p.date, now) ?? -1) >= DAY);
  const last = rows[rows.length - 1];
  const close = positive(last?.price_usd) ? last.price_usd : null;
  function sma(n: number, skip = 0) {
    const window = trailingDays(skip ? rows.slice(0,-skip) : rows, n);
    if (!window.length || !window.every(p => positive(p.price_usd))) return null;
    return window.reduce((s,p) => s + p.price_usd!, 0) / n;
  }
  const ma200 = sma(200), fast = sma(111), slow = sma(350);
  const prevFast = sma(111,1), prevSlow = sma(350,1);
  const sunday = [...rows].reverse().find(p => new Date(p.date).getUTCDay() === 0);
  const weeks = rows.filter(p => sunday && p.date <= sunday.date && new Date(p.date).getUTCDay() === 0);
  let gain = 0, loss = 0, samples = 0;
  for (let i = 1; i < weeks.length; i++) {
    const a = weeks[i-1], b = weeks[i];
    if (Date.parse(b.date) - Date.parse(a.date) !== DAY*7 || !positive(a.price_usd) || !positive(b.price_usd)) {
      gain = loss = samples = 0;
      continue;
    }
    const diff = b.price_usd - a.price_usd;
    const k = samples < 14 ? 1 : 13 / 14;
    gain = gain*k + Math.max(0,diff)/14;
    loss = loss*k + Math.max(0,-diff)/14;
    samples++;
  }
  const rsi = samples >= 14 && gain + loss > 0 ? 100 * gain / (gain + loss) : null;
  return {
    day: last?.date, close, ma200, mayer: close && ma200 ? close / ma200 : null,
    week: sunday?.date, rsi, weeks: samples + 1,
    fast, slow: slow && slow * 2, pi: fast && slow ? fast / (2*slow) : null,
    crossed: fast && slow && prevFast && prevSlow ? fast >= 2*slow && prevFast < 2*prevSlow : null,
  };
}

export function alignFlows(raw: Flows | null, history: History, now: number) {
  if (!raw || !dated(raw.fetchedAtUtc, now) || !raw.stablecoinSsr || !raw.coinbasePremium) return null;
  const premium = raw.coinbasePremium;
  if (!Array.isArray(premium.hourly168) || !Array.isArray(raw.stablecoinSsr.history180d)) return null;
  const end = Math.floor(Date.parse(raw.fetchedAtUtc) / 3600000) * 3600000;
  const ts = (x: typeof premium.hourly168[number]) => Date.parse(x.tsIso);
  const bars = premium.source === 'unavailable' ? [] : premium.hourly168.filter(x => ts(x) < end && ts(x) >= end - 168*3600000 &&
    ts(x) % 3600000 === 0 && positive(x.coinbaseUsd) && positive(x.globalUsd) && Number.isFinite(x.premiumPct));
  const byHour = new Map<number, typeof bars[number] | null>();
  for (const bar of bars) byHour.set(ts(bar), byHour.has(ts(bar)) ? null : bar);
  const hourly168 = [...byHour.values()].filter((x): x is typeof bars[number] => x != null)
    .sort((a,b)=>ts(a)-ts(b)).map(x => ({
      ...x, spreadUsd: x.coinbaseUsd - x.globalUsd,
      premiumPct: 100*(x.coinbaseUsd / x.globalUsd - 1),
    }));
  const day = hourly168.filter(x => ts(x) >= end - 24*3600000);
  const mean = (xs: typeof bars) => xs.reduce((s,x)=>s+x.premiumPct,0)/xs.length;
  const last = hourly168[hourly168.length-1];
  const stable = raw.stablecoinSsr;
  const stableDays = new Map<string, typeof stable.history180d[number] | null>();
  for (const x of stable.history180d) {
    if (dated(x.date, now) && positive(x.billionsUsd)) stableDays.set(x.date, stableDays.has(x.date) ? null : x);
  }
  const history180d = [...stableDays.values()].filter((x): x is typeof stable.history180d[number] => !!x)
    .sort((a,b)=>a.date.localeCompare(b.date));
  const cap = stable.source === 'defillama_live' ? [...history].reverse().find(h => positive(h.market_cap_usd) && (utcAge(h.date,now) ?? -1) >= DAY && stableDays.get(h.date)) : undefined;
  const supply = cap && stableDays.get(cap.date);
  function growth(n: number) {
    if (!supply) return NaN;
    const prior = stableDays.get(new Date(Date.parse(supply.date) - n*DAY).toISOString().slice(0,10));
    return prior ? 100*(supply.billionsUsd/prior.billionsUsd-1) : NaN;
  }
  const ssr = cap && supply && stable.source === 'defillama_live' ? cap.market_cap_usd! / 1e9 / supply.billionsUsd : null;
  return {
    ...raw,
    coinbasePremium: { ...premium, hourly168,
      currentPct: last?.premiumPct ?? null, currentSpreadUsd: last?.spreadUsd ?? null,
      avg24hPct: day.length === 24 ? mean(day) : null,
      avg7dPct: hourly168.length === 168 ? mean(hourly168) : null,
      positiveHours24h: day.filter(x => x.premiumPct > 0).length, totalHours24h: day.length },
    stablecoinSsr: { ...stable, history180d, ssr, observedDateUtc: cap?.date ?? '',
      change7dPct: growth(7), change30dPct: growth(30), change90dPct: growth(90),
      btcMarketCapBillionsUsd: cap ? cap.market_cap_usd! / 1e9 : 0,
      totalSupplyBillionsUsd: supply?.billionsUsd ?? 0 },
  };
}
