/**
 * ==============================================================================
 * @AtorynBot v9.0 Mobile-First HTML Renderers (Simple & Pro Modes, 1:1 Web SSOT)
 * ==============================================================================
 * - Clean native HTML formatting (zero wide <pre> tables that break mobile chat)
 * - Syncs Simple vs Pro mode and daily/weekly/monthly DCA budgets with Web
 * - Unified /vi wallet dashboard combining Spot WAC Ledger + Watch-Only Cold Vault
 */

import { buildUnifiedExitPlan } from '../../../src/domain/quant/portfolioMacroViewModel';
import { escapeTelegramHtml } from '../core/security';
import type {
  DcaFrequency,
  EdgeQuantSnapshot,
  Env,
  ExperienceMode,
  LiveMarketSnapshot,
  Locale,
  UserProfileRow,
} from '../core/types';
import type { EdgeTelegramState } from './edgeStateReader';
import { getFeesKeyboard, WEB_TERMINAL_URL } from './telegramClient';
import type { NormalizedAlertSubscription, PortfolioSummaryResult } from './userRepo';
import { listUserWatchWallets } from './userRepo';

function modeBadge(mode: ExperienceMode, lang: Locale): string {
  if (mode === 'pro') return lang === 'vi' ? '🔬 Pro' : '🔬 Pro';
  return lang === 'vi' ? '🌱 Simple' : '🌱 Simple';
}

function renderProgressBar(value: number, max = 100, segments = 10): string {
  const ratio = Math.max(0, Math.min(1, max > 0 ? value / max : 0));
  const filled = Math.round(ratio * segments);
  return '▰'.repeat(filled) + '▱'.repeat(Math.max(0, segments - filled));
}

function fmtSignedPct(v: number, digits = 2): string {
  const safe = Number.isFinite(v) ? v : 0;
  return `${safe >= 0 ? '+' : ''}${safe.toFixed(digits)}%`;
}

function scoreToneEmoji(score: number): string {
  if (score >= 70) return '🟢';
  if (score >= 45) return '🔵';
  if (score >= 30) return '🟡';
  return '🔴';
}

function fmtFreqVi(freq: DcaFrequency): string {
  if (freq === 'daily') return 'hàng ngày';
  if (freq === 'weekly') return 'hàng tuần';
  return 'hàng tháng';
}

function fmtFreqEn(freq: DcaFrequency): string {
  if (freq === 'daily') return 'daily';
  if (freq === 'weekly') return 'weekly';
  return 'monthly';
}

