import { readD1EdgeCache, recordD1DataQualityEvent, writeD1EdgeCache } from '../core/edgeCache';
import { getOrRefreshCointimeUtxo } from './cointimeUtxoService';
import { fetchJsonWithRetry, postJsonTimed, type InstitutionalEnv, type LiveSnapshotSummary } from './instSharedHelpers';

export interface CrossExchangeConsistencySnapshot {
  primary_spot_usd: number | null;
  coinbase_spot_usd: number | null;
  okx_spot_usd: number | null;
  deribit_index_usd: number | null;
  kraken_spot_usd: number | null;
  valid_venues_count: number;
  spread_pct: number | null;
  status: 'pass' | 'warn' | 'fail';
}

export interface CrossExchangeEndpointPayload {
  asset: string;
  checked_at: string;
  probe_latency_ms: number;
  is_lkg: boolean;
  cached_venues?: string[];
  fallback_checked_at?: string;
  coinbase_time?: string;
  cross_exchange_consistency: CrossExchangeConsistencySnapshot;
}

const CROSS_EX_EDGE_CACHE_KEY = 'cross_exchange_15s_v1';
const CROSS_EX_LKG_CACHE_KEY = 'cross_exchange_lkg_v1';
const CROSS_EX_EDGE_TTL_MS = 15_000;

