import {previousUtcClose} from '../../../src/domain/quant/v3/dailyLimits';
import { DEFAULT_MAX_AGE_MS } from '../../../src/domain/quant/dataContractGuards';

import {
  BITCOIN_GENESIS_EPOCH,
  CANONICAL_P2P_FX_BENCHMARKS,
  getDaysSinceGenesis,
  calculatePowerLawFairValue,
  calculateAhr999Index,
  computeLegacyAhr999Index,
  computeMonotonic200WMAFromWeeklyCloses,
  getCalibratedMonotonic200WMAFloor,
  computeWilderRsi14,
  computeWorkerConfluenceScore,
} from '../../../src/domain/quant/sharedCoreMath';
import {
  buildDefaultInstitutionalInput,
  calculateInstitutionalCommandDesk,
  computeInstitutionalStrategyTearsheet,
  generateOrnsteinUhlenbeckConeSeries,
} from '../../../src/domain/quant/institutionalQuantEngine';
import { fetchLiveVietnamP2PQuote } from '../forecastQuantEdge';
import type { ConfluenceResult, EdgeQuantSnapshot, LiveMarketSnapshot } from '../core/types';

export { BITCOIN_GENESIS_EPOCH, calculatePowerLawFairValue, getDaysSinceGenesis };

export function getMonotonic200WMA(daysSinceGenesis?: number, weeklyCloses?: number[]): number {
  const targetDay = daysSinceGenesis ?? getDaysSinceGenesis();
  const calibratedFallback = getCalibratedMonotonic200WMAFloor(targetDay);
  if (weeklyCloses && weeklyCloses.length > 0) {
    return computeMonotonic200WMAFromWeeklyCloses(weeklyCloses, calibratedFallback);
  }
  return calibratedFallback;
}



export function calculateAhr999(currentPrice: number, geom200d: number, fairValue: number): number {
  return calculateAhr999Index(currentPrice, geom200d, fairValue);
}



export function computeConfluenceScore(
  params: Parameters<typeof computeWorkerConfluenceScore>[0]
): ConfluenceResult {
  return computeWorkerConfluenceScore(params);
}

// ==============================================================================
// 2. LIVE DATA ENGINE WITH 30-SECOND IN-MEMORY EDGE CACHE
// ==============================================================================



export interface CointimeSnapshotOverrides {
  trueMarketMeanUsd?: number | null;
  sthRealizedPriceUsd?: number | null;
  realizedPriceUtxoUsd?: number | null;
  dxyChangePct?: number | null;
  m2MomentumYoYPct?: number | null;
  etfNetFlow7dUsdM?: number | null;
  impliedVolDvol?: number | null;
  deribitSkew25d?: number | null;
  ivTermSlope7d30dPct?: number | null;
  butterfly25dPct?: number | null;
  optionsSource?: string | null;
}

/**
 * Shared edge quantitative pipeline aligned 1:1 with the frontend SSOT math in
 * sharedCoreMath.ts, quantEngine.ts, and institutionalQuantEngine.ts.
 */
