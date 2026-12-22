import type { PortfolioTransaction } from '../../types';
import { CANONICAL_P2P_FX_BENCHMARKS } from './sharedCoreMath';

export interface ExitScaleOutTrancheInput {
  percentage: number;
  mvrvTarget: number;
  mayerTarget: number;
  triggerPrice: number;
  status?: string;
  descriptionVi?: string;
  descriptionEn?: string;
}

export type ExitPresetType = 'my_portfolio' | 'demo_10m' | 'demo_100m' | 'demo_1btc';
export type ExitStageFilter = 'all' | 'profit_tranches' | 'cold_custody';
export type StorageFilterType = 'all' | 'binance_spot' | 'binance_earn' | 'cold_wallet';
export type ResearchTabId = 'liquidity_etf' | 'backtest_ledger' | 'news_feed';

export interface UnifiedExitRung {
  id: string;
  trancheNumber: number;
  kind: 'sell' | 'hold';
  stageBadgeVi: string;
  stageBadgeEn: string;
  modeBadgeVi?: string;
  modeBadgeEn?: string;
  titleVi: string;
  titleEn: string;
  triggerLabelVi: string;
  triggerLabelEn: string;
  mvrvTarget: number | null;
  mayerTarget: number | null;
  targetPriceUsd: number | null;
  trailingStopPriceUsd?: number | null;
  distanceFromLivePct: number | null;
  allocationPct: number;
  btcAmount: number;
  satsAmount: number;
  cashOutUsd: number;
  cashOutVnd: number;
  status: 'reached' | 'armed' | 'cold_hold';
  hybridStatus?: 'WAITING' | 'ARMED_TRAILING' | 'TRIGGERED' | 'COLD_HOLD';
  statusLabelVi?: string;
  statusLabelEn?: string;
  descriptionVi: string;
  descriptionEn: string;
}

export interface UnifiedExitPlanSummary {
  preset: ExitPresetType;
  filter: ExitStageFilter;
  p2pRate: number;
  activeBtc: number;
  activeSats: number;
  activeAvgBuyPriceUsd: number;
  initialCapitalUsd: number;
  initialCapitalVnd: number;
  totalCashOutUsd: number;
  totalCashOutVnd: number;
  weightedAvgExitUsd: number;
  netProfitUsd: number;
  roiPct: number;
  coldBagBtc: number;
  coldBagSats: number;
  allRungs: UnifiedExitRung[];
  visibleRungs: UnifiedExitRung[];
}

export interface ResearchTabMeta {
  id: ResearchTabId;
  labelVi: string;
  labelEn: string;
}

export const RESEARCH_TABS: readonly ResearchTabMeta[] = [
  {
    id: 'liquidity_etf',
    labelVi: 'Thanh Khoản & Dòng Tiền ETF',
    labelEn: 'Liquidity & ETF Flows',
  },
  {
    id: 'backtest_ledger',
    labelVi: 'Kiểm Chứng & Sổ Dự Báo',
    labelEn: 'Backtest & Forecast Ledger',
  },
  {
    id: 'news_feed',
    labelVi: 'Băng Tin Vĩ Mô Live',
    labelEn: 'Macro News Feed',
  },
] as const;

export const INITIAL_VISITED_RESEARCH_TABS: Record<ResearchTabId, boolean> = {
  liquidity_etf: true,
  backtest_ledger: false,
  news_feed: false,
};

/**
 * Resolves USD/VND P2P rate strictly from the SSOT store metric with canonical benchmark fallback.
 */
export function resolveSsotVndRate(
  ssotP2pRate?: number | null,
  fallbackRate: number = CANONICAL_P2P_FX_BENCHMARKS.p2pUsdtVndRate
): number {
  if (typeof ssotP2pRate === 'number' && Number.isFinite(ssotP2pRate) && ssotP2pRate > 0) {
    return ssotP2pRate;
  }
  return fallbackRate;
}

/**
 * Converts USD value to rounded integer VND using the resolved SSOT FX rate.
 */
