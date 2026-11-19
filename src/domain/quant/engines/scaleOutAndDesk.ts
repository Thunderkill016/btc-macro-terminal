import { clamp } from './valuationAndVol';
import type { ScaleOutTranche } from './masterCycleEngine';

export interface MarketSnapshot {
  spotPrice: number;
  dca200d?: number;
  dca200dPrice?: number;
  high30dPrice?: number;
  powerLawFairValue: number;
  ma200wFloor: number;
  trueMarketMean: number;
  realizedPrice: number;
  sth155dVwap?: number;
  sma111d?: number;
  sma350d?: number;
  avivRatio: number;
  mvrvRatio: number;
  peak30dMvrv?: number;
  puellMultiple: number;
  arkSellerExhaustion?: number;
  arkExhaustion?: number;
  hashRibbonsRecovery: boolean;
  daysSinceCyclePeak: number;
  halvingCycleIndex?: number;
  fearGreedIndex?: number;
  fearAndGreed?: number;
  macrom2YoY?: number;
  m2MomentumPositive?: boolean;
  lthSopr?: number;
  lthSoprBelowOne?: boolean;
  baseDcaBudgetUsd?: number;
  halvingEpochOffset?: number;
  mayerMultiple?: number;
  ma350d?: number;
  avivZScore2Y?: number;
  isNear180dHigh?: boolean;
  aviv60dDelta?: number;
  m2Lagged60dDelta?: number;
  etf30dFlowDelta?: number;
  legacyAhr999?: number;
}

export interface BottomConfluencePillarBreakdown {
  pVal: number;
  pFloor: number;
  pCointime: number;
  pMiner: number;
  pTime: number;
  pMacro: number;
  modAhr999: number;
  legacyAhr999?: number;
}

export interface BottomConfluenceResult {
  totalScore: number;
  dcaMultiplier: number;
  recommendedOrderUsd: number;
  capitulationUnlocked: boolean;
  modAhr999: number;
  legacyAhr999: number;
  pillars: BottomConfluencePillarBreakdown;
}

export interface DynamicTopAndScaleOutResult {
  halvingEpochOffset: number;
  mvrvTop: number;
  mayerTop: number;
  piMultiplier: number;
  dynamicPiCycleTarget: number;
  bearishDivergenceScore: number;
  isCycleTopWarning: boolean;
  dynamicCostAnchor: number;
  scaleOutPlan: ScaleOutTranche[];
}

export interface RollingAvivZScoreResult {
  latestAviv: number;
  mean730: number;
  std730: number;
  zScore: number;
}

/**
 * Computes rolling 730-day (2-year) adaptive Z-Score for AVIV Ratio
 * to eliminate fixed-threshold lookahead bias across halving epochs.
 */
export function computeRolling730dAvivZScore(avivSeries: number[]): RollingAvivZScoreResult {
  const valid = avivSeries.filter((v) => Number.isFinite(v) && v > 0);
  if (valid.length === 0) {
    return { latestAviv: 1.0, mean730: 1.0, std730: 0.35, zScore: 0 };
  }
  const win = valid.slice(-730);
  const latestAviv = Number(win[win.length - 1].toFixed(3));
  if (win.length < 2) {
    return {
      latestAviv,
      mean730: latestAviv,
      std730: 0.35,
      zScore: Number(((latestAviv - 1.0) / 0.35).toFixed(2)),
    };
  }
  const mean730 = win.reduce((acc, v) => acc + v, 0) / win.length;
  const variance = win.reduce((acc, v) => acc + Math.pow(v - mean730, 2), 0) / win.length;
  const rawStd = Math.sqrt(variance);
  const safeStd = Math.max(rawStd, 0.05);
  return {
    latestAviv,
    mean730: Number(mean730.toFixed(3)),
    std730: Number(rawStd.toFixed(3)),
    zScore: Number(((latestAviv - mean730) / safeStd).toFixed(2)),
  };
}

/**
 * Next-Gen 6-Pillar Bottom Confluence & Capitulation-Gated Exponential DCA Allocator.
 */
