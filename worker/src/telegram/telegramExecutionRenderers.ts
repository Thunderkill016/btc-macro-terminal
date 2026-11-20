/**
 * ==============================================================================
 * @AtorynBot v8.0 Execution-Ready Renderers & Cold Wallet / Limit Tier Sniper
 * ==============================================================================
 * - 1:1 SSOT V3 Shared Allocation Kernel (/kehoach, /plan, Tier 2/3 alerts)
 * - Zero-Knowledge Watch-Only Cold Wallet tracker (/vilanh, /coldwallet)
 * - Proof-of-Forecast Share Card & Bitcoin Block Stamp (/share)
 */

import {
  computeSharedAllocation,
  type SharedAllocationDecision,
} from '../../../src/domain/quant/v3/sharedAllocationKernel';
import { readD1EdgeCache, writeD1EdgeCache } from '../core/edgeCache';
import { escapeTelegramHtml } from '../core/security';
import type {
  EdgeQuantSnapshot,
  Env,
  LiveMarketSnapshot,
  Locale,
  V3DailyLimitAnchor,
} from '../core/types';
import {
  fetchWatchOnlyAddressStats,
  validateBitcoinWatchAddress,
  type WatchOnlyWalletSnapshot,
} from '../services/coldWalletService';
import { buildEdgeQuantSnapshot, getLiveMarketSnapshot } from '../services/marketSnapshot';
import { collectOgCardSnapshot } from '../services/ogCardService';
import {
  deleteUserWatchWallet,
  getUserProfile,
  listUserWatchWallets,
  MAX_WATCH_WALLETS_PER_CHAT,
  upsertUserWatchWallet,
} from './userRepo';
import {
  getInlineDashboardKeyboard,
  WEB_TERMINAL_URL,
} from './telegramClient';

const EDGE_OG_CARD_URL = 'https://btc-macro-edge-worker.thunderkill016.workers.dev/api/v1/og-card';
export const V3_LIMIT_ANCHOR_CACHE_KEY = 'v3_limit_targets_v1';

function formatRow(label: string, value: string, width = 30): string {
  const gap = Math.max(1, width - label.length - value.length);
  return `${label}${' '.repeat(gap)}${value}`;
}

export interface EdgeV3ExecutionContext {
  decision: SharedAllocationDecision;
  longMagnetUsd: number | null;
  skew25dPct: number | null;
  etfAbsorb7dRatio: number | null;
}

/**
 * Computes exact 1:1 V3 Shared Allocation Kernel plan on the Edge Worker
 * using live snapshot + cached D1 derivatives & ETF feeds (0 extra sockets).
 */
export async function computeEdgeV3AllocationPlan(
  env: Env,
  live: LiveMarketSnapshot,
  snap: EdgeQuantSnapshot,
  baseBudgetUsd: number
): Promise<EdgeV3ExecutionContext> {
  const [cachedDeriv, cachedEtf] = await Promise.all([
    readD1EdgeCache<{
      liquidation_heatmap?: { top_long_magnet?: { priceUsd?: number | null } | null };
      options_surface?: { put_call_25d_skew_pct?: number | null };
    }>(env.DB, 'derivatives_inst_live_v4').catch(() => null),
    readD1EdgeCache<{ rolling7dNetFlowMillionsUSD?: number | null }>(
      env.DB,
      'etf_flows_live_v2'
    ).catch(() => null),
  ]);

  const longMagnetUsd =
    cachedDeriv?.data?.liquidation_heatmap?.top_long_magnet?.priceUsd ?? null;
  const skew25dPct = cachedDeriv?.data?.options_surface?.put_call_25d_skew_pct ?? null;
  const etf7dUsdM = cachedEtf?.data?.rolling7dNetFlowMillionsUSD ?? null;
  const etfAbsorb7dRatio =
    etf7dUsdM !== null && live.price > 1000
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
      realizedPrice: snap.realizedPrice,
      trueMarketMeanPrice: snap.trueMarketMean,
      sthRealizedPrice: snap.sth155dVwap,
      sma200w: snap.sma200w,
      mvrvRatio: snap.mvrv,
      rsi14w: snap.rsi14,
      pillarMultiplier: Number(snap.conf.multiplier.toFixed(2)),
      kellyMultiplier: Number(snap.institutional.kellyMultiplier.toFixed(2)),
      hmmBearishProb,
      etfAbsorb7dRatio,
      longMagnetPrice: longMagnetUsd,
      skew25dPct,
    },
    baseBudgetUsd
  );

  return { decision, longMagnetUsd, skew25dPct, etfAbsorb7dRatio };
}

