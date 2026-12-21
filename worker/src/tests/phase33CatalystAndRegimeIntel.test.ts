import { describe, expect, it, vi } from 'vitest';
import {
  buildPublicSnapshotData,
  renderBtcBriefMarkdown,
} from '../services/mcpServerService';
import {
  evaluateBtcCatalystAxes,
  NEWS_TR_DICT_CACHE_KEY,
  refreshInstitutionalNewsFeed,
} from '../services/newsFeed';
import {
  buildCrossAssetCorrelationMatrix,
  computePearsonCorrelation,
} from '../../../src/lib/crossAssetCorrelation';

function createMockEdgeDb(initial: Record<string, any> = {}) {
  const store = new Map<string, { data: any; updatedAt: number }>();
  for (const [k, v] of Object.entries(initial)) {
    store.set(k, { data: v, updatedAt: Date.now() });
  }
  return {
    store,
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
            const hit = store.get(key);
            if (!hit) return null;
            return {
              payload_json: JSON.stringify(hit.data),
              updated_at: hit.updatedAt,
            };
          }
          return null;
        },
        async all() {
          return { results: [] };
        },
        async run() {
          if (sql.includes('INSERT') && sql.includes('edge_json_cache')) {
            const key = String(bound[0] || '');
            const payload = JSON.parse(String(bound[1] || 'null'));
            const updatedAt = Number(bound[2] || Date.now());
            store.set(key, { data: payload, updatedAt });
          }
          return { success: true };
        },
      };
      return stmt;
    },
  } as unknown as D1Database & { store: Map<string, { data: any; updatedAt: number }> };
}

describe('Phase 33 — Catalyst 4-Axis Intel, OI/Funding Snapshot Bridge & Cross-Asset Correlation', () => {
  it('normalizes derivatives_summary.total_oi_usd and weighted_funding_rate_pct on public snapshot', async () => {
    const db = createMockEdgeDb({
      terminal_state_v4: { live: { price: 85000, priceChange24h: 1.5 }, quant: { confluenceScore: 68, zoneVi: 'Tích lũy' } },
      derivatives_inst_live_v9: {
        summary: {
          aggregated_oi_usd: 42_500_000_000,
          avg_funding_8h_pct: 0.0112,
        },
      },
    });
    const snap = await buildPublicSnapshotData({ DB: db } as any);
    const deriv = snap.derivatives_summary as any;
    expect(deriv.total_oi_usd).toBe(42_500_000_000);
    expect(deriv.weighted_funding_rate_pct).toBeCloseTo(0.0112, 6);
    const md = renderBtcBriefMarkdown(snap);
    expect(md).toContain('42500000000');
    expect(md).toContain('0.0112%');
  });

  it('evaluates 4-axis BTC catalyst impacts across all 5 categories', () => {
    const fed = evaluateBtcCatalystAxes({
      title: 'Fed signals rate cut ahead',
      description: 'Dovish guidance.',
      category: 'FED_MACRO',
      sentiment: 'BULLISH',
      impactLevel: 'HIGH',
    });
    expect(fed.macroLiquidity.bias).toBe('BULLISH');
    expect(fed.derivativesLeverage.bias).toBe('NEUTRAL'); // HIGH impact macro swings both sides

    const etf = evaluateBtcCatalystAxes({
      title: 'BlackRock IBIT sees record outflow',
      description: 'Outflows accelerate.',
      category: 'ETF_INSTITUTIONAL',
      sentiment: 'BEARISH',
      impactLevel: 'HIGH',
    });
    expect(etf.etfInstitutional.bias).toBe('BEARISH');

    const reg = evaluateBtcCatalystAxes({
      title: 'SEC approves framework',
      description: 'Clarity.',
      category: 'REGULATION_SEC',
      sentiment: 'BULLISH',
      impactLevel: 'HIGH',
    });
    expect(reg.etfInstitutional.bias).toBe('BULLISH');

    const mining = evaluateBtcCatalystAxes({
      title: 'Bitcoin hashrate hits ATH',
      description: 'Network stronger.',
      category: 'ONCHAIN_MINING',
      sentiment: 'BULLISH',
      impactLevel: 'MEDIUM',
    });
    expect(mining.onchainSupply.bias).toBe('BULLISH');
  });

  it('hydrates and persists btc_news_tr_dict_v1 across refreshes', async () => {
    const db = createMockEdgeDb({
      [NEWS_TR_DICT_CACHE_KEY]: {
        'fed holds interest rates steady': {
          titleVi: 'Fed giữ nguyên lãi suất điều hành',
          descriptionVi: 'Ủy ban thị trường mở giữ lãi suất ổn định.',
          ts: Date.now(),
        },
      },
    });
    const fakeRss = `<?xml version="1.0"?><rss><channel><item><title>Fed holds interest rates steady</title><link>https://www.coindesk.com/fed-steady</link><pubDate>${new Date().toUTCString()}</pubDate><description>FOMC kept policy unchanged.</description></item></channel></rss>`;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: any) => {
      const url = String(input);
      if (url.includes('coindesk.com')) {
        return new Response(fakeRss, { status: 200 });
      }
      return new Response('', { status: 503 });
    });

    try {
      const items = await refreshInstitutionalNewsFeed(db, undefined, undefined);
      const hit = items.find((i) => i.title.includes('Fed holds'));
      expect(hit).toBeTruthy();
      expect(hit?.titleVi).toBe('Fed giữ nguyên lãi suất điều hành');
      expect(hit?.descriptionVi).toBe('Ủy ban thị trường mở giữ lãi suất ổn định.');
      expect(hit?.quantAxes).toBeTruthy();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('computes accurate Pearson correlation and cross-asset matrix rows', () => {
    expect(computePearsonCorrelation([1, 2, 3, 4, 5], [2, 4, 6, 8, 10])).toBeCloseTo(1, 5);
    expect(computePearsonCorrelation([1, 2, 3, 4, 5], [10, 8, 6, 4, 2])).toBeCloseTo(-1, 5);
    expect(computePearsonCorrelation([1, 2], [2, 4])).toBeNull();

    const candles = Array.from({ length: 12 }, (_, i) => ({
      time: `2026-12-${String(i + 1).padStart(2, '0')}`,
      open: 70000 + i * 1000,
      high: 71000 + i * 1000,
      low: 69000 + i * 1000,
      close: 70000 + i * 1000,
    }));
    const rows = buildCrossAssetCorrelationMatrix({
      candles,
      fredMacro: {
        dxy30dChangePct: -1.4,
        us10yYieldPct: 4.1,
        netLiquidityHistory52W: candles.map((c, i) => ({
          date: c.time,
          netLiqTrillions: 5.5 + i * 0.05,
          walclTrillions: 6.8,
          tgaBillions: 700,
          rrpBillions: 300,
          bankReservesTrillions: 3.2,
        })),
        vixHistory90D: candles.map((c, i) => ({ date: c.time, value: 24 - i * 0.6 })),
      } as any,
      stablecoinLiquidity: null,
      macro: { dxyChange30d: -1.4, us10y: 4.1 } as any,
      realPrices: { btcGoldRatio: 20, btcGoldSma200D: 25 } as any,
    });
    const fedRow = rows.find((r) => r.id === 'fed_net_liq')!;
    const vixRow = rows.find((r) => r.id === 'cboe_vix')!;
    expect(fedRow.value).toBeCloseTo(1, 3);
    expect(vixRow.value).toBeCloseTo(-1, 3);
    expect(rows.some((r) => r.id === 'btc_gold_ratio')).toBe(true);
  });
});
