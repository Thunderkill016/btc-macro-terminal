import { syncBinancePortfolio, type BinancePortfolioSummary } from '../binancePrivate';
import {
  fetchLiveDeribitOptionsSurface,
  fetchLiveFredMacroSeries,
} from '../forecastQuantEdge';
import { fetchFreeOnchainAndLiquidationBrief } from '../institutionalQuantApi';
import { runTelegramQuantAiQuestion } from '../aiQuantAgent';
import { escapeTelegramHtml } from '../core/security';
import {
  buildDefaultInstitutionalInput,
  calculateInstitutionalCommandDesk,
} from '../../../src/domain/quant/institutionalQuantEngine';
import type { EdgeQuantSnapshot, Env, LiveMarketSnapshot, Locale } from '../core/types';
import { buildEdgeQuantSnapshot, getLiveMarketSnapshot } from '../services/marketSnapshot';
import { getPortfolioSummary, getUserProfile } from './userRepo';
import {
  WEB_TERMINAL_URL,
  getInlineDashboardKeyboard,
  sendTelegramMessage,
} from './telegramClient';


function formatUsdRow(label: string, value: string, width = 30): string {
  const gap = Math.max(1, width - label.length - value.length);
  return `${label}${' '.repeat(gap)}${value}`;
}

export async function renderStartDashboard(_env: Env, _chatId: string, lang: Locale): Promise<string> {
  const isVi = lang === 'vi';
  const live = await getLiveMarketSnapshot();
  const snap = buildEdgeQuantSnapshot(live, false);
  const { conf, institutional, sma200w, trueMarketMean, realizedPrice, fairValue } = snap;
  const cone = institutional.cone90d;

  const priceVndMillions = Math.round((live.price * live.p2pUsdtVnd) / 1_000_000).toLocaleString('vi-VN');
  const priceUsd = Math.round(live.price).toLocaleString('en-US');
  const sign = live.priceChange24h >= 0 ? '+' : '';
  const gateTextVi = conf.capitulationUnlocked ? 'MỞ' : 'Khóa trần 1.85x';
  const gateTextEn = conf.capitulationUnlocked ? 'OPEN' : 'Cap 1.85x';

  if (isVi) {
    const floorBlock = [
      formatUsdRow('L1 200W MA', `$${sma200w.toLocaleString()}`),
      formatUsdRow('L2 TrueMean', `$${trueMarketMean.toLocaleString()}`),
      formatUsdRow('L3 Realized', `$${realizedPrice.toLocaleString()}`),
      formatUsdRow('Power Law μ', `$${fairValue.toLocaleString()}`),
      '──────────────────────────────',
      formatUsdRow('OU P10 (90D)', `$${cone.p10.toLocaleString()}`),
      formatUsdRow('OU P50 (90D)', `$${cone.p50.toLocaleString()}`),
      formatUsdRow('OU P90 (90D)', `$${cone.p90.toLocaleString()}`),
    ].join('\n');

    return (
      `⚡ <b>@AtorynBot • BTC QUANT v7.0</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Spot BTC:</b> <code>$${priceUsd}</code> (${sign}${live.priceChange24h.toFixed(2)}% | ~${priceVndMillions}M ₫)\n` +
      `• <b>Hợp Lưu:</b> <b>${conf.scoreExact.toFixed(1)}/100</b> → <b>DCA ${conf.multiplier.toFixed(2)}x</b> (${gateTextVi})\n` +
      `• <b>Kelly Vol:</b> <code>${institutional.kellyMultiplier.toFixed(2)}x</code> (Payoff ${institutional.payoffRatio.toFixed(2)}x • Vol ${snap.realizedVolPct}%)\n` +
      `• <b>Markov:</b> ${institutional.regimeResult.labelVi} (<code>${institutional.regimeResult.probabilityPct.toFixed(1)}%</code>)\n` +
      `• <b>Mempool:</b> <code>${live.mempool.halfHourFee} sat/vB</code> (${live.mempool.halfHourFee <= 10 ? '🟢 Rút ví tốt' : '⚪ Chờ giảm'}) • F&amp;G <code>${live.fearGreed.value}</code>\n\n` +
      `<b>🏛️ Sàn Giá Vốn 3 Lớp &amp; Nón OU 90D:</b>\n` +
      `<pre>${floorBlock}</pre>\n` +
      `<i>💬 Nhắn câu hỏi để chat AI Copilot hoặc bấm nút bên dưới.</i>`
    );
  }

  const floorBlockEn = [
    formatUsdRow('L1 200W MA', `$${sma200w.toLocaleString()}`),
    formatUsdRow('L2 TrueMean', `$${trueMarketMean.toLocaleString()}`),
    formatUsdRow('L3 Realized', `$${realizedPrice.toLocaleString()}`),
    formatUsdRow('Power Law μ', `$${fairValue.toLocaleString()}`),
    '──────────────────────────────',
    formatUsdRow('OU P10 (90D)', `$${cone.p10.toLocaleString()}`),
    formatUsdRow('OU P50 (90D)', `$${cone.p50.toLocaleString()}`),
    formatUsdRow('OU P90 (90D)', `$${cone.p90.toLocaleString()}`),
  ].join('\n');

  return (
    `⚡ <b>@AtorynBot • BTC QUANT v7.0</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `• <b>Spot BTC:</b> <code>$${priceUsd}</code> (${sign}${live.priceChange24h.toFixed(2)}% | ~${priceVndMillions}M VND)\n` +
    `• <b>Confluence:</b> <b>${conf.scoreExact.toFixed(1)}/100</b> → <b>DCA ${conf.multiplier.toFixed(2)}x</b> (${gateTextEn})\n` +
    `• <b>Vol Kelly:</b> <code>${institutional.kellyMultiplier.toFixed(2)}x</code> (Payoff ${institutional.payoffRatio.toFixed(2)}x • Vol ${snap.realizedVolPct}%)\n` +
    `• <b>Markov:</b> ${institutional.regimeResult.labelEn} (<code>${institutional.regimeResult.probabilityPct.toFixed(1)}%</code>)\n` +
    `• <b>Mempool:</b> <code>${live.mempool.halfHourFee} sat/vB</code> (${live.mempool.halfHourFee <= 10 ? '🟢 Low Fee' : '⚪ Wait'}) • F&amp;G <code>${live.fearGreed.value}</code>\n\n` +
    `<b>🏛️ 3-Layer Cost Floors &amp; 90D OU Cone:</b>\n` +
    `<pre>${floorBlockEn}</pre>\n` +
    `<i>💬 Type any question for AI Copilot or tap a view below.</i>`
  );
}

export async function renderScoreAndDca(env: Env, chatId: string, lang: Locale): Promise<string> {
  const isVi = lang === 'vi';
  const live = await getLiveMarketSnapshot();
  const profile = await getUserProfile(env, chatId);
  const snap = buildEdgeQuantSnapshot(live, false);
  const {
    fairValue,
    sma200w,
    realizedPrice,
    trueMarketMean,
    modAhr999,
    legacyAhr999,
    mayer,
    mvrv,
    avivRatio,
    conf,
    institutional,
  } = snap;
  const cone = institutional.cone90d;

  const priceUsd = Math.round(live.price).toLocaleString('en-US');
  const sign = live.priceChange24h >= 0 ? '+' : '';

  const monthlyBudget = profile.monthly_budget || 500;
  const baseWeekly = (monthlyBudget * 0.7) / 4.33;
  const activeMultiplier = conf.multiplier;
  const recommendedWeeklyUsd = baseWeekly * activeMultiplier;
  const recommendedWeeklyVnd = Math.round(recommendedWeeklyUsd * live.p2pUsdtVnd).toLocaleString('vi-VN');
  const dryPowderUsd = recommendedWeeklyUsd - baseWeekly;
  const fundingPctStr = `${live.fundingRate >= 0 ? '+' : ''}${(live.fundingRate * 100).toFixed(4)}%`;

  if (isVi) {
    const valBlock = [
      formatUsdRow('Mod-AHR999', `${modAhr999.toFixed(2)} (Gốc ${legacyAhr999.toFixed(2)})`),
      formatUsdRow('Mayer / Power', `${mayer.toFixed(2)}x / $${fairValue.toLocaleString()}`),
      formatUsdRow('L1 200W MA', `$${sma200w.toLocaleString()}`),
      formatUsdRow('L2 TrueMean', `$${trueMarketMean.toLocaleString()} (${avivRatio.toFixed(2)}x)`),
      formatUsdRow('L3 Realized', `$${realizedPrice.toLocaleString()} (${mvrv.toFixed(2)}x)`),
      formatUsdRow('OU 90D (μ*)', `$${cone.p10.toLocaleString()}–$${cone.p90.toLocaleString()}`),
      formatUsdRow('Funding 8h', `${fundingPctStr}`),
      formatUsdRow('F&G / Mempool', `${live.fearGreed.value}/100 • ${live.mempool.halfHourFee} sat`),
    ].join('\n');

    const orderBlock = [
      formatUsdRow(`Lệnh Tuần (${activeMultiplier.toFixed(2)}x)`, `$${recommendedWeeklyUsd.toFixed(2)}`),
      formatUsdRow('Quy Đổi P2P', `~${recommendedWeeklyVnd} ₫`),
      formatUsdRow('70% Vốn Định Kỳ', `$${baseWeekly.toFixed(2)}`),
      formatUsdRow(dryPowderUsd >= 0 ? 'Trích 30% Bắt Đáy' : 'Giữ Vào Quỹ Tiền', `$${Math.abs(dryPowderUsd).toFixed(2)}`),
    ].join('\n');

    return (
      `📊 <b>ĐIỂM HỢP LƯU &amp; LỆNH DCA (${conf.scoreExact.toFixed(1)}/100)</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Spot:</b> <code>$${priceUsd}</code> (${sign}${live.priceChange24h.toFixed(2)}%) • <b>Markov:</b> ${institutional.regimeResult.labelVi}\n` +
      `• <b>Chế Độ DCA:</b> <b>${conf.badgeEmoji} ${conf.zoneVi}</b>\n` +
      `• <b>Kelly Vol Reference:</b> <code>${institutional.kellyMultiplier.toFixed(2)}x</code> (Payoff ${institutional.payoffRatio.toFixed(2)}x • Win ${institutional.winProbPct.toFixed(1)}% • Vol ${snap.realizedVolPct}%)\n\n` +
      `<b>🏛️ Sàn 3 Lớp &amp; Định Giá On-Chain:</b>\n` +
      `<pre>${valBlock}</pre>\n` +
      `<b>💰 Giải Ngân Tuần (Ngân sách $${monthlyBudget}/tháng):</b>\n` +
      `<pre>${orderBlock}</pre>\n` +
      `<i>💡 Đổi vốn bằng <code>/von &lt;USD&gt;</code> • Kiểm định sốc bằng <code>/stress -30</code>.</i>`
    );
  }

  const valBlockEn = [
    formatUsdRow('Mod-AHR999', `${modAhr999.toFixed(2)} (Orig ${legacyAhr999.toFixed(2)})`),
    formatUsdRow('Mayer / Power', `${mayer.toFixed(2)}x / $${fairValue.toLocaleString()}`),
    formatUsdRow('L1 200W MA', `$${sma200w.toLocaleString()}`),
    formatUsdRow('L2 TrueMean', `$${trueMarketMean.toLocaleString()} (${avivRatio.toFixed(2)}x)`),
    formatUsdRow('L3 Realized', `$${realizedPrice.toLocaleString()} (${mvrv.toFixed(2)}x)`),
    formatUsdRow('OU 90D Range', `$${cone.p10.toLocaleString()}–$${cone.p90.toLocaleString()}`),
    formatUsdRow('Funding 8h', `${fundingPctStr}`),
    formatUsdRow('F&G / Mempool', `${live.fearGreed.value}/100 • ${live.mempool.halfHourFee} sat`),
  ].join('\n');

  const orderBlockEn = [
    formatUsdRow(`Weekly Order (${activeMultiplier.toFixed(2)}x)`, `$${recommendedWeeklyUsd.toFixed(2)}`),
    formatUsdRow('P2P Value', `~${recommendedWeeklyVnd} VND`),
    formatUsdRow('70% Base DCA', `$${baseWeekly.toFixed(2)}`),
    formatUsdRow(dryPowderUsd >= 0 ? 'From 30% Dry Powder' : 'Saved Cash', `$${Math.abs(dryPowderUsd).toFixed(2)}`),
  ].join('\n');

  return (
    `📊 <b>CONFLUENCE SCORE &amp; DCA (${conf.scoreExact.toFixed(1)}/100)</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `• <b>Spot:</b> <code>$${priceUsd}</code> (${sign}${live.priceChange24h.toFixed(2)}%) • <b>Markov:</b> ${institutional.regimeResult.labelEn}\n` +
    `• <b>DCA Regime:</b> <b>${conf.badgeEmoji} ${conf.zoneEn}</b>\n` +
    `• <b>Vol Kelly Ref:</b> <code>${institutional.kellyMultiplier.toFixed(2)}x</code> (Payoff ${institutional.payoffRatio.toFixed(2)}x • Win ${institutional.winProbPct.toFixed(1)}% • Vol ${snap.realizedVolPct}%)\n\n` +
    `<b>🏛️ 3-Layer Cost Floors &amp; Valuation:</b>\n` +
    `<pre>${valBlockEn}</pre>\n` +
    `<b>💰 Weekly Execution (Budget $${monthlyBudget}/mo):</b>\n` +
    `<pre>${orderBlockEn}</pre>\n` +
    `<i>💡 Update budget: <code>/budget &lt;USD&gt;</code> • Tail test: <code>/stress -30</code>.</i>`
  );
}