export function buildDailyLimitAnchor(
  live: LiveMarketSnapshot,
  ctx: EdgeV3ExecutionContext
): V3DailyLimitAnchor {
  const [, tier2, tier3] = ctx.decision.tranches;
  const nowIso = new Date().toISOString();
  return {
    dateUtc: nowIso.slice(0, 10),
    openSpotUsd: Math.round(live.price),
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

/**
 * Pure deterministic trigger detector comparing live Spot against today's anchored
 * Tier 2 (Long Magnet / -4% Tactical) and Tier 3 (Deep On-Chain Floor) Limit bids.
 * Uses a +0.5% front-run tolerance so users receive the alert right as price enters the fill zone.
 */
export function evaluateLimitTierTrigger(
  spotUsd: number,
  anchor: V3DailyLimitAnchor | null | undefined
): LimitTierHitKind {
  if (!anchor || !Number.isFinite(spotUsd) || spotUsd <= 100) return null;
  if (anchor.tier3LimitUsd > 100 && spotUsd <= anchor.tier3LimitUsd * 1.005) {
    return 'TIER3_FLOOR';
  }
  if (anchor.tier2LimitUsd > 100 && spotUsd <= anchor.tier2LimitUsd * 1.005) {
    return 'TIER2_LIQUIDATION';
  }
  return null;
}

/**
 * Renders `/kehoach` (or `/plan`) — Exact 1:1 V3 3-Tier Limit Execution Ladder.
 */
export async function renderV3ExecutionPlan(
  env: Env,
  chatId: string,
  lang: Locale
): Promise<string> {
  const isVi = lang === 'vi';
  const [live, profile, anchorCache] = await Promise.all([
    getLiveMarketSnapshot(),
    getUserProfile(env, chatId),
    readD1EdgeCache<V3DailyLimitAnchor>(env.DB, V3_LIMIT_ANCHOR_CACHE_KEY).catch(() => null),
  ]);
  const snap = buildEdgeQuantSnapshot(live, false);
  const monthlyBudget = profile.monthly_budget || 500;
  const v3Ctx = await computeEdgeV3AllocationPlan(env, live, snap, monthlyBudget);
  const { decision } = v3Ctx;
  const [t1, t2, t3] = decision.tranches;
  const anchor = anchorCache?.data ?? null;

  const pctDiff = (px: number) => {
    const pct = ((px - live.price) / Math.max(1, live.price)) * 100;
    return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
  };
  const vndK = (usd: number) => `${Math.round((usd * live.p2pUsdtVnd) / 1_000_000 * 10) / 10}M₫`;

  const totalVnd = Math.round(decision.totalBudgetUsd * live.p2pUsdtVnd).toLocaleString('vi-VN');
  const headwindPct = Math.round(decision.headwindIndex * 100);
  const gateTextVi = decision.isGateLocked ? 'Khóa trần 1.85x' : 'Mở khóa 2.50x';
  const gateTextEn = decision.isGateLocked ? 'Capped 1.85x' : 'Unlocked 2.50x';

  if (isVi) {
    const ladder = [
      `Tầng │ Tỷ% │ Giá Limit │ Số Tiền`,
      `─────┼─────┼───────────┼─────────`,
      `T1   │ ${Math.round(t1.weight * 100)}% │ $${t1.limitPriceUsd.toLocaleString().padEnd(8)} │ $${Math.round(t1.amountUsd)}`,
      `T2   │ ${Math.round(t2.weight * 100)}% │ $${t2.limitPriceUsd.toLocaleString().padEnd(8)} │ $${Math.round(t2.amountUsd)}`,
      `T3   │ ${Math.round(t3.weight * 100)}% │ $${t3.limitPriceUsd.toLocaleString().padEnd(8)} │ $${Math.round(t3.amountUsd)}`,
    ].join('\n');

    const anchorLine = anchor
      ? `• <b>Mốc Canh Báo Động Hôm Nay (${anchor.dateUtc}):</b>\n` +
        `  ↳ Limit T2: <code>$${anchor.tier2LimitUsd.toLocaleString()}</code> (${pctDiff(anchor.tier2LimitUsd)}) • Limit T3: <code>$${anchor.tier3LimitUsd.toLocaleString()}</code> (${pctDiff(anchor.tier3LimitUsd)})\n`
      : '';

    return (
      `📋 <b>KẾ HOẠCH GIẢI NGÂN 3 TẦNG V3 (SSOT 1:1)</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Spot BTC:</b> <code>$${Math.round(live.price).toLocaleString()}</code> • <b>Hệ số M_val:</b> <b>${decision.valuationMultiplier.toFixed(2)}x</b> (${gateTextVi})\n` +
      `• <b>Tổng Ngân Sách Kỳ:</b> <b>$${decision.totalBudgetUsd.toLocaleString()}</b> (~${totalVnd} ₫ | Gốc $${monthlyBudget})\n` +
      `• <b>Áp Lực Ngắn Hạn H(t):</b> <code>${headwindPct}%</code> ${headwindPct >= 55 ? '⚠️ Rải Limit nhiều hơn' : '🟢 Thuận lợi mua Spot'}\n` +
      `<pre>${ladder}</pre>\n` +
      `• <b>T1 Spot Ngay:</b> $${Math.round(t1.amountUsd)} (~${vndK(t1.amountUsd)})\n` +
      `• <b>T2 Limit 14D (${t2.rationaleKey === 'LONG_LIQUIDATION_MAGNET_CAPTURE' ? 'Nam Châm Thanh Lý' : 'Hồi -4%'}):</b> $${Math.round(t2.amountUsd)} @ <code>$${t2.limitPriceUsd.toLocaleString()}</code> (${pctDiff(t2.limitPriceUsd)})\n` +
      `• <b>T3 Limit 14D (Sàn On-Chain):</b> $${Math.round(t3.amountUsd)} @ <code>$${t3.limitPriceUsd.toLocaleString()}</code> (${pctDiff(t3.limitPriceUsd)})\n` +
      anchorLine +
      `\n<i>🔔 Cron 15 phút sẽ tự động báo đẩy khi giá chạm vùng khớp T2 hoặc T3! Đổi vốn: <code>/von &lt;USD&gt;</code>.</i>`
    );
  }

  const ladderEn = [
    `Tier │ Wt% │ Limit Px  │ Alloc`,
    `─────┼─────┼───────────┼─────────`,
    `T1   │ ${Math.round(t1.weight * 100)}% │ $${t1.limitPriceUsd.toLocaleString().padEnd(8)} │ $${Math.round(t1.amountUsd)}`,
    `T2   │ ${Math.round(t2.weight * 100)}% │ $${t2.limitPriceUsd.toLocaleString().padEnd(8)} │ $${Math.round(t2.amountUsd)}`,
    `T3   │ ${Math.round(t3.weight * 100)}% │ $${t3.limitPriceUsd.toLocaleString().padEnd(8)} │ $${Math.round(t3.amountUsd)}`,
  ].join('\n');

  const anchorLineEn = anchor
    ? `• <b>Active Alert Anchors (${anchor.dateUtc}):</b>\n` +
      `  ↳ Limit T2: <code>$${anchor.tier2LimitUsd.toLocaleString()}</code> (${pctDiff(anchor.tier2LimitUsd)}) • Limit T3: <code>$${anchor.tier3LimitUsd.toLocaleString()}</code> (${pctDiff(anchor.tier3LimitUsd)})\n`
    : '';

  return (
    `📋 <b>V3 3-TIER EXECUTION LADDER (1:1 SSOT)</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `• <b>Spot BTC:</b> <code>$${Math.round(live.price).toLocaleString()}</code> • <b>M_val:</b> <b>${decision.valuationMultiplier.toFixed(2)}x</b> (${gateTextEn})\n` +
    `• <b>Period Budget:</b> <b>$${decision.totalBudgetUsd.toLocaleString()}</b> (~${totalVnd} VND | Base $${monthlyBudget})\n` +
    `• <b>Headwind Index H(t):</b> <code>${headwindPct}%</code> ${headwindPct >= 55 ? '⚠️ Tilt toward Limits' : '🟢 Favorable Spot pace'}\n` +
    `<pre>${ladderEn}</pre>\n` +
    `• <b>T1 Market Spot:</b> $${Math.round(t1.amountUsd)} (~${vndK(t1.amountUsd)})\n` +
    `• <b>T2 14D Limit (${t2.rationaleKey === 'LONG_LIQUIDATION_MAGNET_CAPTURE' ? 'Long Liq Magnet' : '-4% Tactical'}):</b> $${Math.round(t2.amountUsd)} @ <code>$${t2.limitPriceUsd.toLocaleString()}</code> (${pctDiff(t2.limitPriceUsd)})\n` +
    `• <b>T3 14D Limit (On-Chain Floor):</b> $${Math.round(t3.amountUsd)} @ <code>$${t3.limitPriceUsd.toLocaleString()}</code> (${pctDiff(t3.limitPriceUsd)})\n` +
    anchorLineEn +
    `\n<i>🔔 15-min Cron alerts you automatically when Spot enters T2 or T3 fill zones! Set budget: <code>/budget &lt;USD&gt;</code>.</i>`
  );
}

/**
 * Renders personalized push alert when Spot touches anchored Tier 2 or Tier 3 Limit.
 */
export function renderLimitTierTouchAlert(params: {
  hitTier: Exclude<LimitTierHitKind, null>;
  live: LiveMarketSnapshot;
  snap: EdgeQuantSnapshot;
  anchor: V3DailyLimitAnchor;
  lang: Locale;
  monthlyBudgetUsd: number;
}): { text: string; markup: ReturnType<typeof getInlineDashboardKeyboard> } {
  const { hitTier, live, snap, anchor, lang, monthlyBudgetUsd } = params;
  const isVi = lang === 'vi';
  const isTier3 = hitTier === 'TIER3_FLOOR';

  const triggerPx = isTier3 ? anchor.tier3LimitUsd : anchor.tier2LimitUsd;
  const weight = isTier3 ? anchor.tier3Weight : anchor.tier2Weight;
  const totalBudget = monthlyBudgetUsd * anchor.valuationMultiplier;
  const trancheUsd = Math.round(totalBudget * weight);
  const trancheVnd = Math.round(trancheUsd * live.p2pUsdtVnd).toLocaleString('vi-VN');
  const estBtc = (trancheUsd / Math.max(1, live.price)).toFixed(6);

  const table = [
    formatRow('Spot BTC', `$${Math.round(live.price).toLocaleString()}`),
    formatRow(isTier3 ? 'Limit T3 (Sàn)' : 'Limit T2 (Magnet)', `$${triggerPx.toLocaleString()}`),
    formatRow('Điểm Hợp Lưu', `${snap.conf.scoreExact.toFixed(1)}/100 (${anchor.valuationMultiplier.toFixed(2)}x)`),
    formatRow('MVRV / 200W MA', `${snap.mvrv.toFixed(2)}x / $${snap.sma200w.toLocaleString()}`),
    '──────────────────────────────',
    formatRow(`Giải Ngân (${Math.round(weight * 100)}%)`, `$${trancheUsd.toLocaleString()}`),
    formatRow('Quy Đổi P2P', `~${trancheVnd} ₫`),
    formatRow('Ước Tính BTC', `~${estBtc} BTC`),
  ].join('\n');

  const text = isVi
    ? (isTier3
        ? `🏛️ <b>CHẠM SÀN LIMIT TIER 3 — VÙNG GIÁ VỐN ON-CHAIN!</b>\n`
        : `🎯 <b>CHẠM VÙNG KHỚP LIMIT TIER 2 — NAM CHÂM THANH LÝ!</b>\n`) +
      `━━━━━━━━━━━━━━━━━━\n` +
      `Giá BTC vừa chạm vùng đặt lệnh <b>${isTier3 ? 'Tier 3 (Sàn Sâu On-Chain)' : 'Tier 2 (Tactical / Liquidation Magnet)'}</b> đã neo ngày <code>${anchor.dateUtc}</code>.\n` +
      `<pre>${table}</pre>\n` +
      `<i>💡 Sau khi khớp lệnh trên sàn, ghi sổ nhanh bằng <code>/mua ${trancheUsd} ${Math.round(live.price)}</code>.</i>`
    : (isTier3
        ? `🏛️ <b>LIMIT TIER 3 HIT — DEEP ON-CHAIN FLOOR ZONE!</b>\n`
        : `🎯 <b>LIMIT TIER 2 HIT — LIQUIDATION MAGNET FILL ZONE!</b>\n`) +
      `━━━━━━━━━━━━━━━━━━\n` +
      `BTC Spot just reached your anchored <code>${anchor.dateUtc}</code> <b>${isTier3 ? 'Tier 3 (On-Chain Floor)' : 'Tier 2 (Liquidation Magnet)'}</b> fill zone.\n` +
      `<pre>${table}</pre>\n` +
      `<i>💡 Log your fill immediately with <code>/buy ${trancheUsd} ${Math.round(live.price)}</code>.</i>`;

  return {
    text,
    markup: getInlineDashboardKeyboard(lang, 'plan'),
  };
}

function shortBtcAddr(addr: string): string {
  if (addr.length <= 16) return addr;
  return `${addr.slice(0, 8)}…${addr.slice(-6)}`;
}

async function fetchColdWalletWithCache(
  env: Env,
  address: string
): Promise<WatchOnlyWalletSnapshot | null> {
  const cacheKey = `watch_wallet_v1:${address}`;
  const cached = await readD1EdgeCache<WatchOnlyWalletSnapshot>(env.DB, cacheKey).catch(() => null);
  if (cached && Date.now() - cached.updatedAt < 60_000) {
    return cached.data;
  }
  try {
    const fresh = await fetchWatchOnlyAddressStats(address, 5000);
    await writeD1EdgeCache(env.DB, cacheKey, fresh).catch(() => {});
    return fresh;
  } catch {
    return cached?.data ?? null;
  }
}

/**
 * Renders `/vilanh` (Zero-Knowledge Watch-Only Cold Wallet balances + UTXO consolidation fee estimator).
 */
export async function renderColdWalletDashboard(
  env: Env,
  chatId: string,
  lang: Locale
): Promise<string> {
  const isVi = lang === 'vi';
  const [wallets, live] = await Promise.all([
    listUserWatchWallets(env, chatId),
    getLiveMarketSnapshot(),
  ]);

  if (wallets.length === 0) {
    return isVi
      ? `🧊 <b>VÍ LẠNH WATCH-ONLY (ZERO-KNOWLEDGE)</b>\n` +
        `━━━━━━━━━━━━━━━━━━\n` +
        `Bạn chưa lưu địa chỉ ví lạnh nào. Hệ thống chỉ đọc số dư công khai từ <code>mempool.space</code> — <b>không bao giờ yêu cầu Seed Phrase hay xpub</b>.\n\n` +
        `➕ <b>Thêm ví lạnh:</b>\n` +
        `<code>/vilanh bc1q... [Tên_Ví]</code>\n` +
        `<i>VD: <code>/vilanh bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh Ledger</code></i>\n\n` +
        `🔒 <i>Chấp nhận: <code>bc1q</code>, <code>bc1p</code>, <code>1...</code>, <code>3...</code> (tối đa ${MAX_WATCH_WALLETS_PER_CHAT} địa chỉ). Từ chối xpub/ypub/zpub để bảo vệ quyền riêng tư on-chain.</i>`
      : `🧊 <b>WATCH-ONLY COLD WALLET (ZERO-KNOWLEDGE)</b>\n` +
        `━━━━━━━━━━━━━━━━━━\n` +
        `No watch-only cold wallet addresses saved yet. Reads public UTXOs via <code>mempool.space</code> — <b>never asks for seed phrases or xpubs</b>.\n\n` +
        `➕ <b>Track a cold vault:</b>\n` +
        `<code>/coldwallet bc1q... [Label]</code>\n` +
        `<i>Supports mainnet <code>bc1q</code>, <code>bc1p</code>, <code>1...</code>, <code>3...</code> (up to ${MAX_WATCH_WALLETS_PER_CHAT} addresses; blocks xpub/ypub/zpub for privacy).</i>`;
  }

  // Fetch up to 5 wallets sequentially in tiny batches (<= 2 concurrent) to stay well inside socket cap
  const liveStats: {
    label: string;
    address: string;
    btc: number;
    sats: number;
    utxos: number;
    unconfirmedSats: number;
    isLive: boolean;
  }[] = [];

  for (const w of wallets) {
    const stat = await fetchColdWalletWithCache(env, w.address);
    if (stat) {
      liveStats.push({
        label: w.label,
        address: w.address,
        btc: stat.totalBtc,
        sats: stat.totalSats,
        utxos: stat.utxoCount,
        unconfirmedSats: stat.unconfirmedSats,
        isLive: true,
      });
      if (
        stat.confirmedSats !== w.last_confirmed_sats ||
        stat.utxoCount !== w.last_utxo_count
      ) {
        await upsertUserWatchWallet(
          env,
          chatId,
          w.address,
          w.label,
          stat.confirmedSats,
          stat.utxoCount
        ).catch(() => {});
      }
    } else {
      liveStats.push({
        label: w.label,
        address: w.address,
        btc: Number((w.last_confirmed_sats / 1e8).toFixed(8)),
        sats: w.last_confirmed_sats,
        utxos: w.last_utxo_count,
        unconfirmedSats: 0,
        isLive: false,
      });
    }
  }

  const totalSats = liveStats.reduce((s, x) => s + x.sats, 0);
  const totalBtc = totalSats / 1e8;
  const totalUtxos = liveStats.reduce((s, x) => s + x.utxos, 0);
  const totalUsd = Math.round(totalBtc * live.price);
  const totalVnd = Math.round(totalUsd * live.p2pUsdtVnd).toLocaleString('vi-VN');

  // Exact SegWit P2WPKH UTXO consolidation cost estimate: N*68 + 31 + 11 vBytes
  const consolVbytes = totalUtxos > 1 ? totalUtxos * 68 + 42 : 110;
  const feeRate = Math.max(1, live.mempool.halfHourFee);
  const consolSats = consolVbytes * feeRate;
  const consolUsd = (consolSats / 1e8) * live.price;
  const consolGoodWindow = feeRate <= 10;

  const vaultLines = liveStats
    .map(
      (x) =>
        `• <b>${escapeTelegramHtml(x.label)}</b> (<code>${shortBtcAddr(x.address)}</code>)\n` +
        `  ↳ <code>${x.btc.toFixed(6)} BTC</code> • ${x.utxos} UTXO${x.unconfirmedSats !== 0 ? ` • Pending ${x.unconfirmedSats > 0 ? '+' : ''}${x.unconfirmedSats.toLocaleString()} sats` : ''}`
    )
    .join('\n');

  const summaryTable = [
    formatRow(isVi ? 'Tổng Cold BTC' : 'Total Cold BTC', `${totalBtc.toFixed(6)} BTC`),
    formatRow(isVi ? 'Tổng Sats' : 'Total Sats', `${totalSats.toLocaleString()}`),
    formatRow(isVi ? 'Giá Trị USD' : 'Value (USD)', `$${totalUsd.toLocaleString()}`),
    formatRow(isVi ? 'Quy Đổi P2P' : 'Est. VND', `~${totalVnd} ₫`),
    '──────────────────────────────',
    formatRow(isVi ? 'Tổng UTXO' : 'Total UTXOs', `${totalUtxos} (${consolVbytes} vB)`),
    formatRow(
      isVi ? `Phí Gộp (${feeRate} sat/vB)` : `Consolidate (${feeRate} sat)`,
      `${consolSats.toLocaleString()} sats ($${consolUsd.toFixed(2)})`
    ),
  ].join('\n');

  if (isVi) {
    return (
      `🧊 <b>VÍ LẠNH WATCH-ONLY (${liveStats.length}/${MAX_WATCH_WALLETS_PER_CHAT} ĐỊA CHỈ)</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `<pre>${summaryTable}</pre>\n` +
      `${vaultLines}\n\n` +
      `• <b>Gộp UTXO:</b> ${consolGoodWindow ? `🟢 Phí thấp (${feeRate} sat/vB) — Rất tốt để gộp UTXO` : `⚪ Phí ${feeRate} sat/vB — Chờ ≤ 10 sat/vB`}\n` +
      `<i>➕ Thêm: <code>/vilanh &lt;Địa_chỉ&gt; [Nhãn]</code> • 🗑️ Xóa: <code>/vilanh xoa &lt;Nhãn|all&gt;</code></i>`
    );
  }

  return (
    `🧊 <b>WATCH-ONLY COLD VAULTS (${liveStats.length}/${MAX_WATCH_WALLETS_PER_CHAT})</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `<pre>${summaryTable}</pre>\n` +
    `${vaultLines}\n\n` +
    `• <b>UTXO Window:</b> ${consolGoodWindow ? `🟢 Low fee (${feeRate} sat/vB) — Ideal to consolidate` : `⚪ ${feeRate} sat/vB — Wait for ≤ 10 sat/vB`}\n` +
    `<i>➕ Add: <code>/coldwallet &lt;Address&gt; [Label]</code> • 🗑️ Delete: <code>/coldwallet remove &lt;Label|all&gt;</code></i>`
  );
}

/**
 * Handles `/vilanh` / `/coldwallet` subcommands (list, add, remove).
 */
export async function handleColdWalletCommand(
  env: Env,
  chatId: string,
  rawArgs: string,
  lang: Locale
): Promise<string> {
  const isVi = lang === 'vi';
  const trimmed = rawArgs.trim();
  if (!trimmed) {
    return renderColdWalletDashboard(env, chatId, lang);
  }

  const parts = trimmed.split(/\s+/);
  const firstLower = parts[0].toLowerCase();

  // Remove flow: /vilanh xoa <addr|label|all>
  if (firstLower === 'xoa' || firstLower === 'remove' || firstLower === 'del' || firstLower === 'delete') {
    const target = parts.slice(1).join(' ').trim();
    if (!target) {
      return isVi
        ? `⚠️ Cú pháp xóa: <code>/vilanh xoa &lt;Địa_chỉ | Nhãn | all&gt;</code>`
        : `⚠️ Syntax: <code>/coldwallet remove &lt;Address | Label | all&gt;</code>`;
    }
    const deleted = await deleteUserWatchWallet(env, chatId, target);
    return isVi
      ? `🗑️ Đã gỡ <code>${deleted}</code> địa chỉ ví lạnh khỏi danh sách theo dõi.`
      : `🗑️ Removed <code>${deleted}</code> watch-only cold wallet(s).`;
  }

  // Add/update flow: /vilanh <address> [label...]
  const candidateAddress = parts[0];
  const label = parts.slice(1).join(' ').trim() || 'Cold Vault';
  const validation = validateBitcoinWatchAddress(candidateAddress);

  if (!validation.valid) {
    if (validation.kind === 'xpub') {
      return isVi
        ? `🔒 <b>TỪ CHỐI XPUB/YPUB/ZPUB ĐỂ BẢO VỆ QUYỀN RIÊNG TƯ</b>\n\n` +
          `Hệ thống chặn gửi khóa mở rộng (<code>xpub/ypub/zpub</code>) lên máy chủ để tránh lộ toàn bộ nhánh ví của bạn.\n` +
          `👉 Vui lòng chỉ dùng địa chỉ công khai đơn lẻ (<code>bc1q...</code>, <code>bc1p...</code>, <code>1...</code>, <code>3...</code>).`
        : `🔒 <b>XPUB/YPUB/ZPUB BLOCKED FOR PRIVACY</b>\n\n` +
          `Extended public keys are never accepted on server relays to protect your derivation tree.\n` +
          `👉 Track individual mainnet addresses (<code>bc1q...</code>, <code>bc1p...</code>, <code>1...</code>, <code>3...</code>) instead.`;
    }
    return isVi
      ? `⚠️ <b>Địa chỉ Bitcoin không hợp lệ</b>\n\nChỉ hỗ trợ địa chỉ Bitcoin mainnet chuẩn (<code>bc1q...</code>, <code>bc1p...</code>, <code>1...</code>, <code>3...</code>).\nVí dụ: <code>/vilanh bc1q... Ledger</code>`
      : `⚠️ <b>Invalid Bitcoin Mainnet Address</b>\n\nExpected <code>bc1q...</code>, <code>bc1p...</code>, <code>1...</code>, or <code>3...</code>.\nExample: <code>/coldwallet bc1q... Ledger</code>`;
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
      ? `⚠️ Bạn đã đạt giới hạn tối đa <b>${MAX_WATCH_WALLETS_PER_CHAT} địa chỉ ví lạnh</b>. Hãy xóa bớt bằng <code>/vilanh xoa &lt;Nhãn&gt;</code> trước khi thêm mới.`
      : `⚠️ Maximum of <b>${MAX_WATCH_WALLETS_PER_CHAT} watch-only addresses</b> reached. Remove one with <code>/coldwallet remove &lt;Label&gt;</code> first.`;
  }

  return renderColdWalletDashboard(env, chatId, lang);
}

/**
 * Renders `/share` — Proof-of-Forecast Viral Card with confirmed Bitcoin Block Stamp & Dynamic OG URL.
 */
export async function renderProofShareCardMessage(
  env: Env,
  lang: Locale
): Promise<{ text: string; ogCardUrl: string; verifyUrl: string }> {
  const isVi = lang === 'vi';
  const og = await collectOgCardSnapshot(env);
  const ogCardUrl = `${EDGE_OG_CARD_URL}?lang=${lang}&theme=dark`;
  const verifyUrl = `${WEB_TERMINAL_URL}/verify`;

  const blockConfirmed = og.otsStatus === 'BITCOIN_BLOCK_CONFIRMED' && og.bitcoinBlockHeight != null;
  const blockLineVi = blockConfirmed
    ? `✅ <b>Dấu Mộc Bitcoin:</b> <a href="https://mempool.space/block/${og.bitcoinBlockHeight}">Block #${og.bitcoinBlockHeight!.toLocaleString('en-US')}</a> (OpenTimestamps Xác Nhận)`
    : `⏳ <b>OpenTimestamps:</b> Đang chờ xác nhận Bitcoin Block`;
  const blockLineEn = blockConfirmed
    ? `✅ <b>Bitcoin Proof:</b> <a href="https://mempool.space/block/${og.bitcoinBlockHeight}">Block #${og.bitcoinBlockHeight!.toLocaleString('en-US')}</a> (OpenTimestamps Confirmed)`
    : `⏳ <b>OpenTimestamps:</b> Pending Bitcoin Block confirmation`;

  const merkleShort = og.merkleRoot
    ? `${og.merkleRoot.slice(0, 14)}…${og.merkleRoot.slice(-8)}`
    : 'N/A';

  const cardBlock = [
    formatRow('Spot BTC', `$${Math.round(og.spotUsd).toLocaleString()} (${og.change24hPct >= 0 ? '+' : ''}${og.change24hPct.toFixed(1)}%)`),
    formatRow(isVi ? 'Điểm 6 Trụ' : '6-Pillar Score', `${og.score.toFixed(1)}/100 → ${og.dcaMultiplier.toFixed(2)}x`),
    formatRow('MVRV / 200W MA', `${og.mvrv.toFixed(2)}x / $${og.sma200wUsd.toLocaleString()}`),
    formatRow('OU 90D Cone', `$${og.ouP10Usd.toLocaleString()}–$${og.ouP90Usd.toLocaleString()}`),
    formatRow('SHA-256 Ledger', `#${og.ledgerCount} (${og.ledgerChainVerified ? 'VERIFIED' : 'CHECK'})`),
  ].join('\n');

  const text = isVi
    ? `🖼️ <b>THẺ CHỨNG NHẬN PROOF-OF-FORECAST</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `<pre>${cardBlock}</pre>\n` +
      `${blockLineVi}\n` +
      `• <b>Merkle Root:</b> <code>${merkleShort}</code>\n` +
      `• <b>Dynamic OG Card (1200×630):</b> <a href="${ogCardUrl}">Mở Thẻ Live SVG</a>\n` +
      `• <b>Kiểm Chứng Công Khai:</b> <a href="${verifyUrl}">btc.thunderkill016.workers.dev/verify</a>`
    : `🖼️ <b>PROOF-OF-FORECAST SHARE CARD</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `<pre>${cardBlock}</pre>\n` +
      `${blockLineEn}\n` +
      `• <b>Merkle Root:</b> <code>${merkleShort}</code>\n` +
      `• <b>Live Dynamic OG Card (1200×630):</b> <a href="${ogCardUrl}">Open Live SVG Card</a>\n` +
      `• <b>Public Verification:</b> <a href="${verifyUrl}">btc.thunderkill016.workers.dev/verify</a>`;

  return { text, ogCardUrl, verifyUrl };
}
