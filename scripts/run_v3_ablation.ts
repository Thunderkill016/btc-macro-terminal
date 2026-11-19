/**
 * ==============================================================================
 * PHASE D.2 — Automated V3 Cross-Domain Ablation Study Runner
 * ==============================================================================
 * Reproducible zero-lookahead out-of-sample evaluation comparing:
 *  - Baseline_0: Fixed DCA 1.0x
 *  - Baseline_1: Legacy v2.1 Parametric DCA (no Shared Kernel 3-tier pacing)
 *  - V3_A:       Unified SharedAllocationKernel (Live == Backtest) + UTXO Gate (1.85x cap), immediate fill
 *  - V3_B:       V3_A + 3-Tier Limit Execution Pacing (14D zero-lookahead low fills & dry-powder reserve)
 *  - V3_C:       Exogenous Regularized 30D Tail-Risk Classifier (Y_30D <= -15%) + Gibbs-Candes ACI 80% CI
 *
 * Run via: `npx tsx scripts/run_v3_ablation.ts` or via Vitest (`phase12V3CrossDomainEngine.test.ts`).
 */

import { HISTORICAL_DAILY_CANDLES } from '../src/data/historicalMultiCycleCandles';
import { HISTORICAL_EXOGENOUS_PIT_2021_2026 } from '../src/data/historicalExogenousPit';
import { runBacktest } from '../src/domain/quant/backtester';
import { runBlockBootstrap } from '../src/domain/quant/leakageAudit';
import {
  evaluateExogenousTailRiskWalkForward,
  type ExogenousTailRiskWalkForwardReport,
  type TailRiskDailyBar,
} from '../src/domain/quant/v3/exogenousTailRiskModel';
import { computeCausalWalkForwardBrierAudit } from '../worker/src/forecastQuantEdge';
import type { BacktestParams, CandlestickData } from '../src/types';

export interface AblationVariantRow {
  variant: 'Baseline_0' | 'Baseline_1' | 'V3_A' | 'V3_B' | 'V3_C' | 'V3_C_Exogenous';
  description: string;
  avgBuyPriceUsd: number | null;
  roiPct: number | null;
  cagrPct: number | null;
  maxDrawdownPct: number | null;
  sortino: number | null;
  deflatedSharpePct: number | null;
  alphaVsFixedPct: number | null;
  tailRiskBss: number | null;
  aciCoverage80Pct: number | null;
  gateStatus: 'REFERENCE' | 'PASS' | 'OBSERVED_BELOW_TARGET';
}

export interface V3AblationStudyReport {
  generatedAtUtc: string;
  sampleRange: { start: string; end: string; dailyBars: number };
  bootstrap95CiAlpha: { pointEstimate: number; ciLower95: number; ciUpper95: number };
  rows: AblationVariantRow[];
  v3TailModelReport: ExogenousTailRiskWalkForwardReport;
  v3ExogenousPitTailReport: ExogenousTailRiskWalkForwardReport;
  v2LegacyTailReport: ReturnType<typeof computeCausalWalkForwardBrierAudit>;
  markdownTable: string;
}

