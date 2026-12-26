/**
 * ==============================================================================
 * @AtorynBot v9.0 Execution Plan, Limit Tier Sniper & Watch-Only Cold Vault
 * ==============================================================================
 * - 1:1 SSOT V3 Shared Allocation Kernel (/kehoach, /plan, Limit Tier T2/T3 alerts)
 * - Supports Simple vs Pro mode and daily/weekly/monthly DCA cadence
 * - Mobile-first HTML formatting (zero wide <pre> tables)
 * - Zero-Knowledge Watch-Only Cold Vault (/vilanh, /coldwallet)
 * - Proof-of-Forecast Share Card & Bitcoin Block Stamp (/share)
 */

import {
  computeSharedAllocation,
  getTrancheWeightPcts,
  type SharedAllocationDecision,
} from '../../../src/domain/quant/v3/sharedAllocationKernel';
import { readD1EdgeCache } from '../core/edgeCache';
import { escapeTelegramHtml } from '../core/security';
import type {
  DcaFrequency,
  EdgeQuantSnapshot,
  Env,
  ExperienceMode,
  LiveMarketSnapshot,
  Locale,
  V3DailyLimitAnchor,
} from '../core/types';
import {
  fetchWatchOnlyAddressStats,
  validateBitcoinWatchAddress,
  type WatchOnlyWalletSnapshot,
} from '../services/coldWalletService';
import { collectOgCardSnapshot } from '../services/ogCardService';
import { computePeriodBaseBudget, type EdgeTelegramState } from './edgeStateReader';
import { WEB_TERMINAL_URL } from './telegramClient';
import {
  deleteUserWatchWallet,
  getUserProfile,
  listUserWatchWallets,
  MAX_WATCH_WALLETS_PER_CHAT,
  upsertUserWatchWallet,
} from './userRepo';

const EDGE_OG_CARD_URL = 'https://btc-macro-edge-worker.thunderkill016.workers.dev/api/v1/og-card';
export const V3_LIMIT_ANCHOR_CACHE_KEY = 'v3_limit_targets_v1';

export interface EdgeV3ExecutionContext {
  decision: SharedAllocationDecision;
  longMagnetUsd: number | null;
  skew25dPct: number | null;
  etfAbsorb7dRatio: number | null;
}

export async function computeEdgeV3AllocationPlan(
  env: Env,
  live: LiveMarketSnapshot,
  snap: EdgeQuantSnapshot,
  baseBudgetUsd: number
): Promise<EdgeV3ExecutionContext> {
  const [cachedDeriv, cachedEtf, cachedMacro] = await Promise.all([
    readD1EdgeCache<{
      summary?: { avg_funding_8h_pct?: number; oi_change_3d_pct?: number | null };
      coinbase_premium?: {coinbasePremiumPct?:number|null;coinbaseSource?:string};
      liquidation_heatmap?: { top_long_magnet?: { priceUsd?: number | null } | null };
      options_surface?: {
        put_call_25d_skew_pct?: number | null;
        iv_term_slope_7d_30d_pct?: number | null;
      };
    }>(env.DB, 'derivatives_inst_live_v9').catch(() => null),
    readD1EdgeCache<{ flow7dMillionsUSD?: number | null; rolling7dNetFlowMillionsUSD?: number | null }>(
      env.DB,
      'etf_flows_live_v4'
    ).catch(() => null),
    readD1EdgeCache<{
      fred?: { vixIndex?: number | null; fedNetLiquidity4wRocPct?: number | null };
      deribitOptions?: { ivTermSlope7d30dPct?: number | null };
    }>(env.DB, 'macro_live_v9').catch(() => null),

  ]);

  const longMagnetUsd =
    cachedDeriv?.data?.liquidation_heatmap?.top_long_magnet?.priceUsd ?? null;
  const skew25dPct = cachedDeriv?.data?.options_surface?.put_call_25d_skew_pct ?? null;
  const ivTermSlope7d30dPct =
    cachedDeriv?.data?.options_surface?.iv_term_slope_7d_30d_pct ??
    cachedMacro?.data?.deribitOptions?.ivTermSlope7d30dPct ??
    null;
  const oiChange3dPct = cachedDeriv?.data?.summary?.oi_change_3d_pct ?? null;
  const funding8hPct = cachedDeriv?.data?.summary?.avg_funding_8h_pct ?? null;
  const premium = cachedDeriv?.data?.coinbase_premium;
  const usSpotPremiumPct = premium?.coinbaseSource === 'd1_lkg' ? null : premium?.coinbasePremiumPct ?? null;
  const etf7dUsdM =
    cachedEtf?.data?.flow7dMillionsUSD ??
    cachedEtf?.data?.rolling7dNetFlowMillionsUSD ??
    null;
  const etfAbsorb7dRatio =
    etf7dUsdM !== null && Number.isFinite(etf7dUsdM) && Number.isFinite(live.price) && live.price > 1000
      ? Number(((etf7dUsdM * 1_000_000) / live.price / (7 * 450)).toFixed(2))
      : null;

  const distBear = snap.institutional.regimeResult.probabilities?.DISTRIBUTION_BEAR;
  const hmmBearishProb =
    typeof distBear === 'number' && Number.isFinite(distBear)
      ? Number((distBear > 1 ? distBear / 100 : distBear).toFixed(3))
      : 0.25;

  const decision = computeSharedAllocation(
    {
      dateUtc: new Date().toISOString().slice(0, 10),
      spotPrice: live.price,
      realizedPrice: snap.realizedPrice ?? snap.sma200w,
      trueMarketMeanPrice: snap.trueMarketMean,
      sthRealizedPrice: snap.sth155dVwap,
      sma200w: snap.sma200w,
      mvrvRatio: snap.mvrv ?? 1.0,
      rsi14w: snap.rsi14,
      pillarMultiplier: Number.isFinite(snap.conf.multiplier) ? Number(snap.conf.multiplier.toFixed(2)) : 0,
      kellyMultiplier: Number.isFinite(snap.institutional.kellyMultiplier) ? Number(snap.institutional.kellyMultiplier.toFixed(2)) : 0,
      hmmBearishProb,
      etfAbsorb7dRatio,
      longMagnetPrice: longMagnetUsd,
      skew25dPct,
      vixIndex: cachedMacro?.data?.fred?.vixIndex ?? null,
      fedNetLiquidity4wRocPct: cachedMacro?.data?.fred?.fedNetLiquidity4wRocPct ?? null,
      usSpotPremiumPct,
      ivTermSlope7d30dPct,
      oiChange3dPct,
      funding8hPct,
    },
    baseBudgetUsd
  );

  return { decision, longMagnetUsd, skew25dPct, etfAbsorb7dRatio };
}

