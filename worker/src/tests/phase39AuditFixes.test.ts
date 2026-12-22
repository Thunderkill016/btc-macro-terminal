import { describe, expect, it } from 'vitest';
import {
  parseNyFedEffrJson,
  parseNyFedOnRrpJson,
  reconcileNetLiquidityHistoryAndHeadline,
} from '../services/fredMacroService';
import {
  CANONICAL_OI_VENUES,
  evaluateCanonicalOiCoverage,
  normalizeOiVenueId,
} from '../../../src/domain/quant/dataContractGuards';
import { buildEffectiveGate } from '../../../src/domain/quant/effectiveGateBuilder';
import { assertCanonicalOiInvariant } from '../../../contracts/invariants';
import { buildPublicSnapshotData, deduplicateEconomicCalendar, scoreMaturedForecastLedger30d } from '../services/mcpServerService';
import { evaluateV61HardGate } from '../../../src/domain/quant/v61HardGateEngine';
import { recordStrategyGateTransition, shouldTransitionStrategyGate } from '../services/strategyGateLedgerService';
import { buildEdgeQuantSnapshot } from '../services/marketSnapshot';
import { fetchCoinbasePremiumIndex } from '../services/coinbasePremiumService';
import {
  classifyCatalystCategory,
  classifyNewsSentiment,
  clusterCatalystNewsItems,
  normalizeInstitutionalNewsList,
  passesStrictCatalystFilter,
  sanitizeTranslatedHeadlineVi,
} from '../services/newsFeed';

function createMockDb(initial: Record<string, { data: any; updatedAt?: number }>) {
  return {
    prepare() {
      let key = '';
      const stmt = {
        bind(...args: any[]) {
          key = String(args[0] || '');
          return stmt;
        },
        async first() {
          const hit = initial[key];
          if (!hit) return null;
          return {
            payload_json: JSON.stringify(hit.data),
            updated_at: hit.updatedAt ?? Date.now(),
          };
        },
        async all() {
          return { results: [] };
        },
        async run() {
          return { success: true };
        },
      };
      return stmt;
    },
  } as unknown as D1Database;
}

