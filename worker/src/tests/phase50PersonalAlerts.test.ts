import { describe, expect, it } from 'vitest';
import {
  computeOiBtcChange24h,
  evaluatePersonalAlertsStep,
  type PersonalAlertInputs,
} from '../cron/personalAlerts';
import { buildDeribitStrikeSummary, computeBackendGexFlip } from '../services/deribitOptions';
import { accumulateEtfHistoryInD1, type LiveEtfDailyRow, type LiveEtfFlowsPayload } from '../services/etfFlowsService';

function baseInputs(overrides: Partial<PersonalAlertInputs> = {}): PersonalAlertInputs {
  return {
    spotUsd: 50000,
    priceChange24hPct: 0,
    gammaFlipUsd: 49000,
    gammaRegime: 'POSITIVE_DAMPENING',
    sthRealizedPriceUsd: 56919,
    sthStale: false,
    cbPremiumAvg24hPct: 0,
    cbPremiumHourly: Array.from({ length: 6 }, () => ({ premiumPct: 0 })),
    oiChange24hUsdPct: 0,
    funding8hPct: 0.01,
    ...overrides,
  };
}

function makeMockD1() {
  const store = new Map<string, { payload_json: string; updated_at: number }>();
  const makeStmt = (sql: string, args: unknown[] = []) => ({
    bind: (...next: unknown[]) => makeStmt(sql, next),
    run: async () => {
      if (sql.includes('INSERT INTO edge_json_cache')) {
        store.set(String(args[0]), { payload_json: String(args[1]), updated_at: Number(args[2]) });
      }
      return { success: true };
    },
    first: async () => {
      if (sql.includes('FROM edge_json_cache')) {
        const key = String(args[0]);
        const row = store.get(key);
        return row ? { cache_key: key, ...row } : null;
      }
      return null;
    },
    all: async () => ({ results: [] }),
  });
  return {
    store,
    db: { prepare: (sql: string) => makeStmt(sql) } as unknown as D1Database,
  };
}

