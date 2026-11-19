import { useTerminalStore } from '../../store/useTerminalStore';
import { useQuantTerminalStore } from '../../store/useQuantTerminalStore';
import { EDGE_WORKER_BASE, fetchVerifyProofBundle } from '../api/edgeQuantClient';
import { runBacktest } from '../../domain/quant/backtester';
import { calculatePowerLawFairValue, getDaysSinceGenesis } from '../../domain/quant/sharedCoreMath';
import {
  calculateInstitutionalCommandDesk,
  computeInstitutionalStrategyTearsheet,
} from '../../domain/quant/institutionalQuantEngine';
import { generateScaleOutPlan } from '../../domain/quant/quantEngine';
import { computeSharedAllocation } from '../../domain/quant/v3/sharedAllocationKernel';
import { computeFirstPassageTouchProbability } from '../../domain/quant/forecastModelSSOT';
import {
  twoTailedStudentTP,
  type ResearchVariableId,
  type StatisticalMethodId,
} from '../../domain/quant/research/mathAndFeatures';
import { runStatisticalLabExperiment } from '../../domain/quant/research/statisticalLabEngine';
import { HISTORICAL_DAILY_CANDLES } from '../../data/historicalMultiCycleCandles';
import { selectUnifiedMetrics } from '../../lib/metricsSelector';
import type {
  ActiveTab,
  BacktestParams,
  MarketScenarioPreset,
  RadarSubTab,
} from '../../types';

export type AiModelTier = 'auto' | 'reasoning' | 'fast';
export type ByokProvider = 'gemini' | 'openai' | 'openrouter';

export interface ByokSessionConfig {
  provider: ByokProvider;
  apiKey: string;
  model?: string;
}

export interface AiToolTraceItem {
  id: string;
  name: string;
  args: Record<string, unknown>;
  status: 'running' | 'completed' | 'error';
  summary: string;
  data?: Record<string, unknown>;
}

export interface StagedDcaOrderProposal {
  id: string;
  amountUsd: number;
  limitPriceUsd: number;
  btcEstimated: number;
  rationale: string;
  status: 'pending' | 'executed' | 'dismissed';
  executedAt?: number;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string | null;
  modelUsed?: string;
  provider?: string;
  latencyMs?: number;
  isStreaming?: boolean;
  isOfflineFallback?: boolean;
  toolTraces?: AiToolTraceItem[];
  stagedOrder?: StagedDcaOrderProposal;
  timestamp: number;
}

const SESSION_BYOK_STORAGE_KEY = 'btc_terminal_ephemeral_byok_v1';

export function getSessionByokConfig(): ByokSessionConfig | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_BYOK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ByokSessionConfig>;
    if (!parsed.apiKey?.trim()) return null;
    const provider: ByokProvider =
      parsed.provider === 'openai' || parsed.provider === 'openrouter'
        ? parsed.provider
        : 'gemini';
    return {
      provider,
      apiKey: parsed.apiKey.trim(),
      model: parsed.model?.trim() || undefined,
    };
  } catch {
    return null;
  }
}

export function setSessionByokConfig(cfg: ByokSessionConfig): void {
  if (typeof window === 'undefined') return;
  try {
    if (!cfg.apiKey.trim()) {
      window.sessionStorage.removeItem(SESSION_BYOK_STORAGE_KEY);
      return;
    }
    window.sessionStorage.setItem(
      SESSION_BYOK_STORAGE_KEY,
      JSON.stringify({
        provider: cfg.provider,
        apiKey: cfg.apiKey.trim(),
        model: cfg.model?.trim() || undefined,
      })
    );
  } catch {
    // Ignore storage quota issues in strict privacy contexts
  }
}