export function renderHomeDashboard(
  state: EdgeTelegramState,
  profile: UserProfileRow,
  portfolio: PortfolioSummaryResult | null
): string {
  const lang: Locale = profile.lang === 'en' ? 'en' : 'vi';
  const mode: ExperienceMode = profile.mode === 'pro' ? 'pro' : 'simple';
  const persona = profile.persona === 'trader' || profile.persona === 'hybrid' ? profile.persona : 'spot';
  const freq: DcaFrequency = profile.dca_frequency || 'monthly';
  const isVi = lang === 'vi';
  const isPro = mode === 'pro';

  const { live, snap, v3Decision, periodBaseBudget, effectiveGate, derivData, skew25dPct, longMagnetUsd } = state;
  const priceVnd = Math.round(live.price * live.p2pUsdtVnd).toLocaleString('vi-VN');
  const hasGate = effectiveGate != null;
  const appliedMult = effectiveGate?.appliedMultiplier ?? 0;
  const suggestedUsd = Math.round(v3Decision.totalBudgetUsd);
  const suggestedVnd = Math.round(suggestedUsd * live.p2pUsdtVnd).toLocaleString('vi-VN');
  const gateSizingVi = hasGate
    ? `Gốc $${periodBaseBudget} × <b>${appliedMult.toFixed(2)}x</b> = <b>$${suggestedUsd.toLocaleString()}</b> (~${suggestedVnd} ₫)${effectiveGate!.isHardGateLocked ? ' 🔒' : ' 🟢'}`
    : `⏳ <i>Chờ xác nhận Hard Gate</i>`;
  const gateSizingEn = hasGate
    ? `Base $${periodBaseBudget} × <b>${appliedMult.toFixed(2)}x</b> = <b>$${suggestedUsd.toLocaleString()}</b>${effectiveGate!.isHardGateLocked ? ' 🔒' : ' 🟢'}`
    : `⏳ <i>Awaiting Hard Gate confirmation</i>`;
  const oiUsd = derivData?.summary?.aggregated_oi_usd;
  const oiShort = typeof oiUsd === 'number' && oiUsd > 0 ? `$${(oiUsd / 1e9).toFixed(2)}B` : '—';
  const fundingShort = `${((derivData?.summary?.avg_funding_8h_pct ?? live.fundingRate * 100)).toFixed(4)}%`;
  const skewShort = skew25dPct != null ? `${skew25dPct.toFixed(1)}%` : '—';
  const magShort = longMagnetUsd != null ? `$${Math.round(longMagnetUsd).toLocaleString()}` : '—';
  const dist200wPct = snap.sma200w > 0 ? ((live.price - snap.sma200w) / snap.sma200w) * 100 : 0;
  const feeTag =
    live.mempool.halfHourFee <= 10
      ? isVi
        ? `Rẻ (${live.mempool.halfHourFee} sat/vB)`
        : `Low (${live.mempool.halfHourFee} sat/vB)`
      : `${live.mempool.halfHourFee} sat/vB`;

  const portfolioLine =
    portfolio && portfolio.totalBtc > 0
      ? isVi
        ? `• <b>Sổ lệnh Spot:</b> <code>${portfolio.totalBtc.toFixed(5)} BTC</code> (~$${Math.round(portfolio.currentValue).toLocaleString()} · ${portfolio.pnlPercent >= 0 ? '+' : ''}${portfolio.pnlPercent.toFixed(1)}%)\n`
        : `• <b>Spot Ledger:</b> <code>${portfolio.totalBtc.toFixed(5)} BTC</code> (~$${Math.round(portfolio.currentValue).toLocaleString()} · ${portfolio.pnlPercent >= 0 ? '+' : ''}${portfolio.pnlPercent.toFixed(1)}%)\n`
      : '';

  if (persona === 'trader') {
    const gateTxt = hasGate
      ? `${appliedMult.toFixed(2)}x (${isVi ? effectiveGate!.labelVi : effectiveGate!.labelEn})`
      : isVi
        ? 'Chờ xác nhận Hard Gate'
        : 'Pending Hard Gate';
    const scoreBar = renderProgressBar(snap.conf.scoreExact);
    return isVi
      ? `⚡ <b>@AtorynBot TRADER DESK</b> · Phái sinh & Vĩ mô\n` +
        `<blockquote>` +
        `₿ <b>BTC Spot:</b> <code>$${Math.round(live.price).toLocaleString()}</code>  (${fmtSignedPct(live.priceChange24h)} · 1H ${fmtSignedPct(live.pctChange1h)})\n` +
        `${scoreToneEmoji(snap.conf.score)} <b>Cycle:</b> <code>${scoreBar}</code> <b>${snap.conf.scoreExact.toFixed(1)}/100</b>\n` +
        `📊 <b>OI / Funding 8H:</b> <code>${oiShort}</code> · <code>${fundingShort}</code>\n` +
        `🎯 <b>25Δ Skew / Long Mag:</b> <code>${skewShort}</code> · <code>${magShort}</code>\n` +
        `🛡 <b>Hard Gate v6.1:</b> ${escapeTelegramHtml(gateTxt)}` +
        `</blockquote>\n` +
        `<blockquote expandable>` +
        `• <b>200W MA / RP:</b> <code>$${Math.round(snap.sma200w).toLocaleString()}</code> / <code>${snap.realizedPrice != null ? `$${Math.round(snap.realizedPrice).toLocaleString()}` : '—'}</code>\n` +
        portfolioLine +
        `📰 <i>Gõ /tin (catalyst 4 trục), /lich (FOMC/CPI) hoặc /alert để đặt cảnh báo ngưỡng.</i>` +
        `</blockquote>`
      : `⚡ <b>@AtorynBot TRADER DESK</b> · Perp & Macro\n` +
        `<blockquote>` +
        `₿ <b>BTC Spot:</b> <code>$${Math.round(live.price).toLocaleString()}</code>  (${fmtSignedPct(live.priceChange24h)} · 1H ${fmtSignedPct(live.pctChange1h)})\n` +
        `${scoreToneEmoji(snap.conf.score)} <b>Cycle:</b> <code>${scoreBar}</code> <b>${snap.conf.scoreExact.toFixed(1)}/100</b>\n` +
        `📊 <b>OI / 8H Funding:</b> <code>${oiShort}</code> · <code>${fundingShort}</code>\n` +
        `🎯 <b>25Δ Skew / Long Mag:</b> <code>${skewShort}</code> · <code>${magShort}</code>\n` +
        `🛡 <b>Hard Gate v6.1:</b> ${escapeTelegramHtml(gateTxt)}` +
        `</blockquote>\n` +
        `<blockquote expandable>` +
        `• <b>200W MA / RP:</b> <code>$${Math.round(snap.sma200w).toLocaleString()}</code> / <code>${snap.realizedPrice != null ? `$${Math.round(snap.realizedPrice).toLocaleString()}` : '—'}</code>\n` +
        portfolioLine +
        `📰 <i>Use /tin (4-axis catalysts), /lich (FOMC/CPI), or /alert for custom triggers.</i>` +
        `</blockquote>`;
  }

  const hybridDerivVi = persona === 'hybrid' ? `• <b>Phái sinh:</b> OI <code>${oiShort}</code> · Funding <code>${fundingShort}</code>\n` : '';
  const hybridDerivEn = persona === 'hybrid' ? `• <b>Deriv Pulse:</b> OI <code>${oiShort}</code> · Funding <code>${fundingShort}</code>\n` : '';
  const scoreBar = renderProgressBar(snap.conf.scoreExact);

  if (!isPro) {
    const verdictVi =
      snap.conf.score >= 70
        ? 'Giá đang ở vùng chiết khấu tốt so với trung bình dài hạn. Nên mua gom từng bước, không dồn hết một lần.'
        : snap.conf.score >= 45
          ? 'Giá ở mức cân bằng. Duy trì mua đều định kỳ và chờ nhịp giảm sâu hơn để tăng tỷ trọng.'
          : 'Thị trường đang nóng dần. Hạn chế FOMO, ưu tiên giữ tiền mặt hoặc chốt lời từng phần.';
    const verdictEn =
      snap.conf.score >= 70
        ? 'Strong long-term value zone. Accumulate patiently in 3 tranches rather than going all-in at once.'
        : snap.conf.score >= 45
          ? 'Balanced fair zone. Stick to regular DCA sizing and keep limit bids below spot.'
          : 'Market is heating up. Avoid chasing rallies; slow buys or prepare scale-outs.';

    if (isVi) {
      return (
        `₿ <b>TRẠM ĐỊNH LƯỢNG @AtorynBot</b> · ${modeBadge(mode, lang)}\n` +
        `<blockquote>` +
        `<b>Spot:</b> <code>$${Math.round(live.price).toLocaleString()}</code> (${fmtSignedPct(live.priceChange24h)}) · ≈ <code>${priceVnd} ₫</code>\n` +
        `${scoreToneEmoji(snap.conf.score)} <b>Điểm chu kỳ:</b> <code>${scoreBar}</code> <b>${snap.conf.scoreExact.toFixed(1)}/100</b>\n` +
        `• <b>Vùng định giá:</b> ${snap.conf.zoneVi}\n` +
        `• <b>Gợi ý ${fmtFreqVi(freq)}:</b> ${gateSizingVi}\n` +
        `• <b>200W MA:</b> <code>$${Math.round(snap.sma200w).toLocaleString()}</code> (${fmtSignedPct(dist200wPct, 1)}) · <b>Phí:</b> ${feeTag}` +
        `</blockquote>\n` +
        `<blockquote expandable>` +
        hybridDerivVi +
        portfolioLine +
        `💡 <i>${verdictVi}</i>\n` +
        `💬 <i>Nhắn câu hỏi bất kỳ để chat với Atoryn AI hoặc bấm nút bên dưới.</i>` +
        `</blockquote>`
      );
    }

    return (
      `₿ <b>@AtorynBot BITCOIN TERMINAL</b> · ${modeBadge(mode, lang)}\n` +
      `<blockquote>` +
      `<b>Spot:</b> <code>$${Math.round(live.price).toLocaleString()}</code> (${fmtSignedPct(live.priceChange24h)})\n` +
      `${scoreToneEmoji(snap.conf.score)} <b>Cycle Score:</b> <code>${scoreBar}</code> <b>${snap.conf.scoreExact.toFixed(1)}/100</b>\n` +
      `• <b>Valuation Zone:</b> ${snap.conf.zoneEn}\n` +
      `• <b>Suggested (${fmtFreqEn(freq)}):</b> ${gateSizingEn}\n` +
      `• <b>200W Floor:</b> <code>$${Math.round(snap.sma200w).toLocaleString()}</code> (${fmtSignedPct(dist200wPct, 1)}) · <b>Fee:</b> ${feeTag}` +
      `</blockquote>\n` +
      `<blockquote expandable>` +
      hybridDerivEn +
      portfolioLine +
      `💡 <i>${verdictEn}</i>\n` +
      `💬 <i>Type any question to chat with Atoryn AI or tap a quick button below.</i>` +
      `</blockquote>`
    );
  }

  const regime = snap.institutional.regimeResult;
  const cone = snap.institutional.cone90d;
  const hwPct = Math.round(v3Decision.headwindIndex * 100);
  if (isVi) {
    return (
      `🏛️ <b>@AtorynBot QUANT TERMINAL</b> · ${modeBadge(mode, lang)}\n` +
      `<blockquote>` +
      `<b>Spot:</b> <code>$${Math.round(live.price).toLocaleString()}</code> (${fmtSignedPct(live.priceChange24h)}) · P2P <code>${live.p2pUsdtVnd.toLocaleString()}₫</code>\n` +
      `${scoreToneEmoji(snap.conf.score)} <b>6-Pillar:</b> <code>${scoreBar}</code> <b>${snap.conf.scoreExact.toFixed(1)}/100</b> (${snap.conf.zoneVi})\n` +
      `🛡 <b>Hard Gate (${fmtFreqVi(freq)}):</b> ${gateSizingVi} · H(t) <code>${hwPct}%</code>` +
      `</blockquote>\n` +
      `<blockquote expandable>` +
      `• <b>Mod-AHR999 / MVRV:</b> <code>${snap.modAhr999.toFixed(2)}</code> · <code>${snap.mvrv != null ? `${snap.mvrv.toFixed(2)}x` : '—'}</code>\n` +
      hybridDerivVi +
      `• <b>Markov & OU 90D:</b> ${regime.labelVi} (${regime.probabilityPct.toFixed(1)}%) · P50 <code>$${cone.p50.toLocaleString()}</code>\n` +
      `• <b>Sàn 3 Lớp:</b> 200W <code>$${Math.round(snap.sma200w).toLocaleString()}</code> · TMM <code>$${Math.round(snap.trueMarketMean).toLocaleString()}</code> · RP <code>${snap.realizedPrice != null ? `$${Math.round(snap.realizedPrice).toLocaleString()}` : '—'}</code>\n` +
      portfolioLine +
      `</blockquote>`
    );
  }

  return (
    `🏛️ <b>@AtorynBot QUANT TERMINAL</b> · ${modeBadge(mode, lang)}\n` +
    `<blockquote>` +
    `<b>Spot:</b> <code>$${Math.round(live.price).toLocaleString()}</code> (${fmtSignedPct(live.priceChange24h)})\n` +
    `${scoreToneEmoji(snap.conf.score)} <b>6-Pillar:</b> <code>${scoreBar}</code> <b>${snap.conf.scoreExact.toFixed(1)}/100</b> (${snap.conf.zoneEn})\n` +
    `🛡 <b>Hard Gate (${fmtFreqEn(freq)}):</b> ${gateSizingEn} · H(t) <code>${hwPct}%</code>` +
    `</blockquote>\n` +
    `<blockquote expandable>` +
    `• <b>Mod-AHR999 / MVRV:</b> <code>${snap.modAhr999.toFixed(2)}</code> · <code>${snap.mvrv != null ? `${snap.mvrv.toFixed(2)}x` : '—'}</code>\n` +
    hybridDerivEn +
    `• <b>Markov & 90D OU:</b> ${regime.labelEn} (${regime.probabilityPct.toFixed(1)}%) · P50 <code>$${cone.p50.toLocaleString()}</code>\n` +
    `• <b>3-Layer Floors:</b> 200W <code>$${Math.round(snap.sma200w).toLocaleString()}</code> · TMM <code>$${Math.round(snap.trueMarketMean).toLocaleString()}</code> · RP <code>${snap.realizedPrice != null ? `$${Math.round(snap.realizedPrice).toLocaleString()}` : '—'}</code>\n` +
    portfolioLine +
    `</blockquote>`
  );
}