describe('phase50PersonalAlerts', () => {
  it('enforces 30m dwell, 12h cooldown, and hysteresis reset for GEX_GAMMA_FLIP_NEG', () => {
    const t0 = Date.UTC(2026, 11, 28, 0, 0, 0);
    const negInputs = baseInputs({ spotUsd: 48500, gammaFlipUsd: 49000, gammaRegime: 'NEGATIVE_AMPLIFYING' });
    const s1 = evaluatePersonalAlertsStep(null, negInputs, t0);
    expect(s1.alerts).toHaveLength(0);
    const s2 = evaluatePersonalAlertsStep(s1.nextState, negInputs, t0 + 20 * 60_000);
    expect(s2.alerts).toHaveLength(0);
    const s3 = evaluatePersonalAlertsStep(s2.nextState, negInputs, t0 + 30 * 60_000);
    expect(s3.alerts.map((a) => a.ruleId)).toEqual(['GEX_GAMMA_FLIP_NEG']);
    // Cooldown prevents repeat
    const s4 = evaluatePersonalAlertsStep(s3.nextState, negInputs, t0 + 3 * 3600_000);
    expect(s4.alerts).toHaveLength(0);
    // Reset above flip +0.5%
    const s5 = evaluatePersonalAlertsStep(
      s4.nextState,
      baseInputs({ spotUsd: 49500, gammaFlipUsd: 49000, gammaRegime: 'POSITIVE_DAMPENING' }),
      t0 + 13 * 3600_000
    );
    expect(s5.nextState.gex.armed).toBe(true);
    // Re-fires cleanly after reset + 30m dwell + cooldown
    const s6 = evaluatePersonalAlertsStep(s5.nextState, negInputs, t0 + 14 * 3600_000);
    const s7 = evaluatePersonalAlertsStep(s6.nextState, negInputs, t0 + 14 * 3600_000 + 31 * 60_000);
    expect(s7.alerts.map((a) => a.ruleId)).toEqual(['GEX_GAMMA_FLIP_NEG']);
  });

  it('ignores stale STH and alerts on H4 close crossing ±1% with 24h cooldown', () => {
    const h4 = 4 * 3600_000;
    const t0 = 1000 * h4 + 60_000;
    // Seed initial BELOW state
    const s1 = evaluatePersonalAlertsStep(null, baseInputs({ spotUsd: 55000, sthRealizedPriceUsd: 56919, sthStale: false }), t0);
    expect(s1.alerts).toHaveLength(0);
    expect(s1.nextState.sth.lastSide).toBe('BELOW');
    // Stale STH crossing must be ignored
    const sStale = evaluatePersonalAlertsStep(
      s1.nextState,
      baseInputs({ spotUsd: 58500, sthRealizedPriceUsd: 56919, sthStale: true }),
      t0 + h4
    );
    expect(sStale.alerts).toHaveLength(0);
    // Fresh reclaim crossing triggers on next H4 bucket
    const sFire = evaluatePersonalAlertsStep(
      s1.nextState,
      baseInputs({ spotUsd: 58500, sthRealizedPriceUsd: 56919, sthStale: false }),
      t0 + h4
    );
    expect(sFire.alerts.map((a) => a.ruleId)).toEqual(['STH_RP_CLOSE_BREAK']);
    expect(sFire.alerts[0].textHtml).toContain('LẤY LẠI STH-RP');
    // Flipping back within 24h cooldown is muted
    const sMuted = evaluatePersonalAlertsStep(
      sFire.nextState,
      baseInputs({ spotUsd: 55000, sthRealizedPriceUsd: 56919, sthStale: false }),
      t0 + 2 * h4
    );
    expect(sMuted.alerts).toHaveLength(0);
  });

  it('requires 6 consecutive hours + ±0.03% 24h avg for CB_PREMIUM_PERSIST_FLIP', () => {
    const t0 = Date.UTC(2026, 11, 28, 0, 0, 0);
    const mixed = evaluatePersonalAlertsStep(
      null,
      baseInputs({
        cbPremiumAvg24hPct: -0.05,
        cbPremiumHourly: [{ premiumPct: -0.04 }, { premiumPct: -0.04 }, { premiumPct: -0.04 }, { premiumPct: -0.04 }, { premiumPct: -0.04 }, { premiumPct: 0.01 }],
      }),
      t0
    );
    expect(mixed.alerts).toHaveLength(0);

    const bear = evaluatePersonalAlertsStep(
      mixed.nextState,
      baseInputs({
        cbPremiumAvg24hPct: -0.05,
        cbPremiumHourly: Array.from({ length: 6 }, () => ({ premiumPct: -0.04 })),
      }),
      t0 + 60_000
    );
    expect(bear.alerts.map((a) => a.ruleId)).toEqual(['CB_PREMIUM_PERSIST_FLIP']);

    const reset = evaluatePersonalAlertsStep(
      bear.nextState,
      baseInputs({ cbPremiumAvg24hPct: 0.005, cbPremiumHourly: Array.from({ length: 6 }, () => ({ premiumPct: 0.005 })) }),
      t0 + 2 * 3600_000
    );
    expect(reset.nextState.cb.armed).toBe(true);
  });

  it('converts USD OI change into BTC OI change and detects overheat + flush', () => {
    // Price +10%, USD OI +10% => BTC OI ~0%
    expect(computeOiBtcChange24h(10, 10)).toBeCloseTo(0, 1);
    const t0 = Date.UTC(2026, 11, 28, 0, 0, 0);
    const hot = evaluatePersonalAlertsStep(
      null,
      baseInputs({ oiChange24hUsdPct: 12, priceChange24hPct: 2, funding8hPct: 0.03 }),
      t0
    );
    expect(hot.alerts.map((a) => a.ruleId)).toEqual(['OI_BTC_EXTREME_SPIKE']);
    expect(hot.alerts[0].textHtml).toContain('QUÁ NÓNG');

    const flush = evaluatePersonalAlertsStep(
      hot.nextState,
      baseInputs({ oiChange24hUsdPct: -15, priceChange24hPct: -4, funding8hPct: -0.005 }),
      t0 + 13 * 3600_000
    );
    expect(flush.alerts.map((a) => a.ruleId)).toEqual(['OI_BTC_EXTREME_SPIKE']);
    expect(flush.alerts[0].textHtml).toContain('QUÉT THANH LÝ');
  });

  it('computes backend Black-Scholes Gamma Flip and skew on option summary', () => {
    const gex = computeBackendGexFlip(
      [
        { strike: 45000, callOiBtc: 100, putOiBtc: 2500 },
        { strike: 50000, callOiBtc: 1500, putOiBtc: 1400 },
        { strike: 55000, callOiBtc: 3000, putOiBtc: 200 },
      ],
      50000,
      52,
      14
    );
    expect(gex.gammaFlipUsd).not.toBeNull();
    expect(gex.gammaFlipUsd!).toBeGreaterThan(45000);
    expect(gex.gammaFlipUsd!).toBeLessThan(55000);
    expect(['POSITIVE_DAMPENING', 'NEGATIVE_AMPLIFYING']).toContain(gex.gammaRegime);

    const summary = buildDeribitStrikeSummary(
      [
        { instrument_name: 'BTC-29JAN27-43000-P', open_interest: 1200, underlying_price: 50000, mark_iv: 58 },
        { instrument_name: 'BTC-29JAN27-50000-C', open_interest: 900, underlying_price: 50000, mark_iv: 50 },
        { instrument_name: 'BTC-29JAN27-56000-C', open_interest: 1400, underlying_price: 50000, mark_iv: 46 },
      ],
      'ALL',
      50000,
      'deribit_public_v2'
    );
    expect(summary.gammaFlipUsd).not.toBeNull();
    expect(summary.avgAtmIvPct).toBe(50);
    expect(summary.skew25dPct).toBe(12);

    // Regression: far-dated quarterly forward price must NOT overwrite live fallbackSpotUsd
    const forwardPolluted = buildDeribitStrikeSummary(
      [
        { instrument_name: 'BTC-29JAN27-48000-P', open_interest: 1000, underlying_price: 48800, mark_iv: 52 },
        { instrument_name: 'BTC-25JUN27-70000-C', open_interest: 1000, underlying_price: 50900, mark_iv: 54 },
      ],
      'ALL',
      48710,
      'okx_options_v5'
    );
    expect(forwardPolluted.spotUsd).toBe(48710);
  });

  it('backfills ETF history when < 60 sessions while letting Farside overwrite overlaps', async () => {
    const { db } = makeMockD1();
    const mk = (dateIso: string, flow: number): LiveEtfDailyRow => ({
      dateIso,
      dateLabel: `${dateIso.slice(8)}/${dateIso.slice(5, 7)}`,
      netFlowMillionsUSD: flow,
      btcAbsorbed: Math.round(flow * 20),
      minerDailySupply: 450,
      perFundMillionsUSD: { IBIT: flow },
    });
    const payload: LiveEtfFlowsPayload = {
      source: 'farside_etf_live',
      sourceLabel: 'Farside',
      fetchedAtUtc: '2026-12-27T00:00:00Z',
      latestDateIso: '2026-12-24',
      latestDateLabel: '24/12/2026',
      dayNetInflowMillionsUSD: 150,
      dayBtcAbsorbed: 3000,
      absorptionMultiple: 6.67,
      flow7dMillionsUSD: 150,
      flow30dMillionsUSD: 150,
      perFundLatestMillionsUSD: { IBIT: 150 },
      perFund7dMillionsUSD: { IBIT: 150 },
      recent20Sessions: [mk('2026-12-24', 150)],
      dailyHistory: [mk('2026-12-24', 150)],
    };
    const hist: LiveEtfDailyRow[] = [];
    for (let i = 0; i < 65; i++) {
      const d = new Date(Date.UTC(2026, 9, 1) + i * 86_400_000).toISOString().slice(0, 10);
      hist.push(mk(d, 10));
    }
    hist.push(mk('2026-12-24', 999));

    const merged = await accumulateEtfHistoryInD1(db, payload, 50000, async () => hist);
    expect(merged.dailyHistory.length).toBeGreaterThanOrEqual(66);
    const last = merged.dailyHistory.find((r) => r.dateIso === '2026-12-24');
    expect(last?.netFlowMillionsUSD).toBe(150);
  });
});
