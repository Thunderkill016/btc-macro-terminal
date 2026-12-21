import { describe, expect, it } from 'vitest';
import {
  classifyCatalystCategory,
  clusterCatalystNewsItems,
  convertThunderFeedBriefToCatalysts,
  filterNewsItems,
  isSafeRssArticleUrl,
  parseFeedXml,
} from '../services/newsFeed';
import {
  handleBtcBriefEndpoint,
  handleMcpJsonRpcRequest,
  MCP_READONLY_TOOLS,
  renderBtcLlmsTxt,
  renderBtcRssXml,
} from '../services/mcpServerService';
import { getUpcomingMacroCatalysts, MACRO_CATALYSTS } from '../../../src/lib/macroCatalysts';

describe('Phase 32: Unified Institutional News Wire, ThunderFeed Bridge & AI Endpoints', () => {
  it('validates all 9 allowed HTTPS news & bridge domains', () => {
    expect(isSafeRssArticleUrl('https://www.coindesk.com/markets/2026/12/btc')).toBe(true);
    expect(isSafeRssArticleUrl('https://www.theblock.co/post/123')).toBe(true);
    expect(isSafeRssArticleUrl('https://decrypt.co/btc-etf')).toBe(true);
    expect(isSafeRssArticleUrl('https://blockworks.co/news/btc')).toBe(true);
    expect(isSafeRssArticleUrl('https://www.federalreserve.gov/newsevents/pressreleases/monetary.htm')).toBe(true);
    expect(isSafeRssArticleUrl('https://www.sec.gov/newsroom/press-releases/2026-1')).toBe(true);
    expect(isSafeRssArticleUrl('https://thunderfeed.thunderkill016.workers.dev/event/ev-123')).toBe(true);
    expect(isSafeRssArticleUrl('https://evil.example.com/phish')).toBe(false);
    expect(isSafeRssArticleUrl('http://coindesk.com/insecure')).toBe(false);
  });

  it('parses both RSS 2.0 and Atom XML feeds cleanly', () => {
    const rss = `<rss><channel><item><title>BlackRock Spot Bitcoin ETF sees record inflow</title><link>https://www.coindesk.com/etf-record</link><pubDate>Sat, 19 Dec 2026 05:00:00 GMT</pubDate><description>Institutional buyers drove inflows.</description></item></channel></rss>`;
    const atom = `<feed><entry><title>SEC issues digital asset custody guidance</title><link href="https://www.sec.gov/newsroom/press-releases/2026-99"/><updated>2026-12-19T05:30:00Z</updated><summary>New framework for crypto custodians.</summary></entry></feed>`;

    const rssItems = parseFeedXml(rss, 'CoinDesk', 5);
    const atomItems = parseFeedXml(atom, 'U.S. SEC', 5);

    expect(rssItems).toHaveLength(1);
    expect(rssItems[0].category).toBe('ETF_INSTITUTIONAL');
    expect(rssItems[0].sentiment).toBe('BULLISH');

    expect(atomItems).toHaveLength(1);
    expect(atomItems[0].category).toBe('REGULATION_SEC');
    expect(atomItems[0].impactLevel).toBe('HIGH');
  });

  it('clusters duplicate multi-source headlines and counts independent sources', () => {
    const now = Date.parse('2026-12-19T06:00:00Z');
    const clustered = clusterCatalystNewsItems([
      {
        id: '1',
        title: 'BlackRock IBIT spot ETF records massive institutional inflow spike',
        link: 'https://www.coindesk.com/ibit-inflow',
        pubDate: new Date(now).toISOString(),
        timeMs: now,
        description: '',
        source: 'CoinDesk',
        sources: ['CoinDesk'],
        sourcesCount: 1,
        category: 'ETF_INSTITUTIONAL',
        sentiment: 'BULLISH',
        impactLevel: 'MEDIUM',
        origin: 'btc_rss',
      },
      {
        id: '2',
        title: 'BlackRock IBIT spot ETF records massive institutional inflow jump',
        link: 'https://www.theblock.co/ibit-inflow',
        pubDate: new Date(now - 600_000).toISOString(),
        timeMs: now - 600_000,
        description: 'Strong demand.',
        source: 'The Block',
        sources: ['The Block'],
        sourcesCount: 1,
        category: 'ETF_INSTITUTIONAL',
        sentiment: 'BULLISH',
        impactLevel: 'MEDIUM',
        origin: 'btc_rss',
      },
    ]);
    expect(clustered).toHaveLength(1);
    expect(clustered[0].sources).toEqual(expect.arrayContaining(['CoinDesk', 'The Block']));
    expect(clustered[0].sourcesCount).toBe(2);
  });

  it('converts ThunderFeed brief payload and supports query filtering', () => {
    const items = convertThunderFeedBriefToCatalysts({
      events: [
        {
          id: 'ev-fed',
          title: 'Fed giữ nguyên lãi suất điều hành tháng 12',
          summary: 'Lợi suất trái phiếu Mỹ ổn định sau quyết định FOMC.',
          category: 'VĨ MÔ',
          score: 82,
          sources: ['Reuters', 'Bloomberg'],
          sourcesCount: 2,
          detectedAt: '2026-12-19T05:00:00Z',
          url: 'https://thunderfeed.thunderkill016.workers.dev/event/ev-fed',
        },
      ],
    });
    expect(items).toHaveLength(1);
    expect(items[0].origin).toBe('thunderfeed');
    expect(items[0].impactLevel).toBe('HIGH');
    expect(classifyCatalystCategory('Fed giữ lãi suất')).toBe('FED_MACRO');

    const filtered = filterNewsItems(
      items,
      new URL('https://btc-macro-edge-worker.internal/api/news?origin=thunderfeed&q=fomc')
    );
    expect(filtered).toHaveLength(1);
  });

  it('exposes new MCP news/bridge tools, /api/v1/brief markdown, /llms.txt & /rss.xml', async () => {
    const names = MCP_READONLY_TOOLS.map((t) => t.name);
    expect(names).toContain('get_btc_news_catalysts');
    expect(names).toContain('get_macro_news_bridge');
    expect(names).toContain('get_full_ecosystem_brief');
    expect(names).toHaveLength(7);

    const fakeEnv = { DB: undefined } as unknown as Parameters<typeof handleMcpJsonRpcRequest>[1];
    const cors = { 'Content-Type': 'application/json' };

    const briefJsonRes = await handleBtcBriefEndpoint(
      new Request('https://btc-macro-edge-worker.internal/api/v1/brief'),
      fakeEnv,
      cors
    );
    expect(briefJsonRes.status).toBe(200);
    const briefJson = (await briefJsonRes.json()) as Record<string, any>;
    expect(briefJson).toHaveProperty('plain_summary_vi');
    expect(Array.isArray(briefJson.news_catalysts)).toBe(true);

    const briefRes = await handleBtcBriefEndpoint(
      new Request('https://btc-macro-edge-worker.internal/api/v1/brief?format=markdown'),
      fakeEnv,
      cors
    );
    expect(briefRes.status).toBe(200);
    const md = await briefRes.text();
    expect(md).toContain('# BTC Macro Terminal — Institutional Brief');
    expect(md).toContain('Tóm tắt Đời thường');
    expect(md).toContain('https://thunderfeed.thunderkill016.workers.dev');

    const llms = renderBtcLlmsTxt();
    expect(llms).toContain('thunderfeed.thunderkill016.workers.dev');
    expect(llms).toContain('/api/v1/mcp');
    expect(llms).toContain('get_full_ecosystem_brief');
    expect(llms).toContain('get_equity_fundamentals');

    const rss = renderBtcRssXml([]);
    expect(rss).toContain('<rss version="2.0">');
  });

  it('keeps legacy Dec 2026 catalysts and provides upcoming Q1 2027 events', () => {
    expect(MACRO_CATALYSTS.some((c) => c.id === 'fed-fomc-2026-12')).toBe(true);
    const upcoming = getUpcomingMacroCatalysts(new Date('2026-12-19T06:00:00Z'));
    expect(upcoming.length).toBeGreaterThanOrEqual(4);
    expect(upcoming.some((c) => c.id === 'fed-fomc-2027-01')).toBe(true);
  });

  it('rejects gas-station fires and gold-smuggling noise in strict catalyst filter', async () => {
    const { passesStrictCatalystFilter } = await import('../services/newsFeed');
    expect(
      passesStrictCatalystFilter(
        'Cháy dữ dội tại cây xăng ở TP.HCM',
        'khoảng 50 chiến sĩ được huy động dập lửa'
      )
    ).toBe(false);
    expect(
      passesStrictCatalystFilter(
        'Triệt phá đường dây nhập lậu vàng từ Lào về Việt Nam',
        'Cơ quan chức năng bắt giữ nhiều đối tượng'
      )
    ).toBe(false);
    expect(
      passesStrictCatalystFilter(
        'Fed FOMC signals slower rate cuts in 2027',
        'Treasury yields and Bitcoin ETF react'
      )
    ).toBe(true);
  });
});
