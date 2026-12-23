import { describe, it, expect, beforeEach } from 'vitest';
import { vi } from 'vitest';
vi.mock('../lib/useCanonicalSnapshot', async () => {
  const { canonicalFixture } = await import('./canonicalFixture');
  return { readCanonicalSnapshot: () => canonicalFixture() };
});
import { calculateWilderAtr14 } from '../domain/quant/sharedCoreMath';
import { formatSignedPct } from '../lib/formatters';
import {
  computeCanonicalForecastSha256,
  computeMerkleRootSha256 as clientMerkleRoot,
} from '../domain/quant/modernForecastModels';
import { computeMerkleRootSha256 as workerMerkleRoot } from '../../worker/src/forecastQuantEdge';
import { validateBitcoinWatchAddress } from '../../worker/src/services/coldWalletService';
import {
  OTS_ATTESTATION,
  OTS_HEADER_MAGIC,
  OTS_OP_APPEND,
  OTS_OP_SHA256,
  OTS_VERSION_1,
  buildStandardOtsProofBytes,
  bytesToHex,
  parseOtsProof,
  reverseBytes,
  spliceUpgradedOtsProof,
} from '../../worker/src/services/otsAnchorService';
import { computeMultiAssetVnRebalancePlan } from '../domain/quant/multiAssetVnAllocator';
import {
  evaluateExogenousTailRiskWalkForward,
  fitCausalGarchEvtGpdTail,
} from '../domain/quant/v3/exogenousTailRiskModel';
import { HISTORICAL_EXOGENOUS_PIT_2021_2026 } from '../data/historicalExogenousPit';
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

describe('Phase 15 (v4.2): OpenTimestamps Binary VM Auto-Upgrade, Cross-Asset PiT & GARCH-EVT', () => {
  it('parses PendingAttestation, splices upgraded BitcoinBlockHeaderAttestation, and verifies reversed block Merkle root', async () => {
    const rootHex = 'd3de0fab76cdd786a5473a7b8ef691641a04eb0fa52cd05e882e0b693d8081c5';
    const calendarUri = 'https://alice.btc.calendar.opentimestamps.org';
    const uriBytes = new TextEncoder().encode(calendarUri);

    // Build a standard pending commitment: OP_APPEND(4B) -> OP_SHA256 -> PendingAttestation(uri)
    const nonce = new Uint8Array([0x11, 0x22, 0x33, 0x44]);
    const pendingTag = new Uint8Array([0x83, 0xdf, 0xe3, 0x0d, 0x2e, 0xf9, 0x0c, 0x8e]);
    const pendingPayload = new Uint8Array(1 + uriBytes.length);
    pendingPayload[0] = uriBytes.length;
    pendingPayload.set(uriBytes, 1);

    const pendingCommitment = new Uint8Array(
      1 + 1 + nonce.length + 1 + 1 + 8 + 1 + pendingPayload.length
    );
    let p = 0;
    pendingCommitment[p++] = OTS_OP_APPEND;
    pendingCommitment[p++] = nonce.length;
    pendingCommitment.set(nonce, p);
    p += nonce.length;
    pendingCommitment[p++] = OTS_OP_SHA256;
    pendingCommitment[p++] = OTS_ATTESTATION;
    pendingCommitment.set(pendingTag, p);
    p += 8;
    pendingCommitment[p++] = pendingPayload.length;
    pendingCommitment.set(pendingPayload, p);

    const pendingOts = buildStandardOtsProofBytes(rootHex, pendingCommitment);
    const parsedPending = await parseOtsProof(pendingOts);
    expect(parsedPending.validHeader).toBe(true);
    expect(parsedPending.merkleRootHex).toBe(rootHex);
    expect(parsedPending.pendingAttestations).toHaveLength(1);
    expect(parsedPending.pendingAttestations[0].calendarUri).toBe(calendarUri);
    expect(parsedPending.pendingAttestations[0].commitmentHex).toMatch(/^[0-9a-f]{64}$/);

    // Build upgraded continuation replacing PendingAttestation with OP_SHA256 + BitcoinBlockHeaderAttestation(height=918420)
    // Encode 918420 as LEB128 varuint: 918420 = 0xe0394 -> [0x94, 0x87, 0x38]
    const heightLeb128 = new Uint8Array([0x94, 0x87, 0x38]);
    const btcTag = new Uint8Array([0x05, 0x88, 0x96, 0x0d, 0x73, 0xd7, 0x19, 0x01]);
    const continuation = new Uint8Array(1 + 1 + 8 + 1 + heightLeb128.length);
    let c = 0;
    continuation[c++] = OTS_OP_SHA256;
    continuation[c++] = OTS_ATTESTATION;
    continuation.set(btcTag, c);
    c += 8;
    continuation[c++] = heightLeb128.length;
    continuation.set(heightLeb128, c);

    const upgradedOts = spliceUpgradedOtsProof(
      pendingOts,
      parsedPending.pendingAttestations[0],
      continuation
    );
    const parsedUpgraded = await parseOtsProof(upgradedOts);
    expect(parsedUpgraded.validHeader).toBe(true);
    expect(parsedUpgraded.pendingAttestations).toHaveLength(0);
    expect(parsedUpgraded.bitcoinAttestations).toHaveLength(1);
    expect(parsedUpgraded.bitcoinAttestations[0].blockHeight).toBe(918420);

    // Independently verify expected Bitcoin block Merkle root = reverseBytes(SHA256(commitmentBytes))
    const commitHex = parsedPending.pendingAttestations[0].commitmentHex;
    const commitBytes = new Uint8Array(32);
    for (let i = 0; i < 32; i++) commitBytes[i] = parseInt(commitHex.slice(i * 2, i * 2 + 2), 16);
    const finalDigest = new Uint8Array(await crypto.subtle.digest('SHA-256', commitBytes));
    expect(parsedUpgraded.bitcoinAttestations[0].expectedBlockMerkleRootHex).toBe(
      bytesToHex(reverseBytes(finalDigest))
    );
  });

  it('validates authentic 2021-2026 Cross-Asset PiT dataset, positive causal BSS (+0.028) and GARCH-EVT GPD Expected Shortfall', () => {
    expect(HISTORICAL_EXOGENOUS_PIT_2021_2026.length).toBeGreaterThan(2000);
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

    const report = evaluateExogenousTailRiskWalkForward(exoBars);
    expect(report.status).toBe('verified_causal_walk_forward');
    expect(report.featureMode).toBe('CROSS_ASSET_EXOGENOUS_PIT');
    expect(report.exogenousCoveragePct).toBeGreaterThan(95);
    expect(report.evaluatedWindows).toBeGreaterThan(1800);
    expect(report.brierSkillScore).toBeGreaterThan(0.015);
    expect(report.empiricalCoverage80Pct).toBeGreaterThanOrEqual(77);
    expect(report.empiricalCoverage80Pct).toBeLessThanOrEqual(83);
    expect(report.garchEvtTail).not.toBeNull();
    expect(report.garchEvtTail!.cvar95Loss30dPct).toBeGreaterThanOrEqual(
      report.garchEvtTail!.var95Loss30dPct
    );

    const syntheticGpd = fitCausalGarchEvtGpdTail(
      Array.from({ length: 120 }, (_, i) => -1.0 + (i / 120) * 3.8),
      0.16
    );
    expect(syntheticGpd).not.toBeNull();
    expect(syntheticGpd!.cvar95Loss30dPct).toBeGreaterThanOrEqual(syntheticGpd!.var95Loss30dPct);
  });
});

