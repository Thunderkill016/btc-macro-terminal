/**
 * ==============================================================================
 * v5.2 — Institutional On-Chain Flows Service ($0/month, <= 3 outbound sockets)
 * ==============================================================================
 * Aggregates 100% authentic free public institutional capital flow telemetry:
 *  1. Hourly Coinbase Premium Index (168H / 7D):
 *     Coinbase BTC-USD vs Binance Vision / OKX BTC-USDT hourly spot closes.
 *     Positive premium signals US institutional / ETF spot demand; discount signals US distribution.
 *  2. Global Stablecoin Supply Ratio (SSR) & 180D Dry Powder History:
 *     DefiLlama keyless global stablecoin supply vs live Bitcoin circulating market cap.
 */

import { fetchLiveStablecoinLiquidity, type LiveStablecoinLiquiditySnapshot } from './stablecoinLiquidityService';

export interface HourlyPremiumPoint {
  tsIso: string;
  coinbaseUsd: number;
  globalUsd: number;
  spreadUsd: number;
  premiumPct: number;
}

export interface CoinbasePremiumSummary {
  source:
    | 'coinbase_vs_bitget'
    | 'coinbase_vs_gate'
    | 'coinbase_vs_binance_vision'
    | 'coinbase_vs_okx'
    | 'coinbase_vs_kucoin'
    | 'kraken_usd_vs_global'
    | 'bitstamp_usd_vs_global'
    | 'unavailable';
  benchmarkVenue: string;
  diag?: string;
  currentPct: number | null;
  currentSpreadUsd: number | null;
  avg24hPct: number | null;
  avg7dPct: number | null;
  positiveHours24h: number;
  totalHours24h: number;
  regime: 'US_INSTITUTIONAL_BID' | 'NEUTRAL' | 'US_SPOT_DISCOUNT';
  hourly168: HourlyPremiumPoint[];
}

export interface StablecoinSsrSummary {
  source: LiveStablecoinLiquiditySnapshot['source'];
  observedDateUtc: string;
  totalSupplyBillionsUsd: number;
  btcMarketCapBillionsUsd: number;
  ssr: number | null;
  change7dPct: number;
  change30dPct: number;
  change90dPct: number;
  regime: LiveStablecoinLiquiditySnapshot['regime'];
  dryPowderVerdict: 'HIGH_DRY_POWDER' | 'BALANCED' | 'STRETCHED';
  history180d: Array<{ date: string; billionsUsd: number }>;
}

export interface InstitutionalOnchainFlowsResponse {
  asset: 'BTC/USD';
  spotPriceUsd: number;
  fetchedAtUtc: string;
  coinbasePremium: CoinbasePremiumSummary;
  stablecoinSsr: StablecoinSsrSummary;
}

const APPROX_CIRCULATING_BTC = 19_960_000;

async function fetchJsonSafe<T>(url: string, timeoutMs = 5500): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'BTCMacroTerminal-Edge/5.5',
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function parseKrakenHourlyOhlc(raw: unknown): Map<number, number> {
  const out = new Map<number, number>();
  const result = (raw as { result?: Record<string, unknown> } | null)?.result;
  if (!result || typeof result !== 'object') return out;
  const series = Array.isArray(result.XXBTZUSD)
    ? result.XXBTZUSD
    : Object.entries(result).find(([k, v]) => k !== 'last' && Array.isArray(v))?.[1];
  if (!Array.isArray(series)) return out;
  for (const row of series) {
    if (!Array.isArray(row)) continue;
    const hr = Math.floor(Number(row[0]) / 3600) * 3600;
    const close = Number(row[4]);
    if (Number.isFinite(hr) && hr > 1_600_000_000 && Number.isFinite(close) && close > 1000) {
      out.set(hr, close);
    }
  }
  return out;
}

