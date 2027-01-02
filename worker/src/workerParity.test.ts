import { describe, it, expect, vi, afterEach } from 'vitest';
import { canonicalFixture } from '../../src/tests/canonicalFixture';
import schemaSql from '../schema.sql?raw';
import workerRouterSrc from './index.ts?raw';
import marketSnapshotSrc from './services/marketSnapshot.ts?raw';
import userRepoSrc from './telegram/userRepo.ts?raw';
import cronPipelinesSrc from './cron/pipelines.ts?raw';
import {
  calculatePowerLawAtDate,
  getDaysSinceGenesis,
  getMonotonic200WMA as getClient200WMA,
} from '../../src/domain/quant/cycleModelMath';
import { parseBitboEtfHtml } from './services/etfFlowsService';
import { computeCointimeNowcast, extractLatestBgSeriesPoint } from './services/cointimeUtxoService';
import { computeEstimatedLiquidationHeatmap } from './services/liquidationHeatmapService';
import {
  computeCausalWalkForwardBrierAudit,
  parseDeribitOptionBooks,
  syncAndVerifyForecastLedger,
} from './forecastQuantEdge';
import { computeLiveTrackRecord } from './services/liveTrackRecordService';
import type { EdgeForecastLedgerEntry } from './services/forecastLedgerService';
import { runInBatches } from './core/security';
import {
  claimD1AlertCooldown,
  readD1PitFeatureSnapshots,
  recordD1DataQualityEvent,
  upsertD1PitFeatureSnapshot,
} from './core/edgeCache';
import { renderOgCardSvg } from './services/ogCardService';
import {
  evaluateLimitTierTrigger,
  handleColdWalletCommand,
} from './telegram/telegramExecutionRenderers';
import {
  isValidTelegramSubscriberChatId,
  markdownToTelegramHtml,
  splitTelegramMessage,
} from './telegram/telegramClient';
import {
  deleteLastSpotTransaction,
  getPortfolioSummary,
  logSpotSellTransaction,
  logSpotTransaction,
} from './telegram/userRepo';
import { classifyNewsSentiment } from './services/newsFeed';
import { classifyDerivativesDivergence } from './services/instDerivativesService';
import { pruneStaleD1MaintenanceRows } from './cron/pipelines';
import { selectUnifiedMetrics } from '../../src/lib/metricsSelector';
import {
  CANONICAL_200WMA_FALLBACK_FLOOR_USD,
  CANONICAL_P2P_FX_BENCHMARKS,
  computeMonotonic200WMAFromWeeklyCloses,
  computeWilderRsi14,
  detectDynamicCyclePeakMs,
} from '../../src/domain/quant/sharedCoreMath';
import { HISTORICAL_WEEKLY_CANDLES } from '../../src/data/historicalMultiCycleCandles';
import workerDefault, {
  calculatePowerLawFairValue as workerPowerLawFairValue,
  getMonotonic200WMA as workerGetMonotonic200WMA,
  Env,
} from './index';
import { isSafeRssArticleUrl } from './services/newsFeed';
import {
  computeCoinbasePremiumSeries,
  computeStablecoinSsrSummary,
  parseBitgetHourlyCandles,
  parseBitstampHourlyOhlc,
  parseGateHourlyCandles,
  parseKrakenHourlyOhlc,
  parseKucoinHourlyCandles,
} from './services/onchainFlowsService';
import { computeSharedAllocation } from '../../src/domain/quant/v3/sharedAllocationKernel';
import { renderMacroEtfView } from './telegram/telegramRenderers';
import { buildEdgeQuantSnapshot } from './services/marketSnapshot';
import {
  classifyMacroStressRegime,
  fetchLiveFredMacroSeries,
  parseCboeVixCsv,
  parseFedBoardDdpColumn,
  parseUsTreasuryYieldCurveCsv,
} from './services/fredMacroService';

const workerSrc = [workerRouterSrc, marketSnapshotSrc, userRepoSrc, cronPipelinesSrc].join('\n');