export async function renderUnifiedWalletView(
  env: Env,
  state: EdgeTelegramState,
  profile: UserProfileRow,
  portfolio: PortfolioSummaryResult | null
): Promise<string> {
  const lang: Locale = profile.lang === 'en' ? 'en' : 'vi';
  const isVi = lang === 'vi';
  const spotPrice = state.live.price;
  const p2p = state.live.p2pUsdtVnd;
  const watchWallets = await listUserWatchWallets(env, profile.telegram_chat_id);

  const coldSats = watchWallets.reduce((s, w) => s + (w.last_confirmed_sats || 0), 0);
  const coldBtc = coldSats / 1e8;
  const coldUsd = Math.round(coldBtc * spotPrice);

  const spotBtc = portfolio?.totalBtc ?? 0;
  const combinedBtc = spotBtc + coldBtc;
  const combinedUsd = Math.round(combinedBtc * spotPrice);
  const combinedVnd = Math.round(combinedUsd * p2p).toLocaleString('vi-VN');

  const recentLines = (portfolio?.recentTxs || []).slice(0, 3).map((tx) => {
    const tag = (tx.side || 'BUY').toUpperCase() === 'SELL' ? '🔴 SELL' : '🟢 BUY';
    return `  ↳ ${tag} <code>$${Math.round(tx.usd_amount).toLocaleString()}</code> @ <code>$${Math.round(tx.btc_price).toLocaleString()}</code>`;
  });

  if (isVi) {
    const spotSection =
      portfolio && portfolio.totalBtc > 0
        ? `• <b>Số dư Spot đang giữ:</b> <code>${spotBtc.toFixed(6)} BTC</code> (${portfolio.totalSats.toLocaleString()} sats)\n` +
          `• <b>Giá vốn TB (WAC):</b> <code>$${Math.round(portfolio.avgCostBasis).toLocaleString()}</code>\n` +
          `• <b>Lãi/Lỗ tạm tính:</b> <b>${portfolio.pnlUsd >= 0 ? '+' : ''}$${Math.round(portfolio.pnlUsd).toLocaleString()}</b> (${portfolio.pnlPercent >= 0 ? '+' : ''}${portfolio.pnlPercent.toFixed(1)}%)\n` +
          `• <b>Mốc x2 vốn:</b> <code>$${Math.round(portfolio.recoveryPriceX2).toLocaleString()}</code>\n` +
          (recentLines.length > 0 ? `<b>Lệnh gần đây:</b>\n${recentLines.join('\n')}\n` : '')
        : `• <b>Sổ lệnh Spot:</b> Chưa có vị thế. Hãy ghi lệnh đầu tiên bằng <code>/mua 200</code>.\n`;

    const coldSection =
      watchWallets.length > 0
        ? `• <b>Ví lạnh Watch-Only (${watchWallets.length}):</b> <code>${coldBtc.toFixed(6)} BTC</code> (~$${coldUsd.toLocaleString()})\n`
        : `• <b>Ví lạnh Watch-Only:</b> Chưa thêm (gõ <code>/vilanh bc1q... Ledger</code>).\n`;

    return (
      `💼 <b>VÍ SPOT & SỔ LỆNH TỔNG HỢP</b>\n` +
      `<blockquote>` +
      spotSection +
      coldSection +
      (combinedBtc > 0
        ? `• <b>Tổng tài sản ròng:</b> <code>${combinedBtc.toFixed(6)} BTC</code> (~<b>$${combinedUsd.toLocaleString()}</b> ≈ ${combinedVnd} ₫)`
        : `• <b>Tổng tài sản ròng:</b> <code>0 BTC</code>`) +
      `</blockquote>\n` +
      `<blockquote expandable>` +
      `⚡ <b>Thao tác nhanh:</b>\n` +
      `• Ghi mua: <code>/mua 200</code> hoặc <code>/mua 200 58000</code>\n` +
      `• Ghi bán: <code>/ban 200</code> hoặc <code>/ban 200 95000</code>\n` +
      `• Xóa nhầm lệnh gần nhất: <code>/xoa</code>` +
      `</blockquote>`
    );
  }

  const spotSectionEn =
    portfolio && portfolio.totalBtc > 0
      ? `• <b>Spot Holdings:</b> <code>${spotBtc.toFixed(6)} BTC</code> (${portfolio.totalSats.toLocaleString()} sats)\n` +
        `• <b>Avg Cost (WAC):</b> <code>$${Math.round(portfolio.avgCostBasis).toLocaleString()}</code>\n` +
        `• <b>Unrealized PnL:</b> <b>${portfolio.pnlUsd >= 0 ? '+' : ''}$${Math.round(portfolio.pnlUsd).toLocaleString()}</b> (${portfolio.pnlPercent >= 0 ? '+' : ''}${portfolio.pnlPercent.toFixed(1)}%)\n` +
        (recentLines.length > 0 ? `<b>Recent Logs:</b>\n${recentLines.join('\n')}\n` : '')
      : `• <b>Spot Ledger:</b> Empty. Log your first fill with <code>/mua 200</code>.\n`;

  const coldSectionEn =
    watchWallets.length > 0
      ? `• <b>Cold Vault (${watchWallets.length} watch-only):</b> <code>${coldBtc.toFixed(6)} BTC</code> (~$${coldUsd.toLocaleString()})\n`
      : `• <b>Cold Vault:</b> None linked (use <code>/vilanh bc1q... Ledger</code>).\n`;

  return (
    `💼 <b>SPOT LEDGER & COLD VAULT SUMMARY</b>\n` +
    `<blockquote>` +
    spotSectionEn +
    coldSectionEn +
    (combinedBtc > 0
      ? `• <b>Combined Net Worth:</b> <code>${combinedBtc.toFixed(6)} BTC</code> (~<b>$${combinedUsd.toLocaleString()}</b>)`
      : `• <b>Combined Net Worth:</b> <code>0 BTC</code>`) +
    `</blockquote>\n` +
    `<blockquote expandable>` +
    `⚡ <b>Quick Ledger Commands:</b>\n` +
    `• Buy: <code>/mua 200</code> or <code>/mua 200 58000</code>\n` +
    `• Sell: <code>/ban 200</code> or <code>/ban 200 95000</code>\n` +
    `• Undo last fill: <code>/xoa</code>` +
    `</blockquote>`
  );
}