export function clearSessionByokConfig(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(SESSION_BYOK_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

/**
 * Standard Normal CDF approximation (Abramowitz & Stegun 7.1.26, error < 1.5e-7).
 */
export function normalCdf(z: number): number {
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-x * x);
  return 0.5 * (1 + sign * y);
}

function selectUnifiedFromTerminalState(
  state: ReturnType<typeof useTerminalStore.getState>
) {
  return selectUnifiedMetrics({
    ticker: state.ticker,
    realCyclePoints: state.realCyclePoints,
    liveCoinMetrics: state.liveCoinMetrics,
    confluenceResult: state.confluenceResult,
    realFutures: state.realFutures,
    derivatives: state.derivatives,
    macro: state.macro,
    quantMaster: state.quantMaster,
    deribitOptions: state.deribitOptions,
    modernForecastSuite: state.modernForecastSuite,
  });
}

/**
 * Collects a compact, zero-duplication SSOT telemetry snapshot directly from live stores.
 * Strips raw candle arrays so Workers AI token footprint stays fast and inexpensive.
 */
export function collectTerminalTelemetrySnapshot(): Record<string, unknown> {
  const state = useTerminalStore.getState();
  const unified = selectUnifiedFromTerminalState(state);
  const instDesk = calculateInstitutionalCommandDesk(unified.institutionalInput);
  const tearsheetRows = computeInstitutionalStrategyTearsheet();
  const quantRow = tearsheetRows[0];
  const fixedDcaRow = tearsheetRows[1];

  const livePrice = state.ticker.price > 0 ? state.ticker.price : 69500;
  const qm = state.quantMaster;
  const conf = state.confluenceResult;
  const suite = state.modernForecastSuite;
  const fred = state.fredMacro;
  const deribit = state.deribitOptions;
  const ob = state.orderbookDepth;
  const port = state.portfolioSummary;

  const h30 = suite?.monteCarlo?.horizons?.find((h) => h.days === 30);
  const h90 = suite?.monteCarlo?.horizons?.find((h) => h.days === 90);
  const powerLawFairNow = Math.round(calculatePowerLawFairValue(getDaysSinceGenesis(Date.now())));

  // Compute exact V3 SharedAllocationKernel decision (100% parity with Overview Hero Card)
  const etf7dUsdM = state.macro?.etfNetInflow7dUsd ?? null;
  const etfAbsorb7dRatio =
    etf7dUsdM !== null && livePrice > 1000
      ? Number(((etf7dUsdM * 1_000_000) / livePrice / (7 * 450)).toFixed(2))
      : null;
  const distBearProb = instDesk.regimeResult.probabilities?.DISTRIBUTION_BEAR;
  const hmmBearishProb =
    typeof distBearProb === 'number' && Number.isFinite(distBearProb)
      ? Number((distBearProb > 1 ? distBearProb / 100 : distBearProb).toFixed(3))
      : 0.25;
  const liveLongMagnetUsd =
    state.institutionalDerivatives?.liquidation_heatmap?.top_long_magnet?.priceUsd ?? null;
  const liveShortMagnetUsd =
    state.institutionalDerivatives?.liquidation_heatmap?.top_short_magnet?.priceUsd ?? null;
  const liveSkew25dPct =
    state.institutionalDerivatives?.options_surface?.put_call_25d_skew_pct ??
    deribit?.putCall25DeltaSkewPct ??
    null;

  const v3SharedDecision = computeSharedAllocation(
    {
      dateUtc: new Date().toISOString().slice(0, 10),
      spotPrice: livePrice,
      realizedPrice: unified.realizedPrice,
      trueMarketMeanPrice: unified.trueMarketMeanPrice,
      sthRealizedPrice: unified.sthCostBasis,
      sma200w: unified.floorSma200w,
      mvrvRatio: unified.mvrv,
      rsi14w: qm?.axes?.weeklyRsi?.rawValue ?? 38,
      pillarMultiplier: Number((qm?.dcaMultiplier ?? conf?.recommendedMultiplier ?? 1.0).toFixed(2)),
      kellyMultiplier: Number(instDesk.kellyMultiplier.toFixed(2)),
      hmmBearishProb,
      etfAbsorb7dRatio,
      longMagnetPrice: liveLongMagnetUsd,
      skew25dPct: liveSkew25dPct,
    },
    state.userBaseBudget
  );

  return {
    asOfUtc: new Date().toISOString(),
    activeTab: state.activeTab,
    activeScenario: state.activeScenario,
    experienceMode: state.experienceMode,
    userBudget: {
      monthlyBaseBudgetUsd: state.userBaseBudget,
      manualDryPowderUsd: state.manualDryPowderUsd,
      dcaFrequency: state.dcaFrequency,
    },
    market: {
      priceUsd: Math.round(livePrice * 100) / 100,
      change24hPct: state.ticker.change24h,
      high24hUsd: state.ticker.high24h,
      low24hUsd: state.ticker.low24h,
      fngIndex: qm?.axes?.sentimentAndFlow?.fngValue ?? state.macro?.fearGreedIndex ?? 25,
    },
    confluenceAndDca: {
      masterCycleScore6Pillar0to100: qm?.masterScore != null ? Math.round(qm.masterScore * 10) / 10 : null,
      masterCycleDcaMultiplier: qm?.dcaMultiplier ?? null,
      masterCycleMode: qm?.mode ?? null,
      tacticalConfluenceScore0to100: conf?.totalScore ?? null,
      zone: conf?.zone ?? qm?.mode ?? 'REGULAR_DCA',
      tacticalMultiplier: conf?.recommendedMultiplier ?? qm?.dcaMultiplier ?? 1.0,
      weeklyTotalUsd: conf?.kellyTactical?.weeklyTotalUsd ?? null,
      limit1PriceUsd: conf?.kellyTactical?.limit1Price ?? ob?.snappedLimit1Price ?? Math.round(livePrice * 0.969),
      limit2PriceUsd: conf?.kellyTactical?.limit2Price ?? ob?.snappedLimit2Price ?? Math.round(livePrice * 0.946),
      limit1TouchProb7DPct: conf?.kellyTactical?.limit1TouchProb7D ?? null,
      limit2TouchProb7DPct: conf?.kellyTactical?.limit2TouchProb7D ?? null,
      brierSkillScore: conf?.kellyTactical?.brierSkillScore ?? suite?.calibration?.brierSkillScore ?? null,
      pPositiveReturn90DPct:
        conf?.kellyTactical?.eventProbabilities?.pPositiveReturn90D != null
          ? Math.round(conf.kellyTactical.eventProbabilities.pPositiveReturn90D * 1000) / 10
          : null,
    },
    cycleAndOnChain: {
      powerLawFairValueUsd: unified.powerLawFairValue || powerLawFairNow,
      powerLawFloorUsd: unified.powerLawFloorSupport,
      powerLawCeilingUsd: unified.powerLawBubbleCeiling,
      floor200wMaUsd: unified.floorSma200w,
      sma200dUsd: unified.sma200d,
      mayerMultiple: unified.mayerMultiple,
      ahr999NineGods: unified.ahr999,
      realizedPriceUsd: unified.realizedPrice,
      mvrvRatio: unified.mvrv,
      mvrvZScore: unified.mvrvZScore,
      mvrvPercentilePct: unified.mvrvPercentile,
      sth155dEstimatedCostBasisUsd: unified.sthCostBasis,
      sthDiscountPct: unified.sthDiscountPct,
      piCycleTopUsd: unified.piCycleTop,
      weeklyRsi14: qm?.axes?.weeklyRsi?.rawValue ?? null,
    },
    derivativesAndOrderbook: {
      dvolImpliedVolPct: deribit?.dvolIndex ?? null,
      maxPainStrikeUsd: deribit?.maxPainStrikeUsd ?? null,
      putCallOiRatio: deribit?.putCallOiRatio ?? null,
      putCall25DeltaSkewPct: deribit?.putCall25DeltaSkewPct ?? null,
      fundingRatePct: state.realFutures?.fundingRate ?? state.derivatives?.fundingRate ?? null,
      orderbookBidAskImbalance3Pct: ob?.bidAskImbalancePct ?? null,
      bidVolume3PctBtc: ob?.bidVolume3PctBtc ?? null,
      askVolume3PctBtc: ob?.askVolume3PctBtc ?? null,
      largestBidWallPriceUsd: ob?.largestBidWallPrice ?? null,
      snappedLimit1PriceUsd: ob?.snappedLimit1Price ?? null,
    },
    macroFredAndMempool: {
      usM2BillionsUsd: fred?.usM2Billions ?? null,
      usM2YoYPct: fred?.usM2YoYPct ?? null,
      fedWalclTrillionsUsd: fred?.fedWalclTrillions ?? null,
      us10yYieldPct: fred?.us10yYieldPct ?? state.macro?.us10y ?? null,
      dxyBroadIndex: fred?.dxyBroadIndex ?? state.macro?.dxy ?? null,
      mempoolFastestSatVb: state.mempool?.fastestFee ?? state.quantMempoolFees?.fastestFee ?? null,
      mempoolEconomySatVb: state.mempool?.economyFee ?? state.quantMempoolFees?.economyFee ?? null,
    },
    studentTAndMarkovForecast: suite
      ? {
          markovRegimeState: suite.markovRegime.currentState,
          markovPersistencePct: suite.markovRegime.persistenceProbPct,
          conformalScaleApplied: suite.monteCarlo.conformalScaleApplied,
          var95Pct30D: suite.monteCarlo.var95Pct30D,
          cvar95Pct30D: suite.monteCarlo.cvar95Pct30D,
          cone30DP15_P50_P85: h30 ? [h30.p15, h30.p50, h30.p85] : null,
          cone90DP15_P50_P85: h90 ? [h90.p15, h90.p50, h90.p85] : null,
        }
      : null,
    portfolio: {
      totalBtc: Math.round((port?.totalBtc || 0) * 100000) / 100000,
      totalInvestedUsd: Math.round(port?.totalInvestedUsd || 0),
      currentValueUsd: Math.round(port?.currentValueUsd || 0),
      averageBuyPriceUsd: Math.round(port?.averageBuyPriceUsd || 0),
      unrealizedPnlPercent: Math.round((port?.unrealizedPnlPercent || 0) * 100) / 100,
    },
    institutionalQuant: {
      markov4State: {
        regime: unified.markovRegime.regime,
        labelVi: unified.markovRegime.labelVi,
        labelEn: unified.markovRegime.labelEn,
        probabilityPct: unified.markovRegime.probabilityPct,
        transitionRiskPct: unified.markovRegime.transitionRiskPct,
        vrpRatio: unified.markovRegime.vrpRatio,
        oiZScore: unified.markovRegime.oiZScore,
        deribitSkew25d: unified.markovRegime.deribitSkew25d,
        probabilities: unified.markovRegime.probabilities,
      },
      ouMeanRevertingCone90d: {
        equilibriumPriceUsd: Math.round(unified.ouCone90d.equilibriumPrice),
        kappaMeanReversionSpeed: unified.ouCone90d.kappa,
        effectiveVolPct: unified.ouCone90d.effectiveVolPct,
        p10Usd: Math.round(unified.ouCone90d.p10),
        p25Usd: Math.round(unified.ouCone90d.p25),
        p50MedianUsd: Math.round(unified.ouCone90d.p50),
        p75Usd: Math.round(unified.ouCone90d.p75),
        p90Usd: Math.round(unified.ouCone90d.p90),
        asymmetryRatio: unified.ouCone90d.asymmetryRatio,
      },
      volTargetedKelly: {
        payoffRatio: instDesk.payoffRatio,
        winProbPct: instDesk.winProbPct,
        fullKellyPct: instDesk.fullKellyPct,
        fractionalKellyPct: instDesk.fractionalKellyPct,
        kellyMultiplier: instDesk.kellyMultiplier,
        // Synchronized 1:1 with Overview V3 SharedAllocationKernel (min(Pillar, Kelly, GateCap))
        recommendedTrancheUsd: Math.round(v3SharedDecision.totalBudgetUsd),
        trueMarketMeanUsd: Math.round(unified.trueMarketMeanPrice),
        avivRatio: unified.avivRatio,
      },
      v3SharedAllocation: {
        valuationMultiplier: v3SharedDecision.valuationMultiplier,
        isGateLocked: v3SharedDecision.isGateLocked,
        maxGateCap: v3SharedDecision.maxGateCap,
        totalBudgetUsd: v3SharedDecision.totalBudgetUsd,
        headwindIndex: v3SharedDecision.headwindIndex,
        activeHeadwindSignals: v3SharedDecision.activeHeadwindSignals,
        formulaBreakdown: v3SharedDecision.formulaBreakdown,
        tranches: v3SharedDecision.tranches,
      },
      derivatives13Venue: state.institutionalDerivatives
        ? {
            aggregatedOiUsd: state.institutionalDerivatives.summary.aggregated_oi_usd,
            trackedVenuesCount: state.institutionalDerivatives.summary.tracked_venues_count ?? null,
            avgFunding8hPct: state.institutionalDerivatives.summary.avg_funding_8h_pct,
            topLongMagnetUsd: liveLongMagnetUsd,
            topShortMagnetUsd: liveShortMagnetUsd,
            skew25d30dPct: liveSkew25dPct,
          }
        : null,
      outOfSampleTearsheet: {
        brierScore: quantRow?.brierScore ?? null,
        quantSharpe: quantRow?.sharpeRatio ?? null,
        quantSortino: quantRow?.sortinoRatio ?? null,
        quantMaxDrawdownPct: quantRow?.maxDrawdownPct ?? null,
        quantAlphaVsBuyHoldPct: quantRow?.btcAlphaPct ?? null,
        fixedDcaSharpe: fixedDcaRow?.sharpeRatio ?? null,
      },
    },
    topNewsHeadlines: (state.realNews || []).slice(0, 4).map((n) => ({
      title: n.title,
      source: n.source,
    })),
  };
}

function parseToolArgs(rawArgs: string | Record<string, unknown>): Record<string, unknown> {
  if (rawArgs && typeof rawArgs === 'object') return rawArgs;
  if (typeof rawArgs === 'string' && rawArgs.trim()) {
    try {
      const parsed = JSON.parse(rawArgs);
      if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return {};
}

export interface ClientToolExecutionOutput {
  summary: string;
  data: Record<string, unknown>;
  stagedOrder?: StagedDcaOrderProposal;
}

/**
 * Executes a real terminal tool call directly against Zustand stores and verified domain math.
 */
export function executeClientQuantTool(
  name: string,
  rawArgs: string | Record<string, unknown>
): ClientToolExecutionOutput {
  const args = parseToolArgs(rawArgs);
  const state = useTerminalStore.getState();

  if (name === 'run_custom_backtest') {
    const startDate =
      typeof args.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.startDate)
        ? args.startDate
        : state.backtestParams.startDate;
    const endDate =
      typeof args.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.endDate)
        ? args.endDate
        : new Date().toISOString().slice(0, 10);
    const monthlyBudgetUsd =
      typeof args.monthlyBudgetUsd === 'number' && args.monthlyBudgetUsd > 0
        ? Math.min(1000000, Math.round(args.monthlyBudgetUsd))
        : state.backtestParams.monthlyBudgetUsd;

    const rawStrat = String(args.strategy || 'DYNAMIC_CONFLUENCE_DCA').toUpperCase();
    let strategy: BacktestParams['strategy'] = 'DYNAMIC_CONFLUENCE_DCA';
    if (rawStrat === 'FIXED_DCA' || rawStrat === 'STANDARD_DAILY_DCA') {
      strategy = 'STANDARD_DAILY_DCA';
    } else if (rawStrat === 'LUMP_SUM' || rawStrat === 'LUMP_SUM_START') {
      strategy = 'LUMP_SUM';
    }

    const frequency: 'weekly' | 'monthly' = args.frequency === 'weekly' ? 'weekly' : 'monthly';
    const nextParams: BacktestParams = {
      ...state.backtestParams,
      startDate,
      endDate,
      monthlyBudgetUsd,
      strategy,
      frequency,
    };

    const result = runBacktest(nextParams, state.candles);
    state.setBacktestParams({
      startDate,
      endDate,
      monthlyBudgetUsd,
      strategy,
      frequency,
    });

    const data: Record<string, unknown> = {
      startDate,
      endDate,
      monthlyBudgetUsd,
      strategy,
      frequency,
      totalInvestedUsd: Math.round(result.btcPortfolio.totalInvestedUsd),
      currentValueUsd: Math.round(result.btcPortfolio.currentValueUsd),
      roiPercent: Math.round(result.btcPortfolio.roiPercent * 100) / 100,
      cagrPercent: Math.round(result.btcPortfolio.cagrPercent * 100) / 100,
      totalBtcAccumulated: Math.round(result.btcPortfolio.totalBtcAccumulated * 100000) / 100000,
      extraSatsFromSmartDca: Math.round(result.btcPortfolio.extraSatsFromSmartDca),
      alphaPercentOverStandard:
        Math.round(result.btcPortfolio.alphaPercentOverStandard * 100) / 100,
      maxDrawdownPercent: Math.round(result.btcPortfolio.maxDrawdownPercent * 100) / 100,
      sharpeRatio: result.btcPortfolio.sharpeRatio ?? null,
      sortinoRatio: result.btcPortfolio.sortinoRatio,
      goldSjcRoiPercent: Math.round(result.goldPortfolio.roiPercent * 100) / 100,
      bankRealRoiPercent: Math.round(result.bankPortfolio.realRoiPercent * 100) / 100,
    };

    return {
      summary: `Backtest ${strategy} (${startDate} -> ${endDate}, $${monthlyBudgetUsd}/th): ROI ${data.roiPercent}%, Alpha ${data.alphaPercentOverStandard}%`,
      data,
    };
  }

  if (name === 'compute_price_target_odds') {
    const spot = state.ticker.price > 0 ? state.ticker.price : 69500;
    const rawTarget = Number(args.targetPriceUsd);
    const targetPriceUsd = Number.isFinite(rawTarget) && rawTarget > 100 ? rawTarget : spot * 1.15;
    const rawHorizon = Number(args.horizonDays);
    const horizonDays =
      Number.isFinite(rawHorizon) && rawHorizon >= 1 && rawHorizon <= 1460 ? rawHorizon : 90;

    const unified = selectUnifiedFromTerminalState(state);

    const dvolPct = state.deribitOptions?.dvolIndex ?? 52;
    const ewmaVolPct = state.modernForecastSuite?.calibration?.ewmaVolPct ?? 48;
    const blendedAnnVol = Math.max(0.2, ((0.6 * dvolPct + 0.4 * ewmaVolPct) / 100));
    const conformalScale = state.modernForecastSuite?.monteCarlo?.conformalScaleApplied ?? 1.05;
    const effectiveSigmaT = blendedAnnVol * conformalScale * Math.sqrt(horizonDays / 365);

    const logReturnReq = Math.log(targetPriceUsd / spot);
    // Conservative zero-drift risk-neutral lognormal median adjusted by variance drag
    const meanLogDrift = -0.5 * Math.pow(blendedAnnVol, 2) * (horizonDays / 365);
    const zScore = (logReturnReq - meanLogDrift) / Math.max(0.01, effectiveSigmaT);
    const isUpside = targetPriceUsd >= spot;

    // Genuine fat-tailed Student-t (df = 5, variance-normalized scale sqrt((df-2)/df)) terminal probability
    const df = 5;
    const tScale = Math.sqrt(df / (df - 2)); // rescales unit-variance Z into Student-t(5) statistic
    const tStat = zScore * tScale;
    const oneTailStudentT = twoTailedStudentTP(Math.abs(tStat), df) / 2;
    const pBeyondRaw = isUpside
      ? tStat >= 0
        ? oneTailStudentT
        : 1 - oneTailStudentT
      : tStat <= 0
        ? oneTailStudentT
        : 1 - oneTailStudentT;
    const pFinishBeyondTargetPct = Math.round(pBeyondRaw * 1000) / 10;

    // Exact Karatzas & Shreve Brownian Bridge First-Passage Reflection Principle (no 1.75x heuristic)
    const dailyVolDec = (blendedAnnVol * conformalScale) / Math.sqrt(365);
    const pTouchAnytimeInHorizonPct = Math.min(
      99.0,
      Math.max(
        pFinishBeyondTargetPct,
        computeFirstPassageTouchProbability(spot, targetPriceUsd, dailyVolDec, horizonDays)
      )
    );

    const targetDate = new Date(Date.now() + horizonDays * 86400000);
    const futurePowerLawFair = Math.round(
      calculatePowerLawFairValue(getDaysSinceGenesis(targetDate.getTime()))
    );
    const pctMoveFromSpot = Math.round(((targetPriceUsd - spot) / spot) * 1000) / 10;

    const data: Record<string, unknown> = {
      spotPriceUsd: Math.round(spot * 100) / 100,
      targetPriceUsd: Math.round(targetPriceUsd),
      horizonDays,
      pctMoveFromSpot,
      blendedAnnualizedVolPct: Math.round(blendedAnnVol * 1000) / 10,
      conformalScaleApplied: conformalScale,
      sigmaMoveZ: Math.round(zScore * 100) / 100,
      pFinishBeyondTargetPct,
      pTouchWithinHorizonPct: pTouchAnytimeInHorizonPct,
      projectedMetricsAtTarget: {
        impliedMvrv: Math.round((targetPriceUsd / Math.max(1, unified.realizedPrice)) * 100) / 100,
        impliedMayerMultiple: Math.round((targetPriceUsd / Math.max(1, unified.sma200d)) * 100) / 100,
        projectedPowerLawFairUsd: futurePowerLawFair,
        ratioToFuturePowerLaw: Math.round((targetPriceUsd / Math.max(1, futurePowerLawFair)) * 100) / 100,
        distanceTo200wFloorPct:
          Math.round(((targetPriceUsd - unified.floorSma200w) / unified.floorSma200w) * 1000) / 10,
      },
    };

    return {
      summary: `$${Math.round(targetPriceUsd).toLocaleString()} (${horizonDays}D): Z=${data.sigmaMoveZ}σ | Touch ~${pTouchAnytimeInHorizonPct}%`,
      data,
    };
  }

  if (name === 'navigate_terminal') {
    const validTabs: ActiveTab[] = [
      'valuation',
      'candles',
      'models',
      'derivatives',
      'quant',
      'research',
      'verify',
      'portfolio',
      'settings',
    ];
    const targetTab: ActiveTab = validTabs.includes(args.tab as ActiveTab)
      ? (args.tab as ActiveTab)
      : 'valuation';
    state.setActiveTab(targetTab);

    if (targetTab === 'models' && args.radarSubTab) {
      const validSubs: RadarSubTab[] = ['peak', 'cone', 'downside', 'halving_miners'];
      if (validSubs.includes(args.radarSubTab as RadarSubTab)) {
        state.setActiveRadarSubTab(args.radarSubTab as RadarSubTab);
      }
    }

    if (targetTab === 'candles') {
      const req: Parameters<typeof state.requestChartView>[0] = {};
      if (args.chartResolution === '1D' || args.chartResolution === '1W') {
        req.resolution = args.chartResolution;
      }
      if (
        args.chartOscillator === 'none' ||
        args.chartOscillator === 'mvrv' ||
        args.chartOscillator === 'puell' ||
        args.chartOscillator === 'mayer' ||
        args.chartOscillator === 'rsi'
      ) {
        req.activeOscillator = args.chartOscillator;
      }
      if (Array.isArray(args.visibleModels)) {
        req.visibleModels = args.visibleModels.map(String);
      }
      if (Object.keys(req).length > 0) {
        state.requestChartView(req);
      }
    }

    return {
      summary: `Switched view -> /${targetTab === 'valuation' ? '' : targetTab}`,
      data: {
        navigatedTab: targetTab,
        radarSubTab: args.radarSubTab ?? null,
        chartResolution: args.chartResolution ?? null,
        chartOscillator: args.chartOscillator ?? null,
        visibleModels: args.visibleModels ?? null,
      },
    };
  }

  if (name === 'simulate_dca_scenario') {
    const rawScenario = String(args.scenario || '').toUpperCase();
    const mappedScenario = rawScenario === 'EUPHORIA' ? 'EUPHORIA_TOP' : rawScenario;
    const validScenarios: MarketScenarioPreset[] = ['LIVE', 'BEAR_TRAP', 'CYCLE_BOTTOM', 'EUPHORIA_TOP'];
    if (mappedScenario && validScenarios.includes(mappedScenario as MarketScenarioPreset)) {
      state.setActiveScenario(mappedScenario as MarketScenarioPreset);
    }
    if (typeof args.monthlyBudgetUsd === 'number' && args.monthlyBudgetUsd >= 10) {
      state.setUserBaseBudget(Math.round(args.monthlyBudgetUsd));
    }
    if (typeof args.dryPowderUsd === 'number' && args.dryPowderUsd >= 0) {
      state.setManualDryPowderUsd(Math.round(args.dryPowderUsd));
    }

    const updated = useTerminalStore.getState();
    const data: Record<string, unknown> = {
      activeScenario: updated.activeScenario,
      monthlyBudgetUsd: updated.userBaseBudget,
      manualDryPowderUsd: updated.manualDryPowderUsd,
      updatedPriceUsd: updated.ticker.price,
      confluenceScore: updated.confluenceResult?.totalScore ?? null,
      zone: updated.confluenceResult?.zone ?? null,
      recommendedMultiplier: updated.confluenceResult?.recommendedMultiplier ?? null,
      weeklyTotalUsd: updated.confluenceResult?.kellyTactical?.weeklyTotalUsd ?? null,
      limit1PriceUsd: updated.confluenceResult?.kellyTactical?.limit1Price ?? null,
      limit2PriceUsd: updated.confluenceResult?.kellyTactical?.limit2Price ?? null,
    };

    return {
      summary: `Scenario ${updated.activeScenario} ($${updated.userBaseBudget}/mo): Score ${data.confluenceScore}/100, ${data.recommendedMultiplier}x`,
      data,
    };
  }

  if (name === 'stage_dca_buy_order') {
    const spot = state.ticker.price > 0 ? state.ticker.price : 69500;
    const rawAmount = Number(args.amountUsd);
    const amountUsd = Number.isFinite(rawAmount) && rawAmount > 0 ? Math.round(rawAmount * 100) / 100 : 100;
    const rawLimit = Number(args.limitPriceUsd);
    const limitPriceUsd =
      Number.isFinite(rawLimit) && rawLimit > 1000 ? Math.round(rawLimit) : Math.round(spot);
    const rationale =
      typeof args.rationale === 'string' && args.rationale.trim()
        ? args.rationale.trim()
        : 'AI Quantitative DCA staging based on live Confluence & Orderbook support';

    const stagedOrder: StagedDcaOrderProposal = {
      id: `order_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      amountUsd,
      limitPriceUsd,
      btcEstimated: Math.round((amountUsd / limitPriceUsd) * 100000000) / 100000000,
      rationale,
      status: 'pending',
    };

    return {
      summary: `Staged Spot Proposal: $${amountUsd} @ $${limitPriceUsd.toLocaleString()} (~${stagedOrder.btcEstimated} BTC) — awaiting 1-click user confirmation`,
      data: {
        stagedOrder,
        requiresUserClickConfirmation: true,
      },
      stagedOrder,
    };
  }

  if (name === 'run_institutional_stress_test') {
    const unified = selectUnifiedFromTerminalState(state);
    const rawShock = Number(args.priceShockPct);
    const priceShockPct = Number.isFinite(rawShock)
      ? Math.max(-75, Math.min(150, Math.round(rawShock * 10) / 10))
      : -28;
    const rawDvolShock = Number(args.dvolShockPts);
    const dvolShockPts = Number.isFinite(rawDvolShock)
      ? Math.max(-30, Math.min(60, Math.round(rawDvolShock * 10) / 10))
      : 18;

    const spotBeforeUsd = Math.round(unified.livePrice);
    const shockedSpotUsd = Math.max(5000, Math.round(spotBeforeUsd * (1 + priceShockPct / 100)));
    const dvolBeforePct = Math.round(unified.institutionalInput.impliedVolDvol * 1000) / 10;
    const shockedDvolPct = Math.max(20, Math.round((dvolBeforePct + dvolShockPts) * 10) / 10);

    const dca200dUsd = Math.round(unified.geom200d || unified.sma200d);
    const floor200wMaUsd = Math.round(unified.floorSma200w);
    const trueMarketMeanUsd = Math.round(unified.trueMarketMeanPrice);
    const realizedPriceUsd = Math.round(unified.realizedPrice);
    const sth155dTrailingStopUsd = Math.round(unified.sthCostBasis * 0.98);

    const pctDiff = (px: number, anchor: number) =>
      anchor > 0 ? Math.round(((px - anchor) / anchor) * 1000) / 10 : 0;

    let activeFloorZone:
      | 'ABOVE_200D_DCA'
      | 'BETWEEN_200D_AND_200W_MA'
      | 'LAYER1_200W_MA'
      | 'LAYER2_TRUE_MARKET_MEAN'
      | 'LAYER3_REALIZED_CAPITULATION' = 'ABOVE_200D_DCA';
    if (shockedSpotUsd <= realizedPriceUsd) {
      activeFloorZone = 'LAYER3_REALIZED_CAPITULATION';
    } else if (shockedSpotUsd <= trueMarketMeanUsd) {
      activeFloorZone = 'LAYER2_TRUE_MARKET_MEAN';
    } else if (shockedSpotUsd <= floor200wMaUsd) {
      activeFloorZone = 'LAYER1_200W_MA';
    } else if (shockedSpotUsd <= dca200dUsd) {
      activeFloorZone = 'BETWEEN_200D_AND_200W_MA';
    }

    const shockedMvrv = Math.round((shockedSpotUsd / Math.max(1000, realizedPriceUsd)) * 100) / 100;
    const shockedAviv = Math.round((shockedSpotUsd / Math.max(1000, trueMarketMeanUsd)) * 100) / 100;
    const shockedDesk = calculateInstitutionalCommandDesk({
      ...unified.institutionalInput,
      spotPrice: shockedSpotUsd,
      mvrv: shockedMvrv,
      avivRatio: shockedAviv,
      impliedVolDvol: shockedDvolPct / 100,
    });

    const totalBtc = Math.round((state.portfolioSummary?.totalBtc || 0) * 100000) / 100000;
    const portfolioValueBeforeUsd = Math.round(totalBtc * spotBeforeUsd);
    const portfolioValueAfterUsd = Math.round(totalBtc * shockedSpotUsd);
    const costBasisUsd = Math.round(state.portfolioSummary?.totalInvestedUsd || 0);
    const unrealizedPnlAfterUsd = portfolioValueAfterUsd - costBasisUsd;

    const hybridScaleOutStatus =
      shockedMvrv >= 2.15
        ? 'TIER1_2_LIMIT_PROFIT_TAKING'
        : shockedMvrv >= 1.85
          ? 'TIER1_ARMED_WATCH_STH_155D'
          : shockedSpotUsd < sth155dTrailingStopUsd
            ? 'ACCUMULATE_BELOW_STH_FLOOR'
            : 'HOLD_CORE_TRANCHES';

    const data: Record<string, unknown> = {
      priceShockPct,
      dvolShockPts,
      spotBeforeUsd,
      shockedSpotUsd,
      dvolBeforePct,
      shockedDvolPct,
      shockedMvrv,
      shockedAviv,
      activeFloorZone,
      floorDistancesPct: {
        vs200dDcaPct: pctDiff(shockedSpotUsd, dca200dUsd),
        vs200wMaFloorPct: pctDiff(shockedSpotUsd, floor200wMaUsd),
        vsTrueMarketMeanPct: pctDiff(shockedSpotUsd, trueMarketMeanUsd),
        vsRealizedPricePct: pctDiff(shockedSpotUsd, realizedPriceUsd),
      },
      shockedMarkovRegime: {
        regime: shockedDesk.regimeResult.regime,
        labelVi: shockedDesk.regimeResult.labelVi,
        labelEn: shockedDesk.regimeResult.labelEn,
        probabilityPct: shockedDesk.regimeResult.probabilityPct,
      },
      shockedKellyMultiplier: shockedDesk.kellyMultiplier,
      shockedRecommendedBuyUsd: Math.round(state.userBaseBudget * shockedDesk.kellyMultiplier),
      shockedOuConeP50Usd: Math.round(shockedDesk.cone90d.p50),
      sth155dTrailingStopUsd,
      hybridScaleOutStatus,
      portfolioImpact: {
        totalBtc,
        portfolioValueBeforeUsd,
        portfolioValueAfterUsd,
        portfolioDeltaUsd: portfolioValueAfterUsd - portfolioValueBeforeUsd,
        unrealizedPnlAfterUsd,
      },
    };

    return {
      summary: `Stress Test ${priceShockPct >= 0 ? `+${priceShockPct}` : priceShockPct}% ($${shockedSpotUsd.toLocaleString()}): Floor ${activeFloorZone} • Markov ${shockedDesk.regimeResult.regime} (${shockedDesk.regimeResult.probabilityPct}%) • Kelly ${shockedDesk.kellyMultiplier}x`,
      data,
    };
  }

  if (name === 'open_terminal_modal') {
    const modal = String(args.modal || '');
    if (modal === 'budget') state.setBudgetModalOpen(true);
    else if (modal === 'add_transaction') state.setAddTransactionModalOpen(true);
    else if (modal === 'binance_sync') state.setBinanceModalOpen(true);
    else if (modal === 'self_custody_swap') state.setSelfCustodyModalOpen(true);
    else if (modal === 'telegram_alert') state.setTelegramModalOpen(true);
    else if (modal === 'forecast_ledger') state.setForecastLedgerModalOpen(true);
    else if (modal === 'institutional_playbook') state.setInstitutionalModalOpen(true);

    return {
      summary: `Opened modal: ${modal}`,
      data: { openedModal: modal },
    };
  }

  if (name === 'run_econometric_hypothesis') {
    const validMethods: StatisticalMethodId[] = [
      'adf',
      'cointegration',
      'granger',
      'rolling_correlation',
      'regression',
      'event_study',
      'distribution',
      'autocorrelation',
      'seasonality',
      'correlation_matrix',
    ];
    const validVars: ResearchVariableId[] = [
      'close',
      'log_return',
      'forward_return',
      'rsi_14',
      'ema_spread',
      'hv_30',
      'atr_pct',
      'volume_zscore',
    ];
    const METHOD_ALIASES: Record<string, StatisticalMethodId> = { adf_test: 'adf', engle_granger: 'cointegration', granger_causality: 'granger', ols_regression: 'regression', variance_ratio: 'distribution', ljung_box: 'autocorrelation', jarque_bera: 'distribution' };
    const rawTest = String(args.testType || 'adf');
    const rawMethod = (METHOD_ALIASES[rawTest] ?? rawTest) as StatisticalMethodId;
    const method: StatisticalMethodId = validMethods.includes(rawMethod) ? rawMethod : 'adf';
    const rawX = String(args.varX || 'log_return') as ResearchVariableId;
    const rawY = String(args.varY || 'forward_return') as ResearchVariableId;
    const xVariable: ResearchVariableId = validVars.includes(rawX) ? rawX : 'log_return';
    const yVariable: ResearchVariableId = validVars.includes(rawY) ? rawY : 'forward_return';
    const rawWin = Number(args.windowDays);
    const lookback = Number.isFinite(rawWin) ? Math.max(60, Math.min(1800, Math.round(rawWin))) : 365;
    const sourceCandles =
      state.candles && state.candles.length >= 120 ? state.candles : HISTORICAL_DAILY_CANDLES;

    const exp = runStatisticalLabExperiment(sourceCandles, {
      method,
      xVariable,
      yVariable,
      lookback,
      window: 30,
      maxLag: 4,
      forecastHorizon: 7,
      corrMethod: 'pearson',
      significanceLevel: 0.05,
      thresholdSigma: 2,
    });

    const data: Record<string, unknown> = {
      method: exp.method,
      titleEn: exp.titleEn,
      titleVi: exp.titleVi,
      xVariable,
      yVariable,
      lookback,
      observations: exp.observations,
      pValue: exp.pValue,
      isSignificantAt5Pct: exp.isSignificant,
      summaryStats: exp.summaryStats,
      assumptionsEn: exp.assumptionsEn,
    };

    return {
      summary: `Hypothesis ${exp.method} (${xVariable} -> ${yVariable}, N=${exp.observations}): p=${exp.pValue ?? 'N/A'} (${exp.isSignificant ? 'Significant' : 'Not significant'})`,
      data,
    };
  }

  if (name === 'get_v3_execution_plan') {
    const unified = selectUnifiedFromTerminalState(state);
    const instDesk = calculateInstitutionalCommandDesk(unified.institutionalInput);
    const rawBudget = Number(args.budgetUsd);
    const baseBudgetUsd =
      Number.isFinite(rawBudget) && rawBudget >= 10 ? Math.round(rawBudget) : state.userBaseBudget;
    const spot = unified.livePrice > 0 ? unified.livePrice : 69500;
    const p2pRate = unified.p2pRate || 25850;
    const etf7dUsdM = state.macro?.etfNetInflow7dUsd ?? null;
    const etfAbsorb7dRatio =
      etf7dUsdM !== null && spot > 1000
        ? Number(((etf7dUsdM * 1_000_000) / spot / (7 * 450)).toFixed(2))
        : null;
    const distBearProb = instDesk.regimeResult.probabilities?.DISTRIBUTION_BEAR;
    const hmmBearishProb =
      typeof distBearProb === 'number' && Number.isFinite(distBearProb)
        ? Number((distBearProb > 1 ? distBearProb / 100 : distBearProb).toFixed(3))
        : 0.25;
    const liveLongMagnetUsd =
      state.institutionalDerivatives?.liquidation_heatmap?.top_long_magnet?.priceUsd ?? null;
    const liveSkew25dPct =
      state.institutionalDerivatives?.options_surface?.put_call_25d_skew_pct ??
      state.deribitOptions?.putCall25DeltaSkewPct ??
      null;
    const pillarMult = Number(
      (
        state.quantMaster?.dcaMultiplier ??
        state.confluenceResult?.recommendedMultiplier ??
        1.0
      ).toFixed(2)
    );

    const plan = computeSharedAllocation(
      {
        dateUtc: new Date().toISOString().slice(0, 10),
        spotPrice: spot,
        realizedPrice: unified.realizedPrice,
        trueMarketMeanPrice: unified.trueMarketMeanPrice,
        sthRealizedPrice: unified.sthCostBasis,
        sma200w: unified.floorSma200w,
        mvrvRatio: unified.mvrv,
        rsi14w: state.quantMaster?.axes?.weeklyRsi?.rawValue ?? 38,
        pillarMultiplier: pillarMult,
        kellyMultiplier: Number(instDesk.kellyMultiplier.toFixed(2)),
        hmmBearishProb,
        etfAbsorb7dRatio,
        longMagnetPrice: liveLongMagnetUsd,
        skew25dPct: liveSkew25dPct,
      },
      baseBudgetUsd
    );

    const data: Record<string, unknown> = {
      baseBudgetUsd,
      totalBudgetUsd: plan.totalBudgetUsd,
      totalBudgetVnd: Math.round(plan.totalBudgetUsd * p2pRate),
      valuationMultiplier: plan.valuationMultiplier,
      isGateLocked: plan.isGateLocked,
      maxGateCap: plan.maxGateCap,
      headwindIndex: plan.headwindIndex,
      activeHeadwindSignals: plan.activeHeadwindSignals,
      liveLongMagnetUsd,
      liveSkew25dPct,
      formulaBreakdown: plan.formulaBreakdown,
      tranches: plan.tranches.map((t) => ({
        ...t,
        amountVnd: Math.round(t.amountUsd * p2pRate),
        estBtc: Number((t.amountUsd / Math.max(1, t.limitPriceUsd)).toFixed(6)),
      })),
    };

    return {
      summary: `V3 Plan ($${baseBudgetUsd} base): ${plan.valuationMultiplier}x = $${plan.totalBudgetUsd} (Headwind ${(plan.headwindIndex * 100).toFixed(0)}%, 3 tiers)`,
      data,
    };
  }

  if (name === 'verify_ledger_proof') {
    const requestedDate =
      typeof args.dateUtc === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.dateUtc.trim())
        ? args.dateUtc.trim()
        : null;
    const ledger = state.edgeForecastLedger || [];
    const matched = requestedDate
      ? ledger.find((e) => (e.timestampUtc || '').startsWith(requestedDate)) ?? null
      : ledger[0] ?? null;

    const data: Record<string, unknown> = {
      totalSealedLoaded: ledger.length,
      serverChainVerified: state.edgeLedgerVerified,
      requestedDate: requestedDate ?? 'latest',
      verifyPagePath: '/verify',
      entry: matched
        ? {
            index: matched.index,
            timestampUtc: matched.timestampUtc,
            spotPriceUsd: matched.currentPrice,
            dvol: matched.dvol,
            confluenceScore: matched.confluenceScore,
            entryHash: matched.entryHash,
            prevEntryHash: matched.prevEntryHash,
            quantiles30D: matched.quantiles30D,
            events: matched.events,
            hashVerified: matched.hashVerified ?? true,
          }
        : null,
    };

    return {
      summary: matched
        ? `Ledger #${matched.index} (${matched.timestampUtc.slice(0, 10)}): SHA-256 ${matched.entryHash.slice(0, 14)}… verified=${state.edgeLedgerVerified}`
        : `Ledger has ${ledger.length} entries loaded (visit /verify for full browser SHA-256 + Merkle audit)`,
      data,
    };
  }

  if (name === 'simulate_scale_out_tax_plan') {
    const unified = selectUnifiedFromTerminalState(state);
    const spot = unified.livePrice > 0 ? unified.livePrice : 69500;
    const p2pRate = unified.p2pRate || 25850;
    const rawHoldings = Number(args.holdingsBtc);
    const holdingsBtc =
      Number.isFinite(rawHoldings) && rawHoldings > 0
        ? rawHoldings
        : state.portfolioSummary?.totalBtc > 0
          ? state.portfolioSummary.totalBtc
          : 0.25;
    const rawAvgCost = Number(args.avgCostUsd);
    const avgCostUsd =
      Number.isFinite(rawAvgCost) && rawAvgCost > 100
        ? rawAvgCost
        : state.portfolioSummary?.averageBuyPriceUsd > 0
          ? state.portfolioSummary.averageBuyPriceUsd
          : spot;

    const plan = generateScaleOutPlan(
      spot,
      unified.realizedPrice,
      holdingsBtc,
      unified.trueMarketMeanPrice,
      4,
      { sth155dVwap: unified.sthCostBasis, mvrvRatio: unified.mvrv }
    );

    const totalCostUsd = holdingsBtc * avgCostUsd;
    const tranches = plan.map((t) => {
      const targetPrice = t.triggerPrice || spot * 2;
      const btcToSell = holdingsBtc * (t.percentage / 100);
      const proceedsUsd = Math.round(btcToSell * targetPrice);
      const costPortionUsd = Math.round(btcToSell * avgCostUsd);
      const realizedProfitUsd = proceedsUsd - costPortionUsd;
      return {
        tier: t.tier ?? t.trancheNumber,
        label: t.name ?? `Tier ${t.trancheNumber}`,
        allocationPct: t.percentage,
        targetPriceUsd: Math.round(targetPrice),
        btcAmount: Number(btcToSell.toFixed(6)),
        proceedsUsd,
        proceedsVnd: Math.round(proceedsUsd * p2pRate),
        estimatedProfitUsd: realizedProfitUsd,
        isPermanentHold: !t.triggerPrice,
      };
    });

    const data: Record<string, unknown> = {
      holdingsBtc: Number(holdingsBtc.toFixed(6)),
      avgCostUsd: Math.round(avgCostUsd),
      totalCostUsd: Math.round(totalCostUsd),
      liveSpotUsd: Math.round(spot),
      p2pUsdtVndRate: p2pRate,
      tranches,
      note: 'Estimated P2P VND proceeds before exchange/P2P spread (~0.1% spot fee). Keep 15% core cold storage across cycles.',
    };

    return {
      summary: `Scale-Out Plan (${holdingsBtc.toFixed(4)} BTC @ $${Math.round(avgCostUsd).toLocaleString()} WAC): 5 MVRV tiers + 15% Cold Reserve`,
      data,
    };
  }

  return {
    summary: `Unknown tool: ${name}`,
    data: { error: `Unknown tool ${name}` },
  };
}

export function buildOfflineQuantFallbackReply(
  question: string,
  locale: 'vi' | 'en',
  telemetry: Record<string, unknown>
): string {
  const mkt = (telemetry.market || {}) as Record<string, unknown>;
  const conf = (telemetry.confluenceAndDca || {}) as Record<string, unknown>;
  const cyc = (telemetry.cycleAndOnChain || {}) as Record<string, unknown>;
  const fred = (telemetry.macroFredAndMempool || {}) as Record<string, unknown>;
  const inst = (telemetry.institutionalQuant || {}) as Record<string, unknown>;
  const markov = (inst.markov4State || {}) as Record<string, unknown>;
  const ou = (inst.ouMeanRevertingCone90d || {}) as Record<string, unknown>;
  const kelly = (inst.volTargetedKelly || {}) as Record<string, unknown>;
  const oos = (inst.outOfSampleTearsheet || {}) as Record<string, unknown>;
  const isSimple = telemetry.experienceMode === 'simple';

  if (isSimple) {
    const score = Number(conf.masterCycleScore6Pillar0to100 ?? conf.tacticalConfluenceScore0to100 ?? 50);
    const verdictVi =
      score >= 70
        ? 'Vùng giá tốt để mua tích lũy định kỳ'
        : score >= 50
          ? 'Vùng giá hợp lý — cứ mua đều theo kế hoạch'
          : 'Thị trường đang hơi nóng — nên thận trọng và giữ tiền mặt';
    const verdictEn =
      score >= 70
        ? 'Attractive long-term buying zone'
        : score >= 50
          ? 'Fair value zone — steady DCA plan works well'
          : 'Market is running hot — stay cautious and preserve cash';

    if (locale === 'vi') {
      return [
        `⚠️ **Trợ lý AI đám mây tạm gián đoạn** — Tóm tắt nhanh dễ hiểu từ dữ liệu trực tiếp trên màn hình:`,
        `- **Đánh giá hiện tại**: BTC đang ở **$${Number(mkt.priceUsd || 0).toLocaleString()}** | Điểm cơ hội **${score}/100** → *${verdictVi}*.`,
        `- **Gợi ý mua định kỳ**: Khoảng **$${Number(kelly.recommendedTrancheUsd || conf.weeklyTotalUsd || 0).toLocaleString()}/kỳ** (hệ số **${kelly.kellyMultiplier ?? conf.tacticalMultiplier ?? 1}x** so với ngân sách gốc).`,
        `- **Vùng giá dự kiến 90 ngày**: Thấp khoảng **$${Number(ou.p10Usd || 0).toLocaleString()}**, trung bình **$${Number(ou.p50MedianUsd || 0).toLocaleString()}**, lạc quan **$${Number(ou.p90Usd || 0).toLocaleString()}**. Mốc sàn dài hạn 4 năm ở **$${Number(cyc.floor200wMaUsd || 0).toLocaleString()}**.`,
        `- *Câu hỏi của bạn*: "${question.slice(0, 120)}" — Bạn có thể thử gửi lại sau vài giây để nhận phân tích chi tiết hơn.`,
      ].join('\n');
    }

    return [
      `⚠️ **Cloud AI Temporarily Unreachable** — Plain-language summary from your live screen data:`,
      `- **Current Verdict**: BTC is at **$${Number(mkt.priceUsd || 0).toLocaleString()}** | Opportunity Score **${score}/100** → *${verdictEn}*.`,
      `- **Suggested Periodic Buy**: Around **$${Number(kelly.recommendedTrancheUsd || conf.weeklyTotalUsd || 0).toLocaleString()}/period** (**${kelly.kellyMultiplier ?? conf.tacticalMultiplier ?? 1}x** base budget).`,
      `- **Expected 90-Day Range**: Conservative **$${Number(ou.p10Usd || 0).toLocaleString()}**, base **$${Number(ou.p50MedianUsd || 0).toLocaleString()}**, optimistic **$${Number(ou.p90Usd || 0).toLocaleString()}** (4-year long-term floor near **$${Number(cyc.floor200wMaUsd || 0).toLocaleString()}**).`,
    ].join('\n');
  }

  if (locale === 'vi') {
    return [
      `⚠️ **Kết nối Cloud AI tạm gián đoạn** — Chế độ tổng hợp định lượng cục bộ (**Offline SSOT Engine · Institutional**) phản hồi từ dữ liệu live:`,
      `- **Spot & Confluence / Markov 4 Trạng thái**: BTC **$${Number(mkt.priceUsd || 0).toLocaleString()}** | Master Score **${conf.masterCycleScore6Pillar0to100 ?? '--'}/100** | Confluence **${conf.tacticalConfluenceScore0to100 ?? '--'}/100** | Markov **${markov.labelVi ?? markov.regime ?? '--'} (${markov.probabilityPct ?? '--'}%)**.`,
      `- **Optimal Kelly & Nón OU 90D**: Kelly **${kelly.kellyMultiplier ?? '--'}x** (**$${Number(kelly.recommendedTrancheUsd || 0).toLocaleString()}**/kỳ • Payoff **${kelly.payoffRatio ?? '--'}x**) | OU Anchor **$${Number(ou.equilibriumPriceUsd || 0).toLocaleString()}** (P10–P50–P90: **$${Number(ou.p10Usd || 0).toLocaleString()} → $${Number(ou.p50MedianUsd || 0).toLocaleString()} → $${Number(ou.p90Usd || 0).toLocaleString()}**).`,
      `- **3 Lớp Sàn Giá Vốn**: 200W MA Floor **$${Number(cyc.floor200wMaUsd || 0).toLocaleString()}** | True Market Mean **$${Number(kelly.trueMarketMeanUsd || 0).toLocaleString()}** | Realized **$${Number(cyc.realizedPriceUsd || 0).toLocaleString()}** (MVRV **${cyc.mvrvRatio ?? '--'}**).`,
      `- **Walk-Forward OOS Tearsheet**: Sharpe **${oos.quantSharpe ?? '--'}** | Sortino **${oos.quantSortino ?? '--'}** | Brier Score **${oos.brierScore ?? '--'}** | US10Y **${fred.us10yYieldPct ?? '--'}%**.`,
      `- *Gợi ý cho câu hỏi*: "${question.slice(0, 120)}" — Vui lòng thử lại sau vài giây hoặc thêm BYOK API Key (Gemini/OpenAI/OpenRouter) trong biểu tượng chìa khóa.`,
    ].join('\n');
  }

  return [
    `⚠️ **Cloud AI Temporarily Unreachable** — Offline SSOT Engine (Institutional) synthesis:`,
    `- **Spot & Confluence / Markov**: BTC **$${Number(mkt.priceUsd || 0).toLocaleString()}** | Confluence **${conf.tacticalConfluenceScore0to100 ?? '--'}/100** | Markov **${markov.labelEn ?? markov.regime ?? '--'} (${markov.probabilityPct ?? '--'}%)**.`,
    `- **Kelly & 90D OU Cone**: Kelly **${kelly.kellyMultiplier ?? '--'}x** (**$${Number(kelly.recommendedTrancheUsd || 0).toLocaleString()}**/tranche • Payoff **${kelly.payoffRatio ?? '--'}x**) | Anchor **$${Number(ou.equilibriumPriceUsd || 0).toLocaleString()}** (P10–P50–P90: **$${Number(ou.p10Usd || 0).toLocaleString()} → $${Number(ou.p50MedianUsd || 0).toLocaleString()} → $${Number(ou.p90Usd || 0).toLocaleString()}**).`,
    `- **3-Layer Cost Floors**: 200W MA **$${Number(cyc.floor200wMaUsd || 0).toLocaleString()}** | True Market Mean **$${Number(kelly.trueMarketMeanUsd || 0).toLocaleString()}** | MVRV **${cyc.mvrvRatio ?? '--'}**.`,
    `- **OOS Tearsheet**: Sharpe **${oos.quantSharpe ?? '--'}** | Sortino **${oos.quantSortino ?? '--'}** | Brier **${oos.brierScore ?? '--'}**.`,
  ].join('\n');
}

interface WorkerChatApiMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string | null;
  name?: string;
  tool_call_id?: string;
  tool_calls?: {
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }[];
}