describe('Phase 6: Edge Worker BFF Math Parity, D1 Schema & Routes', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('matches Client and Edge Worker Power Law Fair Value and 200W SMA Floor', () => {
    const sampleDates = ['2016-07-09', '2020-05-11', '2024-04-20', '2026-11-08'];
    for (const dateStr of sampleDates) {
      const days = getDaysSinceGenesis(new Date(dateStr).getTime());
      expect(workerPowerLawFairValue(days)).toBe(calculatePowerLawAtDate(dateStr).fairValue);
    }

    const weeklyCloses = HISTORICAL_WEEKLY_CANDLES.map((w) => w.close);
    const latestWeekDate = HISTORICAL_WEEKLY_CANDLES[HISTORICAL_WEEKLY_CANDLES.length - 1].time;
    const latestDays = getDaysSinceGenesis(new Date(latestWeekDate).getTime());

    expect(workerGetMonotonic200WMA(latestDays, weeklyCloses)).toBe(getClient200WMA(latestDays));
    expect(workerGetMonotonic200WMA(6520)).toBe(CANONICAL_200WMA_FALLBACK_FLOOR_USD);
  });

  it('verifies all 5 Cloudflare D1 schema tables align with Worker queries and shared imports', () => {
    const requiredTables = [
      'daily_metrics',
      'macro_shock_events',
      'alert_subscribers',
      'user_profiles',
      'spot_portfolio_transactions',
    ];

    for (const table of requiredTables) {
      expect(schemaSql).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
      expect(workerSrc).toContain(table);
    }

    expect(workerSrc).toContain("from '../../../src/domain/quant/sharedCoreMath'");
    expect(workerSrc).not.toContain('fairValue * 0.55 * 1.055');
    expect(workerSrc).not.toContain('const p2pUsdtVnd = 25850');
    expect(workerSrc).toContain('vnd_p2p_rate = excluded.vnd_p2p_rate');

    for (const col of [
      'date',
      'close_price',
      'sma200d',
      'sma200w',
      'geom200d',
      'rsi14',
      'ahr999',
      'mayer_multiple',
      'fear_greed',
      'etf_netflow_usd',
      'dxy',
      'us10y',
      'vnd_p2p_rate',
      'confluence_score',
    ]) {
      expect(schemaSql).toContain(col);
    }
  });

  it('serves /api/health, /api/terminal-state, and /api/alerts/subscribe with parity-locked metrics and D1 bindings', async () => {
    const sampleWeeklyKlines = Array.from({ length: 200 }, (_, i) => [0, 0, 0, 0, String(60000 + i * 100)]);
    const sampleDailyKlines = Array.from({ length: 200 }, (_, i) => [0, 0, 0, 0, String(68000 + i * 40)]);

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('ticker/24hr')) {
        return new Response(
          JSON.stringify({
            lastPrice: '75925',
            priceChangePercent: '1.85',
            highPrice: '76800',
            lowPrice: '74500',
            volume: '32500',
          }),
          { status: 200 }
        );
      }
      if (url.includes('interval=1w')) {
        return new Response(JSON.stringify(sampleWeeklyKlines), { status: 200 });
      }
      if (url.includes('interval=1d')) {
        return new Response(JSON.stringify(sampleDailyKlines), { status: 200 });
      }
      if (url.includes('open.er-api.com')) {
        return new Response(JSON.stringify({ rates: { VND: 25603 } }), { status: 200 });
      }
      if (url.includes('fees/recommended')) {
        return new Response(JSON.stringify({ fastestFee: 2, halfHourFee: 1.5, economyFee: 1 }), {
          status: 200,
        });
      }
      if (url.includes('alternative.me')) {
        return new Response(
          JSON.stringify({ data: [{ value: '28', value_classification: 'Fear' }] }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ lastFundingRate: '-0.0001' }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const bindSpy = vi.fn(() => ({
      run: async () => ({ meta: { changes: 1 } }),
      first: async () => null,
      all: async () => ({ results: [] }),
    }));
    const mockDb = {
      prepare: vi.fn((sql: string) => ({
        bind: bindSpy,
        all: async () => {
          if (sql.includes('daily_metrics')) {
            return { results: [{ date: '2026-11-12', close_price: 75000, sma200w: 69950 }] };
          }
          return { results: [] };
        },
        run: async () => ({ meta: { changes: 1 } }),
        first: async () => (sql.includes('INTO edge_rate_limits') ? { window_start_ms: Date.now(), hit_count: 1 } : null),
      })),
    };

    const env = {
      DB: mockDb as unknown as D1Database,
      ENVIRONMENT: 'test',
    } as Env;
    const ctx = {
      waitUntil: vi.fn(),
      passThroughOnException: vi.fn(),
    } as unknown as ExecutionContext;

    const healthRes = await workerDefault.fetch(
      new Request('https://btc-macro-edge-worker.example/api/health'),
      env,
      ctx
    );
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as { status: string };
    expect(healthJson.status).toBe('ok');

    const stateRes = await workerDefault.fetch(
      new Request('https://btc-macro-edge-worker.example/api/terminal-state'),
      env,
      ctx
    );
    expect(stateRes.status).toBe(200);
    const stateJson = (await stateRes.json()) as {
      live: { price: number; p2pUsdtVnd: number };
      quant: {
        powerLawFairValue: number;
        sma200w: number;
        rsi14: number;
        institutional?: {
          regimeResult: { regime: string; probabilityPct: number };
          cone90d: { p10: number; p50: number; p90: number; equilibriumPrice: number };
          kellyMultiplier: number;
        };
      };
      historicalMetrics: Array<{ date: string }>;
    };

    const expectedTodayFv = calculatePowerLawAtDate(getDaysSinceGenesis()).fairValue;
    const expected200w = computeMonotonic200WMAFromWeeklyCloses(
      sampleWeeklyKlines.map((k) => Number(k[4]))
    );
    const expectedRsi14 = computeWilderRsi14(sampleDailyKlines.map((k) => Number(k[4])));
    expect(stateJson.quant.powerLawFairValue).toBe(expectedTodayFv);
    expect(stateJson.quant.sma200w).toBe(expected200w);
    expect(stateJson.quant.rsi14).toBe(expectedRsi14);
    expect(stateJson.quant.rsi14).toBeGreaterThanOrEqual(99);
    expect(stateJson.quant.institutional?.regimeResult.regime).toBeDefined();
    expect(stateJson.quant.institutional?.cone90d.p50).toBeGreaterThan(0);
    expect(stateJson.quant.institutional?.kellyMultiplier).toBeGreaterThanOrEqual(0);
    expect(stateJson.live.p2pUsdtVnd).toBe(CANONICAL_P2P_FX_BENCHMARKS.p2pUsdtVndRate);
    expect(stateJson.historicalMetrics).toHaveLength(1);

    const subRes = await workerDefault.fetch(
      new Request('https://btc-macro-edge-worker.example/api/alerts/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatId: '123456', minConfluenceScore: 0, maxMempoolFee: 5 }),
      }),
      env,
      ctx
    );
    expect(subRes.status).toBe(200);
    expect(bindSpy).toHaveBeenCalledWith('123456', 0, 5, null, 1, 1, 0, 0, 0, 0, 0, expect.any(Number));

    const badSubRes = await workerDefault.fetch(
      new Request('https://btc-macro-edge-worker.example/api/alerts/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatId: '@myhandle', minConfluenceScore: 75, maxMempoolFee: 10 }),
      }),
      env,
      ctx
    );
    expect(badSubRes.status).toBe(400);
  });

  it('handles @AtorynBot v9.0 commands, compact keyboards, WAC BUY/SELL/DELETE, callbacks & Markdown-to-HTML AI chat', async () => {
    const dispatchedPayloads: Array<{ url: string; body: any }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('api.telegram.org')) {
        dispatchedPayloads.push({
          url,
          body: init?.body ? JSON.parse(String(init.body)) : null,
        });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.includes('ticker/24hr')) {
        return new Response(
          JSON.stringify({
            lastPrice: '68500',
            priceChangePercent: '-1.20',
            highPrice: '69800',
            lowPrice: '67900',
            volume: '41000',
          }),
          { status: 200 }
        );
      }
      if (url.includes('interval=1w')) {
        return new Response(
          JSON.stringify(Array.from({ length: 200 }, () => [0, 0, 0, 0, '68000'])),
          { status: 200 }
        );
      }
      if (url.includes('interval=1d')) {
        return new Response(
          JSON.stringify(Array.from({ length: 200 }, () => [0, 0, 0, 0, '72000'])),
          { status: 200 }
        );
      }
      if (url.includes('open.er-api.com')) {
        return new Response(JSON.stringify({ rates: { VND: 25603 } }), { status: 200 });
      }
      if (url.includes('fees/recommended')) {
        return new Response(JSON.stringify({ fastestFee: 4, halfHourFee: 3, economyFee: 2 }), {
          status: 200,
        });
      }
      if (url.includes('alternative.me')) {
        return new Response(
          JSON.stringify({ data: [{ value: '32', value_classification: 'Fear' }] }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ lastFundingRate: '0.0001' }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    let txAutoId = 1;
    const spotTxs: any[] = [];
    const profileStore = new Map<string, any>([
      [
        '77777',
        {
          telegram_chat_id: '77777',
          lang: 'vi',
          mode: 'simple',
          dca_frequency: 'monthly',
          monthly_budget: 1000,
          min_confluence_score: 75,
          max_mempool_fee: 10,
          binance_api_key: 'legacy-key-should-be-scrubbed',
          binance_api_secret: 'legacy-secret',
          updated_at: Date.now(),
        },
      ],
    ]);
    const subStore = new Map<string, any>([
      [
        '77777',
        {
          telegram_chat_id: '77777',
          min_confluence_score: 75,
          max_mempool_fee: 10,
          exchange_uid: null,
          alert_limit_tier: 1,
          alert_bear_trap: 1,
          alert_daily_briefing: 0,
          alert_fee_sniper: 0,
          alert_cycle_exit: 0,
          last_fee_above_threshold: 1,
          created_at: Date.now(),
        },
      ],
    ]);

    const runSql = (sql: string, args: any[]) => {
      if (sql.includes('UPDATE user_profiles') && sql.includes("binance_api_key = ''")) {
        for (const p of profileStore.values()) {
          p.binance_api_key = '';
          p.binance_api_secret = '';
        }
        return { success: true, meta: { changes: 1 } };
      }
      if (sql.includes('INSERT INTO spot_portfolio_transactions')) {
        const hasSide = sql.includes('side');
        const side = hasSide ? (sql.includes("'SELL'") ? 'SELL' : 'BUY') : 'BUY';
        const chat = args[0];
        const usd = args[1];
        const px = args[2];
        const btc = args[3];
        const created = args[4];
        spotTxs.push({
          id: txAutoId++,
          telegram_chat_id: chat,
          side,
          usd_amount: usd,
          btc_price: px,
          btc_amount: btc,
          created_at: created,
        });
        return { success: true, meta: { changes: 1 } };
      }
      if (sql.includes('DELETE FROM spot_portfolio_transactions WHERE id = ?')) {
        const idx = spotTxs.findIndex((t) => t.id === args[0] && t.telegram_chat_id === args[1]);
        if (idx >= 0) spotTxs.splice(idx, 1);
        return { success: true, meta: { changes: idx >= 0 ? 1 : 0 } };
      }
      if (sql.includes('INSERT INTO alert_subscribers')) {
        const chatId = args[0];
        const prev = subStore.get(chatId) || { telegram_chat_id: chatId };
        if (args.length >= 10) {
          subStore.set(chatId, {
            ...prev,
            min_confluence_score: args[1],
            max_mempool_fee: args[2],
            exchange_uid: args[3],
            alert_limit_tier: args[4],
            alert_bear_trap: args[5],
            alert_daily_briefing: args[6],
            alert_fee_sniper: args[7],
            alert_cycle_exit: args[8],
            created_at: args[9],
          });
        }
        return { success: true, meta: { changes: 1 } };
      }
      if (sql.includes('UPDATE user_profiles') && sql.includes('SET mode = ?')) {
        const p = profileStore.get(args[2]);
        if (p) p.mode = args[0];
        return { success: true, meta: { changes: 1 } };
      }
      return { success: true, meta: { changes: 1 } };
    };

    const firstSql = (sql: string, args: any[]) => {
      if (sql.includes('edge_json_cache') && args[0] === 'canonical_snapshot')
        return {payload_json:JSON.stringify(canonicalFixture()),updated_at:Date.now()};
      if (sql.includes('FROM user_profiles')) return profileStore.get(args[0]) ?? null;
      if (sql.includes('FROM alert_subscribers')) return subStore.get(args[0]) ?? null;
      if (sql.includes('FROM spot_portfolio_transactions') && sql.includes('LIMIT 1')) {
        return [...spotTxs]
          .filter((t) => t.telegram_chat_id === args[0])
          .sort((a, b) => b.created_at - a.created_at || b.id - a.id)[0] ?? null;
      }
      return null;
    };

    const allSql = (sql: string, args: any[]) => {
      if (sql.includes('FROM spot_portfolio_transactions')) {
        return {
          results: spotTxs
            .filter((t) => t.telegram_chat_id === args[0])
            .sort((a, b) => a.created_at - b.created_at || a.id - b.id),
        };
      }
      return { results: [] };
    };

    const mockDb = {
      prepare: vi.fn((sql: string) => ({
        bind: vi.fn((...args: any[]) => ({
          run: async () => runSql(sql, args),
          first: async () => firstSql(sql, args),
          all: async () => allSql(sql, args),
        })),
        all: async () => allSql(sql, []),
        run: async () => runSql(sql, []),
        first: async () => firstSql(sql, []),
      })),
    };

    const env = {
      DB: mockDb as unknown as D1Database,
      TELEGRAM_BOT_TOKEN: 'test-bot-token',
      ENVIRONMENT: 'test',
    } as Env;
    const ctx = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext;

    const sendMsgUpdate = (text: string) =>
      workerDefault.fetch(
        new Request('https://btc-macro-edge-worker.example/api/telegram-webhook', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: { chat: { id: 77777 }, text } }),
        }),
        env,
        ctx
      );

    const sendCbUpdate = (data: string) =>
      workerDefault.fetch(
        new Request('https://btc-macro-edge-worker.example/api/telegram-webhook', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            callback_query: {
              id: 'cb-1',
              data,
              message: { message_id: 42, chat: { id: 77777 } },
            },
          }),
        }),
        env,
        ctx
      );

    expect((await sendMsgUpdate('/start')).status).toBe(200);
    // /start scrubs any legacy Binance API credentials immediately
    expect(profileStore.get('77777')?.binance_api_key).toBe('');

    expect((await sendMsgUpdate('/kehoach')).status).toBe(200);
    expect((await sendMsgUpdate('/mua 200 50000')).status).toBe(200);
    expect((await sendMsgUpdate('/mua 300 60000')).status).toBe(200);
    expect((await sendMsgUpdate('/ban 110 55000')).status).toBe(200);
    expect((await sendMsgUpdate('/vi')).status).toBe(200);
    expect((await sendMsgUpdate('/xoa')).status).toBe(200);
    expect((await sendMsgUpdate('/caidat')).status).toBe(200);
    expect((await sendCbUpdate('tog:daily')).status).toBe(200);
    expect(subStore.get('77777')?.alert_daily_briefing).toBe(1);
    expect((await sendMsgUpdate('/radar')).status).toBe(200);
    expect((await sendMsgUpdate('/stress -30')).status).toBe(200);
    expect((await sendMsgUpdate('/exit')).status).toBe(200);
    expect((await sendMsgUpdate('/macro')).status).toBe(200);
    expect((await sendMsgUpdate('/ketnoi')).status).toBe(200);
    expect((await sendMsgUpdate('Hôm nay có nên mua Bitcoin không?')).status).toBe(200);
    expect((await sendCbUpdate('set:mode')).status).toBe(200);
    expect(profileStore.get('77777')?.mode).toBe('pro');

    const sentTexts = dispatchedPayloads
      .filter((p) => p.url.includes('sendMessage') || p.url.includes('editMessageText'))
      .map((p) => String(p.body?.text || ''));

    expect(sentTexts.some((t) => t.includes('TRẠM ĐỊNH LƯỢNG @AtorynBot'))).toBe(true);
    expect(sentTexts.some((t) => t.includes('KẾ HOẠCH CHIA 3 BƯỚC'))).toBe(true);
    expect(sentTexts.some((t) => t.includes('VÍ SPOT & SỔ LỆNH TỔNG HỢP'))).toBe(true);
    expect(sentTexts.some((t) => t.includes('CÀI ĐẶT BOT & CẢNH BÁO ĐẨY'))).toBe(true);
    expect(sentTexts.some((t) => t.includes('RADAR CHU KỲ'))).toBe(true);
    expect(sentTexts.some((t) => t.includes('STRESS-TEST RỦI RO (-30%)'))).toBe(true);
    expect(sentTexts.some((t) => t.includes('THANG CHỐT LỜI CHU KỲ'))).toBe(true);
    expect(sentTexts.some((t) => t.includes('VĨ MÔ THANH KHOẢN FRED'))).toBe(true);
    expect(sentTexts.some((t) => t.includes('ZERO-KNOWLEDGE'))).toBe(true);
    // AI reply is sanitized to Telegram HTML (no raw **markdown**) and typing action dispatched
    expect(dispatchedPayloads.some((p) => p.url.includes('sendChatAction'))).toBe(true);
    expect(sentTexts.some((t) => t.includes('Atoryn AI') && !t.includes('**'))).toBe(true);
    expect(sentTexts.some((t) => t.includes('ref=TERMINAL20'))).toBe(false);

    // Home inline keyboard stays compact (9 buttons across 5 rows in Atoryn v10.0)
    const homePayload = dispatchedPayloads.find((p) =>
      String(p.body?.text || '').includes('TRẠM ĐỊNH LƯỢNG')
    );
    const flatHomeButtons = (homePayload?.body?.reply_markup?.inline_keyboard || []).flat();
    expect(flatHomeButtons.length).toBe(9);
    expect(flatHomeButtons.map((b: any) => b.callback_data)).toContain('nav:plan');
    expect(flatHomeButtons.map((b: any) => b.callback_data)).toContain('nav:wallet');
    expect(flatHomeButtons.map((b: any) => b.callback_data)).toContain('nav:news');
    expect(flatHomeButtons.map((b: any) => b.callback_data)).toContain('nav:alerts');
    expect(flatHomeButtons.map((b: any) => b.callback_data)).toContain('nav:proof');
    expect(flatHomeButtons.map((b: any) => b.callback_data)).toContain('nav:settings');
  });

  it('validates Telegram numeric Chat ID, safe Markdown->HTML chunking, news sentiment, divergence & WAC math', async () => {
    // 1. Numeric Chat ID guard
    expect(isValidTelegramSubscriberChatId('1962417775')).toBe(true);
    expect(isValidTelegramSubscriberChatId('-1001234567890')).toBe(true);
    expect(isValidTelegramSubscriberChatId('@AtorynUser')).toBe(false);
    expect(isValidTelegramSubscriberChatId('123')).toBe(false);

    // 2. Markdown to Telegram HTML & Chunking
    const converted = markdownToTelegramHtml(
      '# Summary\n- **BTC Spot:** `<script>alert(1)</script>`\n- Keep *calm* & DCA.'
    );
    expect(converted).toContain('<b>Summary</b>');
    expect(converted).toContain('<b>BTC Spot:</b>');
    expect(converted).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(converted).toContain('<i>calm</i>');
    expect(converted).not.toContain('**');

    const longBody = Array.from({ length: 120 }, (_, i) => `Line ${i}: Bitcoin accumulation metric`).join('\n');
    const chunks = splitTelegramMessage(longBody, 1000);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every((c) => c.length <= 1000)).toBe(true);

    // 3. Net-weighted News Sentiment Classifier
    expect(classifyNewsSentiment('BlackRock IBIT posts record outflow of $520M in single day')).toBe('BEARISH');
    expect(classifyNewsSentiment('US Spot Bitcoin ETFs log record inflow as institutions accumulate')).toBe('BULLISH');
    expect(classifyNewsSentiment('Federal Reserve holds policy rate steady ahead of Friday data')).toBe('NEUTRAL');

    // 4. Derivatives Divergence Negative Funding Guard
    const div = classifyDerivativesDivergence({
      priceChange24hPct: 1.4,
      avgFunding8hPct: -0.005,
      avgBasisBps: 5.0,
    });
    expect(div.divergenceCode).toBe('SHORT_COVERING_SQUEEZE');

    // 5. Chronological WAC Ledger BUY -> BUY -> SELL -> UNDO
    const txs: any[] = [];
    let autoId = 1;
    const wacDb = {
      prepare(sql: string) {
        return {
          bind(...args: any[]) {
            return {
              async run() {
                if (sql.includes('INSERT INTO spot_portfolio_transactions')) {
                  txs.push({
                    id: autoId++,
                    telegram_chat_id: args[0],
                    side: sql.includes("'SELL'") ? 'SELL' : 'BUY',
                    usd_amount: args[1],
                    btc_price: args[2],
                    btc_amount: args[3],
                    created_at: args[4],
                  });
                } else if (sql.includes('DELETE FROM spot_portfolio_transactions WHERE id = ?')) {
                  const idx = txs.findIndex((t) => t.id === args[0]);
                  if (idx >= 0) txs.splice(idx, 1);
                }
                return { success: true, meta: { changes: 1 } };
              },
              async first() {
                if (sql.includes('ORDER BY created_at DESC')) {
                  return [...txs].sort((a, b) => b.id - a.id)[0] ?? null;
                }
                return null;
              },
              async all() {
                return { results: [...txs].sort((a, b) => a.id - b.id) };
              },
            };
          },
        };
      },
    } as unknown as D1Database;
    const wacEnv = { DB: wacDb } as Env;

    await logSpotTransaction(wacEnv, '99999', 500, 50000); // +0.01 BTC
    await logSpotTransaction(wacEnv, '99999', 600, 60000); // +0.01 BTC -> total 0.02 BTC @ $55,000 WAC
    const mid = await getPortfolioSummary(wacEnv, '99999', 70000);
    expect(mid?.totalBtc).toBeCloseTo(0.02, 6);
    expect(mid?.avgCostBasis).toBeCloseTo(55000, 1);

    await logSpotSellTransaction(wacEnv, '99999', 700, 70000); // sells 0.01 BTC, leaves 0.01 BTC @ $55,000 WAC
    const afterSell = await getPortfolioSummary(wacEnv, '99999', 70000);
    expect(afterSell?.totalBtc).toBeCloseTo(0.01, 6);
    expect(afterSell?.avgCostBasis).toBeCloseTo(55000, 1);
    expect(afterSell?.realizedPnlUsd).toBeCloseTo(150, 1);

    const undone = await deleteLastSpotTransaction(wacEnv, '99999');
    expect(undone?.side).toBe('SELL');
    const restored = await getPortfolioSummary(wacEnv, '99999', 70000);
    expect(restored?.totalBtc).toBeCloseTo(0.02, 6);
  });

  it('serves /api/v1/* institutional provenance, hybrid on-chain, derivatives & D1 report/experiment endpoints', async () => {
    expect(schemaSql).toContain('CREATE TABLE IF NOT EXISTS research_experiments');
    expect(schemaSql).toContain('CREATE TABLE IF NOT EXISTS research_reports');
    expect(schemaSql).toContain('CREATE TABLE IF NOT EXISTS data_quality_events');

    const storedReports: any[] = [];
    const storedExperiments: any[] = [];

    const mockDb = {
      prepare: (sql: string) => ({
        run: async () => ({ success: true }),
        bind: (...args: any[]) => ({
          run: async () => {
            if (sql.includes('INSERT INTO research_reports')) {
              storedReports.push({
                id: args[0],
                title: args[1],
                category: args[2],
                author: args[3],
                summary: args[4],
                payload_json: args[5],
                created_at: args[6],
              });
            }
            if (sql.includes('INSERT INTO research_experiments')) {
              storedExperiments.push({
                id: args[0],
                title: args[1],
                experiment_type: args[2],
                asset: args[3],
                parameters_json: args[4],
                summary_json: args[5],
                created_at: args[6],
              });
            }
            return { success: true };
          },
          first: async () => (sql.includes('INTO edge_rate_limits') ? { window_start_ms: Date.now(), hit_count: 1 } : null),
          all: async () => ({ results: [] }),
        }),
        all: async () => {
          if (sql.includes('FROM research_reports')) return { results: storedReports };
          if (sql.includes('FROM research_experiments')) return { results: storedExperiments };
          return { results: [] };
        },
        first: async () => (sql.includes('INTO edge_rate_limits') ? { window_start_ms: Date.now(), hit_count: 1 } : null),
      }),
    } as unknown as D1Database;

    const env: Env = { DB: mockDb, ADMIN_API_SECRET: 'parity-test-admin' };
    const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;

    const cmSeries = [
      ...Array.from({ length: 45 }, (_, i) => ({
        time: new Date(Date.UTC(2026, 8, 1 + i)).toISOString(),
        CapMrktCurUSD: String(1.3e12 + i * 5e9),
        CapMVRVCur: String(1.45 + i * 0.004),
        AdrActCnt: String(780000 + i * 1000),
        PriceUSD: String(66000 + i * 100),
      })),
      // Simulate real CoinMetrics T-0 unsettled trailing row with null market/MVRV fields
      {
        time: new Date(Date.UTC(2026, 9, 20)).toISOString(),
        CapMrktCurUSD: null,
        CapMVRVCur: null,
        AdrActCnt: '795000',
        PriceUSD: '67500',
      },
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.includes('coinbase.com')) {
          return new Response(JSON.stringify({ price: '68020.50', time: new Date().toISOString() }), { status: 200 });
        }
        if (u.includes('coinmetrics.io')) {
          return new Response(JSON.stringify({ data: cmSeries }), { status: 200 });
        }
        if (u.includes('okx.com/api/v5/market/ticker')) {
          return new Response(JSON.stringify({ data: [{ last: '68000', open24h: '67200', high24h: '68500', low24h: '67000', vol24h: '12000' }] }), { status: 200 });
        }
        if (u.includes('okx.com/api/v5/public/open-interest')) {
          return new Response(JSON.stringify({ data: [{ oiUsd: '2800000000', oiCcy: '41176' }] }), { status: 200 });
        }
        if (u.includes('okx.com/api/v5/public/funding-rate')) {
          return new Response(JSON.stringify({ data: [{ fundingRate: '0.0001' }] }), { status: 200 });
        }
        if (u.includes('okx.com/api/v5/public/mark-price')) {
          return new Response(JSON.stringify({ data: [{ markPx: '68015' }] }), { status: 200 });
        }
        if (u.includes('long-short-account-ratio')) {
          return new Response(JSON.stringify({ data: [['1700000000', '1.28']] }), { status: 200 });
        }
        if (u.includes('deribit.com/api/v2/public/get_index_price')) {
          return new Response(JSON.stringify({ result: { index_price: 68010 } }), { status: 200 });
        }
        if (u.includes('deribit.com/api/v2/public/get_book_summary_by_instrument')) {
          return new Response(JSON.stringify({ result: [{ open_interest: 850000000, funding_8h: 0.00008, mark_price: 68012 }] }), { status: 200 });
        }
        if (u.includes('get_book_summary_by_currency')) {
          return new Response(
            JSON.stringify({
              result: [
                { instrument_name: 'BTC-25DEC26-70000-C', open_interest: 1200, volume: 300, mark_iv: 52.5 },
                { instrument_name: 'BTC-25DEC26-65000-P', open_interest: 950, volume: 220, mark_iv: 55.0 },
              ],
            }),
            { status: 200 }
          );
        }
        if (u.includes('ticker/24hr')) {
          return new Response(JSON.stringify({ lastPrice: '68000', priceChangePercent: '1.2', highPrice: '68500', lowPrice: '67000', volume: '25000' }), { status: 200 });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      })
    );

    const healthRes = await workerDefault.fetch(new Request('https://test/api/v1/system/data-health'), env, ctx);
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as any;
    expect(healthJson.providers.find((p: any) => p.id === 'glassnode')?.status).toBe('unavailable');
    expect(healthJson.cross_exchange_consistency.coinbase_spot_usd).toBeCloseTo(68020.5, 1);

    const ocLiveRes = await workerDefault.fetch(new Request('https://test/api/v1/onchain/hybrid?mode=live'), env, ctx);
    const ocLive = (await ocLiveRes.json()) as any;
    // 45 observations cannot support a 365-day standard deviation.
    expect(ocLive.metrics.find((m: any) => m.key === 'mvrv_zscore')).toMatchObject({
      value: null, freshness_status: 'unavailable',
    });
    expect(ocLive.history).toHaveLength(45);
    expect(ocLive.history.every((row: any) => row.mvrv_zscore === null)).toBe(true);
    expect(ocLive.metrics.find((m: any) => m.key === 'sopr')?.value).toBeNull();
    expect(ocLive.metrics.find((m: any) => m.key === 'sopr')?.freshness_status).toBe('unavailable');

    const ocSimRes = await workerDefault.fetch(new Request('https://test/api/v1/onchain/hybrid?mode=simulated'), env, ctx);
    const ocSim = (await ocSimRes.json()) as any;
    expect(ocSim.metrics.find((m: any) => m.key === 'sopr')?.freshness_status).toBe('simulated');
    expect(ocSim.metrics.find((m: any) => m.key === 'sopr')?.is_simulated).toBe(true);

    const derivRes = await workerDefault.fetch(new Request('https://test/api/v1/derivatives/institutional?mode=live'), env, ctx);
    const derivJson = (await derivRes.json()) as any;
    expect(derivJson.summary.aggregated_oi_usd).toBeGreaterThan(0);
    expect(derivJson.liquidations_24h.freshness_status).toBe('unavailable');
    expect(derivJson.divergence_scanner.code).toBeTruthy();

    const postRptUnauth = await workerDefault.fetch(
      new Request('https://test/api/v1/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Unauth Report', category: 'RISK_AUDIT', summary: 'Blocked' }),
      }),
      env,
      ctx
    );
    expect(postRptUnauth.status).toBe(401);

    const postRpt = await workerDefault.fetch(
      new Request('https://test/api/v1/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Secret': 'parity-test-admin' },
        body: JSON.stringify({ title: 'Institutional Audit', category: 'RISK_AUDIT', summary: 'VaR check', payload: { var99: 8.2 } }),
      }),
      env,
      ctx
    );
    expect(postRpt.status).toBe(201);
    const getRpts = await workerDefault.fetch(new Request('https://test/api/v1/reports'), env, ctx);
    expect(((await getRpts.json()) as any).reports).toHaveLength(1);

    const postExp = await workerDefault.fetch(
      new Request('https://test/api/v1/experiments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Secret': 'parity-test-admin' },
        body: JSON.stringify({ title: 'OLS RSI Test', experiment_type: 'regression', parameters: { lookback: 365 }, summary: { pValue: 0.03 } }),
      }),
      env,
      ctx
    );
    expect(postExp.status).toBe(201);
    const getExps = await workerDefault.fetch(new Request('https://test/api/v1/experiments'), env, ctx);
    expect(((await getExps.json()) as any).experiments).toHaveLength(1);

    // Verify full 8/8 free On-Chain + OKX Public Liquidation feeds when upstream returns extended columns
    // 364 days of warm-up, then 365 complete evaluation dates.
    const fullCmSeries = Array.from({ length: 729 }, (_, i) => ({
      time: new Date(Date.UTC(2026, 9, 15) - (728-i)*86_400_000).toISOString(),
      CapMrktCurUSD: String(1.3e12 + i * 5e9),
      CapMVRVCur: String(1.45 + i * 0.004),
      AdrActCnt: String(780000 + i * 1000),
      PriceUSD: String(66000 + i * 100),
      FlowInExNtv: String(25000 + i * 50),
      FlowOutExNtv: String(29000 + i * 60),
      FlowInExUSD: String(1.6e9 + i * 1e7),
      FlowOutExUSD: String(1.9e9 + i * 1e7),
      SplyExNtv: String(2720000 - i * 400),
      SplyCur: String(20100000 + i * 450),
      IssTotNtv: '450',
      IssTotUSD: String(3.0e7 + i * 1e5),
      FeeTotNtv: '4.2',
    }));

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.includes('coinmetrics.io')) {
          return new Response(JSON.stringify({ data: fullCmSeries }), { status: 200 });
        }
        if (u.includes('bitcoin-data.com/v1/sopr/last')) {
          return new Response(JSON.stringify({ d: '2026-10-15', sopr: '1.0085' }), { status: 200 });
        }
        if (u.includes('okx.com/api/v5/public/liquidation-orders')) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  details: [
                    { posSide: 'long', bkPx: '68000', sz: '120', ts: '1795060000000' },
                    { posSide: 'short', bkPx: '68100', sz: '200', ts: '1795063600000' },
                  ],
                },
              ],
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      })
    );

    const ocFullRes = await workerDefault.fetch(new Request('https://test/api/v1/onchain/hybrid?mode=live'), env, ctx);
    const ocFull = (await ocFullRes.json()) as any;
    expect(ocFull.live_count).toBe(0);
    expect(ocFull.observed_count).toBe(8);
    expect(ocFull.history).toHaveLength(365);
    expect(ocFull.history.every((row: any) => Number.isFinite(row.mvrv_zscore) && Number.isFinite(row.puell_multiple))).toBe(true);
    expect(ocFull.metrics.filter((m: any) => m.freshness_status === 'delayed')).toHaveLength(8);
    expect(ocFull.metrics.find((m: any) => m.key === 'sopr')).toMatchObject({
      sopr_kind: 'direct', delayed: null, freshness_status: 'delayed',
    });
    expect(ocFull.history.every((h: any) => h.sopr === null)).toBe(true);
    expect(ocFull.unavailable_count).toBe(0);
    expect(ocFull.metrics.find((m: any) => m.key === 'sopr')?.value).toBeCloseTo(1.0085, 4);
    expect(ocFull.metrics.find((m: any) => m.key === 'exchange_netflow_btc')?.value).toBeLessThan(0);
    expect(ocFull.metrics.find((m: any) => m.key === 'hodl_waves_1y_plus_pct')?.value).toBeGreaterThan(80);
    const puellVal = ocFull.metrics.find((m: any) => m.key === 'miner_reserve_btc')?.value;
    expect(puellVal).toBeGreaterThan(0.2);
    expect(puellVal).toBeLessThan(5.0);

    const derivFullRes = await workerDefault.fetch(new Request('https://test/api/v1/derivatives/institutional?mode=live'), env, ctx);
    const derivFull = (await derivFullRes.json()) as any;
    expect(derivFull.liquidations_24h.freshness_status).toBe('live');
    expect(derivFull.liquidations_24h.total_liq_24h_usd).toBeGreaterThan(0);
    expect(derivFull.liquidations_24h.window_hours).toBeCloseTo(1.0, 1);
    expect(derivFull.liquidations_24h.is_partial_window).toBe(true);
    expect(ocFull.history[0].exchange_netflow_btc).toBeLessThan(0);

    const telemRes = await workerDefault.fetch(new Request('https://test/api/v1/telemetry/history'), env, ctx);
    expect(telemRes.status).toBe(200);
    const telemJson = (await telemRes.json()) as any;
    expect(Array.isArray(telemJson.snapshots)).toBe(true);

    const candlesRes = await workerDefault.fetch(new Request('https://test/api/v1/candles/history?days=365'), env, ctx);
    expect(candlesRes.status).toBe(200);
    const candlesJson = (await candlesRes.json()) as any;
    expect(candlesJson.candles.length).toBeGreaterThan(30);

    // Verify D1 SWR edge_json_cache schema & Bitbo public ETF HTML parser
    expect(schemaSql).toContain('CREATE TABLE IF NOT EXISTS edge_json_cache');
    const sampleBitboHtml = `
      <table>
        <tr><th>Date</th><th>IBIT</th><th>FBTC</th><th>GBTC</th><th>Totals</th></tr>
        <tr><td>Nov 17, 2026</td><td>-133.5</td><td>0.0</td><td>-17.9</td><td>-151.4</td></tr>
        <tr><td>Nov 16, 2026</td><td>12.4</td><td>-5.0</td><td>-35.0</td><td>-27.6</td></tr>
      </table>
    `;
    const parsedEtf = parseBitboEtfHtml(sampleBitboHtml, 63500);
    expect(parsedEtf).toHaveLength(2);
    expect(parsedEtf[0].dateIso).toBe('2026-11-17');
    expect(parsedEtf[0].totalMillionsUSD).toBeCloseTo(-151.4, 1);
    expect(parsedEtf[0].perFundMillionsUSD.IBIT).toBeCloseTo(-133.5, 1);
  });

  it('enforces worker security: origin-validated CORS, admin secret on cron/setup, and zero D1 plaintext Binance secret fallback', async () => {
    const prepareSpy = vi.fn(() => ({
      bind: vi.fn().mockReturnThis(),
      all: async () => ({ results: [] }),
      first: async () => ({
        binance_api_key: 'LEAKED_KEY',
        binance_api_secret: 'LEAKED_SECRET',
      }),
      run: async () => ({ meta: { changes: 0 } }),
    }));
    const env = {
      DB: { prepare: prepareSpy } as unknown as D1Database,
      ENVIRONMENT: 'production',
      TELEGRAM_WEBHOOK_SECRET: 'super-secret-admin-token',
      BINANCE_API_KEY: 'ENV_BINANCE_KEY',
      BINANCE_API_SECRET: 'ENV_BINANCE_SECRET',
    } as Env;
    const ctx = {
      waitUntil: vi.fn(),
      passThroughOnException: vi.fn(),
    } as unknown as ExecutionContext;

    // 1. CORS allows trusted production & localhost origins, never wildcard '*'
    const trustedRes = await workerDefault.fetch(
      new Request('https://test/api/health', {
        headers: { Origin: 'https://btc.thunderkill016.workers.dev' },
      }),
      env,
      ctx
    );
    expect(trustedRes.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://btc.thunderkill016.workers.dev'
    );

    const localRes = await workerDefault.fetch(
      new Request('https://test/api/health', {
        headers: { Origin: 'http://localhost:5173' },
      }),
      env,
      ctx
    );
    expect(localRes.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');

    const evilRes = await workerDefault.fetch(
      new Request('https://test/api/health', {
        headers: { Origin: 'https://evil-attacker.example' },
      }),
      env,
      ctx
    );
    expect(evilRes.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://btc.thunderkill016.workers.dev'
    );
    expect(evilRes.headers.get('Access-Control-Allow-Origin')).not.toBe('*');

    // 2. /api/trigger-cron and /api/setup-telegram-commands require X-Admin-Secret
    const unauthCron = await workerDefault.fetch(
      new Request('https://test/api/trigger-cron'),
      env,
      ctx
    );
    expect(unauthCron.status).toBe(401);

    const unauthSetup = await workerDefault.fetch(
      new Request('https://test/api/setup-telegram-commands'),
      env,
      ctx
    );
    expect(unauthSetup.status).toBe(401);

    // 3. /api/binance/portfolio must NOT read D1 plaintext binance_api_secret or env secret without auth
    const unauthBinance = await workerDefault.fetch(
      new Request('https://test/api/binance/portfolio', { method: 'POST', body: '{}' }),
      env,
      ctx
    );
    expect(unauthBinance.status).toBe(401);
    expect(prepareSpy).not.toHaveBeenCalled();
    const unauthJson = (await unauthBinance.json()) as { connected: boolean; authError?: string };
    expect(unauthJson.connected).toBe(false);
    expect(unauthJson.authError).toContain('Zero-Knowledge');
  });

  it('verifies free institutional replacements: Cointime UTXO nowcast, sweep-decayed liquidation heatmap, and causal 30D walk-forward Brier audit', () => {
    // 1. Cointime Economics UTXO Nowcast (Ark/Glassnode exact identity)
    const ct = computeCointimeNowcast({
      spotPriceUsd: 63500,
      tmmUtxoT7Usd: 78896,
      livelinessT1: 0.6212,
      realizedCapT1Usd: 1_070_000_000_000,
      circulatingSupplyT1Btc: 19_950_000,
    });
    expect(ct.trueMarketMeanNowcastUsd).toBeGreaterThan(70000);
    expect(ct.trueMarketMeanNowcastUsd).toBeLessThan(85000);
    expect(ct.avivRatio).toBeGreaterThan(0.7);
    expect(ct.avivRatio).toBeLessThan(0.95);
    expect(ct.impliedThermoCapBillions).toBeGreaterThanOrEqual(60);
    expect(ct.impliedThermoCapBillions).toBeLessThanOrEqual(160);
    const parsedBg = extractLatestBgSeriesPoint([
      [1794787200000, 48536.45],
      [1794873600000, 48532.32],
      [1794960000000, null],
    ], 5000);
    expect(parsedBg?.date).toBe('2026-11-17');
    expect(parsedBg?.value).toBeCloseTo(48532.32, 2);

    // 2. Sweep-decayed Liquidation Heatmap (clears crossed levels, produces Long & Short magnets)
    const mockCandles = Array.from({ length: 72 }, (_, i) => {
      const base = 64000 + Math.sin(i / 6) * 800;
      return {
        ts: Date.now() - (72 - i) * 3600_000,
        open: base - 100,
        high: base + 350,
        low: base - 350,
        close: base + 100,
        volumeBtc: 1200 + (i % 5) * 300,
      };
    });
    const hm = computeEstimatedLiquidationHeatmap(mockCandles, 64000, 18_750_000_000, 'Test 1H');
    expect(hm.is_estimated_model).toBe(true);
    expect(hm.bins).toHaveLength(24);
    expect(hm.total_long_cluster_usd).toBeGreaterThan(0);
    expect(hm.total_short_cluster_usd).toBeGreaterThan(0);
    expect(hm.top_long_magnet).not.toBeNull();
    expect(hm.top_short_magnet).not.toBeNull();
    expect(hm.top_long_magnet!.priceUsd).toBeLessThan(64000);
    expect(hm.top_short_magnet!.priceUsd).toBeGreaterThan(64000);

    // 3. Causal 30D Walk-Forward Brier & 80% CI Coverage Audit (zero-lookahead)
    const mockDaily = Array.from({ length: 180 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
      // Oscillating realistic BTC regime including drawdowns >= 15%
      const close = 90000 * Math.exp(-0.0015 * i + 0.16 * Math.sin(i / 14));
      return { date: d, close };
    });
    const wf = computeCausalWalkForwardBrierAudit(mockDaily, 'Test Daily Series');
    expect(wf.status).toBe('verified_causal_walk_forward');
    expect(wf.isCausalZeroLookahead).toBe(true);
    expect(wf.evaluatedWindows).toBe(120);
    expect(wf.modelBrierScore).toBeGreaterThanOrEqual(0);
    expect(wf.modelBrierScore).toBeLessThanOrEqual(1);
    expect(wf.empiricalCoverage80Pct).toBeGreaterThanOrEqual(0);
    expect(wf.empiricalCoverage80Pct).toBeLessThanOrEqual(100);
  });

  it('verifies forecast_ledger SHA-256 chain integrity beyond 180 days (185 seeded rows -> day 186)', async () => {
    const rows: any[] = [];
    const mockLedgerDb = {
      prepare: (sql: string) => ({
        run: async () => ({}),
        all: async () => {
          if (sql.includes('ORDER BY idx DESC LIMIT 180')) {
            return { results: [...rows].sort((a, b) => b.idx - a.idx).slice(0, 180) };
          }
          if (sql.includes('ORDER BY idx DESC LIMIT 30')) {
            return { results: [...rows].sort((a, b) => b.idx - a.idx).slice(0, 30) };
          }
          return { results: [...rows] };
        },
        bind: (...args: any[]) => ({
          run: async () => {
            if (sql.includes('INSERT OR IGNORE INTO forecast_ledger')) {
              const [
                idx,
                date_utc,
                timestamp_utc,
                model_ver_hash,
                prev_entry_hash,
                entry_hash,
                spot_price,
                dvol,
                confluence_score,
                calibrated_prob_90d,
                brier_skill_score,
                quantiles_30d_json,
                quantiles_90d_json,
                events_json,
                created_at,
              ] = args;
              if (!rows.some((r) => r.date_utc === date_utc)) {
                rows.push({
                  idx,
                  date_utc,
                  timestamp_utc,
                  model_ver_hash,
                  prev_entry_hash,
                  entry_hash,
                  spot_price,
                  dvol,
                  confluence_score,
                  calibrated_prob_90d,
                  brier_skill_score,
                  quantiles_30d_json,
                  quantiles_90d_json,
                  events_json,
                  created_at,
                });
              }
            }
            return {};
          },
        }),
      }),
    };

    // Seed 185 consecutive historical daily entries using fake timers so every hash is genuinely chained
    vi.useFakeTimers();
    try {
      const startMs = Date.UTC(2026, 0, 1, 0, 5, 0);
      for (let d = 0; d < 185; d++) {
        vi.setSystemTime(new Date(startMs + d * 86400_000));
        await syncAndVerifyForecastLedger(mockLedgerDb as any, 65000 + d * 20, 45.0, 72.0, 0.64, undefined, 68358);
      }
      expect(rows).toHaveLength(185);
      const row185 = rows[184];
      expect(row185.idx).toBe(185);

      // Day 186: must chain cleanly onto row 185 (defusing the old ORDER BY idx ASC LIMIT 180 time-bomb)
      vi.setSystemTime(new Date(startMs + 185 * 86400_000));
      const res186 = await syncAndVerifyForecastLedger(
        mockLedgerDb as any,
        63636,
        44.5,
        78.0,
        0.68,
        undefined,
        68358
      );
      expect(rows).toHaveLength(186);
      expect(res186.chainVerified).toBe(true);
      expect(res186.entries[0].index).toBe(186);
      expect(res186.entries[0].prevEntryHash).toBe(row185.entry_hash);
    } finally {
      vi.useRealTimers();
    }
  }, 25000);

  it('preserves verified Cointime UTXO TMM ($78,318) & STH ($75,457) across SSOT selectors without proxy fallback', () => {
    const unified = selectUnifiedMetrics({
      ticker: {
        price: 63692,
        priceVnd: 1672000000,
        p2pUsdtVndRate: 26250,
        officialUsdVndRate: 25704,
        p2pPremiumPercent: 2.12,
        change24h: -1.65,
        high24h: 65000,
        low24h: 63000,
        volume24h: 28000,
        priceDirection: 'down',
        lastUpdated: Date.now(),
      },
      realCyclePoints: [],
      liveCoinMetrics: {
        realizedPrice: 53448,
        mvrv: 1.19,
        priceUsd: 63692,
        trueMarketMeanPrice: 78318,
        sthRealizedPrice: 75457,
        time: '2026-11-18',
      } as any,
      confluenceResult: null,
      realFutures: null,
      derivatives: null,
      macro: null,
      quantMaster: {
        trueMarketMean: 65846,
        masterScore: 78,
        dcaMultiplier: 1.79,
      } as any,
      deribitOptions: null,
      modernForecastSuite: null,
    });

    expect(unified.trueMarketMeanPrice).toBe(78318);
    expect(unified.institutionalInput.trueMarketMeanPrice).toBe(78318);
    expect(unified.sthCostBasis).toBe(75457);
    expect(unified.sthCostBasisIsEstimate).toBe(false);
    expect(unified.realizedPrice).toBe(53448);
    expect(unified.avivRatio).toBeCloseTo(63692 / 78318, 2);
  });

  it('v3.1 Hardening (P0-01, P0-02, P0-05, P0-07): blocks missing Telegram secret header, enforces read-only GET /api/forecast-ledger, persists D1 cooldowns, and bounds socket batches <= 4', async () => {
    const executedSql: string[] = [];
    const cooldownStore = new Map<string, number>();

    const mockDb = {
      prepare(sql: string) {
        executedSql.push(sql);
        const stmt = {
          args: [] as any[],
          bind(...a: any[]) {
            stmt.args = a;
            return stmt;
          },
          async all() {
            return { results: [] };
          },
          async first() {
            if (sql.includes('FROM alert_cooldowns')) {
              const ts = cooldownStore.get(String(stmt.args[0]));
              return ts !== undefined ? { last_sent_at: ts } : null;
            }
            return null;
          },
          async run() {
            if (sql.includes('INSERT INTO alert_cooldowns')) {
              cooldownStore.set(String(stmt.args[0]), Number(stmt.args[1]));
            }
            return { success: true };
          },
        };
        return stmt;
      },
    } as unknown as D1Database;

    const prodEnv = {
      DB: mockDb,
      ENVIRONMENT: 'production',
      TELEGRAM_BOT_TOKEN: 'bot-token',
      TELEGRAM_WEBHOOK_SECRET: 'strict-webhook-secret',
    } as Env;
    const ctx = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext;

    // 1. P0-01: Omitting X-Telegram-Bot-Api-Secret-Token MUST return 401 (no auth bypass!)
    const missingHeaderRes = await workerDefault.fetch(
      new Request('https://test/api/telegram-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: { chat: { id: 999 }, text: '/xoa_vi' } }),
      }),
      prodEnv,
      ctx
    );
    expect(missingHeaderRes.status).toBe(401);

    // 2. P0-02: GET /api/forecast-ledger?spot=999999 MUST be read-only (zero INSERT INTO forecast_ledger!)
    const prevSqlCount = executedSql.length;
    const ledgerGetRes = await workerDefault.fetch(
      new Request('https://test/api/forecast-ledger?spot=999999&dvol=199&score=100'),
      { ...prodEnv, ENVIRONMENT: 'test' } as Env,
      ctx
    );
    expect(ledgerGetRes.status).toBe(200);
    const ledgerSqls = executedSql.slice(prevSqlCount);
    expect(ledgerSqls.some((q) => q.includes('INSERT OR IGNORE INTO forecast_ledger'))).toBe(false);

    // 3. P0-05: Persistent D1 alert cooldown blocks repeat alert within window
    const firstAllowed = await claimD1AlertCooldown(mockDb, 'BEAR_TRAP:global', 12 * 3600_000, 62000);
    const repeatBlocked = await claimD1AlertCooldown(mockDb, 'BEAR_TRAP:global', 12 * 3600_000, 61900);
    expect(firstAllowed).toBe(true);
    expect(repeatBlocked).toBe(false);

    // 4. P0-07: runInBatches strictly bounds concurrent sockets <= 4
    let active = 0;
    let peakActive = 0;
    const tasks = Array.from({ length: 14 }, (_, idx) => async () => {
      active++;
      if (active > peakActive) peakActive = active;
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return idx;
    });
    const out = await runInBatches(tasks, 4);
    expect(out).toHaveLength(14);
    expect(peakActive).toBeLessThanOrEqual(4);
  });

  it('v3.2 PiT Feature Store, Deribit 30D CM 25D Skew, Nearest-Expiry Max Pain, Data Quality Events & Dynamic Cycle ATH', async () => {
    // 1. Deribit 30D Constant-Maturity 25D Skew isolates 30D tenor from 1D & 365D noise
    const refNowMs = Date.UTC(2026, 10, 19, 8, 0, 0); // 2026-11-19
    const books = [
      // 1-day expiry noise (20NOV26) — huge skew/OI far away must NOT pollute 30D CM skew or 30D major expiry Max Pain
      { instrument_name: 'BTC-20NOV26-60000-P', open_interest: 50, volume: 10, mark_iv: 140, underlying_price: 65000 },
      { instrument_name: 'BTC-20NOV26-70000-C', open_interest: 50, volume: 10, mark_iv: 40, underlying_price: 65000 },
      // 30-day major expiry (18DEC26, 29 DTE) — genuine 25D Put IV=58%, 25D Call IV=52% => +6.0% skew; Max Pain = $65,000
      { instrument_name: 'BTC-18DEC26-60000-P', open_interest: 800, volume: 100, mark_iv: 58, underlying_price: 65000 },
      { instrument_name: 'BTC-18DEC26-65000-P', open_interest: 1200, volume: 150, mark_iv: 54, underlying_price: 65000 },
      { instrument_name: 'BTC-18DEC26-65000-C', open_interest: 1200, volume: 150, mark_iv: 54, underlying_price: 65000 },
      { instrument_name: 'BTC-18DEC26-70000-C', open_interest: 800, volume: 100, mark_iv: 52, underlying_price: 65000 },
      // 1-year expiry (25DEC27, 401 DTE) — huge OI at $120k must NOT pull nearest-expiry Max Pain to $120k!
      { instrument_name: 'BTC-25DEC27-120000-C', open_interest: 9000, volume: 20, mark_iv: 70, underlying_price: 65000 },
    ];
    const parsed = parseDeribitOptionBooks(books, 65000, 54, refNowMs);
    expect(parsed.skewTenorLabel).toBe('30D_CM_25D');
    expect(parsed.putCall25DeltaSkewPct).toBeCloseTo(6.0, 1);
    expect(parsed.nearestExpiryLabel).toBe('18DEC26');
    expect(parsed.maxPainStrikeUsd).toBe(65000);

    // 2. Dynamic Cycle ATH detector rolls forward automatically into future cycles (defuses 2025-10-06 time-bomb)
    const futureNowMs = Date.UTC(2029, 6, 1);
    const futureBars = Array.from({ length: 60 }, (_, idx) => {
      const ts = Date.UTC(2028, 10, 1) + idx * 86400_000;
      return {
        openTime: ts,
        high: idx === 40 ? 245000 : 180000,
        close: idx === 40 ? 240000 : 178000,
      };
    });
    const detectedPeakMs = detectDynamicCyclePeakMs(futureBars, futureNowMs);
    expect(detectedPeakMs).toBe(Date.UTC(2028, 10, 1) + 40 * 86400_000);

    // 3. D1 PiT Feature Store upsert/read & deduplicated Data Quality Event logging
    const pitRows = new Map<string, any>();
    const dqEvents: any[] = [];
    const cooldowns = new Map<string, number>();
    const mockDb = {
      prepare(sql: string) {
        const stmt = {
          args: [] as any[],
          bind(...a: any[]) {
            stmt.args = a;
            return stmt;
          },
          async all() {
            if (sql.includes('FROM pit_feature_snapshots')) {
              return { results: Array.from(pitRows.values()) };
            }
            return { results: [] };
          },
          async first() {
            if (sql.includes('FROM alert_cooldowns')) {
              const ts = cooldowns.get(String(stmt.args[0]));
              return ts !== undefined ? { last_sent_at: ts } : null;
            }
            return null;
          },
          async run() {
            if (sql.includes('INSERT INTO pit_feature_snapshots')) {
              const key = `${stmt.args[0]}:${stmt.args[2]}`;
              pitRows.set(key, {
                feature_date: stmt.args[0],
                available_at_utc: stmt.args[1],
                domain: stmt.args[2],
                payload_json: stmt.args[3],
                provenance: stmt.args[4],
                created_at: stmt.args[5],
              });
            } else if (sql.includes('INSERT INTO alert_cooldowns')) {
              cooldowns.set(String(stmt.args[0]), Number(stmt.args[1]));
            } else if (sql.includes('INSERT INTO data_quality_events')) {
              dqEvents.push({
                source_name: stmt.args[0],
                check_name: stmt.args[1],
                severity: stmt.args[2],
                message: stmt.args[3],
                observed_at: stmt.args[4],
              });
            }
            return { success: true };
          },
        };
        return stmt;
      },
    } as unknown as D1Database;

    await upsertD1PitFeatureSnapshot(mockDb, {
      featureDate: '2026-11-19',
      availableAtUtc: '2026-11-19T11:00:00Z',
      domain: 'LIQUIDATION',
      provenance: 'LIVE',
      payload: { longMagnetPriceUsd: 61875, liqAsymmetry: 0.24 },
    });
    const stored = await readD1PitFeatureSnapshots(mockDb, 30);
    expect(stored).toHaveLength(1);
    expect(stored[0].domain).toBe('LIQUIDATION');
    expect(stored[0].payload.longMagnetPriceUsd).toBe(61875);

    // Deduplicated Data Quality Event logging (second identical event within 1h is suppressed)
    await recordD1DataQualityEvent(mockDb, {
      sourceName: 'cross_exchange_consistency',
      checkName: 'spot_spread',
      severity: 'ok',
      message: 'Spread verified at 0.12%',
    });
    await recordD1DataQualityEvent(mockDb, {
      sourceName: 'cross_exchange_consistency',
      checkName: 'spot_spread',
      severity: 'ok',
      message: 'Spread verified at 0.12%',
    });
    expect(dqEvents).toHaveLength(1);
  });

  it('v5.0.0: evaluates Limit Tier 2/3 trigger sniper, renders Bitcoin Block OG SVG card, and enforces Zero-Knowledge /vilanh cold wallet rules', async () => {
    // 1. Limit Tier 2/3 Touch Sniper trigger precision
    const anchor = {
      dateUtc: '2026-11-20',
      openSpotUsd: 62000,
      tier2LimitUsd: 59500,
      tier3LimitUsd: 55600,
      tier2Weight: 0.3,
      tier3Weight: 0.2,
      tier2Rationale: 'LONG_LIQUIDATION_MAGNET_CAPTURE',
      tier3Rationale: 'DEEP_ONCHAIN_REALIZED_FLOOR_BID',
      valuationMultiplier: 1.85,
      headwindIndex: 0.42,
      longMagnetUsd: 59500,
      anchoredAtUtc: '2026-11-20T00:05:00Z',
    };
    expect(evaluateLimitTierTrigger(61500, anchor)).toBeNull();
    expect(evaluateLimitTierTrigger(59700, anchor)).toBe('TIER2_LIQUIDATION'); // within +0.5% fill band
    expect(evaluateLimitTierTrigger(59200, anchor)).toBe('TIER2_LIQUIDATION');
    expect(evaluateLimitTierTrigger(55800, anchor)).toBe('TIER3_FLOOR'); // Tier 3 takes priority over Tier 2
    expect(evaluateLimitTierTrigger(54000, anchor)).toBe('TIER3_FLOOR');

    // 2. Dynamic Proof-of-Forecast OG SVG renderer (Bitcoin Block #976,596 stamp + XML escaping)
    const svgVi = renderOgCardSvg(
      {
        spotUsd: 61450,
        change24hPct: -1.85,
        score: 79.4,
        dcaMultiplier: 1.85,
        zoneVi: 'Tích Sản Giá Tốt & Rẻ <MVRV>',
        zoneEn: 'Value Accumulation Zone',
        mvrv: 1.15,
        sma200wUsd: 58900,
        realizedPriceUsd: 53400,
        trueMarketMeanUsd: 78100,
        markovLabelVi: 'Tích Lũy / Hoảng Loạn Đáy',
        markovLabelEn: 'Capitulation Accumulation',
        markovProbPct: 65.0,
        ouP10Usd: 49500,
        ouP50Usd: 70586,
        ouP90Usd: 98200,
        ledgerCount: 8,
        ledgerChainVerified: true,
        merkleRoot: 'd3de0fab1234567890abcdef1234567890abcdef1234567890abcdef12345678',
        otsStatus: 'BITCOIN_BLOCK_CONFIRMED',
        bitcoinBlockHeight: 976596,
        bitcoinBlockTimeUtc: '2026-11-19T14:22:00Z',
        asOfUtc: '2026-11-20T09:00:00Z',
      },
      'vi',
      'dark'
    );
    expect(svgVi).toContain('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"');
    expect(svgVi).toContain('#976,596');
    expect(svgVi).toContain('$61,450');
    expect(svgVi).toContain('DCA 1.85x');
    expect(svgVi).toContain('d3de0fab123456');
    expect(svgVi).toContain('&amp; Rẻ &lt;MVRV&gt;'); // XML-escaped safely

    // 3. Schema & Router checks for v5.0.0 user_watch_wallets & /api/v1/og-card
    expect(schemaSql).toContain('CREATE TABLE IF NOT EXISTS user_watch_wallets');
    expect(workerRouterSrc).toContain('/api/v1/og-card');
    expect(cronPipelinesSrc).toContain('evaluateLimitTierTrigger');

    // 4. /vilanh Zero-Knowledge xpub rejection & GET /api/v1/og-card route test
    const wallets: any[] = [];
    const mockDb = {
      prepare(sql: string) {
        const stmt = {
          args: [] as any[],
          bind(...a: any[]) {
            stmt.args = a;
            return stmt;
          },
          async all() {
            if (sql.includes('FROM user_watch_wallets')) {
              return { results: wallets.filter((w) => w.telegram_chat_id === stmt.args[0]) };
            }
            return { results: [] };
          },
          async first() {
            if (sql.includes('FROM edge_json_cache') && stmt.args[0] === 'terminal_state_v4') {
              return {
                updated_at: Date.now(),
                payload_json: JSON.stringify({
                  updatedAt: Date.now(),
                  live: { price: 61500, priceChange24h: -1.5 },
                  quant: {
                    confluenceScoreExact: 78.2,
                    recommendedMultiplier: 1.85,
                    zoneVi: 'Tích Sản',
                    zone: 'Accumulation',
                    mvrv: 1.15,
                    sma200w: 58900,
                    realizedPrice: 53400,
                    trueMarketMean: 78100,
                    institutional: {
                      regimeResult: { labelVi: 'Tích Lũy', labelEn: 'Accumulation', probabilityPct: 64 },
                      cone90d: { p10: 50000, p50: 71000, p90: 99000 },
                    },
                  },
                }),
              };
            }
            if (sql.includes('FROM ots_anchors')) {
              return {
                merkle_root: 'd3de0fab1234567890abcdef1234567890abcdef1234567890abcdef12345678',
                anchored_date_utc: '2026-11-19',
                leaf_count: 8,
                calendar_url: 'https://a.pool.opentimestamps.org',
                ots_proof_b64: '',
                status: 'BITCOIN_BLOCK_CONFIRMED',
                created_at: Date.now(),
                bitcoin_block_height: 976596,
                bitcoin_block_time_utc: '2026-11-19T14:22:00Z',
              };
            }
            return null;
          },
          async run() {
            if (sql.includes('DELETE FROM user_watch_wallets')) {
              const before = wallets.length;
              wallets.length = 0;
              return { success: true, meta: { changes: before } };
            }
            return { success: true, meta: { changes: 1 } };
          },
        };
        return stmt;
      },
    } as unknown as D1Database;

    const testEnv = { DB: mockDb, ENVIRONMENT: 'test' } as Env;
    const ctx = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext;

    // xpub MUST be blocked with privacy message
    const xpubReply = await handleColdWalletCommand(
      testEnv,
      '12345',
      'xpub6CUGRUonZSQ4TWtTMmzXdrXDtypWKiKrhko4egpiMZbpiaQL2jkwSB1icqYh2cfDfVxdx4df189oLKnC5fSwqPfgyP3hooxujYzAu3fDVmz Ledger',
      'vi'
    );
    expect(xpubReply).toContain('TỪ CHỐI XPUB');

    // GET /api/v1/og-card returns valid SVG + Bitcoin Block header
    const ogRes = await workerDefault.fetch(
      new Request('https://test/api/v1/og-card?lang=vi'),
      testEnv,
      ctx
    );
    expect(ogRes.status).toBe(200);
    expect(ogRes.headers.get('Content-Type')).toContain('image/svg+xml');
    expect(ogRes.headers.get('Content-Security-Policy')).toContain('sandbox');
    expect(ogRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(ogRes.headers.get('X-Bitcoin-Block-Height')).toBe('976596');
    const ogBody = await ogRes.text();
    expect(ogBody).toContain('#976,596');
    expect(ogBody).toContain('$61,500');
  });

  it('prunes stale D1 rate_limits, cooldowns, data_quality_events & cold_addr cache rows safely', async () => {
    const executedSql: Array<{ sql: string; args: any[] }> = [];
    const mockDb = {
      prepare(sql: string) {
        return {
          bind(...args: any[]) {
            return {
              async run() {
                executedSql.push({ sql, args });
                return { success: true, meta: { changes: 1 } };
              },
            };
          },
        };
      },
    } as unknown as D1Database;

    const nowMs = Date.UTC(2026, 10, 22, 0, 5, 0);
    await pruneStaleD1MaintenanceRows(mockDb, nowMs);

    expect(executedSql.length).toBe(8);
    expect(executedSql[0].sql).toContain('DELETE FROM edge_rate_limits');
    expect(executedSql[0].args[0]).toBe(nowMs - 24 * 3600_000);
    expect(executedSql[1].sql).toContain('DELETE FROM alert_cooldowns');
    expect(executedSql[1].args[0]).toBe(nowMs - 7 * 86400_000);
    expect(executedSql[2].sql).toContain('DELETE FROM data_quality_events');
    expect(executedSql[2].args[0]).toBe(nowMs - 30 * 86400_000);
    expect(executedSql[3].sql).toContain('DELETE FROM edge_json_cache');
    expect(executedSql[3].args[0]).toBe(nowMs - 7 * 86400_000);
    expect(executedSql[4].sql).toContain('DELETE FROM news_delivery_v1');
    expect(executedSql[4].args[0]).toBe(nowMs - 7 * 86400_000);
    expect(executedSql[5].sql).toContain('DELETE FROM news_archive_v1');
    expect(executedSql[5].args[0]).toBe(nowMs - 2 * 86400_000);
    expect(executedSql[6].sql).toContain("cron_usage_v1:error:%:%");
    expect(executedSql[6].args[0]).toBe(nowMs - 24 * 3600_000);
    expect(executedSql[7].sql).toContain('DELETE FROM telegram_link_tokens');
    expect(executedSql[7].args[0]).toBe(nowMs);
  });

  it('enforces v5.1.2 security guards: UID-locked alerts IDOR block, proxy query sanitization, prod secret fail-closed & safe RSS URLs', async () => {
    expect(isSafeRssArticleUrl('https://cointelegraph.com/news/btc-etf')).toBe(true);
    expect(isSafeRssArticleUrl('https://bitcoinmagazine.com/markets/btc')).toBe(true);
    expect(isSafeRssArticleUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeRssArticleUrl('http://evil.example/phish')).toBe(false);

    const mockDb = {
      prepare(sql: string) {
        return {
          bind() {
            return {
              async first() {
                if (sql.includes('INTO edge_rate_limits')) {
                  return { window_start_ms: Date.now(), hit_count: 1 };
                }
                if (sql.includes('FROM alert_subscribers')) {
                  return {
                    telegram_chat_id: '999001',
                    min_confluence_score: 75,
                    max_mempool_fee: 10,
                    exchange_uid: 'UID_LOCKED_123',
                    alert_limit_tier: 1,
                    alert_bear_trap: 1,
                    alert_daily_briefing: 0,
                    alert_fee_sniper: 0,
                    alert_cycle_exit: 0,
                    last_fee_above_threshold: 1,
                    created_at: Date.now(),
                  };
                }
                return null;
              },
              async run() {
                return { success: true, meta: { changes: 1 } };
              },
              async all() {
                return { results: [] };
              },
            };
          },
          async run() {
            return { success: true, meta: { changes: 1 } };
          },
        };
      },
    } as unknown as D1Database;

    const prodEnv = { DB: mockDb, ENVIRONMENT: 'production' } as Env;
    const ctx = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext;

    // 1. Rejects unauthenticated /api/alerts/subscribe with 401 (chat-owner token required before UID lock)
    const idorRes = await workerDefault.fetch(
      new Request('https://test/api/alerts/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatId: '999001', minConfluenceScore: 50, exchangeUid: 'WRONG_UID' }),
      }),
      prodEnv,
      ctx
    );
    expect(idorRes.status).toBe(401);

    // 2. Rejects plaintext apiSecret in production Zero-Knowledge mode
    const plainSecretRes = await workerDefault.fetch(
      new Request('https://test/api/binance/portfolio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: 'testKey123456789012', apiSecret: 'plaintext_secret' }),
      }),
      prodEnv,
      ctx
    );
    expect(plainSecretRes.status).toBe(403);

    // 3. Rejects malformed API key / query / unsigned call on /api/binance/proxy
    const badProxyRes = await workerDefault.fetch(
      new Request('https://test/api/binance/proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: '/api/v3/account',
          apiKey: 'ValidKey1234567890',
          query: 'timestamp=12345&evil=http://attacker',
          method: 'GET',
        }),
      }),
      prodEnv,
      ctx
    );
    expect(badProxyRes.status).toBe(400);

    // 4. Telegram webhook fails closed in production when TELEGRAM_WEBHOOK_SECRET is absent
    const webhookRes = await workerDefault.fetch(
      new Request('https://test/api/telegram-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ update_id: 1 }),
      }),
      prodEnv,
      ctx
    );
    expect(webhookRes.status).toBe(401);

    // 5. Rejects malformed Merkle Root hex on /api/v1/verify/ots and sets nosniff on JSON responses
    const badOtsRes = await workerDefault.fetch(
      new Request('https://test/api/v1/verify/ots?root=../../etc/passwd'),
      prodEnv,
      ctx
    );
    expect(badOtsRes.status).toBe(400);
    expect(badOtsRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('computes authentic Coinbase Premium 168H alignment, Stablecoin SSR & serves /api/v1/onchain/flows (v5.2)', async () => {
    const cbMap = new Map<number, number>();
    const glMap = new Map<number, number>();
    const baseHr = 1763856000; // aligned UTC hour
    for (let i = 0; i < 48; i++) {
      const hr = baseHr + i * 3600;
      glMap.set(hr, 64000 + i * 10);
      cbMap.set(hr, (64000 + i * 10) * 1.0008); // +0.08% US institutional bid premium
    }

    const prem = computeCoinbasePremiumSeries(cbMap, glMap, 'coinbase_vs_binance_vision', 'Binance Spot');
    expect(prem.hourly168).toHaveLength(48);
    expect(prem.currentPct).toBeCloseTo(0.08, 2);
    expect(prem.avg24hPct).toBeCloseTo(0.08, 2);
    expect(prem.positiveHours24h).toBe(24);
    expect(prem.regime).toBe('US_INSTITUTIONAL_BID');

    const ssrRes = computeStablecoinSsrSummary(
      {
        totalSupplyBillionsUsd: 245.5,
        change7dPct: 0.9,
        change30dPct: 3.4,
        change90dPct: 11.2,
        observedDateUtc: '2026-11-23',
        regime: 'EXPANSION',
        source: 'defillama_live',
        fetchedAtUtc: new Date().toISOString(),
        history180d: [
          { date: '2026-06-01', billionsUsd: 220.0 },
          { date: '2026-11-23', billionsUsd: 245.5 },
        ],
      },
      63000
    );
    expect(ssrRes.btcMarketCapBillionsUsd).toBeCloseTo((63000 * 19_960_000) / 1e9, 0);
    expect(ssrRes.ssr).toBeCloseTo(ssrRes.btcMarketCapBillionsUsd / 245.5, 2);
    expect(ssrRes.dryPowderVerdict).toBe('HIGH_DRY_POWDER');
    expect(ssrRes.history180d).toHaveLength(2);
  });

  it('computes zero-lookahead live T+7D/T+30D/T+90D track record & Bear-Trap settlements without mutating SHA-256 ledger (v5.3)', () => {
    const mkEntry = (index: number, dateUtc: string, price: number, score: number): EdgeForecastLedgerEntry => ({
      index,
      dateUtc,
      timestampUtc: `${dateUtc}T00:05:00.000Z`,
      modelVerHash: 'v4.2-student-t-conformal-sha256',
      prevEntryHash: '0'.repeat(64),
      entryHash: String(index).padStart(64, 'a'),
      currentPrice: price,
      dvol: 50,
      confluenceScore: score,
      calibratedProb90D: 0.72,
      brierSkillScore: 0,
      quantiles30D: {
        p5: Math.round(price * 0.78),
        p15: Math.round(price * 0.86),
        p50: price,
        p85: Math.round(price * 1.16),
        p95: Math.round(price * 1.28),
      },
      quantiles90D: {
        p5: Math.round(price * 0.65),
        p15: Math.round(price * 0.78),
        p50: price,
        p85: Math.round(price * 1.3),
        p95: Math.round(price * 1.52),
      },
      events: {
        pCloseBelow200w30D: 0.15,
        pDrawdownOver15Pct30D: 0.12,
        pReturnOver20Pct90D: 0.4,
      },
    });

    // Scenario A: Early ledger (15 days elapsed: T+7D matured, T+30D strictly pending)
    const earlyEntries = [
      mkEntry(1, '2026-11-09', 60000, 84),
      mkEntry(2, '2026-11-16', 63000, 72),
      mkEntry(3, '2026-11-24', 64200, 58),
    ];
    const earlyResult = computeLiveTrackRecord({
      entriesAsc: earlyEntries,
      dailyMetrics: [
        { date: '2026-11-09', close_price: 60000 },
        { date: '2026-11-16', close_price: 63000 },
        { date: '2026-11-23', close_price: 64500 },
        { date: '2026-11-24', close_price: 64200 },
      ],
      shockEvents: [
        {
          id: 9,
          timestamp: Date.UTC(2026, 10, 10, 4, 0, 0),
          category: 'ONCHAIN',
          headline: 'Negative funding flush -3.8%',
          btc_price_at_event: 59000,
          pct_change_1h: -3.8,
          is_bear_trap: 1,
        },
      ],
      liveSpotUsd: 64200,
      todayUtc: '2026-11-24',
    });

    expect(earlyResult.settlementPolicy).toBe('read_only_non_mutating_sha256_preserved');
    expect(earlyResult.summary.totalSealedEntries).toBe(3);
    expect(earlyResult.summary.settled7dCount).toBe(2);
    expect(earlyResult.summary.settled30dCount).toBe(0);
    expect(earlyResult.summary.next30dSettlementDateUtc).toBe('2026-12-09');
    expect(earlyResult.summary.daysUntilNext30dSettlement).toBe(15);
    expect(earlyResult.summary.mtmInP15P85Pct).toBe(100);
    // Row #1 (2026-11-09 -> 2026-11-16): 60000 -> 63000 = +5.0%
    const row1 = earlyResult.rows.find((r) => r.index === 1)!;
    expect(row1.return7dPct).toBeCloseTo(5.0, 2);
    expect(row1.return30dPct).toBeNull();
    expect(row1.in30dP15P85At7d).toBeNull();
    expect(earlyResult.summary.hitRate7dInP5P95Pct).toBeNull();
    // Bear-trap settled on 2026-11-17 (falls forward +0..3d? wait: 2026-11-10 + 7d = 2026-11-17, no close within +3d -> null, MTM positive)
    expect(earlyResult.bearTrapEvents).toHaveLength(1);
    expect(earlyResult.bearTrapEvents[0].mtmReturnPct).toBeCloseTo(((64200 - 59000) / 59000) * 100, 1);

    const strongBuy = earlyResult.signalPerformance.find((t) => t.tierId === 'STRONG_BUY')!;
    expect(strongBuy.totalSignals).toBe(1);
    expect(strongBuy.avgReturn7dPct).toBeCloseTo(5.0, 2);
    expect(strongBuy.winRate7dPct).toBe(100);

    // Scenario B: Matured T+30D & T+90D settlement verification
    const matureResult = computeLiveTrackRecord({
      entriesAsc: [mkEntry(1, '2026-08-01', 60000, 82)],
      dailyMetrics: [
        { date: '2026-08-01', close_price: 60000 },
        { date: '2026-08-08', close_price: 62400 },
        { date: '2026-08-31', close_price: 66000 },
        { date: '2026-10-30', close_price: 75000 },
      ],
      liveSpotUsd: 76000,
      todayUtc: '2026-11-01',
    });

    expect(matureResult.summary.settled7dCount).toBe(1);
    expect(matureResult.summary.settled30dCount).toBe(1);
    expect(matureResult.summary.settled90dCount).toBe(1);
    expect(matureResult.summary.avgReturn30dPct).toBeCloseTo(10.0, 2);
    expect(matureResult.summary.avgReturn90dPct).toBeCloseTo(25.0, 2);
    expect(matureResult.summary.hitRate30dInP15P85Pct).toBeNull();
    expect(matureResult.summary.hitRate90dInP15P85Pct).toBeNull();
    expect(matureResult.summary.mtmEvaluatedCount).toBe(0);
    expect(matureResult.summary.mtmInP15P85Pct).toBeNull();
  });

  it('extracts live Fed H.4.1 Net Liquidity (WALCL - TGA - RRP), Bank Reserves, H.15 Yield Curve & CBOE VIX (v5.4)', async () => {
    const h41Sample = [
      '"Series Description","Assets","Reserves","TGA","RRP"',
      '"Time Period","RESPPMA_N.WW","RESPPLLDD_N.WW","RESPPLLDT_N.WW","RESPPLLR_N.WW"',
      '2026-10-21,6753604,2969522,945153,334083',
      '2026-10-28,6745635,2895236,1015632,325837',
      '2026-11-04,6748145,2962804,936248,334503',
      '2026-11-11,6758867,2969977,912134,336253',
      '2026-11-18,6762000,2981000,880764,330000',
    ].join('\n');

    const h15Sample = [
      '"Time Period","RIFLGFCM03_N.B","RIFLGFCY02_N.B","RIFLGFCY10_N.B"',
      '2026-11-18,4.34,4.80,5.07',
      '2026-11-19,4.34,4.76,5.04',
    ].join('\n');

    const h6Sample = [
      '"Time Period","M2.M"',
      '2025-09,22149.2',
      '2026-09,23413.9',
    ].join('\n');

    const h10Sample = [
      '"Time Period","JRXWTFB_N.B"',
      '2026-11-19,123.6',
    ].join('\n');

    const vixCsvSample = [
      'DATE,OPEN,HIGH,LOW,CLOSE',
      '11/19/2026,22.060000,29.130000,21.840000,28.440000',
      '11/20/2026,28.630000,40.030000,26.940000,35.890000',
      '11/23/2026,31.380000,35.080000,15.390000,26.620000',
    ].join('\n');

    const assetsCol = parseFedBoardDdpColumn(h41Sample, 'RESPPMA_N.WW');
    const tgaCol = parseFedBoardDdpColumn(h41Sample, 'RESPPLLDT_N.WW');
    const rrpCol = parseFedBoardDdpColumn(h41Sample, 'RESPPLLR_N.WW');
    const reservesCol = parseFedBoardDdpColumn(h41Sample, 'RESPPLLDD_N.WW');
    expect(assetsCol).toHaveLength(5);
    // 2026-11-11 check: 6758867 - 912134 - 336253 = 5510480 millions ($5.510T)
    expect(assetsCol[3].value - tgaCol[3].value - rrpCol[3].value).toBe(5510480);
    expect(reservesCol[4].value).toBe(2981000);

    const twoYr = parseFedBoardDdpColumn(h15Sample, 'RIFLGFCY02_N.B');
    const tenYr = parseFedBoardDdpColumn(h15Sample, 'RIFLGFCY10_N.B');
    expect(Math.round((tenYr[1].value - twoYr[1].value) * 100)).toBe(28);

    const parsedVix = parseCboeVixCsv(vixCsvSample);
    expect(parsedVix).toHaveLength(3);
    expect(parsedVix[2]).toEqual({ date: '2026-11-23', value: 26.62 });

    expect(
      classifyMacroStressRegime({
        vixIndex: 26.62,
        hyCreditSpreadPct: null,
        us10yYieldPct: 5.04,
        dxy30dChangePct: 1.2,
        fedNetLiquidity4wRocPct: 1.5,
        usM2YoYPct: 5.7,
      })
    ).toBe('RISK_OFF_SHOCK');
    expect(
      classifyMacroStressRegime({
        vixIndex: 15.0,
        hyCreditSpreadPct: 3.1,
        us10yYieldPct: 4.1,
        dxy30dChangePct: -0.5,
        fedNetLiquidity4wRocPct: 1.2,
        usM2YoYPct: 5.5,
      })
    ).toBe('LIQUIDITY_TAILWIND');

    const treasurySample = [
      'Date,"1 Mo","3 Mo","2 Yr","10 Yr"',
      '11/23/2026,4.20,4.37,4.63,4.92',
      '11/20/2026,4.19,4.32,4.63,4.92',
    ].join('\n');
    const parsedCurve = parseUsTreasuryYieldCurveCsv(treasurySample);
    expect(parsedCurve.dgs2).toHaveLength(2);
    expect(parsedCurve.dgs10[1]).toEqual({ date: '2026-11-23', value: 4.92 });
    expect(Math.round((parsedCurve.dgs10[1].value - parsedCurve.dgs2[1].value) * 100)).toBe(29);

    // 1) When true domestic ON RRP (RRPONTSYD / NY Fed) is unavailable, NEVER substitute H.4.1 RESPPLLR_N.WW (330B)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.includes('rel=H41')) return new Response(h41Sample, { status: 200 });
        if (u.includes('rel=H15')) return new Response(h15Sample, { status: 200 });
        if (u.includes('rel=H6')) return new Response(h6Sample, { status: 200 });
        if (u.includes('rel=H10')) return new Response(h10Sample, { status: 200 });
        if (u.includes('daily-treasury-rates.csv')) return new Response(treasurySample, { status: 200 });
        if (u.includes('VIX_History.csv')) return new Response(vixCsvSample, { status: 200 });
        return new Response('', { status: 404 });
      })
    );

    const macroNoRrp = await fetchLiveFredMacroSeries();
    expect(macroNoRrp.source).toBe('fed_board_live_ddp');
    expect(macroNoRrp.fedNetLiquiditySource).toBe('unavailable');
    expect(macroNoRrp.fedRrpBillions).toBeNull();
    expect(macroNoRrp.fedNetLiquidityTrillions).toBeNull();

    // 2) When NY Fed domestic ON RRP API provides true ON RRP (e.g. $10.0B), use it cleanly (never RESPPLLR_N.WW 330B)
    const nyFedSample = JSON.stringify({
      repo: {
        operations: [
          { operationDate: '2026-10-21', operationType: 'Reverse Repo', totalAmtAccepted: 10_000_000_000 },
          { operationDate: '2026-11-18', operationType: 'Reverse Repo', totalAmtAccepted: 10_000_000_000 },
        ],
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.includes('rel=H41')) return new Response(h41Sample, { status: 200 });
        if (u.includes('rel=H15')) return new Response(h15Sample, { status: 200 });
        if (u.includes('rel=H6')) return new Response(h6Sample, { status: 200 });
        if (u.includes('rel=H10')) return new Response(h10Sample, { status: 200 });
        if (u.includes('daily-treasury-rates.csv')) return new Response(treasurySample, { status: 200 });
        if (u.includes('VIX_History.csv')) return new Response(vixCsvSample, { status: 200 });
        if (u.includes('markets.newyorkfed.org/api/rp/reverserepo')) return new Response(nyFedSample, { status: 200 });
        return new Response('', { status: 404 });
      })
    );

    const macro = await fetchLiveFredMacroSeries();
    expect(macro.source).toBe('fed_board_live_ddp');
    expect(macro.fedNetLiquiditySource).toBe('fed_h41_live');
    expect(macro.fedTgaBillions).toBeCloseTo(880.8, 1);
    expect(macro.fedRrpBillions).toBeCloseTo(10.0, 1);
    expect(macro.fedBankReservesTrillions).toBeCloseTo(2.981, 3);
    // Latest 2026-11-18: (6762 - 880.764 - 10) / 1000 = 5.871
    expect(macro.fedNetLiquidityTrillions).toBeCloseTo(5.871, 3);
    expect(macro.netLiquidityHistory52W).toHaveLength(5);
    expect(macro.us2yYieldPct).toBeCloseTo(4.63, 2);
    expect(macro.us3mYieldPct).toBeCloseTo(4.37, 2);
    expect(macro.yieldCurve10y2yBps).toBe(29);
    expect(macro.yieldCurve10y3mBps).toBe(55);
    expect(macro.vixIndex).toBeCloseTo(26.62, 2);
    expect(macro.vixHistory90D).toHaveLength(3);
    expect(macro.macroStressRegime).toBe('RISK_OFF_SHOCK');
  });

  it('enforces v5.5 US Spot Premium Kraken/Bitstamp fallbacks & VIX/Fed Net Liq Exogenous Stress Gate parity', () => {
    const baseHr = 1763856000;
    const krakenPayload = {
      error: [],
      result: {
        XXBTZUSD: Array.from({ length: 24 }, (_, i) => [
          baseHr + i * 3600,
          '64000',
          '64100',
          '63900',
          String(64050 + i * 10),
        ]),
        last: baseHr + 24 * 3600,
      },
    };
    const krakenMap = parseKrakenHourlyOhlc(krakenPayload);
    expect(krakenMap.size).toBe(24);
    expect(krakenMap.get(baseHr)).toBeCloseTo(64050, 1);

    const bitstampPayload = {
      data: {
        ohlc: Array.from({ length: 24 }, (_, i) => ({
          timestamp: String(baseHr + i * 3600),
          close: String(64060 + i * 10),
        })),
      },
    };
    const bitstampMap = parseBitstampHourlyOhlc(bitstampPayload);
    expect(bitstampMap.size).toBe(24);

    const bitgetPayload = {
      code: '00000',
      data: Array.from({ length: 24 }, (_, i) => [
        String((baseHr + i * 3600) * 1000),
        '64000',
        '64100',
        '63900',
        String(64000 + i * 10),
      ]),
    };
    const bitgetMap = parseBitgetHourlyCandles(bitgetPayload);
    expect(bitgetMap.size).toBe(24);
    expect(bitgetMap.get(baseHr)).toBeCloseTo(64000, 1);

    const gatePayload = Array.from({ length: 24 }, (_, i) => [
      String(baseHr + i * 3600),
      '1000000',
      String(64010 + i * 10),
      '64100',
      '63900',
      '64000',
      '15.5',
      'true',
    ]);
    const gateMap = parseGateHourlyCandles(gatePayload);
    expect(gateMap.size).toBe(24);
    expect(gateMap.get(baseHr)).toBeCloseTo(64010, 1);

    const kucoinPayload = {
      code: '200000',
      data: Array.from({ length: 24 }, (_, i) => [
        String(baseHr + i * 3600),
        '64000',
        String(64020 + i * 10),
        '64100',
        '63900',
        '100',
        '6400000',
      ]),
    };
    const kucoinMap = parseKucoinHourlyCandles(kucoinPayload);
    expect(kucoinMap.size).toBe(24);
    expect(kucoinMap.get(baseHr)).toBeCloseTo(64020, 1);

    const krakenPremium = computeCoinbasePremiumSeries(
      krakenMap,
      bitgetMap,
      'kraken_usd_vs_global',
      'Bitget Spot (BTC/USDT)'
    );
    expect(krakenPremium.hourly168).toHaveLength(24);
    expect(krakenPremium.currentPct).toBeGreaterThan(0);

    const baseFrame = {
      dateUtc: '2026-11-24',
      spotPrice: 60500,
      realizedPrice: 53950,
      trueMarketMeanPrice: 77900,
      sthRealizedPrice: 74300,
      sma200w: 68033,
      mvrvRatio: 1.12,
      rsi14w: 39,
      pillarMultiplier: 1.8,
      kellyMultiplier: 1.6,
      hmmBearishProb: 0.35,
      etfAbsorb7dRatio: 0.4,
      longMagnetPrice: 58500,
      skew25dPct: 2.0,
    };
    const legacyOut = computeSharedAllocation(baseFrame, 500);
    const stressedOut = computeSharedAllocation(
      {
        ...baseFrame,
        vixIndex: 28.5,
        fedNetLiquidity4wRocPct: -1.8,
      },
      500
    );
    expect(stressedOut.headwindIndex).toBeGreaterThan(legacyOut.headwindIndex);
    expect(stressedOut.tranches[0].weight).toBeLessThan(legacyOut.tranches[0].weight);
    expect(stressedOut.activeHeadwindSignals).toContain('VIX_STRESS:28.5');
    expect(stressedOut.activeHeadwindSignals).toContain('FED_LIQ_DRAIN:-1.8%');

    const telegramHtml = renderMacroEtfView(
      {
        live: {
          fearGreed: { value: 18, labelVi: 'Cực Kỳ Sợ Hãi', labelEn: 'Extreme Fear' },
        },
        macroData: {
          fred: {
            usM2Billions: 23413.9,
            usM2YoYPct: 5.71,
            dxy30dChangePct: 1.86,
            us10yYieldPct: 4.92,
            fedNetLiquidityTrillions: 5.532,
            fedNetLiquidity4wRocPct: 1.06,
            yieldCurve10y2yBps: 29,
            vixIndex: 26.62,
          },
        },
        etfData: {
          dayNetInflowMillionsUSD: -1385.1,
          flow7dMillionsUSD: -500.2,
          latestDateLabel: '20/11/2026',
        },
        etfAbsorb7dRatio: -1.12,
      } as any,
      { lang: 'vi' } as any
    );
    expect(telegramHtml).toContain('$5.53T');
    expect(telegramHtml).toContain('+29bp');
    expect(telegramHtml).toContain('26.6');

    // v5.5.2: buildEdgeQuantSnapshot computes distinct weekly rsi14w from weeklyCloses vs daily rsi14
    const downtrendDaily = Array.from({ length: 200 }, (_, i) => 75000 - i * 80);
    const uptrendWeekly = Array.from({ length: 200 }, (_, i) => 25000 + i * 250);
    const snap = buildEdgeQuantSnapshot({
      price: 60450,
      priceChange24h: -1.5,
      pctChange1h: -0.3,
      high24h: 61500,
      low24h: 59800,
      volume24h: 35000,
      fundingRate: 0.00005,
      mempool: { fastestFee: 2, halfHourFee: 1, economyFee: 1 },
      fearGreed: { value: 11, labelVi: 'Cực Kỳ Sợ Hãi', labelEn: 'Extreme Fear' },
      p2pUsdtVnd: 26430,
      officialUsdVnd: 25800,
      p2pPremiumPercent: 2.44,
      dailyCloses: downtrendDaily,
      weeklyCloses: uptrendWeekly,
      timestamp: Date.UTC(2026, 10, 24),
    });
    expect(snap.rsi14).toBeLessThan(20);
    expect(snap.rsi14w).toBeGreaterThan(80);
    expect(snap.rsi14w).not.toBe(snap.rsi14);
  });
});
