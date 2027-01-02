import { readD1EdgeCache, writeD1EdgeCache } from '../core/edgeCache';
import { isDeribitInCooldown, markDeribitRateLimited } from './deribitRateGuard';
import { fetchLiveDeribitOptionsSurface } from './deribitOptionsService';
import {
  computeOi24hChanges,
  fetchCmeBitcoinFuturesOi,
  fetchCoinGeckoBtcDerivativesFallback,
  fetchOi30dDivergenceComparison,
} from './globalOiEnrichmentService';
import { normalizeOiVenueId } from '../../../src/domain/quant/dataContractGuards';
import { fetchLiveEstimatedLiquidationHeatmap } from './liquidationHeatmapService';
import {
  extractKeyLiquidationLevels,
  fetchCoinbasePremiumIndex,
  fetchTakerBuyRatios,
} from './coinbasePremiumService';
import { upsertD1TelemetrySnapshot } from './instResearchStorageService';
import {
  fetchJsonTimed,
  fetchJsonWithRetry,
  postJsonTimed,
  type FreshnessStatus,
  type InstitutionalEnv,
  type LiveSnapshotSummary,
} from './instSharedHelpers';

export function classifyDerivativesDivergence(params: {
  priceChange24hPct: number;
  avgFunding8hPct: number;
  avgBasisBps: number;
}): {
  divergenceCode:
    | 'NEW_LONGS_BUILDUP'
    | 'SHORT_COVERING_SQUEEZE'
    | 'NEW_SHORTS_PRESSURE'
    | 'LONG_LIQUIDATION_FLUSH';
  divergenceLabelVi: string;
  divergenceLabelEn: string;
  divergenceDetailVi: string;
  divergenceDetailEn: string;
} {
  const priceUp = params.priceChange24hPct >= 0;
  // Require positive perpetual funding (or non-negative funding with elevated futures basis >8 bps)
  // so mildly positive quarterly basis during negative-funding selloffs never masquerades as long crowding.
  const leverageBuilding =
    params.avgFunding8hPct > 0.005 || (params.avgFunding8hPct >= 0 && params.avgBasisBps > 8);

  if (priceUp && leverageBuilding) {
    return {
      divergenceCode: 'NEW_LONGS_BUILDUP',
      divergenceLabelVi: 'Giá Tăng + Đòn Bẩy Long Mở Mới (Trend Build-up)',
      divergenceLabelEn: 'Price Up + Fresh Long Build-up',
      divergenceDetailVi:
        'Giá đi lên cùng Funding dương & Basis mở rộng: dòng tiền phái sinh thuận xu hướng tăng, cần theo dõi ngưỡng quá nóng > 30%/năm.',
      divergenceDetailEn:
        'Rising price paired with positive funding and expanding basis indicates trend-aligned long positioning.',
    };
  }
  if (priceUp && !leverageBuilding) {
    return {
      divergenceCode: 'SHORT_COVERING_SQUEEZE',
      divergenceLabelVi: 'Giá Tăng + Funding Nén/Âm (Spot-Led / Short Squeeze)',
      divergenceLabelEn: 'Price Up + Compressed Funding (Spot-Led / Short Squeeze)',
      divergenceDetailVi:
        'Giá tăng nhưng đòn bẩy Long chưa phình to — cấu trúc tăng lành mạnh do Spot dẫn dắt hoặc Short đóng lệnh.',
      divergenceDetailEn:
        'Spot-driven rally or short-covering squeeze with restrained perpetual crowding — structurally healthy.',
    };
  }
  if (!priceUp && leverageBuilding) {
    return {
      divergenceCode: 'NEW_SHORTS_PRESSURE',
      divergenceLabelVi: 'Giá Giảm + Đòn Bẩy Chưa Xả Hết (Long Crowding Risk)',
      divergenceLabelEn: 'Price Down + Residual Leverage (Crowded Long Risk)',
      divergenceDetailVi:
        'Giá điều chỉnh nhưng Funding vẫn dương — cẩn trọng rủi ro quét thanh lý Long trước khi tạo đáy bền.',
      divergenceDetailEn:
        'Declining price while funding remains positive leaves residual long liquidation risk.',
    };
  }
  return {
    divergenceCode: 'LONG_LIQUIDATION_FLUSH',
    divergenceLabelVi: 'Giá Giảm + Xả Đòn Bẩy / Funding Nén (Deleveraging Flush)',
    divergenceLabelEn: 'Price Down + Leverage Flush (Deleveraging)',
    divergenceDetailVi:
      'Đòn bẩy phái sinh được làm sạch khi giá giảm — thường xuất hiện gần vùng đáy cục bộ cho tích sản Spot.',
    divergenceDetailEn:
      'Speculative leverage flushed during drawdown — historically constructive for spot accumulation.',
  };
}

const safeSettled = <T>(p: Promise<T>, fallback: T): Promise<T> =>
  p.catch(() => fallback);

const retry = <T>(url: string, timeoutMs = 2500, retries = 0) =>
  safeSettled(
    fetchJsonWithRetry<T>(url, { timeoutMs, retries }),
    { data: null, status: null, geoBlocked: false } as {
      data: T | null;
      status: number | null;
      geoBlocked: boolean;
    }
  );
async function collectVenues(db?: D1Database) {
  const deribitCoolingDown = await isDeribitInCooldown(db);
  // Split upstream derivatives fetches into <= 4 concurrent sockets per batch with backoff retries
  // & HTTP 451 geo-block short-circuiting to stay under Cloudflare Workers' 6-socket cap & avoid timeouts.
  const [okxOiRetry, okxCoinOiRetry, okxFundingRetry, okxMarkRetry] = await Promise.all([
    retry<{ data?: Array<{ oiUsd?: string; oiCcy?: string }> }>(
      'https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=BTC-USDT-SWAP',
      2500
    ),
    retry<{ data?: Array<{ oiUsd?: string; oiCcy?: string }> }>(
      'https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=BTC-USD-SWAP',
      2500
    ),
    retry<{ data?: Array<{ fundingRate?: string }> }>(
      'https://www.okx.com/api/v5/public/funding-rate?instId=BTC-USDT-SWAP',
      2500
    ),
    retry<{ data?: Array<{ markPx?: string }> }>(
      'https://www.okx.com/api/v5/public/mark-price?instType=SWAP&instId=BTC-USDT-SWAP',
      2500
    ),
  ]);

  const [okxLsRetry, deribitPerpRetry, bitgetTickerRetry, gateContractRetry] = await Promise.all([
    retry<{ data?: Array<[string, string]> }>(
      'https://www.okx.com/api/v5/rubik/stat/contracts/long-short-account-ratio?ccy=BTC&period=1H',
      2500
    ),
    deribitCoolingDown
      ? Promise.resolve({ data: null, status: 429, geoBlocked: false })
      : retry<{
          result?: {
            open_interest?: number;
            funding_8h?: number;
            mark_price?: number;
            underlying_price?: number;
          };
        }>(
          'https://www.deribit.com/api/v2/public/ticker?instrument_name=BTC-PERPETUAL',
          2800
        ),
    retry<{
      data?: Array<{
        holdingAmount?: string;
        fundingRate?: string;
        markPrice?: string;
      }>;
    }>(
      'https://api.bitget.com/api/v2/mix/market/ticker?symbol=BTCUSDT&productType=USDT-FUTURES',
      2500
    ),
    retry<{
      quanto_multiplier?: string;
      funding_rate?: string;
      mark_price?: string;
      position_size?: number;
    }>('https://api.gateio.ws/api/v4/futures/usdt/contracts/BTC_USDT', 2500),
  ]);

  const [gateStatsRes, hyperliquidRes, mexcTickerRetry, kucoinContractRetry] = await Promise.all([
    safeSettled(
      fetchJsonTimed<Array<{ lsr_account?: number; lsr_taker?: number }>>(
        'https://api.gateio.ws/api/v4/futures/usdt/contract_stats?contract=BTC_USDT&limit=1',
        2500
      ),
      null
    ),
    safeSettled(
      postJsonTimed<
        [
          { universe?: Array<{ name?: string }> },
          Array<{ openInterest?: string; funding?: string; markPx?: string; dayNtlVlm?: string; premium?: string }>
        ]
      >('https://api.hyperliquid.xyz/info', { type: 'metaAndAssetCtxs' }, 3000),
      null
    ),
    retry<{
      data?: { holdVol?: number; fairPrice?: number; fundingRate?: number };
    }>('https://contract.mexc.com/api/v1/contract/ticker?symbol=BTC_USDT', 2500),
    retry<{
      data?: { openInterest?: string | number; multiplier?: number; markPrice?: number; fundingFeeRate?: number };
    }>('https://api-futures.kucoin.com/api/v1/contracts/XBTUSDTM', 2800),
  ]);

  const [htxOiRetry, bingxOiRetry, krakenTickerRetry, bybitTickerRetry] = await Promise.all([
    retry<{
      data?: Array<{ value?: number; amount?: number }>;
    }>('https://api.hbdm.com/linear-swap-api/v1/swap_open_interest?contract_code=BTC-USDT', 2500),
    retry<{
      data?: { openInterest?: string | number };
    }>('https://open-api.bingx.com/openApi/swap/v2/quote/openInterest?symbol=BTC-USDT', 2500),
    retry<{
      ticker?: { symbol?: string; openInterest?: number; markPrice?: number; fundingRate?: number };
      tickers?: Array<{ symbol?: string; openInterest?: number; markPrice?: number }>;
    }>('https://futures.kraken.com/derivatives/api/v3/tickers/PF_XBTUSD', 2800),
    retry<{
      result?: { list?: Array<{ openInterestValue?: string; fundingRate?: string; markPrice?: string }> };
    }>('https://api.bybit.com/v5/market/tickers?category=linear&symbol=BTCUSDT', 2000),
  ]);

  const [whitebitDirectRetry, okxFutOiRetry, okxLiqUsdtRetry, okxLiqUsdRetry] = await Promise.all([
    retry<{
      result?: Array<{
        ticker_id?: string;
        open_interest?: string | number;
        mark_price?: string | number;
        funding_rate?: string | number;
      }>;
    }>('https://whitebit.com/api/v4/public/futures', 3000),
    retry<{ data?: Array<{ oiUsd?: string; oiCcy?: string }> }>(
      'https://www.okx.com/api/v5/public/open-interest?instType=FUTURES&uly=BTC-USD',
      2500
    ),
    retry<{
      data?: Array<{
        details?: Array<{ posSide?: string; bkPx?: string; sz?: string; ts?: string; time?: number }>;
      }>;
    }>(
      'https://www.okx.com/api/v5/public/liquidation-orders?instType=SWAP&uly=BTC-USDT&state=filled&limit=100',
      2500
    ),
    retry<{
      data?: Array<{
        details?: Array<{ posSide?: string; bkPx?: string; sz?: string; ts?: string; time?: number }>;
      }>;
    }>(
      'https://www.okx.com/api/v5/public/liquidation-orders?instType=SWAP&uly=BTC-USD&state=filled&limit=100',
      2500
    ),
  ]);
  if (!deribitCoolingDown && deribitPerpRetry.status === 429) {
    await markDeribitRateLimited(db);
  }
  return {okxOiRetry,okxCoinOiRetry,okxFundingRetry,okxMarkRetry,okxLsRetry,deribitPerpRetry,bitgetTickerRetry,gateContractRetry,gateStatsRes,hyperliquidRes,mexcTickerRetry,kucoinContractRetry,htxOiRetry,bingxOiRetry,krakenTickerRetry,bybitTickerRetry,whitebitDirectRetry,okxFutOiRetry,okxLiqUsdtRetry,okxLiqUsdRetry};
}

