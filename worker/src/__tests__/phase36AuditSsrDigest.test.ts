import { describe, it, expect } from 'vitest';
import frontendWorker, {
  buildBtcInvalidationRules,
  renderCrawlerDigestHtml,
  type EdgeSsrBootstrapSnapshot,
} from '../../../frontend-worker/index';
import { computeWorkerConfluenceScore } from '../../../src/domain/quant/sharedCoreMath';
import {
  buildDefaultInstitutionalInput,
  generateOrnsteinUhlenbeckCone,
} from '../../../src/domain/quant/institutionalQuantEngine';
import { shouldTransitionStrategyGate } from '../services/strategyGateLedgerService';
import { scoreMaturedForecastLedger30d } from '../services/mcpServerService';
import { computeCausalWalkForwardBrierAudit } from '../services/forecastLedgerService';
import { resolveHashRibbonsWithHysteresis } from '../services/networkMicrostructureService';
import {
  classifyCatalystCategory,
  passesStrictCatalystFilter,
  sanitizeTranslatedHeadlineVi,
} from '../services/newsFeed';

describe('BTC Quant Non-JS SSR Crawler Digest (Audit Fix)', () => {
  const snap: EdgeSsrBootstrapSnapshot = {
    price: 46404,
    change24h: -1.04,
    high24h: 47200,
    low24h: 45900,
    volume24h: 28_000_000_000,
    p2pUsdtVndRate: 26228,
    officialUsdVndRate: 26250,
    lastUpdated: Date.parse('2026-12-20T04:00:00Z'),
    realizedPrice: 49900,
    trueMarketMean: 55100,
    sthCostBasis: 61200,
    mvrv: 0.93,
    fngValue: 22,
    fngLabel: 'Extreme Fear',
    usM2YoY: 5.89,
    us10y: 4.99,
    etf7dUsdM: 120.5,
    sma200w: 44100,
    score: 88,
    zoneVi: 'Vùng giá rẻ lịch sử',
    zoneEn: 'DEEP_VALUE',
    spotSources: ['Binance Vision', 'Coinbase'],
    source: 'edge_ssr_d1',
  };

  it('keeps SSR volatility scenarios separate from historical and unverified coverage', async () => {
    const missing = renderCrawlerDigestHtml(snap, {});
    expect(missing).toContain('Chưa đủ dữ liệu giá hoặc biến động');
    const scenario = renderCrawlerDigestHtml(snap, { term: { quant: { realizedVolPct: 55 } } });
    expect(scenario).toContain('Khoảng danh nghĩa 80%');
    expect(scenario).not.toContain('80.6%');
    const response = await frontendWorker.fetch(new Request('https://example.test/methodology'), {} as never);
    const html = await response.text();
    expect(html).toContain('P50 là trung vị');
    expect(html).not.toMatch(/80\.6%|78\.4%|-0\.0417|0\.1376/);
  });

  it('uses dated hybrid STH readings before cached ones and rejects a wrong cohort or future date', () => {
    const sth = { value: 0.9333, date: '2025-01-02', cohort: 'sth', delayed: true };
    const render = (reading: typeof sth) => renderCrawlerDigestHtml(snap, {
      onchain: { bottom_exhaustion: { sth_sopr: reading } },
      bottomExhaustion: { sth_sopr: { ...sth, value: 0.9746, date: '2025-01-01' } },
    });
    expect(render(sth)).toContain('0.9333 · BGeometrics · 2025-01-02 UTC · Trễ · Chỉ tham khảo');
    expect(render(sth)).not.toContain('0.9746');
    expect(render({ ...sth, cohort: 'all' })).toContain('STH-SOPR:</strong> —');
    expect(render({ ...sth, date: '2099-01-01' })).toContain('STH-SOPR:</strong> —');
  });

  it('builds deterministic invalidation rules from live levels', () => {
    const rules = buildBtcInvalidationRules({
      sma200w: 44100,
      realizedPrice: 49900,
      sthCostBasis: 61200,
      hyOasPct: 3.71,
      nfci: -0.45,
      fedNetLiquidityT: 5.9,
    });
    expect(rules.length).toBeGreaterThanOrEqual(4);
    expect(rules.some((r) => r.ruleVi.includes('$44,100'))).toBe(true);
    expect(rules.some((r) => r.ruleVi.includes('NFCI vượt +0.50'))).toBe(true);
    expect(rules.some((r) => r.ruleVi.includes('HY OAS'))).toBe(false);
  });

  it('renders rich <noscript id="btc-ssr-digest"> with valuation, proof, invalidation, derivatives, onchain & macro', () => {
    const html = renderCrawlerDigestHtml(snap, {
      term: { quant: { mayerMultiple: 0.78, ahr999: 0.42, recommendedMultiplier: 2.0, capitulationUnlocked: false } },
      deriv: {
        summary: { aggregated_oi_usd: 31_980_000_000, avg_funding_8h_pct: 0.0045, tracked_venues_count: 18, total_venues_count: 19 },
        leverage_percentile_1y: { current_pct: 54 },
        coinbase_premium: { coinbasePremiumPct: -0.0332 },
        taker_buy_ratios: { pct1h: 43.0, pct4h: 42.9, pct24h: 48.2 },
        key_liquidation_levels: {
          shortsAbove: [{ midPrice: 47754, estLiqUsd: 315_511_491, distancePct: 2.8 }],
          longsBelow: [{ midPrice: 42234, estLiqUsd: 297_714_134, distancePct: -9.1 }],
        },
      },
      onchain: { metrics: [{ key: 'nupl', value: -0.075 }] },
      bottomExhaustion: {
        sth_sopr: { value: 0.9915, cohort: 'sth', date: '2025-01-01' },
        sell_side_risk_ratio: { value: 0.000663, date: '2025-01-01' },
      },
      mempool: { hashrateEh: 920.4, difficultyChange: -3.04, hashRibbonsStatusVi: 'Thợ Đào Đầu Hàng (Vùng Gom Sâu)' },
      walkForward: {
        evaluatedWindows: 1040,
        dateRangeStart: '2024-01-15',
        dateRangeEnd: '2026-12-19',
        modelBrierScore: 0.1101,
        climatologyBrierScore: 0.1133,
        brierSkillScore: 0.029,
        empiricalCoverage80Pct: 74.9,
      },
      macro: {
        fred: {
          fedNetLiquidityTrillions: 5.9,
          fedWalclTrillions: 6.75,
          fedTgaBillions: 849.7,
          fedRrpBillions: 0.47,
          hyCreditSpreadPct: 3.71,
          us10yRealYieldPct: 2.86,
          iceDxy: 106.44,
          vix: 20.38,
          brentOilUsd: 87.8,
          fomcOdds: { nextMeeting: '2027-01-27', hike25bpPct: 84.0, holdPct: 16.0, terminalRatePct: 4.71 },
        },
        stablecoinLiquidity: { totalSupplyBillionsUsd: 279.0, change7dPct: 0.8 },
      },
      etf: { dayNetInflowMillionsUSD: 66.6, flow7dMillionsUSD: 120.5, flow30dMillionsUSD: 980.2 },
      ledger: { totalEntries: 38, firstDate: '2026-11-09', lastDate: '2026-12-20', otsAnchors: 7 },
    });

    expect(html).toContain('<noscript id="btc-ssr-digest">');
    expect(html).toContain('$46,404');
    expect(html).toContain('MVRV:</strong> 0.93×');
    expect(html).toContain('88/100');
    expect(html).toContain('1040 cửa sổ chồng lấn');
    expect(html).toContain('38 bản ghi đã băm chuỗi');
    expect(html).toContain('Điều kiện vô hiệu hóa tín hiệu đáy');
    expect(html).toContain('$31.98B');
    expect(html).toContain('0.9915 · BGeometrics · 2025-01-01 UTC · Bản lưu');
    expect(html).toContain('920 EH/s');
    expect(html).toContain('Fed Net Liquidity');
    expect(html).toContain('https://btc.thunderkill016.workers.dev/api/v1/brief?format=markdown');
    expect(html).not.toContain('undefined');
  });

  it('proxies /api/* requests through env.EDGE_WORKER Service Binding preserving method, headers & query', async () => {
    let capturedReq: Request | null = null;
    const mockEdge = {
      async fetch(req: Request) {
        capturedReq = req;
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    } as unknown as Fetcher;
    const mockAssets = {
      async fetch() {
        return new Response('should-not-hit-assets', { status: 404 });
      },
    } as unknown as Fetcher;

    const incoming = new Request('https://btc.thunderkill016.workers.dev/api/v1/mcp?mode=ro', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '203.0.113.42',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });

    const res = await frontendWorker.fetch(incoming, {
      ASSETS: mockAssets,
      EDGE_WORKER: mockEdge,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(capturedReq).not.toBeNull();
    expect(capturedReq!.url).toBe('https://btc.thunderkill016.workers.dev/api/v1/mcp?mode=ro');
    expect(capturedReq!.method).toBe('POST');
    expect(capturedReq!.headers.get('CF-Connecting-IP')).toBe('203.0.113.42');
  });

  it('Round 2: uses honest unconfirmed zone label instead of Đáy Chu Kỳ Xác Nhận', () => {
    const res = computeWorkerConfluenceScore({
      currentPrice: 46410,
      ahr999: 0.35,
      mayer: 0.67,
      rsi14: 26,
      fundingRate: 0.00005,
      fearGreed: 13,
      dxyChange: 0.5,
      m2YoYPct: 5.89,
      isBearTrap: false,
      geom200d: 68000,
      fairValue: 110000,
      sma200w: 68560,
      realizedPrice: 49813,
      trueMarketMean: 70247,
      mvrv: 0.93,
      avivRatio: 0.66,
    });
    expect(res.score).toBeGreaterThanOrEqual(80);
    expect(res.zoneVi).toContain('Chờ Xác Nhận');
    expect(res.zoneVi).not.toContain('Đáy Chu Kỳ Xác Nhận');
  });

  it('Round 2: Hard Gate hysteresis blocks missing-data & <6h flapping', () => {
    const nowMs = Date.parse('2026-12-20T04:00:00Z');
    const latest = {
      new_gate_state: 'DEEP_DISCOUNT_UNCONFIRMED',
      timestamp_utc: '2026-12-20T03:30:00Z',
      applied_multiplier: 0.8,
    };
    // Both flow sensors null -> freeze
    expect(
      shouldTransitionStrategyGate({
        latest,
        candidateState: 'ACCUMULATION_STABILIZING',
        etfNetFlow7dUsdM: null,
        coinbasePremiumPct: null,
        nowMs,
      }).reason
    ).toBe('missing_data_freeze');
    // Only 30m elapsed -> hysteresis hold
    expect(
      shouldTransitionStrategyGate({
        latest,
        candidateState: 'ACCUMULATION_STABILIZING',
        etfNetFlow7dUsdM: 100,
        coinbasePremiumPct: 0.05,
        nowMs,
      }).reason
    ).toBe('hysteresis_hold');
    // >6h elapsed -> allow transition
    expect(
      shouldTransitionStrategyGate({
        latest,
        candidateState: 'ACCUMULATION_STABILIZING',
        etfNetFlow7dUsdM: 100,
        coinbasePremiumPct: 0.05,
        nowMs: nowMs + 7 * 3600_000,
      }).allow
    ).toBe(true);
    // Safety override for DISTRIBUTION_TAKE_PROFIT bypasses dwell
    expect(
      shouldTransitionStrategyGate({
        latest,
        candidateState: 'DISTRIBUTION_TAKE_PROFIT',
        etfNetFlow7dUsdM: 100,
        coinbasePremiumPct: 0.05,
        nowMs,
      }).reason
    ).toBe('safety_override');
  });

  it('Round 2: 90D cone calibration yields realistic p10 tail risk and sane asymmetry', () => {
    const input = buildDefaultInstitutionalInput({
      spotPrice: 46410,
      realizedPrice: 49813,
      trueMarketMeanPrice: 70247,
      powerLawFairValue: 115000,
      sthCostBasis: 61457,
      mvrv: 0.93,
      avivRatio: 0.66,
      annualizedVol: 0.715,
      fundingRateAprPct: 8.0,
      oiZScore: 0.2,
      m2MomentumYoYPct: 5.89,
      etfNetFlow7dUsdM: -902,
      baseDcaMultiplier: 0.8,
      capitulationGateOpen: false,
      horizonDays: 90,
    });
    const cone = generateOrnsteinUhlenbeckCone(input);
    expect(cone.downsideP10Pct).toBeLessThanOrEqual(-22);
    expect(cone.asymmetryRatio).toBeLessThan(4.0);
    expect(cone.p10).toBeLessThan(cone.p25);
    expect(cone.p25).toBeLessThan(cone.p50);
    expect(cone.p50).toBeLessThan(cone.p75);
    expect(cone.p75).toBeLessThan(cone.p90);
  });

  it('Round 2: reports timestamp-matched D1 price movement without scoring unverified forecasts and adds block-bootstrap CI', () => {
    const outcomes = scoreMaturedForecastLedger30d([
      {
        date_utc: '2026-11-09', timestamp_utc: '2026-11-09T00:00:00Z', created_at: Date.parse('2026-11-09T00:00:00Z'),
        spot_price: 50000,
        confluence_score: 72,
        quantiles_30d_json: JSON.stringify({ p10: 42000, p90: 60000 }),
      },
      {
        date_utc: '2026-12-09', timestamp_utc: '2026-12-09T00:00:00Z', created_at: Date.parse('2026-12-09T00:00:00Z'),
        spot_price: 52500,
        confluence_score: 70,
        quantiles_30d_json: JSON.stringify({ p10: 44000, p90: 62000 }),
      },
    ]);
    expect(outcomes.matured_30d_count).toBe(1);
    expect(outcomes.hit_80_band_pct).toBeNull();
    expect(outcomes.bullish_positive_30d_pct).toBeNull();
    expect(outcomes.avg_return_30d_pct).toBeCloseTo(5, 1);

    const closes = Array.from({ length: 240 }, (_, i) => ({
      date: new Date(Date.parse('2026-01-01T00:00:00Z') + i * 86_400_000).toISOString().slice(0, 10),
      close: 50000 * Math.exp(0.24 * Math.sin(i / 14)),
    }));
    const wf = computeCausalWalkForwardBrierAudit(closes, 'unit-test');
    expect(wf.effectiveIndependentSamples).toBeGreaterThanOrEqual(1);
    expect(wf.bssCi95Low).not.toBeNull();
    expect(wf.bssCi95High).not.toBeNull();
  });

  it('Round 2: newsFeed blocks gold smuggling, classifies IEEPA tariffs as FED_MACRO, and guards bullish polarity', () => {
    expect(passesStrictCatalystFilter('Border police seize gold smuggling ring at airport')).toBe(false);
    expect(classifyCatalystCategory('Supreme Court hears IEEPA tariff refund case for US Treasury')).toBe('FED_MACRO');
    expect(
      sanitizeTranslatedHeadlineVi(
        'UTXO Management says dropping the Tripwire makes Waystone bullish for Bitcoin',
        'UTXO Management nói bỏ Tripwire là điều tồi tệ cho Bitcoin'
      )
    ).toBeNull();
    expect(
      sanitizeTranslatedHeadlineVi(
        'Stablecoin volume jumps on Base and Arbitrum',
        'Khối lượng stablecoin tăng trên cơ sở và trọng tài'
      )
    ).toContain('Base và Arbitrum');
  });

  it('Round 3: Hash Ribbons freezes on missing 1y history and enforces ±0.5% hysteresis deadband', () => {
    const prev = {
      hashSma30D: 972,
      hashSma60D: 991,
      hashRibbonsStatus: 'CAPITULATION' as const,
      hashRibbonsStatusVi: 'Thợ Đào Đầu Hàng (Vùng Gom Sâu)',
      hashRibbonsDiffPct: -1.91,
    };
    const frozen = resolveHashRibbonsWithHysteresis({ hrVals: [], fallbackHashrateEh: 918, previous: prev });
    expect(frozen.hashRibbonsStatus).toBe('CAPITULATION');
    expect(frozen.hashSma30D).toBe(972);

    // Slight +0.2% uptick inside ±0.5% deadband holds CAPITULATION
    const slightlyUp = [
      ...Array.from({ length: 30 }, () => 998e18),
      ...Array.from({ length: 30 }, () => 1002e18),
    ];
    const held = resolveHashRibbonsWithHysteresis({ hrVals: slightlyUp, fallbackHashrateEh: 998, previous: prev });
    expect(held.hashRibbonsStatus).toBe('CAPITULATION');
  });

  it('Round 3: ledger scoring produces weekly_matured_count and Equal-DCA vs Score-DCA benchmark', () => {
    const res = scoreMaturedForecastLedger30d(
      [
        { date_utc: '2026-11-09', timestamp_utc: '2026-11-09T00:00:00Z', created_at: Date.parse('2026-11-09T00:00:00Z'), spot_price: 65000, confluence_score: 70, quantiles_30d_json: null },
        { date_utc: '2026-11-10', timestamp_utc: '2026-11-10T00:00:00Z', created_at: Date.parse('2026-11-10T00:00:00Z'), spot_price: 64000, confluence_score: 72, quantiles_30d_json: null },
        { date_utc: '2026-12-09', timestamp_utc: '2026-12-09T00:00:00Z', created_at: Date.parse('2026-12-09T00:00:00Z'), spot_price: 47000, confluence_score: 88, quantiles_30d_json: null },
        { date_utc: '2026-12-10', timestamp_utc: '2026-12-10T00:00:00Z', created_at: Date.parse('2026-12-10T00:00:00Z'), spot_price: 46500, confluence_score: 88, quantiles_30d_json: null },
      ],
      46500
    );
    expect(res.matured_30d_count).toBe(2);
    expect(res.weekly_matured_count).toBe(1);
    expect(res.dca_benchmark).not.toBeNull();
    expect(res.dca_benchmark!.sample_days).toBe(4);
    expect(typeof res.dca_benchmark!.alpha_vs_equal_dca_pct).toBe('number');
  });
});