export function renderAnalysisHub(state: EdgeTelegramState, profile: UserProfileRow): string {
  const lang: Locale = profile.lang === 'en' ? 'en' : 'vi';
  const isVi = lang === 'vi';
  const { live, snap } = state;
  const oiUsd = state.derivData?.summary?.aggregated_oi_usd;
  const oiText = typeof oiUsd === 'number' && oiUsd > 0 ? `$${(oiUsd / 1e9).toFixed(2)}B` : 'N/A';

  if (isVi) {
    return (
      `📊 <b>TRUNG TÂM PHÂN TÍCH CHUYÊN SÂU</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Chu kỳ 6 Trụ:</b> <b>${snap.conf.scoreExact.toFixed(1)}/100</b> (${snap.conf.zoneVi})\n` +
      `• <b>Phái sinh:</b> OI ${oiText} · Funding <code>${(live.fundingRate * 100).toFixed(4)}%</code>/8h\n` +
      `• <b>Phí mạng lưới:</b> <code>${live.mempool.halfHourFee} sat/vB</code> (30m)\n` +
      `\n👇 <i>Chọn từng chuyên mục bên dưới để xem báo cáo chi tiết 1:1 với Web:</i>`
    );
  }

  return (
    `📊 <b>DEEP ANALYTICS HUB</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `• <b>6-Pillar Cycle:</b> <b>${snap.conf.scoreExact.toFixed(1)}/100</b> (${snap.conf.zoneEn})\n` +
    `• <b>Derivatives:</b> OI ${oiText} · Funding <code>${(live.fundingRate * 100).toFixed(4)}%</code>/8h\n` +
    `• <b>Mempool Fee:</b> <code>${live.mempool.halfHourFee} sat/vB</code> (30m)\n` +
    `\n👇 <i>Select a module below for live 1:1 Web telemetry:</i>`
  );
}

export function renderCycleRadarView(state: EdgeTelegramState, profile: UserProfileRow): string {
  const isVi = (profile.lang || 'vi') === 'vi';
  const { live, snap } = state;
  const regime = snap.institutional.regimeResult;
  const distFairPct = snap.fairValue > 0 ? ((live.price - snap.fairValue) / snap.fairValue) * 100 : 0;

  if (isVi) {
    return (
      `🧭 <b>RADAR CHU KỲ & ĐỊNH GIÁ 6 TRỤ CỘT</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Điểm Hợp Lưu:</b> <b>${snap.conf.scoreExact.toFixed(1)}/100</b> — ${snap.conf.zoneVi}\n` +
      `• <b>Trạng thái Markov:</b> ${regime.labelVi} (${regime.probabilityPct.toFixed(1)}%)\n` +
      `• <b>Mod-AHR999:</b> <code>${snap.modAhr999.toFixed(2)}</code> | <b>Mayer:</b> <code>${snap.mayer.toFixed(2)}</code> | <b>W-RSI14:</b> <code>${snap.rsi14.toFixed(1)}</code>\n` +
      `• <b>MVRV / AVIV:</b> <code>${snap.mvrv != null ? `${snap.mvrv.toFixed(2)}x` : '—'}</code> / <code>${snap.avivRatio.toFixed(2)}x</code>\n` +
      `• <b>Power-Law Fair:</b> <code>$${Math.round(snap.fairValue).toLocaleString()}</code> (${distFairPct >= 0 ? '+' : ''}${distFairPct.toFixed(1)}%)\n` +
      `• <b>Mốc 200W / STH / Realized:</b> <code>$${Math.round(snap.sma200w).toLocaleString()}</code> · <code>$${Math.round(snap.sth155dVwap).toLocaleString()}</code> · <code>${snap.realizedPrice != null ? `$${Math.round(snap.realizedPrice).toLocaleString()}` : '—'}</code>`
    );
  }

  return (
    `🧭 <b>CYCLE RADAR & 6-PILLAR VALUATION</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `• <b>Confluence Score:</b> <b>${snap.conf.scoreExact.toFixed(1)}/100</b> — ${snap.conf.zoneEn}\n` +
    `• <b>Markov Regime:</b> ${regime.labelEn} (${regime.probabilityPct.toFixed(1)}%)\n` +
    `• <b>Mod-AHR999:</b> <code>${snap.modAhr999.toFixed(2)}</code> | <b>Mayer:</b> <code>${snap.mayer.toFixed(2)}</code> | <b>W-RSI14:</b> <code>${snap.rsi14.toFixed(1)}</code>\n` +
    `• <b>MVRV / AVIV:</b> <code>${snap.mvrv != null ? `${snap.mvrv.toFixed(2)}x` : '—'}</code> / <code>${snap.avivRatio.toFixed(2)}x</code>\n` +
    `• <b>Power-Law Fair:</b> <code>$${Math.round(snap.fairValue).toLocaleString()}</code> (${distFairPct >= 0 ? '+' : ''}${distFairPct.toFixed(1)}%)\n` +
    `• <b>200W / STH / Realized:</b> <code>$${Math.round(snap.sma200w).toLocaleString()}</code> · <code>$${Math.round(snap.sth155dVwap).toLocaleString()}</code> · <code>${snap.realizedPrice != null ? `$${Math.round(snap.realizedPrice).toLocaleString()}` : '—'}</code>`
  );
}

