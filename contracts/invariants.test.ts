import { describe, expect, it } from 'vitest';
import { canonicalFixture } from '../src/tests/canonicalFixture';
import {
  buildEffectiveGate,
  PUBLIC_SNAPSHOT_SCHEMA_VERSION,
} from '../src/domain/quant/effectiveGateBuilder';
import {
  CANONICAL_OI_VENUES,
  evaluateCanonicalOiCoverage,
  normalizePublicFomcOdds,
} from '../src/domain/quant/dataContractGuards';
import {
  buildCanonicalValuation,
  buildPublicSnapshotData,
  renderBtcBriefMarkdown,
} from '../worker/src/services/mcpServerService';
import { renderCrawlerDigestHtml, type EdgeSsrBootstrapSnapshot } from '../frontend-worker/index';
import {
  assertCanonicalOiInvariant,
  assertEffectiveMultiplierParity,
  assertFomcInvariants,
  assertFreshnessInvariant,
  assertQuantilesMonotonic,
  runPublicSnapshotContracts,
  validatePublicSnapshotSchema,
} from './invariants';

function createContractsMockDb(initialCache: Record<string, unknown>, gateEvents: any[] = []) {
  return {
    prepare(sql: string) {
      let bound: any[] = [];
      const stmt = {
        bind(...args: any[]) {
          bound = args;
          return stmt;
        },
        async first() {
          if (sql.includes('edge_json_cache')) {
            const key = String(bound[0] || '');
            const hit = initialCache[key];
            if (!hit) return null;
            return {
              payload_json: JSON.stringify(hit),
              updated_at: Date.now() - 60_000,
            };
          }
          if (sql.includes('ots_anchor_receipts')) return null;
          return null;
        },
        async all() {
          if (sql.includes('strategy_gate_events')) {
            return { results: gateEvents };
          }
          if (sql.includes('forecast_ledger')) {
            return { results: [] };
          }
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

describe('Gói 0 Contracts & Invariants CI', () => {
  it('enforces single buildEffectiveGate builder and separates un-gated numbers into raw_*', () => {
    const gate = buildEffectiveGate({
      spotPrice: 43922,
      sma200w: 68358,
      sma200d: 60100,
      oiUsd: 25e9,
      powerLawFairValue: 89646,
      mvrv: 0.85,
      realizedPrice: 51670,
      trueMarketMean: 75306,
      sthCostBasis: 71874,
      coinbasePremiumPct: -0.46,
      etfNetFlow7dUsdM: -1540,
      etfNetFlow30dUsdM: -1640,
      bmaProbUpPct: 30.1,
      bmaBias: 'BEARISH',
      rawKellyMultiplier: 1.47,
      rawPillarMultiplier: 2.1,
      rawCapitulationUnlocked: true,
    });

    expect(gate.schemaVersion).toBe(PUBLIC_SNAPSHOT_SCHEMA_VERSION);
    expect(gate.isHardGateLocked).toBe(true);
    expect(gate.effectiveCapitulationUnlocked).toBe(false);
    expect(gate.appliedMultiplier).toBeGreaterThanOrEqual(0.5);
    expect(gate.appliedMultiplier).toBeLessThanOrEqual(0.8);
    expect(gate.rawPillarMultiplier).toBe(2.1);
    expect(gate.rawKellyMultiplier).toBe(1.47);
    expect(gate.rawCapitulationUnlocked).toBe(true);
  });

  it('guarantees HTML === JSON === Markdown applied_multiplier parity and valid schema_version', async () => {
    const canonical = canonicalFixture();
    const mockDb = createContractsMockDb(
      {
        canonical_snapshot: canonical,
        terminal_state_v4: {
          updatedAt: Date.now(),
          live: { price: 46404, priceChange24h: -1.04 },
          quant: {
            mvrv: 0.93,
            sma200w: 44100,
            realizedPrice: 49900,
            trueMarketMean: 55100,
            sth155dVwap: 61200,
            confluenceScore: 88,
            // Deliberately simulate stale raw fields: builder must NOT leak 2.00x as active multiplier
            recommendedMultiplier: 2.0,
            capitulationUnlocked: true,
            zoneVi: 'Vùng giá rẻ lịch sử',
            zone: 'DEEP_VALUE',
            institutional: {
              kellyMultiplier: 1.47,
              cone90d: { p10: 36000, p25: 42000, p50: 49500, p75: 57500, p90: 66000, downsideP10Pct: -22.4, asymmetryRatio: 1.88 },
            },
          },
        },
        etf_flows_live_v4: {
          source: 'farside_live',
          dayNetInflowMillionsUSD: -157.8,
          flow7dMillionsUSD: -902,
          flow30dMillionsUSD: -2510,
        },
      },
      [
        {
          new_gate_state: 'DEEP_DISCOUNT_UNCONFIRMED',
          gate_label_vi: 'Cảnh báo rủi ro — Khóa an toàn (Chờ xác nhận)',
          applied_multiplier: 0.65,
          timestamp_utc: '2026-12-21T00:05:00Z',
        },
      ]
    );

    const snapshot = await buildPublicSnapshotData({ DB: mockDb } as any);
    const mdBrief = renderBtcBriefMarkdown(snapshot);

    const ssrSnap: EdgeSsrBootstrapSnapshot = {
      canonical_snapshot: canonical,
      price: 46404,
      change24h: -1.04,
      high24h: 47200,
      low24h: 45900,
      volume24h: 28_000_000_000,
      p2pUsdtVndRate: 26228,
      officialUsdVndRate: 26250,
      lastUpdated: Date.parse('2026-12-21T00:05:00Z'),
      realizedPrice: 49900,
      trueMarketMean: 55100,
      sthCostBasis: 61200,
      mvrv: 0.93,
      fngValue: 22,
      fngLabel: 'Extreme Fear',
      usM2YoY: 5.89,
      us10y: 4.99,
      etf7dUsdM: -902,
      sma200w: 44100,
      score: 88,
      zoneVi: 'Vùng giá rẻ lịch sử',
      zoneEn: 'DEEP_VALUE',
      spotSources: ['Binance Vision', 'Coinbase'],
      source: 'edge_ssr_d1',
    };

    const htmlDigest = renderCrawlerDigestHtml(ssrSnap, {
      term: {
        quant: {
          recommendedMultiplier: 2.0,
          capitulationUnlocked: true,
          institutional: {
            kellyMultiplier: 1.47,
            cone90d: { p10: 36000, p25: 42000, p50: 49500, p75: 57500, p90: 66000, downsideP10Pct: -22.4, asymmetryRatio: 1.88 },
          },
        },
      },
      ledger: {
        latestGateLabel: 'Cảnh báo rủi ro — Khóa an toàn (Chờ xác nhận)',
        latestGateMult: 0.65,
        latestGateUtc: '2026-12-21T00:05:00Z',
      },
    });

    const contractResult = runPublicSnapshotContracts({
      snapshot,
      markdownBrief: mdBrief,
      htmlDigest,
    });
    expect(contractResult.errors).toEqual([]);
    expect(contractResult.ok).toBe(true);
    expect(snapshot.schema_version).toBe(PUBLIC_SNAPSHOT_SCHEMA_VERSION);
    expect(snapshot.applied_multiplier).toBe(0.65);
    expect((snapshot.valuation as any).dcaMultiplier).toBe(0.65);
    expect((snapshot.valuation as any).raw_dca_multiplier).toBe(2.0);
    expect((snapshot.quant as any).recommendedMultiplier).toBe(0.65);
    expect((snapshot.quant as any).raw_recommended_multiplier).toBe(2.0);
    expect((snapshot.quant as any).capitulationUnlocked).toBe(false);
    expect((snapshot.quant as any).raw_capitulation_unlocked).toBe(true);
  });

  it('rejects schema drift and multiplier contradiction', () => {
    const val = buildCanonicalValuation({
      spot: { price: 47200 },
      quant: {
        mvrv: 0.9,
        sma200w: 58000,
        confluenceScore: 88,
        recommendedMultiplier: 2.0,
        hardGateLocked: false,
        institutional: { kellyMultiplier: 1.5 },
      },
    });
    expect(val.hardGateLocked).toBe(true);
    expect(val.applied_multiplier).toBeNull(); // A raw number cannot authorize sizing.
    expect(val.dcaMultiplier).toBe(val.applied_multiplier);
    expect(val.raw_dca_multiplier).toBe(2.0);
    expect(val.raw_kelly_multiplier).toBe(1.5);

    const badSchema = validatePublicSnapshotSchema({ version: '6.7.0' });
    expect(badSchema.ok).toBe(false);

    const badParity = assertEffectiveMultiplierParity({
      snapshot: {
        applied_multiplier: 0.65,
        effective_gate: { applied_multiplier: 0.65, is_hard_gate_locked: true },
        valuation: { applied_multiplier: 0.65, dcaMultiplier: 2.0, hardGateLocked: true },
        quant: { applied_multiplier: 0.65, recommendedMultiplier: 0.65, hardGateLocked: true },
      },
    });
    expect(badParity.ok).toBe(false);
  });

  it('checks P10 < P25 < P50 < P75 < P90, FOMC rate/probs, freshness, and OI canonical venue coverage', () => {
    expect(assertQuantilesMonotonic({ p10: 36000, p25: 42000, p50: 49000, p75: 57000, p90: 66000 }).ok).toBe(true);
    expect(assertQuantilesMonotonic({ p10: 45000, p25: 42000, p50: 49000, p75: 57000, p90: 66000 }).ok).toBe(false);

    expect(
      assertFomcInvariants({
        effectiveRatePct: 4.33,
        targetLowPct: 4.25,
        targetHighPct: 4.5,
        scenarioProbsPct: [5, 85, 10],
      }).ok
    ).toBe(true);
    expect(
      assertFomcInvariants({
        effectiveRatePct: 3.88,
        targetLowPct: 4.0,
        targetHighPct: 4.25,
        scenarioProbsPct: [10, 60, 10],
      }).ok
    ).toBe(false);

    const now = Date.parse('2026-12-21T12:00:00Z');
    expect(
      assertFreshnessInvariant({
        metric: 'sth_realized_price',
        asOfIsoOrMs: '2026-12-10T00:00:00Z',
        maxAgeMs: 48 * 3600_000,
        stale: true,
        nowMs: now,
      }).ok
    ).toBe(true);
    expect(
      assertFreshnessInvariant({
        metric: 'sth_realized_price',
        asOfIsoOrMs: '2026-12-10T00:00:00Z',
        maxAgeMs: 48 * 3600_000,
        stale: false,
        nowMs: now,
      }).ok
    ).toBe(false);

    expect(
      assertCanonicalOiInvariant({
        canonicalVenues: ['binance', 'bybit', 'okx', 'bitget'],
        activeVenues: ['binance', 'bybit', 'okx'],
        oiChange: null,
      }).ok
    ).toBe(true);
    expect(
      assertCanonicalOiInvariant({
        canonicalVenues: ['binance', 'bybit', 'okx', 'bitget'],
        activeVenues: ['binance', 'bybit', 'okx'],
        oiChange: -4.2,
      }).ok
    ).toBe(false);
  });

  it('enforces Gói 0 Round 2 guards: FOMC contracts/range, OI canonical coverage, STH stale exclusion, and public license redaction', async () => {
    // 1. FOMC hides terminal_rate on incomplete contracts (2/6) and rejects effective_rate outside target band +/- 0.10
    const badFomc = normalizePublicFomcOdds({
      nextMeeting: '2027-01-27',
      hike25bpPct: 10,
      holdPct: 70,
      cut25bpPct: 10,
      terminalRatePct: 3.75,
      effectiveRatePct: 3.88,
      targetLowPct: 4.0,
      targetHighPct: 4.25,
      contractsCount: 2,
      contractsExpected: 6,
      asOf: '2026-12-21T00:00:00Z',
    });
    expect(badFomc.effective_rate_valid).toBe(false);
    expect(badFomc.effective_rate_pct).toBeNull();
    expect(badFomc.terminal_rate).toBeNull();
    expect(badFomc.terminal_hidden_reason).toBe('insufficient_contracts');
    expect(badFomc.probabilities_valid).toBe(false);
    expect(badFomc.contracts_used).toBe(2);
    expect(badFomc.contracts_expected).toBe(6);

    const goodFomc = normalizePublicFomcOdds({
      nextMeeting: '2027-01-27',
      hike25bpPct: 5,
      holdPct: 85,
      cut25bpPct: 10,
      terminalRatePct: 4.1,
      effectiveRatePct: 4.33,
      targetLowPct: 4.25,
      targetHighPct: 4.5,
      contractsCount: 6,
      contractsExpected: 6,
      asOf: '2026-12-21T00:00:00Z',
    });
    expect(goodFomc.effective_rate_valid).toBe(true);
    expect(goodFomc.terminal_rate).toBe(4.1);
    expect(goodFomc.probabilities_valid).toBe(true);

    // 2. Canonical OI venue coverage marks Bitget dropout as non-comparable
    const fullMap = Object.fromEntries(CANONICAL_OI_VENUES.map((v) => [v, 1_000_000_000]));
    const droppedMap = { ...fullMap };
    delete droppedMap['Bitget Futures'];
    const covDrop = evaluateCanonicalOiCoverage(droppedMap, fullMap);
    expect(covDrop.same_venue_comparable).toBe(false);
    expect(covDrop.missing_canonical_venues).toContain('Bitget Futures');
    expect(evaluateCanonicalOiCoverage(fullMap, fullMap).same_venue_comparable).toBe(true);

    // 3. Stale STH metric is excluded from buildEffectiveGate
    const staleGate = buildEffectiveGate({
      spotPrice: 46404,
      mvrv: 0.93,
      sma200w: 44100,
      sthCostBasis: 61200,
      sthStale: true,
      rawPillarMultiplier: 1.5,
    });
    expect(staleGate.excludedStaleMetrics).toContain('sth_realized_price');

    // 4. Public snapshot redacts ICE BofA HY OAS and publishes valid freshness_registry
    const mockDb = createContractsMockDb({
      terminal_state_v4: {
        updatedAt: Date.now(),
        live: { price: 46404, priceChange24h: -1.04 },
        quant: { mvrv: 0.93, sma200w: 44100, confluenceScore: 88, recommendedMultiplier: 1.5 },
      },
      macro_live_v9: {
        fred: {
          hyCreditSpreadPct: 3.71,
          hyCreditSpreadDate: '2026-12-19',
          nfci: -0.45,
          nfciDate: '2026-12-18',
          fedNetLiquidityTrillions: 5.9,
          fedNetLiquidityUpdatedAt: '2026-12-18',
        },
      },
      cointime_utxo_v3: {
        sthRealizedPriceUtxoUsd: 61200,
        sthRealizedPriceDate: '2026-12-10',
        sthStale: true,
        trueMarketMeanUtxoUsd: 55100,
        trueMarketMeanUtxoDate: '2026-12-20',
      },
    });
    const pubSnap = await buildPublicSnapshotData({ DB: mockDb } as any);
    expect((pubSnap.credit_stress as any).hy_oas_pct).toBeNull();
    expect((pubSnap.credit_stress as any).nfci).toBe(-0.45);
    expect((pubSnap.macro_fred as any).hyCreditSpreadPct).toBeUndefined();
    const md = renderBtcBriefMarkdown(pubSnap);
    expect(md).not.toContain('3.71%');
    expect(md).toContain('NFCI -0.45');
    for (const entry of pubSnap.freshness_registry as any[]) {
      expect(
        assertFreshnessInvariant({
          metric: entry.metric,
          asOfIsoOrMs: entry.as_of,
          maxAgeMs: entry.max_age_ms,
          stale: entry.stale,
        }).ok
      ).toBe(true);
    }
  });

  it('matches live exchange label aliases against CANONICAL_OI_VENUES accurately', () => {
    const cov = evaluateCanonicalOiCoverage({
      'Binance Futures': 8e9,
      'Bybit Futures': 4e9,
      'OKX USDT-SWAP': 3e9,
      'Gate.io USDT-Futures': 1.5e9,
      'Deribit Perpetual': 1.2e9,
      'CME Bitcoin Futures': 10e9,
    });
    expect(cov.active_canonical_count).toBe(6);
    expect(cov.canonical_count).toBe(7);
    expect(cov.missing_canonical_venues).toEqual(['Bitget Futures']);
    expect(cov.same_venue_comparable).toBe(false);
    expect(cov.coverage_pct).toBe(85.7);
  });

  it('redacts Coin Metrics Community observations and preserves non-CM Kraken MA200W in public snapshot', async () => {
    const canonical = canonicalFixture() as any;
    canonical.levels.ma200w = {
      value: 68719,
      unit: 'USD',
      asOf: '2026-12-26T00:00:00.000Z',
      source: 'Coin Metrics 7D · SMA 1W (200)',
      estimated: true,
      cached: true,
    };
    canonical.lenses.leading.investorBehaviour = {
      primary: {
        observation: {
          value: 1.01,
          asOf: '2026-12-25T00:00:00.000Z',
          source: 'Coin Metrics Community',
          clock: 'observed',
          delayed: true,
        },
      },
      referenceOnly: {
        observation: {
          value: 0.009,
          asOf: '2026-12-25T00:00:00.000Z',
          source: 'Coin Metrics Community',
          clock: 'observed',
          delayed: true,
        },
      },
    };
    canonical.lenses.leading.onChainActivity = {
      observation: {
        value: 507616,
        asOf: '2026-12-25T00:00:00.000Z',
        source: 'Coin Metrics Community',
        clock: 'observed',
        delayed: true,
      },
    };
    const mockDb = createContractsMockDb({ canonical_snapshot: canonical });
    const pubSnap = await buildPublicSnapshotData({ DB: mockDb } as any);
    const canonRaw = JSON.stringify(pubSnap.canonical_snapshot);
    expect(canonRaw.toLowerCase()).not.toContain('coin metrics');
    expect((pubSnap.canonical_snapshot as any).levels.ma200w.value).toBeNull();
    expect((pubSnap.canonical_snapshot as any).levels.ma200w.redacted).toBe(true);
    expect((pubSnap.valuation as any).mvrv).toBeNull();
    expect((pubSnap.quant as any).mvrv).toBeNull();
    expect((pubSnap.quant as any).nupl).toBeNull();
  });
});