describe('Phase 39 Audit Fixes: Liquidity Parity, Fixed OI Venue IDs, True as_of, FOMC & News', () => {
  it('parses NY Fed domestic ON RRP & EFFR and enforces <= $0.05T Net Liquidity parity', () => {
    const nyFedRrpSample = JSON.stringify({
      repo: {
        operations: [
          { operationDate: '2026-12-21', operationType: 'Reverse Repo', totalAmtAccepted: 296_000_000 },
          { operationDate: '2026-12-16', operationType: 'Reverse Repo', totalAmtAccepted: 9_871_000_000 },
        ],
      },
    });
    const rrpObs = parseNyFedOnRrpJson(nyFedRrpSample);
    expect(rrpObs).toEqual([
      { date: '2026-12-16', value: 9.871 },
      { date: '2026-12-21', value: 0.296 },
    ]);

    const effr = parseNyFedEffrJson(
      JSON.stringify({
        refRates: [
          { effectiveDate: '2026-12-18', type: 'EFFR', percentRate: 4.14, targetRateFrom: 4.0, targetRateTo: 4.25 },
        ],
      })
    );
    expect(effr?.ratePct).toBe(4.14);

    // If headline net liquidity is null (missing true ON RRP), history & RoC must be null/empty (never faked)
    const unavail = reconcileNetLiquidityHistoryAndHeadline({
      history52W: [
        { date: '2026-12-09', netLiqTrillions: 5.82, walclTrillions: 6.75, tgaBillions: 920, rrpBillions: 10, bankReservesTrillions: 2.9 },
      ],
      headlineNetLiqTrillions: null,
      headlineWalclTrillions: 6.75,
      headlineTgaBillions: 849.7,
      headlineRrpBillions: null,
      headlineDate: '2026-12-16',
    });
    expect(unavail.netLiqTrillions).toBeNull();
    expect(unavail.history52W).toEqual([]);

    // Reconciling H.4.1 history against Wednesday WTREGEN headline keeps final point within <= $0.05T
    // AND computes 4W RoC strictly from the final published history endpoints ($5.881T -> $5.900T).
    const rec = reconcileNetLiquidityHistoryAndHeadline({
      history52W: [
        { date: '2026-11-18', netLiqTrillions: 5.849, walclTrillions: 6.741, tgaBillions: 892.3, rrpBillions: 0.3, bankReservesTrillions: 3.002 },
        { date: '2026-11-25', netLiqTrillions: 5.808, walclTrillions: 6.732, tgaBillions: 923.6, rrpBillions: 0.3, bankReservesTrillions: 2.929 },
        { date: '2026-12-02', netLiqTrillions: 5.792, walclTrillions: 6.738, tgaBillions: 944.7, rrpBillions: 0.9, bankReservesTrillions: 2.911 },
        { date: '2026-12-09', netLiqTrillions: 5.92, walclTrillions: 6.743, tgaBillions: 823.0, rrpBillions: 0.3, bankReservesTrillions: 3.043 },
        { date: '2026-12-16', netLiqTrillions: 5.815, walclTrillions: 6.75, tgaBillions: 924.4, rrpBillions: 9.9, bankReservesTrillions: 2.919 },
      ],
      headlineNetLiqTrillions: 5.9,
      headlineWalclTrillions: 6.75,
      headlineTgaBillions: 849.7,
      headlineRrpBillions: 0.3,
      headlineDate: '2026-12-16',
    });
    const lastPt = rec.history52W[rec.history52W.length - 1];
    expect(Math.abs(lastPt.netLiqTrillions - 5.9)).toBeLessThanOrEqual(0.05);
    expect(rec.roc4wPct).toBeCloseTo(((5.9 - 5.849) / 5.849) * 100, 2);
  });

  it('normalizes canonical OI venue IDs and excludes stale (>30m) OI from Hard Gate', () => {
    expect(normalizeOiVenueId('Bitget USDT-Futures')).toBe('bitget_futures');
    expect(normalizeOiVenueId('Bitget Futures')).toBe('bitget_futures');
    const cov = evaluateCanonicalOiCoverage(
      {
        'Binance Futures': 7.6e9,
        'Bybit Futures': 3.1e9,
        'OKX USDT-SWAP': 1.4e9,
        'Bitget USDT-Futures': 1.7e9,
        'Gate.io USDT-Futures': 1.8e9,
        'Deribit Perpetual': 1.6e9,
        'CME Bitcoin Futures': 4.4e9,
      },
      {
        binance_futures: 7.4e9,
        bybit_linear: 3.0e9,
        okx_usdt_swap: 1.4e9,
        'Bitget Futures': 1.65e9,
        gate_futures: 1.7e9,
        deribit_perp: 1.5e9,
        cme_bitcoin_futures: 4.5e9,
      },
      CANONICAL_OI_VENUES
    );
    expect(cov.same_venue_comparable).toBe(true);
    expect(cov.missing_canonical_venues).toEqual([]);
    expect(
      assertCanonicalOiInvariant({
        canonicalVenues: [...CANONICAL_OI_VENUES],
        activeVenues: [
          'Binance Futures',
          'Bybit Futures',
          'OKX USDT-SWAP',
          'Bitget USDT-Futures',
          'Gate.io USDT-Futures',
          'Deribit Perpetual',
          'CME Bitcoin Futures',
        ],
        oiChange: 2.4,
      }).ok
    ).toBe(true);

    const gateWithStaleOi = buildEffectiveGate({
      spotPrice: 45000,
      mvrv: 0.9,
      sma200w: 68800,
      oiStale: true,
      rawPillarMultiplier: 2.1,
    });
    expect(gateWithStaleOi.excludedStaleMetrics).toContain('oi_aggregated');
    expect(gateWithStaleOi.v61Decision.excludedStaleMetrics).toContain('oi_aggregated');
    expect(gateWithStaleOi.v61Decision.indicatorHealth.alertTextVi).toContain('30 phút');
  });

  it('uses real underlying as_of dates (not wrapper fetch time) & catches out-of-band FOMC currentEffectivePct', async () => {
    const stale10hIso = new Date(Date.now() - 10 * 3600_000).toISOString();
    const db = createMockDb({
      terminal_state_v4: {
        updatedAt: Date.now(),
        data: {
          live: { price: 45020, spotSources: ['Coinbase', 'Kraken'], priceChange24h: -2.0, timestamp: Date.parse('2026-12-22T01:55:00Z') },
          quant: { mvrv: 0.9, sma200w: 68777, confluenceScore: 88, recommendedMultiplier: 0.8 },
        },
      },
      etf_flows_live_v4: {
        updatedAt: Date.now(),
        data: { source: 'farside_etf_live', latestDateIso: '2026-12-21', flow7dMillionsUSD: -700.3 },
      },
      derivatives_inst_live_v9: {
        updatedAt: Date.now(), // freshly touched wrapper MUST NOT mask stale data!
        data: {
          ingested_at: stale10hIso,
          summary: { aggregated_oi_usd: 32e9, avg_funding_8h_pct: 0.007 },
        },
      },
      macro_live_v9: {
        data: {
          fred: {
            fedNetLiquidityTrillions: 5.9,
            fedNetLiquidityUpdatedAt: '2026-12-16',
            fedWalclDate: '2026-12-16',
            vixDate: '2026-12-18',
            fomcOdds: {
              nextMeeting: '2027-01-27',
              hike25bpPct: 88,
              holdPct: 12,
              cut25bpPct: 0,
              terminalRatePct: 4.75,
              currentEffectivePct: 3.88,
              currentTargetLowerPct: 4.0,
              currentTargetUpperPct: 4.25,
              meetings: [1, 2, 3, 4, 5, 6].map((i) => ({ futuresPrice: 95 + i * 0.05 })),
              updatedAtUtc: '2026-12-22T01:21:05Z',
            },
          },
        },
      },
    });

    const snap: any = await buildPublicSnapshotData({ DB: db } as any);
    expect(snap.as_of.etf_date).toBe('2026-12-21');
    expect(snap.as_of.oi_utc).toBe(stale10hIso);
    expect(snap.freshness_registry.find((r: any) => r.metric === 'spot_usd').source).toBe('snapshot: Coinbase, Kraken');
    expect(snap.plain_summary_vi.actionGuidanceVi).toContain('Chưa đủ dữ liệu');
    expect(snap.plain_summary_vi.flowAndLeverageVi).not.toContain('Funding');
    expect(snap.as_of.fed_liquidity_date).toBe('2026-12-16');

    const oiEntry = snap.freshness_registry.find((f: any) => f.metric === 'oi_aggregated');
    expect(oiEntry.stale).toBe(true);
    expect(oiEntry.excluded_from_gate).toBe(true);
    expect(snap.effective_gate.excluded_stale_metrics).toContain('oi_aggregated');

    // Out-of-band 3.88% vs [4.00%, 4.25%] must be caught!
    expect(snap.fomc_odds.contracts_used).toBe(6);
    expect(snap.fomc_odds.effective_rate_valid).toBe(false);
    expect(snap.fomc_odds.effective_rate_pct).toBeNull();
    expect(snap.fomc_odds.effective_rate_warning).toContain('3.88%');
  });

  it('deduplicates Core PCE calendar entries & fixes GSP sentiment + Power Games/Rally translations', () => {
    const deduped = deduplicateEconomicCalendar([
      {
        id: 'ff_usd_core_pce_price_index_m_m_2026-12-23',
        title: 'Lạm phát lõi Core PCE Mỹ (MoM)',
        region: 'US',
        releaseAt: '2026-12-23T13:30:00.000Z',
        period: 'T12/2026',
        expected: 0.2,
        prior: 0.3,
        source: 'FF · USD',
      },
      {
        id: 'sched-us-pce-2026-12',
        title: 'Lạm phát lõi Mỹ Core PCE (Thước đo Fed)',
        region: 'US',
        releaseAt: '2026-12-28T13:30:00.000Z',
        period: 'T11/2026',
        expected: null,
        prior: 3.26,
        source: 'U.S. BEA',
      },
      {
        id: 'ff_cad_gdp_m_m_2026-12-23',
        title: 'GDP m/m (CAD)',
        region: 'GLOBAL',
        releaseAt: '2026-12-23T13:30:00.000Z',
        period: 'T12/2026',
        source: 'FF · CAD',
      },
      {
        id: 'ff_gbp_gdp_m_m_2026-12-23',
        title: 'GDP m/m (GBP)',
        region: 'GLOBAL',
        releaseAt: '2026-12-23T07:00:00.000Z',
        period: 'T12/2026',
        source: 'FF · GBP',
      },
      {
        id: 'sched-us-pce-2027-01',
        title: 'Lạm phát lõi Mỹ Core PCE (Thước đo Fed)',
        region: 'US',
        releaseAt: '2027-01-27T13:30:00.000Z',
        period: 'T12/2026',
        source: 'U.S. BEA',
      },
    ]);
    // Live Dec 23 Core PCE (MoM 0.2 / 0.3) overrides static Dec 28 placeholder (never mixes YoY 3.26!),
    // AND Canada GDP (CAD) and UK GDP (GBP) stay completely separate!
    expect(deduped).toHaveLength(4);
    const decPce = deduped.find((e) => e.id === 'ff_usd_core_pce_price_index_m_m_2026-12-23');
    expect(decPce).toBeDefined();
    expect(decPce?.releaseAt).toBe('2026-12-23T13:30:00.000Z');
    expect(decPce?.expected).toBe(0.2);
    expect(decPce?.prior).toBe(0.3);
    expect(deduped.some((e) => e.id === 'sched-us-pce-2026-12')).toBe(false);
    expect(deduped.some((e) => e.id === 'ff_cad_gdp_m_m_2026-12-23')).toBe(true);
    expect(deduped.some((e) => e.id === 'ff_gbp_gdp_m_m_2026-12-23')).toBe(true);

    // Venezuela EU tariff preference should NEVER be BEARISH and is filtered out as bilateral GSP noise
    const venTitle = 'Venezuela tái gia nhập Hệ thống ưu đãi thuế quan phổ cập của EU từ năm 2027';
    const venDesc = 'giúp hàng hóa Venezuela được giảm hoặc miễn thuế khi vào thị trường EU, thu hút đầu tư';
    expect(classifyNewsSentiment(`${venTitle} ${venDesc}`)).not.toBe('BEARISH');
    expect(passesStrictCatalystFilter(venTitle, venDesc)).toBe(false);

    expect(
      sanitizeTranslatedHeadlineVi(
        'David Zell: Anthropic’s Dangerous Power Games Risk the World',
        'David Zell: Trò chơi điện nguy hiểm của Anthropic đe dọa thế giới'
      )
    ).toBe('David Zell: cuộc chơi quyền lực nguy hiểm của Anthropic đe dọa thế giới');

    expect(
      sanitizeTranslatedHeadlineVi(
        'Bitcoin slips below $45,000 as weekend rally fades',
        'Giá Bitcoin giảm xuống dưới $45,000 khi biểu tình cuối tuần biến mất'
      )
    ).toBe('Giá Bitcoin giảm xuống dưới $45,000 khi nhịp tăng cuối tuần biến mất');

    const normalized = normalizeInstitutionalNewsList([
      {
        id: 'tf-ven',
        title: venTitle,
        titleVi: venTitle,
        description: venDesc,
        sentiment: 'BEARISH',
        link: 'https://thunderfeed.thunderkill016.workers.dev/event/1',
        pubDate: '2026-12-22T00:00:00Z',
        timeMs: Date.now(),
        source: 'VietnamPlus',
        sources: ['VietnamPlus'],
        sourcesCount: 1,
        category: 'FED_MACRO',
        impactLevel: 'HIGH',
        origin: 'thunderfeed',
      },
      {
        id: 'bm-power',
        title: 'David Zell: Anthropic’s Dangerous Power Games Risk the World (Bitcoin)',
        titleVi: 'David Zell: Trò chơi điện nguy hiểm của Anthropic đe dọa Bitcoin',
        description: 'Bitcoin mining and AI.',
        sentiment: 'NEUTRAL',
        link: 'https://bitcoinmagazine.com/ai-power',
        pubDate: '2026-12-22T00:00:00Z',
        timeMs: Date.now(),
        source: 'Bitcoin Magazine',
        sources: ['Bitcoin Magazine'],
        sourcesCount: 1,
        category: 'BITCOIN_MARKET',
        impactLevel: 'MEDIUM',
        origin: 'btc_rss',
      },
    ]);
    expect(normalized).toHaveLength(1);
    expect(normalized[0].titleVi).toContain('cuộc chơi quyền lực');
  });

  it('Phase 40 Audit: keeps Hard Gate fail-closed when ETF 7D is null or stale (never loosens 0.8x -> 1.25x)', () => {
    const latest = {
      new_gate_state: 'DEEP_DISCOUNT_UNCONFIRMED',
      timestamp_utc: '2026-12-06T07:00:34.997Z',
      applied_multiplier: 0.8,
    };
    // Exact Dec 20 bug: ETF=null while cb is slightly positive -> MUST freeze!
    const freezeOnNullEtf = shouldTransitionStrategyGate({
      latest,
      candidateState: 'ACCUMULATION_STABILIZING',
      etfNetFlow7dUsdM: null,
      coinbasePremiumPct: 0.01,
      nowMs: Date.parse('2026-12-20T03:30:34.512Z'),
    });
    expect(freezeOnNullEtf.allow).toBe(false);
    expect(freezeOnNullEtf.reason).toBe('missing_data_freeze');

    // Stale ETF must also freeze non-safety transitions
    const freezeOnStaleEtf = shouldTransitionStrategyGate({
      latest,
      candidateState: 'ACCUMULATION_STABILIZING',
      etfNetFlow7dUsdM: 120,
      etfStale: true,
      coinbasePremiumPct: 0.05,
      nowMs: Date.parse('2026-12-22T03:30:00Z'),
    });
    expect(freezeOnStaleEtf.allow).toBe(false);
    expect(freezeOnStaleEtf.reason).toBe('missing_data_freeze');

    // Defense-in-depth inside evaluateV61HardGate itself
    const liveNull = evaluateV61HardGate({
      spotPrice: 45100,
      mvrv: 0.9,
      sma200w: 68800,
      powerLawFairValue: 92000,
      etfNetFlow7dUsdM: null,
      coinbasePremiumPct: null,
      bmaProbUpPct: 42,
      rawKellyMultiplier: 1.43,
      rawPillarMultiplier: 2.1,
      isVi: true,
    });
    expect(liveNull.layer2Flow).toBe('NEGATIVE_FLOW');
    expect(liveNull.gateState).toBe('DEEP_DISCOUNT_UNCONFIRMED');
    expect(liveNull.appliedMultiplier).toBeLessThanOrEqual(0.8);

    // Safety override to DISTRIBUTION_TAKE_PROFIT still allowed even if ETF is null
    const override = shouldTransitionStrategyGate({
      latest,
      candidateState: 'DISTRIBUTION_TAKE_PROFIT',
      etfNetFlow7dUsdM: null,
      coinbasePremiumPct: null,
      nowMs: Date.parse('2026-12-20T03:30:34.512Z'),
    });
    expect(override.allow).toBe(true);
    expect(override.reason).toBe('safety_override');
  });

  it('Phase 40 Audit: enforces full 30D elapsed scoring, labels raw Score-DCA basis, redacts Kelly/76% & FOMC 4.69%, and fixes news clustering', async () => {
    // 2026-11-24 -> 2026-12-22 is only 28 days, MUST NOT be scored as 30D yet!
    const notMatured = scoreMaturedForecastLedger30d([
      { date_utc: '2026-11-24', timestamp_utc: '2026-11-24T00:00:00Z', created_at: Date.parse('2026-11-24T00:00:00Z'), spot_price: 55000, confluence_score: 80 },
      { date_utc: '2026-12-22', timestamp_utc: '2026-12-22T00:00:00Z', created_at: Date.parse('2026-12-22T00:00:00Z'), spot_price: 45000, confluence_score: 88 },
    ], 45000);
    expect(notMatured.matured_30d_count).toBe(0);
    expect(notMatured.dca_benchmark?.sizing_basis).toBe('raw_score_tier_not_hard_gate');
    expect(notMatured.dca_benchmark?.avg_multiplier).toBe(1.85);

    // Exactly 30 days elapsed SHOULD be scored
    const matured = scoreMaturedForecastLedger30d([
      { date_utc: '2026-11-22', timestamp_utc: '2026-11-22T00:00:00Z', created_at: Date.parse('2026-11-22T00:00:00Z'), spot_price: 55000, confluence_score: 80 },
      { date_utc: '2026-12-22', timestamp_utc: '2026-12-22T00:00:00Z', created_at: Date.parse('2026-12-22T00:00:00Z'), spot_price: 45000, confluence_score: 88 },
    ], 45000);
    expect(matured.matured_30d_count).toBe(1);

    // Snapshot redacts terminalRatePct=4.69 inside macro_fred.fomcOdds when contracts < 6,
    // strips fullKellyPct=70.67 / winProbPct=76, reconciles P2P & flags stale HOSE foreign flow
    const db = createMockDb({
      terminal_state_v4: {
        updatedAt: Date.now(),
        data: {
          live: { price: 45100, p2pUsdtVnd: 26238, timestamp: Date.now() },
          quant: {
            mvrv: 0.9,
            sma200w: 68800,
            confluenceScore: 88,
            recommendedMultiplier: 2.1,
            institutional: {
              kellyMultiplier: 1.39,
              cone90d: { p10: 27000, p50: 50000, p90: 87000, winProbPct: 76, fullKellyPct: 70.67, fractionalKellyPct: 26.18, kellyMultiplier: 1.39 },
            },
          },
        },
      },
      macro_live_v9: {
        data: {
          fred: {
            usdtP2pVnd: 26309,
            fomcOdds: {
              nextMeeting: '2027-01-27',
              hike25bpPct: 88,
              holdPct: 12,
              cut25bpPct: 0,
              terminalRatePct: 4.69,
              currentEffectivePct: 4.14,
              currentTargetLowerPct: 4.0,
              currentTargetUpperPct: 4.25,
              meetings: [1, 2, 3, 4].map((i) => ({ futuresPrice: 95 + i * 0.05 })),
              updatedAtUtc: '2026-12-22T02:25:48Z',
            },
            vietnamLiquidity: {
              foreignFlow: { latestDate: '17/12/2026', net1dVndB: -746.9, source: 'cafef_live' },
            },
          },
        },
      },
    });
    const snap: any = await buildPublicSnapshotData({ DB: db } as any);
    expect(snap.fomc_odds.terminal_rate).toBeNull();
    expect(snap.macro_fred.fomcOdds.terminalRatePct).toBeNull();
    expect(snap.ou_90d_cone.fullKellyPct).toBeUndefined();
    expect(snap.ou_90d_cone.winProbPct).toBeUndefined();
    expect(snap.quant.institutional.kellyMultiplier).toBeUndefined();
    expect(snap.macro_fred.usdtP2pVnd).toBe(26238);
    expect(snap.vietnam_liquidity.hose_foreign_date).toBe('2026-12-17');
    expect(snap.vietnam_liquidity.hose_foreign_stale).toBe(true);
    expect(snap.primary_conclusion.action_multiplier).toBe(snap.applied_multiplier);

    // News fixes: Bitmine done buying ether != FED_MACRO and != BULLISH; Strategy 1,500 BTC clusters to 1
    const bitmineTitle = 'Tom Lee says Bitmine is done buying ether after amassing 5% of its supply';
    expect(classifyCatalystCategory(bitmineTitle, 'CoinDesk')).not.toBe('FED_MACRO');
    expect(classifyNewsSentiment(bitmineTitle)).not.toBe('BULLISH');
    const stratTitle = 'Strategy buys 1,500 BTC, lifting bitcoin treasury holdings to 855,000';
    expect(classifyCatalystCategory(stratTitle, 'The Block')).toBe('ETF_INSTITUTIONAL');

    const nowMs = Date.now();
    const clustered = clusterCatalystNewsItems([
      {
        id: '1',
        title: 'Strategy buys 1,500 BTC, lifting bitcoin treasury holdings to 855,000 as Strive adds 40 more',
        link: 'https://theblock.co/a',
        pubDate: new Date(nowMs).toISOString(),
        timeMs: nowMs,
        source: 'The Block',
        sources: ['The Block'],
        sourcesCount: 1,
        category: 'ETF_INSTITUTIONAL',
        sentiment: 'NEUTRAL',
        impactLevel: 'MEDIUM',
        origin: 'btc_rss',
      },
      {
        id: '2',
        title: 'Strategy (MSTR) Buys 1,500 Bitcoin at $45,551, Tripling Last Week’s Purchase',
        link: 'https://bitcoinmagazine.com/b',
        pubDate: new Date(nowMs - 3600_000).toISOString(),
        timeMs: nowMs - 3600_000,
        source: 'Bitcoin Magazine',
        sources: ['Bitcoin Magazine'],
        sourcesCount: 1,
        category: 'ETF_INSTITUTIONAL',
        sentiment: 'NEUTRAL',
        impactLevel: 'MEDIUM',
        origin: 'btc_rss',
      },
      {
        id: '3',
        title: 'Strategy triples Bitcoin buying to 1,500 BTC as stock sales raise $630M',
        link: 'https://cointelegraph.com/c',
        pubDate: new Date(nowMs - 7200_000).toISOString(),
        timeMs: nowMs - 7200_000,
        source: 'Cointelegraph',
        sources: ['Cointelegraph'],
        sourcesCount: 1,
        category: 'ETF_INSTITUTIONAL',
        sentiment: 'NEUTRAL',
        impactLevel: 'MEDIUM',
        origin: 'btc_rss',
      },
    ]);
    expect(clustered).toHaveLength(1);
    expect(clustered[0].sourcesCount).toBe(3);
  });

  it('Phase 41 Claude PR: asymmetric tightening (1.25x -> 0.8x), hash purity, VIX/FedLiq/HMM, and no 53950 fallback', async () => {
    const recentTs = new Date(Date.now() - 30 * 60_000).toISOString(); // 30m ago (<6h dwell!)
    const at125 = {
      new_gate_state: 'ACCUMULATION_STABILIZING' as const,
      timestamp_utc: recentTs,
      applied_multiplier: 1.25,
      etf_7d_usd_m: 180,
      coinbase_premium_pct: 0.02,
      event_hash: 'a'.repeat(64),
    };

    // 1a. Tightening from 1.25x -> 0.8x when ETF goes null MUST happen immediately (even <6h dwell)
    const tightenOnNull = shouldTransitionStrategyGate({
      latest: at125,
      candidateState: 'DEEP_DISCOUNT_UNCONFIRMED',
      candidateMultiplier: 0.8,
      etfNetFlow7dUsdM: null,
      coinbasePremiumPct: 0.01,
    });
    expect(tightenOnNull.allow).toBe(true);
    expect(tightenOnNull.reason).toBe('safety_override');

    // 1b. Tightening from 1.25x -> 0.8x on -$900M outflow inside 6h dwell MUST happen immediately
    const tightenOnOutflow = shouldTransitionStrategyGate({
      latest: at125,
      candidateState: 'DEEP_DISCOUNT_UNCONFIRMED',
      candidateMultiplier: 0.8,
      etfNetFlow7dUsdM: -900,
      coinbasePremiumPct: 0.02,
    });
    expect(tightenOnOutflow.allow).toBe(true);
    expect(tightenOnOutflow.reason).toBe('safety_override');

    // 1c. recordStrategyGateTransition MUST NOT backfill old ETF=180 into hash-chained row when ETF is null!
    let insertedArgs: any[] = [];
    const gateDb = {
      prepare(sql: string) {
        return {
          bind(...args: any[]) {
            if (sql.includes('INSERT INTO strategy_gate_events')) insertedArgs = args;
            return this;
          },
          async first() {
            if (sql.includes('FROM strategy_gate_events')) return at125;
            return null;
          },
          async run() {
            return { success: true };
          },
        };
      },
    } as unknown as D1Database;

    const resNull = await recordStrategyGateTransition(gateDb, {
      spotPrice: 45100,
      mvrv: 0.9,
      realizedPrice: 49900,
      trueMarketMean: 70000,
      sthCostBasis: 61000,
      sma200w: 68800,
      powerLawFairValue: 92000,
      etfNetFlow7dUsdM: null,
      etfNetFlow30dUsdM: null,
      coinbasePremiumPct: null,
      bmaProbUpPct: null,
      rawKellyMultiplier: 1.4,
      rawPillarMultiplier: 2.1,
    });
    expect(resNull.inserted).toBe(true);
    expect(resNull.gateState).toBe('DEEP_DISCOUNT_UNCONFIRMED');
    expect(resNull.appliedMultiplier).toBeLessThanOrEqual(0.8);
    expect(insertedArgs[8]).toBeNull(); // etf_7d_usd_m column MUST stay null (never copied 180!)
    expect(insertedArgs[7]).toBeNull(); // coinbase_premium_pct column MUST stay null!

    // 2. VIX >= 28 or Fed Net Liq 4W RoC <= -2.0% tightens gate immediately even with positive ETF!
    const resVix = await recordStrategyGateTransition(gateDb, {
      spotPrice: 45100,
      mvrv: 0.9,
      realizedPrice: 49900,
      trueMarketMean: 70000,
      sthCostBasis: 61000,
      sma200w: 68800,
      powerLawFairValue: 92000,
      etfNetFlow7dUsdM: 250,
      etfNetFlow30dUsdM: 600,
      coinbasePremiumPct: 0.08,
      vixIndex: 31.5,
      fedNetLiquidity4wRocPct: 0.5,
      bmaProbUpPct: null,
      hmmBearishProb: 0.2,
      rawKellyMultiplier: 1.5,
      rawPillarMultiplier: 1.8,
    });
    expect(resVix.gateState).toBe('DEEP_DISCOUNT_UNCONFIRMED');
    expect(resVix.appliedMultiplier).toBeLessThanOrEqual(0.8);

    // 3. With bmaProbUpPct=null, hmmBearishProb < 0.35 + positive ETF/CB unlocks CONFIRMED_INFLOW_ACCUMULATION!
    const unlockedDb = {
      prepare() {
        return {
          bind() {
            return this;
          },
          async first() {
            return null;
          },
          async run() {
            return { success: true };
          },
        };
      },
    } as unknown as D1Database;
    const resConfirmed = await recordStrategyGateTransition(unlockedDb, {
      spotPrice: 56000,
      mvrv: 0.95,
      realizedPrice: 59000,
      trueMarketMean: 70000,
      sthCostBasis: 61000,
      sma200w: 52000,
      powerLawFairValue: 92000,
      etfNetFlow7dUsdM: 380,
      etfNetFlow30dUsdM: 1200,
      coinbasePremiumPct: 0.12,
      vixIndex: 17.5,
      fedNetLiquidity4wRocPct: 1.2,
      bmaProbUpPct: null,
      hmmBearishProb: 0.18,
      rawKellyMultiplier: 1.55,
      rawPillarMultiplier: 1.8,
    });
    expect(resConfirmed.gateState).toBe('CONFIRMED_INFLOW_ACCUMULATION');
    expect(resConfirmed.appliedMultiplier).toBeGreaterThanOrEqual(1.25);

    // 4. Missing Realized Price from both sources MUST return null (NEVER 53950) & lock gate!
    const snapNoRp = buildEdgeQuantSnapshot({
      price: 45100,
      priceChange24h: -1,
      high24h: 46000,
      low24h: 44500,
      volume24h: 25000,
      fundingRate: 0.00005,
      mempool: { fastestFee: 2, halfHourFee: 2, economyFee: 1 },
      fearGreed: { value: 20, labelVi: 'Sợ Hãi', labelEn: 'Fear' },
      p2pUsdtVnd: 26300,
      officialUsdVnd: 26000,
      p2pPremiumPercent: 1.1,
      dailyCloses: Array.from({ length: 220 }, () => 50000),
      weeklyCloses: Array.from({ length: 220 }, () => 55000),
      coinMetricsRealizedPrice: undefined,
      realizedVol30d: 0.45,
      timestamp: Date.now(),
    });
    expect(snapNoRp.realizedPrice).toBeNull();
    expect(snapNoRp.mvrv).toBeNull();

    const gateNoMvrv = buildEffectiveGate({
      spotPrice: 45100,
      mvrv: null,
      realizedPrice: null,
      sma200w: 68800,
      etfNetFlow7dUsdM: 400,
      coinbasePremiumPct: 0.15,
      hmmBearishProb: 0.1,
      rawKellyMultiplier: 1.5,
      rawPillarMultiplier: 2.0,
    });
    expect(gateNoMvrv.isHardGateLocked).toBe(true);
    expect(gateNoMvrv.appliedMultiplier).toBeLessThanOrEqual(0.8);
    expect(gateNoMvrv.excludedStaleMetrics).toContain('realized_price_mvrv');
  });

  it('Coinbase Premium uses api.exchange.coinbase.com ticker as primary with v2 fallback', async () => {
    const origFetch = globalThis.fetch;
    try {
      const seen: string[] = [];
      globalThis.fetch = (async (input: any) => {
        const url = String(input);
        seen.push(url);
        if (url.includes('api.exchange.coinbase.com/products/BTC-USD/ticker')) {
          return new Response(JSON.stringify({ price: '45420.50' }), { status: 200 });
        }
        if (url.includes('data-api.binance.vision/api/v3/ticker/price')) {
          return new Response(JSON.stringify({ price: '45470.00' }), { status: 200 });
        }
        return new Response('{}', { status: 404 });
      }) as typeof fetch;

      const cb = await fetchCoinbasePremiumIndex(2000, 45450);
      expect(seen.some((u) => u.includes('api.exchange.coinbase.com/products/BTC-USD/ticker'))).toBe(true);
      expect(cb.coinbaseUsd).toBe(45420.5);
      expect(cb.referenceUsd).toBe(45470);
      expect(cb.referenceVenue).toBe('binance');
      expect(cb.coinbasePremiumPct).toBeCloseTo(-0.1089, 3);
      expect(cb.regime).toBe('US_SELL');
      expect(cb.coinbaseSource).toBe('coinbase_exchange_ticker');
      expect(cb.isFallback).toBe(false);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
