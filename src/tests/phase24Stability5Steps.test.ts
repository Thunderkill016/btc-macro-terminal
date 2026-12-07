import { afterEach, describe, expect, it } from 'vitest';
import {
  REQUIRED_ALLOCATION_FACTORS,
  computeSharedAllocation,
  type PointInTimeMarketFrame,
} from '../domain/quant/v3/sharedAllocationKernel';
import {
  readCachedOverviewSwrSnapshot,
  readCachedWalkForwardAudit,
  readLkgCrossExchange,
  readLkgOnchainHybrid,
  writeCachedOverviewSwrSnapshot,
  writeCachedWalkForwardAudit,
  writeLkgCrossExchange,
  writeLkgOnchainHybrid,
} from '../lib/swrCacheHelpers';

function buildFullFrame(overrides?: Partial<PointInTimeMarketFrame>): PointInTimeMarketFrame {
  return {
    dateUtc: '2026-12-07',
    spotPrice: 68500,
    realizedPrice: 54000,
    trueMarketMeanPrice: 61200,
    sthRealizedPrice: 64500,
    sma200w: 51000,
    mvrvRatio: 1.27,
    rsi14w: 44,
    pillarMultiplier: 1.45,
    kellyMultiplier: 1.5,
    hmmBearishProb: 0.28,
    etfAbsorb7dRatio: 1.15,
    longMagnetPrice: 66000,
    skew25dPct: 2.5,
    vixIndex: 20.1,
    fedNetLiquidity4wRocPct: 0.85,
    ivTermSlope7d30dPct: -1.4,
    oiChange3dPct: 1.2,
    funding8hPct: 0.004,
    mvrvPercentile4y: 38,
    dryPowderReserveUsd: 0,
    ...overrides,
  };
}

function createMockLocalStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  };
}