describe('Phase 16 (v4.3): Global Zero-Console-Error Geo-Block Immunity & CI Invariants', () => {
  it('enforces zero direct browser fetch() calls to geo-blocked exchanges or flaky direct mempool APIs in runtime clients', async () => {
    const [derivMod, realMod, obMod, wsMod, apiMod] = await Promise.all([
      import('../infrastructure/api/derivativesRest'),
      import('../infrastructure/api/realDataService'),
      import('../infrastructure/orderbook/binanceOrderbook'),
      import('../infrastructure/websocket/binanceWebSocket'),
      import('../services/api'),
    ]);

    const runtimeBodies = [
      derivMod.fetchDerivativesMicrostructure.toString(),
      realMod.fetchRealBinanceCandles.toString(),
      realMod.fetchRealFuturesData.toString(),
      realMod.fetchRealMempoolMiningData.toString(),
      realMod.fetchRealFxAndPrices.toString(),
      obMod.fetchLiveBinanceOrderbook.toString(),
      wsMod.CryptoWebSocketManager.toString(),
      apiMod.fetchHistoricalDailyKlines.toString(),
      apiMod.fetchHistoricalWeeklyKlines.toString(),
      apiMod.fetchMempoolFees.toString(),
    ];

    const forbiddenHostPattern =
      /https:\/\/(api\.binance\.com|fapi\.binance\.com|api\.bybit\.com|mempool\.space\/api)/;

    for (const src of runtimeBodies) {
      expect(src).not.toMatch(forbiddenHostPattern);
    }
  });
});

describe('Phase 17 (v4.4): Plain-Language Metric Glossary & Label Auto-Resolver', () => {
  it('validates complete bilingual glossary entries and resolves real KPI labels accurately', async () => {
    const [{ METRIC_GLOSSARY, getGlossaryEntry }, { inferGlossaryIdFromLabel }] = await Promise.all([
      import('../data/metricGlossary'),
      import('../lib/glossaryEvents'),
    ]);

    expect(METRIC_GLOSSARY.length).toBeGreaterThanOrEqual(24);
    const seenIds = new Set<string>();
    for (const entry of METRIC_GLOSSARY) {
      expect(seenIds.has(entry.id)).toBe(false);
      seenIds.add(entry.id);
      expect(entry.nameVi.trim().length).toBeGreaterThan(2);
      expect(entry.nameEn.trim().length).toBeGreaterThan(2);
      expect(entry.plainVi.trim().length).toBeGreaterThan(10);
      expect(entry.plainEn.trim().length).toBeGreaterThan(10);
      expect(entry.goodVi.trim().length).toBeGreaterThan(5);
      expect(entry.riskVi.trim().length).toBeGreaterThan(5);
    }

    const labelChecks: Array<[string, string]> = [
      ['Điểm Định Giá Tích Sản (Contrarian)', 'contrarian_score'],
      ['ATR 14 (Wilder)', 'atr14'],
      ['Funding Rate (8h)', 'funding_rate'],
      ['MVRV Z-Score', 'mvrv'],
      ['True Market Mean / AVIV', 'aviv'],
      ['Kiểm Toán Walk-Forward 30D (BSS)', 'bss'],
      ['Xác Minh Độc Lập Trên Trình Duyệt (WebCrypto)', 'merkle_ots'],
      ['Fed Net Liquidity (WALCL−TGA−RRP)', 'fed_netliq'],
      ['US HY OAS (Credit)', 'hy_oas'],
      ['CBOE VIX (VIXCLS)', 'vix'],
    ];

    for (const [label, expectedId] of labelChecks) {
      const resolved = inferGlossaryIdFromLabel(label);
      expect(resolved).toBe(expectedId);
      expect(getGlossaryEntry(resolved!)).toBeDefined();
    }
  });
});