export function parseBitstampHourlyOhlc(raw: unknown): Map<number, number> {
  const out = new Map<number, number>();
  const ohlc = (raw as { data?: { ohlc?: Array<{ timestamp?: string | number; close?: string | number }> } } | null)?.data?.ohlc;
  if (!Array.isArray(ohlc)) return out;
  for (const item of ohlc) {
    const hr = Math.floor(Number(item?.timestamp) / 3600) * 3600;
    const close = Number(item?.close);
    if (Number.isFinite(hr) && hr > 1_600_000_000 && Number.isFinite(close) && close > 1000) {
      out.set(hr, close);
    }
  }
  return out;
}

function parseHourlyArrayCandles(
  rows: unknown,
  tsDivisorSec: number,
  closeIndex: number
): Map<number, number> {
  const out = new Map<number, number>();
  if (!Array.isArray(rows)) return out;
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const hr = Math.floor(Number(row[0]) / tsDivisorSec) * 3600;
    const close = Number(row[closeIndex]);
    if (Number.isFinite(hr) && hr > 1_600_000_000 && Number.isFinite(close) && close > 1000) {
      out.set(hr, close);
    }
  }
  return out;
}

export function parseBitgetHourlyCandles(raw: unknown): Map<number, number> {
  const rows = (raw as { data?: unknown[] } | null)?.data;
  return parseHourlyArrayCandles(rows, 3_600_000, 4);
}

export function parseGateHourlyCandles(raw: unknown): Map<number, number> {
  // Gate.io v4 candlesticks: [tsSec, quoteVol, close, high, low, open, baseVol, windowClosed]
  return parseHourlyArrayCandles(raw, 3600, 2);
}

export function parseKucoinHourlyCandles(raw: unknown): Map<number, number> {
  // KuCoin v1 candles: { data: [[tsSec, open, close, high, low, vol, turnover], ...] }
  const rows = (raw as { data?: unknown[] } | null)?.data;
  return parseHourlyArrayCandles(rows, 3600, 2);
}

/**
 * Pure deterministic alignment of hourly Coinbase BTC-USD closes vs Global BTC-USDT closes.
 */
export function computeCoinbasePremiumSeries(
  coinbaseByHourSec: Map<number, number>,
  globalByHourSec: Map<number, number>,
  source: CoinbasePremiumSummary['source'],
  benchmarkVenue: string
): CoinbasePremiumSummary {
  const matchedHours: number[] = [];
  for (const hr of coinbaseByHourSec.keys()) {
    if (globalByHourSec.has(hr)) {
      matchedHours.push(hr);
    }
  }
  matchedHours.sort((a, b) => a - b);
  const recentHours = matchedHours.slice(-168);

  const hourly168: HourlyPremiumPoint[] = [];
  for (const hr of recentHours) {
    const cb = coinbaseByHourSec.get(hr)!;
    const gl = globalByHourSec.get(hr)!;
    if (cb > 1000 && gl > 1000) {
      const spreadUsd = Number((cb - gl).toFixed(2));
      const premiumPct = Number((((cb - gl) / gl) * 100).toFixed(4));
      hourly168.push({
        tsIso: new Date(hr * 1000).toISOString(),
        coinbaseUsd: Number(cb.toFixed(2)),
        globalUsd: Number(gl.toFixed(2)),
        spreadUsd,
        premiumPct,
      });
    }
  }

  if (hourly168.length === 0) {
    return {
      source: 'unavailable',
      benchmarkVenue,
      currentPct: null,
      currentSpreadUsd: null,
      avg24hPct: null,
      avg7dPct: null,
      positiveHours24h: 0,
      totalHours24h: 0,
      regime: 'NEUTRAL',
      hourly168: [],
    };
  }

  const latest = hourly168[hourly168.length - 1];
  const last24 = hourly168.slice(-24);
  const avg24hPct = Number(
    (last24.reduce((s, p) => s + p.premiumPct, 0) / last24.length).toFixed(4)
  );
  const avg7dPct = Number(
    (hourly168.reduce((s, p) => s + p.premiumPct, 0) / hourly168.length).toFixed(4)
  );
  const positiveHours24h = last24.filter((p) => p.premiumPct > 0).length;

  const regime: CoinbasePremiumSummary['regime'] =
    avg24hPct >= 0.025
      ? 'US_INSTITUTIONAL_BID'
      : avg24hPct <= -0.025
      ? 'US_SPOT_DISCOUNT'
      : 'NEUTRAL';

  return {
    source,
    benchmarkVenue,
    currentPct: latest.premiumPct,
    currentSpreadUsd: latest.spreadUsd,
    avg24hPct,
    avg7dPct,
    positiveHours24h,
    totalHours24h: last24.length,
    regime,
    hourly168,
  };
}