describe('5-Step Stabilization Patch (Frontend Unit Tests)', () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>).window;
  });

  it('Step 1: SharedAllocationKernel gates USD budget & tranches until all 7 factors are present when requireCompleteInputs=true', () => {
    const partialFrame = buildFullFrame({
      longMagnetPrice: null,
      skew25dPct: null,
      vixIndex: null,
      fedNetLiquidity4wRocPct: null,
      ivTermSlope7d30dPct: null,
    });

    const pendingDecision = computeSharedAllocation(partialFrame, 1000, {
      requireCompleteInputs: true,
    });

    expect(pendingDecision.activeFactorCount).toBe(2);
    expect(pendingDecision.requiredFactorCount).toBe(REQUIRED_ALLOCATION_FACTORS);
    expect(pendingDecision.isInputsComplete).toBe(false);
    expect(pendingDecision.allocationStatus).toBe('PENDING_INPUTS');
    expect(pendingDecision.totalBudgetUsd).toBe(0);
    expect(pendingDecision.effectiveDeploymentUsd).toBe(0);
    expect(pendingDecision.tranches.every((t) => t.amountUsd === 0)).toBe(true);

    const readyDecision = computeSharedAllocation(buildFullFrame(), 1000, {
      requireCompleteInputs: true,
    });

    expect(readyDecision.activeFactorCount).toBe(7);
    expect(readyDecision.requiredFactorCount).toBe(7);
    expect(readyDecision.isInputsComplete).toBe(true);
    expect(readyDecision.allocationStatus).toBe('READY');
    expect(readyDecision.totalBudgetUsd).toBeGreaterThan(0);
    expect(readyDecision.tranches.reduce((s, t) => s + t.amountUsd, 0)).toBeGreaterThan(0);
  });

  it('Step 1 & 2: swrCacheHelpers persists Overview SWR only for >=5 factors and shares verified Walk-Forward cache', () => {
    const mockLs = createMockLocalStorage();
    (globalThis as unknown as { window: { localStorage: Storage } }).window = {
      localStorage: mockLs as unknown as Storage,
    };

    writeCachedOverviewSwrSnapshot({
      fredMacro: { fedNetLiquidity4wRocPct: 1.2 } as never,
      stablecoinLiquidity: null,
      deribitOptions: null,
      institutionalDerivatives: null,
      onchainFlows: null,
      modernForecastSuite: null,
      etfNetInflow7dUsd: null,
      realizedPrice: 54000,
      trueMarketMeanPrice: 61200,
      sthRealizedPrice: 64500,
      activeFactorCount: 2,
    });
    expect(readCachedOverviewSwrSnapshot()).toBeNull();

    writeCachedOverviewSwrSnapshot({
      fredMacro: { fedNetLiquidity4wRocPct: 1.2 } as never,
      stablecoinLiquidity: null,
      deribitOptions: null,
      institutionalDerivatives: { mode: 'live' } as never,
      onchainFlows: null,
      modernForecastSuite: null,
      etfNetInflow7dUsd: 250_000_000,
      realizedPrice: 54000,
      trueMarketMeanPrice: 61200,
      sthRealizedPrice: 64500,
      activeFactorCount: 7,
    });
    const hydratedSwr = readCachedOverviewSwrSnapshot();
    expect(hydratedSwr?.activeFactorCount).toBe(7);
    expect(hydratedSwr?.etfNetInflow7dUsd).toBe(250_000_000);

    writeCachedWalkForwardAudit({
      status: 'verified_causal_walk_forward',
      isCausalZeroLookahead: true,
      horizonDays: 30,
      evaluatedWindows: 42,
      dateRangeStart: '2021-01-01',
      dateRangeEnd: '2026-12-06',
      modelBrierScore: 0.181,
      climatologyBrierScore: 0.186,
      brierSkillScore: 0.0268,
      realizedDrawdown15RatePct: 12.5,
      avgPredictedDrawdown15Pct: 14.1,
      targetCoveragePct: 80,
      empiricalCoverage80Pct: 76.3,
      coverageGapPct: -3.7,
      dataSource: 'coinmetrics',
      computedAtUtc: '2026-12-07T00:00:00Z',
      methodologyVi: '',
      methodologyEn: '',
    });
    const wfCached = readCachedWalkForwardAudit();
    expect(wfCached?.brierSkillScore).toBe(0.0268);
    expect(wfCached?.empiricalCoverage80Pct).toBe(76.3);
  });

  it('Step 3: LKG helpers preserve supplyInProfitPct on null responses and reject degraded (<2 venue) cross-exchange overwrites', () => {
    const mockLs = createMockLocalStorage();
    (globalThis as unknown as { window: { localStorage: Storage } }).window = {
      localStorage: mockLs as unknown as Storage,
    };

    writeLkgOnchainHybrid({
      asset: 'BTC/USDT',
      ingested_at: '2026-12-06T00:00:00Z',
      mode: 'live',
      metrics: [],
      cointime_utxo: {
        source: 'bgeometrics_live_cdn',
        fetchedAtUtc: '2026-12-06T00:00:00Z',
        trueMarketMeanUtxoUsd: 61200,
        trueMarketMeanUtxoDate: '2026-12-06',
        trueMarketMeanNowcastUsd: 61200,
        avivRatio: 1.12,
        sthRealizedPriceUtxoUsd: 64500,
        sthRealizedPriceDate: '2026-12-06',
        lthRealizedPriceUtxoUsd: 42000,
        lthRealizedPriceDate: '2026-12-06',
        realizedPriceUtxoUsd: 54000,
        realizedPriceDate: '2026-12-06',
        supplyInProfitPct: 35.95,
        supplyInProfitDate: '2026-12-06',
        sthSopr: 0.992,
        sthSoprDate: '2026-12-06',
        liveliness: 0.62,
        livelinessDate: '2026-12-06',
        impliedThermoCapBillions: 112,
        tmmAgeDays: 1,
        lthAgeDays: 1,
        sthAgeDays: 1,
        freshnessBreakdown: { tmmStatus: 'LIVE', lthStatus: 'T-2_LIVE', sthStatus: 'T-7_FREE_TIER' },
        isT7DelayedAnchor: false,
        methodologyVi: '',
        methodologyEn: '',
      },
    } as never);

    // Partial update with null supplyInProfitPct must preserve the prior 35.95% LKG value
    writeLkgOnchainHybrid({
      asset: 'BTC/USDT',
      ingested_at: '2026-12-07T00:00:00Z',
      mode: 'live',
      metrics: [],
      cointime_utxo: {
        source: 'bgeometrics_live_cdn',
        fetchedAtUtc: '2026-12-07T00:00:00Z',
        trueMarketMeanUtxoUsd: 61400,
        trueMarketMeanUtxoDate: '2026-12-07',
        trueMarketMeanNowcastUsd: 61400,
        avivRatio: 1.13,
        sthRealizedPriceUtxoUsd: 64600,
        sthRealizedPriceDate: '2026-12-07',
        lthRealizedPriceUtxoUsd: 42100,
        lthRealizedPriceDate: '2026-12-07',
        realizedPriceUtxoUsd: 54100,
        realizedPriceDate: '2026-12-07',
        supplyInProfitPct: null,
        supplyInProfitDate: null,
        sthSopr: null,
        sthSoprDate: null,
        liveliness: 0.62,
        livelinessDate: '2026-12-07',
        impliedThermoCapBillions: 112,
        tmmAgeDays: 1,
        lthAgeDays: 1,
        sthAgeDays: 1,
        freshnessBreakdown: { tmmStatus: 'LIVE', lthStatus: 'T-2_LIVE', sthStatus: 'T-7_FREE_TIER' },
        isT7DelayedAnchor: false,
        methodologyVi: '',
        methodologyEn: '',
      },
    } as never);

    const onchainLkg = readLkgOnchainHybrid();
    expect(onchainLkg?.data.cointime_utxo?.supplyInProfitPct).toBe(35.95);
    expect(onchainLkg?.data.cointime_utxo?.supplyInProfitDate).toBe('2026-12-06');

    writeLkgCrossExchange({
      checked_at: '2026-12-07T00:00:00Z',
      cross_exchange_consistency: {
        primary_spot_usd: 68500,
        coinbase_spot_usd: 68510,
        okx_spot_usd: 68495,
        deribit_index_usd: 68502,
        valid_venues_count: 3,
        spread_pct: -0.02,
        status: 'pass',
      },
    });
    // Degraded 1-venue write must NOT wipe the valid 3-venue LKG record
    writeLkgCrossExchange({
      checked_at: '2026-12-07T00:05:00Z',
      cross_exchange_consistency: {
        primary_spot_usd: 68500,
        coinbase_spot_usd: 68500,
        okx_spot_usd: null,
        deribit_index_usd: null,
        valid_venues_count: 1,
        spread_pct: null,
        status: 'warn',
      },
    });
    const exLkg = readLkgCrossExchange();
    expect(exLkg?.data.cross_exchange_consistency?.valid_venues_count).toBe(3);
    expect(exLkg?.data.cross_exchange_consistency?.okx_spot_usd).toBe(68495);
  });
});