export function convertUsdToVndSsot(usdAmount: number, ssotP2pRate?: number | null): number {
  if (!Number.isFinite(usdAmount)) return 0;
  const rate = resolveSsotVndRate(ssotP2pRate);
  return Math.round(usdAmount * rate);
}

/**
 * Filters local portfolio ledger entries by storage location.
 */
export function filterPortfolioTransactions(
  transactions: PortfolioTransaction[],
  filter: StorageFilterType
): PortfolioTransaction[] {
  if (filter === 'all') return transactions;
  return transactions.filter((tr) => (tr.storageLocation || 'binance_spot') === filter);
}

export interface BuildUnifiedExitPlanInput {
  realTotalBtc: number;
  realAvgBuyPriceUsd: number;
  livePriceUsd: number;
  realizedPriceUsd: number;
  trueMarketMeanUsd?: number;
  sthRealizedPriceUsd?: number;
  high30dPriceUsd?: number;
  peak30dMvrv?: number;
  mvrvRatio?: number;
  avivZScore2Y?: number;
  bearishDivergenceScore?: number;
  ssotP2pRate?: number | null;
  quantScaleOutPlan?: ExitScaleOutTrancheInput[];
  preset?: ExitPresetType;
  filter?: ExitStageFilter;
}

/**
 * Consolidates ExitLadderStrategy + Hybrid Scale-Out Plan into one SSOT 5-stage exit framework:
 * Tiers 1-2 use Fixed Limit rules; Tiers 3-4 use On-Chain Trailing Stop (STH 155D VWAP & Peak 30D MVRV),
 * preserving 15% forever in hardware cold storage.
 */
