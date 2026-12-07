import {
  CandlestickData,
  DerivativesData,
  MacroData,
  BacktestParams,
} from '../types';
import {
  calculateOnChainMetrics,
  calculateTechnicalMetrics,
  computeConfluenceScore,
  computeProbabilisticForwardCone,
  computeSampleSkewAndKurtosis,
  computeCornishFisherQuantile,
  computeFirstPassageTouchProb7D,
  computeEWMAVolatility,
  computeSignalHistory30D,
} from '../domain/quant/quantEngine';
import { computeCycleSeriesForCandles } from '../domain/quant/cycleModelMath';
import { runBacktest } from '../domain/quant/backtester';
import { runAlphaLabBacktest, type AlphaLabConfig } from '../domain/quant/alphaLabEngine';
import {
  computeMarkovRegimeAnalysis,
  runStudentTJumpDiffusionMC,
  runWalkForwardCalibration,
} from '../domain/quant/modernForecastModels';
import {
  computeBmaModelRegistryConsensus,
  evaluateQuantModelRegistry,
} from '../domain/quant/research/quantModelFamilies';
import { runStatisticalLabExperiment } from '../domain/quant/research/statisticalLabEngine';
import { computeCausalLpplsIndicator } from '../domain/quant/lpplsBubbleEngine';
import type { StatisticalExperimentConfig } from '../domain/quant/research/mathAndFeatures';

export type QuantWorkerRequest =
  | {
      id: string;
      type: 'COMPUTE_CONFLUENCE_FULL';
      payload: {
        currentPrice: number;
        candles: CandlestickData[];
        derivatives: DerivativesData;
        macro: MacroData;
        realCyclePoints: any[];
        dcaBudget: number;
      };
    }
  | {
      id: string;
      type: 'COMPUTE_CORNISH_FISHER_CONES';
      payload: {
        currentPrice: number;
        powerLawFairValue: number;
        sigmaGKDaily: number;
        dvolIndex: number;
        floor200w: number;
        candles: CandlestickData[];
      };
    }
  | {
      id: string;
      type: 'COMPUTE_CYCLE_SERIES';
      payload: {
        candles: CandlestickData[];
      };
    }
  | {
      id: string;
      type: 'RUN_BACKTEST';
      payload: {
        params: BacktestParams;
        candles?: CandlestickData[];
      };
    }
  | {
      id: string;
      type: 'RUN_MODERN_FORECAST_SUITE';
      payload: {
        candles: CandlestickData[];
        spotPrice: number;
        dvolPct: number;
        floor200wUsd: number;
        powerLawFairUsd?: number;
        currentMvrvRatio?: number;
        ivTermSlope7d30dPct?: number | null;
        vixIndex?: number | null;
      };
    }
  | {
      id: string;
      type: 'EVALUATE_MODEL_REGISTRY';
      payload: {
        candles: CandlestickData[];
      };
    }
  | {
      id: string;
      type: 'RUN_STATISTICAL_EXPERIMENT';
      payload: {
        candles: CandlestickData[];
        config: StatisticalExperimentConfig;
      };
    }
  | {
      id: string;
      type: 'RUN_ALPHA_LAB_BACKTEST';
      payload: {
        config: AlphaLabConfig;
        candles?: CandlestickData[];
      };
    };

export type QuantWorkerResponse = {
  id: string;
  type: QuantWorkerRequest['type'];
  success: boolean;
  result?: any;
  error?: string;
};

/**
 * Synchronous execution handler shared by both Web Worker thread and Node/Test fallback
 */