export async function renderFeesAndP2P(lang: Locale): Promise<string> {
  const isVi = lang === 'vi';
  const live = await getLiveMarketSnapshot();
  const isLowFee = live.mempool.halfHourFee <= 10;

  if (isVi) {
    const feeBlock = [
      formatUsdRow('Nhanh nhất (10p)', `${live.mempool.fastestFee} sat/vB`),
      formatUsdRow('Mục tiêu 30 phút', `${live.mempool.halfHourFee} sat/vB`),
      formatUsdRow('Tiết kiệm (1h+)', `${live.mempool.economyFee} sat/vB`),
      '──────────────────────────────',
      formatUsdRow('Binance P2P USDT', `${live.p2pUsdtVnd.toLocaleString('vi-VN')} ₫`),
      formatUsdRow('Vietcombank FX', `${live.officialUsdVnd.toLocaleString('vi-VN')} ₫`),
      formatUsdRow('Chênh lệch (FX)', `${live.p2pPremiumPercent >= 0 ? '+' : ''}${live.p2pPremiumPercent}%`),
    ].join('\n');

    return (
      `⛽ <b>PHÍ RÚT VÍ LẠNH &amp; TỶ GIÁ P2P</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Trạng Thái Ví Lạnh:</b> ${isLowFee ? '🟢 THỜI ĐIỂM VÀNG — GỘP UTXO NGAY' : '⚪ PHÍ BÌNH THƯỜNG — CHỜ GIẢM'}\n` +
      `<pre>${feeBlock}</pre>\n` +
      `• <b>Tín Hiệu P2P:</b> ${live.p2pPremiumPercent > 2.5 ? '⚠️ Chênh lệch cao (>2.5%), ưu tiên Limit' : '✅ Chênh lệch an toàn'}\n\n` +
      `<i>💡 Bấm nút bên dưới hoặc dùng <code>/sniper 5</code> để cài báo động phí mạng.</i>`
    );
  }

  const feeBlockEn = [
    formatUsdRow('Next Block (10m)', `${live.mempool.fastestFee} sat/vB`),
    formatUsdRow('Target 30 Min', `${live.mempool.halfHourFee} sat/vB`),
    formatUsdRow('Economy (1h+)', `${live.mempool.economyFee} sat/vB`),
    '──────────────────────────────',
    formatUsdRow('Binance P2P USDT', `${live.p2pUsdtVnd.toLocaleString('vi-VN')} ₫`),
    formatUsdRow('Bank FX Baseline', `${live.officialUsdVnd.toLocaleString('vi-VN')} ₫`),
    formatUsdRow('P2P Spread', `${live.p2pPremiumPercent >= 0 ? '+' : ''}${live.p2pPremiumPercent}%`),
  ].join('\n');

  return (
    `⛽ <b>UTXO FEE SNIPER &amp; P2P FX SPREAD</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `• <b>Cold Storage:</b> ${isLowFee ? '🟢 IDEAL WINDOW TO WITHDRAW' : '⚪ STANDBY FOR LOWER FEES'}\n` +
    `<pre>${feeBlockEn}</pre>\n` +
    `• <b>P2P Status:</b> ${live.p2pPremiumPercent > 2.5 ? '⚠️ High spread (>2.5%), use Limit orders' : '✅ Healthy spread'}\n\n` +
    `<i>💡 Use <code>/sniper &lt;sat/vB&gt;</code> or the buttons below to set an alert.</i>`
  );
}

export async function renderPortfolioLedger(env: Env, chatId: string, lang: Locale): Promise<string> {
  const isVi = lang === 'vi';
  const live = await getLiveMarketSnapshot();

  // 1. Check user-specific Binance API keys in D1 user_profiles
  let userKey = '';
  let userSecret = '';

  try {
    const profile = await env.DB.prepare(
      'SELECT binance_api_key, binance_api_secret FROM user_profiles WHERE telegram_chat_id = ?'
    )
      .bind(chatId)
      .first<{ binance_api_key?: string; binance_api_secret?: string }>();

    // Zero-Knowledge safety: NEVER fall back to global env.BINANCE_API_KEY/SECRET for arbitrary Telegram users
    userKey = (profile?.binance_api_key || '').trim();
    userSecret = (profile?.binance_api_secret || '').trim();
  } catch (err) {
    console.error('Failed to read user_profiles for keys:', err);
  }

  // 2. If API keys are provided and have valid length, attempt live Binance sync
  if (userKey && userSecret && userKey.length >= 15 && userSecret.length >= 15) {
    try {
      const portfolio = await syncBinancePortfolio({ apiKey: userKey, apiSecret: userSecret }, live.price, live.p2pUsdtVnd);

      if (portfolio.connected && portfolio.source === 'api_live') {
        const pnlSign = portfolio.costBasis.unrealizedPnlUsd >= 0 ? '+' : '';
        const pnlEmoji = portfolio.costBasis.unrealizedPnlUsd >= 0 ? '🟢' : '🔴';

        let openOrdersTextVi = '';
        let openOrdersTextEn = '';
        if (portfolio.openLimitOrders.length > 0) {
          openOrdersTextVi =
            `\n\n<b>Lệnh Limit Đang Treo (${portfolio.openLimitOrders.length} lệnh):</b>\n` +
            portfolio.openLimitOrders
              .map(
                (o) =>
                  `• ${o.side === 'BUY' ? '🟢 Mua' : '🔴 Bán'} ${o.qty} BTC @ <code>$${o.price.toLocaleString()}</code> ($${o.totalUsd.toLocaleString()})`
              )
              .join('\n');
          openOrdersTextEn =
            `\n\n<b>Active Limit Orders (${portfolio.openLimitOrders.length}):</b>\n` +
            portfolio.openLimitOrders
              .map(
                (o) =>
                  `• ${o.side} ${o.qty} BTC @ <code>$${o.price.toLocaleString()}</code> ($${o.totalUsd.toLocaleString()})`
              )
              .join('\n');
        }

        let otherAssetsTextVi = '';
        let otherAssetsTextEn = '';
        if (portfolio.nonZeroAssets && portfolio.nonZeroAssets.length > 0) {
          const others = portfolio.nonZeroAssets.filter(
            (a) => !['BTC', 'USDT', 'FDUSD', 'USDC'].includes(a.asset)
          );
          if (others.length > 0) {
            otherAssetsTextVi =
              `\n\n<b>Tài Sản Khác Được Tìm Thấy:</b>\n` +
              others
                .map((a) => `• <code>${a.total} ${a.asset}</code> (${a.wallet})`)
                .join('\n');
            otherAssetsTextEn =
              `\n\n<b>Other Balances Found:</b>\n` +
              others
                .map((a) => `• <code>${a.total} ${a.asset}</code> (${a.wallet})`)
                .join('\n');
          }
        }

        if (isVi) {
          const binanceRows = [
            formatUsdRow('Tổng BTC', `${portfolio.wallets.totalBtc.toFixed(5)} BTC`),
            formatUsdRow('Spot/Earn', `${portfolio.wallets.spotBtc.toFixed(3)} / ${portfolio.wallets.earnFlexibleBtc.toFixed(3)}`),
            formatUsdRow('Lãi Earn', `+${portfolio.wallets.earnInterestSats.toLocaleString()} sats`),
            formatUsdRow('Tiền Mặt', `$${Math.round(portfolio.wallets.totalDryPowderUsd).toLocaleString()}`),
            formatUsdRow('Tổng GT', `$${Math.round(portfolio.costBasis.currentValueUsd).toLocaleString()}`),
            ...(portfolio.wallets.totalBtc > 0
              ? [
                  '──────────────────────────────',
                  formatUsdRow(
                    'Giá Vốn',
                    portfolio.costBasis.avgBuyPrice > 0
                      ? `$${Math.round(portfolio.costBasis.avgBuyPrice).toLocaleString()}`
                      : '---'
                  ),
                  formatUsdRow(
                    'PnL Ròng',
                    `${pnlSign}$${Math.round(portfolio.costBasis.unrealizedPnlUsd).toLocaleString()} (${pnlSign}${portfolio.costBasis.unrealizedPnlPct}%)`
                  ),
                  formatUsdRow('Mốc X2 25%', `$${Math.round(portfolio.costBasis.principalRecoveryPrice).toLocaleString()}`),
                ]
              : []),
          ].join('\n');

          return (
            `🟢 <b>DANH MỤC BINANCE (ĐỒNG BỘ LIVE)</b>\n` +
            `━━━━━━━━━━━━━━━━━━\n` +
            `• <b>Sats:</b> <code>${portfolio.wallets.totalSats.toLocaleString()} sats</code>\n` +
            `• <b>Quy đổi:</b> ~${portfolio.costBasis.currentValueVnd.toLocaleString('vi-VN')} ₫\n` +
            `• <b>Trạng thái:</b> ${pnlEmoji} ${portfolio.wallets.totalBtc > 0 ? 'Đang nắm giữ BTC' : 'Sẵn sàng USDT/FDUSD'}\n\n` +
            `<pre>${binanceRows}</pre>` +
            openOrdersTextVi +
            otherAssetsTextVi +
            `\n\n<i>💡 Đồng bộ Read-Only Ví Spot, Earn &amp; Limit. Ngắt kết nối: <code>/xoa_api</code></i>`
          );
        }

        const binanceRowsEn = [
          formatUsdRow('Total BTC', `${portfolio.wallets.totalBtc.toFixed(5)} BTC`),
          formatUsdRow('Spot/Earn', `${portfolio.wallets.spotBtc.toFixed(3)} / ${portfolio.wallets.earnFlexibleBtc.toFixed(3)}`),
          formatUsdRow('Earn Yield', `+${portfolio.wallets.earnInterestSats.toLocaleString()} sats`),
          formatUsdRow('Dry Powder', `$${Math.round(portfolio.wallets.totalDryPowderUsd).toLocaleString()}`),
          formatUsdRow('Net Value', `$${Math.round(portfolio.costBasis.currentValueUsd).toLocaleString()}`),
          ...(portfolio.wallets.totalBtc > 0
            ? [
                '──────────────────────────────',
                formatUsdRow('Cost Basis', `$${Math.round(portfolio.costBasis.avgBuyPrice).toLocaleString()}`),
                formatUsdRow(
                  'Net PnL',
                  `${pnlSign}$${Math.round(portfolio.costBasis.unrealizedPnlUsd).toLocaleString()} (${pnlSign}${portfolio.costBasis.unrealizedPnlPct}%)`
                ),
                formatUsdRow('2X Target', `$${Math.round(portfolio.costBasis.principalRecoveryPrice).toLocaleString()}`),
              ]
            : []),
        ].join('\n');

        return (
          `🟢 <b>LIVE BINANCE PORTFOLIO (READ-ONLY)</b>\n` +
          `━━━━━━━━━━━━━━━━━━\n` +
          `• <b>Sats:</b> <code>${portfolio.wallets.totalSats.toLocaleString()} sats</code>\n` +
          `• <b>Est. VND:</b> ~${portfolio.costBasis.currentValueVnd.toLocaleString('vi-VN')} VND\n` +
          `• <b>Status:</b> ${pnlEmoji} ${portfolio.wallets.totalBtc > 0 ? 'Holding BTC' : 'Dry Powder Ready'}\n\n` +
          `<pre>${binanceRowsEn}</pre>` +
          openOrdersTextEn +
          otherAssetsTextEn +
          `\n\n<i>💡 Synced Read-Only Spot, Earn &amp; Limit orders. Unlink: <code>/unlink_api</code></i>`
        );
      } else if (portfolio.authError) {
        if (isVi) {
          return (
            `⚠️ <b>KẾT NỐI API BINANCE BỊ TỪ CHỐI</b>\n\n` +
            `Hệ thống không thể đọc số dư ví từ Binance với thông tin API hiện tại.\n\n` +
            `• <b>Phản hồi từ Binance:</b> <code>${escapeTelegramHtml(portfolio.authError)}</code>\n\n` +
            `👉 <b>Cách kết nối lại nhanh nhất:</b>\n` +
            `Gõ trực tiếp vào bot dòng sau:\n` +
            `<code>/ketnoi &lt;API_KEY&gt; &lt;API_SECRET&gt;</code>\n\n` +
            `<i>(Lưu ý: Chỉ cần bật quyền 'Enable Reading' trên Binance, không cần quyền Giao dịch hay Rút tiền).</i>`
          );
        }
      }
    } catch (err) {
      console.error('Binance Portfolio Sync Error:', err);
    }
  }

  // 3. Check local manual ledger in D1 (/mua)
  try {
    const manual = await getPortfolioSummary(env, chatId, live.price);
    if (manual && manual.totalBtc > 0) {
      const pnlSign = manual.pnlUsd >= 0 ? '+' : '';
      const pnlEmoji = manual.pnlUsd >= 0 ? '🟢' : '🔴';
      const currentValueVnd = Math.round(manual.currentValue * live.p2pUsdtVnd);
      const totalInvestedVnd = Math.round(manual.totalUsd * live.p2pUsdtVnd);

      if (isVi) {
        const manualRows = [
          formatUsdRow('Tổng BTC', `${manual.totalBtc.toFixed(5)} BTC`),
          formatUsdRow('Giá Vốn', `$${Math.round(manual.avgCostBasis).toLocaleString()}`),
          formatUsdRow('Đã Gom', `$${Math.round(manual.totalUsd).toLocaleString()}`),
          formatUsdRow('Hiện Tại', `$${Math.round(manual.currentValue).toLocaleString()}`),
          '──────────────────────────────',
          formatUsdRow('PnL Ròng', `${pnlSign}$${Math.round(manual.pnlUsd).toLocaleString()} (${pnlSign}${manual.pnlPercent.toFixed(1)}%)`),
          formatUsdRow('Mốc X2', `$${Math.round(manual.recoveryPriceX2).toLocaleString()}`),
          formatUsdRow('Số Lệnh', `${manual.txCount} lệnh`),
        ].join('\n');

        return (
          `📒 <b>SỔ TAY TÍCH SẢN SPOT (LEDGER)</b>\n` +
          `━━━━━━━━━━━━━━━━━━\n` +
          `• <b>Sats:</b> ${pnlEmoji} <code>${manual.totalSats.toLocaleString()} sats</code>\n` +
          `• <b>Quy đổi:</b> ~${currentValueVnd.toLocaleString('vi-VN')} ₫ (Vốn ~${totalInvestedVnd.toLocaleString('vi-VN')} ₫)\n\n` +
          `<pre>${manualRows}</pre>\n\n` +
          `<i>💡 Ghi thêm: <code>/mua &lt;USD&gt; [Giá]</code> • Xóa: <code>/xoa_vi</code></i>`
        );
      } else {
        const manualRowsEn = [
          formatUsdRow('Total BTC', `${manual.totalBtc.toFixed(5)} BTC`),
          formatUsdRow('Cost Basis', `$${Math.round(manual.avgCostBasis).toLocaleString()}`),
          formatUsdRow('Invested', `$${Math.round(manual.totalUsd).toLocaleString()}`),
          formatUsdRow('Curr Value', `$${Math.round(manual.currentValue).toLocaleString()}`),
          '──────────────────────────────',
          formatUsdRow('Net PnL', `${pnlSign}$${Math.round(manual.pnlUsd).toLocaleString()} (${pnlSign}${manual.pnlPercent.toFixed(1)}%)`),
          formatUsdRow('Orders', `${manual.txCount}`),
        ].join('\n');

        return (
          `📒 <b>SPOT LEDGER (LOCAL PORTFOLIO)</b>\n` +
          `━━━━━━━━━━━━━━━━━━\n` +
          `• <b>Sats:</b> ${pnlEmoji} <code>${manual.totalSats.toLocaleString()} sats</code>\n\n` +
          `<pre>${manualRowsEn}</pre>\n\n` +
          `<i>💡 Add trade: <code>/buy &lt;USD&gt; [Price]</code> • Reset: <code>/reset_portfolio</code></i>`
        );
      }
    }
  } catch (err) {
    console.error('Failed to get manual portfolio summary:', err);
  }

  // 4. Zero-Mock Empty State: Neither connected nor logged
  if (isVi) {
    return (
      `💼 <b>DANH MỤC SPOT ĐANG TRỐNG (0 BTC)</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `Chưa có lệnh mua thủ công hoặc API Binance Read-Only nào được liên kết.\n\n` +
      `• <b>Cách 1 (Sổ tay):</b> <code>/mua &lt;USD&gt; [Giá]</code> (VD: <code>/mua 200 68500</code>)\n` +
      `• <b>Cách 2 (Binance):</b> <code>/ketnoi &lt;API_KEY&gt; &lt;API_SECRET&gt;</code>\n` +
      `<i>🔒 Chỉ bật quyền 'Enable Reading', không cấp quyền Giao dịch/Rút tiền.</i>`
    );
  }

  return (
    `⚠️ <b>NO BINANCE API CONNECTED (0 BTC)</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `• <b>Option 1 (Ledger):</b> <code>/buy &lt;USD&gt; [Price]</code>\n` +
    `• <b>Option 2 (Binance):</b> <code>/connect &lt;API_KEY&gt; &lt;API_SECRET&gt;</code>\n` +
    `• <b>Web Terminal:</b> <a href="${WEB_TERMINAL_URL}">${WEB_TERMINAL_URL}</a>`
  );
}

function renderProbabilityBar(pct: number): string {
  const filled = Math.max(0, Math.min(6, Math.round((pct / 100) * 6)));
  return '█'.repeat(filled) + '░'.repeat(6 - filled);
}

function buildTelegramAiTelemetry(
  live: LiveMarketSnapshot,
  snap: EdgeQuantSnapshot
): Record<string, unknown> {
  const cone = snap.institutional.cone90d;
  const reg = snap.institutional.regimeResult;
  return {
    spotPrice: live.price,
    priceVnd: Math.round(live.price * live.p2pUsdtVnd),
    priceChange24h: live.priceChange24h,
    confluenceScore: snap.conf.score,
    confluenceScoreExact: snap.conf.scoreExact,
    dcaMultiplier: snap.conf.multiplier,
    zoneVi: snap.conf.zoneVi,
    zoneEn: snap.conf.zoneEn,
    modAhr999: snap.modAhr999,
    legacyAhr999: snap.legacyAhr999,
    mayerMultiple: snap.mayer,
    rsi14: snap.rsi14,
    powerLawFairValue: snap.fairValue,
    sma200w: snap.sma200w,
    mempoolHalfHourFee: live.mempool.halfHourFee,
    fundingRatePct: Number((live.fundingRate * 100).toFixed(4)),
    fearGreed: live.fearGreed.value,
    realizedVolPct: snap.realizedVolPct,
    institutionalQuant: {
      markovRegime: reg.labelVi,
      markovRegimeEn: reg.labelEn,
      markovRegimeKey: reg.regime,
      markovProbabilityPct: reg.probabilityPct,
      markovTransitionRiskPct: reg.transitionRiskPct,
      ouEquilibriumPrice: cone.equilibriumPrice,
      ouKappa: cone.kappa,
      ouEffectiveVolPct: cone.effectiveVolPct,
      ou90dP10: cone.p10,
      ou90dP50: cone.p50,
      ou90dP90: cone.p90,
      ouAsymmetryRatio: cone.asymmetryRatio,
      trueMarketMean: snap.trueMarketMean,
      realizedPrice: snap.realizedPrice,
      sth155dVwap: snap.sth155dVwap,
      mvrv: snap.mvrv,
      avivRatio: snap.avivRatio,
      kellyMultiplier: snap.institutional.kellyMultiplier,
      payoffRatio: snap.institutional.payoffRatio,
      winProbPct: snap.institutional.winProbPct,
      fractionalKellyPct: snap.institutional.fractionalKellyPct,
    },
  };
}

export function renderMarkovAndOuRadar(
  live: LiveMarketSnapshot,
  snap: EdgeQuantSnapshot,
  lang: Locale
): string {
  const isVi = lang === 'vi';
  const reg = snap.institutional.regimeResult;
  const cone = snap.institutional.cone90d;
  const probs = reg.probabilities;
  const pt30 = snap.ouSeries.find((p) => p.dayOffset === 30) || snap.ouSeries[1];
  const pt60 = snap.ouSeries.find((p) => p.dayOffset === 60) || snap.ouSeries[2];
  const pt90 = snap.ouSeries.find((p) => p.dayOffset === 90) || snap.ouSeries[snap.ouSeries.length - 1];
  const quantRow = snap.tearsheet.find((r) => r.id === 'quant_terminal') || snap.tearsheet[0];

  if (isVi) {
    const markovBlock = [
      formatUsdRow('Tích Lũy ', `${renderProbabilityBar(probs.ACCUMULATION_CAPITULATION)} ${probs.ACCUMULATION_CAPITULATION.toFixed(0)}%`),
      formatUsdRow('Đầu Sóng ', `${renderProbabilityBar(probs.EARLY_BULL_EXPANSION)} ${probs.EARLY_BULL_EXPANSION.toFixed(0)}%`),
      formatUsdRow('Hưng Phấn', `${renderProbabilityBar(probs.EUPHORIA_PARABOLIC)} ${probs.EUPHORIA_PARABOLIC.toFixed(0)}%`),
      formatUsdRow('Phân Phối', `${renderProbabilityBar(probs.DISTRIBUTION_BEAR)} ${probs.DISTRIBUTION_BEAR.toFixed(0)}%`),
    ].join('\n');

    const ouLines = [
      `Mốc  │ P10     P50     P90`,
      pt30 ? `T+30 │ ${(pt30.p10 / 1000).toFixed(1)}k  ${(pt30.p50 / 1000).toFixed(1)}k  ${(pt30.p90 / 1000).toFixed(1)}k` : '',
      pt60 ? `T+60 │ ${(pt60.p10 / 1000).toFixed(1)}k  ${(pt60.p50 / 1000).toFixed(1)}k  ${(pt60.p90 / 1000).toFixed(1)}k` : '',
      pt90 ? `T+90 │ ${(pt90.p10 / 1000).toFixed(1)}k  ${(pt90.p50 / 1000).toFixed(1)}k  ${(pt90.p90 / 1000).toFixed(1)}k` : '',
    ]
      .filter(Boolean)
      .join('\n');

    return (
      `🔮 <b>RADAR MARKOV 4 TRẠNG THÁI &amp; NÓN OU</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Chế Độ:</b> <b>${reg.labelVi}</b> (<code>${reg.probabilityPct.toFixed(1)}%</code> • Đảo pha ${reg.transitionRiskPct.toFixed(1)}%)\n` +
      `<pre>${markovBlock}</pre>\n` +
      `<b>📈 Nón OU 90D (μ* $${cone.equilibriumPrice.toLocaleString()} • σ ${cone.effectiveVolPct}%):</b>\n` +
      `<pre>${ouLines}</pre>\n` +
      `• <b>Kiểm Chứng Out-of-Sample:</b> Sharpe <code>${quantRow.sharpeRatio}</code> • Sortino <code>${quantRow.sortinoRatio}</code> • MaxDD <code>${quantRow.maxDrawdownPct}%</code> • Brier <code>${quantRow.brierScore}</code>\n\n` +
      `<i>💡 Spot ($${Math.round(live.price).toLocaleString()}) ${live.price < cone.equilibriumPrice ? 'đang chiết khấu dưới' : 'đang cao hơn'} giá cân bằng μ*.</i>`
    );
  }

  const markovBlockEn = [
    formatUsdRow('Accumul. ', `${renderProbabilityBar(probs.ACCUMULATION_CAPITULATION)} ${probs.ACCUMULATION_CAPITULATION.toFixed(0)}%`),
    formatUsdRow('EarlyBull', `${renderProbabilityBar(probs.EARLY_BULL_EXPANSION)} ${probs.EARLY_BULL_EXPANSION.toFixed(0)}%`),
    formatUsdRow('Euphoria ', `${renderProbabilityBar(probs.EUPHORIA_PARABOLIC)} ${probs.EUPHORIA_PARABOLIC.toFixed(0)}%`),
    formatUsdRow('Distrib. ', `${renderProbabilityBar(probs.DISTRIBUTION_BEAR)} ${probs.DISTRIBUTION_BEAR.toFixed(0)}%`),
  ].join('\n');

  const ouLinesEn = [
    `Days │ P10     P50     P90`,
    pt30 ? `T+30 │ ${(pt30.p10 / 1000).toFixed(1)}k  ${(pt30.p50 / 1000).toFixed(1)}k  ${(pt30.p90 / 1000).toFixed(1)}k` : '',
    pt60 ? `T+60 │ ${(pt60.p10 / 1000).toFixed(1)}k  ${(pt60.p50 / 1000).toFixed(1)}k  ${(pt60.p90 / 1000).toFixed(1)}k` : '',
    pt90 ? `T+90 │ ${(pt90.p10 / 1000).toFixed(1)}k  ${(pt90.p50 / 1000).toFixed(1)}k  ${(pt90.p90 / 1000).toFixed(1)}k` : '',
  ]
    .filter(Boolean)
    .join('\n');

  return (
    `🔮 <b>4-STATE MARKOV REGIME &amp; OU CONE</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `• <b>Regime:</b> <b>${reg.labelEn}</b> (<code>${reg.probabilityPct.toFixed(1)}%</code> • Switch Risk ${reg.transitionRiskPct.toFixed(1)}%)\n` +
    `<pre>${markovBlockEn}</pre>\n` +
    `<b>📈 90D OU Cone (μ* $${cone.equilibriumPrice.toLocaleString()} • σ ${cone.effectiveVolPct}%):</b>\n` +
    `<pre>${ouLinesEn}</pre>\n` +
    `• <b>Walk-Forward Tearsheet:</b> Sharpe <code>${quantRow.sharpeRatio}</code> • Sortino <code>${quantRow.sortinoRatio}</code> • MaxDD <code>${quantRow.maxDrawdownPct}%</code> • Brier <code>${quantRow.brierScore}</code>`
  );
}