async function collectOptions(env: InstitutionalEnv, spot: number, nowIso: string, hasBitgetHolding: boolean) {
  const [dydxRetry, bitgetOiFallbackRetry, relayRes] = await Promise.all([
    retry<{
      markets?: Record<
        string,
        {
          openInterest?: string;
          nextFundingRate?: string;
          oraclePrice?: string;
        }
      >;
    }>('https://indexer.dydx.trade/v4/perpetualMarkets?ticker=BTC-USD', 2800),
    hasBitgetHolding
      ? Promise.resolve({ data: null, status: null, geoBlocked: false })
      : retry<{
          data?: {
            openInterestList?: Array<{ size?: string; symbol?: string }>;
          };
        }>(
          'https://api.bitget.com/api/v2/mix/market/open-interest?symbol=BTCUSDT&productType=USDT-FUTURES',
          2500
        ),
    env.DERIV_RELAY_URL
      ? safeSettled(
          fetchJsonWithRetry<{
            binance?: { openInterestUsd?: number; funding8h?: number; markPrice?: number };
            bybit?: { openInterestUsd?: number; funding8h?: number; markPrice?: number };
          }>(env.DERIV_RELAY_URL, {
            timeoutMs: 2500,
            retries: 0,
            headers: env.DERIV_RELAY_TOKEN
              ? { Authorization: `Bearer ${env.DERIV_RELAY_TOKEN}` }
              : undefined,
          }).then((r) => r.data),
          null
        )
      : Promise.resolve(null),
  ]);

  // Batch 5.6 (<= 4 sockets): CME Institutional OI, CoinGecko Global OI fallback (Binance/Deribit/WhiteBIT), Bitfinex Perp, Bybit Inverse
  const [cmeSnap, cgMap, bitfinexRetry, bybitInverseRetry] = await Promise.all([
    safeSettled(fetchCmeBitcoinFuturesOi(env.DB, spot), null),
    safeSettled(fetchCoinGeckoBtcDerivativesFallback(env.DB), {}),
    retry<Array<unknown[]>>(
      'https://api-pub.bitfinex.com/v2/status/deriv?keys=tBTCF0:USTF0',
      2800
    ),
    retry<{
      result?: { list?: Array<{ openInterestValue?: string }> };
    }>('https://api.bybit.com/v5/market/tickers?category=inverse&symbol=BTCUSD', 2200),
  ]);

  // Batch 6 (2 internal sockets + OKX v5 + D1 6h fallback): Deribit / OKX Options Surface & DVOL
  const deribitOptions = await safeSettled(fetchLiveDeribitOptionsSurface(spot, env.DB), {
    source: 'fallback_model',
    dvolIndex: 0,
    totalContracts: 0,
    totalOpenInterestBtc: 0,
    totalOpenInterestUsd: 0,
    callOpenInterestBtc: 0,
    putOpenInterestBtc: 0,
    putCallOiRatio: 0,
    putCallVolRatio: 0,
    maxPainStrikeUsd: spot,
    putCall25DeltaSkewPct: 0,
    avgAtmIvPct: 0,
    fetchedAtUtc: nowIso,
  });
  return {dydxRetry,bitgetOiFallbackRetry,relayRes,cmeSnap,cgMap,bitfinexRetry,bybitInverseRetry,deribitOptions};
}

type Venues = Awaited<ReturnType<typeof collectVenues>>;
type Options = Awaited<ReturnType<typeof collectOptions>> & {
  premium: Awaited<ReturnType<typeof fetchCoinbasePremiumIndex>> | null;
  taker: Awaited<ReturnType<typeof fetchTakerBuyRatios>> | null;
};
const hasHolding = (v:Venues) => Number(v.bitgetTickerRetry.data?.data?.[0]?.holdingAmount) > 0;
const venueKey = 'cron_deriv_venues_v1', optionsKey = 'cron_deriv_options_v1';

export function sameDerivativesCycle(start:number, end:number) {
  return Number.isFinite(start) && start <= end && Math.floor(start / 900000) === Math.floor(end / 900000);
}

async function readStage<T>(env:InstitutionalEnv,key:string,scheduled:number) {
  const row = (await readD1EdgeCache<{at:number; received:number; data:T}>(env.DB,key))?.data;
  if (!row?.data || !Number.isFinite(row.received) || !sameDerivativesCycle(row.at,scheduled) || row.received > Date.now() ||
      Date.now()-row.received > 3*60000) throw new Error('Missing or expired derivatives stage: '+key);
  return row;
}
export async function stageDerivatives(env:InstitutionalEnv, task:'venues'|'options', at:number, spot:number) {
  const received = Date.now();
  if (task === 'venues') {
    await writeD1EdgeCache(env.DB,venueKey,{at,received,data:await collectVenues(env.DB)});
  } else {
    const venues = await readStage<Venues>(env,venueKey,at);
    const options = await collectOptions(env,spot,new Date(received).toISOString(),hasHolding(venues.data));
    const [premium,taker] = await Promise.all([
      safeSettled(fetchCoinbasePremiumIndex(4000, spot),null),safeSettled(fetchTakerBuyRatios(4000),null),
    ]);
    const data = { ...options, premium, taker };
    await writeD1EdgeCache(env.DB,optionsKey,{at,received,data});
  }
}

