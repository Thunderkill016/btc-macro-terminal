import { describe, expect, it } from 'vitest';
import { parseDeribitOptionBooks } from '../../worker/src/services/deribitOptionsService';
import {
  computeSharedAllocation,
  type PointInTimeMarketFrame,
} from '../domain/quant/v3/sharedAllocationKernel';
import { runStudentTJumpDiffusionMC } from '../domain/quant/modernForecastModels';
import { evaluateExogenousTailRiskWalkForward } from '../domain/quant/v3/exogenousTailRiskModel';
import { computeCausalWalkForwardBrierAudit } from '../../worker/src/services/forecastLedgerService';
import { HISTORICAL_DAILY_CANDLES } from '../data/historicalMultiCycleCandles';
import { HISTORICAL_EXOGENOUS_PIT_2021_2026 } from '../data/historicalExogenousPit';

describe('Phase 17 (v5.6): Research-Backed Options Term Structure, Basis/OI Kernel, MC Jump Regime & HAR-RS Audits', () => {
  const FIXED_NOW_MS = Date.UTC(2026, 10, 1, 8, 0, 0); // 2026-11-01 08:00 UTC

  it('extracts Deribit 7D-30D IV Term Slope, 25D Butterfly, and regime (CONTANGO vs INVERTED_STRESS vs null fallback)', () => {
    const buildBook = (atm7dIv: number) => [
      // 7D contract (7NOV26 = 6 DTE -> inside 3..12 DTE)
      {
        instrument_name: 'BTC-7NOV26-80000-C',
        open_interest: 400,
        volume: 100,
        mark_iv: atm7dIv,
        underlying_price: 80000,
      },
      // 30D contracts (4DEC26 = 33 DTE -> inside 20..45 DTE; sigma=0.50 -> sqrt(33/365)*0.50 = 0.1503)
      {
        instrument_name: 'BTC-4DEC26-80000-C',
        open_interest: 900,
        volume: 200,
        mark_iv: 50.0,
        underlying_price: 80000,
      },
      {
        instrument_name: 'BTC-4DEC26-72000-P', // z ~ -0.70 (25D put)
        open_interest: 1200,
        volume: 300,
        mark_iv: 58.0,
        underlying_price: 80000,
      },
      {
        instrument_name: 'BTC-4DEC26-90000-C', // z ~ +0.78 (25D call)
        open_interest: 1100,
        volume: 250,
        mark_iv: 52.0,
        underlying_price: 80000,
      },
    ];

    const contango = parseDeribitOptionBooks(buildBook(44.0), 80000, 50.0, FIXED_NOW_MS);
    expect(contango.atmIv7dPct).toBeCloseTo(44.0, 2);
    expect(contango.ivTermSlope7d30dPct).toBeCloseTo(-6.0, 2);
    expect(contango.termStructureRegime).toBe('CONTANGO');
    // Butterfly = 0.5 * (58 + 52) - 50 = +5.0%
    expect(contango.butterfly25dPct).toBeCloseTo(5.0, 2);

    const inverted = parseDeribitOptionBooks(buildBook(61.5), 80000, 50.0, FIXED_NOW_MS);
    expect(inverted.atmIv7dPct).toBeCloseTo(61.5, 2);
    expect(inverted.ivTermSlope7d30dPct).toBeCloseTo(11.5, 2);
    expect(inverted.termStructureRegime).toBe('INVERTED_STRESS');
    expect(inverted.butterfly25dPct).toBeCloseTo(5.0, 2);

    // Graceful null when 7D contracts are missing
    const no7d = parseDeribitOptionBooks(buildBook(44.0).slice(1), 80000, 50.0, FIXED_NOW_MS);
    expect(no7d.atmIv7dPct).toBeNull();
    expect(no7d.ivTermSlope7d30dPct).toBeNull();
    expect(no7d.termStructureRegime).toBe('UNAVAILABLE');
    expect(no7d.butterfly25dPct).toBeCloseTo(5.0, 2);
  });

  it('applies Basis-Unwind ETF filter, IV Term Slope s7, OI Flush Reset, and 4Y MVRV Percentile Gate with strict baseline parity', () => {
    const baseFrame: PointInTimeMarketFrame = {
      dateUtc: '2026-11-24',
      spotPrice: 60409,
      realizedPrice: 53400,
      trueMarketMeanPrice: 77914,
      sthRealizedPrice: 74500,
      sma200w: 68358,
      mvrvRatio: 1.13,
      rsi14w: 38.0,
      pillarMultiplier: 2.25,
      kellyMultiplier: 2.1,
      hmmBearishProb: 0.65,
      etfAbsorb7dRatio: -2.4,
      longMagnetPrice: 58200,
      skew25dPct: 4.5,
      vixIndex: 18.0,
      fedNetLiquidity4wRocPct: 0.5,
    };

    const baselineA = computeSharedAllocation(baseFrame, 500);
    const baselineB = computeSharedAllocation({ ...baseFrame }, 500);
    expect(baselineA).toEqual(baselineB);
    expect(baselineA.isGateLocked).toBe(true);
    expect(baselineA.valuationMultiplier).toBe(1.85);
    expect(baselineA.activeHeadwindSignals.some((s) => s.startsWith('ETF_OUTFLOW:'))).toBe(true);

    // 1. Basis-Unwind attenuation (positive US Spot Premium + calm VIX softens ETF outflow penalty)
    const basisUnwind = computeSharedAllocation(
      { ...baseFrame, usSpotPremiumPct: 0.03 },
      500
    );
    expect(basisUnwind.activeHeadwindSignals.some((s) => s.startsWith('ETF_BASIS_UNWIND_ATTEN:'))).toBe(true);
    expect(basisUnwind.headwindIndex).toBeLessThan(baselineA.headwindIndex);

    // 2. Directional selloff amplification (deep Coinbase discount + ETF outflow raises headwind)
    const directionalSell = computeSharedAllocation(
      { ...baseFrame, usSpotPremiumPct: -0.28 },
      500
    );
    expect(directionalSell.activeHeadwindSignals.some((s) => s.startsWith('ETF_DIRECTIONAL_SELL:'))).toBe(true);
    expect(directionalSell.headwindIndex).toBeGreaterThan(baselineA.headwindIndex);

    // 3. IV Term Structure Inversion raises headwind vs Contango
    const calmTerm = computeSharedAllocation(
      { ...baseFrame, ivTermSlope7d30dPct: -3.0 },
      500
    );
    const stressTerm = computeSharedAllocation(
      { ...baseFrame, ivTermSlope7d30dPct: 7.0 },
      500
    );
    expect(stressTerm.activeHeadwindSignals.some((s) => s.startsWith('IV_TERM_SLOPE:+7.0%'))).toBe(true);
    expect(stressTerm.headwindIndex).toBeGreaterThan(calmTerm.headwindIndex);

    // 4. Post-Cascade OI Flush Reset compresses headwind (~0.72x)
    const oiReset = computeSharedAllocation(
      { ...baseFrame, oiChange3dPct: -22.5, funding8hPct: -0.002 },
      500
    );
    expect(oiReset.activeHeadwindSignals).toContain('OI_FLUSH_RESET:-22.5%');
    expect(oiReset.headwindIndex).toBeCloseTo(baselineA.headwindIndex * 0.72, 2);

    // 5. Post-ETF 4Y MVRV Percentile (<= 12th pct) unlocks 2.50x Capitulation Gate cleanly
    const pctUnlocked = computeSharedAllocation(
      { ...baseFrame, mvrvPercentile4y: 9.5 },
      500
    );
    expect(pctUnlocked.isGateLocked).toBe(false);
    expect(pctUnlocked.maxGateCap).toBe(2.5);
    expect(pctUnlocked.valuationMultiplier).toBe(2.1);
  });

  it('scales Monte Carlo jump intensity by volatility/term-slope/VIX regime while preserving seed determinism', () => {
    const calmMc1 = runStudentTJumpDiffusionMC({
      spotPrice: 65000,
      annualVolPct: 45,
      dvolPct: 48,
      floor200wUsd: 68000,
      seed: 777,
      paths: 1500,
      ivTermSlope7d30dPct: -3.0,
      vixIndex: 14.0,
    });
    const calmMc2 = runStudentTJumpDiffusionMC({
      spotPrice: 65000,
      annualVolPct: 45,
      dvolPct: 48,
      floor200wUsd: 68000,
      seed: 777,
      paths: 1500,
      ivTermSlope7d30dPct: -3.0,
      vixIndex: 14.0,
    });
    const stressMc = runStudentTJumpDiffusionMC({
      spotPrice: 65000,
      annualVolPct: 68,
      dvolPct: 72,
      floor200wUsd: 68000,
      seed: 777,
      paths: 1500,
      ivTermSlope7d30dPct: 8.5,
      vixIndex: 34.0,
    });

    expect(calmMc1).toEqual(calmMc2);
    expect(stressMc.cvar95Pct30D).toBeLessThan(calmMc1.cvar95Pct30D);
  });

  it('verifies HAR-RS walk-forward calibration, bounded [76%, 84%] coverage, and zero NaN diagnostics', () => {
    const exoMap = new Map(HISTORICAL_EXOGENOUS_PIT_2021_2026.map((r) => [r.d, r]));
    const exoBars = HISTORICAL_DAILY_CANDLES.filter((c) => c.time >= '2021-01-01').map((c) => {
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

    const exoReport = evaluateExogenousTailRiskWalkForward(exoBars);
    expect(exoReport.status).toBe('verified_causal_walk_forward');
    expect(exoReport.conformalMode).toBe('har_rs_conformal_pid');
    expect(exoReport.empiricalCoverage80Pct).toBeGreaterThanOrEqual(77);
    expect(exoReport.empiricalCoverage80Pct).toBeLessThanOrEqual(83);
    expect(exoReport.lowerTailMissRatePct).not.toBeNull();
    expect(exoReport.upperTailMissRatePct).not.toBeNull();
    expect(Number.isFinite(exoReport.avgPredictedDrawdown15Pct!)).toBe(true);

    const ledgerAudit = computeCausalWalkForwardBrierAudit(
      HISTORICAL_DAILY_CANDLES.slice(-1160).map((c) => ({ date: c.time, close: c.close })),
      'HIST_1160'
    );
    expect(ledgerAudit.status).toBe('verified_causal_walk_forward');
    expect(ledgerAudit.empiricalCoverage80Pct).toBeGreaterThanOrEqual(76);
    expect(ledgerAudit.empiricalCoverage80Pct).toBeLessThanOrEqual(84);
    expect(ledgerAudit.brierSkillScore).toBeGreaterThanOrEqual(0.004);
    expect(Number.isFinite(ledgerAudit.avgPredictedDrawdown15Pct!)).toBe(true);

    console.log(
      `[v5.6 CALIBRATION] V3_C_Exogenous: BSS=${exoReport.brierSkillScore} Cov80=${exoReport.empiricalCoverage80Pct}% AvgPred=${exoReport.avgPredictedDrawdown15Pct}% Realized=${exoReport.realizedDrawdown15RatePct}% LowMiss=${exoReport.lowerTailMissRatePct}% HighMiss=${exoReport.upperTailMissRatePct}% | WorkerAudit: BSS=${ledgerAudit.brierSkillScore} Cov80=${ledgerAudit.empiricalCoverage80Pct}% AvgPred=${ledgerAudit.avgPredictedDrawdown15Pct}% Realized=${ledgerAudit.realizedDrawdown15RatePct}%`
    );
  });
});