export async function renderTelegramStressTest(
  env: Env,
  chatId: string,
  live: LiveMarketSnapshot,
  snap: EdgeQuantSnapshot,
  lang: Locale,
  shockPct: number = -30
): Promise<string> {
  const isVi = lang === 'vi';
  const clampedShock = Math.max(-70, Math.min(100, Math.round(shockPct)));
  const shockedSpot = Math.max(5000, Math.round(live.price * (1 + clampedShock / 100)));
  const shockedMvrv = Number((shockedSpot / Math.max(snap.realizedPrice, 1)).toFixed(2));
  const shockedAviv = Number((shockedSpot / Math.max(snap.trueMarketMean, 1)).toFixed(2));
  const shockedModAhr = Number(((shockedSpot / Math.max(1, snap.geom200d)) * (shockedSpot / Math.max(1, snap.fairValue))).toFixed(2));

  const shockedInst = calculateInstitutionalCommandDesk(
    buildDefaultInstitutionalInput({
      spotPrice: shockedSpot,
      realizedPrice: snap.realizedPrice,
      trueMarketMeanPrice: snap.trueMarketMean,
      powerLawFairValue: snap.fairValue,
      sthCostBasis: snap.sth155dVwap,
      mvrv: shockedMvrv,
      avivRatio: shockedAviv,
      annualizedVol: snap.realizedVolPct / 100,
      oiZScore: clampedShock <= -20 ? -1.45 : 0.65,
      deribitSkew25d: clampedShock <= -20 ? -5.8 : 3.2,
    })
  );

  const manual = await getPortfolioSummary(env, chatId, live.price).catch(() => null);
  const holdingsBtc = manual?.totalBtc ?? 0;
  const portfolioAtShockUsd = Math.round(holdingsBtc * shockedSpot);
  const portfolioDrawdownUsd = Math.round(holdingsBtc * (shockedSpot - live.price));

  const floorStatusVi =
    shockedSpot > snap.sma200w
      ? '🟢 Trên Sàn Lớp 1 (200W MA)'
      : shockedSpot > snap.trueMarketMean
        ? '🟡 Giữ trên Lớp 2 (TrueMean)'
        : shockedSpot > snap.realizedPrice
          ? '🟠 Test Lớp 3 (Realized Price)'
          : '🔴 THỦNG SÀN REALIZED PRICE!';

  const floorStatusEn =
    shockedSpot > snap.sma200w
      ? '🟢 Above Layer 1 (200W MA)'
      : shockedSpot > snap.trueMarketMean
        ? '🟡 Holding Layer 2 (TMM)'
        : shockedSpot > snap.realizedPrice
          ? '🟠 Testing Layer 3 (Realized)'
          : '🔴 BELOW REALIZED PRICE!';

  if (isVi) {
    const stressBlock = [
      formatUsdRow('Spot Giả Định', `$${shockedSpot.toLocaleString()}`),
      formatUsdRow('Mod-AHR999', `${shockedModAhr.toFixed(2)}`),
      formatUsdRow('MVRV / AVIV', `${shockedMvrv.toFixed(2)}x / ${shockedAviv.toFixed(2)}x`),
      formatUsdRow('Kelly Mới', `${shockedInst.kellyMultiplier.toFixed(2)}x (${shockedInst.payoffRatio}x)`),
      '──────────────────────────────',
      formatUsdRow('OU P10 (90D)', `$${shockedInst.cone90d.p10.toLocaleString()}`),
      formatUsdRow('OU P50 (90D)', `$${shockedInst.cone90d.p50.toLocaleString()}`),
      formatUsdRow('OU P90 (90D)', `$${shockedInst.cone90d.p90.toLocaleString()}`),
    ].join('\n');

    return (
      `🛡️ <b>MÔ PHỎNG STRESS-TEST ĐUÔI RỦI RO (${clampedShock >= 0 ? '+' : ''}${clampedShock}%)</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Kiểm Định Sàn:</b> ${floorStatusVi}\n` +
      `• <b>Pha Markov Mới:</b> <b>${shockedInst.regimeResult.labelVi}</b> (<code>${shockedInst.regimeResult.probabilityPct.toFixed(1)}%</code>)\n` +
      `<pre>${stressBlock}</pre>\n` +
      (holdingsBtc > 0
        ? `💼 <b>Ví (${holdingsBtc.toFixed(4)} BTC):</b> Còn <code>$${portfolioAtShockUsd.toLocaleString()}</code> (${portfolioDrawdownUsd >= 0 ? '+' : ''}$${portfolioDrawdownUsd.toLocaleString()})\n\n`
        : '') +
      `<i>💡 Chọn nút mức sốc bên dưới hoặc gõ <code>/stress -40</code>.</i>`
    );
  }

  const stressBlockEn = [
    formatUsdRow('Shocked Spot', `$${shockedSpot.toLocaleString()}`),
    formatUsdRow('Mod-AHR999', `${shockedModAhr.toFixed(2)}`),
    formatUsdRow('MVRV / AVIV', `${shockedMvrv.toFixed(2)}x / ${shockedAviv.toFixed(2)}x`),
    formatUsdRow('New Kelly Mult', `${shockedInst.kellyMultiplier.toFixed(2)}x (${shockedInst.payoffRatio}x)`),
    '──────────────────────────────',
    formatUsdRow('OU P10 (90D)', `$${shockedInst.cone90d.p10.toLocaleString()}`),
    formatUsdRow('OU P50 (90D)', `$${shockedInst.cone90d.p50.toLocaleString()}`),
    formatUsdRow('OU P90 (90D)', `$${shockedInst.cone90d.p90.toLocaleString()}`),
  ].join('\n');

  return (
    `🛡️ <b>INSTITUTIONAL STRESS-TEST (${clampedShock >= 0 ? '+' : ''}${clampedShock}%)</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `• <b>Floor Check:</b> ${floorStatusEn}\n` +
    `• <b>New Regime:</b> <b>${shockedInst.regimeResult.labelEn}</b> (<code>${shockedInst.regimeResult.probabilityPct.toFixed(1)}%</code>)\n` +
    `<pre>${stressBlockEn}</pre>\n` +
    (holdingsBtc > 0
      ? `💼 <b>Wallet (${holdingsBtc.toFixed(4)} BTC):</b> <code>$${portfolioAtShockUsd.toLocaleString()}</code> (${portfolioDrawdownUsd >= 0 ? '+' : ''}$${portfolioDrawdownUsd.toLocaleString()})\n\n`
      : '') +
    `<i>💡 Tap shock presets below or type <code>/stress -40</code>.</i>`
  );
}

export async function renderHybridScaleOutPlan(
  env: Env,
  chatId: string,
  live: LiveMarketSnapshot,
  snap: EdgeQuantSnapshot,
  lang: Locale
): Promise<string> {
  const isVi = lang === 'vi';
  const manual = await getPortfolioSummary(env, chatId, live.price).catch(() => null);
  const holdingsBtc = manual?.totalBtc ?? 0;
  const sthTrailingStopUsd = Math.round(snap.sth155dVwap * 1.12);
  const dynamicCostAnchor = Math.round(0.5 * snap.realizedPrice + 0.5 * snap.trueMarketMean);
  // SSOT parity with Web scaleOutAndDesk.ts: trigger prices anchor directly to Realized Price * MVRV target
  const t1Price = Math.round(snap.realizedPrice * 1.85);
  const t2Price = Math.round(snap.realizedPrice * 2.15);
  const t3Price = Math.round(snap.realizedPrice * 2.35);
  const t4Price = Math.round(snap.realizedPrice * 2.65);

  const shortTag = (thresholdMvrv: number, isTrailing: boolean) => {
    if (snap.mvrv >= thresholdMvrv) {
      return isTrailing ? 'NẠP ĐẠN' : 'BÁN';
    }
    return 'Chờ';
  };

  if (isVi) {
    const ladderBlock = [
      `Tầng │ Bán │ MVRV  │ Mục Tiêu`,
      `──────────────────────────────`,
      `T1   │ 15% │ 1.85x │ $${t1Price.toLocaleString()}`,
      `T2   │ 25% │ 2.15x │ $${t2Price.toLocaleString()}`,
      `T3*  │ 25% │ 2.35x │ $${t3Price.toLocaleString()}`,
      `T4*  │ 20% │ 2.65x │ $${t4Price.toLocaleString()}`,
      `T5   │ 15% │ HODL  │ Ví Lạnh`,
    ].join('\n');

    return (
      `🎯 <b>THANG CHỐT LỜI LAI (HYBRID SCALE-OUT)</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Hiện tại:</b> MVRV <code>${snap.mvrv.toFixed(2)}x</code> | AVIV <code>${snap.avivRatio.toFixed(2)}x</code> | Anchor <code>$${dynamicCostAnchor.toLocaleString()}</code>\n` +
      `• <b>Chặn STH 155D (+12%):</b> <code>$${sthTrailingStopUsd.toLocaleString()}</code> (Gốc $${snap.sth155dVwap.toLocaleString()})\n` +
      `<pre>${ladderBlock}</pre>\n` +
      `• <b>T1–T2 (Limit):</b> ${shortTag(1.85, false)} / ${shortTag(2.15, false)} — Khóa vốn chủ động\n` +
      `• <b>T3–T4 (*Trailing):</b> ${shortTag(2.35, true)} / ${shortTag(2.65, true)} — Gồng sóng Parabol (-10%/-14%)\n` +
      (holdingsBtc > 0
        ? `• <b>Dự trữ HODL 15%:</b> ~<code>${(holdingsBtc * 0.15).toFixed(4)} BTC</code>\n`
        : '') +
      `\n<i>💡 Đồng bộ 1:1 với tab Danh Mục trên Web Terminal.</i>`
    );
  }

  const ladderBlockEn = [
    `Tier │ Sell│ MVRV  │ Target`,
    `──────────────────────────────`,
    `T1   │ 15% │ 1.85x │ $${t1Price.toLocaleString()}`,
    `T2   │ 25% │ 2.15x │ $${t2Price.toLocaleString()}`,
    `T3*  │ 25% │ 2.35x │ $${t3Price.toLocaleString()}`,
    `T4*  │ 20% │ 2.65x │ $${t4Price.toLocaleString()}`,
    `T5   │ 15% │ HODL  │ ColdVault`,
  ].join('\n');

  return (
    `🎯 <b>HYBRID SCALE-OUT &amp; TRAILING STOP</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `• <b>Status:</b> MVRV <code>${snap.mvrv.toFixed(2)}x</code> | AVIV <code>${snap.avivRatio.toFixed(2)}x</code> | Anchor <code>$${dynamicCostAnchor.toLocaleString()}</code>\n` +
    `• <b>STH 155D Floor (+12%):</b> <code>$${sthTrailingStopUsd.toLocaleString()}</code>\n` +
    `<pre>${ladderBlockEn}</pre>\n` +
    `• <b>T1–T2 (Limit):</b> Active capital lock (${shortTag(1.85, false)} / ${shortTag(2.15, false)})\n` +
    `• <b>T3–T4 (*Trailing):</b> Armed on -10%/-14% MVRV pullback\n` +
    (holdingsBtc > 0
      ? `• <b>15% Forever HODL:</b> ~<code>${(holdingsBtc * 0.15).toFixed(4)} BTC</code>`
      : '')
  );
}

