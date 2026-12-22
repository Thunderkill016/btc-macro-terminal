import type {
  CandlestickData,
  ModernForecastSuiteResult,
  OnChainData,
  PortfolioTransaction,
  TechnicalData,
  TickerData,
} from '../../types';
import { VIETNAM_FINANCIAL_BENCHMARKS } from '../../data/historicalSeed';
import { calculateAhr999Index } from '../../domain/quant/sharedCoreMath';
import {
  calculateDcaFairValueLine,
  calculateMasterCycleConfluence,
  calculateNetDailySpotOrderFlow,
  calculateOnChainMetrics,
  calculateTechnicalMetrics,
  computeConfluenceScore,
  deriveLatestRealizedPrice,
  generateScaleOutPlan,
  scanRecentIndicatorSignals,
} from '../../domain/quant/quantEngine';
import { calculateHistoricalSpotWinrate180D } from '../../domain/quant/backtester';
import { fetchAllQuantitativeData } from '../../services/api';
import {
  fetchLiveCointimeUtxo,
  readCachedCointimeUtxo,
} from '../../infrastructure/api/institutionalQuantClient';
import { runLatestQuantWorkerTask, runQuantWorkerTask } from '../../lib/quantWorkerClient';
import { useTickerStore } from '../useTickerStore';
import { STORAGE_PORTFOLIO_KEY, computePortfolioSummary } from './storePersistence';
import type { QuantTerminalState } from './storeTypes';

let lastQuantRecalcTime = 0;
let quantRecalcTimer: ReturnType<typeof setTimeout> | null = null;
let quantPipelineInFlight: Promise<void> | null = null;

export type RealtimeQuantSliceKeys =
  | 'recalculatePortfolioSummary'
  | 'recalculateQuantState'
  | 'setUserBaseBudget'
  | 'initRealtimeQuantPipeline'
  | 'executeSpotDca'
  | 'updateSpotTicker';