export function buildUnifiedExitPlan(input: BuildUnifiedExitPlanInput): UnifiedExitPlanSummary {
  const {
    realTotalBtc,
    realAvgBuyPriceUsd,
    livePriceUsd,
    realizedPriceUsd,
    trueMarketMeanUsd,
    sthRealizedPriceUsd,
    high30dPriceUsd,
    peak30dMvrv: peak30dMvrvInput,
    mvrvRatio: mvrvRatioInput,
    avivZScore2Y = 0,
    bearishDivergenceScore = 0,
    ssotP2pRate,
    quantScaleOutPlan = [],
    preset = 'my_portfolio',
    filter = 'all',
  } = input;

  const p2pRate = resolveSsotVndRate(ssotP2pRate);
  if (preset === 'my_portfolio' && ![realTotalBtc,realAvgBuyPriceUsd,livePriceUsd,realizedPriceUsd]
    .every(n => Number.isFinite(n) && n > 0)) {
    return {
      preset, filter, p2pRate, activeBtc: 0, activeSats: 0, activeAvgBuyPriceUsd: 0,
      initialCapitalUsd: 0, initialCapitalVnd: 0, totalCashOutUsd: 0, totalCashOutVnd: 0,
      weightedAvgExitUsd: 0, netProfitUsd: 0, roiPct: 0, coldBagBtc: 0, coldBagSats: 0,
      allRungs: [], visibleRungs: [],
    };
  }
  const safeLivePrice = livePriceUsd > 0 ? livePriceUsd : 75925;
  const safeRealized = realizedPriceUsd > 1000 ? realizedPriceUsd : 53950;
  const safeTmm =
    trueMarketMeanUsd && trueMarketMeanUsd > safeRealized
      ? trueMarketMeanUsd
      : Math.round(safeRealized * 1.198);
  const safeSth =
    sthRealizedPriceUsd && sthRealizedPriceUsd > 10000
      ? sthRealizedPriceUsd
      : Math.round(0.35 * safeRealized + 0.65 * safeLivePrice);
  const safeHigh30d =
    high30dPriceUsd && high30dPriceUsd >= safeLivePrice
      ? high30dPriceUsd
      : Math.round(safeLivePrice * 1.04);
  const currentMvrv =
    mvrvRatioInput && mvrvRatioInput > 0 ? mvrvRatioInput : safeLivePrice / safeRealized;
  const peak30dMvrv = Math.max(
    currentMvrv,
    peak30dMvrvInput && peak30dMvrvInput > 0 ? peak30dMvrvInput : safeHigh30d / safeRealized
  );
  const mvrvDrawdownFromPeak =
    peak30dMvrv > 0 ? (peak30dMvrv - currentMvrv) / peak30dMvrv : 0;

  let activeBtc = realTotalBtc > 0 ? realTotalBtc : 0;
  let activeAvgBuyPriceUsd = realAvgBuyPriceUsd > 0 ? realAvgBuyPriceUsd : safeLivePrice;

  if (preset === 'demo_10m') {
    activeAvgBuyPriceUsd = 80000;
    activeBtc = 10_000_000 / p2pRate / activeAvgBuyPriceUsd;
  } else if (preset === 'demo_100m') {
    activeAvgBuyPriceUsd = 80000;
    activeBtc = 100_000_000 / p2pRate / activeAvgBuyPriceUsd;
  } else if (preset === 'demo_1btc') {
    activeAvgBuyPriceUsd = 75000;
    activeBtc = 1.0;
  }

  const activeSats = Math.round(activeBtc * 100_000_000);
  const initialCapitalUsd = activeBtc * activeAvgBuyPriceUsd;
  const initialCapitalVnd = convertUsdToVndSsot(initialCapitalUsd, p2pRate);

  const canonicalSpecs = [
    {
      trancheNumber: 1,
      percentage: 15,
      mvrvTarget: 1.85,
      mayerTarget: 1.37,
      isTrailing: false,
      badgeVi: 'Tầng 1 • MVRV 1.85x',
      badgeEn: 'Tier 1 • MVRV 1.85x',
      modeBadgeVi: '[Chốt Lời Cố Định - Khóa Vốn]',
      modeBadgeEn: '[Fixed Limit - Capital Lock]',
      titleVi: 'Giảm Nhiệt Vốn Ban Đầu (15%)',
      titleEn: 'Initial Capital De-Risking (15%)',
      triggerLabelVi: 'MVRV chạm 1.85x • AVIV Z ≥ +1.5σ (Bán Limit chủ động)',
      triggerLabelEn: 'MVRV hits 1.85x • AVIV Z ≥ +1.5σ (Fixed Limit)',
    },
    {
      trancheNumber: 2,
      percentage: 25,
      mvrvTarget: 2.15,
      mayerTarget: 1.58,
      isTrailing: false,
      badgeVi: 'Tầng 2 • MVRV 2.15x',
      badgeEn: 'Tier 2 • MVRV 2.15x',
      modeBadgeVi: '[Chốt Lời Cố Định - Khóa Vốn]',
      modeBadgeEn: '[Fixed Limit - Capital Lock]',
      titleVi: 'Phân Phối Chu Kỳ Tổ Chức (25%)',
      titleEn: 'Institutional Cycle Distribution (25%)',
      triggerLabelVi: 'MVRV chạm 2.15x • Hoặc Phân kỳ Vĩ mô/ETF ≥ 75đ',
      triggerLabelEn: 'MVRV hits 2.15x • Or Macro/ETF Divergence ≥ 75',
    },
    {
      trancheNumber: 3,
      percentage: 25,
      mvrvTarget: 2.35,
      mayerTarget: 1.75,
      isTrailing: true,
      badgeVi: 'Tầng 3 • MVRV 2.35x',
      badgeEn: 'Tier 3 • MVRV 2.35x',
      modeBadgeVi: '[Trailing Stop Động theo STH 155D VWAP - Chống Bán Non]',
      modeBadgeEn: '[Dynamic Trailing Stop via STH 155D VWAP - Anti Early Exit]',
      titleVi: 'Hưng Phấn Bán Lẻ Cao Độ (Gồng Sóng Parabol • 25%)',
      titleEn: 'Peak Retail Euphoria (Parabolic Wave • 25%)',
      triggerLabelVi: 'Nạp đạn MVRV ≥ 2.35x • Bán khi MVRV -10% từ đỉnh hoặc gãy STH Trailing Stop',
      triggerLabelEn: 'Arm at MVRV ≥ 2.35x • Trigger on -10% MVRV drawdown or STH Trailing Stop break',
    },
    {
      trancheNumber: 4,
      percentage: 20,
      mvrvTarget: 2.65,
      mayerTarget: 2.00,
      isTrailing: true,
      badgeVi: 'Tầng 4 • MVRV 2.65x',
      badgeEn: 'Tier 4 • MVRV 2.65x',
      modeBadgeVi: '[Trailing Stop Động theo STH 155D VWAP - Chống Bán Non]',
      modeBadgeEn: '[Dynamic Trailing Stop via STH 155D VWAP - Anti Early Exit]',
      titleVi: 'Đỉnh Bong Bóng Siêu Chu Kỳ (Trailing Stop • 20%)',
      titleEn: 'Supercycle Blow-Off Top (Trailing Stop • 20%)',
      triggerLabelVi: 'Nạp đạn MVRV ≥ 2.65x • Gồng vô cực tới khi MVRV -14% hoặc gãy STH 155D VWAP',
      triggerLabelEn: 'Arm at MVRV ≥ 2.65x • Ride wave until -14% MVRV drawdown or STH 155D VWAP break',
    },
  ];

  const defaultCostAnchor = Math.round(0.5 * safeRealized + 0.5 * safeTmm);

  const sellRungs: UnifiedExitRung[] = canonicalSpecs.map((spec, idx) => {
    const ssot = quantScaleOutPlan[idx];
    const pct = ssot?.percentage ?? spec.percentage;
    const mvrvTarget = ssot?.mvrvTarget ?? spec.mvrvTarget;
    const mayerTarget = ssot?.mayerTarget ?? spec.mayerTarget;
    const targetPriceUsd =
      ssot && ssot.triggerPrice > 0 ? ssot.triggerPrice : Math.round(defaultCostAnchor * mvrvTarget);

    let trailingStopPriceUsd: number | null = null;
    let hybridStatus: 'WAITING' | 'ARMED_TRAILING' | 'TRIGGERED' = 'WAITING';

    if (spec.isTrailing) {
      const sthFactor = spec.trancheNumber === 3 ? 1.12 : 1.08;
      const highFactor = spec.trancheNumber === 3 ? 0.90 : 0.86;
      const drawdownThreshold = spec.trancheNumber === 3 ? 0.10 : 0.14;
      trailingStopPriceUsd = Math.round(Math.max(safeSth * sthFactor, safeHigh30d * highFactor));
      const armed = peak30dMvrv >= mvrvTarget || ssot?.status === 'ARMED_TRAILING' || ssot?.status === 'TRIGGERED';
      const triggered =
        armed &&
        (mvrvDrawdownFromPeak >= drawdownThreshold ||
          safeLivePrice < trailingStopPriceUsd ||
          ssot?.status === 'TRIGGERED');
      hybridStatus = triggered ? 'TRIGGERED' : armed ? 'ARMED_TRAILING' : 'WAITING';
    } else if (spec.trancheNumber === 1) {
      const triggered =
        currentMvrv >= mvrvTarget ||
        avivZScore2Y >= 1.5 ||
        safeLivePrice >= targetPriceUsd ||
        ssot?.status === 'TRIGGERED';
      hybridStatus = triggered ? 'TRIGGERED' : 'WAITING';
    } else {
      const triggered =
        currentMvrv >= mvrvTarget ||
        bearishDivergenceScore >= 75 ||
        safeLivePrice >= targetPriceUsd ||
        ssot?.status === 'TRIGGERED';
      hybridStatus = triggered ? 'TRIGGERED' : 'WAITING';
    }

    const statusLabelVi =
      hybridStatus === 'TRIGGERED'
        ? 'TRIGGERED — BÁN KHỚP LỆNH'
        : hybridStatus === 'ARMED_TRAILING'
          ? 'ĐÃ NẠP ĐẠN — ĐANG GỒNG SÓNG (ARMED)'
          : 'Chờ kích hoạt';
    const statusLabelEn =
      hybridStatus === 'TRIGGERED'
        ? 'TRIGGERED — EXECUTE SELL'
        : hybridStatus === 'ARMED_TRAILING'
          ? 'ARMED — RIDING WAVE'
          : 'Waiting';

    const btcAmount = activeBtc * (pct / 100);
    const satsAmount = Math.round(btcAmount * 100_000_000);
    const cashOutUsd = btcAmount * targetPriceUsd;
    const cashOutVnd = convertUsdToVndSsot(cashOutUsd, p2pRate);
    const distanceFromLivePct = ((targetPriceUsd - safeLivePrice) / safeLivePrice) * 100;
    const status = hybridStatus === 'TRIGGERED' ? 'reached' : 'armed';

    return {
      id: `rung-${spec.trancheNumber}`,
      trancheNumber: spec.trancheNumber,
      kind: 'sell',
      stageBadgeVi: ssot
        ? `Tầng ${spec.trancheNumber} • MVRV ${mvrvTarget.toFixed(2)}x`
        : spec.badgeVi,
      stageBadgeEn: ssot
        ? `Tier ${spec.trancheNumber} • MVRV ${mvrvTarget.toFixed(2)}x`
        : spec.badgeEn,
      modeBadgeVi: spec.modeBadgeVi,
      modeBadgeEn: spec.modeBadgeEn,
      titleVi: spec.titleVi,
      titleEn: spec.titleEn,
      triggerLabelVi: spec.triggerLabelVi,
      triggerLabelEn: spec.triggerLabelEn,
      mvrvTarget,
      mayerTarget,
      targetPriceUsd,
      trailingStopPriceUsd,
      distanceFromLivePct,
      allocationPct: pct,
      btcAmount,
      satsAmount,
      cashOutUsd,
      cashOutVnd,
      status,
      hybridStatus,
      statusLabelVi,
      statusLabelEn,
      descriptionVi:
        ssot?.descriptionVi ||
        (trailingStopPriceUsd
          ? `Nạp đạn ${pct}% (${satsAmount.toLocaleString('en-US')} sats) khi MVRV chạm ${mvrvTarget.toFixed(2)}x ($${targetPriceUsd.toLocaleString('en-US')}). Trailing Stop STH: $${trailingStopPriceUsd.toLocaleString('en-US')}.`
          : `Chốt cố định ${pct}% vị thế (${satsAmount.toLocaleString('en-US')} sats) tại $${targetPriceUsd.toLocaleString('en-US')} (MVRV ${mvrvTarget.toFixed(2)}x).`),
      descriptionEn:
        ssot?.descriptionEn ||
        (trailingStopPriceUsd
          ? `Arm trailing stop on ${pct}% (${satsAmount.toLocaleString('en-US')} sats) at MVRV ${mvrvTarget.toFixed(2)}x ($${targetPriceUsd.toLocaleString('en-US')}). STH Trailing Stop: $${trailingStopPriceUsd.toLocaleString('en-US')}.`
          : `Fixed limit sell ${pct}% (${satsAmount.toLocaleString('en-US')} sats) at $${targetPriceUsd.toLocaleString('en-US')} (MVRV ${mvrvTarget.toFixed(2)}x).`),
    };
  });

  const soldPctSum = sellRungs.reduce((sum, r) => sum + r.allocationPct, 0);
  const coldHoldPct = Math.max(0, 100 - soldPctSum);
  const coldBagBtc = activeBtc * (coldHoldPct / 100);
  const coldBagSats = Math.round(coldBagBtc * 100_000_000);

  const coldHoldRung: UnifiedExitRung = {
    id: 'rung-cold-bag',
    trancheNumber: 5,
    kind: 'hold',
    stageBadgeVi: 'Tầng 5 • Ví Lạnh Vĩnh Viễn',
    stageBadgeEn: 'Tier 5 • Cold Custody Bag',
    modeBadgeVi: '[Dự Trữ Chiến Lược Xuyên Chu Kỳ]',
    modeBadgeEn: '[Generational Strategic Cold Reserve]',
    titleVi: 'Bảo Chứng Tài Sản Xuyên Chu Kỳ',
    titleEn: 'Generational Cold Storage Hold',
    triggerLabelVi: 'Không bán • Lưu ký Coldcard / Trezor',
    triggerLabelEn: 'Never sell • Hardware self-custody',
    mvrvTarget: null,
    mayerTarget: null,
    targetPriceUsd: null,
    trailingStopPriceUsd: null,
    distanceFromLivePct: null,
    allocationPct: coldHoldPct,
    btcAmount: coldBagBtc,
    satsAmount: coldBagSats,
    cashOutUsd: 0,
    cashOutVnd: 0,
    status: 'cold_hold',
    hybridStatus: 'COLD_HOLD',
    statusLabelVi: 'HODL Vĩnh Viễn',
    statusLabelEn: 'Permanent HODL',
    descriptionVi: `Giữ nguyên ${coldHoldPct}% vị thế (${coldBagSats.toLocaleString('en-US')} sats) trong ví lạnh cá nhân làm lõi tài sản xuyên chu kỳ.`,
    descriptionEn: `Retain ${coldHoldPct}% (${coldBagSats.toLocaleString('en-US')} sats) permanently in hardware cold custody across market cycles.`,
  };

  const allRungs = [...sellRungs, coldHoldRung];
  const visibleRungs =
    filter === 'profit_tranches'
      ? sellRungs
      : filter === 'cold_custody'
      ? [coldHoldRung]
      : allRungs;

  const totalCashOutUsd = sellRungs.reduce((sum, r) => sum + r.cashOutUsd, 0);
  const totalCashOutVnd = convertUsdToVndSsot(totalCashOutUsd, p2pRate);
  const totalSoldBtc = sellRungs.reduce((sum, r) => sum + r.btcAmount, 0);
  const weightedAvgExitUsd = totalSoldBtc > 0 ? Math.round(totalCashOutUsd / totalSoldBtc) : 0;
  const netProfitUsd = totalCashOutUsd - initialCapitalUsd;
  const roiPct = initialCapitalUsd > 0 ? (netProfitUsd / initialCapitalUsd) * 100 : 0;

  return {
    preset,
    filter,
    p2pRate,
    activeBtc,
    activeSats,
    activeAvgBuyPriceUsd,
    initialCapitalUsd,
    initialCapitalVnd,
    totalCashOutUsd,
    totalCashOutVnd,
    weightedAvgExitUsd,
    netProfitUsd,
    roiPct,
    coldBagBtc,
    coldBagSats,
    allRungs,
    visibleRungs,
  };
}