export function calculateBottomConfluenceAndDCA(snap: MarketSnapshot): BottomConfluenceResult {
  const spot = Math.max(1, snap.spotPrice);
  const dca = Math.max(1, snap.dca200dPrice ?? snap.dca200d ?? spot);
  const powerLaw = Math.max(1, snap.powerLawFairValue);
  const arkExhaustion = snap.arkExhaustion ?? snap.arkSellerExhaustion ?? 0.26;
  const fearGreed = snap.fearAndGreed ?? snap.fearGreedIndex ?? 20;
  const m2Positive = snap.m2MomentumPositive ?? ((snap.macrom2YoY ?? 1) > 0);
  const lthSoprBelowOne = snap.lthSoprBelowOne ?? ((snap.lthSopr ?? 1.05) < 1.0);
  const baseBudget = snap.baseDcaBudgetUsd ?? 500;

  // Pillar 1 (25%): Mod-AHR999 using epoch-calibrated Power Law Fair Value
  const rawModAhr = (spot / dca) * (spot / powerLaw);
  const modAhr999 = Number(rawModAhr.toFixed(2));
  const legacyAhr999 =
    snap.legacyAhr999 ??
    Number(((spot / dca) * (spot / (powerLaw * 2.0919))).toFixed(2));
  const pVal = clamp(((1.20 - rawModAhr) / (1.20 - 0.45)) * 100, 0, 100);

  // Pillar 2 (20%): 4-branch Continuous 3-Layer Cost Basis Floor (DCA 200D -> 200W MA -> TMM -> Realized)
  const topFloor = dca;
  const midFloor = Math.min(snap.ma200wFloor, topFloor - 1);
  const tmmFloor = Math.min(snap.trueMarketMean, midFloor - 1);
  const deepFloor = Math.min(snap.realizedPrice, tmmFloor - 1);

  let pFloor = 0;
  if (spot > topFloor) {
    pFloor = clamp(25 * (1 - (spot - topFloor) / Math.max(1, topFloor * 0.15)), 0, 25);
  } else if (spot > midFloor) {
    pFloor = 25 + 25 * ((topFloor - spot) / Math.max(1, topFloor - midFloor));
  } else if (spot > tmmFloor) {
    pFloor = 50 + 25 * ((midFloor - spot) / Math.max(1, midFloor - tmmFloor));
  } else {
    pFloor = clamp(75 + 25 * ((tmmFloor - spot) / Math.max(1, tmmFloor - deepFloor)), 75, 100);
  }

  // Pillar 3 (15%): Cointime Compression (AVIV Ratio & MVRV Ratio)
  const avivComp = clamp(((1.60 - snap.avivRatio) / (1.60 - 0.75)) * 100, 0, 100);
  const mvrvComp = clamp(((1.80 - snap.mvrvRatio) / (1.80 - 0.85)) * 100, 0, 100);
  const pCointime = 0.6 * avivComp + 0.4 * mvrvComp;

  // Pillar 4 (15%): Miner Stress & ARK Seller Exhaustion + Hash Ribbons Recovery
  const scorePuell = clamp(((1.20 - snap.puellMultiple) / (1.20 - 0.50)) * 100, 0, 100);
  const scoreArk = clamp(((0.50 - arkExhaustion) / (0.50 - 0.15)) * 100, 0, 100);
  const pMiner = clamp(
    0.4 * scorePuell + 0.35 * scoreArk + (snap.hashRibbonsRecovery ? 25 : 0),
    0,
    100
  );

  // Pillar 5 (15%): Peak-to-Trough Time Window (Gaussian centered at 380D post-ATH)
  const pTime = clamp(
    100 * Math.exp(-Math.pow(snap.daysSinceCyclePeak - 380, 2) / (2 * 45 * 45)),
    0,
    100
  );

  // Pillar 6 (10%): Contrarian Fear & Greed + Global M2 Liquidity Impulse
  const fngScore = clamp(100 - fearGreed, 0, 100);
  const pMacro = clamp(0.65 * fngScore + (m2Positive ? 35 : 0), 0, 100);

  const rawTotal =
    0.25 * pVal +
    0.20 * pFloor +
    0.15 * pCointime +
    0.15 * pMiner +
    0.15 * pTime +
    0.10 * pMacro;
  const totalScore = Number(clamp(rawTotal, 0, 100).toFixed(1));

  // Capitulation Gate: lock leverage ceiling at 1.85x until TMM breach or LTH-SOPR < 1.0
  const capitulationUnlocked = spot <= snap.trueMarketMean || lthSoprBelowOne;

  let rawMultiplier = 0;
  if (totalScore >= 80 && capitulationUnlocked) {
    rawMultiplier = 1.85 + 0.65 * ((Math.min(100, totalScore) - 80) / 20);
  } else if (totalScore >= 45) {
    rawMultiplier = 1.0 + 0.85 * ((Math.min(totalScore, 80) - 45) / 35);
  } else if (totalScore >= 25) {
    rawMultiplier = 0.5 + 0.5 * ((totalScore - 25) / 20);
  }
  const gatedMultiplier = capitulationUnlocked ? rawMultiplier : Math.min(1.85, rawMultiplier);
  const dcaMultiplier = Number(gatedMultiplier.toFixed(2));
  const recommendedOrderUsd = Math.round(Math.max(0, baseBudget) * dcaMultiplier);

  return {
    totalScore,
    dcaMultiplier,
    recommendedOrderUsd,
    capitulationUnlocked,
    modAhr999,
    legacyAhr999,
    pillars: {
      pVal: Number(pVal.toFixed(1)),
      pFloor: Number(pFloor.toFixed(1)),
      pCointime: Number(pCointime.toFixed(1)),
      pMiner: Number(pMiner.toFixed(1)),
      pTime: Number(pTime.toFixed(1)),
      pMacro: Number(pMacro.toFixed(1)),
      modAhr999,
      legacyAhr999,
    },
  };
}