export interface RunQuantAiTurnOptions {
  history: AiChatMessage[];
  userPrompt: string;
  locale: 'vi' | 'en';
  modelTier: AiModelTier;
  abortSignal?: AbortSignal;
  onDelta: (chunk: string) => void;
  onReasoning?: (chunk: string) => void;
  onToolTrace?: (trace: AiToolTraceItem) => void;
  onStagedOrder?: (order: StagedDcaOrderProposal) => void;
  onMeta?: (meta: { model: string; provider: string }) => void;
}

export interface RunQuantAiTurnResult {
  content: string;
  reasoning: string | null;
  modelUsed: string;
  provider: string;
  latencyMs: number;
  isOfflineFallback: boolean;
  toolTraces: AiToolTraceItem[];
  stagedOrder?: StagedDcaOrderProposal;
}

async function consumeSseResponse(
  res: Response,
  callbacks: {
    onDelta: (chunk: string) => void;
    onReasoning?: (chunk: string) => void;
    onMeta?: (meta: { model: string; provider: string }) => void;
  }
): Promise<{ content: string; reasoning: string | null; modelUsed: string; provider: string }> {
  if (!res.body) {
    throw new Error('SSE stream missing response body');
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let reasoningAccum = '';
  let modelUsed = '@cf/google/gemma-4-26b-a4b-it';
  let provider = 'cloudflare_workers_ai';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIndex = buffer.indexOf('\n\n');
    while (sepIndex !== -1) {
      const eventBlock = buffer.slice(0, sepIndex);
      buffer = buffer.slice(sepIndex + 2);
      for (const line of eventBlock.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const jsonPart = trimmed.slice(5).trim();
        if (!jsonPart || jsonPart === '[DONE]') continue;
        try {
          const evt = JSON.parse(jsonPart) as {
            type?: string;
            text?: string;
            reasoning?: string;
            model?: string;
            provider?: string;
            error?: string;
          };
          if (evt.type === 'meta') {
            if (evt.model) modelUsed = evt.model;
            if (evt.provider) provider = evt.provider;
            callbacks.onMeta?.({ model: modelUsed, provider });
          } else if (evt.type === 'delta') {
            if (evt.reasoning) {
              reasoningAccum += evt.reasoning;
              callbacks.onReasoning?.(evt.reasoning);
            }
            if (evt.text) {
              content += evt.text;
              callbacks.onDelta(evt.text);
            }
          } else if (evt.type === 'error' && evt.error) {
            throw new Error(evt.error);
          }
        } catch (parseErr) {
          if (parseErr instanceof SyntaxError) continue;
          throw parseErr;
        }
      }
      sepIndex = buffer.indexOf('\n\n');
    }
  }

  return {
    content: content.trim(),
    reasoning: reasoningAccum.trim() || null,
    modelUsed,
    provider,
  };
}

