import { describe, it, expect, beforeEach } from 'vitest';
import { calculateWilderAtr14 } from '../domain/quant/sharedCoreMath';
import { formatSignedPct } from '../lib/formatters';
import {
  computeCanonicalForecastSha256,
  computeMerkleRootSha256 as clientMerkleRoot,
} from '../domain/quant/modernForecastModels';
import { computeMerkleRootSha256 as workerMerkleRoot } from '../../worker/src/forecastQuantEdge';
import { validateBitcoinWatchAddress } from '../../worker/src/services/coldWalletService';
import {
  OTS_HEADER_MAGIC,
  OTS_OP_SHA256,
  OTS_VERSION_1,
  buildStandardOtsProofBytes,
} from '../../worker/src/services/otsAnchorService';
import { computeMultiAssetVnRebalancePlan } from '../domain/quant/multiAssetVnAllocator';
import { evaluateExogenousTailRiskWalkForward } from '../domain/quant/v3/exogenousTailRiskModel';
import { executeClientQuantTool } from '../infrastructure/ai/quantAiAgent';
import { executeQuantWorkerTaskSync } from '../workers/quantWorker';
import { HISTORICAL_DAILY_CANDLES } from '../data/historicalMultiCycleCandles';
import { useQuantTerminalStore } from '../store/useTerminalStore';

