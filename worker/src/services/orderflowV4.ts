/**
 * Atoryn v4 Orderflow & Hourly Candle Service (Cloudflare Free 10ms CPU safe).
 * Primary: OKX V5 public endpoints (no Binance HTTP 451 / no depth?limit=1000).
 * Fallback: Bybit V5 linear orderbook & klines.
 */

import { fetchJsonSafe } from './edgeHttpHelpers';

export interface Candle1hV4 {
  ts: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volBtc: number;
}

export interface OrderflowSnapshotV4 {
  priceUsd: number | null;
  oiBtc: number | null;
  oiBtcChg24hPct: number | null;
  spotDelta1hBtc: number | null;
  perpDelta1hBtc: number | null;
  spotCvd24hBtc: number | null;
  perpCvd24hBtc: number | null;
  obImbSpot2Pct: number | null;
  obImbPerp2Pct: number | null;
  obImbalance2Pct: number | null;
  spotLeading: boolean;
  dailyVolRatio: number | null;
  absorptionWarning: boolean;
  source: string;
  candles1h: Candle1hV4[];
  return1hPct: number;
  return4hPct: number;
  return24hPct: number;
  high24hUsd: number | null;
}

interface OkxResponse<T> {
  code?: string;
  data?: T;
}

interface OkxOiRow {
  instId?: string;
  oiCcy?: string;
  oiUsd?: string;
  ts?: string;
}

interface OkxBookRow {
  bids?: string[][];
  asks?: string[][];
  ts?: string;
}

interface BybitOrderbookResponse {
  retCode?: number;
  result?: {
    b?: string[][];
    a?: string[][];
    ts?: number;
  };
}