export function renderDerivativesStressView(
  state: EdgeTelegramState,
  profile: UserProfileRow,
  shockPct = -30
): string {
  const isVi = (profile.lang || 'vi') === 'vi';
  const { live, snap, derivData, longMagnetUsd, skew25dPct } = state;
  const cone = snap.institutional.cone90d;
  const shockedPrice = Math.round(live.price * (1 + shockPct / 100));
  const summary = derivData?.summary;
  const oiText =
    typeof summary?.aggregated_oi_usd === 'number' && summary.aggregated_oi_usd > 0
      ? `$${(summary.aggregated_oi_usd / 1e9).toFixed(2)}B (${summary.tracked_venues_count || 0} sàn)`
      : 'N/A';
  const ivTermSlope =
    derivData?.options_surface?.iv_term_slope_7d_30d_pct ??
    state.macroData?.deribitOptions?.ivTermSlope7d30dPct ??
    null;
  const ivSlopeTag =
    typeof ivTermSlope === 'number' && Number.isFinite(ivTermSlope)
      ? ` | <b>IV 7D−30D:</b> <code>${ivTermSlope >= 0 ? '+' : ''}${ivTermSlope.toFixed(1)}%</code>`
      : '';

  if (isVi) {
    return (
      `⚡ <b>PHÁI SINH & STRESS-TEST RỦI RO (${shockPct}%)</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>OI Theo Dõi:</b> <code>${oiText}</code>\n` +
      `• <b>Funding TB / Basis:</b> <code>${(summary?.avg_funding_8h_pct ?? live.fundingRate * 100).toFixed(4)}%</code>/8h · <code>${summary?.avg_basis_bps?.toFixed(1) ?? '0.0'} bps</code>\n` +
      `• <b>Cấu trúc thị trường:</b> ${escapeTelegramHtml(summary?.divergence_label_vi || 'Trung tính')}\n` +
      `• <b>Options Skew 25Δ:</b> <code>${skew25dPct != null ? `${skew25dPct.toFixed(1)}%` : 'N/A'}</code>${ivSlopeTag} | <b>Long Magnet:</b> <code>${longMagnetUsd ? `$${Math.round(longMagnetUsd).toLocaleString()}` : 'N/A'}</code>\n` +
      `• <b>Nón OU 90 Ngày:</b> P10 <code>$${cone.p10.toLocaleString()}</code> · P50 <code>$${cone.p50.toLocaleString()}</code> · P90 <code>$${cone.p90.toLocaleString()}</code>\n` +
      `• <b>Kịch bản Sốc ${shockPct}%:</b> Spot về <code>$${shockedPrice.toLocaleString()}</code> (${snap.realizedPrice == null ? 'Chờ Realized Price live' : shockedPrice < snap.realizedPrice ? 'Dưới Realized Price — Chiết khấu Cực Đại' : 'Kiểm định vùng Hỗ Trợ'})`
    );
  }

  return (
    `⚡ <b>DERIVATIVES & TAIL STRESS TEST (${shockPct}%)</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `• <b>Tracked OI:</b> <code>${oiText}</code>\n` +
    `• <b>Avg Funding / Basis:</b> <code>${(summary?.avg_funding_8h_pct ?? live.fundingRate * 100).toFixed(4)}%</code>/8h · <code>${summary?.avg_basis_bps?.toFixed(1) ?? '0.0'} bps</code>\n` +
    `• <b>Regime Divergence:</b> ${escapeTelegramHtml(summary?.divergence_label_en || 'Neutral')}\n` +
    `• <b>Options 25Δ Skew:</b> <code>${skew25dPct != null ? `${skew25dPct.toFixed(1)}%` : 'N/A'}</code>${ivSlopeTag} | <b>Long Magnet:</b> <code>${longMagnetUsd ? `$${Math.round(longMagnetUsd).toLocaleString()}` : 'N/A'}</code>\n` +
    `• <b>90D OU Cone:</b> P10 <code>$${cone.p10.toLocaleString()}</code> · P50 <code>$${cone.p50.toLocaleString()}</code> · P90 <code>$${cone.p90.toLocaleString()}</code>\n` +
    `• <b>Shock ${shockPct}% Test:</b> Spot at <code>$${shockedPrice.toLocaleString()}</code> (${snap.realizedPrice == null ? 'Awaiting live Realized Price' : shockedPrice < snap.realizedPrice ? 'Below Realized Price — Max Discount' : 'Structural Support Retest'})`
  );
}

export function renderExitLadderView(
  state: EdgeTelegramState,
  profile: UserProfileRow,
  portfolio: PortfolioSummaryResult | null
): string {
  const isVi = (profile.lang || 'vi') === 'vi';
  const totalBtc = portfolio?.totalBtc ?? 0;
  const avgCost = portfolio?.avgCostBasis || state.live.price;
  const plan = buildUnifiedExitPlan({
    realTotalBtc: totalBtc,
    realAvgBuyPriceUsd: avgCost,
    livePriceUsd: state.live.price,
    realizedPriceUsd: state.snap.realizedPrice ?? state.snap.sma200w,
    trueMarketMeanUsd: state.snap.trueMarketMean,
    sthRealizedPriceUsd: state.snap.sth155dVwap,
    mvrvRatio: state.snap.mvrv ?? undefined,
    ssotP2pRate: state.live.p2pUsdtVnd,
    preset: 'my_portfolio',
    filter: 'all',
  });

  const rows = plan.allRungs.map((rung) => {
    const label = isVi ? rung.titleVi : rung.titleEn;
    const status = rung.status === 'reached' ? '✅' : rung.kind === 'hold' ? '🧊' : '⏳';
    const targetText = rung.targetPriceUsd
      ? `$${Math.round(rung.targetPriceUsd).toLocaleString()}`
      : isVi
        ? 'Ví lạnh dài hạn'
        : 'Cold Core';
    return `• ${status} <b>${escapeTelegramHtml(label)}</b> — <code>${targetText}</code> (${rung.allocationPct}%)`;
  });

  if (isVi) {
    return (
      `📈 <b>THANG CHỐT LỜI CHU KỲ 5 TẦNG</b>\n` +
      `<i>Giữ lại 15% trong ví lạnh · Không bán toàn bộ</i>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>MVRV hiện tại:</b> <code>${state.snap.mvrv != null ? `${state.snap.mvrv.toFixed(2)}x` : '—'}</code> | <b>Realized Price:</b> <code>${state.snap.realizedPrice != null ? `$${Math.round(state.snap.realizedPrice).toLocaleString()}` : '—'}</code>\n\n` +
      `${rows.join('\n')}\n\n` +
      (totalBtc > 0
        ? `💼 <i>Vị thế hiện tại: <code>${totalBtc.toFixed(5)} BTC</code> · Giá vốn <code>$${Math.round(avgCost).toLocaleString()}</code></i>`
        : `💡 <i>Ghi lệnh bằng <code>/mua 200</code> để tính số USD chốt lời chính xác cho từng tầng.</i>`)
    );
  }

  return (
    `📈 <b>5-TIER CYCLE SCALE-OUT LADDER</b>\n` +
    `<i>Retains 15% permanent cold-storage core</i>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `• <b>Live MVRV:</b> <code>${state.snap.mvrv != null ? `${state.snap.mvrv.toFixed(2)}x` : '—'}</code> | <b>Realized Price:</b> <code>${state.snap.realizedPrice != null ? `$${Math.round(state.snap.realizedPrice).toLocaleString()}` : '—'}</code>\n\n` +
    `${rows.join('\n')}`
  );
}

