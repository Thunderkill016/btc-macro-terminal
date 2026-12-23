import { describe, expect, it } from 'vitest';
import { canonicalFixture } from '../../../src/tests/canonicalFixture';
import { resolveFedNetLiquidity } from '../services/fredMacroService';
import {
  convertThunderFeedBriefToCatalysts,
  NEWS_CACHE_KEY,
  passesStrictCatalystFilter,
} from '../services/newsFeed';
import { buildCanonicalValuation } from '../services/mcpServerService';

describe('Phase 34: Dual-SSOT V2 (ON RRP Billions, Canonical Valuation & Strict News Filter)', () => {
  it('computes Fed Net Liquidity accurately in Trillions from Billions-normalized RRPONTSYD (~$0.47B)', () => {
    const walclB = 6749.679;
    const tgaB = 849.7;
    const rrpB = 0.468;
    const netLiqT = resolveFedNetLiquidity({
      walcl: walclB / 1000,
      tga: tgaB / 1000,
      rrp: rrpB / 1000,
    });
    expect(netLiqT).toBeCloseTo(5.9, 2);
  });

  it('builds a unified CanonicalValuation payload for /, /onchain, /research, and MCP', () => {
    const val = buildCanonicalValuation({
      spot: { price: 47200 },
      effectiveGate: canonicalFixture(0.56, Date.now(),47200).strategy!.effective,
      quant: {
        mvrv: 0.95,
        sma200w: 58000,
        confluenceScore: 88,
        recommendedMultiplier: 0.56,
        hardGateLocked: true,
        zoneVi: 'Rẻ dài hạn',
      },
      cointime: { sthRealizedPriceUtxoUsd: 61457 },
    });
    expect(val.mvrv).toBe(0.95);
    expect(val.sthCostBasisUsd).toBe(61457);
    expect(val.cycleScore).toBe(88);
    expect(val.dcaMultiplier).toBe(0.56);
    expect(val.hardGateLocked).toBe(true);
  });

  it('uses news_feed_v4 cache key and hard-blocks noise from ThunderFeed bridge & RSS', () => {
    expect(NEWS_CACHE_KEY).toBe('news_feed_v4');
    expect(passesStrictCatalystFilter('Động đất mạnh tại Indonesia')).toBe(false);
    expect(passesStrictCatalystFilter('Dune movie box office record')).toBe(false);
    expect(passesStrictCatalystFilter('Vụ cháy nhà lớn tại Cần Thơ')).toBe(false);
    expect(passesStrictCatalystFilter('Bitcoin ETF hút ròng 500 triệu USD')).toBe(true);
    expect(passesStrictCatalystFilter('Fed giữ nguyên lãi suất FOMC 4.00%-4.25%')).toBe(true);

    const converted = convertThunderFeedBriefToCatalysts({
      items: [
        {
          id: 'ev-noise',
          title: 'Phim Dune bị hoãn chiếu ở Trung Quốc',
          summary: 'Doanh thu phim ảnh giảm mạnh.',
          url: 'https://thunderfeed.thunderkill016.workers.dev/event/ev-noise',
          sources: ['BBC World'],
        },
        {
          id: 'ev-ok',
          title: 'Fed giữ nguyên lãi suất điều hành',
          summary: 'Lợi suất trái phiếu US10Y ổn định quanh 4.99%.',
          url: 'https://thunderfeed.thunderkill016.workers.dev/event/ev-ok',
          sources: ['Reuters', 'Bloomberg'],
          sourcesCount: 2,
          score: 80,
        },
      ],
    });
    expect(converted).toHaveLength(1);
    expect(converted[0].title).toContain('Fed');
  });
});
