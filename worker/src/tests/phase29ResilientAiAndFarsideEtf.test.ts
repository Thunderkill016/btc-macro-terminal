import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildDeterministicSsotReply,
  runResilientAiChat,
  withTimeout,
} from '../ai/resilientChat';
import { extractWorkerSsotFromTelemetry, type SsotAiSnapshot } from '../shared/ssotSnapshot';
import { handleAiChatRequest, type WorkersAiBinding } from '../aiQuantAgent';
import {
  fetchFarsideEtfFlows,
  parseAccountingNumber,
  parseFarsideDate,
  parseFarsideHtml,
} from '../services/farsideEtf';
import { fetchLiveUsSpotEtfFlows } from '../services/etfFlowsService';
import {
  classifyNewsSentiment,
  sanitizeTranslatedHeadlineVi,
} from '../services/newsFeed';

const SAMPLE_SSOT: SsotAiSnapshot = {
  timestampUtc: '2026-12-08T00:00:00Z',
  liveSpotUsd: 47250,
  confluenceScore: 48,
  mvrv: 0.91,
  actionVerdict: 'Mua tích lũy phòng thủ',
  hardGateActive: true,
  rawKellyMultiplier: 1.45,
  effectiveMultiplier: 0.75,
  weeklyBudgetUsd: 59,
  banLeverage: true,
  tiers: {
    spotNow: { usd: 26, pct: 44, price: 47250 },
    limitPullback: { usd: 20, pct: 34, price: 45360 },
    limitDeepFloor: { usd: 13, pct: 22, price: 44000 },
  },
  liquidityClusters: {
    downsideLongLiqUsd: 41908,
    upsideShortLiqUsd: 51200,
  },
  macro: {
    us10yPct: 5.08,
    dvolPct: 57,
    etf7dNetFlowM: -314.4,
  },
  onchain: {
    realizedPriceUsd: 51820,
    trueMarketMeanUsd: 55100,
    sthCostBasisUsd: 59400,
    sma200wUsd: 68600,
  },
  activeInvalidations: ['Giá Spot dưới Realized Price ($51,820)'],
  activeChartContext: {
    route: '/onchain',
    chartTitle: 'Biểu Đồ Lịch Sử On-Chain',
    metricName: 'MVRV Z-Score (365D)',
    metricValue: '-0.48σ',
    timeframe: '1Y',
  },
};