export function renderMacroEtfView(state: EdgeTelegramState, profile: UserProfileRow): string {
  const isVi = (profile.lang || 'vi') === 'vi';
  const fred = state.macroData?.fred;
  const etf = state.etfData;
  const usM2T = fred?.usM2Billions ? `$${(fred.usM2Billions / 1000).toFixed(2)}T` : 'N/A';
  const usM2Yoy = typeof fred?.usM2YoYPct === 'number' ? `${fred.usM2YoYPct >= 0 ? '+' : ''}${fred.usM2YoYPct.toFixed(2)}%` : 'N/A';
  const dxy30d = typeof fred?.dxy30dChangePct === 'number' ? `${fred.dxy30dChangePct >= 0 ? '+' : ''}${fred.dxy30dChangePct.toFixed(2)}%` : 'N/A';
  const us10y = typeof fred?.us10yYieldPct === 'number' ? `${fred.us10yYieldPct.toFixed(2)}%` : 'N/A';
  const netLiqText =
    typeof fred?.fedNetLiquidityTrillions === 'number'
      ? `$${fred.fedNetLiquidityTrillions.toFixed(2)}T (${
          typeof fred.fedNetLiquidity4wRocPct === 'number'
            ? `${fred.fedNetLiquidity4wRocPct >= 0 ? '+' : ''}${fred.fedNetLiquidity4wRocPct.toFixed(1)}% 4W`
            : 'H.4.1'
        })`
      : 'N/A';
  const curveText =
    typeof fred?.yieldCurve10y2yBps === 'number'
      ? `${fred.yieldCurve10y2yBps >= 0 ? '+' : ''}${fred.yieldCurve10y2yBps}bp`
      : 'N/A';
  const tipsText =
    typeof fred?.us10yRealYieldPct === 'number'
      ? `${fred.us10yRealYieldPct.toFixed(2)}%${
          typeof fred.us10yBreakevenPct === 'number'
            ? ` (BEI ${fred.us10yBreakevenPct.toFixed(2)}%)`
            : ''
        }`
      : null;
  const vixText = typeof fred?.vixIndex === 'number' ? fred.vixIndex.toFixed(1) : 'N/A';
  const etf1d = typeof etf?.dayNetInflowMillionsUSD === 'number' ? `${etf.dayNetInflowMillionsUSD >= 0 ? '+' : ''}$${etf.dayNetInflowMillionsUSD.toFixed(1)}M` : 'N/A';
  const rawEtf7d = etf?.flow7dMillionsUSD ?? etf?.rolling7dNetFlowMillionsUSD ?? null;
  const etf7d = typeof rawEtf7d === 'number' ? `${rawEtf7d >= 0 ? '+' : ''}$${rawEtf7d.toFixed(1)}M` : 'N/A';

  if (isVi) {
    return (
      `🏦 <b>VĨ MÔ THANH KHOẢN FRED & DÒNG TIỀN ETF</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>US M2 (FRED):</b> <code>${usM2T}</code> (YoY <b>${usM2Yoy}</b>)\n` +
      `• <b>Thanh khoản Ròng Fed:</b> <code>${netLiqText}</code>\n` +
      `• <b>Lãi suất 10Y / Đường cong 10Y−2Y:</b> <code>${us10y}</code> · <code>${curveText}</code>\n` +
      (tipsText ? `• <b>10Y TIPS Thực / Lạm phát BEI:</b> <code>${tipsText}</code>\n` : '') +
      `• <b>CBOE VIX / DXY 30D:</b> <code>${vixText}</code> · <code>${dxy30d}</code>\n` +
      `• <b>US Spot ETF (1D / 7D):</b> <code>${etf1d}</code> / <code>${etf7d}</code>${etf?.latestDateLabel ? ` (${etf.latestDateLabel})` : ''}\n` +
      `• <b>Tỷ lệ hấp thụ ETF/Thợ đào 7D:</b> <code>${state.etfAbsorb7dRatio != null ? `${state.etfAbsorb7dRatio.toFixed(2)}×` : 'N/A'}</code>\n` +
      `• <b>Fear & Greed:</b> <code>${state.live.fearGreed.value}/100</code> (${state.live.fearGreed.labelVi})`
    );
  }

  return (
    `🏦 <b>FED LIQUIDITY, VIX & US SPOT ETF FLOWS</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `• <b>US M2 (FRED):</b> <code>${usM2T}</code> (YoY <b>${usM2Yoy}</b>)\n` +
    `• <b>True Fed Net Liquidity:</b> <code>${netLiqText}</code>\n` +
    `• <b>US 10Y / Curve 10Y−2Y:</b> <code>${us10y}</code> · <code>${curveText}</code>\n` +
    (tipsText ? `• <b>10Y TIPS Real / Breakeven:</b> <code>${tipsText}</code>\n` : '') +
    `• <b>CBOE VIX / DXY 30D:</b> <code>${vixText}</code> · <code>${dxy30d}</code>\n` +
    `• <b>US Spot ETF (1D / 7D):</b> <code>${etf1d}</code> / <code>${etf7d}</code>\n` +
    `• <b>7D ETF vs Issuance Absorption:</b> <code>${state.etfAbsorb7dRatio != null ? `${state.etfAbsorb7dRatio.toFixed(2)}×` : 'N/A'}</code>\n` +
    `• <b>Fear & Greed:</b> <code>${state.live.fearGreed.value}/100</code> (${state.live.fearGreed.labelEn})`
  );
}

export function renderMempoolFeesView(state: EdgeTelegramState, profile: UserProfileRow): string {
  const isVi = (profile.lang || 'vi') === 'vi';
  const { mempool, price, p2pUsdtVnd } = state.live;
  const estTxUsd = ((mempool.halfHourFee * 140) / 1e8) * price;
  const estTxVnd = Math.round(estTxUsd * p2pUsdtVnd).toLocaleString('vi-VN');
  const goodToWithdraw = mempool.halfHourFee <= 10;

  if (isVi) {
    return (
      `⛓️ <b>PHÍ MẠNG BITCOIN (MEMPOOL LIVE)</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Phí 30 phút (khuyên dùng):</b> <code>${mempool.halfHourFee} sat/vB</code> (~<b>$${estTxUsd.toFixed(2)}</b> ≈ ${estTxVnd} ₫)\n` +
      `• <b>Nhanh nhất / Tiết kiệm:</b> <code>${mempool.fastestFee}</code> / <code>${mempool.economyFee} sat/vB</code>\n` +
      `• <b>Đánh giá:</b> ${goodToWithdraw ? '🟢 <b>Phí rất rẻ</b> — Rất thích hợp rút BTC từ sàn về ví lạnh hoặc gộp UTXO lẻ.' : '🟡 Phí đang hơi cao — Nên chờ dưới 10 sat/vB để tiết kiệm chi phí.'}`
    );
  }

  return (
    `⛓️ <b>BITCOIN MEMPOOL FEES (LIVE)</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `• <b>30-Min Standard Fee:</b> <code>${mempool.halfHourFee} sat/vB</code> (~<b>$${estTxUsd.toFixed(2)}</b> / tx)\n` +
    `• <b>Fastest / Economy:</b> <code>${mempool.fastestFee}</code> / <code>${mempool.economyFee} sat/vB</code>\n` +
    `• <b>Verdict:</b> ${goodToWithdraw ? '🟢 <b>Cycle Low Fees</b> — Ideal moment for cold-storage withdrawals & UTXO consolidation.' : '🟡 Elevated fees — wait for <= 10 sat/vB if non-urgent.'}`
  );
}