export interface ReconciledPortfolioPosition {
  unpricedBtc: number;
  hasBinanceData: boolean;
  exchangeBtc: number;
  coldWalletBtc: number;
  totalBtc: number;
  totalSats: number;
  avgBuyPriceUsd: number;
  totalInvestedUsd: number;
  dryPowderUsd: number;
}

/**
 * Reconciles live exchange holdings with off-exchange cold-wallet entries in the local spot ledger
 * so manual hardware custody purchases reflect in portfolio totals without double-counting exchange balances.
 */
export function reconcileCombinedPortfolioPosition(params: {
  binancePortfolio: {
    connected?: boolean;
    source?: string;
    wallets?: { totalBtc?: number; totalDryPowderUsd?: number };
    costBasis?: { avgBuyPrice?: number; totalInvestedUsd?: number };
  } | null | undefined;
  manualSummary: {
    totalBtc: number;
    averageBuyPriceUsd: number;
    totalInvestedUsd: number;
  };
  transactions: PortfolioTransaction[];
  manualDryPowderUsd: number;
}): ReconciledPortfolioPosition {
  const bp = params.binancePortfolio;
  const hasBinanceData = bp?.connected === true || bp?.source === 'api_live';

  if (!hasBinanceData) {
    const totalBtc = Math.max(0, params.manualSummary.totalBtc || 0);
    return {
      hasBinanceData: false,
      exchangeBtc: 0,
      coldWalletBtc: 0,
      totalBtc,
      totalSats: Math.round(totalBtc * 100_000_000),
      unpricedBtc: params.manualSummary.averageBuyPriceUsd > 0 && params.manualSummary.totalInvestedUsd > 0 ? 0 : totalBtc,
      avgBuyPriceUsd: params.manualSummary.averageBuyPriceUsd || 0,
      totalInvestedUsd: Math.max(0, params.manualSummary.totalInvestedUsd || 0),
      dryPowderUsd: Math.max(0, params.manualDryPowderUsd || 0),
    };
  }

  const exchangeBtc = Math.max(0, bp?.wallets?.totalBtc || 0);
  const exchangeAvg = Math.max(0, bp?.costBasis?.avgBuyPrice || 0);
  const exchangeInvested =
    exchangeBtc > 0 && exchangeAvg > 0
      ? exchangeBtc * exchangeAvg
      : Math.max(0, bp?.costBasis?.totalInvestedUsd || 0);

  let coldWalletBtc = 0;
  let coldInvestedUsd = 0;
  let unknownColdBtc = 0;
  for (const tx of [...params.transactions].sort((a, b) => Date.parse(a.date) - Date.parse(b.date))) {
    if (tx.storageLocation !== 'cold_wallet') continue;
    if (tx.type === 'BUY') {
      coldWalletBtc += tx.amountBtc;
      if (Number.isFinite(tx.priceUsd) && tx.priceUsd > 0) {
        coldInvestedUsd += tx.amountBtc * tx.priceUsd + (tx.feeUsd || 0);
      } else {
        unknownColdBtc += tx.amountBtc;
      }
    } else if (tx.type === 'SELL') {
      // Selling removes the same fraction of remaining weighted cost, including buy fees.
      const remaining = Math.max(0, coldWalletBtc - tx.amountBtc);
      coldInvestedUsd = coldWalletBtc > 0 ? coldInvestedUsd * remaining / coldWalletBtc : 0;
      unknownColdBtc = coldWalletBtc > 0 ? unknownColdBtc * remaining / coldWalletBtc : 0;
      coldWalletBtc = remaining;
    }
  }

  const totalBtc = exchangeBtc + coldWalletBtc;
  const totalInvestedUsd = exchangeInvested + coldInvestedUsd;
  const unpricedBtc = unknownColdBtc + (Number.isFinite(exchangeInvested) && exchangeInvested > 0 ? 0 : exchangeBtc);
  const avgBuyPriceUsd = totalBtc > 0 && !unpricedBtc ? totalInvestedUsd / totalBtc : 0;

  return {
    hasBinanceData: true,
    unpricedBtc,
    exchangeBtc,
    coldWalletBtc,
    totalBtc,
    totalSats: Math.round(totalBtc * 100_000_000),
    avgBuyPriceUsd,
    totalInvestedUsd,
    dryPowderUsd: Math.max(0, bp?.wallets?.totalDryPowderUsd || 0),
  };
}