/**
 * When a user clicks "Ask AI" during initial app cold-boot while live Binance/Edge
 * market data is actively hydrating, wait briefly for hydration to settle so the AI
 * does not reason over pre-hydration fallback seed prices.
 */
export async function waitForInitialHydrationIfLoading(
  signal?: AbortSignal,
  maxWaitMs = 4500
): Promise<void> {
  const initial = useQuantTerminalStore.getState();
  if (!initial.isLoadingRealData || initial.realCyclePoints.length > 0) {
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    let unsubscribe: () => void = () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      unsubscribe();
      signal?.removeEventListener('abort', finish);
      resolve();
    };

    timer = setTimeout(finish, maxWaitMs);
    unsubscribe = useQuantTerminalStore.subscribe((next) => {
      if (!next.isLoadingRealData || next.realCyclePoints.length > 0) {
        finish();
      }
    });

    const latest = useQuantTerminalStore.getState();
    if (signal?.aborted || !latest.isLoadingRealData || latest.realCyclePoints.length > 0) {
      finish();
    } else {
      signal?.addEventListener('abort', finish, { once: true });
    }
  });
}

/**
 * Multi-turn client ReAct agent:
 * - Hydrates live SSOT telemetry
 * - Runs up to 3 tool-execution rounds against local store & quant math engines
 * - Streams final synthesis live over Edge SSE
 */
