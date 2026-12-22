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
import { buildPublicSnapshotData, deduplicateEconomicCalendar } from '../services/mcpServerService';
import {
  classifyNewsSentiment,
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
          live: { price: 45020, priceChange24h: -2.0, timestamp: Date.parse('2026-12-22T01:55:00Z') },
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
});