export function computeStablecoinSsrSummary(
  stablecoin: LiveStablecoinLiquiditySnapshot,
  spotPriceUsd: number,
  circulatingBtc = APPROX_CIRCULATING_BTC
): StablecoinSsrSummary {
  const btcMarketCapBillionsUsd =
    spotPriceUsd > 1000 ? Number(((spotPriceUsd * circulatingBtc) / 1e9).toFixed(1)) : 0;
  const ssr =
    stablecoin.source === 'defillama_live' &&
    stablecoin.totalSupplyBillionsUsd > 10 &&
    btcMarketCapBillionsUsd > 100
      ? Number((btcMarketCapBillionsUsd / stablecoin.totalSupplyBillionsUsd).toFixed(2))
      : null;

  const dryPowderVerdict: StablecoinSsrSummary['dryPowderVerdict'] =
    ssr !== null && ssr <= 6.2
      ? 'HIGH_DRY_POWDER'
      : ssr !== null && ssr >= 10.5
      ? 'STRETCHED'
      : 'BALANCED';

  return {
    source: stablecoin.source,
    observedDateUtc: stablecoin.observedDateUtc,
    totalSupplyBillionsUsd: stablecoin.totalSupplyBillionsUsd,
    btcMarketCapBillionsUsd,
    ssr,
    change7dPct: stablecoin.change7dPct,
    change30dPct: stablecoin.change30dPct,
    change90dPct: stablecoin.change90dPct,
    regime: stablecoin.regime,
    dryPowderVerdict,
    history180d: stablecoin.history180d || [],
  };
}