export function buildEdgeQuantSnapshot(
  live: LiveMarketSnapshot,
  isBearTrap: boolean = false,
  cointimeOverrides?: CointimeSnapshotOverrides
): EdgeQuantSnapshot {
  const timestampMs = live.timestamp || Date.now();
  const daysSince = getDaysSinceGenesis(timestampMs);
  const fairValue = calculatePowerLawFairValue(daysSince);

  const validDaily = live.dailyCloses.filter((c) => Number.isFinite(c) && c > 0);
  const sma200d =
    validDaily.length >= 30
      ? Math.round(validDaily.slice(-200).reduce((a, b) => a + b, 0) / Math.min(200, validDaily.length))
      : Math.round(fairValue * 0.808);
  const geom200d =
    validDaily.length >= 30
      ? Math.round(
          Math.exp(
            validDaily.slice(-200).reduce((acc, c) => acc + Math.log(c), 0) /
              Math.min(200, validDaily.length)
          )
        )
      : Math.round(sma200d * 0.976);

  const validWeekly = live.weeklyCloses.filter((c) => Number.isFinite(c) && c > 0);
  const sma200w = getMonotonic200WMA(daysSince, live.weeklyCloses);
  const rsi14 = computeWilderRsi14(validDaily, 48);
  const rsi14w = computeWilderRsi14(validWeekly, 48);
  const ahr999 = calculateAhr999(live.price, geom200d, fairValue);
  const modAhr999 =
    geom200d > 0 && fairValue > 0
      ? Number(((live.price / geom200d) * (live.price / fairValue)).toFixed(2))
      : Number(ahr999.toFixed(2));
  const legacyAhr999 = computeLegacyAhr999Index(live.price, geom200d, daysSince);
  const mayer = sma200d > 0 ? parseFloat((live.price / sma200d).toFixed(2)) : 1.04;

  const realizedPrice: number | null =
    cointimeOverrides?.realizedPriceUtxoUsd && cointimeOverrides.realizedPriceUtxoUsd > 10000
      ? Math.round(cointimeOverrides.realizedPriceUtxoUsd)
      : live.coinMetricsRealizedPrice && live.coinMetricsRealizedPrice > 10000
        ? live.coinMetricsRealizedPrice
        : null;
  const realizedPriceInternal = realizedPrice ?? Math.round(geom200d);
  const trueMarketMean =
    cointimeOverrides?.trueMarketMeanUsd && cointimeOverrides.trueMarketMeanUsd > 10000
      ? Math.round(cointimeOverrides.trueMarketMeanUsd)
      : Math.round(0.72 * (realizedPriceInternal * 1.185) + 0.28 * geom200d);
  const sth155dVwap =
    cointimeOverrides?.sthRealizedPriceUsd && cointimeOverrides.sthRealizedPriceUsd > 10000
      ? Math.round(cointimeOverrides.sthRealizedPriceUsd)
      : live.sth155dVwap && live.sth155dVwap > 10000
        ? live.sth155dVwap
        : Math.round(geom200d * 1.003);
  const mvrv: number | null =
    realizedPrice !== null && realizedPrice > 0
      ? Number((live.price / realizedPrice).toFixed(2))
      : null;
  const mvrvInternal = mvrv ?? 1.0;
  const avivRatio = Number((live.price / Math.max(trueMarketMean, 1)).toFixed(2));
  const fundingRateAprPct = Number((live.fundingRate * 3 * 365 * 100).toFixed(2));
  const oiZScore = Number(
    Math.max(-2.5, Math.min(3.0, (fundingRateAprPct - 10) / 25 - (isBearTrap ? 0.65 : 0.2))).toFixed(2)
  );

  const liveDxyChange =
    typeof cointimeOverrides?.dxyChangePct === 'number' && Number.isFinite(cointimeOverrides.dxyChangePct)
      ? cointimeOverrides.dxyChangePct
      : 0;
  const liveM2YoY =
    typeof cointimeOverrides?.m2MomentumYoYPct === 'number' && Number.isFinite(cointimeOverrides.m2MomentumYoYPct)
      ? cointimeOverrides.m2MomentumYoYPct
      : 0;
  const liveEtf7dUsdM =
    typeof cointimeOverrides?.etfNetFlow7dUsdM === 'number' && Number.isFinite(cointimeOverrides.etfNetFlow7dUsdM)
      ? cointimeOverrides.etfNetFlow7dUsdM
      : 0;

  const conf = computeConfluenceScore({
    currentPrice: live.price,
    ahr999,
    mayer,
    rsi14,
    fundingRate: live.fundingRate,
    fearGreed: live.fearGreed.value,
    dxyChange: liveDxyChange,
    m2YoYPct: liveM2YoY,
    isBearTrap,
    geom200d,
    fairValue,
    sma200w,
    realizedPrice: realizedPriceInternal,
    trueMarketMean,
    mvrv: mvrvInternal,
    avivRatio,
    timestampMs,
  });

  const annualizedVol = live.realizedVol30d ?? 0.45;
  const realizedVolPct = Number((annualizedVol * 100).toFixed(1));
  const rawDvol = cointimeOverrides?.impliedVolDvol;
  const hasLiveDvol = typeof rawDvol === 'number' && Number.isFinite(rawDvol) && rawDvol > 0;
  const normalizedDvol = hasLiveDvol ? (rawDvol > 2.5 ? rawDvol / 100 : rawDvol) : undefined;
  const rawSkew = cointimeOverrides?.deribitSkew25d;
  const hasLiveSkew = typeof rawSkew === 'number' && Number.isFinite(rawSkew);

  const instInput = buildDefaultInstitutionalInput({
    spotPrice: live.price,
    realizedPrice: realizedPriceInternal,
    trueMarketMeanPrice: trueMarketMean,
    powerLawFairValue: fairValue,
    sthCostBasis: sth155dVwap,
    mvrv: mvrvInternal,
    avivRatio,
    annualizedVol,
    impliedVolDvol: normalizedDvol,
    deribitSkew25d: hasLiveSkew ? rawSkew : undefined,
    ivTermSlope7d30dPct: cointimeOverrides?.ivTermSlope7d30dPct ?? null,
    butterfly25dPct: cointimeOverrides?.butterfly25dPct ?? null,
    fundingRateAprPct,
    oiZScore,
    m2MomentumYoYPct: liveM2YoY,
    etfNetFlow7dUsdM: liveEtf7dUsdM,
    baseDcaMultiplier: conf.multiplier,
    capitulationGateOpen: conf.capitulationUnlocked,
    horizonDays: 90,
  });

  const institutional = {
    ...calculateInstitutionalCommandDesk(instInput),
    dataProvenance: {
      options_source: cointimeOverrides?.optionsSource ?? (hasLiveDvol || hasLiveSkew ? 'deribit_live' : 'default_model'),
      dvol_is_fallback: !hasLiveDvol,
      skew_is_fallback: !hasLiveSkew,
      vrp_is_fallback: !hasLiveDvol || live.realizedVol30d == null,
      regime_is_fallback: !hasLiveDvol || !hasLiveSkew,
    },
  };
  const startIsoDate = new Date(timestampMs).toISOString().slice(0, 10);
  const ouSeries = generateOrnsteinUhlenbeckConeSeries(instInput, startIsoDate, [0, 30, 60, 90]);
  const tearsheet = computeInstitutionalStrategyTearsheet();

  return {
    daysSince,
    fairValue,
    sma200d,
    geom200d,
    sma200w,
    rsi14,
    rsi14w,
    ahr999,
    legacyAhr999,
    mayer,
    modAhr999,
    realizedPrice,
    trueMarketMean,
    sth155dVwap,
    realizedVolPct,
    mvrv,
    avivRatio,
    conf,
    institutional,
    ouSeries,
    tearsheet,
  };
}