export async function runQuantAiAgentTurn(
  opts: RunQuantAiTurnOptions
): Promise<RunQuantAiTurnResult> {
  const startedAt = Date.now();
  await waitForInitialHydrationIfLoading(opts.abortSignal);
  const telemetry = collectTerminalTelemetrySnapshot();
  const byok = getSessionByokConfig();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (byok) {
    headers['X-AI-Provider'] = byok.provider;
    headers['X-AI-Key'] = byok.apiKey;
    if (byok.model) headers['X-AI-Model'] = byok.model;
  }

  const wireMessages: WorkerChatApiMessage[] = [
    ...opts.history
      .filter((m) => !m.isStreaming && m.content.trim().length > 0)
      .slice(-8)
      .map((m) => ({
        role: m.role,
        content: m.content,
      })),
    { role: 'user', content: opts.userPrompt },
  ];

  const allTraces: AiToolTraceItem[] = [];
  const emittedTextChunks: string[] = [];
  let latestStagedOrder: StagedDcaOrderProposal | undefined;
  let modelUsed = '@cf/google/gemma-4-26b-a4b-it';
  let provider = byok ? `byok_${byok.provider}` : 'cloudflare_workers_ai';
  let reasoning: string | null = null;

  try {
    for (let round = 0; round < 3; round++) {
      const res = await fetch(`${EDGE_WORKER_BASE}/api/ai/chat`, {
        method: 'POST',
        headers,
        signal: opts.abortSignal,
        body: JSON.stringify({
          locale: opts.locale,
          experienceMode: useTerminalStore.getState().experienceMode,
          modelTier: opts.modelTier,
          stream: false,
          enableTools: true,
          telemetry: collectTerminalTelemetrySnapshot(),
          messages: wireMessages,
        }),
      });

      if (!res.ok) {
        const errPayload = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errPayload.error || `HTTP ${res.status}`);
      }

      const json = (await res.json()) as {
        reply?: string;
        reasoningSummary?: string | null;
        toolCalls?: {
          id: string;
          type: 'function';
          function: { name: string; arguments: string };
        }[];
        modelUsed?: string;
        provider?: string;
      };

      if (json.modelUsed) modelUsed = json.modelUsed;
      if (json.provider) provider = json.provider;
      opts.onMeta?.({ model: modelUsed, provider });

      if (json.reasoningSummary) {
        reasoning = reasoning ? `${reasoning}\n\n${json.reasoningSummary}` : json.reasoningSummary;
        opts.onReasoning?.(json.reasoningSummary);
      }

      const toolCalls = Array.isArray(json.toolCalls) ? json.toolCalls : [];
      const replyText = (json.reply || '').trim();
      if (replyText) {
        const sep = emittedTextChunks.length > 0 ? '\n\n' : '';
        emittedTextChunks.push(replyText);
        opts.onDelta(`${sep}${replyText}`);
      }

      if (toolCalls.length === 0) {
        if (emittedTextChunks.length > 0) {
          return {
            content: emittedTextChunks.join('\n\n'),
            reasoning,
            modelUsed,
            provider,
            latencyMs: Date.now() - startedAt,
            isOfflineFallback: false,
            toolTraces: allTraces,
            stagedOrder: latestStagedOrder,
          };
        }
        break;
      }

      // Append assistant tool-call request turn, execute every tool on client stores, and loop!
      wireMessages.push({
        role: 'assistant',
        content: replyText,
        tool_calls: toolCalls,
      });

      for (const tc of toolCalls) {
        const parsedArgs = parseToolArgs(tc.function.arguments);
        const trace: AiToolTraceItem = {
          id: tc.id,
          name: tc.function.name,
          args: parsedArgs,
          status: 'running',
          summary: `Running ${tc.function.name}...`,
        };
        opts.onToolTrace?.(trace);

        if (tc.function.name === 'verify_ledger_proof') {
          const curLedger = useTerminalStore.getState().edgeForecastLedger;
          if (!curLedger || curLedger.length === 0) {
            const fetched = await fetchVerifyProofBundle(
              typeof parsedArgs.dateUtc === 'string' ? parsedArgs.dateUtc : undefined
            ).catch(() => null);
            if (fetched && Array.isArray(fetched.entries) && fetched.entries.length > 0) {
              useQuantTerminalStore.setState({
                edgeForecastLedger: fetched.entries,
                edgeLedgerVerified: Boolean(fetched.chainVerified),
              });
            }
          }
        }

        const execResult = executeClientQuantTool(tc.function.name, tc.function.arguments);
        trace.status = 'completed';
        trace.summary = execResult.summary;
        trace.data = execResult.data;
        allTraces.push(trace);
        opts.onToolTrace?.(trace);

        if (execResult.stagedOrder) {
          latestStagedOrder = execResult.stagedOrder;
          opts.onStagedOrder?.(execResult.stagedOrder);
        }

        wireMessages.push({
          role: 'tool',
          name: tc.function.name,
          tool_call_id: tc.id,
          content: JSON.stringify(execResult.data),
        });
      }
    }

    // Final Streaming SSE Synthesis Round after tools finish (real token streaming!)
    const streamRes = await fetch(`${EDGE_WORKER_BASE}/api/ai/chat`, {
      method: 'POST',
      headers,
      signal: opts.abortSignal,
      body: JSON.stringify({
        locale: opts.locale,
        experienceMode: useTerminalStore.getState().experienceMode,
        modelTier: opts.modelTier,
        stream: true,
        enableTools: false,
        telemetry: collectTerminalTelemetrySnapshot(),
        messages: wireMessages,
      }),
    });

    if (!streamRes.ok) {
      throw new Error(`SSE synthesis HTTP ${streamRes.status}`);
    }

    let separatedForStream = false;
    const streamed = await consumeSseResponse(streamRes, {
      onDelta: (chunk) => {
        if (!separatedForStream && emittedTextChunks.length > 0 && chunk) {
          separatedForStream = true;
          opts.onDelta(`\n\n${chunk}`);
        } else {
          opts.onDelta(chunk);
        }
      },
      onReasoning: opts.onReasoning,
      onMeta: opts.onMeta,
    });

    const combinedContent = [...emittedTextChunks, streamed.content].filter(Boolean).join('\n\n');

    return {
      content: combinedContent,
      reasoning: streamed.reasoning || reasoning,
      modelUsed: streamed.modelUsed || modelUsed,
      provider: streamed.provider || provider,
      latencyMs: Date.now() - startedAt,
      isOfflineFallback: false,
      toolTraces: allTraces,
      stagedOrder: latestStagedOrder,
    };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw err;
    }
    const offlineText = buildOfflineQuantFallbackReply(opts.userPrompt, opts.locale, telemetry);
    opts.onDelta(offlineText);
    return {
      content: offlineText,
      reasoning: null,
      modelUsed: 'offline-ssot-fallback',
      provider: 'local_fallback',
      latencyMs: Date.now() - startedAt,
      isOfflineFallback: true,
      toolTraces: allTraces,
      stagedOrder: latestStagedOrder,
    };
  }
}