export async function fetchInstitutionalOnchainFlows(
  spotPriceUsd: number
): Promise<InstitutionalOnchainFlowsResponse> {
  // Batch 1 (<= 3 outbound sockets in parallel): Coinbase 1H + Bitget Global Spot 1H + DefiLlama Stablecoins
  const [cbRaw, bgRaw, stablecoin] = await Promise.all([
    fetchJsonSafe<Array<[number, number, number, number, number, number]>>(
      'https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=3600',
      4500
    ),
    fetchJsonSafe<unknown>(
      'https://api.bitget.com/api/v2/spot/market/candles?symbol=BTCUSDT&granularity=1h&limit=168',
      4500
    ),
    fetchLiveStablecoinLiquidity(5000),
  ]);

  const coinbaseByHour = parseHourlyArrayCandles(cbRaw, 3600, 4);

  let globalByHour = parseBitgetHourlyCandles(bgRaw);
  let source: CoinbasePremiumSummary['source'] = 'coinbase_vs_bitget';
  let benchmarkVenue = 'Bitget Spot (BTC/USDT)';

  if (globalByHour.size < 24) {
    // Fallback Batch A (2 sockets): Gate.io 1H Spot + Binance Vision 1H Spot
    const [gateRaw, bnRaw] = await Promise.all([
      fetchJsonSafe<unknown>(
        'https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=BTC_USDT&interval=1h&limit=168',
        4500
      ),
      fetchJsonSafe<unknown>(
        'https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1h&limit=168',
        4000
      ),
    ]);
    const binanceMap = parseHourlyArrayCandles(bnRaw, 3_600_000, 4);
    const gateMap = parseGateHourlyCandles(gateRaw);
    if (binanceMap.size >= 24) {
      globalByHour = binanceMap;
      source = 'coinbase_vs_binance_vision';
      benchmarkVenue = 'Binance Spot (BTC/USDT)';
    } else if (gateMap.size >= 24) {
      globalByHour = gateMap;
      source = 'coinbase_vs_gate';
      benchmarkVenue = 'Gate.io Spot (BTC/USDT)';
    }
  }

  if (globalByHour.size < 12) {
    // Fallback Batch B (2 sockets): OKX 1H Spot (limit=100) + KuCoin 1H Spot
    const [okxRaw, kucoinRaw] = await Promise.all([
      fetchJsonSafe<{ data?: unknown[] }>(
        'https://www.okx.com/api/v5/market/candles?instId=BTC-USDT&bar=1H&limit=100',
        4000
      ),
      fetchJsonSafe<unknown>(
        'https://api.kucoin.com/api/v1/market/candles?type=1hour&symbol=BTC-USDT',
        4500
      ),
    ]);
    const okxMap = parseHourlyArrayCandles(okxRaw?.data, 3_600_000, 4);
    const kucoinMap = parseKucoinHourlyCandles(kucoinRaw);
    if (okxMap.size >= 12) {
      globalByHour = okxMap;
      source = 'coinbase_vs_okx';
      benchmarkVenue = 'OKX Spot (BTC/USDT)';
    } else if (kucoinMap.size >= 12) {
      globalByHour = kucoinMap;
      source = 'coinbase_vs_kucoin';
      benchmarkVenue = 'KuCoin Spot (BTC/USDT)';
    }
  }

  let usSpotByHour = coinbaseByHour;
  if (usSpotByHour.size < 12) {
    // US USD Spot Fallback Batch (2 sockets): Kraken + Bitstamp
    const [krakenRaw, bitstampRaw] = await Promise.all([
      fetchJsonSafe<unknown>('https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=60', 4500),
      fetchJsonSafe<unknown>(
        'https://www.bitstamp.net/api/v2/ohlc/btcusd/?step=3600&limit=168',
        4500
      ),
    ]);
    const krakenMap = parseKrakenHourlyOhlc(krakenRaw);
    const bitstampMap = parseBitstampHourlyOhlc(bitstampRaw);
    if (krakenMap.size >= 12) {
      usSpotByHour = krakenMap;
      source = 'kraken_usd_vs_global';
    } else if (bitstampMap.size >= 12) {
      usSpotByHour = bitstampMap;
      source = 'bitstamp_usd_vs_global';
    }
  }

  const coinbasePremium = computeCoinbasePremiumSeries(
    usSpotByHour,
    globalByHour,
    source,
    benchmarkVenue
  );
  coinbasePremium.diag = `us=${usSpotByHour.size},gl=${globalByHour.size},matched=${coinbasePremium.hourly168.length},src=${coinbasePremium.source}`;

  const latestBar = coinbasePremium.hourly168[coinbasePremium.hourly168.length - 1];
  const fallbackUsSpot =
    usSpotByHour.size > 0 ? Array.from(usSpotByHour.values())[usSpotByHour.size - 1] : 0;
  const resolvedSpot =
    spotPriceUsd > 1000
      ? spotPriceUsd
      : latestBar?.coinbaseUsd || latestBar?.globalUsd || fallbackUsSpot || 65000;

  return {
    asset: 'BTC/USD',
    spotPriceUsd: Number(resolvedSpot.toFixed(2)),
    fetchedAtUtc: new Date().toISOString(),
    coinbasePremium,
    stablecoinSsr: computeStablecoinSsrSummary(stablecoin, resolvedSpot),
  };
}