export function buildDailyLimitAnchor(
  live: LiveMarketSnapshot & {dailyClose:NonNullable<LiveMarketSnapshot['dailyClose']>},
  ctx: EdgeV3ExecutionContext
): V3DailyLimitAnchor {
  const [, tier2, tier3] = ctx.decision.tranches;
  const nowIso = new Date().toISOString();
  return {
    dateUtc: nowIso.slice(0, 10),
    basis:live.dailyClose,
    openSpotUsd: Math.round(live.dailyClose.close),
    tier2LimitUsd: tier2.limitPriceUsd,
    tier3LimitUsd: tier3.limitPriceUsd,
    tier2Weight: tier2.weight,
    tier3Weight: tier3.weight,
    tier2Rationale: tier2.rationaleKey,
    tier3Rationale: tier3.rationaleKey,
    valuationMultiplier: ctx.decision.valuationMultiplier,
    headwindIndex: ctx.decision.headwindIndex,
    longMagnetUsd: ctx.longMagnetUsd ? Math.round(ctx.longMagnetUsd) : null,
    anchoredAtUtc: nowIso,
  };
}

export type LimitTierHitKind = 'TIER3_FLOOR' | 'TIER2_LIQUIDATION' | null;

export function evaluateLimitTierTrigger(
  spotUsd: number,
  anchor: V3DailyLimitAnchor | null | undefined
): LimitTierHitKind {
  if (!anchor || !Number.isFinite(spotUsd) || spotUsd <= 100) return null;
  if (Number.isFinite(anchor.tier3LimitUsd) && anchor.tier3LimitUsd > 100 && spotUsd <= anchor.tier3LimitUsd * 1.005) {
    return 'TIER3_FLOOR';
  }
  if (Number.isFinite(anchor.tier2LimitUsd) && anchor.tier2LimitUsd > 100 && spotUsd <= anchor.tier2LimitUsd * 1.005) {
    return 'TIER2_LIQUIDATION';
  }
  return null;
}

function fmtFreqVi(freq: DcaFrequency): string {
  if (freq === 'daily') return 'Hàng ngày';
  if (freq === 'weekly') return 'Hàng tuần';
  return 'Hàng tháng';
}

function fmtFreqEn(freq: DcaFrequency): string {
  if (freq === 'daily') return 'Daily';
  if (freq === 'weekly') return 'Weekly';
  return 'Monthly';
}

/**
 * Renders `/kehoach` (or `nav:plan`) — Mobile-first 3-Step Execution Plan synced 1:1 with Web Kernel v3.0.
 */