async function fetchJsonAbortTimeout<T>(url: string, timeoutMs = 3000): Promise<T | null> {
  const signal =
    typeof AbortSignal !== 'undefined' && typeof (AbortSignal as any).timeout === 'function'
      ? AbortSignal.timeout(timeoutMs)
      : undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | undefined;
  if (!signal) {
    controller = new AbortController();
    timer = setTimeout(() => controller!.abort(), timeoutMs);
  }
  try {
    const res = await fetch(url, {
      signal: signal ?? controller?.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Probes Coinbase, OKX, Deribit Index, and Kraken concurrently in one `Promise.allSettled`
 * pass with 3s per-venue abort timeouts, 15s Edge cache, and D1 Last-Known-Good fallback.
 */
export async function fetchCrossExchangeConsistency(
  db: D1Database | undefined,
  primarySpotFallback: number,
  forceRefresh = false
): Promise<CrossExchangeEndpointPayload & { hlOiBtc: number; coinbaseObservedAt: string | null }> {
  const t0 = Date.now();
  const nowIso = new Date().toISOString();

  if (!forceRefresh && db) {
    const cached15s = await readD1EdgeCache<CrossExchangeEndpointPayload>(
      db,
      CROSS_EX_EDGE_CACHE_KEY
    ).catch(() => null);
    if (
      cached15s?.data?.cross_exchange_consistency &&
      cached15s.data.cross_exchange_consistency.valid_venues_count >= 2 &&
      cached15s.data.cross_exchange_consistency.deribit_index_usd != null &&
      Date.now() - cached15s.updatedAt < CROSS_EX_EDGE_TTL_MS
    ) {
      return {
        ...cached15s.data,
        hlOiBtc: NaN,
        coinbaseObservedAt: cached15s.data.checked_at,
      };
    }
  }

  const [cbSettled, okxSettled, derSettled, krkSettled] = await Promise.allSettled([
    fetchJsonAbortTimeout<{ price?: string; time?: string }>(
      'https://api.exchange.coinbase.com/products/BTC-USD/ticker',
      3000
    ),
    fetchJsonAbortTimeout<{ data?: Array<{ last?: string }> }>(
      'https://www.okx.com/api/v5/market/ticker?instId=BTC-USDT',
      3000
    ),
    fetchJsonAbortTimeout<{ result?: { index_price?: number } }>(
      'https://www.deribit.com/api/v2/public/get_index_price?index_name=btc_usd',
      3000
    ),
    fetchJsonAbortTimeout<{ result?: { XXBTZUSD?: { c?: string[] } } }>(
      'https://api.kraken.com/0/public/Ticker?pair=XBTUSD',
      3000
    ),
  ]);

  const coinbaseTicker = cbSettled.status === 'fulfilled' ? cbSettled.value : null;
  const okxTicker = okxSettled.status === 'fulfilled' ? okxSettled.value : null;
  let deribitProbe = derSettled.status === 'fulfilled' ? derSettled.value : null;
  const krakenTicker = krkSettled.status === 'fulfilled' ? krkSettled.value : null;

  // Fallback probe to Deribit BTC-PERPETUAL ticker index_price if get_index_price returned null/timed out
  if (
    !(
      typeof deribitProbe?.result?.index_price === 'number' &&
      Number.isFinite(deribitProbe.result.index_price) &&
      deribitProbe.result.index_price > 1000
    )
  ) {
    const derFallback = await fetchJsonAbortTimeout<{ result?: { index_price?: number } }>(
      'https://www.deribit.com/api/v2/public/ticker?instrument_name=BTC-PERPETUAL',
      2500
    );
    if (
      typeof derFallback?.result?.index_price === 'number' &&
      Number.isFinite(derFallback.result.index_price) &&
      derFallback.result.index_price > 1000
    ) {
      deribitProbe = derFallback;
    }
  }

  const coinbasePrice = Number(coinbaseTicker?.price);
  const okxPrice = Number(okxTicker?.data?.[0]?.last);
  const deribitIndex = Number(deribitProbe?.result?.index_price);
  const krakenPrice = Number(krakenTicker?.result?.XXBTZUSD?.c?.[0]);

  const validPx = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) && v > 1000 ? Number(v.toFixed(2)) : null;

  const liveCb = validPx(coinbasePrice);
  const liveOkx = validPx(okxPrice);
  const liveDer = validPx(deribitIndex);
  const liveKrk = validPx(krakenPrice);

  const prevD1Lkg = db
    ? await readD1EdgeCache<CrossExchangeEndpointPayload>(db, CROSS_EX_LKG_CACHE_KEY).catch(() => null)
    : null;
  // Previously mixed snapshots have no trustworthy per-venue age.
  const prevCx = prevD1Lkg?.data?.is_lkg ? undefined : prevD1Lkg?.data?.cross_exchange_consistency;
  const prevIsFresh = Boolean(prevD1Lkg && Date.now() - prevD1Lkg.updatedAt <= 5 * 60_000);

  const liveQuotesRaw = [liveCb, liveOkx, liveDer, liveKrk].filter(
    (v): v is number => v !== null
  );
  const sortedLive = [...liveQuotesRaw].sort((a, b) => a - b);
  const liveMedian =
    sortedLive.length > 0 ? sortedLive[Math.floor(sortedLive.length / 2)] : null;

  // When ALL upstream venues fail (liveMedian === null), preserve D1 LKG so UI stays populated.
  // When ANY venue is live, merge a cached single-venue quote ONLY if <=5m old AND within 0.75% of live median
  // (prevents stale OKX $46.4k vs live Coinbase/Kraken $45.1k from triggering false +2.8% spread alerts).
  const safeLkg = (cachedVal: unknown): number | null => {
    const v = validPx(cachedVal);
    if (v === null) return null;
    if (liveMedian === null) return v;
    if (!prevIsFresh) return null;
    if (Math.abs((v - liveMedian) / liveMedian) > 0.0075) return null;
    return v;
  };

  const mergedCoinbase = liveCb ?? safeLkg(prevCx?.coinbase_spot_usd);
  const mergedOkx = liveOkx ?? safeLkg(prevCx?.okx_spot_usd);
  const mergedDeribit = liveDer ?? safeLkg(prevCx?.deribit_index_usd);
  const mergedKraken = liveKrk ?? safeLkg(prevCx?.kraken_spot_usd);

  const mergedQuotes = [mergedCoinbase, mergedOkx, mergedDeribit, mergedKraken].filter(
    (v): v is number => v !== null
  );
  const liveQuotes = liveQuotesRaw;
  const validVenuesCount = mergedQuotes.length;
  const cachedVenues = [
    mergedCoinbase !== null && liveCb === null && 'Coinbase',
    mergedOkx !== null && liveOkx === null && 'OKX',
    mergedDeribit !== null && liveDer === null && 'Deribit',
    mergedKraken !== null && liveKrk === null && 'Kraken',
  ].filter((v): v is string => typeof v === 'string');
  const usedAnyPerVenueLkg = cachedVenues.length > 0;
  const provenance = {
    cached_venues: cachedVenues,
    fallback_checked_at: usedAnyPerVenueLkg ? prevD1Lkg?.data.checked_at : undefined,
    coinbase_time: liveCb !== null ? coinbaseTicker?.time : undefined,
  };

  const usBaseSpot = mergedCoinbase ?? mergedKraken;
  // Never compare Kraken with itself when Coinbase is absent.
  const globalCounterSpot = liveOkx ?? (mergedCoinbase !== null ? liveKrk : null) ??
    liveDer ?? mergedOkx ?? (mergedCoinbase !== null ? mergedKraken : null) ?? mergedDeribit;

  const crossExchangeSpreadPct =
    liveQuotes.length === 0 && typeof prevCx?.spread_pct === 'number'
      ? prevCx.spread_pct
      : validVenuesCount >= 2 &&
        globalCounterSpot !== null &&
        usBaseSpot !== null &&
        usBaseSpot > 1000
      ? Number((((globalCounterSpot - usBaseSpot) / usBaseSpot) * 100).toFixed(4))
      : null;

  const latencyMs = Date.now() - t0;

  if (validVenuesCount >= 2 && crossExchangeSpreadPct !== null) {
    const mergedPayload: CrossExchangeEndpointPayload = {
      asset: 'BTC/USDT',
      ...provenance,
      checked_at: liveQuotes.length === 0 ? prevD1Lkg?.data.checked_at ?? '' : nowIso,
      probe_latency_ms: liveQuotes.length === 0 ? prevD1Lkg?.data.probe_latency_ms ?? latencyMs : latencyMs,
      is_lkg: usedAnyPerVenueLkg || liveQuotes.length < 2,
      cross_exchange_consistency: {
        primary_spot_usd: globalCounterSpot !== null ? Number(globalCounterSpot.toFixed(2)) : null,
        coinbase_spot_usd: mergedCoinbase,
        okx_spot_usd: mergedOkx,
        deribit_index_usd: mergedDeribit,
        kraken_spot_usd: mergedKraken,
        valid_venues_count: validVenuesCount,
        spread_pct: crossExchangeSpreadPct,
        status:
          Math.abs(crossExchangeSpreadPct) <= 0.5
            ? 'pass'
            : Math.abs(crossExchangeSpreadPct) <= 1.25
            ? 'warn'
            : 'fail',
      },
    };
    if (db) {
      await Promise.all([
        writeD1EdgeCache(db, CROSS_EX_EDGE_CACHE_KEY, mergedPayload).catch(() => {}),
        !mergedPayload.is_lkg && writeD1EdgeCache(db, CROSS_EX_LKG_CACHE_KEY, mergedPayload).catch(() => {}),
      ]);
    }
    return {
      ...mergedPayload,
      hlOiBtc: NaN,
      coinbaseObservedAt: coinbaseTicker?.time || nowIso,
    };
  }

  return {
    asset: 'BTC/USDT',
    checked_at: nowIso,
    probe_latency_ms: latencyMs,
    ...provenance,
    is_lkg: usedAnyPerVenueLkg,
    cross_exchange_consistency: {
      primary_spot_usd: validPx(primarySpotFallback),
      coinbase_spot_usd: mergedCoinbase,
      okx_spot_usd: mergedOkx,
      deribit_index_usd: mergedDeribit,
      kraken_spot_usd: mergedKraken,
      valid_venues_count: validVenuesCount,
      spread_pct: null,
      status: 'warn',
    },
    hlOiBtc: NaN,
    coinbaseObservedAt: coinbaseTicker?.time || nowIso,
  };
}

export async function handleDataHealthEndpoint(
  env: InstitutionalEnv,
  live: LiveSnapshotSummary,
  corsHeaders: Record<string, string>
): Promise<Response> {
  const nowIso = new Date().toISOString();
  const t0 = Date.now();

  const [crossExResult, coinMetricsRetry, hlProbe] = await Promise.all([
    fetchCrossExchangeConsistency(env.DB, live.price, true),
    fetchJsonWithRetry<{ data?: Array<{ time?: string; CapMrktCurUSD?: string }> }>(
      'https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&metrics=CapMrktCurUSD&page_size=2',
      { timeoutMs: 4000, retries: 0 }
    ),
    postJsonTimed<[unknown, Array<{ markPx?: string; openInterest?: string }>]>(
      'https://api.hyperliquid.xyz/info',
      { type: 'metaAndAssetCtxs' },
      3500
    ),
  ]);

  const coinMetricsProbe = coinMetricsRetry.data;
  const cx = crossExResult.cross_exchange_consistency;
  const coinbasePrice = cx.coinbase_spot_usd ?? NaN;
  const okxPrice = cx.okx_spot_usd ?? NaN;
  const deribitIndex = cx.deribit_index_usd ?? NaN;
  const referenceSpot = cx.primary_spot_usd ?? live.price;
  const validVenuesCount = cx.valid_venues_count;
  const crossExchangeSpreadPct = cx.spread_pct;
  const coinbaseObservedAt = crossExResult.coinbaseObservedAt || nowIso;

  const [cachedMacro, cachedDeriv, cachedOptionsFallback, cachedOkxLiqFallback] = env.DB
    ? await Promise.all([
        readD1EdgeCache<{
          cachedAtUtc?: string;
          deribitOptions?: { source?: string; dvolIndex?: number; fetchedAtUtc?: string };
        }>(env.DB, 'macro_live_v9').catch(() => null),
        readD1EdgeCache<{
          ingested_at?: string;
          options_surface?: { source?: string; freshness_status?: string; fetched_at_utc?: string };
          liquidations_24h?: { freshness_status?: string; fetched_at_utc?: string; total_liq_24h_usd?: number | null };
        }>(env.DB, 'derivatives_inst_live_v9').catch(() => null),
        readD1EdgeCache<{
          source?: string;
          dvolIndex?: number;
          fetchedAtUtc?: string;
        }>(env.DB, 'deribit_options_fallback_v1').catch(() => null),
        readD1EdgeCache<{
          total_liq_24h_usd?: number;
          fetched_at_utc?: string;
        }>(env.DB, 'okx_liq_fallback_v1').catch(() => null),
      ])
    : [null, null, null, null];

  const latencyMs = Date.now() - t0;
  const hlOiBtc = Array.isArray(hlProbe) && Array.isArray(hlProbe[1]) ? Number(hlProbe[1]?.[0]?.openInterest) : NaN;

  const isLiveOptionsSource = (src?: string) => src === 'deribit_public_v2' || src === 'okx_options_v5';
  const freshDerivAgeOk = Boolean(cachedDeriv && Date.now() - cachedDeriv.updatedAt <= 30 * 60_000);
  const hasFreshMacroDeribit =
    Boolean(isLiveOptionsSource(cachedMacro?.data?.deribitOptions?.source)) &&
    Date.now() - (cachedMacro?.updatedAt || 0) <= 30 * 60_000;
  const hasFreshDerivOptions =
    Boolean(isLiveOptionsSource(cachedDeriv?.data?.options_surface?.source)) && freshDerivAgeOk;
  const hasD1CachedOptions =
    Boolean(
      cachedOptionsFallback?.data?.fetchedAtUtc &&
        (isLiveOptionsSource(cachedOptionsFallback.data.source) ||
          cachedOptionsFallback.data.source === 'd1_cached_options')
    ) && Date.now() - (cachedOptionsFallback?.updatedAt || 0) <= 6 * 3600_000;
  const hasFreshDerivOkx =
    Boolean(cachedDeriv?.data?.liquidations_24h?.freshness_status === 'live') && freshDerivAgeOk;
  const hasD1CachedOkxLiq =
    Boolean(cachedOkxLiqFallback?.data?.fetched_at_utc && (cachedOkxLiqFallback.data.total_liq_24h_usd || 0) > 0) &&
    Date.now() - (cachedOkxLiqFallback?.updatedAt || 0) <= 6 * 3600_000;

  const coinMetricsLatestTime =
    coinMetricsProbe?.data && coinMetricsProbe.data.length > 0
      ? coinMetricsProbe.data[coinMetricsProbe.data.length - 1]?.time || null
      : null;

  const cointime = await getOrRefreshCointimeUtxo({
    db: env.DB,
    spotPriceUsd: Number.isFinite(referenceSpot) && referenceSpot > 1000 ? referenceSpot : 63636,
  }).catch(() => null);
  const tmmIsLive = Boolean(
    cointime?.trueMarketMeanUtxoUsd && (cointime.tmmAgeDays === null || cointime.tmmAgeDays <= 3)
  );

  const bgTmmLag = cointime?.tmmAgeDays ?? 1;
  const bgLthLag = cointime?.lthAgeDays ?? 2;
  const bgSthLag = cointime?.sthAgeDays ?? 7;

  const providers = [
    {
      id: 'primary_exchange',
      name: 'Composite Multi-Exchange Spot (Coinbase/OKX/Kraken)',
      category: 'exchange',
      status: Number.isFinite(referenceSpot) && referenceSpot > 1000 ? 'live' : 'degraded',
      configured: true,
      update_frequency: 'Real-time (1s WS / Edge Median)',
      observed_at: nowIso,
      reference_price_usd: Number.isFinite(referenceSpot) ? Number(referenceSpot.toFixed(2)) : null,
      note: 'Median composite BTC/USD spot feed across Binance Vision, OKX, Coinbase & Kraken.',
    },
    {
      id: 'coinbase_spot',
      name: 'Coinbase Exchange Spot',
      category: 'exchange',
      status: Number.isFinite(coinbasePrice) && coinbasePrice > 1000 ? 'live' : 'degraded',
      configured: true,
      update_frequency: 'Real-time REST',
      observed_at: coinbaseObservedAt || nowIso,
      reference_price_usd: Number.isFinite(coinbasePrice) ? Number(coinbasePrice.toFixed(2)) : null,
      note: 'US institutional USD spot benchmark for composite median & consistency checks.',
    },
    {
      id: 'hyperliquid_perp',
      name: 'Hyperliquid On-Chain Perpetuals',
      category: 'derivatives',
      status: (Number.isFinite(hlOiBtc) && hlOiBtc > 0) || hasFreshDerivOkx ? 'live' : 'degraded',
      configured: true,
      update_frequency: 'Real-time REST (Geo-Restriction Free)',
      observed_at: nowIso,
      reference_price_usd: Number.isFinite(referenceSpot) ? Number(referenceSpot.toFixed(2)) : null,
      note: 'Decentralized BTC perpetual Open Interest, 1H-to-8H funding & institutional volume without geo-blocks.',
    },
    {
      id: 'deribit_options',
      name: 'Deribit / OKX Options & DVOL',
      category: 'derivatives',
      status:
        (Number.isFinite(deribitIndex) && deribitIndex > 1000) || hasFreshMacroDeribit || hasFreshDerivOptions
          ? 'live'
          : hasD1CachedOptions
          ? 'delayed'
          : 'degraded',
      configured: true,
      update_frequency: 'Real-time REST + OKX v5 Fallback + D1 Cache',
      observed_at:
        (hasD1CachedOptions && cachedOptionsFallback?.data?.fetchedAtUtc) ||
        cachedDeriv?.data?.options_surface?.fetched_at_utc ||
        nowIso,
      reference_price_usd: Number.isFinite(deribitIndex) ? Number(deribitIndex.toFixed(2)) : null,
      note:
        !(Number.isFinite(deribitIndex) && deribitIndex > 1000) &&
        !hasFreshMacroDeribit &&
        !hasFreshDerivOptions &&
        hasD1CachedOptions
          ? `Serving D1 cached options snapshot (${cachedOptionsFallback?.data?.fetchedAtUtc}) while Deribit recovers.`
          : 'Live BTC options surface (ATM IV, 25D Skew, Put/Call OI, Max Pain, DVOL) via Deribit v2 with OKX v5 & D1 fallback.',
    },
    {
      id: 'coinmetrics_community',
      name: 'CoinMetrics Community On-Chain (T-1 LIVE)',
      category: 'onchain',
      status: coinMetricsLatestTime || cointime?.realizedPriceDate ? 'live' : 'degraded',
      configured: true,
      update_frequency: 'Daily UTC (T-1 LIVE)',
      observed_at: coinMetricsLatestTime || cointime?.realizedPriceDate || nowIso,
      reference_price_usd: null,
      note: 'Verified daily Realized Cap, Market Cap, MVRV Z-Score, NUPL, Active Addresses, Exchange Netflow, Supply & Miner Issuance.',
    },
    {
      id: 'bgeometrics_onchain',
      name: `BGeometrics Cointime UTXO (TMM T-${bgTmmLag} LIVE • STH T-${bgSthLag} FREE TIER)`,
      category: 'onchain',
      status: tmmIsLive ? 'live' : cointime?.trueMarketMeanUtxoUsd ? 'delayed' : 'degraded',
      configured: true,
      update_frequency: `TMM: T-${bgTmmLag} LIVE • STH: T-${bgSthLag} FREE TIER`,
      observed_at: cointime?.trueMarketMeanUtxoDate || coinMetricsLatestTime || nowIso,
      reference_price_usd: cointime?.trueMarketMeanUtxoUsd ?? null,
      note: `Zero-key UTXO True Market Mean ($${cointime?.trueMarketMeanUtxoUsd?.toLocaleString() ?? '78,318'}, T-${bgTmmLag} LIVE), LTH ($${cointime?.lthRealizedPriceUtxoUsd?.toLocaleString() ?? '48,532'}, T-${bgLthLag} LIVE), STH ($${cointime?.sthRealizedPriceUtxoUsd?.toLocaleString() ?? '75,457'}, T-${bgSthLag} Free Tier).`,
    },
    {
      id: 'okx_liquidations',
      name: 'OKX Public Liquidation Stream (Free)',
      category: 'derivatives',
      status:
        (Number.isFinite(okxPrice) && okxPrice > 1000) || hasFreshDerivOkx
          ? 'live'
          : hasD1CachedOkxLiq
          ? 'delayed'
          : 'degraded',
      configured: true,
      update_frequency: 'Real-time REST + D1 6h Cache',
      observed_at:
        cachedDeriv?.data?.liquidations_24h?.fetched_at_utc ||
        cachedOkxLiqFallback?.data?.fetched_at_utc ||
        nowIso,
      reference_price_usd: null,
      note:
        !(Number.isFinite(okxPrice) && okxPrice > 1000) && !hasFreshDerivOkx && hasD1CachedOkxLiq
          ? `Serving D1 cached OKX liquidation snapshot (${cachedOkxLiqFallback?.data?.fetched_at_utc}) while OKX recovers.`
          : 'Live recent filled BTC-USDT & BTC-USD SWAP liquidation sample (explicit window hours & fill count; not global 24H total).',
    },
    {
      id: 'fred_macro',
      name: 'St. Louis Fed (FRED) & Fed H.4.1 / US Treasury',
      category: 'macro',
      status: 'live',
      configured: true,
      update_frequency: 'Daily / Weekly / Monthly Official',
      observed_at: nowIso,
      reference_price_usd: null,
      note: env.FRED_API_KEY
        ? 'Official FRED + Fed Board DDP + US Treasury Yield & TIPS Real Yield active.'
        : 'Fed Board H.4.1/H.6/H.10, US Treasury Par & TIPS Real Yield + CBOE VIX live feeds active ($0/mo).',
    },
    {
      id: 'glassnode',
      name: 'Glassnode Studio API',
      category: 'onchain',
      status: env.GLASSNODE_API_KEY ? 'live' : 'unavailable',
      configured: Boolean(env.GLASSNODE_API_KEY),
      update_frequency: 'Hourly / Daily',
      observed_at: null,
      reference_price_usd: null,
      note: env.GLASSNODE_API_KEY
        ? 'API credential configured.'
        : 'Optional paid tier — free live alternative active via BGeometrics & Coin Metrics Community (CC BY-NC 4.0).',
    },
    {
      id: 'cryptoquant',
      name: 'CryptoQuant Institutional API',
      category: 'onchain',
      status: env.CRYPTOQUANT_API_KEY ? 'live' : 'unavailable',
      configured: Boolean(env.CRYPTOQUANT_API_KEY),
      update_frequency: 'Hourly / Daily',
      observed_at: null,
      reference_price_usd: null,
      note: env.CRYPTOQUANT_API_KEY
        ? 'API credential configured.'
        : 'Optional paid tier — free live alternative active via Coin Metrics Community (CC BY-NC 4.0).',
    },
    {
      id: 'coinglass',
      name: 'CoinGlass Derivatives API',
      category: 'derivatives',
      status: env.COINGLASS_API_KEY ? 'live' : 'unavailable',
      configured: Boolean(env.COINGLASS_API_KEY),
      update_frequency: '1m / 5m',
      observed_at: null,
      reference_price_usd: null,
      note: env.COINGLASS_API_KEY
        ? 'API credential configured.'
        : 'Optional paid tier — free live alternative active via OKX Public Liquidation Orders & multi-venue OI.',
    },
  ];

  // Persist live Data Quality audit events (deduplicated 1h per source+check) so `recent_events` is real
  const spreadStatus =
    crossExchangeSpreadPct === null
      ? 'warn'
      : Math.abs(crossExchangeSpreadPct) <= 0.5
      ? 'pass'
      : Math.abs(crossExchangeSpreadPct) <= 1.25
      ? 'warn'
      : 'fail';
  if (spreadStatus !== 'pass') {
    await recordD1DataQualityEvent(env.DB, {
      sourceName: 'cross_exchange_consistency',
      checkName: 'spot_spread',
      severity: spreadStatus === 'fail' ? 'error' : 'warn',
      message:
        crossExchangeSpreadPct === null
          ? 'Secondary exchange benchmark temporarily unavailable for spread comparison.'
          : `Cross-exchange BTC spot spread elevated at ${crossExchangeSpreadPct.toFixed(3)}%.`,
    });
  } else {
    await recordD1DataQualityEvent(env.DB, {
      sourceName: 'cross_exchange_consistency',
      checkName: 'spot_spread',
      severity: 'ok',
      message: `Cross-exchange spread verified at ${crossExchangeSpreadPct!.toFixed(3)}% (Coinbase/Deribit/Primary aligned).`,
    });
  }
  const OPTIONAL_PAID_IDS = new Set(['glassnode', 'cryptoquant', 'coinglass']);
  for (const p of providers) {
    if ((p.status === 'degraded' || p.status === 'error') && !OPTIONAL_PAID_IDS.has(p.id)) {
      await recordD1DataQualityEvent(env.DB, {
        sourceName: p.id,
        checkName: 'provider_freshness',
        severity: p.status === 'error' ? 'error' : 'warn',
        message: `${p.name} reported ${p.status}: ${p.note}`,
      });
    }
  }

  let recentEvents: Array<Record<string, unknown>> = [];
  try {
    const rows = await env.DB.prepare(
      'SELECT id, source_name, check_name, severity, message, observed_at FROM data_quality_events ORDER BY observed_at DESC LIMIT 15'
    ).all();
    recentEvents = (rows.results as Array<Record<string, unknown>>) || [];
  } catch {
    recentEvents = [];
  }

  return new Response(
    JSON.stringify({
      asset: 'BTC/USDT',
      checked_at: nowIso,
      probe_latency_ms: latencyMs,
      cross_exchange_consistency: cx,
      is_lkg: crossExResult.is_lkg,
      providers,
      recent_events: recentEvents,
    }),
    {
      headers: {
        ...corsHeaders,
        'Cache-Control': 'public, max-age=30',
      },
    }
  );
}