/**
 * Alias matching the Master Prompt Command Desk specification with integer pillar outputs.
 */
export function calculateCommandDeskDCA(data: MarketSnapshot, baseDcaUsd = 500) {
  const res = calculateBottomConfluenceAndDCA({ ...data, baseDcaBudgetUsd: baseDcaUsd });
  return {
    totalScore: res.totalScore,
    modAhr999: res.modAhr999,
    legacyAhr999: res.legacyAhr999,
    dcaMultiplier: res.dcaMultiplier,
    recommendedOrderUsd: res.recommendedOrderUsd,
    capitulationUnlocked: res.capitulationUnlocked,
    pillars: {
      pVal: Math.round(res.pillars.pVal),
      pFloor: Math.round(res.pillars.pFloor),
      pCointime: Math.round(res.pillars.pCointime),
      pMiner: Math.round(res.pillars.pMiner),
      pTime: Math.round(res.pillars.pTime),
      pMacro: Math.round(res.pillars.pMacro),
    },
  };
}

/**
 * Diminishing-Returns Cycle Top Envelope, Calm-Top Bearish Divergence Detector,
 * and Hybrid 4-Tier Dynamic Scale-Out Strategy (Fixed Limit T1-2 + On-Chain Trailing Stop T3-4; 15% HODL).
 */