/**
 * Resolves WAI-ARIA horizontal tablist keyboard transitions for `/macro` sub-tabs.
 */
export function resolveNextResearchTab(
  current: ResearchTabId,
  key: string
): ResearchTabId | null {
  const idx = RESEARCH_TABS.findIndex((t) => t.id === current);
  if (idx < 0) return 'liquidity_etf';
  if (key === 'ArrowRight') {
    return RESEARCH_TABS[(idx + 1) % RESEARCH_TABS.length].id;
  }
  if (key === 'ArrowLeft') {
    return RESEARCH_TABS[(idx - 1 + RESEARCH_TABS.length) % RESEARCH_TABS.length].id;
  }
  if (key === 'Home') {
    return RESEARCH_TABS[0].id;
  }
  if (key === 'End') {
    return RESEARCH_TABS[RESEARCH_TABS.length - 1].id;
  }
  return null;
}

/**
 * Records lazy-mount visitation when switching `/macro` sub-tabs so unvisited heavy panes remain unmounted.
 */
export function markVisitedResearchTab(
  visited: Record<ResearchTabId, boolean>,
  nextTab: ResearchTabId
): Record<ResearchTabId, boolean> {
  if (visited[nextTab]) return visited;
  return {
    ...visited,
    [nextTab]: true,
  };
}