export async function renderMacroAndOptions(
  live: LiveMarketSnapshot,
  snap: EdgeQuantSnapshot,
  lang: Locale,
  fredApiKey?: string
): Promise<string> {
  const isVi = lang === 'vi';
  // Run FRED first (<=4 sockets), then Deribit (2) + Free Brief (3) sequentially to stay strictly inside Cloudflare's 6-socket cap
  const fred = await fetchLiveFredMacroSeries(fredApiKey);
  const deribit = await fetchLiveDeribitOptionsSurface(live.price);
  const freeBrief = await fetchFreeOnchainAndLiquidationBrief(live.price);

  const m2Sign = fred.usM2YoYPct >= 0 ? '+' : '';
  const skewSign = deribit.putCall25DeltaSkewPct >= 0 ? '+' : '';
  const dxySign = fred.dxy30dChangePct >= 0 ? '+' : '';
  const nfText =
    freeBrief.exchangeNetflowBtc !== null
      ? `${freeBrief.exchangeNetflowBtc >= 0 ? '+' : ''}${Math.round(freeBrief.exchangeNetflowBtc).toLocaleString()} BTC/d`
      : 'N/A';
  const soprText = freeBrief.sopr !== null ? freeBrief.sopr.toFixed(4) : 'N/A';
  const offExText =
    freeBrief.offExchangeSupplyPct !== null ? `${freeBrief.offExchangeSupplyPct.toFixed(2)}%` : 'N/A';
  const liqWindowSuffix = freeBrief.windowHours ? ` ~${freeBrief.windowHours}h` : '';
  const liqText =
    freeBrief.totalLiq24hUsd > 0
      ? `$${(freeBrief.totalLiq24hUsd / 1e6).toFixed(2)}M (L $${Math.round(freeBrief.longLiq24hUsd / 1e3)}K / S $${Math.round(freeBrief.shortLiq24hUsd / 1e3)}K)`
      : 'N/A';

  if (isVi) {
    const macroBlock = [
      formatUsdRow('US M2 (YoY)', `$${fred.usM2Billions.toLocaleString()}B (${m2Sign}${fred.usM2YoYPct.toFixed(1)}%)`),
      formatUsdRow('Fed WALCL', `$${fred.fedWalclTrillions.toFixed(2)}T`),
      formatUsdRow('BroadUSD/10Y', `${fred.dxyBroadIndex.toFixed(1)} (${dxySign}${fred.dxy30dChangePct.toFixed(1)}%) | ${fred.us10yYieldPct.toFixed(2)}%`),
      '──────────────────────────────',
      formatUsdRow('DVOL / ATM IV', `${deribit.dvolIndex.toFixed(1)}% / ${deribit.avgAtmIvPct.toFixed(1)}%`),
      formatUsdRow('25Δ Skew', `${skewSign}${deribit.putCall25DeltaSkewPct.toFixed(2)}%`),
      formatUsdRow('Max Pain', `$${deribit.maxPainStrikeUsd.toLocaleString()}`),
      formatUsdRow('Options OI', `$${(deribit.totalOpenInterestUsd / 1e9).toFixed(2)}B (P/C ${deribit.putCallOiRatio.toFixed(2)})`),
      '──────────────────────────────',
      formatUsdRow('Exch Netflow', nfText),
      formatUsdRow('SOPR / Off-Ex', `${soprText} | ${offExText}`),
      formatUsdRow(`OKX Liq${liqWindowSuffix}`, liqText),
    ].join('\n');

    return (
      `🌍 <b>VĨ MÔ THANH KHOẢN FRED &amp; DERIBIT OPTIONS</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Nguồn:</b> <code>${fred.source}</code> • <b>Hợp đồng:</b> <code>${deribit.totalContracts.toLocaleString()}</code>\n` +
      `• <b>Tâm lý Options:</b> ${deribit.putCall25DeltaSkewPct > 0 ? 'Phòng vệ Put (Put IV > Call IV)' : 'Thiên Call Bullish (Call IV ≥ Put IV)'}\n` +
      `<pre>${macroBlock}</pre>\n` +
      `• <b>FX Việt Nam:</b> P2P <code>${live.p2pUsdtVnd.toLocaleString('vi-VN')} ₫</code> (${live.p2pPremiumPercent >= 0 ? '+' : ''}${live.p2pPremiumPercent}%) • <b>Markov:</b> ${snap.institutional.regimeResult.labelVi}`
    );
  }

  const macroBlockEn = [
    formatUsdRow('US M2 (YoY)', `$${fred.usM2Billions.toLocaleString()}B (${m2Sign}${fred.usM2YoYPct.toFixed(1)}%)`),
    formatUsdRow('Fed WALCL', `$${fred.fedWalclTrillions.toFixed(2)}T`),
    formatUsdRow('BroadUSD/10Y', `${fred.dxyBroadIndex.toFixed(1)} (${dxySign}${fred.dxy30dChangePct.toFixed(1)}%) | ${fred.us10yYieldPct.toFixed(2)}%`),
    '──────────────────────────────',
    formatUsdRow('DVOL / ATM IV', `${deribit.dvolIndex.toFixed(1)}% / ${deribit.avgAtmIvPct.toFixed(1)}%`),
    formatUsdRow('25Δ Skew', `${skewSign}${deribit.putCall25DeltaSkewPct.toFixed(2)}%`),
    formatUsdRow('Max Pain', `$${deribit.maxPainStrikeUsd.toLocaleString()}`),
    formatUsdRow('Options OI', `$${(deribit.totalOpenInterestUsd / 1e9).toFixed(2)}B (P/C ${deribit.putCallOiRatio.toFixed(2)})`),
    '──────────────────────────────',
    formatUsdRow('Exch Netflow', nfText),
    formatUsdRow('SOPR / Off-Ex', `${soprText} | ${offExText}`),
    formatUsdRow(`OKX Liq${liqWindowSuffix}`, liqText),
  ].join('\n');

  return (
    `🌍 <b>FRED MACRO LIQUIDITY &amp; DERIBIT OPTIONS</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `• <b>Feed:</b> <code>${fred.source}</code> • <b>Contracts:</b> <code>${deribit.totalContracts.toLocaleString()}</code>\n` +
    `• <b>Options Skew:</b> ${deribit.putCall25DeltaSkewPct > 0 ? 'Put-skewed defensive (Put IV > Call IV)' : 'Call-skewed bullish (Call IV >= Put IV)'}\n` +
    `<pre>${macroBlockEn}</pre>\n` +
    `• <b>Vietnam FX:</b> P2P <code>${live.p2pUsdtVnd.toLocaleString('vi-VN')} ₫</code> (${live.p2pPremiumPercent >= 0 ? '+' : ''}${live.p2pPremiumPercent}%) • <b>Regime:</b> ${snap.institutional.regimeResult.labelEn}`
  );
}

export async function dispatchTelegramAiReply(
  botToken: string,
  chatId: string,
  env: Env,
  question: string,
  lang: Locale
): Promise<Response> {
  const live = await getLiveMarketSnapshot();
  const snap = buildEdgeQuantSnapshot(live, false);
  const aiRes = await runTelegramQuantAiQuestion(
    env.AI,
    question,
    lang,
    buildTelegramAiTelemetry(live, snap)
  );
  const escapedAi = aiRes.text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const header = `🤖 <b>Atoryn AI Copilot</b> (<code>${aiRes.model}</code>)\n━━━━━━━━━━━━━━━━━━\n\n`;
  await sendTelegramMessage(
    botToken,
    chatId,
    `${header}${escapedAi}`,
    getInlineDashboardKeyboard(lang)
  );
  return new Response('OK', { status: 200 });
}

export function renderLiveBearTrapAlert(
  live: LiveMarketSnapshot,
  snap: EdgeQuantSnapshot,
  lang: Locale
) {
  const isVi = lang === 'vi';
  const reg = snap.institutional.regimeResult;
  const kelly = snap.institutional.kellyMultiplier;
  const fundingPct = `${live.fundingRate >= 0 ? '+' : ''}${(live.fundingRate * 100).toFixed(4)}%`;
  const chgSign = live.priceChange24h >= 0 ? '+' : '';

  const alertBlock = [
    formatUsdRow('Spot BTC', `$${Math.round(live.price).toLocaleString()} (${chgSign}${live.priceChange24h.toFixed(1)}%)`),
    formatUsdRow('Hợp Lưu', `${snap.conf.scoreExact.toFixed(1)}/100 → ${snap.conf.multiplier.toFixed(2)}x`),
    formatUsdRow('Kelly Vol', `${kelly.toFixed(2)}x`),
    formatUsdRow('Mod-AHR999', `${snap.modAhr999.toFixed(2)} (${snap.legacyAhr999.toFixed(2)})`),
    formatUsdRow('MVRV / AVIV', `${snap.mvrv.toFixed(2)}x / ${snap.avivRatio.toFixed(2)}x`),
    formatUsdRow('Funding 8h', fundingPct),
  ].join('\n');

  const text = isVi
    ? `🚨 <b>CẢNH BÁO RŨ BỎ ĐÒN BẨY (LIVE TELEMETRY)</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Markov:</b> <b>${reg.labelVi}</b> (<code>${reg.probabilityPct.toFixed(1)}%</code>)\n` +
      `• <b>Tâm lý F&amp;G:</b> <code>${live.fearGreed.value}/100</code> (${live.fearGreed.labelVi})\n` +
      `<pre>${alertBlock}</pre>`
    : `🚨 <b>LIVE LIQUIDATION FLUSH ALERT</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Markov:</b> <b>${reg.labelEn}</b> (<code>${reg.probabilityPct.toFixed(1)}%</code>)\n` +
      `• <b>Fear &amp; Greed:</b> <code>${live.fearGreed.value}/100</code> (${live.fearGreed.labelEn})\n` +
      `<pre>${alertBlock}</pre>`;

  const markup = {
    inline_keyboard: [
      [
        {
          text: isVi ? '🛡️ Stress -30%' : '🛡️ Stress -30%',
          callback_data: 'cb:stress',
        },
        {
          text: isVi ? '📊 Điểm DCA' : '📊 Kelly DCA',
          callback_data: 'cb:score',
        },
        {
          text: isVi ? '🔄 Tổng Quan' : '🔄 Overview',
          callback_data: 'cb:menu',
        },
      ],
    ],
  };
  return { text, markup };
}

// ==============================================================================
// 6. TELEGRAM WEBHOOK & CALLBACK QUERY ROUTER
// ==============================================================================
