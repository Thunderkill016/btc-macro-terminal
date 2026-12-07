import { useTerminalStore } from '../../store/useTerminalStore';
import { runBacktest } from '../../domain/quant/backtester';
import { calculatePowerLawFairValue, getDaysSinceGenesis } from '../../domain/quant/sharedCoreMath';
import { calculateInstitutionalCommandDesk } from '../../domain/quant/institutionalQuantEngine';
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
import type {
  ActiveTab,
  BacktestParams,
  MarketScenarioPreset,
  RadarSubTab,
} from '../../types';
import type {
  ClientToolExecutionOutput,
  StagedDcaOrderProposal,
} from './aiTypesAndSession';
import { selectUnifiedFromTerminalState } from './aiTelemetryBuilder';

export function parseToolArgs(rawArgs: string | Record<string, unknown>): Record<string, unknown> {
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
      summary: `$${Math.round(targetPriceUsd).toLocaleString('en-US')} (${horizonDays}D): Z=${data.sigmaMoveZ}σ | Touch ~${pTouchAnytimeInHorizonPct}%`,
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
    const unifiedScore =
      updated.quantMaster?.masterScore != null
        ? Math.round(updated.quantMaster.masterScore)
        : (updated.confluenceResult?.totalScore ?? null);
    const unifiedMult =
      updated.quantMaster?.dcaMultiplier ?? updated.confluenceResult?.recommendedMultiplier ?? null;
    const data: Record<string, unknown> = {
      activeScenario: updated.activeScenario,
      monthlyBudgetUsd: updated.userBaseBudget,
      manualDryPowderUsd: updated.manualDryPowderUsd,
      updatedPriceUsd: updated.ticker.price,
      confluenceScore: unifiedScore,
      zone: updated.quantMaster?.mode ?? updated.confluenceResult?.zone ?? null,
      recommendedMultiplier: unifiedMult,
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
      summary: `Staged Spot Proposal: $${amountUsd} @ $${limitPriceUsd.toLocaleString('en-US')} (~${stagedOrder.btcEstimated} BTC) — awaiting 1-click user confirmation`,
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
      summary: `Stress Test ${priceShockPct >= 0 ? `+${priceShockPct}` : priceShockPct}% ($${shockedSpotUsd.toLocaleString('en-US')}): Floor ${activeFloorZone} • Markov ${shockedDesk.regimeResult.regime} (${shockedDesk.regimeResult.probabilityPct}%) • Kelly ${shockedDesk.kellyMultiplier}x`,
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
    const METHOD_ALIASES: Record<string, StatisticalMethodId> = {
      adf_test: 'adf',
      engle_granger: 'cointegration',
      granger_causality: 'granger',
      ols_regression: 'regression',
      variance_ratio: 'distribution',
      ljung_box: 'autocorrelation',
      jarque_bera: 'distribution',
    };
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
      summary: `Scale-Out Plan (${holdingsBtc.toFixed(4)} BTC @ $${Math.round(avgCostUsd).toLocaleString('en-US')} WAC): 5 MVRV tiers + 15% Cold Reserve`,
      data,
    };
  }

  return {
    summary: `Unknown tool: ${name}`,
    data: { error: `Unknown tool ${name}` },
  };
}