let cachedSnapshot: LiveMarketSnapshot | null = null;
let lastSnapshotFetchTime = 0;

export interface CompositeSpotResult {
  medianPrice: number | null;
  usedVenues: string[];
  spreadPct: number | null;
}

/**
 * Computes outlier-resistant Composite Median Spot Price across >= 3 independent exchanges
 * (Binance Vision, OKX Spot, Coinbase Exchange, Kraken Spot) so single-venue glitches or
 * thin liquidity never skew pricing.
 */
export function computeCompositeMedianSpotPrice(
  quotes: Array<{ venue: string; price: number }>
): CompositeSpotResult {
  const valid = quotes
    .filter((q) => typeof q.price === 'number' && Number.isFinite(q.price) && q.price > 1000)
    .sort((a, b) => a.price - b.price);

  if (valid.length === 0) {
    return { medianPrice: null, usedVenues: [], spreadPct: null };
  }

  const mid = Math.floor(valid.length / 2);
  const medianPrice =
    valid.length % 2 === 1
      ? Number(valid[mid].price.toFixed(2))
      : Number(((valid[mid - 1].price + valid[mid].price) / 2).toFixed(2));
  const minP = valid[0].price;
  const maxP = valid[valid.length - 1].price;
  const spreadPct =
    medianPrice > 0 && valid.length >= 2
      ? Number((((maxP - minP) / medianPrice) * 100).toFixed(4))
      : null;

  return {
    medianPrice,
    usedVenues: valid.map((v) => v.venue),
    spreadPct,
  };
}