export function createRealtimeQuantActions(
  set: (
    partial:
      | Partial<QuantTerminalState>
      | ((state: QuantTerminalState) => Partial<QuantTerminalState>)
  ) => void,
  get: () => QuantTerminalState
): Pick<QuantTerminalState, RealtimeQuantSliceKeys> {
  return {
    recalculatePortfolioSummary: (spotPrice?: number) => {
      const price = spotPrice ?? useTickerStore.getState().ticker.price;
      const summary = computePortfolioSummary(get().transactions, price);
      set({ portfolioSummary: summary });
    },

    recalculateQuantState: (customPrice?: number) => {
      const state = get();
      const currentPrice = customPrice ?? useTickerStore.getState().ticker.price;
      const latestPoint =
        state.realCyclePoints.length > 0
          ? state.realCyclePoints[state.realCyclePoints.length - 1]
          : null;
      const sma200d = latestPoint?.sma200d || 73209;
      const fairValue = latestPoint?.powerLawFairValue || 88478;
      const geom200d = latestPoint?.geom200d || 72733;
      const realFloor200w = latestPoint?.sma200w || 68033;
      const realizedPrice = state.liveCoinMetrics?.realizedPrice || 53950;
      const liveUtxoTmm = (state.liveCoinMetrics as any)?.trueMarketMeanPrice;
      const liveUtxoSth = (state.liveCoinMetrics as any)?.sthRealizedPrice;
      const mvrvRatio = parseFloat((currentPrice / realizedPrice).toFixed(3));
      const mvrvZScore = parseFloat(((mvrvRatio - 1.0) * 2.33).toFixed(2));
      const realMayer = parseFloat((currentPrice / sma200d).toFixed(3));
      // SSOT: Use canonical Mod-AHR999 (Santostasi Power Law) matching sharedCoreMath, metricsSelector & Worker
      const realAhr999 = calculateAhr999Index(currentPrice, geom200d, fairValue);

      const baseOnChain = calculateOnChainMetrics(currentPrice);
      const onChain: OnChainData = {
        ...baseOnChain,
        powerLawExpValuation: fairValue,
        ahr999: realAhr999,
        mayerMultiple: realMayer,
        mvrvZScore,
        mvrvRatio,
        realizedPrice,
        trueMarketMeanPrice:
          typeof liveUtxoTmm === 'number' && liveUtxoTmm > 10000
            ? liveUtxoTmm
            : baseOnChain.trueMarketMeanPrice,
        sthRealizedPrice:
          typeof liveUtxoSth === 'number' && liveUtxoSth > 10000
            ? liveUtxoSth
            : baseOnChain.sthRealizedPrice,
        shortTermHolderCostBasis:
          typeof liveUtxoSth === 'number' && liveUtxoSth > 10000
            ? liveUtxoSth
            : baseOnChain.shortTermHolderCostBasis,
        puellMultiple: latestPoint?.puellMultiple || 0.98,
      };
      const baseTechnical = calculateTechnicalMetrics(state.candles, currentPrice);
      const technical: TechnicalData = {
        ...baseTechnical,
        sma200d,
        distanceTo200WMA: parseFloat(
          (((currentPrice - realFloor200w) / realFloor200w) * 100).toFixed(1)
        ),
      };
      const weeklyBaseDca = (state.dcaBudget * 0.7) / 4.33;
      const confluence = computeConfluenceScore(
        onChain,
        state.macro,
        technical,
        state.derivatives,
        [],
        useTickerStore.getState().ticker.change24h,
        0,
        state.candles,
        state.realCyclePoints,
        weeklyBaseDca
      );
      set({ confluenceResult: confluence });
    },

    setUserBaseBudget: (budget: number) => {
      const normalized = Number.isFinite(budget) && budget > 0 ? Math.round(budget) : 500;
      set((state) => ({
        userBaseBudget: normalized,
        dcaBudget: normalized,
        backtestParams: { ...state.backtestParams, monthlyBudgetUsd: normalized },
      }));
    },

    initRealtimeQuantPipeline: async () => {
      if (get().isQuantPipelineInitialized) return;
      if (quantPipelineInFlight) return quantPipelineInFlight;

      quantPipelineInFlight = (async () => {
        try {
          const [payload, cointimeUtxo] = await Promise.all([
            fetchAllQuantitativeData(),
            fetchLiveCointimeUtxo().catch(() => null),
          ]);
          const currentPrice =
            useTickerStore.getState().ticker.price ||
            (payload.dailyKlines.length > 0
              ? payload.dailyKlines[payload.dailyKlines.length - 1].close
              : 75925);

          const prevCoinMetrics = get().liveCoinMetrics as any;
          const cachedCointime = readCachedCointimeUtxo();

          const verifiedTmm =
            cointimeUtxo?.trueMarketMeanUtxoUsd && cointimeUtxo.trueMarketMeanUtxoUsd > 10000
              ? cointimeUtxo.trueMarketMeanUtxoUsd
              : cachedCointime?.trueMarketMeanUtxoUsd ??
                (typeof prevCoinMetrics?.trueMarketMeanPrice === 'number' &&
                prevCoinMetrics.trueMarketMeanPrice > 10000
                  ? prevCoinMetrics.trueMarketMeanPrice
                  : undefined);

          const verifiedSth =
            cointimeUtxo?.sthRealizedPriceUtxoUsd && cointimeUtxo.sthRealizedPriceUtxoUsd > 10000
              ? cointimeUtxo.sthRealizedPriceUtxoUsd
              : cachedCointime?.sthRealizedPriceUtxoUsd ??
                (typeof prevCoinMetrics?.sthRealizedPrice === 'number' &&
                prevCoinMetrics.sthRealizedPrice > 10000
                  ? prevCoinMetrics.sthRealizedPrice
                  : undefined);

          const realizedPrice =
            cointimeUtxo?.realizedPriceUtxoUsd && cointimeUtxo.realizedPriceUtxoUsd > 10000
              ? cointimeUtxo.realizedPriceUtxoUsd
              : cachedCointime?.realizedPriceUtxoUsd ??
                (typeof prevCoinMetrics?.realizedPrice === 'number' &&
                prevCoinMetrics.realizedPrice > 10000
                  ? prevCoinMetrics.realizedPrice
                  : deriveLatestRealizedPrice(payload.coinMetrics, 53950));

          const latestFng = payload.fearAndGreed?.[0];
          const master = calculateMasterCycleConfluence(
            currentPrice,
            payload.dailyKlines,
            payload.weeklyKlines,
            payload.coinMetrics,
            payload.fearAndGreed,
            Date.now(),
            {
              ...(verifiedTmm
                ? {
                    trueMarketMean: verifiedTmm,
                    avivRatio: Number((currentPrice / verifiedTmm).toFixed(2)),
                  }
                : {}),
              realizedPrice,
              ...(latestFng?.value != null ? { fearGreedIndex: latestFng.value } : {}),
              macrom2YoY: get().fredMacro?.usM2YoYPct ?? get().macro.globalM2YoY,
            }
          );
          const orderFlow = calculateNetDailySpotOrderFlow(payload.dailyKlines, 30);
          const dcaFairValueSeries = calculateDcaFairValueLine(payload.dailyKlines);
          const btcHoldings = get().portfolioSummary.totalBtc;
          const scaleOutPlan = generateScaleOutPlan(
            currentPrice,
            realizedPrice,
            btcHoldings,
            master.trueMarketMean
          );
          const recentSignals = scanRecentIndicatorSignals(
            payload.dailyKlines,
            payload.weeklyKlines,
            payload.fearAndGreed
          );
          const winrate180D = calculateHistoricalSpotWinrate180D(payload.dailyKlines);

          set((prev) => {
            // Avoid regressing full live confluence calculated with FRED M2 & hash ribbons
            const preserveLiveMaster = prev.isLiveDataSettled && prev.quantMaster != null;
            return {
              quantKlines: payload.dailyKlines,
              quantWeeklyKlines: payload.weeklyKlines,
              quantCoinMetrics: payload.coinMetrics,
              quantFearGreed: payload.fearAndGreed,
              quantMempoolFees: payload.mempoolFees,
              quantMaster: preserveLiveMaster ? prev.quantMaster : master,
              quantSpotOrderFlow: orderFlow,
              quantDcaFairValueSeries: dcaFairValueSeries,
              quantScaleOutPlan: scaleOutPlan,
              quantRecentSignals: recentSignals,
              quant180DWinrate: winrate180D,
              isQuantPipelineInitialized: true,
              ...(latestFng && Number.isFinite(latestFng.value)
                ? {
                    macro: {
                      ...prev.macro,
                      fearGreedIndex: latestFng.value,
                      fearGreedLabel: latestFng.value_classification as typeof prev.macro.fearGreedLabel,
                    },
                  }
                : {}),
              liveCoinMetrics: {
                realizedPrice,
                mvrv: parseFloat((currentPrice / Math.max(1, realizedPrice)).toFixed(3)),
                priceUsd: currentPrice,
                ...(verifiedTmm ? { trueMarketMeanPrice: verifiedTmm } : {}),
                ...(verifiedSth ? { sthRealizedPrice: verifiedSth } : {}),
            sthRealizedPriceDate: cointimeUtxo && cointimeUtxo.source !== 'd1_cached_cointime' &&
              cointimeUtxo.source !== 'unavailable' && cointimeUtxo.sthRealizedPriceUtxoUsd === verifiedSth
              ? cointimeUtxo.sthRealizedPriceDate : null,
                time:
                  payload.coinMetrics.length > 0
                    ? payload.coinMetrics[payload.coinMetrics.length - 1].time
                    : new Date().toISOString(),
              } as any,
            };
          });

          if (!get().modernForecastSuite) {
            const klineCandles: CandlestickData[] = payload.dailyKlines.map((k) => ({
              time: k.timeStr,
              open: k.open,
              high: k.high,
              low: k.low,
              close: k.close,
              volume: k.volume,
            }));
            const suiteCandles = klineCandles.length >= 320 ? klineCandles : get().candles;
            void runQuantWorkerTask<ModernForecastSuiteResult>({
              type: 'RUN_MODERN_FORECAST_SUITE',
              payload: {
                candles: suiteCandles,
                spotPrice: currentPrice,
                dvolPct: get().derivatives.dvolIndex || 40.5,
                floor200wUsd: master.axes.ma200w.sma200w || 68033,
                powerLawFairUsd: get().realCyclePoints.slice(-1)[0]?.powerLawFairValue || 88478,
                currentMvrvRatio: master.axes.mvrv.rawValue || 1.39,
              },
            }).then((suite) => {
              if (!get().modernForecastSuite) {
                set({ modernForecastSuite: suite });
              }
            }).catch(() => {});
          }
        } catch (err) {
          console.warn('[Quant Pipeline] Failed to initialize:', err);
        } finally {
          quantPipelineInFlight = null;
        }
      })();

      return quantPipelineInFlight;
    },

    executeSpotDca: (amountUsd: number, priceUsd: number) => {
      const state = get();
      const amountBtc = amountUsd / Math.max(1, priceUsd);
      const feeSats = (state.quantMempoolFees?.halfHourFee || 6) * 140;
      const feeUsd = (feeSats / 100_000_000) * priceUsd;

      state.addTransaction({
        date: new Date().toISOString().slice(0, 10),
        type: 'BUY',
        amountBtc,
        priceUsd,
        feeUsd,
        notes: `Dynamic DCA Order (${state.quantMaster?.multiplierLabel || '1.0x'})`,
      });
    },

    updateSpotTicker: (tickerUpdate: Partial<TickerData>) => {
      const state = get();
      if (state.activeScenario !== 'LIVE' && !tickerUpdate.lastUpdated) return;

      const prevTicker = useTickerStore.getState().ticker;
      const oldPrice = prevTicker.price;
      const newPrice = tickerUpdate.price ?? oldPrice;
      const p2pRate =
        tickerUpdate.p2pUsdtVndRate ??
        (prevTicker.p2pUsdtVndRate || VIETNAM_FINANCIAL_BENCHMARKS.p2pUsdtVndRate);
      const direction = newPrice > oldPrice ? 'up' : newPrice < oldPrice ? 'down' : 'neutral';

      useTickerStore.getState().updateTicker({
        ...tickerUpdate,
        priceDirection: direction,
        priceVnd: tickerUpdate.priceVnd ?? Math.round(newPrice * p2pRate),
      });
      // Invalid or out-of-order messages were rejected by the ticker store.
      if (useTickerStore.getState().ticker === prevTicker) return;
      useTickerStore.getState().setLiveConnected(true);
      get().recalculatePortfolioSummary(newPrice);

      // Prevent main-thread 80k-path Monte Carlo freezes on sub-0.8% tick noise:
      // only trigger heavy quant recompute on >= 0.8% move, throttled >= 30s, deferred off the tick frame
      if (Math.abs(newPrice - oldPrice) / (oldPrice || 1) > 0.008) {
        const now = Date.now();
        const runQuantUpdates = () => {
          lastQuantRecalcTime = Date.now();
          quantRecalcTimer = null;
          const latest = get();
          if (latest.quantKlines.length > 0) {
            const realizedPrice =
              latest.liveCoinMetrics?.realizedPrice && latest.liveCoinMetrics.realizedPrice > 10000
                ? latest.liveCoinMetrics.realizedPrice
                : deriveLatestRealizedPrice(latest.quantCoinMetrics, 53950);
            const liveUtxoTmm = (latest.liveCoinMetrics as any)?.trueMarketMeanPrice;
            const updatedMaster = calculateMasterCycleConfluence(
              newPrice,
              latest.quantKlines,
              latest.quantWeeklyKlines,
              latest.quantCoinMetrics,
              latest.quantFearGreed,
              Date.now(),
              {
                ...(typeof liveUtxoTmm === 'number' && liveUtxoTmm > 10000
                  ? {
                      trueMarketMean: liveUtxoTmm,
                      avivRatio: Number((newPrice / liveUtxoTmm).toFixed(2)),
                    }
                  : {}),
                realizedPrice,
                fearGreedIndex: latest.quantFearGreed[0]?.value ?? latest.macro.fearGreedIndex,
                macrom2YoY: latest.fredMacro?.usM2YoYPct ?? latest.macro.globalM2YoY,
              }
            );
            const updatedScaleOut = generateScaleOutPlan(
              newPrice,
              realizedPrice,
              latest.portfolioSummary.totalBtc,
              updatedMaster.trueMarketMean
            );
            set({
              quantMaster: updatedMaster,
              quantScaleOutPlan: updatedScaleOut,
            });
          }
          // Offload heavy confluence / forward-cone calculation to dedicated Web Worker (keeps main thread < 4ms / 60 FPS)
          const workerLatest = get();
          void runLatestQuantWorkerTask<{ confluence: QuantTerminalState['confluenceResult'] }>(
            'spot_confluence_recalc',
            {
              type: 'COMPUTE_CONFLUENCE_FULL',
              payload: {
                currentPrice: newPrice,
                candles: workerLatest.candles,
                derivatives: workerLatest.derivatives,
                macro: workerLatest.macro,
                realCyclePoints: workerLatest.realCyclePoints,
                dcaBudget: workerLatest.dcaBudget,
              },
            }
          )
            .then(({ superseded, result }) => {
              if (!superseded && result?.confluence) {
                set({ confluenceResult: result.confluence });
              }
            })
            .catch(() => {
              get().recalculateQuantState(newPrice);
            });
        };

        if (now - lastQuantRecalcTime > 30_000) {
          if (quantRecalcTimer !== null) {
            globalThis.clearTimeout(quantRecalcTimer);
            quantRecalcTimer = null;
          }
          quantRecalcTimer = globalThis.setTimeout(runQuantUpdates, 50);
        } else if (quantRecalcTimer === null) {
          quantRecalcTimer = globalThis.setTimeout(runQuantUpdates, 30_000);
        }
      }
    },
  };
}