export function renderV3ExecutionPlanFromState(
  state: EdgeTelegramState,
  lang: Locale,
  mode: ExperienceMode = 'simple',
  monthlyBudgetUsd = 500,
  dcaFrequency: DcaFrequency = 'monthly'
): string {
  const isVi = lang === 'vi';
  const isPro = mode === 'pro';
  if (!state.effectiveGate) return isVi ? 'Chờ xác nhận Hard Gate • Chưa có kế hoạch giải ngân' : 'Awaiting a fresh Hard Gate before sizing';
  const { live, snap, v3Decision, anchor, periodBaseBudget } = state;
  const [t1, t2, t3] = v3Decision.tranches;
  const [w1, w2, w3] = getTrancheWeightPcts(v3Decision.tranches);

  const pctDiff = (px: number) => {
    const pct = ((px - live.price) / Math.max(1, live.price)) * 100;
    return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
  };
  const fmtVnd = (usd: number) => `${Math.round(usd * live.p2pUsdtVnd).toLocaleString('vi-VN')} ₫`;
  const totalVnd = fmtVnd(v3Decision.totalBudgetUsd);
  const totalSats = Math.round((v3Decision.totalBudgetUsd / Math.max(1, live.price)) * 1e8).toLocaleString();
  const headwindPct = Math.round(v3Decision.headwindIndex * 100);

  if (!isPro) {
    if (isVi) {
      return (
        `🎯 <b>KẾ HOẠCH CHIA 3 BƯỚC MUA AN TOÀN</b>\n` +
        `<i>Chế độ Dễ hiểu · Không mua đuổi một lần</i>\n` +
        `━━━━━━━━━━━━━━━━━━\n` +
        `• <b>Giá BTC:</b> <code>$${Math.round(live.price).toLocaleString()}</code> (${live.priceChange24h >= 0 ? '+' : ''}${live.priceChange24h.toFixed(2)}%)\n` +
        `• <b>Điểm mua chu kỳ:</b> <b>${snap.conf.scoreExact.toFixed(1)}/100</b> — <i>${snap.conf.zoneVi}</i>\n` +
        `• <b>Vốn chu kỳ (${fmtFreqVi(dcaFrequency)}):</b> Gốc <code>$${periodBaseBudget}</code> × <b>${v3Decision.valuationMultiplier.toFixed(2)}x</b> = <b>$${Math.round(v3Decision.totalBudgetUsd).toLocaleString()}</b> (~${totalVnd} ≈ ${totalSats} sats)\n\n` +
        `<b>1️⃣ Bước 1 — Mua ngay giá hiện tại (${w1}%)</b>\n` +
        `   ↳ <b>$${Math.round(t1.amountUsd).toLocaleString()}</b> (~${fmtVnd(t1.amountUsd)}) quanh <code>$${t1.limitPriceUsd.toLocaleString()}</code>\n\n` +
        `<b>2️⃣ Bước 2 — Đặt Limit chờ rung lắc (${w2}%)</b>\n` +
        `   ↳ <b>$${Math.round(t2.amountUsd).toLocaleString()}</b> (~${fmtVnd(t2.amountUsd)}) tại <code>$${t2.limitPriceUsd.toLocaleString()}</code> (${pctDiff(t2.limitPriceUsd)})\n\n` +
        `<b>3️⃣ Bước 3 — Dự phòng bắt đáy sâu (${w3}%)</b>\n` +
        `   ↳ <b>$${Math.round(t3.amountUsd).toLocaleString()}</b> (~${fmtVnd(t3.amountUsd)}) tại <code>$${t3.limitPriceUsd.toLocaleString()}</code> (${pctDiff(t3.limitPriceUsd)})\n\n` +
        `💡 <i>Khớp xong hãy gõ <code>/mua ${Math.round(t1.amountUsd)}</code> để ghi sổ giá vốn. Đổi ngân sách: <code>/von ${monthlyBudgetUsd} weekly</code></i>`
      );
    }
    return (
      `🎯 <b>3-STEP SAFE ACCUMULATION PLAN</b>\n` +
      `<i>Simple Mode · Avoid Buying All at Once</i>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>BTC Spot:</b> <code>$${Math.round(live.price).toLocaleString()}</code> (${live.priceChange24h >= 0 ? '+' : ''}${live.priceChange24h.toFixed(2)}%)\n` +
      `• <b>Cycle Score:</b> <b>${snap.conf.scoreExact.toFixed(1)}/100</b> — <i>${snap.conf.zoneEn}</i>\n` +
      `• <b>${fmtFreqEn(dcaFrequency)} Allocation:</b> Base <code>$${periodBaseBudget}</code> × <b>${v3Decision.valuationMultiplier.toFixed(2)}x</b> = <b>$${Math.round(v3Decision.totalBudgetUsd).toLocaleString()}</b> (≈ ${totalSats} sats)\n\n` +
      `<b>1️⃣ Step 1 — Buy Now at Spot (${w1}%)</b>\n` +
      `   ↳ <b>$${Math.round(t1.amountUsd).toLocaleString()}</b> near <code>$${t1.limitPriceUsd.toLocaleString()}</code>\n\n` +
      `<b>2️⃣ Step 2 — Tactical Dip Limit (${w2}%)</b>\n` +
      `   ↳ <b>$${Math.round(t2.amountUsd).toLocaleString()}</b> @ <code>$${t2.limitPriceUsd.toLocaleString()}</code> (${pctDiff(t2.limitPriceUsd)})\n\n` +
      `<b>3️⃣ Step 3 — Deep Floor Reserve (${w3}%)</b>\n` +
      `   ↳ <b>$${Math.round(t3.amountUsd).toLocaleString()}</b> @ <code>$${t3.limitPriceUsd.toLocaleString()}</code> (${pctDiff(t3.limitPriceUsd)})\n\n` +
      `💡 <i>Log fills anytime via <code>/mua ${Math.round(t1.amountUsd)}</code> · Adjust budget: <code>/von ${monthlyBudgetUsd} weekly</code></i>`
    );
  }

  const gateTextVi = state.effectiveGate.labelVi;
  const gateTextEn = state.effectiveGate.labelEn;
  const anchorLineVi = anchor
    ? `\n• <b>Anchor 00:05 UTC (${anchor.dateUtc}):</b> T2 <code>$${anchor.tier2LimitUsd.toLocaleString()}</code> • T3 <code>$${anchor.tier3LimitUsd.toLocaleString()}</code>`
    : '';
  const anchorLineEn = anchor
    ? `\n• <b>00:05 UTC Anchor (${anchor.dateUtc}):</b> T2 <code>$${anchor.tier2LimitUsd.toLocaleString()}</code> • T3 <code>$${anchor.tier3LimitUsd.toLocaleString()}</code>`
    : '';

  if (isVi) {
    return (
      `🎯 <b>KẾ HOẠCH CHIA LỆNH KERNEL v3.0 (PRO)</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Spot:</b> <code>$${Math.round(live.price).toLocaleString()}</code> | <b>Confluence:</b> <code>${snap.conf.scoreExact.toFixed(1)}/100</code>\n` +
      `• <b>Kernel Sizing:</b> Gốc <code>$${periodBaseBudget}</code> (${fmtFreqVi(dcaFrequency)}) × <b>${v3Decision.valuationMultiplier.toFixed(2)}x</b> = <b>$${Math.round(v3Decision.totalBudgetUsd).toLocaleString()}</b> (~${totalVnd})\n` +
      `• <b>Headwind H(t):</b> <code>${headwindPct}%</code> | <b>Cap Gate:</b> ${gateTextVi}\n` +
      `• <b>Sàn 3 Lớp:</b> 200W <code>$${Math.round(snap.sma200w).toLocaleString()}</code> · TMM <code>$${Math.round(snap.trueMarketMean).toLocaleString()}</code> · RP <code>${snap.realizedPrice != null ? `$${Math.round(snap.realizedPrice).toLocaleString()}` : '—'}</code>\n\n` +
      `<b>Thang Chia Lệnh 3 Tầng (Hiệu lực 14D):</b>\n` +
      `• <b>T1 Market (${w1}%):</b> <b>$${Math.round(t1.amountUsd).toLocaleString()}</b> @ <code>$${t1.limitPriceUsd.toLocaleString()}</code>\n` +
      `• <b>T2 Limit Nhịp Rũ (${w2}%):</b> <b>$${Math.round(t2.amountUsd).toLocaleString()}</b> @ <code>$${t2.limitPriceUsd.toLocaleString()}</code> (${pctDiff(t2.limitPriceUsd)})\n` +
      `• <b>T3 Limit Sàn On-Chain (${w3}%):</b> <b>$${Math.round(t3.amountUsd).toLocaleString()}</b> @ <code>$${t3.limitPriceUsd.toLocaleString()}</code> (${pctDiff(t3.limitPriceUsd)})` +
      anchorLineVi
    );
  }

  return (
    `🎯 <b>KERNEL v3.0 EXECUTION PLAN (PRO)</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `• <b>Spot:</b> <code>$${Math.round(live.price).toLocaleString()}</code> | <b>Confluence:</b> <code>${snap.conf.scoreExact.toFixed(1)}/100</code>\n` +
    `• <b>Kernel Sizing:</b> Base <code>$${periodBaseBudget}</code> (${fmtFreqEn(dcaFrequency)}) × <b>${v3Decision.valuationMultiplier.toFixed(2)}x</b> = <b>$${Math.round(v3Decision.totalBudgetUsd).toLocaleString()}</b>\n` +
    `• <b>Headwind H(t):</b> <code>${headwindPct}%</code> | <b>Cap Gate:</b> ${gateTextEn}\n` +
    `• <b>3-Layer Floors:</b> 200W MA <code>$${Math.round(snap.sma200w).toLocaleString()}</code> · TMM <code>$${Math.round(snap.trueMarketMean).toLocaleString()}</code> · RP <code>${snap.realizedPrice != null ? `$${Math.round(snap.realizedPrice).toLocaleString()}` : '—'}</code>\n\n` +
    `<b>3-Tier Order Ladder (14D GTC):</b>\n` +
    `• <b>T1 Market (${w1}%):</b> <b>$${Math.round(t1.amountUsd).toLocaleString()}</b> @ <code>$${t1.limitPriceUsd.toLocaleString()}</code>\n` +
    `• <b>T2 Tactical Dip (${w2}%):</b> <b>$${Math.round(t2.amountUsd).toLocaleString()}</b> @ <code>$${t2.limitPriceUsd.toLocaleString()}</code> (${pctDiff(t2.limitPriceUsd)})\n` +
    `• <b>T3 On-Chain Floor (${w3}%):</b> <b>$${Math.round(t3.amountUsd).toLocaleString()}</b> @ <code>$${t3.limitPriceUsd.toLocaleString()}</code> (${pctDiff(t3.limitPriceUsd)})` +
    anchorLineEn
  );
}

/**
 * Push notification sent ONLY when live Spot enters anchored Tier 2 or Tier 3 fill zone.
 */
export function renderLimitTierTouchAlert(params: {
  hitTier: Exclude<LimitTierHitKind, null>;
  live: LiveMarketSnapshot;
  snap: EdgeQuantSnapshot;
  anchor: V3DailyLimitAnchor;
  lang: Locale;
  monthlyBudgetUsd: number;
  mode?: ExperienceMode;
  dcaFrequency?: DcaFrequency;
}): { text: string; markup: any } {
  const { hitTier, live, snap, anchor, lang, monthlyBudgetUsd, dcaFrequency = 'monthly' } = params;
  const isVi = lang === 'vi';
  const periodBase = computePeriodBaseBudget(monthlyBudgetUsd, dcaFrequency);
  const totalBudget = periodBase * anchor.valuationMultiplier;
  const isTier3 = hitTier === 'TIER3_FLOOR';
  const weight = isTier3 ? anchor.tier3Weight : anchor.tier2Weight;
  const limitUsd = isTier3 ? anchor.tier3LimitUsd : anchor.tier2LimitUsd;
  const amountUsd = Math.round(totalBudget * weight);
  const amountVnd = Math.round(amountUsd * live.p2pUsdtVnd).toLocaleString('vi-VN');

  const text = isVi
    ? `🎯 <b>TÍN HIỆU KHỚP LỆNH CHỜ ${isTier3 ? 'TẦNG 3 (SÀN DÀI HẠN)' : 'TẦNG 2 (NHỊP RŨ)'}</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Spot BTC vừa chạm:</b> <code>$${Math.round(live.price).toLocaleString()}</code> (Mục tiêu chờ: <code>$${limitUsd.toLocaleString()}</code>)\n` +
      `• <b>Điểm Chu Kỳ:</b> <b>${snap.conf.scoreExact.toFixed(1)}/100</b> (${snap.conf.zoneVi})\n` +
      `• <b>Phần vốn tầng này (${Math.round(weight * 100)}%):</b> <b>$${amountUsd.toLocaleString()}</b> (~${amountVnd} ₫)\n\n` +
      `💡 <i>Nếu lệnh Limit đã khớp, hãy ghi sổ bằng <code>/mua ${amountUsd}</code></i>`
    : `🎯 <b>LIMIT FILL TRIGGER: ${isTier3 ? 'TIER 3 (DEEP FLOOR)' : 'TIER 2 (TACTICAL DIP)'}</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Live Spot:</b> <code>$${Math.round(live.price).toLocaleString()}</code> (Limit target: <code>$${limitUsd.toLocaleString()}</code>)\n` +
      `• <b>Confluence Score:</b> <b>${snap.conf.scoreExact.toFixed(1)}/100</b> (${snap.conf.zoneEn})\n` +
      `• <b>Tranche Allocation (${Math.round(weight * 100)}%):</b> <b>$${amountUsd.toLocaleString()}</b>\n\n` +
      `💡 <i>Once filled, log it to your ledger with <code>/mua ${amountUsd}</code></i>`;

  const markup = {
    inline_keyboard: [
      ...(amountUsd >= 10
        ? [
            [
              {
                text: isVi
                  ? `✅ Đã khớp $${amountUsd.toLocaleString()}`
                  : `✅ Log Fill $${amountUsd.toLocaleString()}`,
                callback_data: `fill:buy:${amountUsd}`,
              },
            ],
          ]
        : []),
      [
        { text: isVi ? '🎯 Xem kế hoạch mua' : '🎯 Buy Plan', callback_data: 'nav:plan' },
        { text: isVi ? '💼 Sổ lệnh & Ví' : '💼 Wallet', callback_data: 'nav:wallet' },
      ],
      [{ text: '🌐 Web Terminal', url: WEB_TERMINAL_URL }],
    ],
  };

  return { text, markup };
}

export async function fetchColdWalletWithCache(
  env: Env,
  address: string
): Promise<WatchOnlyWalletSnapshot | null> {
  const clean = address.trim();
  const cacheKey = `cold_addr:${clean}`;
  const cached = await readD1EdgeCache<WatchOnlyWalletSnapshot>(env.DB, cacheKey).catch(() => null);
  if (cached && Date.now() - cached.updatedAt < 10 * 60_000) {
    return cached.data;
  }
  const fresh = await fetchWatchOnlyAddressStats(clean).catch(() => null);
  if (fresh) {
    const { writeD1EdgeCache } = await import('../core/edgeCache');
    await writeD1EdgeCache(env.DB, cacheKey, fresh).catch(() => {});
    return fresh;
  }
  return cached?.data ?? null;
}

export async function renderColdWalletDashboard(
  env: Env,
  chatId: string,
  lang: Locale,
  state?: EdgeTelegramState
): Promise<string> {
  const isVi = lang === 'vi';
  const [wallets, livePriceUsd, p2pRate, feeSat] = await Promise.all([
    listUserWatchWallets(env, chatId),
    state ? Promise.resolve(state.live.price) : readD1EdgeCache<{ live?: { price?: number } }>(env.DB, 'terminal_state_v4').then((c) => c?.data?.live?.price ?? 0).catch(() => 0),
    state ? Promise.resolve(state.live.p2pUsdtVnd) : Promise.resolve(25800),
    state ? Promise.resolve(state.live.mempool.halfHourFee) : Promise.resolve(2),
  ]);

  const spotRef = livePriceUsd > 1000 ? livePriceUsd : 68500;
  if (wallets.length === 0) {
    return isVi
      ? `🧊 <b>VÍ LẠNH WATCH-ONLY (ZERO-KNOWLEDGE)</b>\n` +
        `━━━━━━━━━━━━━━━━━━\n` +
        `Chưa có địa chỉ ví lạnh nào được theo dõi.\n\n` +
        `• <b>Cách thêm:</b> <code>/vilanh bc1q... Ledger</code>\n` +
        `• <b>Bảo mật:</b> Chỉ đọc số dư công khai trên blockchain, <b>chặn tuyệt đối</b> <code>xpub/ypub/zpub</code> & seed phrase.`
      : `🧊 <b>WATCH-ONLY COLD VAULT (ZERO-KNOWLEDGE)</b>\n` +
        `━━━━━━━━━━━━━━━━━━\n` +
        `No watch-only Bitcoin address linked yet.\n\n` +
        `• <b>Add:</b> <code>/vilanh bc1q... Ledger</code>\n` +
        `• <b>Privacy:</b> Reads only public UTXO balances and blocks extended public keys (<code>xpub/ypub/zpub</code>).`;
  }

  let totalSats = 0;
  let totalUtxos = 0;
  const rows: string[] = [];

  for (const w of wallets) {
    const fresh = await fetchColdWalletWithCache(env, w.address).catch(() => null);
    const sats = fresh?.confirmedSats ?? w.last_confirmed_sats ?? 0;
    const utxos = fresh?.utxoCount ?? w.last_utxo_count ?? 0;
    if (fresh && fresh.confirmedSats !== w.last_confirmed_sats) {
      await upsertUserWatchWallet(env, chatId, w.address, w.label, fresh.confirmedSats, fresh.utxoCount).catch(() => {});
    }
    totalSats += sats;
    totalUtxos += utxos;
    const shortAddr = `${w.address.slice(0, 6)}…${w.address.slice(-4)}`;
    rows.push(
      `• <b>${escapeTelegramHtml(w.label)}</b> (<code>${escapeTelegramHtml(shortAddr)}</code>): ` +
        `<code>${(sats / 1e8).toFixed(5)} BTC</code> (${utxos} UTXO)`
    );
  }

  const totalBtc = totalSats / 1e8;
  const totalUsd = Math.round(totalBtc * spotRef);
  const totalVnd = Math.round(totalUsd * p2pRate).toLocaleString('vi-VN');
  const consolidationCostUsd = (
    ((Math.max(1, totalUtxos) * 68 + 43) * Math.max(1, feeSat)) /
    1e8
  ) * spotRef;

  if (isVi) {
    return (
      `🧊 <b>VÍ LẠNH WATCH-ONLY (${wallets.length}/${MAX_WATCH_WALLETS_PER_CHAT})</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `${rows.join('\n')}\n\n` +
      `• <b>Tổng tài sản ví lạnh:</b> <code>${totalBtc.toFixed(6)} BTC</code> (~<b>$${totalUsd.toLocaleString()}</b> ≈ ${totalVnd} ₫)\n` +
      `• <b>Chi phí gộp ${totalUtxos} UTXO (@ ${feeSat} sat/vB):</b> ~$${consolidationCostUsd.toFixed(2)}\n` +
      `💡 <i>Xóa địa chỉ: <code>/vilanh xoa Nhãn</code></i>`
    );
  }

  return (
    `🧊 <b>WATCH-ONLY COLD VAULT (${wallets.length}/${MAX_WATCH_WALLETS_PER_CHAT})</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `${rows.join('\n')}\n\n` +
    `• <b>Combined Cold Stack:</b> <code>${totalBtc.toFixed(6)} BTC</code> (~<b>$${totalUsd.toLocaleString()}</b>)\n` +
    `• <b>Consolidate ${totalUtxos} UTXOs (@ ${feeSat} sat/vB):</b> ~$${consolidationCostUsd.toFixed(2)}\n` +
    `💡 <i>Remove entry: <code>/vilanh remove Label</code></i>`
  );
}

export async function handleColdWalletCommand(
  env: Env,
  chatId: string,
  argsRaw: string,
  lang: Locale,
  state?: EdgeTelegramState
): Promise<string> {
  const isVi = lang === 'vi';
  const trimmed = argsRaw.trim();
  if (!trimmed) {
    return renderColdWalletDashboard(env, chatId, lang, state);
  }

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('xoa ') || lower.startsWith('remove ') || lower.startsWith('del ')) {
    const target = trimmed.replace(/^(xoa|remove|del)\s+/i, '').trim();
    const deleted = await deleteUserWatchWallet(env, chatId, target);
    if (deleted === 0) {
      return isVi
        ? `⚠️ Không tìm thấy địa chỉ hoặc nhãn <code>${escapeTelegramHtml(target)}</code>.`
        : `⚠️ No watch wallet found matching <code>${escapeTelegramHtml(target)}</code>.`;
    }
    return (
      (isVi
        ? `🗑️ Đã gỡ <b>${deleted}</b> địa chỉ ví lạnh khỏi danh sách.\n\n`
        : `🗑️ Removed <b>${deleted}</b> watch-only entry.\n\n`) +
      (await renderColdWalletDashboard(env, chatId, lang, state))
    );
  }

  const parts = trimmed.split(/\s+/);
  const rawAddr = parts[0];
  const label = parts.slice(1).join(' ') || `Cold Vault #${parts[0].slice(-4)}`;
  const validation = validateBitcoinWatchAddress(rawAddr);
  if (!validation.valid) {
    if (validation.kind === 'xpub') {
      return isVi
        ? `🔒 <b>TỪ CHỐI XPUB/YPUB/ZPUB ĐỂ BẢO VỆ QUYỀN RIÊNG TƯ</b>\n\n` +
          `Hệ thống chặn gửi khóa mở rộng (<code>xpub/ypub/zpub</code>) lên máy chủ.\n` +
          `👉 Vui lòng chỉ dùng địa chỉ công khai đơn lẻ (<code>bc1q...</code>, <code>bc1p...</code>, <code>1...</code>, <code>3...</code>).`
        : `🔒 <b>XPUB/YPUB/ZPUB BLOCKED FOR PRIVACY</b>\n\n` +
          `Extended public keys are never accepted on server relays.\n` +
          `👉 Track individual mainnet addresses (<code>bc1q...</code>, <code>bc1p...</code>, <code>1...</code>, <code>3...</code>).`;
    }
    return isVi
      ? `⚠️ <b>Địa chỉ Bitcoin không hợp lệ</b>\n\nChỉ hỗ trợ địa chỉ mainnet chuẩn (<code>bc1q...</code>, <code>bc1p...</code>, <code>1...</code>, <code>3...</code>).\nVí dụ: <code>/vilanh bc1q... Ledger</code>`
      : `⚠️ <b>Invalid Bitcoin Mainnet Address</b>\n\nExpected <code>bc1q...</code>, <code>bc1p...</code>, <code>1...</code>, or <code>3...</code>.`;
  }

  const stat = await fetchColdWalletWithCache(env, validation.normalized);
  const saveRes = await upsertUserWatchWallet(
    env,
    chatId,
    validation.normalized,
    label,
    stat?.confirmedSats ?? 0,
    stat?.utxoCount ?? 0
  );

  if (!saveRes.saved && saveRes.reason === 'limit_reached') {
    return isVi
      ? `⚠️ Đã đạt giới hạn <b>${MAX_WATCH_WALLETS_PER_CHAT} địa chỉ ví lạnh</b>. Hãy xóa bớt bằng <code>/vilanh xoa Nhãn</code> trước khi thêm mới.`
      : `⚠️ Maximum of <b>${MAX_WATCH_WALLETS_PER_CHAT} watch-only addresses</b> reached. Remove one with <code>/vilanh remove Label</code>.`;
  }

  return renderColdWalletDashboard(env, chatId, lang, state);
}