async function fetchJsonTimed(
  url: string,
  timeoutMs = 3500,
  userAgent = 'BTCMacroTerminal-Edge/2.1'
): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': userAgent,
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function getLiveMarketSnapshot(slow?: LiveMarketSnapshot, force = false): Promise<LiveMarketSnapshot> {
  const now = Date.now();
  if (!force && !slow && cachedSnapshot && now >= lastSnapshotFetchTime && now - lastSnapshotFetchTime < 30000) {
    return cachedSnapshot;
  }

  const defaultVnd = CANONICAL_P2P_FX_BENCHMARKS.p2pUsdtVndRate;
  const defaultOfficial = CANONICAL_P2P_FX_BENCHMARKS.officialUsdVndRate;
  // Do not borrow old funding or fees from a candle refresh.
  const prevGood = slow ? {...cachedSnapshot, dailyCloses:slow.dailyCloses, dailyBasis:slow.dailyBasis, dailyClose:slow.dailyClose,
    weeklyCloses:slow.weeklyCloses, weeklyBasis:slow.weeklyBasis, fearGreed:slow.fearGreed,
    coinMetricsRealizedPrice:slow.coinMetricsRealizedPrice, sth155dVwap:slow.sth155dVwap} : cachedSnapshot;
  // Reuse dated low-frequency inputs only. Composite tick, funding, hourly bars
  // and mempool still require live observations in every flash cycle.
  const fetchSlow = (...args: Parameters<typeof fetchJsonTimed>) => slow ? Promise.resolve(null) : fetchJsonTimed(...args);

  try {
    // Split 17 upstream calls into 3 batches of <=6 sockets to respect Cloudflare Workers' 6-connection pool
    const [
      tickerRes,
      fundingRes,
      coinMetricsRes,
      mempoolRes,
      fngRes,
      fxRes,
    ] = await Promise.allSettled([
      fetchJsonTimed(
        'https://data-api.binance.vision/api/v3/ticker/24hr?symbol=BTCUSDT',
        2500,
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      ),
      fetchJsonTimed('https://fapi.binance.com/fapi/v1/premiumIndex?symbol=BTCUSDT', 2000),
      fetchSlow(
        `https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&metrics=PriceUSD,CapMVRVCur&frequency=1d&start_time=${new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10)}&page_size=35`,
        3500
      ),
      fetchJsonTimed('https://mempool.space/api/v1/fees/recommended', 3000),
      fetchSlow('https://api.alternative.me/fng/?limit=1', 3000),
      fetchSlow('https://open.er-api.com/v6/latest/USD', 3000),
    ]);

    const [
      dailyKlinesRes,
      weeklyKlinesRes,
      okxDailyKlinesRes,
      okxWeeklyKlinesRes,
      coinbaseDailyRes,
      okxHourlyKlinesRes,
    ] = await Promise.allSettled([
      fetchSlow('https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=200', 2500),
      fetchSlow('https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1w&limit=200', 2500),
      fetchSlow('https://www.okx.com/api/v5/market/candles?instId=BTC-USDT&bar=1D&limit=200', 3000),
      fetchSlow('https://www.okx.com/api/v5/market/candles?instId=BTC-USDT&bar=1W&limit=200', 3000),
      fetchSlow('https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=86400', 3500),
      fetchJsonTimed('https://www.okx.com/api/v5/market/candles?instId=BTC-USDT&bar=1H&limit=2', 3000),
    ]);

    const okxHourlyVal = okxHourlyKlinesRes.status === 'fulfilled' ? (okxHourlyKlinesRes.value as any) : null;
    const hourlyRows = Array.isArray(okxHourlyVal?.data) ? okxHourlyVal.data : [];
    const primaryHour = hourlyRows[0]?.[1] ?? hourlyRows[1]?.[4];
    const [
      okxFundingRes,
      deribitFundingRes,
      okxTickerRes,
      coinbaseTickerRes,
      coinbaseHourlyRes,
      krakenTickerRes,
    ] = await Promise.allSettled([
      fetchJsonTimed('https://www.okx.com/api/v5/public/funding-rate?instId=BTC-USDT-SWAP', 3000),
      fetchJsonTimed('https://www.deribit.com/api/v2/public/ticker?instrument_name=BTC-PERPETUAL', 3000),
      fetchJsonTimed('https://www.okx.com/api/v5/market/ticker?instId=BTC-USDT', 3000),
      fetchJsonTimed('https://api.exchange.coinbase.com/products/BTC-USD/ticker', 3000),
      primaryHour == null
        ? fetchJsonTimed('https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=3600', 3000)
        : Promise.resolve(null),
      fetchJsonTimed('https://api.kraken.com/0/public/Ticker?pair=XBTUSD', 3000),
    ]);

    // Parse Composite Median Spot Price across Binance Vision, OKX, Coinbase, Kraken & Deribit
    let priceChange24h = prevGood?.priceChange24h ?? 0;
    let hasTicker24hChange = false;
    let high24h = prevGood?.high24h ?? 0;
    let low24h = prevGood?.low24h ?? 0;
    let volume24h = prevGood?.volume24h ?? 0;

    const tickerVal = tickerRes.status === 'fulfilled' ? (tickerRes.value as any) : null;
    const okxTickerVal = okxTickerRes.status === 'fulfilled' ? (okxTickerRes.value as any)?.data?.[0] : null;
    const cbTickerVal = coinbaseTickerRes.status === 'fulfilled' ? (coinbaseTickerRes.value as any) : null;
    const deribitVal = deribitFundingRes.status === 'fulfilled' ? (deribitFundingRes.value as any) : null;
    const krakenVal = krakenTickerRes.status === 'fulfilled' ? (krakenTickerRes.value as any)?.result?.XXBTZUSD : null;

    const spotQuotes: Array<{ venue: string; price: number }> = [];
    const binancePx = tickerVal?.lastPrice ? parseFloat(tickerVal.lastPrice) : NaN;
    if (Number.isFinite(binancePx) && binancePx > 1000) {
      spotQuotes.push({ venue: 'BinanceVision', price: binancePx });
      const binanceChg = parseFloat(tickerVal.priceChangePercent);
      if (Number.isFinite(binanceChg)) {
        priceChange24h = binanceChg;
        hasTicker24hChange = true;
      }
      high24h = parseFloat(tickerVal.highPrice) || high24h;
      low24h = parseFloat(tickerVal.lowPrice) || low24h;
      volume24h = parseFloat(tickerVal.volume) || volume24h;
    }

    const okxPx = okxTickerVal?.last ? parseFloat(okxTickerVal.last) : NaN;
    if (Number.isFinite(okxPx) && okxPx > 1000) {
      spotQuotes.push({ venue: 'OKX', price: okxPx });
      if (!hasTicker24hChange) {
        const okxOpen = parseFloat(okxTickerVal.open24h);
        if (Number.isFinite(okxOpen) && okxOpen > 0) {
          priceChange24h = Number((((okxPx - okxOpen) / okxOpen) * 100).toFixed(2));
          hasTicker24hChange = true;
        }
        volume24h = parseFloat(okxTickerVal.vol24h) || volume24h;
      }
      if (high24h <= 0 || low24h <= 0 || high24h === low24h) {
        const oh = parseFloat(okxTickerVal.high24h);
        const ol = parseFloat(okxTickerVal.low24h);
        if (Number.isFinite(oh) && Number.isFinite(ol) && oh > ol) {
          high24h = oh;
          low24h = ol;
        }
      }
    }

    const cbPx = cbTickerVal?.price ? parseFloat(cbTickerVal.price) : NaN;
    if (Number.isFinite(cbPx) && cbPx > 1000) {
      spotQuotes.push({ venue: 'Coinbase', price: cbPx });
      if (!hasTicker24hChange) {
        const cbOpen = parseFloat(cbTickerVal.open_24h ?? cbTickerVal.open);
        if (Number.isFinite(cbOpen) && cbOpen > 0) {
          priceChange24h = Number((((cbPx - cbOpen) / cbOpen) * 100).toFixed(2));
          hasTicker24hChange = true;
        }
        volume24h = parseFloat(cbTickerVal.volume) || volume24h;
      }
      if (high24h <= 0 || low24h <= 0 || high24h === low24h) {
        const ch = parseFloat(cbTickerVal.high_24h ?? cbTickerVal.high);
        const cl = parseFloat(cbTickerVal.low_24h ?? cbTickerVal.low);
        if (Number.isFinite(ch) && Number.isFinite(cl) && ch > cl) {
          high24h = ch;
          low24h = cl;
        }
      }
    }

    const krakenPx = Array.isArray(krakenVal?.c) ? parseFloat(krakenVal.c[0]) : NaN;
    if (Number.isFinite(krakenPx) && krakenPx > 1000) {
      spotQuotes.push({ venue: 'Kraken', price: krakenPx });
      if (!hasTicker24hChange && krakenVal?.o) {
        const krakenOpen = parseFloat(krakenVal.o);
        if (Number.isFinite(krakenOpen) && krakenOpen > 0) {
          priceChange24h = Number((((krakenPx - krakenOpen) / krakenOpen) * 100).toFixed(2));
          hasTicker24hChange = true;
        }
      }
      if (high24h <= 0 || low24h <= 0 || high24h === low24h) {
        const kh = Array.isArray(krakenVal?.h) ? parseFloat(krakenVal.h[1] ?? krakenVal.h[0]) : NaN;
        const kl = Array.isArray(krakenVal?.l) ? parseFloat(krakenVal.l[1] ?? krakenVal.l[0]) : NaN;
        if (Number.isFinite(kh) && Number.isFinite(kl) && kh > kl) {
          high24h = kh;
          low24h = kl;
        }
      }
    }

    if (spotQuotes.length < 3) {
      const derPx = Number(deribitVal?.result?.index_price ?? deribitVal?.result?.last_price);
      if (Number.isFinite(derPx) && derPx > 1000) {
        spotQuotes.push({ venue: 'DeribitIndex', price: derPx });
      }
    }
    if (high24h <= 0 || low24h <= 0 || high24h === low24h) {
      const dh = Number(deribitVal?.result?.stats?.high);
      const dl = Number(deribitVal?.result?.stats?.low);
      if (Number.isFinite(dh) && Number.isFinite(dl) && dh > dl) {
        high24h = dh;
        low24h = dl;
      }
    }

    const composite = computeCompositeMedianSpotPrice(spotQuotes);
    // A candle close and a cached tick cannot acquire a new observation time.
    const price = composite.medianPrice;
    if (price === null) throw new Error('No spot quote from any venue');
    if (high24h <= 0 && price > 0) high24h = price;
    if (low24h <= 0 && price > 0) low24h = price;

    // Parse Funding Rate (Binance Futures primary -> OKX Swap -> Deribit Perp -> neutral positive fallback)
    let fundingRate = prevGood?.fundingRate ?? 0.00005;
    const fundingVal = fundingRes.status === 'fulfilled' ? (fundingRes.value as any) : null;
    const okxVal = okxFundingRes.status === 'fulfilled' ? (okxFundingRes.value as any) : null;
    const parsedBinanceFr = fundingVal?.lastFundingRate !== undefined ? parseFloat(fundingVal.lastFundingRate) : NaN;
    const parsedOkxFr = okxVal?.data?.[0]?.fundingRate !== undefined ? parseFloat(okxVal.data[0].fundingRate) : NaN;
    const parsedDeribitFr = deribitVal?.result?.funding_8h !== undefined ? Number(deribitVal.result.funding_8h) : NaN;
    if (Number.isFinite(parsedBinanceFr)) {
      fundingRate = parsedBinanceFr;
    } else if (Number.isFinite(parsedOkxFr)) {
      fundingRate = parsedOkxFr;
    } else if (Number.isFinite(parsedDeribitFr)) {
      fundingRate = parsedDeribitFr;
    }

    // Parse CoinMetrics Live Realized Price (PriceUSD / CapMVRVCur)
    let coinMetricsRealizedPrice: number | undefined = prevGood?.coinMetricsRealizedPrice;
    const cmVal = coinMetricsRes.status === 'fulfilled' ? (coinMetricsRes.value as any) : null;
    const cmRows = Array.isArray(cmVal?.data) ? cmVal.data : [];
    for (let i = cmRows.length - 1; i >= 0; i--) {
      const pUsd = parseFloat(cmRows[i]?.PriceUSD);
      const capMvrv = parseFloat(cmRows[i]?.CapMVRVCur);
      if (Number.isFinite(pUsd) && pUsd > 0 && Number.isFinite(capMvrv) && capMvrv > 0) {
        coinMetricsRealizedPrice = Math.round(pUsd / capMvrv);
        break;
      }
    }

    // Parse Mempool Fees (preserve last-known-good on transient mempool.space timeout)
    let fastestFee = prevGood?.mempool?.fastestFee ?? 3.5;
    let halfHourFee = prevGood?.mempool?.halfHourFee ?? 2.8;
    let economyFee = prevGood?.mempool?.economyFee ?? 1.9;

    const mempoolVal = mempoolRes.status === 'fulfilled' ? (mempoolRes.value as any) : null;
    if (mempoolVal?.halfHourFee) {
      fastestFee = parseFloat(Number(mempoolVal.fastestFee).toFixed(1));
      halfHourFee = parseFloat(Number(mempoolVal.halfHourFee).toFixed(1));
      economyFee = parseFloat(Number(mempoolVal.economyFee).toFixed(1));
    }

    // Parse Fear & Greed
    let fngVal = prevGood?.fearGreed.value ?? 28;
    let labelEn = prevGood?.fearGreed.labelEn ?? 'Fear';
    let labelVi = prevGood?.fearGreed.labelVi ?? 'Sợ Hãi';

    const fngValObj = fngRes.status === 'fulfilled' ? (fngRes.value as any) : null;
    if (fngValObj?.data?.[0]?.value) {
      fngVal = parseInt(fngValObj.data[0].value, 10);
      labelEn = fngValObj.data[0].value_classification || 'Fear';
      if (fngVal <= 25) labelVi = 'Cực Kỳ Sợ Hãi';
      else if (fngVal <= 45) labelVi = 'Sợ Hãi';
      else if (fngVal <= 55) labelVi = 'Trung Lập';
      else if (fngVal <= 75) labelVi = 'Tham Lam';
      else labelVi = 'Cực Kỳ Tham Lam';
    }

    // Daily Candles cascade: Binance -> OKX (reversed to asc) -> Coinbase Exchange US-native (reversed to asc, [ts,low,high,open,close,vol])
    const binanceDailyRaw = dailyKlinesRes.status === 'fulfilled' ? dailyKlinesRes.value : null;
    const okxDailyVal = okxDailyKlinesRes.status === 'fulfilled' ? (okxDailyKlinesRes.value as any) : null;
    const cbDailyVal = coinbaseDailyRes.status === 'fulfilled' ? coinbaseDailyRes.value : null;
    const dailyRaw =
      Array.isArray(binanceDailyRaw) && binanceDailyRaw.length >= 30
        ? binanceDailyRaw
        : Array.isArray(okxDailyVal?.data) && okxDailyVal.data.length >= 30
          ? [...okxDailyVal.data].reverse()
          : Array.isArray(cbDailyVal) && cbDailyVal.length >= 30
            ? [...cbDailyVal].reverse()
            : null;
    const parsedDailyCloses = Array.isArray(dailyRaw)
      ? dailyRaw.map((k: any) => parseFloat(k?.[4])).filter((n) => Number.isFinite(n) && n > 0)
      : [];
    const dailyCloses =
      parsedDailyCloses.length >= 30
        ? parsedDailyCloses
        : prevGood && prevGood.dailyCloses.length >= 30
          ? prevGood.dailyCloses
          : parsedDailyCloses;
    // Keep provenance separate from the existing strategy arrays. The final bar can still be open.
    const dailyBasis: LiveMarketSnapshot['dailyBasis'] = dailyCloses === prevGood?.dailyCloses
      ? prevGood.dailyBasis && {...prevGood.dailyBasis,cached:true}
      : dailyRaw ? {
          source: dailyRaw === binanceDailyRaw ? 'Binance' : Array.isArray(okxDailyVal?.data) && okxDailyVal.data.length >= 30 ? 'OKX' : 'Coinbase',
          receivedAt: Date.now(), count:Math.min(200,dailyCloses.length),
        } : undefined;
    if (!hasTicker24hChange) {
      if (dailyCloses.length >= 2) {
        const prevClose = dailyCloses[dailyCloses.length - 2];
        if (Number.isFinite(prevClose) && prevClose > 0) {
          priceChange24h = Number((((price - prevClose) / prevClose) * 100).toFixed(2));
        } else if (prevGood?.priceChange24h === undefined) {
          priceChange24h = 0;
        }
      } else if (prevGood?.priceChange24h === undefined) {
        priceChange24h = 0;
      }
    }

    // Compute 155D Volume-Weighted STH Cost Basis & 30D Annualized Realized Volatility
    let sthVolSum = 0;
    let sthVolPriceSum = 0;
    if (Array.isArray(dailyRaw)) {
      for (const k of dailyRaw.slice(-155)) {
        const close = parseFloat(k?.[4]);
        const vol = parseFloat(k?.[5]);
        if (Number.isFinite(close) && close > 0 && Number.isFinite(vol) && vol > 0) {
          sthVolSum += vol;
          sthVolPriceSum += vol * close;
        }
      }
    }
    const sth155dVwap =
      sthVolSum > 0 ? Math.round(sthVolPriceSum / sthVolSum) : prevGood?.sth155dVwap;

    let realizedVol30d: number | undefined;
    if (parsedDailyCloses.length >= 30) {
      const last30 = dailyCloses.slice(-30);
      const rets: number[] = [];
      for (let i = 1; i < last30.length; i++) {
        if (last30[i - 1] > 0 && last30[i] > 0) {
          rets.push(Math.log(last30[i] / last30[i - 1]));
        }
      }
      if (rets.length > 5) {
        const meanRet = rets.reduce((a, b) => a + b, 0) / rets.length;
        const variance = rets.reduce((a, r) => a + (r - meanRet) ** 2, 0) / (rets.length - 1);
        const annualized = Math.sqrt(variance * 365);
        if (Number.isFinite(annualized) && annualized >= 0.05) {
          realizedVol30d = Number(annualized.toFixed(4));
        }
      }
    }

    // Weekly Candles cascade: Binance -> OKX (reversed) -> CoinMetrics 1450d Sunday sampling -> cached
    const binanceWeeklyRaw = weeklyKlinesRes.status === 'fulfilled' ? weeklyKlinesRes.value : null;
    const okxWeeklyVal = okxWeeklyKlinesRes.status === 'fulfilled' ? (okxWeeklyKlinesRes.value as any) : null;
    const weeklyRaw =
      Array.isArray(binanceWeeklyRaw) && binanceWeeklyRaw.length >= 30
        ? binanceWeeklyRaw
        : Array.isArray(okxWeeklyVal?.data) && okxWeeklyVal.data.length >= 30
          ? [...okxWeeklyVal.data].reverse()
          : null;
    let weeklyCloses = Array.isArray(weeklyRaw)
      ? weeklyRaw.map((k: any) => parseFloat(k?.[4])).filter((n) => Number.isFinite(n) && n > 0)
      : [];

    let weeklyBasis: LiveMarketSnapshot['weeklyBasis'] = weeklyRaw ? {
      source: weeklyRaw === binanceWeeklyRaw ? 'Binance' : 'OKX', receivedAt:Date.now(), count:Math.min(200,weeklyCloses.length),
    } : undefined;
    if (weeklyCloses.length < 180 && !slow) {
      if (prevGood && prevGood.weeklyCloses.length >= 180) {
        weeklyCloses = prevGood.weeklyCloses;
        weeklyBasis = prevGood.weeklyBasis && {...prevGood.weeklyBasis,cached:true};
      } else {
        const krakenWeekly = await fetchJsonTimed(
          'https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=10080',
          4500
        );
        const kRows = krakenWeekly?.result?.XXBTZUSD;
        if (Array.isArray(kRows) && kRows.length >= 180) {
          const parsed = kRows
            .map((k: any) => parseFloat(k?.[4]))
            .filter((n: number) => Number.isFinite(n) && n > 0);
          if (parsed.length >= 180) {
            weeklyCloses = parsed.slice(-200);
            weeklyBasis = { source: 'Kraken', receivedAt: Date.now(), count: weeklyCloses.length };
          }
        }
      }
    }

    if (slow) {
      weeklyCloses = slow.weeklyCloses;
      weeklyBasis = slow.weeklyBasis && {...slow.weeklyBasis,cached:true};
    }

    const fxVal = fxRes.status === 'fulfilled' ? (fxRes.value as any) : null;
    const officialUsdVnd = slow ? slow.officialUsdVnd :
      fxVal?.rates?.VND && Number(fxVal.rates.VND) > 20000
        ? Math.round(Number(fxVal.rates.VND))
        : defaultOfficial;
    const liveP2P = slow ? { rate:slow.p2pUsdtVnd, source:slow.p2pSource } : await fetchLiveVietnamP2PQuote(officialUsdVnd);
    const p2pUsdtVnd =
      liveP2P?.rate ||
      (officialUsdVnd === defaultVnd ? defaultVnd : Math.round(officialUsdVnd * 1.006));
    const p2pPremiumPercent = parseFloat(
      (((p2pUsdtVnd - officialUsdVnd) / Math.max(1, officialUsdVnd)) * 100).toFixed(2)
    );

    // Compute live 1H price change % from OKX 1H candle -> Coinbase 1H candle fallback
    let pctChange1h = prevGood?.pctChange1h ?? 0;
    const cbHourlyRows =
      coinbaseHourlyRes.status === 'fulfilled' && Array.isArray(coinbaseHourlyRes.value)
        ? coinbaseHourlyRes.value
        : [];
    const ref1hPrice = parseFloat(
      primaryHour ??
        cbHourlyRows[0]?.[3] ??
        cbHourlyRows[1]?.[4] ??
        ''
    );
    if (Number.isFinite(ref1hPrice) && ref1hPrice > 0 && Number.isFinite(price) && price > 0) {
      pctChange1h = Number((((price - ref1hPrice) / ref1hPrice) * 100).toFixed(2));
    }

    const snapshot: LiveMarketSnapshot = {
      price,
      priceChange24h,
      pctChange1h,
      high24h,
      low24h,
      volume24h,
      fundingRate,
      mempool: {
        fastestFee,
        halfHourFee,
        economyFee,
      },
      fearGreed: {
        value: fngVal,
        asOf: fngValObj?.data?.[0]?.value
          ? (Number(fngValObj.data[0].timestamp) > 0 && Number(fngValObj.data[0].timestamp)*1000 <= Date.now()
            ? new Date(Number(fngValObj.data[0].timestamp)*1000).toISOString().slice(0,10) : undefined)
          : prevGood?.fearGreed.asOf,
        labelVi,
        labelEn,
      },
      p2pUsdtVnd,
      p2pSource: liveP2P?.source ?? 'fallback_model',
      officialUsdVnd,
      p2pPremiumPercent,
      // Reuse only candles already fetched. A non-UTC OKX bucket fails the timestamp check.
      dailyClose: previousUtcClose(binanceDailyRaw,'Binance',now) ??
        previousUtcClose(cbDailyVal,'Coinbase',now) ?? previousUtcClose(okxDailyVal?.data,'OKX',now) ??
        (slow ? slow.dailyClose : null),
      dailyCloses,
      weeklyCloses,
      dailyBasis,
      weeklyBasis,
      coinMetricsRealizedPrice,
      sth155dVwap,
      realizedVol30d,
      spotSources: composite.usedVenues,
      spotSpreadPct: composite.spreadPct,
      timestamp: now,
    };

    if (!slow) {
      cachedSnapshot = snapshot;
      lastSnapshotFetchTime = now;
    }
    return snapshot;
  } catch (error) {
    // Leave the original time and venues intact. Never manufacture a cold-start tick.
    if (!force && cachedSnapshot && now >= cachedSnapshot.timestamp &&
        now - cachedSnapshot.timestamp <= DEFAULT_MAX_AGE_MS.spot) return cachedSnapshot;
    throw error;
  }
}