export function renderSettingsView(
  profile: UserProfileRow,
  sub: NormalizedAlertSubscription
): string {
  const isVi = (profile.lang || 'vi') === 'vi';
  const modeLabel = profile.mode === 'pro' ? (isVi ? 'Chuyên sâu' : 'Pro') : isVi ? 'Dễ hiểu' : 'Simple';
  const personaLabel =
    profile.persona === 'trader'
      ? isVi
        ? '⚡ Trader Phái sinh & Vĩ mô'
        : '⚡ Perp & Macro Trader'
      : profile.persona === 'hybrid'
        ? isVi
          ? '⚖️ Kết hợp (Spot + Phái sinh)'
          : '⚖️ Hybrid (Spot + Deriv)'
        : isVi
          ? '🌱 Tích sản Spot & DCA'
          : '🌱 Spot Accumulator';
  const quietActive = profile.quiet_start_utc != null && profile.quiet_end_utc != null;
  const quietLabel = quietActive
    ? isVi
      ? 'BẬT (23:00–07:00 VN)'
      : 'ON (23:00–07:00 VN)'
    : isVi
      ? 'TẮT'
      : 'OFF';
  const freq = profile.dca_frequency || 'monthly';
  const onOff = (v: number) => (v ? '✅ BẬT' : '⬜ TẮT');
  const onOffEn = (v: number) => (v ? '✅ ON' : '⬜ OFF');

  if (isVi) {
    return (
      `⚙️ <b>CÀI ĐẶT BOT & CẢNH BÁO ĐẨY</b>\n` +
      `<blockquote>` +
      `• <b>Hồ sơ (Persona):</b> ${personaLabel}\n` +
      `• <b>Chế độ:</b> ${modeLabel} · <b>Giờ im lặng:</b> ${quietLabel}\n` +
      `• <b>Ngân sách:</b> <code>$${Math.round(profile.monthly_budget)}/tháng</code> (${fmtFreqVi(freq)})\n` +
      `• <b>Chat ID:</b> <code>${profile.telegram_chat_id}</code>` +
      `</blockquote>\n` +
      `<blockquote>` +
      `<b>7 Kênh Thông Báo Tự Động:</b>\n` +
      `• Chạm Limit T2/T3: ${onOff(sub.alert_limit_tier)}\n` +
      `• Bẫy Giảm Bear-Trap: ${onOff(sub.alert_bear_trap)}\n` +
      `• Bản Tin Sáng 07:05 VN: ${onOff(sub.alert_daily_briefing)}\n` +
      `• Tin nóng Catalyst HIGH: ${onOff(sub.alert_breaking_news)}\n` +
      `• Lịch Vĩ mô FOMC/CPI: ${onOff(sub.alert_macro_calendar)}\n` +
      `• Canh Phí Rút (≤ ${sub.max_mempool_fee} sat/vB): ${onOff(sub.alert_fee_sniper)}\n` +
      `• Quá Nhiệt / Cổng Capitulation: ${onOff(sub.alert_cycle_exit)}` +
      `</blockquote>\n` +
      `💡 <i>Đổi ngân sách: <code>/von 500 weekly</code> · Ngưỡng riêng: <code>/alert</code></i>`
    );
  }

  return (
    `⚙️ <b>BOT PREFERENCES & PUSH ALERTS</b>\n` +
    `<blockquote>` +
    `• <b>Persona:</b> ${personaLabel}\n` +
    `• <b>Display Mode:</b> ${modeLabel} · <b>Quiet Hours:</b> ${quietLabel}\n` +
    `• <b>Budget:</b> <code>$${Math.round(profile.monthly_budget)}/mo</code> (${fmtFreqEn(freq)})\n` +
    `• <b>Chat ID:</b> <code>${profile.telegram_chat_id}</code>` +
    `</blockquote>\n` +
    `<blockquote>` +
    `<b>7 Push Alert Channels:</b>\n` +
    `• Limit T2/T3 Fill Zone: ${onOffEn(sub.alert_limit_tier)}\n` +
    `• Bear-Trap Flush: ${onOffEn(sub.alert_bear_trap)}\n` +
    `• Morning Briefing (00:05 UTC): ${onOffEn(sub.alert_daily_briefing)}\n` +
    `• Breaking Catalyst HIGH: ${onOffEn(sub.alert_breaking_news)}\n` +
    `• Macro Calendar (FOMC/CPI): ${onOffEn(sub.alert_macro_calendar)}\n` +
    `• Low Fee Sniper (≤ ${sub.max_mempool_fee} sat/vB): ${onOffEn(sub.alert_fee_sniper)}\n` +
    `• Overheat / Capitulation Exit: ${onOffEn(sub.alert_cycle_exit)}` +
    `</blockquote>\n` +
    `💡 <i>Quick change: <code>/von 500 weekly</code> · Custom rules: <code>/alert</code></i>`
  );
}