export async function renderProofShareCardMessage(
  env: Env,
  lang: Locale
): Promise<{ text: string; ogCardUrl: string; verifyUrl: string }> {
  const isVi = lang === 'vi';
  const og = await collectOgCardSnapshot(env);
  const ogCardUrl = `${EDGE_OG_CARD_URL}?lang=${lang}&theme=dark`;
  const verifyUrl = `${WEB_TERMINAL_URL}/verify`;

  const blockConfirmed = og.otsStatus === 'BITCOIN_BLOCK_CONFIRMED' && og.bitcoinBlockHeight != null;
  const blockLine = blockConfirmed
    ? isVi
      ? `✅ <b>Dấu Mộc Bitcoin:</b> <a href="https://mempool.space/block/${og.bitcoinBlockHeight}">Block #${og.bitcoinBlockHeight!.toLocaleString('en-US')}</a> (OpenTimestamps)`
      : `✅ <b>Bitcoin Proof:</b> <a href="https://mempool.space/block/${og.bitcoinBlockHeight}">Block #${og.bitcoinBlockHeight!.toLocaleString('en-US')}</a> (OpenTimestamps)`
    : isVi
      ? `⏳ <b>OpenTimestamps:</b> Đang chờ xác nhận Bitcoin Block`
      : `⏳ <b>OpenTimestamps:</b> Pending Bitcoin Block confirmation`;

  const merkleShort = og.merkleRoot
    ? `${og.merkleRoot.slice(0, 12)}…${og.merkleRoot.slice(-8)}`
    : 'N/A';

  const text = isVi
    ? `🖼️ <b>THẺ CHỨNG NHẬN PROOF-OF-FORECAST</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Spot BTC:</b> <code>$${Math.round(og.spotUsd).toLocaleString()}</code> (${og.change24hPct >= 0 ? '+' : ''}${og.change24hPct.toFixed(1)}%)\n` +
      `• <b>Điểm 6 Trụ:</b> <b>${og.score.toFixed(1)}/100</b> → DCA <code>${og.dcaMultiplier == null ? '—' : og.dcaMultiplier.toFixed(2)+'x'}</code>\n` +
      `• <b>MVRV / 200W MA:</b> <code>${og.mvrv.toFixed(2)}x</code> / <code>$${og.sma200wUsd.toLocaleString()}</code>\n` +
      `• <b>OU 90D Cone:</b> <code>$${og.ouP10Usd.toLocaleString()} – $${og.ouP90Usd.toLocaleString()}</code>\n` +
      `• <b>SHA-256 Ledger:</b> #${og.ledgerCount} (${og.ledgerChainVerified ? 'VERIFIED' : 'CHECK'})\n` +
      `${blockLine}\n` +
      `• <b>Merkle Root:</b> <code>${merkleShort}</code>\n` +
      `🔗 <a href="${ogCardUrl}">Mở Thẻ Live SVG (1200×630)</a> · <a href="${verifyUrl}">Kiểm Chứng /verify</a>`
    : `🖼️ <b>PROOF-OF-FORECAST SHARE CARD</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>BTC Spot:</b> <code>$${Math.round(og.spotUsd).toLocaleString()}</code> (${og.change24hPct >= 0 ? '+' : ''}${og.change24hPct.toFixed(1)}%)\n` +
      `• <b>6-Pillar Score:</b> <b>${og.score.toFixed(1)}/100</b> → DCA <code>${og.dcaMultiplier == null ? '—' : og.dcaMultiplier.toFixed(2)+'x'}</code>\n` +
      `• <b>MVRV / 200W MA:</b> <code>${og.mvrv.toFixed(2)}x</code> / <code>$${og.sma200wUsd.toLocaleString()}</code>\n` +
      `• <b>OU 90D Cone:</b> <code>$${og.ouP10Usd.toLocaleString()} – $${og.ouP90Usd.toLocaleString()}</code>\n` +
      `• <b>SHA-256 Ledger:</b> #${og.ledgerCount} (${og.ledgerChainVerified ? 'VERIFIED' : 'CHECK'})\n` +
      `${blockLine}\n` +
      `• <b>Merkle Root:</b> <code>${merkleShort}</code>\n` +
      `🔗 <a href="${ogCardUrl}">Open Live SVG Card</a> · <a href="${verifyUrl}">Public Audit /verify</a>`;

  return { text, ogCardUrl, verifyUrl };
}