describe('Phase 29: 3-Tier AI Timeout Resilience & Farside US Spot ETF Parser', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('triggers withTimeout cleanly when a promise stalls past deadline', async () => {
    await expect(
      withTimeout(new Promise(() => {}), 25, 'STALLED_TEST')
    ).rejects.toThrow('TIMEOUT:STALLED_TEST:25ms');
  });

  it('falls back across Tier 1 (error/timeout) -> Tier 2 (fast llama-3.1-8b-fast) -> Tier 3 (0ms deterministic SSOT)', async () => {
    // Tier 1 fails -> Tier 2 fast_ssot succeeds
    const resTier2 = await runResilientAiChat(
      {
        AI: {
          run: async (model) => {
            expect(model).toBe('@cf/meta/llama-3.1-8b-instruct-fast');
            return { response: 'BTC ở $47,250, ngân sách $59, 0% đòn bẩy.' };
          },
        },
      },
      'Hôm nay mua bao nhiêu?',
      SAMPLE_SSOT,
      'pro',
      async () => {
        throw new Error('TIMEOUT:PRIMARY_AI:10000ms');
      }
    );
    expect(resTier2.engine).toBe('fast_ssot');
    expect(resTier2.reply).toContain('$47,250');

    // Tier 1 & Tier 2 both fail -> Tier 3 deterministic 0ms SSOT reply never hangs
    const resTier3 = await runResilientAiChat(
      {
        AI: {
          run: async () => {
            throw new Error('Workers AI 429 overloaded');
          },
        },
      },
      'Hôm nay mua bao nhiêu?',
      SAMPLE_SSOT,
      'pro',
      async () => {
        throw new Error('PRIMARY_FAIL');
      }
    );
    expect(resTier3.engine).toBe('deterministic_ssot');
    expect(resTier3.reply).toContain('$47,250');
    expect(resTier3.reply).toContain('0.75×');
    expect(resTier3.reply).toContain('$59');
    expect(resTier3.reply).toContain('0% Đòn bẩy / Cấm Margin & Futures');
    expect(resTier3.reply).toContain('$41,908');
    expect(resTier3.reply).toContain('$51,200');
    expect(resTier3.reply).toContain('MVRV Z-Score (365D)');

    // Plain Simple Mode reply stays jargon-free
    const simpleDet = buildDeterministicSsotReply(SAMPLE_SSOT, 'vi', 'simple');
    expect(simpleDet).toContain('0% Đòn bẩy / Cấm Margin & Futures');
    expect(simpleDet).not.toContain('Ornstein-Uhlenbeck');
  });

  it('returns HTTP 200 SSE stream from deterministic_ssot instead of 502 when all Workers AI models fail in handleAiChatRequest', async () => {
    const overloadedAi = {
      run: async () => {
        throw new Error('Workers AI overloaded');
      },
    } as unknown as WorkersAiBinding;

    const req = new Request('https://example.com/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        locale: 'vi',
        experienceMode: 'pro',
        stream: true,
        telemetry: {
          ssotSnapshot: {
            liveSpotUsd: 47250,
            heroScore: 48,
            hardGateActive: true,
            rawKellyMultiplier: 1.45,
            effectiveMultiplier: 0.75,
            weeklyBudgetUsd: 59,
            banLeverage: true,
            tiers: {
              spotNow: { usd: 26, pct: 44, targetUsd: 47250 },
              limitPullback: { usd: 20, pct: 34, targetUsd: 45360 },
              limitDeepFloor: { usd: 13, pct: 22, targetUsd: 44000 },
            },
            liquidity: { downsideLongLiqUsd: 41908, upsideShortLiqUsd: 51200 },
          },
          cycleAndOnChain: { mvrvRatio: 0.91, realizedPriceUsd: 51820 },
        },
        messages: [{ role: 'user', content: 'Hôm nay mua bao nhiêu?' }],
      }),
    });

    const res = await handleAiChatRequest(req, overloadedAi, {}, { 'Content-Type': 'application/json' });
    expect(res.status).toBe(200);
    const sse = await res.text();
    expect(sse).toContain('deterministic-ssot-0ms');
    expect(sse).toContain('47,250');
    expect(sse).toContain('$59');

    // extractWorkerSsotFromTelemetry refuses 0 spot fallback
    expect(extractWorkerSsotFromTelemetry({ market: { priceUsd: 0 } })).toBeNull();
  });

  it('parses Farside accounting numbers (parentheses & dashes), dates, and calendar 7D/30D sums accurately', async () => {
    expect(parseFarsideDate('04 Dec 2026')).toBe('2026-12-04');
    expect(parseFarsideDate('Total')).toBeNull();
    expect(parseAccountingNumber('(314.4)')).toBeCloseTo(-314.4, 2);
    expect(parseAccountingNumber('1,245.6')).toBeCloseTo(1245.6, 2);
    expect(parseAccountingNumber('-')).toBe(0);

    const farsideHtml = `
      <table class="etf">
        <tr><th>Date</th><th>IBIT</th><th>FBTC</th><th>GBTC</th><th>Total</th></tr>
        <tr><td>20 Nov 2026</td><td>100.0</td><td>20.0</td><td>(10.0)</td><td>110.0</td></tr>
        <tr><td>25 Nov 2026</td><td>50.0</td><td>-</td><td>(20.0)</td><td>30.0</td></tr>
        <tr><td>01 Dec 2026</td><td>(200.0)</td><td>(50.0)</td><td>(64.4)</td><td>(314.4)</td></tr>
        <tr><td>02 Dec 2026</td><td>120.5</td><td>40.0</td><td>-</td><td>160.5</td></tr>
        <tr><td>03 Dec 2026</td><td>(10.0)</td><td>5.0</td><td>(5.0)</td><td>(10.0)</td></tr>
        <tr><td>04 Dec 2026</td><td>250.0</td><td>50.0</td><td>(25.0)</td><td>275.0</td></tr>
        <tr><td>05 Dec 2026</td><td>-</td><td>-</td><td>-</td><td>-</td></tr>
      </table>
    `;

    const parsed = parseFarsideHtml(farsideHtml);
    expect(parsed).toHaveLength(6); // unsettled all-dash row 05 Dec skipped!
    expect(parsed[parsed.length - 1].dateIso).toBe('2026-12-04');
    expect(parsed[2].totalM).toBeCloseTo(-314.4, 1);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).includes('farside.co.uk')) {
          return new Response(farsideHtml, { status: 200 });
        }
        // A later BTC-only series must not move the USD anchor or fill a blank session.
        if (String(url).includes('etf-flow-btc')) {
          return Response.json([{ d: '2026-12-05', etfFlow: 10000 }]);
        }
        return new Response('[]', { status: 200 });
      })
    );

    const summary = await fetchFarsideEtfFlows(async () => null);
    expect(summary).not.toBeNull();
    expect(summary!.source).toBe('farside');
    expect(summary!.latestDate).toBe('2026-12-04');
    expect(summary!.latestNetFlowM).toBeCloseTo(275.0, 1);
    // Calendar 7D cutoff > 2026-11-27 includes Dec 01..04: -314.4 + 160.5 - 10 + 275 = 111.1
    expect(summary!.rolling7dNetFlowM).toBeCloseTo(111.1, 1);
    // Six observed sessions cannot establish a calendar month.
    expect(summary!.rolling30dNetFlowM).toBeNull();

    const unifiedPayload = await fetchLiveUsSpotEtfFlows(47250);
    expect(unifiedPayload.source).toBe('farside_etf_live');
    expect(unifiedPayload.latestDateIso).toBe('2026-12-04');
    expect(unifiedPayload.dailyHistory.at(-1)?.dateIso).toBe('2026-12-04');
    expect(unifiedPayload.flow7dMillionsUSD).toBeCloseTo(111.1, 1);
    expect(unifiedPayload.flow30dMillionsUSD).toBeNull();
    expect(unifiedPayload.dailyHistory).toHaveLength(6);

    // Verify graceful D1 LKG fallback when Farside is unreachable
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('ECONNREFUSED');
      })
    );
    const lkg = await fetchFarsideEtfFlows(async () => ({
      source: 'd1_lkg',
      latestDate: '2026-12-04',
      latestNetFlowM: 275,
      rolling7dNetFlowM: 111.1,
      rolling30dNetFlowM: 251.1,
      rows: parsed,
    }));
    expect(lkg?.source).toBe('d1_lkg');
  });

  it('skips unsettled Farside explicit-zero placeholder rows so 7D sum matches -$902.4M', async () => {
    const html = `
      <table class="etf">
        <thead><tr><th>Date</th><th>IBIT</th><th>FBTC</th><th>GBTC</th><th>Total</th></tr></thead>
        <tbody>
          <tr><td>14 Dec 2026</td><td>(153.9)</td><td>(115.4)</td><td>(23.9)</td><td>(293.2)</td></tr>
          <tr><td>15 Dec 2026</td><td>(140.7)</td><td>(110.1)</td><td>-</td><td>(250.8)</td></tr>
          <tr><td>16 Dec 2026</td><td>(120.8)</td><td>(137.9)</td><td>(22.9)</td><td>(281.6)</td></tr>
          <tr><td>17 Dec 2026</td><td>(36.4)</td><td>(33.0)</td><td>(20.0)</td><td>(89.4)</td></tr>
          <tr><td>18 Dec 2026</td><td>18.6</td><td>(6.0)</td><td>-</td><td>12.6</td></tr>
          <tr><td>21 Dec 2026</td><td>0.0</td><td>0.0</td><td>0.0</td><td>0.0</td></tr>
        </tbody>
      </table>
    `;
    const rows = parseFarsideHtml(html);
    expect(rows).toHaveLength(5);
    expect(rows[rows.length - 1].dateIso).toBe('2026-12-18');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        String(url).includes('farside.co.uk')
          ? new Response(html, { status: 200 })
          : new Response('[]', { status: 200 })
      )
    );
    const summary = await fetchFarsideEtfFlows(async () => null);
    expect(summary?.latestDate).toBe('2026-12-18');
    expect(summary?.rolling7dNetFlowM).toBeCloseTo(-902.4, 1);
  });

  it('classifies fading-rally drop headlines as BEARISH and preserves Strategy / rally idioms in Vietnamese', () => {
    expect(classifyNewsSentiment('Bitcoin drops below $45,000 as weekend rally fades')).toBe('BEARISH');
    expect(
      sanitizeTranslatedHeadlineVi(
        'Bitcoin drops below $45,000 as weekend rally fades',
        'Giá Bitcoin giảm xuống dưới $45.000 khi cuộc biểu tình cuối tuần biến mất'
      )
    ).toBe('Giá Bitcoin giảm xuống dưới $45.000 khi nhịp tăng cuối tuần biến mất');
    expect(
      sanitizeTranslatedHeadlineVi(
        'Strategy adds 5,000 BTC to treasury',
        'Chiến lược (MSTR) mua thêm 5.000 BTC'
      )
    ).toBe('Strategy (MSTR) mua thêm 5.000 BTC');
    expect(
      sanitizeTranslatedHeadlineVi(
        'Strategy triples Bitcoin buying to 1,500 BTC as stock sales raise $630M',
        'Chiến lược tăng gấp ba lần mua Bitcoin lên 1.500 BTC khi doanh số chứng khoán tăng 630 triệu USD'
      )
    ).toBe(
      'Strategy tăng gấp ba lần mua Bitcoin lên 1.500 BTC khi doanh số chứng khoán tăng 630 triệu USD'
    );
  });
});