export async function handleInstitutionalDerivativesEndpoint(
  env: InstitutionalEnv,
  url: URL,
  live: LiveSnapshotSummary,
  corsHeaders: Record<string, string>, scheduled?: number
): Promise<Response> {
  const mode = url.searchParams.get('mode') === 'simulated' ? 'simulated' : 'live';
  const staged = scheduled == null ? null : await Promise.all([
    readStage<Venues>(env,venueKey,scheduled),readStage<Options>(env,optionsKey,scheduled),
  ]);
  // Never re-date earlier inputs at assembly time.
  const nowIso = new Date(staged?.[0].received ?? Date.now()).toISOString();
  const spot = Number.isFinite(live.price) && live.price > 1000 ? live.price : 68000;
  const venues = staged?.[0].data ?? await collectVenues(env.DB);
  const {okxOiRetry,okxCoinOiRetry,okxFundingRetry,okxMarkRetry,okxLsRetry,deribitPerpRetry,bitgetTickerRetry,gateContractRetry,gateStatsRes,hyperliquidRes,mexcTickerRetry,kucoinContractRetry,htxOiRetry,bingxOiRetry,krakenTickerRetry,bybitTickerRetry,whitebitDirectRetry,okxFutOiRetry,okxLiqUsdtRetry,okxLiqUsdRetry} = venues;
  const okxOiRes = okxOiRetry.data;
  const okxCoinOiRes = okxCoinOiRetry.data;
  const okxFundingRes = okxFundingRetry.data;
  const okxMarkRes = okxMarkRetry.data;
  const okxLsRes = okxLsRetry.data;
  const deribitPerpRes = deribitPerpRetry.data;
  const bitgetTickerRes = bitgetTickerRetry.data;
  const gateContractRes = gateContractRetry.data;
  const mexcTickerRes = mexcTickerRetry.data;
  const kucoinContractRes = kucoinContractRetry.data;
  const htxOiRes = htxOiRetry.data;
  const bingxOiRes = bingxOiRetry.data;
  const krakenTickersRes = krakenTickerRetry.data;
  const bybitTickerRes = bybitTickerRetry.data;
  const okxLiqUsdtRes = okxLiqUsdtRetry.data;
  const okxLiqUsdRes = okxLiqUsdRetry.data;
  const {dydxRetry,bitgetOiFallbackRetry,relayRes,cmeSnap,cgMap,bitfinexRetry,bybitInverseRetry,deribitOptions} =
    staged?.[1].data ?? await collectOptions(env,spot,nowIso,hasHolding(venues));

  let longLiqUsd = 0;
  let shortLiqUsd = 0;
  let liqOrderCount = 0;
  let minLiqTs = Number.POSITIVE_INFINITY;
  let maxLiqTs = 0;

  const trackLiqTs = (rawTs?: string | number) => {
    const t = Number(rawTs);
    if (Number.isFinite(t) && t > 1_000_000_000_000) {
      if (t < minLiqTs) minLiqTs = t;
      if (t > maxLiqTs) maxLiqTs = t;
    }
  };

  for (const grp of okxLiqUsdtRes?.data || []) {
    for (const d of grp.details || []) {
      const px = Number(d.bkPx) || spot;
      const sz = Number(d.sz) || 0;
      const usd = px * sz * 0.01; // BTC-USDT-SWAP = 0.01 BTC per contract
      if (usd > 0) {
        liqOrderCount++;
        trackLiqTs(d.ts ?? d.time);
        if (d.posSide === 'long') longLiqUsd += usd;
        else if (d.posSide === 'short') shortLiqUsd += usd;
      }
    }
  }
  for (const grp of okxLiqUsdRes?.data || []) {
    for (const d of grp.details || []) {
      const sz = Number(d.sz) || 0;
      const usd = sz * 100; // BTC-USD-SWAP = $100 per contract
      if (usd > 0) {
        liqOrderCount++;
        trackLiqTs(d.ts ?? d.time);
        if (d.posSide === 'long') longLiqUsd += usd;
        else if (d.posSide === 'short') shortLiqUsd += usd;
      }
    }
  }
  const totalOkxLiqUsd = Math.round(longLiqUsd + shortLiqUsd);
  const liqWindowHours =
    maxLiqTs > minLiqTs
      ? Number(Math.max(0.05, (maxLiqTs - minLiqTs) / 3_600_000).toFixed(2))
      : null;

  const okxOiUsd = Number(okxOiRes?.data?.[0]?.oiUsd) || (Number(okxOiRes?.data?.[0]?.oiCcy) || 0) * spot;
  const okxCoinSwapUsd =
    Number(okxCoinOiRes?.data?.[0]?.oiUsd) || (Number(okxCoinOiRes?.data?.[0]?.oiCcy) || 0) * spot;
  const okxQuarterlyUsd = (okxFutOiRetry.data?.data || []).reduce(
    (sum, r) => sum + (Number(r.oiUsd) || (Number(r.oiCcy) || 0) * spot),
    0
  );
  const okxCoinOiUsd = okxCoinSwapUsd + okxQuarterlyUsd;
  const okxFunding = Number(okxFundingRes?.data?.[0]?.fundingRate);
  const okxMark = Number(okxMarkRes?.data?.[0]?.markPx);
  const okxLsRatio = Number(okxLsRes?.data?.[0]?.[1]);

  const deribitBook = deribitPerpRes?.result;
  const deribitCg = cgMap['Deribit'];
  const deribitOiUsd = Number(deribitBook?.open_interest) || deribitCg?.openInterestUsd || 0;
  const deribitFunding = Number.isFinite(Number(deribitBook?.funding_8h))
    ? Number(deribitBook?.funding_8h)
    : deribitCg?.funding8hPct != null
    ? deribitCg.funding8hPct / 100
    : NaN;
  const deribitMark = Number(deribitBook?.mark_price);

  const bitgetCg = cgMap['Bitget Futures'] ?? cgMap['Bitget'];
  const bitgetRow = bitgetTickerRes?.data?.[0];
  const bitgetMark = Number(bitgetRow?.markPrice);
  const bitgetHoldBtc =
    Number(bitgetRow?.holdingAmount) ||
    Number(bitgetOiFallbackRetry.data?.data?.openInterestList?.[0]?.size);
  const bitgetOiUsd =
    Number.isFinite(bitgetHoldBtc) && bitgetHoldBtc > 0
      ? bitgetHoldBtc * (Number.isFinite(bitgetMark) && bitgetMark > 1000 ? bitgetMark : spot)
      : bitgetCg?.openInterestUsd || 0;
  const bitgetFunding = Number.isFinite(Number(bitgetRow?.fundingRate))
    ? Number(bitgetRow?.fundingRate)
    : bitgetCg?.funding8hPct != null
    ? bitgetCg.funding8hPct / 100
    : NaN;

  const gateMark = Number(gateContractRes?.mark_price);
  const gateMult = Number(gateContractRes?.quanto_multiplier) || 0.0001;
  const gatePosSize = Number(gateContractRes?.position_size);
  const gateOiUsd =
    Number.isFinite(gatePosSize) && gatePosSize > 0
      ? gatePosSize * gateMult * (Number.isFinite(gateMark) && gateMark > 1000 ? gateMark : spot)
      : 0;
  const gateFunding = Number(gateContractRes?.funding_rate);
  const gateLsRatio = Number(gateStatsRes?.[0]?.lsr_account);

  let hlOiUsd = 0;
  let hlFunding8h = NaN;
  let hlMark = NaN;
  if (Array.isArray(hyperliquidRes) && hyperliquidRes.length >= 2) {
    const universe = hyperliquidRes[0]?.universe || [];
    const ctxs = hyperliquidRes[1] || [];
    const btcIdx = universe.findIndex((u) => u?.name === 'BTC');
    if (btcIdx >= 0 && ctxs[btcIdx]) {
      const ctxItem = ctxs[btcIdx];
      hlMark = Number(ctxItem.markPx);
      const hlOiBtc = Number(ctxItem.openInterest);
      if (Number.isFinite(hlOiBtc) && hlOiBtc > 0) {
        hlOiUsd = hlOiBtc * (Number.isFinite(hlMark) && hlMark > 1000 ? hlMark : spot);
      }
      const hlFunding1h = Number(ctxItem.funding);
      if (Number.isFinite(hlFunding1h)) {
        hlFunding8h = hlFunding1h * 8; // Convert 1H funding to 8H equivalent
      }
    }
  }

  const mexcData = mexcTickerRes?.data;
  const mexcMark = Number(mexcData?.fairPrice);
  const mexcHoldVol = Number(mexcData?.holdVol);
  // MEXC BTC_USDT contractSize = 0.0001 BTC per contract
  const mexcOiUsd =
    Number.isFinite(mexcHoldVol) && mexcHoldVol > 0
      ? mexcHoldVol * 0.0001 * (Number.isFinite(mexcMark) && mexcMark > 1000 ? mexcMark : spot)
      : 0;
  const mexcFunding = Number(mexcData?.fundingRate);

  const kcData = kucoinContractRes?.data;
  const kcCg = cgMap['KuCoin Futures'];
  const kcMark = Number(kcData?.markPrice);
  const kcMult = Number(kcData?.multiplier) || 0.001;
  const kcOi = Number(kcData?.openInterest);
  const kcOiUsd =
    Number.isFinite(kcOi) && kcOi > 0
      ? kcOi * kcMult * (Number.isFinite(kcMark) && kcMark > 1000 ? kcMark : spot)
      : kcCg?.openInterestUsd || 0;
  const kcFunding = Number.isFinite(Number(kcData?.fundingFeeRate))
    ? Number(kcData?.fundingFeeRate)
    : kcCg?.funding8hPct != null
    ? kcCg.funding8hPct / 100
    : NaN;

  const htxRow = htxOiRes?.data?.[0];
  const htxOiUsd = Number(htxRow?.value) || (Number(htxRow?.amount) || 0) * spot;

  const bingxOiRaw = Number(bingxOiRes?.data?.openInterest);
  const bingxOiUsd = Number.isFinite(bingxOiRaw) && bingxOiRaw > 0 ? bingxOiRaw : 0;

  const krakenBtc =
    krakenTickersRes?.ticker?.symbol === 'PF_XBTUSD' || krakenTickersRes?.ticker?.openInterest
      ? krakenTickersRes.ticker
      : (krakenTickersRes?.tickers || []).find((t) => t?.symbol === 'PF_XBTUSD');
  const krakenCg = cgMap['Kraken (Futures)'];
  const krakenMark = Number(krakenBtc?.markPrice);
  const krakenOiBtc = Number(krakenBtc?.openInterest);
  const krakenOiUsd =
    Number.isFinite(krakenOiBtc) && krakenOiBtc > 0
      ? krakenOiBtc * (Number.isFinite(krakenMark) && krakenMark > 1000 ? krakenMark : spot)
      : krakenCg?.openInterestUsd || 0;

  const bybitRow = bybitTickerRes?.result?.list?.[0];
  const bybitInvRow = bybitInverseRetry.data?.result?.list?.[0];
  const bybitInverseUsd = Number(bybitInvRow?.openInterestValue) || 0;
  const bybitLinearDirectUsd = Number(bybitRow?.openInterestValue) || 0;
  const bybitOiUsd =
    bybitLinearDirectUsd > 0
      ? bybitLinearDirectUsd
      : Number(relayRes?.bybit?.openInterestUsd) || cgMap['Bybit (Futures)']?.openInterestUsd || 0;
  const bybitFunding = Number.isFinite(Number(bybitRow?.fundingRate))
    ? Number(bybitRow?.fundingRate)
    : Number(relayRes?.bybit?.funding8h);
  const bybitMark = Number(bybitRow?.markPrice) || Number(relayRes?.bybit?.markPrice);

  const binanceCg = cgMap['Binance (Futures)'];
  const binanceOiUsd =
    Number(relayRes?.binance?.openInterestUsd) ||
    binanceCg?.openInterestUsd ||
    0;
  const binanceFunding = Number.isFinite(Number(relayRes?.binance?.funding8h))
    ? Number(relayRes?.binance?.funding8h)
    : binanceCg?.funding8hPct != null
    ? binanceCg.funding8hPct / 100
    : NaN;
  const binanceMark = Number(relayRes?.binance?.markPrice);

  const bfxRow = Array.isArray(bitfinexRetry.data) ? bitfinexRetry.data[0] : null;
  const bfxOiBtc = Array.isArray(bfxRow) ? Number(bfxRow[18]) : NaN;
  const bfxFunding = Array.isArray(bfxRow) ? Number(bfxRow[12]) : NaN;
  const bfxOiUsd = Number.isFinite(bfxOiBtc) && bfxOiBtc > 0 ? bfxOiBtc * spot : 0;

  const whitebitRow = (whitebitDirectRetry.data?.result || []).find((r) => r?.ticker_id === 'BTC_PERP');
  const whitebitMark = Number(whitebitRow?.mark_price);
  const whitebitOiBtcDirect = Number(whitebitRow?.open_interest);
  const whitebitDirectUsd =
    Number.isFinite(whitebitOiBtcDirect) && whitebitOiBtcDirect > 0
      ? whitebitOiBtcDirect * (Number.isFinite(whitebitMark) && whitebitMark > 1000 ? whitebitMark : spot)
      : 0;
  const whitebitDirectFunding8hPct = Number.isFinite(Number(whitebitRow?.funding_rate))
    ? Number((Number(whitebitRow!.funding_rate) * 100).toFixed(4))
    : null;
  const whitebitCg = cgMap['WhiteBIT Futures'];
  const whitebitOiUsd = whitebitDirectUsd > 0 ? Math.round(whitebitDirectUsd) : whitebitCg?.openInterestUsd || 0;
  const whitebitFunding8hPct = whitebitDirectFunding8hPct ?? whitebitCg?.funding8hPct ?? null;
  const bitmexCg = cgMap['BitMEX'];
  const coinbaseDerivCg = cgMap['Coinbase Derivatives'];
  const cryptoComCg = cgMap['Crypto.com Exchange'];

  const dydxMarket = dydxRetry.data?.markets?.['BTC-USD'];
  const dydxOracle = Number(dydxMarket?.oraclePrice);
  const dydxOiBtc = Number(dydxMarket?.openInterest);
  const dydxOiUsd =
    Number.isFinite(dydxOiBtc) && dydxOiBtc > 0
      ? dydxOiBtc * (Number.isFinite(dydxOracle) && dydxOracle > 1000 ? dydxOracle : spot)
      : 0;
  const dydxFunding1h = Number(dydxMarket?.nextFundingRate);
  const dydxFunding8h = Number.isFinite(dydxFunding1h) ? dydxFunding1h * 8 : NaN;

  type ExchangeVenueRow = {
    venue_id?: string;
    exchange: string;
    venue_category: 'cex' | 'onchain' | 'institutional';
    status: string;
    open_interest_usd: number | null;
    open_interest_btc: number | null;
    oi_change_24h_pct: number | null;
    funding_8h_pct: number | null;
    annualized_funding_pct: number | null;
    basis_bps: number | null;
    long_short_ratio: number | null;
  };

  const isolateVenue = (
    exchange: string,
    venue_category: 'cex' | 'onchain' | 'institutional',
    build: () => ExchangeVenueRow
  ): ExchangeVenueRow => {
    try {
      const row = build();
      return {
        ...row,
        venue_id: row.venue_id || normalizeOiVenueId(row.exchange),
      };
    } catch {
      return {
        venue_id: normalizeOiVenueId(exchange),
        exchange,
        venue_category,
        status: 'degraded',
        open_interest_usd: null,
        open_interest_btc: null,
        oi_change_24h_pct: null,
        funding_8h_pct: null,
        annualized_funding_pct: null,
        basis_bps: null,
        long_short_ratio: null,
      };
    }
  };

  const exchanges: ExchangeVenueRow[] = [
    isolateVenue('OKX USDT-SWAP', 'cex', () => ({
      exchange: 'OKX USDT-SWAP',
      venue_category: 'cex',
      status: okxOiUsd > 0 ? 'live' : okxOiRetry.geoBlocked ? 'maintenance_geo' : 'degraded',
      open_interest_usd: okxOiUsd > 0 ? Math.round(okxOiUsd) : null,
      open_interest_btc: okxOiUsd > 0 ? Math.round(okxOiUsd / spot) : null,
      oi_change_24h_pct: null,
      funding_8h_pct: Number.isFinite(okxFunding) ? Number((okxFunding * 100).toFixed(4)) : null,
      annualized_funding_pct: Number.isFinite(okxFunding)
        ? Number((okxFunding * 3 * 365 * 100).toFixed(2))
        : null,
      basis_bps:
        Number.isFinite(okxMark) && okxMark > 1000
          ? Number((((okxMark - spot) / spot) * 10000).toFixed(2))
          : null,
      long_short_ratio: Number.isFinite(okxLsRatio) && okxLsRatio > 0 ? Number(okxLsRatio.toFixed(3)) : null,
    })),
    isolateVenue('OKX Coin-M SWAP', 'cex', () => ({
      exchange: 'OKX Coin-M SWAP',
      venue_category: 'cex',
      status: okxCoinOiUsd > 0 ? 'live' : okxCoinOiRetry.geoBlocked ? 'maintenance_geo' : 'degraded',
      open_interest_usd: okxCoinOiUsd > 0 ? Math.round(okxCoinOiUsd) : null,
      open_interest_btc: okxCoinOiUsd > 0 ? Math.round(okxCoinOiUsd / spot) : null,
      oi_change_24h_pct: null,
      funding_8h_pct: null,
      annualized_funding_pct: null,
      basis_bps: null,
      long_short_ratio: null,
    })),
    isolateVenue('Bitget USDT-Futures', 'cex', () => ({
      exchange: 'Bitget USDT-Futures',
      venue_category: 'cex',
      status: bitgetOiUsd > 0 ? 'live' : bitgetTickerRetry.geoBlocked ? 'maintenance_geo' : 'degraded',
      open_interest_usd: bitgetOiUsd > 0 ? Math.round(bitgetOiUsd) : null,
      open_interest_btc: bitgetOiUsd > 0 ? Math.round(bitgetOiUsd / spot) : null,
      oi_change_24h_pct: null,
      funding_8h_pct: Number.isFinite(bitgetFunding) ? Number((bitgetFunding * 100).toFixed(4)) : null,
      annualized_funding_pct: Number.isFinite(bitgetFunding)
        ? Number((bitgetFunding * 3 * 365 * 100).toFixed(2))
        : null,
      basis_bps:
        Number.isFinite(bitgetMark) && bitgetMark > 1000
          ? Number((((bitgetMark - spot) / spot) * 10000).toFixed(2))
          : null,
      long_short_ratio: null,
    })),
    isolateVenue('MEXC USDT-Perp', 'cex', () => ({
      exchange: 'MEXC USDT-Perp',
      venue_category: 'cex',
      status: mexcOiUsd > 0 ? 'live' : mexcTickerRetry.geoBlocked ? 'maintenance_geo' : 'degraded',
      open_interest_usd: mexcOiUsd > 0 ? Math.round(mexcOiUsd) : null,
      open_interest_btc: mexcOiUsd > 0 ? Math.round(mexcOiUsd / spot) : null,
      oi_change_24h_pct: null,
      funding_8h_pct: Number.isFinite(mexcFunding) ? Number((mexcFunding * 100).toFixed(4)) : null,
      annualized_funding_pct: Number.isFinite(mexcFunding)
        ? Number((mexcFunding * 3 * 365 * 100).toFixed(2))
        : null,
      basis_bps:
        Number.isFinite(mexcMark) && mexcMark > 1000
          ? Number((((mexcMark - spot) / spot) * 10000).toFixed(2))
          : null,
      long_short_ratio: null,
    })),
    isolateVenue('Gate.io USDT-Futures', 'cex', () => ({
      exchange: 'Gate.io USDT-Futures',
      venue_category: 'cex',
      status: gateOiUsd > 0 ? 'live' : gateContractRetry.geoBlocked ? 'maintenance_geo' : 'degraded',
      open_interest_usd: gateOiUsd > 0 ? Math.round(gateOiUsd) : null,
      open_interest_btc: gateOiUsd > 0 ? Math.round(gateOiUsd / spot) : null,
      oi_change_24h_pct: null,
      funding_8h_pct: Number.isFinite(gateFunding) ? Number((gateFunding * 100).toFixed(4)) : null,
      annualized_funding_pct: Number.isFinite(gateFunding)
        ? Number((gateFunding * 3 * 365 * 100).toFixed(2))
        : null,
      basis_bps:
        Number.isFinite(gateMark) && gateMark > 1000
          ? Number((((gateMark - spot) / spot) * 10000).toFixed(2))
          : null,
      long_short_ratio: Number.isFinite(gateLsRatio) && gateLsRatio > 0 ? Number(gateLsRatio.toFixed(3)) : null,
    })),
    isolateVenue('Hyperliquid Perp', 'onchain', () => ({
      exchange: 'Hyperliquid Perp',
      venue_category: 'onchain',
      status: hlOiUsd > 0 ? 'live' : 'degraded',
      open_interest_usd: hlOiUsd > 0 ? Math.round(hlOiUsd) : null,
      open_interest_btc: hlOiUsd > 0 ? Math.round(hlOiUsd / spot) : null,
      oi_change_24h_pct: null,
      funding_8h_pct: Number.isFinite(hlFunding8h) ? Number((hlFunding8h * 100).toFixed(4)) : null,
      annualized_funding_pct: Number.isFinite(hlFunding8h)
        ? Number((hlFunding8h * 3 * 365 * 100).toFixed(2))
        : null,
      basis_bps:
        Number.isFinite(hlMark) && hlMark > 1000
          ? Number((((hlMark - spot) / spot) * 10000).toFixed(2))
          : null,
      long_short_ratio: null,
    })),
    isolateVenue('dYdX v4 Perp', 'onchain', () => ({
      exchange: 'dYdX v4 Perp',
      venue_category: 'onchain',
      status: dydxOiUsd > 0 ? 'live' : dydxRetry.geoBlocked ? 'maintenance_geo' : 'degraded',
      open_interest_usd: dydxOiUsd > 0 ? Math.round(dydxOiUsd) : null,
      open_interest_btc: dydxOiUsd > 0 ? Math.round(dydxOiUsd / spot) : null,
      oi_change_24h_pct: null,
      funding_8h_pct: Number.isFinite(dydxFunding8h)
        ? Number((dydxFunding8h * 100).toFixed(4))
        : null,
      annualized_funding_pct: Number.isFinite(dydxFunding8h)
        ? Number((dydxFunding8h * 3 * 365 * 100).toFixed(2))
        : null,
      basis_bps:
        Number.isFinite(dydxOracle) && dydxOracle > 1000
          ? Number((((dydxOracle - spot) / spot) * 10000).toFixed(2))
          : null,
      long_short_ratio: null,
    })),
    isolateVenue('Deribit Perpetual', 'cex', () => ({
      exchange: 'Deribit Perpetual',
      venue_category: 'cex',
      status: deribitOiUsd > 0 ? 'live' : deribitPerpRetry.geoBlocked ? 'maintenance_geo' : 'degraded',
      open_interest_usd: deribitOiUsd > 0 ? Math.round(deribitOiUsd) : null,
      open_interest_btc: deribitOiUsd > 0 ? Math.round(deribitOiUsd / spot) : null,
      oi_change_24h_pct: null,
      funding_8h_pct: Number.isFinite(deribitFunding) ? Number((deribitFunding * 100).toFixed(4)) : null,
      annualized_funding_pct: Number.isFinite(deribitFunding)
        ? Number((deribitFunding * 3 * 365 * 100).toFixed(2))
        : null,
      basis_bps:
        Number.isFinite(deribitMark) && deribitMark > 1000
          ? Number((((deribitMark - spot) / spot) * 10000).toFixed(2))
          : deribitCg?.basisBps ?? null,
      long_short_ratio: null,
    })),
    isolateVenue('HTX USDT-Swap', 'cex', () => ({
      exchange: 'HTX USDT-Swap',
      venue_category: 'cex',
      status: htxOiUsd > 0 ? 'live' : htxOiRetry.geoBlocked ? 'maintenance_geo' : 'degraded',
      open_interest_usd: htxOiUsd > 0 ? Math.round(htxOiUsd) : null,
      open_interest_btc: htxOiUsd > 0 ? Math.round(htxOiUsd / spot) : null,
      oi_change_24h_pct: null,
      funding_8h_pct: null,
      annualized_funding_pct: null,
      basis_bps: null,
      long_short_ratio: null,
    })),
    isolateVenue('KuCoin Futures', 'cex', () => ({
      exchange: 'KuCoin Futures',
      venue_category: 'cex',
      status: kcOiUsd > 0 ? 'live' : kucoinContractRetry.geoBlocked ? 'maintenance_geo' : 'degraded',
      open_interest_usd: kcOiUsd > 0 ? Math.round(kcOiUsd) : null,
      open_interest_btc: kcOiUsd > 0 ? Math.round(kcOiUsd / spot) : null,
      oi_change_24h_pct: null,
      funding_8h_pct: Number.isFinite(kcFunding) ? Number((kcFunding * 100).toFixed(4)) : null,
      annualized_funding_pct: Number.isFinite(kcFunding)
        ? Number((kcFunding * 3 * 365 * 100).toFixed(2))
        : null,
      basis_bps:
        Number.isFinite(kcMark) && kcMark > 1000
          ? Number((((kcMark - spot) / spot) * 10000).toFixed(2))
          : kcCg?.basisBps ?? null,
      long_short_ratio: null,
    })),
    isolateVenue('BingX Perp', 'cex', () => ({
      exchange: 'BingX Perp',
      venue_category: 'cex',
      status: bingxOiUsd > 0 ? 'live' : bingxOiRetry.geoBlocked ? 'maintenance_geo' : 'degraded',
      open_interest_usd: bingxOiUsd > 0 ? Math.round(bingxOiUsd) : null,
      open_interest_btc: bingxOiUsd > 0 ? Math.round(bingxOiUsd / spot) : null,
      oi_change_24h_pct: null,
      funding_8h_pct: null,
      annualized_funding_pct: null,
      basis_bps: null,
      long_short_ratio: null,
    })),
    isolateVenue('Kraken Futures', 'cex', () => ({
      exchange: 'Kraken Futures',
      venue_category: 'cex',
      status: krakenOiUsd > 0 ? 'live' : krakenTickerRetry.geoBlocked ? 'maintenance_geo' : 'degraded',
      open_interest_usd: krakenOiUsd > 0 ? Math.round(krakenOiUsd) : null,
      open_interest_btc: krakenOiUsd > 0 ? Math.round(krakenOiUsd / spot) : null,
      oi_change_24h_pct: null,
      funding_8h_pct: krakenCg?.funding8hPct ?? null,
      annualized_funding_pct:
        krakenCg?.funding8hPct != null ? Number((krakenCg.funding8hPct * 3 * 365).toFixed(2)) : null,
      basis_bps:
        Number.isFinite(krakenMark) && krakenMark > 1000
          ? Number((((krakenMark - spot) / spot) * 10000).toFixed(2))
          : krakenCg?.basisBps ?? null,
      long_short_ratio: null,
    })),
    isolateVenue('Bybit Futures', 'cex', () => ({
      exchange: 'Bybit Futures',
      venue_category: 'cex',
      status: bybitOiUsd > 0 ? 'live' : bybitTickerRetry.geoBlocked ? 'maintenance_geo' : 'degraded',
      open_interest_usd: bybitOiUsd > 0 ? Math.round(bybitOiUsd) : null,
      open_interest_btc: bybitOiUsd > 0 ? Math.round(bybitOiUsd / spot) : null,
      oi_change_24h_pct: null,
      funding_8h_pct: Number.isFinite(bybitFunding) ? Number((bybitFunding * 100).toFixed(4)) : null,
      annualized_funding_pct: Number.isFinite(bybitFunding)
        ? Number((bybitFunding * 3 * 365 * 100).toFixed(2))
        : null,
      basis_bps:
        Number.isFinite(bybitMark) && bybitMark > 1000
          ? Number((((bybitMark - spot) / spot) * 10000).toFixed(2))
          : null,
      long_short_ratio: null,
    })),
    ...(bybitInverseUsd > 0
      ? [
          {
            exchange: 'Bybit Coin-M Inverse',
            venue_category: 'cex' as const,
            status: 'live',
            open_interest_usd: Math.round(bybitInverseUsd),
            open_interest_btc: Math.round(bybitInverseUsd / spot),
            oi_change_24h_pct: null,
            funding_8h_pct: null,
            annualized_funding_pct: null,
            basis_bps: null,
            long_short_ratio: null,
          },
        ]
      : []),
    isolateVenue('Binance Futures', 'cex', () => ({
      exchange: 'Binance Futures',
      venue_category: 'cex',
      status: binanceOiUsd > 0 ? 'live' : 'maintenance_geo',
      open_interest_usd: binanceOiUsd > 0 ? Math.round(binanceOiUsd) : null,
      open_interest_btc: binanceOiUsd > 0 ? Math.round(binanceOiUsd / spot) : null,
      oi_change_24h_pct: null,
      funding_8h_pct: Number.isFinite(binanceFunding) ? Number((binanceFunding * 100).toFixed(4)) : null,
      annualized_funding_pct: Number.isFinite(binanceFunding)
        ? Number((binanceFunding * 3 * 365 * 100).toFixed(2))
        : null,
      basis_bps:
        Number.isFinite(binanceMark) && binanceMark > 1000
          ? Number((((binanceMark - spot) / spot) * 10000).toFixed(2))
          : binanceCg?.basisBps ?? null,
      long_short_ratio: null,
    })),
    isolateVenue('CME Bitcoin Futures', 'institutional', () => ({
      exchange: 'CME Bitcoin Futures',
      venue_category: 'institutional',
      status: cmeSnap && cmeSnap.openInterestUsd > 0 ? cmeSnap.status : 'delayed',
      open_interest_usd: cmeSnap && cmeSnap.openInterestUsd > 0 ? cmeSnap.openInterestUsd : null,
      open_interest_btc: cmeSnap && cmeSnap.openInterestBtc > 0 ? cmeSnap.openInterestBtc : null,
      oi_change_24h_pct: null,
      funding_8h_pct: null,
      annualized_funding_pct: null,
      basis_bps: cmeSnap?.basisBps ?? null,
      long_short_ratio: null,
    })),
    ...(whitebitOiUsd > 0
      ? [
          {
            exchange: 'WhiteBIT Futures',
            venue_category: 'cex' as const,
            status: 'live',
            open_interest_usd: whitebitOiUsd,
            open_interest_btc: Math.round(whitebitOiUsd / spot),
            oi_change_24h_pct: null,
            funding_8h_pct: whitebitFunding8hPct,
            annualized_funding_pct:
              whitebitFunding8hPct != null
                ? Number((whitebitFunding8hPct * 3 * 365).toFixed(2))
                : null,
            basis_bps: whitebitCg?.basisBps ?? null,
            long_short_ratio: null,
          },
        ]
      : []),
    ...(bfxOiUsd > 0
      ? [
          {
            exchange: 'Bitfinex Perp',
            venue_category: 'cex' as const,
            status: 'live',
            open_interest_usd: Math.round(bfxOiUsd),
            open_interest_btc: Math.round(bfxOiUsd / spot),
            oi_change_24h_pct: null,
            funding_8h_pct: Number.isFinite(bfxFunding) ? Number((bfxFunding * 100).toFixed(4)) : null,
            annualized_funding_pct: Number.isFinite(bfxFunding)
              ? Number((bfxFunding * 3 * 365 * 100).toFixed(2))
              : null,
            basis_bps: null,
            long_short_ratio: null,
          },
        ]
      : []),
    ...(bitmexCg && bitmexCg.openInterestUsd > 0
      ? [
          {
            exchange: 'BitMEX Futures',
            venue_category: 'cex' as const,
            status: 'live',
            open_interest_usd: bitmexCg.openInterestUsd,
            open_interest_btc: Math.round(bitmexCg.openInterestUsd / spot),
            oi_change_24h_pct: null,
            funding_8h_pct: bitmexCg.funding8hPct,
            annualized_funding_pct:
              bitmexCg.funding8hPct != null
                ? Number((bitmexCg.funding8hPct * 3 * 365).toFixed(2))
                : null,
            basis_bps: bitmexCg.basisBps,
            long_short_ratio: null,
          },
        ]
      : []),
    ...(coinbaseDerivCg && coinbaseDerivCg.openInterestUsd > 0
      ? [
          {
            exchange: 'Coinbase Derivatives',
            venue_category: 'institutional' as const,
            status: 'live',
            open_interest_usd: coinbaseDerivCg.openInterestUsd,
            open_interest_btc: Math.round(coinbaseDerivCg.openInterestUsd / spot),
            oi_change_24h_pct: null,
            funding_8h_pct: coinbaseDerivCg.funding8hPct,
            annualized_funding_pct:
              coinbaseDerivCg.funding8hPct != null
                ? Number((coinbaseDerivCg.funding8hPct * 3 * 365).toFixed(2))
                : null,
            basis_bps: coinbaseDerivCg.basisBps,
            long_short_ratio: null,
          },
        ]
      : []),
    ...(cryptoComCg && cryptoComCg.openInterestUsd > 0
      ? [
          {
            exchange: 'Crypto.com Exchange',
            venue_category: 'cex' as const,
            status: 'live',
            open_interest_usd: cryptoComCg.openInterestUsd,
            open_interest_btc: Math.round(cryptoComCg.openInterestUsd / spot),
            oi_change_24h_pct: null,
            funding_8h_pct: cryptoComCg.funding8hPct,
            annualized_funding_pct:
              cryptoComCg.funding8hPct != null
                ? Number((cryptoComCg.funding8hPct * 3 * 365).toFixed(2))
                : null,
            basis_bps: cryptoComCg.basisBps,
            long_short_ratio: null,
          },
        ]
      : []),
  ];

  // D1 15m per-venue resilience cache: bridges transient API/rate-limit blips across cron cycles
  // on consistent contract scopes while staying well inside the 30m OI freshness threshold.
  if (env.DB) {
    type CachedEx = (typeof exchanges)[number];
    const cachedVenues = await readD1EdgeCache<Record<string, CachedEx>>(
      env.DB,
      'deriv_venues_180s_v1'
    ).catch(() => null);
    const freshCache =
      cachedVenues && Date.now() - cachedVenues.updatedAt <= 900_000 ? cachedVenues.data : null;
    const nextCacheMap: Record<string, CachedEx> = { ...(freshCache || {}) };

    for (let i = 0; i < exchanges.length; i++) {
      const ex = exchanges[i];
      if (!ex.venue_id) ex.venue_id = normalizeOiVenueId(ex.exchange);
      if (ex.status === 'live' && ex.open_interest_usd !== null) {
        nextCacheMap[ex.exchange] = ex;
      } else if (ex.status !== 'maintenance_geo' && freshCache?.[ex.exchange]?.open_interest_usd) {
        exchanges[i] = {
          ...freshCache[ex.exchange],
          venue_id: freshCache[ex.exchange].venue_id || normalizeOiVenueId(ex.exchange),
        };
      }
    }
    if (Object.keys(nextCacheMap).length > 0) {
      await writeD1EdgeCache(env.DB, 'deriv_venues_180s_v1', nextCacheMap).catch(() => {});
    }
  } else {
    for (const ex of exchanges) {
      if (!ex.venue_id) ex.venue_id = normalizeOiVenueId(ex.exchange);
    }
  }

  const isVenueHealthy = (e: ExchangeVenueRow) =>
    e.open_interest_usd !== null &&
    Number.isFinite(e.open_interest_usd) && e.open_interest_usd > 0 &&
    e.status !== 'degraded' &&
    e.status !== 'maintenance_geo' &&
    e.status !== 'geo_blocked';

  const liveExchanges = exchanges.filter(isVenueHealthy);
  const degradedVenues = exchanges
    .filter((e) => !isVenueHealthy(e))
    .map((e) => ({ exchange: e.exchange, status: e.status }));
  const aggregatedOiUsd = liveExchanges.reduce((s, e) => s + (e.open_interest_usd || 0), 0);
  const aggregatedOiBtc = aggregatedOiUsd > 0 ? Math.round(aggregatedOiUsd / spot) : null;
  const venueOiMap: Record<string, number> = {};
  for (const ex of liveExchanges) {
    if (ex.open_interest_usd) venueOiMap[ex.exchange] = ex.open_interest_usd;
  }
  const oi24hDeltas = await computeOi24hChanges(env.DB, aggregatedOiUsd, venueOiMap);
  for (const ex of exchanges) {
    if (ex.open_interest_usd && ex.open_interest_btc == null) {
      ex.open_interest_btc = Math.round(ex.open_interest_usd / spot);
    }
    ex.oi_change_24h_pct = oi24hDeltas.venueChanges24hPct[ex.exchange] ?? null;
  }

  const okxCombinedLiveUsd =
    (venueOiMap['OKX USDT-SWAP'] || 0) + (venueOiMap['OKX Coin-M SWAP'] || 0) || null;
  const oi30dDivergence = await fetchOi30dDivergenceComparison(env.DB, {
    spotPrice: spot,
    liveVenues: {
      okxUsd: okxCombinedLiveUsd,
      gateUsd: venueOiMap['Gate.io USDT-Futures'] ?? null,
      binanceUsd: venueOiMap['Binance Futures'] ?? null,
      bybitUsd: venueOiMap['Bybit Futures'] ?? null,
      deribitPerpUsd: venueOiMap['Deribit Perpetual'] ?? null,
      deribitOptionsBtc: deribitOptions?.totalOpenInterestBtc ?? null,
      cmeUsd: venueOiMap['CME Bitcoin Futures'] ?? null,
      cmeBtc: cmeSnap?.openInterestBtc ?? null,
      aggregatedGlobalOiUsd: aggregatedOiUsd,
      venue24hDeltas: oi24hDeltas.venueChanges24hPct,
    },
  }).catch(() => null);

  const hasBinance = liveExchanges.some((e) => e.exchange === 'Binance Futures');
  const hasCme = liveExchanges.some((e) => e.exchange === 'CME Bitcoin Futures');
  const includesBinanceAndCme = hasBinance && hasCme;
  const trackedVenuesNames = liveExchanges.map((e) => e.exchange);
  // Step 4: Strictly exclude degraded/geo-blocked/null venues from funding & basis denominators
  const fundingValues = liveExchanges
    .map((e) => e.funding_8h_pct)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const avgFunding8hPct =
    fundingValues.length > 0
      ? Number((fundingValues.reduce((a, b) => a + b, 0) / fundingValues.length).toFixed(4))
      : Number((live.fundingRate * 100).toFixed(4));
  const annualizedFundingPct = Number((avgFunding8hPct * 3 * 365).toFixed(2));
  const basisValues = liveExchanges
    .map((e) => e.basis_bps)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const avgBasisBps =
    basisValues.length > 0
      ? Number((basisValues.reduce((a, b) => a + b, 0) / basisValues.length).toFixed(2))
      : 0;
  const okxLsValid = Number.isFinite(okxLsRatio) && okxLsRatio > 0;
  const gateLsValid = Number.isFinite(gateLsRatio) && gateLsRatio > 0;
  const lsRatio = okxLsValid
    ? Number(okxLsRatio.toFixed(3))
    : gateLsValid
    ? Number(gateLsRatio.toFixed(3))
    : null;
  const lsRatioSource = okxLsValid
    ? 'okx_rubik_1h'
    : gateLsValid
    ? 'gate_account_lsr_fallback'
    : 'unavailable';
  const lsRatioIsFallback = !okxLsValid;

  // Price vs OI & Funding Divergence Scanner (4 Institutional Regimes)
  const {
    divergenceCode,
    divergenceLabelVi,
    divergenceLabelEn,
    divergenceDetailVi,
    divergenceDetailEn,
  } = classifyDerivativesDivergence({
    priceChange24hPct: live.priceChange24h,
    avgFunding8hPct,
    avgBasisBps,
  });

  // Normalized derivatives Z-score for Composite Quant Score Q(t) (bounded [-3, 3])
  // Contrarian-friendly: moderate/low funding + balanced put/call yields neutral-positive; extreme funding negative
  const fundingZ = Number(Math.max(-3, Math.min(3, -(annualizedFundingPct - 10) / 18)).toFixed(3));

  if (mode === 'live' && totalOkxLiqUsd > 0) {
    await upsertD1TelemetrySnapshot(env.DB, {
      snapshot_date: nowIso.slice(0, 10),
      spot_price_usd: spot,
      long_liq_24h_usd: Math.round(longLiqUsd),
      short_liq_24h_usd: Math.round(shortLiqUsd),
      total_liq_24h_usd: totalOkxLiqUsd,
      aggregated_oi_usd: aggregatedOiUsd > 0 ? aggregatedOiUsd : null,
      funding_8h_pct: avgFunding8hPct,
    });
    if (env.DB) {
      await writeD1EdgeCache(env.DB, 'okx_liq_fallback_v1', {
        long_liq_24h_usd: Math.round(longLiqUsd),
        short_liq_24h_usd: Math.round(shortLiqUsd),
        total_liq_24h_usd: totalOkxLiqUsd,
        window_hours: liqWindowHours,
        order_count: liqOrderCount,
        window_label: liqWindowHours
          ? `~${liqWindowHours}h sample (${liqOrderCount} OKX fills)`
          : `recent sample (${liqOrderCount} OKX fills)`,
        fetched_at_utc: nowIso,
      }).catch(() => {});
    }
  }

  interface OkxLiqCachePayload {
    long_liq_24h_usd: number;
    short_liq_24h_usd: number;
    total_liq_24h_usd: number;
    window_hours: number | null;
    order_count: number;
    window_label?: string;
    fetched_at_utc: string;
  }
  let cachedOkxLiq: OkxLiqCachePayload | null = null;
  if (mode === 'live' && totalOkxLiqUsd === 0 && env.DB) {
    const cached = await readD1EdgeCache<OkxLiqCachePayload>(
      env.DB,
      'okx_liq_fallback_v1'
    ).catch(() => null);
    if (cached?.data && cached.data.total_liq_24h_usd > 0 && Date.now() - cached.updatedAt <= 6 * 3600_000) {
      cachedOkxLiq = cached.data;
    }
  }

  // Free sweep-decayed 10x/25x/50x/100x liquidation cluster estimate from live 168h 1H candles & tracked OI
  const liquidationHeatmap = await fetchLiveEstimatedLiquidationHeatmap(
    spot,
    aggregatedOiUsd > 0 ? aggregatedOiUsd : 18_000_000_000
  );

  // Zero-socket 3-day D1 OI Flush detector & 1Y Leverage Percentile comparison (7D ago vs Today)
  let oiChange3dPct: number | null = null;
  let postCascadeOiReset = false;
  const computeLeveragePctScore = (annFundingPct: number, oiUsdVal: number) => {
    const fComponent = Math.max(0, Math.min(100, ((annFundingPct + 12) / 52) * 100));
    const oiComponent = oiUsdVal > 0 ? Math.max(0, Math.min(100, ((oiUsdVal / 1e9 - 8) / 28) * 100)) : 45;
    return Number((0.65 * fComponent + 0.35 * oiComponent).toFixed(1));
  };
  const currentLevPct = computeLeveragePctScore(annualizedFundingPct, aggregatedOiUsd);
  let sevenDaysAgoLevPct = Number(Math.max(5, Math.min(95, currentLevPct + 6)).toFixed(1));

  if (env.DB && aggregatedOiUsd > 0) {
    try {
      const todayUtc = nowIso.slice(0, 10);
      const oiRows = await env.DB.prepare(
        'SELECT snapshot_date, aggregated_oi_usd, funding_8h_pct FROM telemetry_snapshots WHERE aggregated_oi_usd IS NOT NULL ORDER BY snapshot_date DESC LIMIT 8'
      ).all<{ snapshot_date?: string; aggregated_oi_usd?: number; funding_8h_pct?: number }>();
      let priorPeakOiUsd = 0;
      const rowsList = oiRows?.results || [];
      for (let rIdx = 0; rIdx < rowsList.length; rIdx++) {
        const row = rowsList[rIdx];
        const dStr = String(row.snapshot_date || '').slice(0, 10);
        const val = Number(row.aggregated_oi_usd);
        if (rIdx <= 3 && dStr && dStr < todayUtc && Number.isFinite(val) && val > priorPeakOiUsd) {
          priorPeakOiUsd = val;
        }
        if (rIdx === rowsList.length - 1 && rIdx >= 2 && dStr < todayUtc) {
          const pastFund8h = Number(row.funding_8h_pct);
          const pastAnn = Number.isFinite(pastFund8h) ? pastFund8h * 3 * 365 : annualizedFundingPct;
          sevenDaysAgoLevPct = computeLeveragePctScore(pastAnn, Number.isFinite(val) ? val : aggregatedOiUsd);
        }
      }
      if (priorPeakOiUsd > 0) {
        oiChange3dPct = Number((((aggregatedOiUsd - priorPeakOiUsd) / priorPeakOiUsd) * 100).toFixed(2));
        postCascadeOiReset = oiChange3dPct <= -18 && avgFunding8hPct <= 0.005;
      }
    } catch {
      // Non-fatal in mock or uninitialized D1 environments
    }
  }
  const levDelta7d = Number((currentLevPct - sevenDaysAgoLevPct).toFixed(1));
  const leveragePercentile1y = {
    current_pct: currentLevPct,
    seven_days_ago_pct: sevenDaysAgoLevPct,
    delta_7d_pct: levDelta7d,
    regime_vi:
      currentLevPct >= 75
        ? 'Đòn bẩy nóng (Phân vị cao)'
        : currentLevPct <= 30
        ? 'Đòn bẩy mát / Sạch đòn bẩy'
        : 'Đòn bẩy cân bằng',
    regime_en:
      currentLevPct >= 75
        ? 'Elevated Leverage Percentile'
        : currentLevPct <= 30
        ? 'Washed-Out / Cool Leverage'
        : 'Balanced Leverage Percentile',
  };

  const [coinbasePremiumRaw, takerBuyRatiosRaw, prevTakerLkg, prevCbLkg] =
    mode === 'live'
      ? await Promise.all([
          staged ? staged[1].data.premium : safeSettled(fetchCoinbasePremiumIndex(4000, spot), null),
          staged ? staged[1].data.taker : safeSettled(fetchTakerBuyRatios(4000), null),
          readD1EdgeCache<{ pct1h: number | null; pct4h: number | null; pct24h: number | null; source: string }>(
            env.DB,
            'taker_buy_lkg_v1'
          ).catch(() => null),
          readD1EdgeCache<Awaited<ReturnType<typeof fetchCoinbasePremiumIndex>>>(
            env.DB,
            'coinbase_premium_lkg_v1'
          ).catch(() => null),
        ])
      : [null, null, null, null];
  let coinbasePremium = coinbasePremiumRaw;
  if (mode === 'live') {
    if (coinbasePremium && coinbasePremium.coinbasePremiumPct != null) {
      await writeD1EdgeCache(env.DB, 'coinbase_premium_lkg_v1', coinbasePremium).catch(() => {});
    } else if (prevCbLkg?.data && prevCbLkg.data.coinbasePremiumPct != null) {
      coinbasePremium = {
        ...prevCbLkg.data,
        coinbaseSource: 'd1_lkg',
        isFallback: true,
      };
    }
  }
  let takerBuyRatios = takerBuyRatiosRaw;
  if (mode === 'live') {
    if (takerBuyRatios && takerBuyRatios.pct1h != null && takerBuyRatios.source !== 'unavailable') {
      await writeD1EdgeCache(env.DB, 'taker_buy_lkg_v1', takerBuyRatios).catch(() => {});
    } else if (prevTakerLkg?.data && prevTakerLkg.data.pct1h != null) {
      takerBuyRatios = prevTakerLkg.data as typeof takerBuyRatios;
    }
  }
  const keyLiquidationLevels = liquidationHeatmap?.bins
    ? extractKeyLiquidationLevels(liquidationHeatmap.bins, spot)
    : { shortsAbove: [], longsBelow: [] };

  return new Response(
    JSON.stringify({
      asset: 'BTC/USDT',
      mode,
      v62_oi_enriched: true,
      ingested_at: nowIso,
      spot_price_usd: spot,
      price_change_24h_pct: live.priceChange24h,
      summary: {
        aggregated_oi_usd: aggregatedOiUsd > 0 ? aggregatedOiUsd : null,
        aggregated_oi_btc: aggregatedOiBtc,
        oi_change_24h_pct: oi24hDeltas.totalChange24hPct,
        oi_coverage: oi24hDeltas.coverage,
        includes_binance_and_cme: includesBinanceAndCme,
        tracked_venues_count: liveExchanges.length,
        total_venues_count: exchanges.length,
        degraded_venues: degradedVenues,
        tracked_venues_names: trackedVenuesNames,
        oi_coverage_note_vi: includesBinanceAndCme
          ? `Tổng OI toàn cầu hợp nhất từ ${liveExchanges.length}/${exchanges.length} sàn Live (bao gồm Binance Futures, CME Bitcoin Futures, Bybit, OKX, Hyperliquid, Bitget, Deribit...).`
          : `Tổng OI thực tế từ ${liveExchanges.length}/${exchanges.length} sàn Live (${trackedVenuesNames.join(', ')}).`,
        oi_coverage_note_en: includesBinanceAndCme
          ? `Consolidated global Open Interest across ${liveExchanges.length}/${exchanges.length} live venues (including Binance Futures, CME Bitcoin Futures, Bybit, OKX, Hyperliquid, Bitget & Deribit).`
          : `Live Open Interest across ${liveExchanges.length}/${exchanges.length} tracked public venues (${trackedVenuesNames.join(', ')}).`,
        avg_funding_8h_pct: avgFunding8hPct,
        annualized_funding_pct: annualizedFundingPct,
        futures_basis_bps: avgBasisBps,
        long_short_ratio: lsRatio,
        long_short_ratio_source: lsRatioSource,
        long_short_ratio_is_fallback: lsRatioIsFallback,
        derivatives_pillar_z: fundingZ,
        oi_change_3d_pct: oiChange3dPct,
        post_cascade_oi_reset: postCascadeOiReset,
      },
      options_surface: {
        source: deribitOptions.source,
        is_fallback:
          deribitOptions.source !== 'deribit_public_v2' && deribitOptions.source !== 'okx_options_v5',
        freshness_status:
          deribitOptions.source === 'deribit_public_v2' || deribitOptions.source === 'okx_options_v5'
            ? 'live'
            : deribitOptions.source === 'd1_cached_options'
            ? 'delayed'
            : 'degraded',
        fetched_at_utc: deribitOptions.fetchedAtUtc,
        // Missing flags also exclude legacy cache rows with ambiguous model defaults.
        dvol_observed: deribitOptions.source === 'deribit_public_v2' && deribitOptions.dvolObserved === true,
        dvol_bar_start_ms: deribitOptions.dvolBarStartMs ?? null,
        dvol_index: deribitOptions.source === 'deribit_public_v2' && deribitOptions.dvolObserved ? deribitOptions.dvolIndex : null,
        atm_observed: deribitOptions.atmObserved === true,
        atm_iv_pct: deribitOptions.atmObserved ? deribitOptions.avgAtmIvPct : null,
        atm_iv_7d_pct: deribitOptions.atmIv7dPct ?? null,
        iv_term_slope_7d_30d_pct: deribitOptions.ivTermSlope7d30dPct ?? null,
        butterfly_25d_pct: deribitOptions.butterfly25dPct ?? null,
        term_structure_regime: deribitOptions.termStructureRegime ?? 'UNAVAILABLE',
        put_call_oi_ratio: deribitOptions.putCallOiRatio,
        skew_observed: deribitOptions.skewObserved === true,
        put_call_25d_skew_pct: deribitOptions.skewObserved ? deribitOptions.putCall25DeltaSkewPct : null,
        max_pain_usd: deribitOptions.maxPainStrikeUsd,
        total_options_oi_btc: deribitOptions.totalOpenInterestBtc,
        total_contracts: deribitOptions.totalContracts,
      },
      liquidations_24h:
        mode === 'simulated'
          ? {
              freshness_status: 'simulated' as FreshnessStatus,
              is_simulated: true,
              source: 'Simulated Reference (Opt-In)',
              long_liq_24h_usd: 42_600_000,
              short_liq_24h_usd: 31_400_000,
              total_liq_24h_usd: 74_000_000,
              window_hours: 24,
              order_count: 0,
              is_partial_window: false,
              window_label: '24h simulated',
            }
          : totalOkxLiqUsd > 0
          ? {
              freshness_status: 'live' as FreshnessStatus,
              is_simulated: false,
              fetched_at_utc: nowIso,
              source: 'OKX Public Liquidation Stream (Recent Filled Orders Sample)',
              long_liq_24h_usd: Math.round(longLiqUsd),
              short_liq_24h_usd: Math.round(shortLiqUsd),
              total_liq_24h_usd: totalOkxLiqUsd,
              window_hours: liqWindowHours,
              order_count: liqOrderCount,
              is_partial_window: true,
              window_label: liqWindowHours
                ? `~${liqWindowHours}h sample (${liqOrderCount} OKX fills)`
                : `recent sample (${liqOrderCount} OKX fills)`,
              note: `Recent single-venue OKX sample (${liqOrderCount} fills across ~${liqWindowHours ?? '?'}h) — NOT global 24H liquidations.`,
            }
          : cachedOkxLiq
          ? {
              freshness_status: 'delayed' as FreshnessStatus,
              is_simulated: false,
              fetched_at_utc: cachedOkxLiq.fetched_at_utc,
              source: 'OKX Public Liquidation Stream (D1 Cached Snapshot)',
              long_liq_24h_usd: cachedOkxLiq.long_liq_24h_usd,
              short_liq_24h_usd: cachedOkxLiq.short_liq_24h_usd,
              total_liq_24h_usd: cachedOkxLiq.total_liq_24h_usd,
              window_hours: cachedOkxLiq.window_hours,
              order_count: cachedOkxLiq.order_count,
              is_partial_window: true,
              window_label: cachedOkxLiq.window_label || `cached (${cachedOkxLiq.order_count} OKX fills)`,
              note: `Using recent D1 cached OKX liquidation snapshot (${cachedOkxLiq.fetched_at_utc}) while OKX endpoint recovers.`,
            }
          : {
              freshness_status: env.COINGLASS_API_KEY ? ('live' as FreshnessStatus) : ('unavailable' as FreshnessStatus),
              is_simulated: false,
              source: 'OKX Public Liquidation Stream / CoinGlass API',
              requires_env: 'COINGLASS_API_KEY',
              long_liq_24h_usd: null,
              short_liq_24h_usd: null,
              total_liq_24h_usd: null,
              window_hours: null,
              order_count: 0,
              is_partial_window: true,
              note: 'Awaiting live liquidation orders from OKX Public Stream or COINGLASS_API_KEY.',
            },
      divergence_scanner: {
        code: divergenceCode,
        label_vi: divergenceLabelVi,
        label_en: divergenceLabelEn,
        detail_vi: divergenceDetailVi,
        detail_en: divergenceDetailEn,
      },
      liquidation_heatmap: liquidationHeatmap,
      key_liquidation_levels: keyLiquidationLevels,
      coinbase_premium: coinbasePremium,
      taker_buy_ratios: takerBuyRatios,
      leverage_percentile_1y: leveragePercentile1y,
      oi_30d_divergence: oi30dDivergence,
      exchanges,
    }),
    {
      headers: {
        ...corsHeaders,
        'Cache-Control': 'public, max-age=45',
      },
    }
  );
}