/**
 * Progressive-enhancement WebMCP (`navigator.modelContext`) bridge for supporting Chrome AI browsers.
 */
let webMcpRegistered = false;
export function registerWebMcpTools(): void {
  if (webMcpRegistered || typeof navigator === 'undefined') return;
  const navAny = navigator as unknown as {
    modelContext?: {
      registerTool?: (tool: {
        name: string;
        description: string;
        inputSchema: Record<string, unknown>;
        execute: (args: Record<string, unknown>) => Promise<unknown> | unknown;
      }) => void;
    };
  };
  if (!navAny.modelContext?.registerTool) return;

  try {
    navAny.modelContext.registerTool({
      name: 'get_quant_telemetry',
      description: 'Read live SSOT Bitcoin spot, on-chain valuation, Deribit options, FRED macro, and Confluence metrics.',
      inputSchema: { type: 'object', properties: {} },
      execute: () => collectTerminalTelemetrySnapshot(),
    });
    navAny.modelContext.registerTool({
      name: 'run_custom_backtest',
      description: 'Run BTC DCA historical backtest vs Gold SJC & VND Bank Savings.',
      inputSchema: {
        type: 'object',
        properties: {
          startDate: { type: 'string' },
          monthlyBudgetUsd: { type: 'number' },
          strategy: { type: 'string' },
        },
      },
      execute: (args) => executeClientQuantTool('run_custom_backtest', args).data,
    });
    navAny.modelContext.registerTool({
      name: 'compute_price_target_odds',
      description: 'Compute Student-t / DVOL sigma probability and valuation multiples at a target BTC price.',
      inputSchema: {
        type: 'object',
        properties: {
          targetPriceUsd: { type: 'number' },
          horizonDays: { type: 'number' },
        },
        required: ['targetPriceUsd', 'horizonDays'],
      },
      execute: (args) => executeClientQuantTool('compute_price_target_odds', args).data,
    });
    navAny.modelContext.registerTool({
      name: 'bitcoin_quant_run_institutional_stress_test',
      description: 'Simulate simultaneous BTC price shock % and DVOL volatility spike against 3-layer cost-basis floors (200W MA, True Market Mean, Realized), 4-state Markov transition, Fractional Kelly multiplier, and STH 155D trailing stop.',
      inputSchema: {
        type: 'object',
        properties: {
          priceShockPct: { type: 'number' },
          dvolShockPts: { type: 'number' },
        },
        required: ['priceShockPct'],
      },
      execute: (args) => executeClientQuantTool('run_institutional_stress_test', args).data,
    });
    navAny.modelContext.registerTool({
      name: 'run_econometric_hypothesis',
      description: 'Run MacKinnon (2010) ADF/Engle-Granger, Granger causality, OLS, or Student-t Event Study tests on historical BTC candles.',
      inputSchema: {
        type: 'object',
        properties: {
          testType: { type: 'string' },
          varX: { type: 'string' },
          varY: { type: 'string' },
          windowDays: { type: 'number' },
        },
        required: ['testType'],
      },
      execute: (args) => executeClientQuantTool('run_econometric_hypothesis', args).data,
    });
    navAny.modelContext.registerTool({
      name: 'get_v3_execution_plan',
      description: 'Compute the live 3-Tier Shared Allocation Kernel execution plan (Market Spot / Tactical Limit / Floor Limit).',
      inputSchema: {
        type: 'object',
        properties: {
          budgetUsd: { type: 'number' },
        },
      },
      execute: (args) => executeClientQuantTool('get_v3_execution_plan', args).data,
    });
    webMcpRegistered = true;
  } catch {
    // Non-standard WebMCP implementation or permission denied
  }
}