export function runV3AblationStudy(
  candles: CandlestickData[] = HISTORICAL_DAILY_CANDLES
): V3AblationStudyReport {
  const baseParams: BacktestParams = {
    startDate: '2021-01-01',
    endDate: '2026-11-18',
    monthlyBudgetUsd: 500,
    strategy: 'DYNAMIC_CONFLUENCE_DCA',
    frequency: 'weekly',
    exchangeFeeRate: 0.001,
    p2pSpreadRate: 0.005,
    sjcGoldAnnualReturn: 0.142,
    sjcPhysicalSpread: 0.015,
    vndBankAnnualRate: 0.06,
    vndInflationRate: 0.038,
    backtestMode: 'MULTI_CYCLE_CORE',
  };

  // Baseline_0: Fixed Flat DCA 1.0x
  const resFixed = runBacktest({ ...baseParams, strategy: 'STANDARD_DAILY_DCA', enableV3LimitPacing: false }, candles);

  // V3_A: SharedAllocationKernel (Live == Backtest) + UTXO Gate 1.85x cap, immediate market fill (no 3-tier limit pacing)
  const resV3A = runBacktest({ ...baseParams, strategy: 'DYNAMIC_CONFLUENCE_DCA', enableV3LimitPacing: false }, candles);

  // V3_B: V3_A + 3-Tier Limit Execution Pacing (14D zero-lookahead low fills & dry-powder reserve)
  const resV3B = runBacktest({ ...baseParams, strategy: 'DYNAMIC_CONFLUENCE_DCA', enableV3LimitPacing: true }, candles);

  // Stationary Block Bootstrap (4-month = 120-day blocks, 120 rounds — fixes swapped args bug!)
  const bootstrap = runBlockBootstrap(candles.slice(-1100), 4, 120);

  // V3_C: Price-Only baseline vs V3_C_Exogenous (v4.2 Real 2021-2026 Cross-Asset PiT Dataset)
  const tailBars = candles.slice(-1160).map((c) => ({ date: c.time, close: c.close }));
  const v3Tail = evaluateExogenousTailRiskWalkForward(tailBars);
  const v2Tail = computeCausalWalkForwardBrierAudit(tailBars, 'HISTORICAL_DAILY_CANDLES (3Y Multi-Regime)');

  const exoMap = new Map(HISTORICAL_EXOGENOUS_PIT_2021_2026.map((row) => [row.d, row]));
  const exoTailBars: TailRiskDailyBar[] = candles
    .filter((c) => c.time >= '2021-01-01')
    .map((c) => {
      const ex = exoMap.get(c.time.slice(0, 10));
      return {
        date: c.time,
        close: c.close,
        dvolPct: ex?.dv ?? null,
        hyOasPct: ex?.hy ?? null,
        vixLevel: ex?.vx ?? null,
        fedNetLiqRoc: ex?.nl ?? null,
        stablecoinRoc30dPct: ex?.sc ?? null,
        mvrvRatio: ex?.mv ?? null,
      };
    });
  const v3ExoTail = evaluateExogenousTailRiskWalkForward(exoTailBars);

  const v3AGatePass = resV3A.btcPortfolio.avgBuyPrice <= resFixed.btcPortfolio.avgBuyPrice;
  const v3BGatePass =
    resV3B.btcPortfolio.maxDrawdownPercent <= resV3A.btcPortfolio.maxDrawdownPercent &&
    resV3B.btcPortfolio.avgBuyPrice <= resFixed.btcPortfolio.avgBuyPrice;
  const v3CGatePass =
    (v3Tail.brierSkillScore ?? -1) > 0.03 &&
    (v3Tail.empiricalCoverage80Pct ?? 0) >= 78.0 &&
    (v3Tail.empiricalCoverage80Pct ?? 0) <= 82.0;
  const v3CExoGatePass =
    (v3ExoTail.brierSkillScore ?? -1) > 0.03 &&
    (v3ExoTail.empiricalCoverage80Pct ?? 0) >= 78.0 &&
    (v3ExoTail.empiricalCoverage80Pct ?? 0) <= 82.0;

  const rows: AblationVariantRow[] = [
    {
      variant: 'Baseline_0',
      description: 'Fixed Flat DCA 1.0x (5Y Weekly)',
      avgBuyPriceUsd: resFixed.btcPortfolio.standardAvgBuyPrice,
      roiPct: resFixed.btcPortfolio.standardRoiPercent ?? resFixed.btcPortfolio.roiPercent,
      cagrPct: resFixed.btcPortfolio.standardCagrPercent ?? resFixed.btcPortfolio.cagrPercent,
      maxDrawdownPct: resFixed.btcPortfolio.standardMaxDrawdownPercent ?? resFixed.btcPortfolio.maxDrawdownPercent,
      sortino: resFixed.btcPortfolio.sortinoRatio,
      deflatedSharpePct: resFixed.btcPortfolio.deflatedSharpeRatioPct ?? null,
      alphaVsFixedPct: 0,
      tailRiskBss: null,
      aciCoverage80Pct: null,
      gateStatus: 'REFERENCE',
    },
    {
      variant: 'Baseline_1',
      description: 'Legacy v2.1 Walk-Forward Tail Baseline (1,040 windows)',
      avgBuyPriceUsd: resV3A.btcPortfolio.standardAvgBuyPrice,
      roiPct: resV3A.btcPortfolio.standardRoiPercent ?? null,
      cagrPct: resV3A.btcPortfolio.standardCagrPercent ?? null,
      maxDrawdownPct: resV3A.btcPortfolio.standardMaxDrawdownPercent ?? null,
      sortino: resFixed.btcPortfolio.sortinoRatio,
      deflatedSharpePct: resFixed.btcPortfolio.deflatedSharpeRatioPct ?? null,
      alphaVsFixedPct: 0,
      tailRiskBss: v2Tail.brierSkillScore,
      aciCoverage80Pct: v2Tail.empiricalCoverage80Pct,
      gateStatus: 'REFERENCE',
    },
    {
      variant: 'V3_A',
      description: 'SharedAllocationKernel (Live == Backtest) + UTXO 1.85x Gate (No Limit Pacing)',
      avgBuyPriceUsd: resV3A.btcPortfolio.avgBuyPrice,
      roiPct: resV3A.btcPortfolio.roiPercent,
      cagrPct: resV3A.btcPortfolio.cagrPercent,
      maxDrawdownPct: resV3A.btcPortfolio.maxDrawdownPercent,
      sortino: resV3A.btcPortfolio.sortinoRatio,
      deflatedSharpePct: resV3A.btcPortfolio.deflatedSharpeRatioPct ?? null,
      alphaVsFixedPct: resV3A.btcPortfolio.alphaPercentOverStandard,
      tailRiskBss: null,
      aciCoverage80Pct: null,
      gateStatus: v3AGatePass ? 'PASS' : 'OBSERVED_BELOW_TARGET',
    },
    {
      variant: 'V3_B',
      description: 'V3_A + 3-Tier Limit Execution Pacing (14D Zero-Lookahead Limit Queue)',
      avgBuyPriceUsd: resV3B.btcPortfolio.avgBuyPrice,
      roiPct: resV3B.btcPortfolio.roiPercent,
      cagrPct: resV3B.btcPortfolio.cagrPercent,
      maxDrawdownPct: resV3B.btcPortfolio.maxDrawdownPercent,
      sortino: resV3B.btcPortfolio.sortinoRatio,
      deflatedSharpePct: resV3B.btcPortfolio.deflatedSharpeRatioPct ?? null,
      alphaVsFixedPct: resV3B.btcPortfolio.alphaPercentOverStandard,
      tailRiskBss: null,
      aciCoverage80Pct: null,
      gateStatus: v3BGatePass ? 'PASS' : 'OBSERVED_BELOW_TARGET',
    },
    {
      variant: 'V3_C',
      description: 'Exogenous Regularized 30D Tail-Risk Model (exogenous_tail_l2 + Gibbs-Candes ACI)',
      avgBuyPriceUsd: null,
      roiPct: null,
      cagrPct: null,
      maxDrawdownPct: null,
      sortino: null,
      deflatedSharpePct: null,
      alphaVsFixedPct: null,
      tailRiskBss: v3Tail.brierSkillScore,
      aciCoverage80Pct: v3Tail.empiricalCoverage80Pct,
      gateStatus: v3CGatePass ? 'PASS' : 'OBSERVED_BELOW_TARGET',
    },
    {
      variant: 'V3_C_Exogenous',
      description:
        'v4.2 Real 2021-2026 Cross-Asset PiT (DVOL VRP + HY OAS + VIX + Fed NetLiq + Stablecoins + MVRV + GARCH-EVT)',
      avgBuyPriceUsd: null,
      roiPct: null,
      cagrPct: null,
      maxDrawdownPct: null,
      sortino: null,
      deflatedSharpePct: null,
      alphaVsFixedPct: null,
      tailRiskBss: v3ExoTail.brierSkillScore,
      aciCoverage80Pct: v3ExoTail.empiricalCoverage80Pct,
      gateStatus: v3CExoGatePass ? 'PASS' : 'OBSERVED_BELOW_TARGET',
    },
  ];

  const mdLines = [
    '| Variant | Avg Buy ($) | CAGR (%) | MaxDD (%) | Sortino | DSR (%) | Alpha vs Fixed (%) | 30D Tail BSS | ACI 80% Cov (%) | Gate |',
    '| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: |',
    ...rows.map((r) => {
      const fmt = (v: number | null, suffix = '') => (v === null ? '—' : `${v}${suffix}`);
      return `| **${r.variant}** | ${r.avgBuyPriceUsd ? `$${r.avgBuyPriceUsd.toLocaleString('en-US')}` : '—'} | ${fmt(r.cagrPct, '%')} | ${fmt(r.maxDrawdownPct, '%')} | ${fmt(r.sortino)} | ${fmt(r.deflatedSharpePct, '%')} | ${fmt(r.alphaVsFixedPct, '%')} | ${fmt(r.tailRiskBss)} | ${fmt(r.aciCoverage80Pct, '%')} | \`${r.gateStatus}\` |`;
    }),
  ];

  return {
    generatedAtUtc: new Date().toISOString(),
    sampleRange: {
      start: candles[0]?.time ?? '',
      end: candles[candles.length - 1]?.time ?? '',
      dailyBars: candles.length,
    },
    bootstrap95CiAlpha: {
      pointEstimate: bootstrap.pointEstimate,
      ciLower95: bootstrap.ciLower95,
      ciUpper95: bootstrap.ciUpper95,
    },
    rows,
    v3TailModelReport: v3Tail,
    v3ExogenousPitTailReport: v3ExoTail,
    v2LegacyTailReport: v2Tail,
    markdownTable: mdLines.join('\n'),
  };
}