export function calculateDynamicTopAndScaleOut(params: {
  currentPrice: number;
  realizedPrice: number;
  trueMarketMean: number;
  halvingEpochOffset?: number;
  mvrvRatio?: number;
  mayerMultiple?: number;
  ma350d?: number;
  avivZScore2Y?: number;
  isNear180dHigh?: boolean;
  aviv60dDelta?: number;
  m2Lagged60dDelta?: number;
  etf30dFlowDelta?: number;
  sth155dVwap?: number;
  high30dPrice?: number;
  peak30dMvrv?: number;
}): DynamicTopAndScaleOutResult {
  const k = Math.max(1, params.halvingEpochOffset ?? 4);
  const mvrvTopRaw = 1.15 + 4.75 * Math.exp(-0.36 * k);
  const mayerTopRaw = 0.90 + 2.60 * Math.exp(-0.28 * k);
  const piMultiplierRaw = 1.0 + 1.45 * Math.exp(-0.24 * k);

  const mvrvTop = Math.floor(mvrvTopRaw * 100) / 100;
  const mayerTop = Number(mayerTopRaw.toFixed(2));
  const piMultiplier = Number(piMultiplierRaw.toFixed(3));

  const realized = Math.max(10000, params.realizedPrice);
  const tmm = Math.max(realized, params.trueMarketMean);
  const dynamicCostAnchor = Math.round(0.5 * realized + 0.5 * tmm);
  const ma350d = Math.max(10000, params.ma350d ?? Math.round(params.currentPrice * 1.12));
  const dynamicPiCycleTarget = Math.round(ma350d * piMultiplier);

  const isNear180dHigh = Boolean(params.isNear180dHigh);
  const bearishDivergenceScore = isNear180dHigh
    ? ((params.aviv60dDelta ?? 0) < 0 ? 40 : 0) +
      ((params.m2Lagged60dDelta ?? 0) < 0 ? 35 : 0) +
      ((params.etf30dFlowDelta ?? 0) < 0 ? 25 : 0)
    : 0;

  const mvrvRatio = params.mvrvRatio ?? params.currentPrice / realized;
  const mayerMultiple = params.mayerMultiple ?? 1.0;
  const avivZScore2Y = params.avivZScore2Y ?? 0;

  const sth155dVwap = Math.max(
    10000,
    params.sth155dVwap ?? Math.round(0.35 * realized + 0.65 * params.currentPrice)
  );
  const high30dPrice = Math.max(
    params.currentPrice,
    params.high30dPrice ?? Math.round(params.currentPrice * 1.04)
  );
  const peak30dMvrv = Math.max(
    mvrvRatio,
    params.peak30dMvrv ?? Number((high30dPrice / realized).toFixed(2))
  );

  const trailingStopPriceT3 = Math.round(Math.max(sth155dVwap * 1.12, high30dPrice * 0.90));
  const trailingStopPriceT4 = Math.round(Math.max(sth155dVwap * 1.08, high30dPrice * 0.86));
  const mvrvDrawdownFromPeak =
    peak30dMvrv > 0 ? (peak30dMvrv - mvrvRatio) / peak30dMvrv : 0;

  const t3Armed = peak30dMvrv >= 2.35;
  const t3Triggered =
    t3Armed && (mvrvDrawdownFromPeak >= 0.10 || params.currentPrice < trailingStopPriceT3);
  const t4Armed = peak30dMvrv >= 2.65;
  const t4Triggered =
    t4Armed && (mvrvDrawdownFromPeak >= 0.14 || params.currentPrice < trailingStopPriceT4);

  const isCycleTopWarning =
    mvrvRatio >= mvrvTop ||
    mayerMultiple >= mayerTop ||
    avivZScore2Y >= 2.0 ||
    bearishDivergenceScore >= 75 ||
    t3Armed;

  const scaleFactor = k === 4 ? 1 : mvrvTopRaw / 2.2754;
  const mayerFactor = mayerTopRaw / 1.7483;

  const t1TargetMvrv = Number((1.85 * scaleFactor).toFixed(2));
  const t2TargetMvrv = Number((2.15 * scaleFactor).toFixed(2));
  const t3TargetMvrv = Number((2.35 * scaleFactor).toFixed(2));
  const t4TargetMvrv = Number((2.65 * scaleFactor).toFixed(2));

  const t3ArmedScaled = peak30dMvrv >= t3TargetMvrv;
  const t3TriggeredScaled =
    t3ArmedScaled && (mvrvDrawdownFromPeak >= 0.10 || params.currentPrice < trailingStopPriceT3);
  const t4ArmedScaled = peak30dMvrv >= t4TargetMvrv;
  const t4TriggeredScaled =
    t4ArmedScaled && (mvrvDrawdownFromPeak >= 0.14 || params.currentPrice < trailingStopPriceT4);

  const t1Triggered = mvrvRatio >= t1TargetMvrv || avivZScore2Y >= 1.5;
  const t2Triggered = mvrvRatio >= t2TargetMvrv || bearishDivergenceScore >= 75;

  const statusLabelFor = (st: 'WAITING' | 'ARMED_TRAILING' | 'TRIGGERED') => {
    if (st === 'TRIGGERED') {
      return { vi: 'TRIGGERED — BÁN KHỚP LỆNH', en: 'TRIGGERED — EXECUTE SELL' };
    }
    if (st === 'ARMED_TRAILING') {
      return {
        vi: 'ĐÃ NẠP ĐẠN — ĐANG GỒNG SÓNG (ARMED)',
        en: 'ARMED — RIDING PARABOLIC WAVE',
      };
    }
    return { vi: 'Chờ kích hoạt', en: 'Waiting' };
  };

  const t1Status: 'WAITING' | 'TRIGGERED' = t1Triggered ? 'TRIGGERED' : 'WAITING';
  const t2Status: 'WAITING' | 'TRIGGERED' = t2Triggered ? 'TRIGGERED' : 'WAITING';
  const t3Status: 'WAITING' | 'ARMED_TRAILING' | 'TRIGGERED' = t3TriggeredScaled
    ? 'TRIGGERED'
    : t3ArmedScaled
      ? 'ARMED_TRAILING'
      : 'WAITING';
  const t4Status: 'WAITING' | 'ARMED_TRAILING' | 'TRIGGERED' = t4TriggeredScaled
    ? 'TRIGGERED'
    : t4ArmedScaled
      ? 'ARMED_TRAILING'
      : 'WAITING';

  const trancheSpecs: Array<{
    trancheNumber: number;
    percentage: number;
    mvrvTarget: number;
    mayerTarget: number;
    mode: 'LIMIT_VALUATION' | 'LIMIT_DIVERGENCE' | 'ONCHAIN_TRAILING_STOP';
    modeBadgeVi: string;
    modeBadgeEn: string;
    name: string;
    titleVi: string;
    titleEn: string;
    ruleText: string;
    trailingStopPrice?: number;
    status: 'WAITING' | 'ARMED_TRAILING' | 'TRIGGERED';
  }> = [
    {
      trancheNumber: 1,
      percentage: 15,
      mvrvTarget: Number((1.85 * scaleFactor).toFixed(2)),
      mayerTarget: Number((1.37 * mayerFactor).toFixed(2)),
      mode: 'LIMIT_VALUATION',
      modeBadgeVi: '[Chốt Lời Cố Định - Khóa Vốn]',
      modeBadgeEn: '[Fixed Limit - Capital Lock]',
      name: 'Giảm Nhiệt Vốn Ban Đầu',
      titleVi: 'Giảm Nhiệt Vốn Ban Đầu (Tầng 1 • 15%)',
      titleEn: 'Initial Capital De-Risking (Tier 1 • 15%)',
      ruleText: 'MVRV chạm 1.85x • AVIV Z >= +1.5σ (Bán Limit chủ động)',
      status: t1Status,
    },
    {
      trancheNumber: 2,
      percentage: 25,
      mvrvTarget: Number((2.15 * scaleFactor).toFixed(2)),
      mayerTarget: Number((1.58 * mayerFactor).toFixed(2)),
      mode: 'LIMIT_DIVERGENCE',
      modeBadgeVi: '[Chốt Lời Cố Định - Khóa Vốn]',
      modeBadgeEn: '[Fixed Limit - Capital Lock]',
      name: 'Phân Phối Chu Kỳ Tổ Chức',
      titleVi: 'Phân Phối Chu Kỳ Tổ Chức (Tầng 2 • 25%)',
      titleEn: 'Institutional Cycle Distribution (Tier 2 • 25%)',
      ruleText: 'MVRV chạm 2.15x • Hoặc Phân kỳ Vĩ mô/ETF >= 75đ (Bán Limit chủ động)',
      status: t2Status,
    },
    {
      trancheNumber: 3,
      percentage: 25,
      mvrvTarget: Number((2.35 * scaleFactor).toFixed(2)),
      mayerTarget: Number((1.75 * mayerFactor).toFixed(2)),
      mode: 'ONCHAIN_TRAILING_STOP',
      modeBadgeVi: '[Trailing Stop Động theo STH 155D VWAP - Chống Bán Non]',
      modeBadgeEn: '[Dynamic Trailing Stop via STH 155D VWAP - Anti Early Exit]',
      name: 'Hưng Phấn Bán Lẻ Cao Độ (Gồng Sóng Parabol)',
      titleVi: 'Hưng Phấn Bán Lẻ Cao Độ (Gồng Sóng Parabol • 25%)',
      titleEn: 'Peak Retail Euphoria (Parabolic Wave • 25%)',
      ruleText: 'Nạp đạn tại MVRV >= 2.35x • Chỉ bán khi MVRV chỉnh -10% từ đỉnh hoặc gãy STH Trailing Stop',
      trailingStopPrice: trailingStopPriceT3,
      status: t3Status,
    },
    {
      trancheNumber: 4,
      percentage: 20,
      mvrvTarget: Number((2.65 * scaleFactor).toFixed(2)),
      mayerTarget: Number((2.00 * mayerFactor).toFixed(2)),
      mode: 'ONCHAIN_TRAILING_STOP',
      modeBadgeVi: '[Trailing Stop Động theo STH 155D VWAP - Chống Bán Non]',
      modeBadgeEn: '[Dynamic Trailing Stop via STH 155D VWAP - Anti Early Exit]',
      name: 'Đỉnh Bong Bóng Siêu Chu Kỳ (Trailing Stop)',
      titleVi: 'Đỉnh Bong Bóng Siêu Chu Kỳ (Trailing Stop • 20%)',
      titleEn: 'Supercycle Blow-Off Top (Trailing Stop • 20%)',
      ruleText: 'Nạp đạn tại MVRV >= 2.65x • Gồng vô cực cho tới khi MVRV chỉnh -14% hoặc gãy STH 155D VWAP',
      trailingStopPrice: trailingStopPriceT4,
      status: t4Status,
    },
  ];

  const scaleOutPlan: ScaleOutTranche[] = trancheSpecs.map((spec) => {
    const mvrvTarget = spec.mvrvTarget;
    const mayerTarget = spec.mayerTarget;
    // Trigger price anchored strictly to Realized Price * MVRV target so displayed price matches exact MVRV trigger
    const triggerPrice = Math.round(realized * mvrvTarget);
    const labels = statusLabelFor(spec.status);
    return {
      trancheNumber: spec.trancheNumber,
      tier: spec.trancheNumber,
      percentage: spec.percentage,
      sellPct: spec.percentage,
      triggerPrice,
      activationPrice: triggerPrice,
      trailingStopPrice: spec.trailingStopPrice,
      mvrvTarget,
      mayerTarget,
      mode: spec.mode,
      modeBadgeVi: spec.modeBadgeVi,
      modeBadgeEn: spec.modeBadgeEn,
      name: spec.name,
      ruleText: spec.ruleText,
      status: spec.status,
      statusLabelVi: labels.vi,
      statusLabelEn: labels.en,
      descriptionVi: `${spec.titleVi} — ${spec.ruleText} (Neo $${triggerPrice.toLocaleString('en-US')})`,
      descriptionEn: `${spec.titleEn} — ${spec.modeBadgeEn} anchored at ${mvrvTarget.toFixed(2)}x ($${triggerPrice.toLocaleString('en-US')})`,
    };
  });

  return {
    halvingEpochOffset: k,
    mvrvTop,
    mayerTop,
    piMultiplier,
    dynamicPiCycleTarget,
    bearishDivergenceScore,
    isCycleTopWarning,
    dynamicCostAnchor,
    scaleOutPlan,
  };
}