export function renderChatIdConnectView(chatId: string, lang: Locale): string {
  if (lang === 'vi') {
    return (
      `🔗 <b>LIÊN KẾT ĐỒNG BỘ VỚI WEB TERMINAL</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Chat ID số của bạn:</b> <code>${escapeTelegramHtml(chatId)}</code>\n\n` +
      `<b>Cách kết nối (3 bước):</b>\n` +
      `1️⃣ Chạm vào dãy số trên để sao chép Chat ID.\n` +
      `2️⃣ Mở Web Terminal → mục <b>Cảnh báo @AtorynBot</b>.\n` +
      `3️⃣ Dán Chat ID này và chọn kênh thông báo muốn nhận.\n\n` +
      `⚠️ <i>Lưu ý: Telegram chỉ cho phép gửi tin nhắn theo Chat ID số, không hỗ trợ nhập @username.</i>`
    );
  }
  return (
    `🔗 <b>SYNC WITH WEB TERMINAL</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `• <b>Your Numeric Chat ID:</b> <code>${escapeTelegramHtml(chatId)}</code>\n\n` +
    `<b>3 Quick Steps:</b>\n` +
    `1️⃣ Tap the number above to copy your Chat ID.\n` +
    `2️⃣ Open Web Terminal → <b>@AtorynBot Alerts</b>.\n` +
    `3️⃣ Paste this numeric Chat ID and pick your channels.\n\n` +
    `⚠️ <i>Note: @username handles cannot receive Telegram Bot DMs — only numeric Chat IDs work.</i>`
  );
}

export function renderSystemStatusView(state: EdgeTelegramState, profile: UserProfileRow): string {
  const isVi = (profile.lang || 'vi') === 'vi';
  const { live, snap, effectiveGate, fromCache, cacheAgeMin } = state;
  const spotStr = Math.round(live.price).toLocaleString('en-US');
  const ma200wStr = Math.round(snap.sma200w).toLocaleString('en-US');
  const rpStr = state.snap.realizedPrice != null ? Math.round(state.snap.realizedPrice).toLocaleString('en-US') : '—';
  const gateMult = effectiveGate?.appliedMultiplier.toFixed(2);
  const gateBadge = !effectiveGate ? (isVi ? 'Chờ xác nhận Hard Gate' : 'Hard Gate pending') : effectiveGate.isHardGateLocked
    ? isVi
      ? `🔒 Khóa an toàn (${gateMult}x)`
      : `🔒 Hard Gate (${gateMult}x)`
    : isVi
      ? `🟢 Mở rộng (${gateMult}x)`
      : `🟢 Unlocked (${gateMult}x)`;
  const cacheLabel = fromCache
    ? isVi
      ? `D1 Cache (${cacheAgeMin} phút trước)`
      : `D1 Cache (${cacheAgeMin}m old)`
    : isVi
      ? 'Live Fetch'
      : 'Live Fetch';
  const fee = live.mempool.halfHourFee;

  if (isVi) {
    return (
      `🟢 <b>TRẠNG THÁI HỆ THỐNG BTC QUANT</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Webhook & Bot:</b> Đang hoạt động (@AtorynBot)\n` +
      `• <b>Nguồn dữ liệu:</b> ${cacheLabel}\n` +
      `• <b>BTC Spot:</b> <code>$${spotStr}</code> (${live.priceChange24h >= 0 ? '+' : ''}${live.priceChange24h.toFixed(2)}%)\n` +
      `• <b>Điểm 6 Trụ:</b> <b>${snap.conf.scoreExact.toFixed(1)}/100</b> (${snap.conf.zoneVi})\n` +
      `• <b>Cổng Hard Gate:</b> ${gateBadge}\n` +
      `• <b>Mốc 200W / RP:</b> <code>$${ma200wStr}</code> / <code>$${rpStr}</code>\n` +
      `• <b>Phí Mempool 30m:</b> <code>${fee} sat/vB</code>\n\n` +
      `• Web Status: <a href="${WEB_TERMINAL_URL}/status">/status</a> · <a href="${WEB_TERMINAL_URL}/methodology">/methodology</a>`
    );
  }

  return (
    `🟢 <b>BTC QUANT SYSTEM STATUS</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `• <b>Webhook & Bot:</b> Online (@AtorynBot)\n` +
    `• <b>Data Source:</b> ${cacheLabel}\n` +
    `• <b>BTC Spot:</b> <code>$${spotStr}</code> (${live.priceChange24h >= 0 ? '+' : ''}${live.priceChange24h.toFixed(2)}%)\n` +
    `• <b>6-Pillar Score:</b> <b>${snap.conf.scoreExact.toFixed(1)}/100</b> (${snap.conf.zoneEn})\n` +
    `• <b>Hard Gate:</b> ${gateBadge}\n` +
    `• <b>200W / RP:</b> <code>$${ma200wStr}</code> / <code>$${rpStr}</code>\n` +
    `• <b>Mempool Fee (30m):</b> <code>${fee} sat/vB</code>\n\n` +
    `• Web Status: <a href="${WEB_TERMINAL_URL}/status">/status</a> · <a href="${WEB_TERMINAL_URL}/methodology">/methodology</a>`
  );
}

export function renderLiveBearTrapAlert(
  live: LiveMarketSnapshot,
  snap: EdgeQuantSnapshot,
  lang: Locale
): { text: string; markup: any } {
  const isVi = lang === 'vi';
  const text = isVi
    ? `🚨 <b>CẢNH BÁO BẪY GIẢM GIÁ (BEAR-TRAP FLUSH)</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Giá BTC:</b> <code>$${Math.round(live.price).toLocaleString()}</code> (${live.pctChange1h.toFixed(2)}% / 1H)\n` +
      `• <b>Funding 8h:</b> <code>${(live.fundingRate * 100).toFixed(4)}%</code> (Đòn bẩy Long đã bị quét)\n` +
      `• <b>Điểm Chu Kỳ:</b> <b>${snap.conf.scoreExact.toFixed(1)}/100</b> (${snap.conf.zoneVi})\n\n` +
      `💡 <i>Đây thường là nhịp rũ bỏ ngắn hạn tạo giá tốt cho người tích sản Spot.</i>`
    : `🚨 <b>BEAR-TRAP LIQUIDATION FLUSH ALERT</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>BTC Spot:</b> <code>$${Math.round(live.price).toLocaleString()}</code> (${live.pctChange1h.toFixed(2)}% / 1H)\n` +
      `• <b>8h Funding:</b> <code>${(live.fundingRate * 100).toFixed(4)}%</code> (Crowded leverage flushed)\n` +
      `• <b>Cycle Score:</b> <b>${snap.conf.scoreExact.toFixed(1)}/100</b> (${snap.conf.zoneEn})\n\n` +
      `💡 <i>Check your Limit Tiers with /kehoach before deploying dry powder.</i>`;

  return { text, markup: getFeesKeyboard(lang) };
}