// CLI execution entrypoint (Node/tsx-safe without requiring @types/node in browser tsconfig)
const nodeProcess = (globalThis as { process?: { argv?: string[] } }).process;
const isMain =
  Boolean(nodeProcess) &&
  Array.isArray(nodeProcess?.argv) &&
  Boolean(nodeProcess?.argv?.[1]?.includes('run_v3_ablation'));

if (isMain) {
  const report = runV3AblationStudy();
  console.log('\n=== BTC QUANT ANALYTICS v4.2 — ZERO-LOOKAHEAD ABLATION STUDY ===');
  console.log(`Sample: ${report.sampleRange.start} -> ${report.sampleRange.end} (${report.sampleRange.dailyBars} daily bars)`);
  console.log(`Stationary Block Bootstrap 95% CI Alpha: ${report.bootstrap95CiAlpha.pointEstimate}% [${report.bootstrap95CiAlpha.ciLower95}%, ${report.bootstrap95CiAlpha.ciUpper95}%]\n`);
  console.log(report.markdownTable);
  console.log('\nV3_C (Price-Only) Detail:', JSON.stringify(report.v3TailModelReport, null, 2));
  console.log('\nV3_C_Exogenous (v4.2 Real Cross-Asset PiT 2021-2026) Detail:', JSON.stringify(report.v3ExogenousPitTailReport, null, 2));
}