/**
 * Alias matching the Master Prompt Hybrid Scale-Out + On-Chain Trailing Stop specification.
 */
export function calculateRadarAndHybridScaleOut(data: MarketSnapshot) {
  const res = calculateDynamicTopAndScaleOut({
    currentPrice: data.spotPrice,
    realizedPrice: data.realizedPrice,
    trueMarketMean: data.trueMarketMean,
    halvingEpochOffset: data.halvingCycleIndex ?? data.halvingEpochOffset ?? 4,
    mvrvRatio: data.mvrvRatio,
    mayerMultiple: data.mayerMultiple,
    ma350d: data.sma350d ?? data.ma350d,
    avivZScore2Y: data.avivZScore2Y,
    isNear180dHigh: data.isNear180dHigh,
    aviv60dDelta: data.aviv60dDelta,
    m2Lagged60dDelta: data.m2Lagged60dDelta,
    etf30dFlowDelta: data.etf30dFlowDelta,
    sth155dVwap: data.sth155dVwap,
    high30dPrice: data.high30dPrice,
    peak30dMvrv: data.peak30dMvrv,
  });

  return {
    dynamicMvrvTop: res.mvrvTop,
    dynamicMayerTop: res.mayerTop,
    dynamicPiMultiplier: res.piMultiplier,
    dynamicPiTargetPrice: res.dynamicPiCycleTarget,
    bearishDivergenceScore: res.bearishDivergenceScore,
    scaleOutTiers: res.scaleOutPlan.map((tr) => ({
      tier: tr.trancheNumber,
      mode: tr.mode ?? 'LIMIT_VALUATION',
      name: tr.name ?? `Tier ${tr.trancheNumber}`,
      sellPct: tr.percentage,
      ruleText: tr.ruleText ?? tr.descriptionVi,
      activationPrice: tr.activationPrice ?? tr.triggerPrice,
      trailingStopPrice: tr.trailingStopPrice,
      status: tr.status ?? 'WAITING',
    })),
  };
}