interface BybitKlineResponse {
  retCode?: number;
  result?: {
    list?: string[][];
  };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Computes orderbook imbalance within ±2% of mid price from [price, size] string tuples.
 * Note: contract size scaling cancels out in (sumBid - sumAsk) / (sumBid + sumAsk).
 */
export function computeOrderbookImbalance2Pct(
  bids: string[][] | undefined,
  asks: string[][] | undefined
): number | null {
  if (!Array.isArray(bids) || !Array.isArray(asks) || bids.length === 0 || asks.length === 0) {
    return null;
  }
  const bestBid = Number(bids[0]?.[0]);
  const bestAsk = Number(asks[0]?.[0]);
  if (!Number.isFinite(bestBid) || !Number.isFinite(bestAsk) || bestBid <= 0 || bestAsk <= 0) {
    return null;
  }
  const mid = (bestBid + bestAsk) / 2;
  const lowBound = mid * 0.98;
  const highBound = mid * 1.02;

  let sumBid = 0;
  for (const row of bids) {
    const px = Number(row?.[0]);
    const sz = Number(row?.[1]);
    if (!Number.isFinite(px) || !Number.isFinite(sz) || sz <= 0) continue;
    if (px < lowBound) break;
    if (px <= mid) sumBid += sz;
  }

  let sumAsk = 0;
  for (const row of asks) {
    const px = Number(row?.[0]);
    const sz = Number(row?.[1]);
    if (!Number.isFinite(px) || !Number.isFinite(sz) || sz <= 0) continue;
    if (px > highBound) break;
    if (px >= mid) sumAsk += sz;
  }

  const denom = sumBid + sumAsk;
  if (denom <= 0) return null;
  return (sumBid - sumAsk) / denom;
}

/**
 * Parses OKX rubik taker-volume rows `[ts, sellVol, buyVol]` (newest-first).
 * SPOT returns BTC units directly; CONTRACTS returns USD notional, so pass `usdToBtcPrice`
 * to normalize CONTRACTS deltas into BTC.
 */
export function parseOkxTakerDeltas(
  rows: string[][] | undefined,
  usdToBtcPrice: number | null = null
): {
  delta1hBtc: number | null;
  cvd24hBtc: number | null;
  absDeltas24h: number[];
} {
  if (!Array.isArray(rows) || rows.length === 0) {
    return { delta1hBtc: null, cvd24hBtc: null, absDeltas24h: [] };
  }
  const divisor = usdToBtcPrice != null && Number.isFinite(usdToBtcPrice) && usdToBtcPrice > 0
    ? usdToBtcPrice
    : 1;

  const deltas: number[] = [];
  for (let i = 0; i < Math.min(24, rows.length); i++) {
    const sellVol = Number(rows[i]?.[1]);
    const buyVol = Number(rows[i]?.[2]);
    if (!Number.isFinite(sellVol) || !Number.isFinite(buyVol)) continue;
    deltas.push((buyVol - sellVol) / divisor);
  }
  if (deltas.length === 0) {
    return { delta1hBtc: null, cvd24hBtc: null, absDeltas24h: [] };
  }
  const delta1hBtc = deltas[0];
  const cvd24hBtc = deltas.reduce((acc, v) => acc + v, 0);
  return {
    delta1hBtc,
    cvd24hBtc,
    absDeltas24h: deltas.map((v) => Math.abs(v)),
  };
}

/**
 * Computes latest 24h volume / SMA_20 of prior 20 daily bars from OKX 1Dutc candles (newest-first).
 * Skips an in-progress UTC bar (`confirm === '0'`) when >= 5 closed bars are available so ratios
 * don't collapse right after 00:00 UTC. Prefers `volCcy` (index 6) with fallback to `vol` (index 5).
 */
export function computeDailyVolRatio(dailyRows: string[][] | undefined): number | null {
  if (!Array.isArray(dailyRows) || dailyRows.length < 5) return null;
  const closed = dailyRows.filter((r) => r?.[8] !== '0');
  const source = closed.length >= 5 ? closed : dailyRows;

  const vols: number[] = [];
  for (const r of source) {
    const volCcy = Number(r?.[6]);
    const volRaw = Number(r?.[5]);
    const v = Number.isFinite(volCcy) && volCcy > 0 ? volCcy : Number.isFinite(volRaw) && volRaw > 0 ? volRaw : NaN;
    if (Number.isFinite(v) && v > 0) vols.push(v);
  }
  if (vols.length < 5) return null;

  const latest = vols[0];
  const prior = vols.slice(1, 21);
  if (prior.length === 0) return null;
  const sma = prior.reduce((acc, v) => acc + v, 0) / prior.length;
  if (!(sma > 0)) return null;
  return latest / sma;
}

/**
 * Fallback daily volume ratio from Bybit V5 linear klines (`interval=D`, newest-first):
 * `[startTimeMs, open, high, low, close, volumeBtc, turnoverUsd]`.
 * Skips an in-progress UTC daily bar when >= 5 closed bars are available.
 */
export function computeBybitDailyVolRatio(
  dailyRows: string[][] | undefined,
  nowMs = Date.now()
): number | null {
  if (!Array.isArray(dailyRows) || dailyRows.length < 5) return null;
  const closed = dailyRows.filter((r) => {
    const startMs = Number(r?.[0]);
    return Number.isFinite(startMs) && startMs + 86_400_000 <= nowMs;
  });
  const source = closed.length >= 5 ? closed : dailyRows;

  const vols: number[] = [];
  for (const r of source) {
    const vol = Number(r?.[5]);
    if (Number.isFinite(vol) && vol > 0) vols.push(vol);
  }
  if (vols.length < 5) return null;

  const latest = vols[0];
  const prior = vols.slice(1, 21);
  if (prior.length === 0) return null;
  const sma = prior.reduce((acc, v) => acc + v, 0) / prior.length;
  if (!(sma > 0)) return null;
  return latest / sma;
}

/**
 * Detects perp taker absorption using two complementary rules:
 * 1) 1H rule: large perp aggressive delta (>1.5x 24h median abs delta) while 1H return is
 *    muted (|r_1h| < 0.25%) or opposes perp delta, AND spot delta opposes perp delta.
 * 2) 24H rule: positive 24h CVD (perp or spot) while price sits >0.8% below 24h high
 *    AND perp orderbook imbalance is heavily offer-skewed (< -0.10).
 * When `dailyVolRatio` is observed, requires `dailyVolRatio >= 1.2` before firing.
 */
export function detectAbsorptionWarning(input: {
  perpDelta1hBtc: number | null;
  spotDelta1hBtc: number | null;
  perpAbsDeltas24h: number[];
  return1hPct: number;
  perpCvd24hBtc?: number | null;
  spotCvd24hBtc?: number | null;
  priceUsd?: number | null;
  high24hUsd?: number | null;
  obImbPerp2Pct?: number | null;
  dailyVolRatio?: number | null;
}): boolean {
  const {
    perpDelta1hBtc,
    spotDelta1hBtc,
    perpAbsDeltas24h,
    return1hPct,
    perpCvd24hBtc,
    spotCvd24hBtc,
    priceUsd,
    high24hUsd,
    obImbPerp2Pct,
    dailyVolRatio,
  } = input;

  if (
    dailyVolRatio != null &&
    Number.isFinite(dailyVolRatio) &&
    dailyVolRatio < 1.2
  ) {
    return false;
  }

  let pattern1h = false;
  if (
    perpDelta1hBtc != null &&
    spotDelta1hBtc != null &&
    Number.isFinite(perpDelta1hBtc) &&
    Number.isFinite(spotDelta1hBtc) &&
    perpDelta1hBtc !== 0 &&
    spotDelta1hBtc !== 0 &&
    perpAbsDeltas24h.length > 0
  ) {
    const medAbs = median(perpAbsDeltas24h);
    if (medAbs > 0) {
      const largePerpDelta = Math.abs(perpDelta1hBtc) > 1.5 * medAbs;
      const mutedOrOppositePrice =
        Math.abs(return1hPct) < 0.25 ||
        (perpDelta1hBtc > 0 && return1hPct < 0) ||
        (perpDelta1hBtc < 0 && return1hPct > 0);
      const spotOpposesPerp =
        (perpDelta1hBtc > 0 && spotDelta1hBtc < 0) ||
        (perpDelta1hBtc < 0 && spotDelta1hBtc > 0);
      pattern1h = largePerpDelta && mutedOrOppositePrice && spotOpposesPerp;
    }
  }

  const hasPositiveCvd24h =
    (perpCvd24hBtc != null && Number.isFinite(perpCvd24hBtc) && perpCvd24hBtc > 0) ||
    (spotCvd24hBtc != null && Number.isFinite(spotCvd24hBtc) && spotCvd24hBtc > 0);
  const pulledBelowHigh =
    priceUsd != null &&
    high24hUsd != null &&
    Number.isFinite(priceUsd) &&
    Number.isFinite(high24hUsd) &&
    high24hUsd > 0 &&
    priceUsd < high24hUsd * 0.992;
  const offerHeavyBook =
    obImbPerp2Pct != null && Number.isFinite(obImbPerp2Pct) && obImbPerp2Pct < -0.10;
  const pattern24h = hasPositiveCvd24h && pulledBelowHigh && offerHeavyBook;

  return pattern1h || pattern24h;
}

/**
 * Parses OKX 1H candles `[ts, open, high, low, close, vol, volCcy, volCcyQuote, confirm]`.
 * Keeps closed candles (`confirm === '1'`) in chronological order (oldest -> newest).
 */
export function parseOkxClosedCandles(rows: string[][] | undefined): Candle1hV4[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const out: Candle1hV4[] = [];
  for (const r of rows) {
    const confirm = r?.[8];
    if (confirm !== undefined && confirm !== '1') continue;
    const ts = Number(r?.[0]);
    const open = Number(r?.[1]);
    const high = Number(r?.[2]);
    const low = Number(r?.[3]);
    const close = Number(r?.[4]);
    const volBtc = Number(r?.[6]);
    if (!Number.isFinite(ts) || !Number.isFinite(close) || close <= 0) continue;
    out.push({
      ts,
      open: Number.isFinite(open) ? open : close,
      high: Number.isFinite(high) ? high : close,
      low: Number.isFinite(low) ? low : close,
      close,
      volBtc: Number.isFinite(volBtc) ? volBtc : 0,
    });
  }
  out.sort((a, b) => a.ts - b.ts);
  return out;
}

/**
 * Parses Bybit V5 linear klines `[startTime, open, high, low, close, volume, turnover]` (newest-first).
 * Drops the first row (usually the still-open bar) if more than 2 rows are returned.
 */
function parseBybitClosedCandles(rows: string[][] | undefined): Candle1hV4[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const slice = rows.length > 2 ? rows.slice(1) : rows;
  const out: Candle1hV4[] = [];
  for (const r of slice) {
    const ts = Number(r?.[0]);
    const open = Number(r?.[1]);
    const high = Number(r?.[2]);
    const low = Number(r?.[3]);
    const close = Number(r?.[4]);
    const volBtc = Number(r?.[5]);
    if (!Number.isFinite(ts) || !Number.isFinite(close) || close <= 0) continue;
    out.push({
      ts,
      open: Number.isFinite(open) ? open : close,
      high: Number.isFinite(high) ? high : close,
      low: Number.isFinite(low) ? low : close,
      close,
      volBtc: Number.isFinite(volBtc) ? volBtc : 0,
    });
  }
  out.sort((a, b) => a.ts - b.ts);
  return out;
}

/**
 * Computes 24h OI percentage change from D1 prior snapshot (`oiBtc24hAgo`) when available,
 * falling back to OKX rubik OI history `[ts, oiUsd, volUsd]` (newest-first).
 */
export function computeOiChange24hPct(
  oiBtcCurrent: number | null,
  oiBtc24hAgo: number | null,
  okxOiHistRows?: string[][]
): number | null {
  if (
    oiBtcCurrent != null &&
    oiBtc24hAgo != null &&
    Number.isFinite(oiBtcCurrent) &&
    Number.isFinite(oiBtc24hAgo) &&
    oiBtc24hAgo > 0
  ) {
    return ((oiBtcCurrent - oiBtc24hAgo) / oiBtc24hAgo) * 100;
  }
  if (Array.isArray(okxOiHistRows) && okxOiHistRows.length >= 25) {
    const curUsd = Number(okxOiHistRows[0]?.[1]);
    const prevUsd = Number(okxOiHistRows[24]?.[1]);
    if (Number.isFinite(curUsd) && Number.isFinite(prevUsd) && prevUsd > 0) {
      return ((curUsd - prevUsd) / prevUsd) * 100;
    }
  }
  return null;
}

/**
 * Fetches Atoryn v4 orderflow + 1H closed candles in bounded parallel batches (<= 4 sockets).
 */
export async function fetchOrderflowV4(options?: {
  oiBtc24hAgo?: number | null;
  priceFallbackUsd?: number | null;
}): Promise<OrderflowSnapshotV4> {
  // Batch 1 (4 concurrent sockets, honoring Cloudflare 6-socket cap)
  const [oiRes, candlesRes, booksRes, takerSpotRes] = await Promise.all([
    fetchJsonSafe<OkxResponse<OkxOiRow[]>>(
      'https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=BTC-USDT-SWAP',
      4500
    ),
    fetchJsonSafe<OkxResponse<string[][]>>(
      'https://www.okx.com/api/v5/market/candles?instId=BTC-USDT-SWAP&bar=1H&limit=200',
      5000
    ),
    fetchJsonSafe<OkxResponse<OkxBookRow[]>>(
      'https://www.okx.com/api/v5/market/books?instId=BTC-USDT-SWAP&sz=100',
      4500
    ),
    fetchJsonSafe<OkxResponse<string[][]>>(
      'https://www.okx.com/api/v5/rubik/stat/taker-volume?ccy=BTC&instType=SPOT&period=1H',
      4500
    ),
  ]);

  const needOiHist = options?.oiBtc24hAgo == null || !Number.isFinite(options.oiBtc24hAgo);
  const okxObImb = computeOrderbookImbalance2Pct(booksRes?.data?.[0]?.bids, booksRes?.data?.[0]?.asks);
  let candles1h = parseOkxClosedCandles(candlesRes?.data);
  const needBybitOb = okxObImb == null;
  const needBybitKlines = candles1h.length < 20;

  // Batch 2 (at most 4 concurrent sockets)
  const [takerPerpRes, spotBookRes, oiHistRes, bybitObRes] = await Promise.all([
    fetchJsonSafe<OkxResponse<string[][]>>(
      'https://www.okx.com/api/v5/rubik/stat/taker-volume?ccy=BTC&instType=CONTRACTS&period=1H',
      4500
    ),
    fetchJsonSafe<OkxResponse<OkxBookRow[]>>(
      'https://www.okx.com/api/v5/market/books?instId=BTC-USDT&sz=100',
      4500
    ),
    needOiHist
      ? fetchJsonSafe<OkxResponse<string[][]>>(
          'https://www.okx.com/api/v5/rubik/stat/contracts/open-interest-volume?ccy=BTC&period=1H',
          4500
        )
      : Promise.resolve(null),
    needBybitOb
      ? fetchJsonSafe<BybitOrderbookResponse>(
          'https://api.bybit.com/v5/market/orderbook?category=linear&symbol=BTCUSDT&limit=100',
          4500
        )
      : Promise.resolve(null),
  ]);

  // Batch 3 (at most 2 concurrent sockets: daily candles for vol ratio + optional Bybit klines)
  const [dailyCandlesRes, bybitKlineRes] = await Promise.all([
    fetchJsonSafe<OkxResponse<string[][]>>(
      'https://www.okx.com/api/v5/market/candles?instId=BTC-USDT-SWAP&bar=1Dutc&limit=21',
      4500
    ),
    needBybitKlines
      ? fetchJsonSafe<BybitKlineResponse>(
          'https://api.bybit.com/v5/market/kline?category=linear&symbol=BTCUSDT&interval=60&limit=200',
          5000
        )
      : Promise.resolve(null),
  ]);
  let dailyVolRatio = computeDailyVolRatio(dailyCandlesRes?.data);
  if (dailyVolRatio == null) {
    const bybitDailyRes = await fetchJsonSafe<BybitKlineResponse>(
      'https://api.bybit.com/v5/market/kline?category=linear&symbol=BTCUSDT&interval=D&limit=22',
      4500
    );
    dailyVolRatio = computeBybitDailyVolRatio(bybitDailyRes?.result?.list);
  }

  const sources: string[] = [];
  if (candles1h.length >= 20) {
    sources.push('okx_v5');
  } else {
    const bybitCandles = parseBybitClosedCandles(bybitKlineRes?.result?.list);
    if (bybitCandles.length > 0) {
      candles1h = bybitCandles;
      sources.push('bybit_v5_candles');
    }
  }

  const lastCandleClose = candles1h.length > 0 ? candles1h[candles1h.length - 1].close : null;
  const priceUsd =
    lastCandleClose != null && lastCandleClose > 0
      ? lastCandleClose
      : options?.priceFallbackUsd != null && options.priceFallbackUsd > 0
      ? options.priceFallbackUsd
      : null;

  const oiRow = oiRes?.data?.[0];
  const rawOiCcy = Number(oiRow?.oiCcy);
  const oiBtc = Number.isFinite(rawOiCcy) && rawOiCcy > 0 ? rawOiCcy : null;
  if (oiBtc != null && !sources.includes('okx_v5')) sources.push('okx_v5');
  const oiBtcChg24hPct = computeOiChange24hPct(
    oiBtc,
    options?.oiBtc24hAgo ?? null,
    oiHistRes?.data
  );

  // OKX rubik SPOT taker-volume is in BTC; CONTRACTS taker-volume is in USD notional.
  const spotTaker = parseOkxTakerDeltas(takerSpotRes?.data, null);
  const perpTaker = parseOkxTakerDeltas(takerPerpRes?.data, priceUsd);

  const obImbSpot2Pct = computeOrderbookImbalance2Pct(
    spotBookRes?.data?.[0]?.bids,
    spotBookRes?.data?.[0]?.asks
  );
  let obImbPerp2Pct = okxObImb;
  if (obImbPerp2Pct == null && bybitObRes?.result) {
    obImbPerp2Pct = computeOrderbookImbalance2Pct(bybitObRes.result.b, bybitObRes.result.a);
    if (obImbPerp2Pct != null) sources.push('bybit_v5_ob');
  }

  const return1hPct =
    candles1h.length >= 2
      ? ((candles1h[candles1h.length - 1].close / candles1h[candles1h.length - 2].close) - 1) * 100
      : 0;
  const return4hPct =
    candles1h.length >= 5
      ? ((candles1h[candles1h.length - 1].close / candles1h[candles1h.length - 5].close) - 1) * 100
      : 0;
  const return24hPct =
    candles1h.length >= 25
      ? ((candles1h[candles1h.length - 1].close / candles1h[candles1h.length - 25].close) - 1) * 100
      : 0;
  const highSlice = candles1h.slice(Math.max(0, candles1h.length - 24));
  const high24hUsd =
    highSlice.length > 0 ? Math.max(...highSlice.map((c) => c.high)) : null;

  const spotLeading = (spotTaker.cvd24hBtc ?? 0) > 0 && return24hPct > 0;

  const absorptionWarning = detectAbsorptionWarning({
    perpDelta1hBtc: perpTaker.delta1hBtc,
    spotDelta1hBtc: spotTaker.delta1hBtc,
    perpAbsDeltas24h: perpTaker.absDeltas24h,
    return1hPct,
    perpCvd24hBtc: perpTaker.cvd24hBtc,
    spotCvd24hBtc: spotTaker.cvd24hBtc,
    priceUsd,
    high24hUsd,
    obImbPerp2Pct,
    dailyVolRatio,
  });

  return {
    priceUsd,
    oiBtc,
    oiBtcChg24hPct,
    spotDelta1hBtc: spotTaker.delta1hBtc,
    perpDelta1hBtc: perpTaker.delta1hBtc,
    spotCvd24hBtc: spotTaker.cvd24hBtc,
    perpCvd24hBtc: perpTaker.cvd24hBtc,
    obImbSpot2Pct,
    obImbPerp2Pct,
    obImbalance2Pct: obImbPerp2Pct,
    spotLeading,
    dailyVolRatio,
    absorptionWarning,
    source: sources.length > 0 ? sources.join('+') : 'unavailable',
    candles1h,
    return1hPct,
    return4hPct,
    return24hPct,
    high24hUsd,
  };
}
