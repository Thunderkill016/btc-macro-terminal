import { describe, expect, it } from 'vitest';
import worker from '../index';
import {
  convertThunderFeedBriefToCatalysts,
  isDomesticVnRetailGoldNoise,
  THUNDERFEED_BRIDGE_CACHE_KEY,
  trimAtWordBoundary,
} from '../services/newsFeed';

function makeCtx(): ExecutionContext {
  return { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
}

describe('Phase 57: News Desk enrichment & domestic gold noise filter', () => {
  it('filters domestic VN retail gold while keeping global XAU/macro/BTC catalysts and trims at word boundaries', () => {
    expect(isDomesticVnRetailGoldNoise('Giá vàng miếng, vàng nhẫn 9999 ngày 2/1 tại SJC, PNJ, DOJI, Bảo Tín Minh Châu')).toBe(true);
    expect(isDomesticVnRetailGoldNoise('XAU/USD tăng mạnh khi Fed giữ nguyên lãi suất và BTC giảm')).toBe(false);

    const longSummary =
      'Quyết định không kích Iran ngay trước giờ đảng Dân chủ kiểm soát quốc hội được xem là ván cược chiến lược giúp ông Trump tranh thủ khoảng trống quyền lực cuối cùng trước khi thay đổi cục diện tại Washington kéo dài nhiều tháng tiếp theo và ảnh hưởng giá dầu thế giới.';
    const trimmed = trimAtWordBoundary(longSummary, 140);
    expect(trimmed.endsWith('…')).toBe(true);
    expect(trimmed.length).toBeLessThanOrEqual(141);
    expect(trimmed).not.toMatch(/\s[a-zđ]…$/i);

    const nowIso = '2027-01-02T10:00:00.000Z';
    const items = convertThunderFeedBriefToCatalysts({
      events: [
        {
          id: 'ev-gold',
          title: 'Giá vàng miếng, vàng nhẫn 9999 ngày 2/1 tại SJC, PNJ, DOJI, Bảo Tín Minh Châu',
          summary: 'Cập nhật giá vàng nhẫn trong nước sáng nay.',
          url: 'https://thunderfeed.thunderkill016.workers.dev/event/ev-gold',
          detectedAt: nowIso,
          sources: ['CafeF'],
          score: 50,
        },
        {
          id: 'ev-iran',
          title: 'Mỹ và Israel tấn công Iran: Mục tiêu nhắm vào Lãnh tụ tối cao',
          summary: longSummary,
          url: 'https://thunderfeed.thunderkill016.workers.dev/event/ev-iran',
          detectedAt: nowIso,
          sources: ['BBC Tiếng Việt', 'VnExpress'],
          score: 90,
        },
      ],
    });

    expect(items.length).toBe(1);
    expect(items[0].id).toBe('tf-ev-iran');
    expect(items[0].description.endsWith('…')).toBe(true);
  });

  it('/api/v1/news-status returns fomcOdds, public-safe creditStress (no hy_oas_pct), DXY/SPX/NASDAQ, and excludes BTC/USD', async () => {
    const bridgePayload = {
      economicCalendar: [
        { id: 'sched-us-cpi-2027-01', title: 'US CPI YoY', region: 'US', releaseAt: '2027-01-13T13:30:00.000Z', impact: 3, expected: 3.5, prior: 3.73, unit: '%' },
        { id: 'cal-bamlh0a0hym2', title: 'Căng thẳng Tín dụng Lợi suất Cao Mỹ (HY OAS / OFR Credit)', region: 'US', releaseAt: '2026-12-30', actual: 3.56, prior: 3.51, unit: '%', impact: 2, source: 'FRED API' },
      ],
      macro: [
        { seriesCode: 'VIXCLS', value: 16.82, units: 'index', deltaLabel: '+8.2%' },
        { seriesCode: 'DGS10', value: 5.06, units: '%/năm', deltaLabel: '-1 bp' },
        { seriesCode: 'DTWEXBGS', value: 106.44, units: 'index', deltaLabel: '+0.2%' },
        { seriesCode: 'SP500', value: 5890, units: 'index', deltaLabel: '-0.8%' },
        { seriesCode: 'BAMLH0A0HYM2', value: 3.15, units: '%', deltaLabel: '+5 bp' },
      ],
      instruments: [
        { ticker: 'BTC/USD', close: 46820, currency: 'USD', dayChangePct: -4.63 },
        { ticker: 'DXY', close: 106.44, currency: 'USD', dayChangePct: 0.25 },
        { ticker: 'S&P 500', close: 5890, currency: 'USD', dayChangePct: -0.8 },
        { ticker: 'NASDAQ 100', close: 21100, currency: 'USD', dayChangePct: -1.1 },
        { ticker: 'WTI', close: 80.64, currency: 'USD', dayChangePct: 5.61 },
        { ticker: 'BRENT', close: 90.26, currency: 'USD', dayChangePct: 3.71 },
      ],
      fomc_odds: { next_meeting: '2027-01-27', hike_25bp_pct: 96, hold_pct: 4, cut_25bp_pct: 0, terminal_rate: 4.88 },
      credit_stress: { hy_oas_pct: 3.15, breakeven_10y: 2.31, nfci: -0.42, real_yield_10y: 2.12 },
    };

    const mockDb = {
      prepare(sql: string) {
        return {
          async run() {
            return { success: true };
          },
          bind(...args: unknown[]) {
            return {
              async run() {
                return { success: true };
              },
              async first() {
                if (sql.includes('edge_json_cache') && args[0] === THUNDERFEED_BRIDGE_CACHE_KEY) {
                  return { payload_json: JSON.stringify(bridgePayload), updated_at: Date.now() };
                }
                return null;
              },
              async all() {
                return { results: [] };
              },
            };
          },
          async all() {
            return { results: [] };
          },
        };
      },
    } as unknown as D1Database;

    const req = new Request('https://btc-macro-edge-worker.thunderkill016.workers.dev/api/v1/news-status');
    const res = await worker.fetch(req, { DB: mockDb } as any, makeCtx());
    expect(res.status).toBe(200);
    const data = (await res.json()) as any;

    expect(data.calendar.some((e: any) => /bamlh0a0hym2|hy[_\s-]?oas/i.test(`${e?.id ?? ''} ${e?.title ?? ''}`))).toBe(false);
    expect(data.calendar.some((e: any) => e.id === 'sched-us-cpi-2027-01')).toBe(true);
    expect(data.fomcOdds?.next_meeting).toBe('2027-01-27');
    expect(data.creditStress).toEqual({ breakeven_10y: 2.31, nfci: -0.42, real_yield_10y: 2.12 });
    expect('hy_oas_pct' in (data.creditStress || {})).toBe(false);
    expect(data.macro.some((m: any) => m.seriesCode === 'BAMLH0A0HYM2')).toBe(false);
    expect(data.macro.some((m: any) => m.seriesCode === 'DTWEXBGS')).toBe(true);
    expect(data.markets.some((i: any) => i.ticker === 'BTC/USD')).toBe(false);
    expect(data.markets.some((i: any) => i.ticker === 'DXY')).toBe(true);
    expect(data.markets.some((i: any) => i.ticker === 'S&P 500')).toBe(true);
    expect(data.markets.some((i: any) => i.ticker === 'NASDAQ 100')).toBe(true);
  });
});