describe('Phase 13 (v3.3 & v4.0): Wilder ATR(14), Signed Formatting & Merkle Parity', () => {
  it('computes genuine 14-day Wilder ATR on daily OHLC candles and falls back cleanly on short inputs', () => {
    const res = calculateWilderAtr14(HISTORICAL_DAILY_CANDLES.slice(-60), 68500, 14);
    expect(res.isWilder).toBe(true);
    expect(res.period).toBe(14);
    expect(res.samplesUsed).toBe(59);
    expect(res.atrUsd).toBeGreaterThan(200);
    expect(res.atrPct).toBeGreaterThan(0.5);
    expect(res.atrPct).toBeLessThan(20);

    const shortRes = calculateWilderAtr14(HISTORICAL_DAILY_CANDLES.slice(-5), 68500, 14);
    expect(shortRes.isWilder).toBe(false);
    expect(shortRes.atrUsd).toBeGreaterThan(0);
  });

  it('formats signed percentages without double-sign regressions (+-15%)', () => {
    expect(formatSignedPct(12.34, 1)).toBe('+12.3%');
    expect(formatSignedPct(-15.0, 1)).toBe('-15.0%');
    expect(formatSignedPct(-0.0001, 1)).toBe('0.0%');
    expect(formatSignedPct(0, 1)).toBe('0.0%');
    expect(formatSignedPct(Number.NaN, 1)).toBe('0.0%');
  });

  it('maintains byte-for-byte SHA-256 Merkle Root parity between browser WebCrypto and Cloudflare Edge Worker', async () => {
    const sampleLeaves = [
      'a'.repeat(64),
      'b'.repeat(64),
      'c'.repeat(64),
      'd'.repeat(64),
      'e'.repeat(64),
    ];
    const clientRoot = await clientMerkleRoot(sampleLeaves);
    const edgeRoot = await workerMerkleRoot(sampleLeaves);
    expect(clientRoot).toBe(edgeRoot);
    expect(clientRoot).toMatch(/^[0-9a-f]{64}$/);

    // Single-leaf edge case
    const singleClient = await clientMerkleRoot([sampleLeaves[0]]);
    const singleEdge = await workerMerkleRoot([sampleLeaves[0]]);
    expect(singleClient).toBe(singleEdge);

    // Canonical entry hashing matches deterministic 64-hex output
    const hash = await computeCanonicalForecastSha256({
      index: 1,
      timestampUtc: '2026-11-19T00:05:00Z',
      modelVerHash: 'v4.2-student-t-conformal-sha256',
      prevEntryHash: '0'.repeat(64),
      currentPrice: 64000,
      dvol: 45.5,
      confluenceScore: 71.2,
      calibratedProb90D: 0.67,
      brierSkillScore: 0.005,
      quantiles30D: { p5: 50000, p15: 55000, p25: 59000, p50: 64000, p75: 69000, p85: 74000, p95: 82000 },
      quantiles90D: { p5: 44000, p15: 51000, p25: 57000, p50: 64000, p75: 73000, p85: 83000, p95: 96000 },
      events: {
        pCloseBelow200w30D: 0.18,
        pDrawdownOver15Pct30D: 0.14,
        pReturnOver20Pct90D: 0.37,
        pPositiveReturn90D: 0.67,
      },
    });
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('Phase 13 (v4.0): Zero-Knowledge Watch-Only Cold Wallet Validator & RAM Vault Auto-Lock', () => {
  it('validates mainnet Bech32/Taproot/P2PKH/P2SH addresses and blocks xpub/ypub/zpub for privacy', () => {
    expect(validateBitcoinWatchAddress('bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh')).toMatchObject({
      valid: true,
      kind: 'bech32',
    });
    expect(
      validateBitcoinWatchAddress('bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr')
    ).toMatchObject({
      valid: true,
      kind: 'bech32',
    });
    expect(validateBitcoinWatchAddress('1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa')).toMatchObject({
      valid: true,
      kind: 'p2pkh',
    });
    expect(validateBitcoinWatchAddress('3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy')).toMatchObject({
      valid: true,
      kind: 'p2sh',
    });

    const xpubCheck = validateBitcoinWatchAddress(
      'xpub6CUGRUonZSQ4TWtTMmzXdrXDtypWKiKrhko4egpiMZbpiaQL2jkwSB1icqYh2cfDfVxdx4df189oLKnC5fSwqPfgyP3hooxujYzAu3fDVmz'
    );
    expect(xpubCheck.valid).toBe(false);
    expect(xpubCheck.kind).toBe('xpub');

    expect(validateBitcoinWatchAddress('not-a-btc-address').valid).toBe(false);
    expect(validateBitcoinWatchAddress('').valid).toBe(false);
  });

  it('wipes in-memory Binance API secret immediately on lockVaultNow()', () => {
    useQuantTerminalStore.setState({
      vaultMeta: { hasVault: true, apiKey: 'pub-key-123', createdAt: Date.now() },
      isVaultLocked: false,
      binanceApiConfig: { apiKey: 'pub-key-123', apiSecret: 'super-secret-in-ram' },
    });

    useQuantTerminalStore.getState().lockVaultNow();
    const after = useQuantTerminalStore.getState();
    expect(after.binanceApiConfig.apiSecret).toBe('');
    expect(after.binanceApiConfig.apiKey).toBe('pub-key-123');
    expect(after.isVaultLocked).toBe(true);
  });
});

describe('Phase 13 (v3.3): AI Hypothesis Copilot Tools & Web Worker Offloading', () => {
  beforeEach(() => {
    useQuantTerminalStore.setState({ activeTab: 'valuation' });
  });

  it('executes all 4 new AI Hypothesis & Execution Copilot tools + /verify navigation', () => {
    const hyp = executeClientQuantTool('run_econometric_hypothesis', {
      testType: 'adf_test',
      varX: 'log_return',
      varY: 'forward_return',
      windowDays: 365,
    });
    expect(hyp.data.method).toBe('adf');
    expect(typeof hyp.data.observations).toBe('number');
    expect(Number(hyp.data.observations)).toBeGreaterThan(60);

    const v3 = executeClientQuantTool('get_v3_execution_plan', { budgetUsd: 1000 });
    expect(v3.data.baseBudgetUsd).toBe(1000);
    expect(Array.isArray(v3.data.tranches)).toBe(true);
    expect((v3.data.tranches as unknown[]).length).toBe(3);

    const proof = executeClientQuantTool('verify_ledger_proof', {});
    expect(proof.data.verifyPagePath).toBe('/verify');

    const exitPlan = executeClientQuantTool('simulate_scale_out_tax_plan', {
      holdingsBtc: 0.5,
      avgCostUsd: 60000,
    });
    expect(exitPlan.data.holdingsBtc).toBe(0.5);
    expect(Array.isArray(exitPlan.data.tranches)).toBe(true);
    expect((exitPlan.data.tranches as unknown[]).length).toBeGreaterThanOrEqual(4);

    const nav = executeClientQuantTool('navigate_terminal', { tab: 'verify' });
    expect(nav.data.navigatedTab).toBe('verify');
    expect(useQuantTerminalStore.getState().activeTab).toBe('verify');
  });

  it('executes EVALUATE_MODEL_REGISTRY and RUN_STATISTICAL_EXPERIMENT inside Web Worker handler', () => {
    const slice = HISTORICAL_DAILY_CANDLES.slice(-420);
    const models = executeQuantWorkerTaskSync({
      id: 't1',
      type: 'EVALUATE_MODEL_REGISTRY',
      payload: { candles: slice },
    });
    expect(Array.isArray(models)).toBe(true);
    expect(models.length).toBe(5);

    const stat = executeQuantWorkerTaskSync({
      id: 't2',
      type: 'RUN_STATISTICAL_EXPERIMENT',
      payload: {
        candles: slice,
        config: {
          method: 'adf',
          xVariable: 'log_return',
          yVariable: 'forward_return',
          lookback: 365,
          forecastHorizon: 7,
          window: 30,
          significanceLevel: 0.05,
        },
      },
    });
    expect(stat.method).toBe('adf');
    expect(stat.observations).toBeGreaterThan(100);
  });
});

describe('Phase 14 (v4.1): OpenTimestamps .ots Framing, Conformal PID & Multi-Asset VN Rebalancer', () => {
  it('wraps SHA-256 Merkle Root + calendar commitment in a valid OpenTimestamps v1 binary header', () => {
    const rootHex = 'ab'.repeat(32);
    const mockCalendarBytes = new Uint8Array([0xf0, 0x10, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06]);
    const proof = buildStandardOtsProofBytes(rootHex, mockCalendarBytes);
    expect(proof.length).toBe(OTS_HEADER_MAGIC.length + 1 + 1 + 32 + mockCalendarBytes.length);
    for (let i = 0; i < OTS_HEADER_MAGIC.length; i++) {
      expect(proof[i]).toBe(OTS_HEADER_MAGIC[i]);
    }
    expect(proof[OTS_HEADER_MAGIC.length]).toBe(OTS_VERSION_1);
    expect(proof[OTS_HEADER_MAGIC.length + 1]).toBe(OTS_OP_SHA256);
    expect(proof[OTS_HEADER_MAGIC.length + 2]).toBe(0xab);
  });

  it('computes counter-cyclical Vietnam multi-asset weights summing to 100% across MVRV regimes', () => {
    const deepValue = computeMultiAssetVnRebalancePlan({
      mvrvRatio: 0.95,
      riskProfile: 'balanced',
      holdingsUsd: { btcUsd: 2000, sjcGoldUsd: 3000, vndSavingsUsd: 4000, usdDryPowderUsd: 1000 },
      p2pUsdtVndRate: 25850,
    });
    const overheated = computeMultiAssetVnRebalancePlan({
      mvrvRatio: 2.8,
      riskProfile: 'balanced',
      holdingsUsd: { btcUsd: 6000, sjcGoldUsd: 2000, vndSavingsUsd: 1500, usdDryPowderUsd: 500 },
      p2pUsdtVndRate: 25850,
    });

    const sumDeep = deepValue.rows.reduce((s, r) => s + r.targetPct, 0);
    const sumHot = overheated.rows.reduce((s, r) => s + r.targetPct, 0);
    expect(sumDeep).toBe(100);
    expect(sumHot).toBe(100);

    const btcDeep = deepValue.rows.find((r) => r.key === 'btc')!.targetPct;
    const btcHot = overheated.rows.find((r) => r.key === 'btc')!.targetPct;
    expect(btcDeep).toBeGreaterThan(btcHot);
    expect(overheated.regimeCode).toBe('OVERHEATED_ROTATE');
  });

  it('runs 30D Purge-Gap + Conformal PID Control walk-forward evaluation cleanly', () => {
    const bars = HISTORICAL_DAILY_CANDLES.slice(-700).map((c) => ({
      date: c.time,
      close: c.close,
    }));
    const report = evaluateExogenousTailRiskWalkForward(bars);
    expect(report.status).toBe('verified_causal_walk_forward');
    expect(report.aciGamma).toBe(0.05);
    expect(report.evaluatedWindows).toBeGreaterThan(300);
    expect(report.empiricalCoverage80Pct).not.toBeNull();
    expect(report.empiricalCoverage80Pct!).toBeGreaterThanOrEqual(70);
    expect(report.empiricalCoverage80Pct!).toBeLessThanOrEqual(90);
  });
});