export function executeQuantWorkerTaskSync(req: QuantWorkerRequest): any {
  switch (req.type) {
    case 'COMPUTE_CONFLUENCE_FULL': {
      const { currentPrice, candles, derivatives, macro, realCyclePoints, dcaBudget } = req.payload;
      const onChain = calculateOnChainMetrics(currentPrice);
      const technical = calculateTechnicalMetrics(candles, currentPrice);
      const weeklyBaseUsd = (dcaBudget * 0.70) / 4.33;
      const confluence = computeConfluenceScore(
        onChain,
        macro,
        technical,
        derivatives,
        [],
        0,
        0,
        candles,
        realCyclePoints,
        weeklyBaseUsd
      );
      return { onChain, technical, confluence };
    }
    case 'COMPUTE_CORNISH_FISHER_CONES': {
      const { currentPrice, powerLawFairValue, sigmaGKDaily, dvolIndex, floor200w, candles } =
        req.payload;
      const moments = computeSampleSkewAndKurtosis(candles, 365);
      const ewmaVol = computeEWMAVolatility(candles, 0.94);
      const sigmaEffectiveDaily = Number((0.60 * ewmaVol.dailyVol + 0.40 * sigmaGKDaily).toFixed(4));
      const zCF15 = computeCornishFisherQuantile(-1.0364, moments.skewnessClamped, moments.excessKurtosisClamped);
      const zCF50 = computeCornishFisherQuantile(0, moments.skewnessClamped, moments.excessKurtosisClamped);
      const zCF85 = computeCornishFisherQuantile(1.0364, moments.skewnessClamped, moments.excessKurtosisClamped);
      const cone = computeProbabilisticForwardCone(
        currentPrice,
        powerLawFairValue,
        sigmaGKDaily,
        dvolIndex,
        floor200w,
        candles
      );
      const touch1 = computeFirstPassageTouchProb7D(
        currentPrice,
        Math.round(currentPrice * 0.976),
        sigmaEffectiveDaily,
        0.0,
        0.0
      );
      const signalHistory = computeSignalHistory30D(candles, 71.4, 1.38, currentPrice);
      return {
        cone,
        moments,
        ewmaVol,
        sigmaEffectiveDaily,
        zCF15,
        zCF50,
        zCF85,
        touch1,
        signalHistory,
      };
    }
    case 'COMPUTE_CYCLE_SERIES': {
      return computeCycleSeriesForCandles(req.payload.candles);
    }
    case 'RUN_BACKTEST': {
      return runBacktest(req.payload.params, req.payload.candles);
    }
    case 'RUN_MODERN_FORECAST_SUITE': {
      const {
        candles,
        spotPrice,
        dvolPct,
        floor200wUsd,
        powerLawFairUsd,
        currentMvrvRatio,
        ivTermSlope7d30dPct,
        vixIndex,
      } = req.payload;
      const calibration = runWalkForwardCalibration(candles, 5);
      const blendedShortVol = Number(
        (calibration.garmanKlassVolPct * 0.45 + calibration.ewmaVolPct * 0.55).toFixed(2)
      );
      const monteCarlo = runStudentTJumpDiffusionMC({
        spotPrice,
        annualVolPct: blendedShortVol,
        dvolPct,
        floor200wUsd,
        powerLawFairUsd,
        conformalScale: calibration.conformalScaleFactor,
        paths: 1500,
        ivTermSlope7d30dPct,
        vixIndex,
      });
      const markovRegime = computeMarkovRegimeAnalysis(candles, currentMvrvRatio);
      const lppls = computeCausalLpplsIndicator(candles);
      const registryModels = evaluateQuantModelRegistry(candles);
      const bmaConsensus = computeBmaModelRegistryConsensus(registryModels);
      return {
        calibration,
        monteCarlo,
        markovRegime,
        lppls,
        bmaConsensus,
        computedAt: Date.now(),
      };
    }
    case 'EVALUATE_MODEL_REGISTRY': {
      return evaluateQuantModelRegistry(req.payload.candles);
    }
    case 'RUN_STATISTICAL_EXPERIMENT': {
      return runStatisticalLabExperiment(req.payload.candles, req.payload.config);
    }
    case 'RUN_ALPHA_LAB_BACKTEST': {
      return runAlphaLabBacktest(req.payload.config, req.payload.candles);
    }
    default:
      throw new Error('Unknown QuantWorkerRequest type');
  }
}

// Register Web Worker message listener when running inside a Worker context
if (typeof self !== 'undefined' && typeof (self as any).postMessage === 'function' && typeof window === 'undefined') {
  self.onmessage = (event: MessageEvent<QuantWorkerRequest>) => {
    const req = event.data;
    if (!req || !req.id || !req.type) return;
    try {
      const result = executeQuantWorkerTaskSync(req);
      const response: QuantWorkerResponse = {
        id: req.id,
        type: req.type,
        success: true,
        result,
      };
      (self as any).postMessage(response);
    } catch (err: any) {
      const response: QuantWorkerResponse = {
        id: req.id,
        type: req.type,
        success: false,
        error: err?.message || 'Worker calculation failed',
      };
      (self as any).postMessage(response);
    }
  };
}
