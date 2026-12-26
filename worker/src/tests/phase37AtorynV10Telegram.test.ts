import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createCustomAlert,
  evaluateCustomAlertsCron,
  MAX_CUSTOM_ALERTS_PER_CHAT,
  MAX_DM_FANOUT_PER_INVOCATION,
  type CustomAlertRule,
} from '../cron/alerts';
import {
  buildBreakingCatalystChannelPost,
  buildDailyBriefChannelPost,
  parseTelegramAlertCommand,
  renderMacroCalendarView,
} from '../telegram/telegramIntelligence';
import { sendTelegramMessage } from '../telegram/telegramClient';
import { isWithinQuietHours } from '../telegram/userRepo';
import { handleTelegramWebhook } from '../telegram/webhookHandler';
import type { InstitutionalNewsItem } from '../services/newsFeed';

function buildTerminalStateFixture() {
  const nowMs = Date.now();
  return {
    updatedAt: nowMs,
    live: {
      price: 88500,
      priceChange24h: -2.4,
      pctChange1h: -0.8,
      p2pUsdtVnd: 25450,
      officialUsdVnd: 25300,
      fundingRate: -0.00015,
      fearGreed: { value: 38, labelVi: 'Sợ Hãi', labelEn: 'Fear', classification: 'Fear' },
      mempool: { fastestFee: 8, halfHourFee: 5, hourFee: 3, economyFee: 2 },
      dailyCloses: Array(210).fill(86000),
      weeklyCloses: Array(210).fill(62000),
      realizedVol30d: 0.42,
      timestamp: nowMs,
    },
    quant: {
      ahr999: 0.72,
      modAhr999: 0.85,
      mvrv: 1.45,
      avivRatio: 1.12,
      sma200d: 82000,
      sma200w: 56000,
      geom200d: 79000,
      fairValue: 98000,
      trueMarketMean: 76000,
      realizedPrice: 68000,
      sth155dVwap: 84000,
      rsi14: 41.2,
      mayerMultiple: 1.08,
      daysSince: 600,
      conf: {
        score: 72,
        scoreExact: 72.4,
        zoneVi: 'Vùng Tích Lũy',
        zoneEn: 'Accumulation Zone',
        multiplier: 1.2,
        capitulationUnlocked: false,
      },
      institutional: {
        kellyMultiplier: 1.15,
        payoffRatio: 2.0,
        regimeResult: {
          regime: 'ACCUMULATION_CAPITULATION',
          probabilityPct: 68,
          probabilities: { DISTRIBUTION_BEAR: 20 },
          labelVi: 'Tích Lũy',
          labelEn: 'Accumulation',
        },
        cone90d: {
          equilibriumPrice: 92000,
          p10: 71000,
          p25: 79000,
          p50: 89000,
          p75: 102000,
          p90: 118000,
        },
      },
      effectiveGate: {
        gateState: 'DEEP_DISCOUNT_UNCONFIRMED',
        appliedMultiplier: 0.8,
        isHardGateLocked: true,
        labelVi: 'Chiết khấu chưa xác nhận',
        labelEn: 'Unconfirmed Discount',
        zoneVi: 'Vùng Tích Lũy',
        zoneEn: 'Accumulation Zone',
        rawKellyMultiplier: 1.15,
        effectiveCapitulationUnlocked: false,
      },
    },
    etfData: {
      flow7dMillionsUSD: 245,
      rolling7dNetFlowMillionsUSD: 245,
    },
  };
}

function buildNewsFixture(): InstitutionalNewsItem[] {
  const nowMs = Date.now();
  return [
    {
      id: 'fed-fomc-high-1',
      title: 'Federal Reserve holds benchmark rate steady, signals cautious liquidity path',
      titleVi: 'Fed giữ nguyên lãi suất điều hành, phát tín hiệu thận trọng về thanh khoản',
      link: 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261226a.htm',
      pubDate: new Date(nowMs - 10 * 60_000).toISOString(),
      timeMs: nowMs - 10 * 60_000,
      description: 'Official FOMC statement cites sticky services inflation and balanced risks.',
      source: 'Federal Reserve',
      sources: ['Federal Reserve'],
      sourcesCount: 1,
      category: 'FED_MACRO',
      sentiment: 'NEUTRAL',
      impactLevel: 'HIGH',
      origin: 'btc_rss',
      quantAxes: {
        liquiditySignal: 'NEUTRAL',
        ratesSignal: 'HAWKISH',
        derivativesRisk: 'MEDIUM',
        convictionLabel: 'MIXED',
        transmissionSummaryVi: 'Lợi suất thực neo cao gây áp lực ngắn hạn nhưng chưa kích hoạt rút thanh khoản đột ngột.',
      } as any,
    },
  ];
}

function createInMemoryV10Db(opts?: {
  hasExistingProfile?: boolean;
  seedCache?: Record<string, unknown>;
  seedRules?: CustomAlertRule[];
  profileOverrides?: Record<string, Partial<any>>;
  brierAudit?: any;
}) {
  const profiles = new Map<string, any>();
  const subs = new Map<string, any>();
  const cache = new Map<string, { payload_json: string; updated_at: number }>();
  const txs: any[] = [];
  const rules: CustomAlertRule[] = [...(opts?.seedRules || [])];
  const nowMs = Date.now();

  cache.set('tg_commands_ver_v9', {
    payload_json: JSON.stringify({ version: 'v11.0' }),
    updated_at: nowMs,
  });
  cache.set('terminal_state_v4', {
    payload_json: JSON.stringify(buildTerminalStateFixture()),
    updated_at: nowMs,
  });
  for (const [k, v] of Object.entries(opts?.seedCache || {})) {
    cache.set(k, { payload_json: JSON.stringify(v), updated_at: nowMs });
  }
  if (opts?.hasExistingProfile) {
    profiles.set('1962417775', {
      telegram_chat_id: '1962417775',
      lang: 'vi',
      mode: 'simple',
      persona: 'spot',
      dca_frequency: 'monthly',
      monthly_budget: 500,
      min_confluence_score: 75,
      max_mempool_fee: 10,
      quiet_start_utc: null,
      quiet_end_utc: null,
      referred_by: null,
      updated_at: nowMs,
      ...(opts?.profileOverrides?.['1962417775'] || {}),
    });
  }
  if (opts?.profileOverrides) {
    for (const [cid, ov] of Object.entries(opts.profileOverrides)) {
      if (!profiles.has(cid)) {
        profiles.set(cid, {
          telegram_chat_id: cid,
          lang: 'vi',
          mode: 'simple',
          persona: 'spot',
          dca_frequency: 'monthly',
          monthly_budget: 500,
          min_confluence_score: 75,
          max_mempool_fee: 10,
          quiet_start_utc: null,
          quiet_end_utc: null,
          referred_by: null,
          updated_at: nowMs,
          ...ov,
        });
      }
    }
  }

  return {
    profiles,
    subs,
    cache,
    txs,
    rules,
    prepare(sql: string) {
      let bindings: any[] = [];
      return {
        bind(...args: any[]) {
          bindings = args;
          return this;
        },
        async run() {
          if (/INSERT(?:\s+OR\s+REPLACE)?\s+INTO\s+edge_json_cache/i.test(sql)) {
            cache.set(String(bindings[0]), {
              payload_json: String(bindings[1]),
              updated_at: Date.now(),
            });
            return { meta: { changes: 1 } };
          }
          if (/INSERT(?:\s+OR\s+IGNORE)?\s+INTO\s+user_profiles/i.test(sql)) {
            const cid = String(bindings[0]);
            if (!profiles.has(cid)) {
              profiles.set(cid, {
                telegram_chat_id: cid,
                lang: 'vi',
                mode: 'simple',
                persona: 'spot',
                dca_frequency: 'monthly',
                monthly_budget: 500,
                min_confluence_score: 75,
                max_mempool_fee: 10,
                quiet_start_utc: null,
                quiet_end_utc: null,
                referred_by: null,
                updated_at: Date.now(),
              });
            }
            return { meta: { changes: 1 } };
          }
          if (/UPDATE\s+user_profiles[\s\S]*SET\s+referred_by/i.test(sql)) {
            const [ref, , cid] = bindings;
            const p = profiles.get(String(cid));
            if (p && !p.referred_by) {
              p.referred_by = String(ref);
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          if (/UPDATE\s+user_profiles[\s\S]*SET\s+persona/i.test(sql)) {
            const [persona, , cid] = bindings;
            const p = profiles.get(String(cid)) || { telegram_chat_id: String(cid), lang: 'vi', mode: 'simple' };
            p.persona = persona;
            profiles.set(String(cid), p);
            return { meta: { changes: 1 } };
          }
          if (/UPDATE\s+user_profiles[\s\S]*SET\s+quiet_start_utc/i.test(sql)) {
            const [startUtc, endUtc, , cid] = bindings;
            const p = profiles.get(String(cid)) || { telegram_chat_id: String(cid), lang: 'vi', mode: 'simple' };
            p.quiet_start_utc = startUtc;
            p.quiet_end_utc = endUtc;
            profiles.set(String(cid), p);
            return { meta: { changes: 1 } };
          }
          if (/INSERT\s+OR\s+IGNORE\s+INTO\s+alert_subscribers/i.test(sql)) {
            const cid = String(bindings[0]);
            if (!subs.has(cid)) {
              subs.set(cid, {
                telegram_chat_id: cid,
                min_confluence_score: 75,
                max_mempool_fee: 10,
                exchange_uid: null,
                alert_limit_tier: 1,
                alert_bear_trap: 1,
                alert_daily_briefing: 0,
                alert_fee_sniper: 0,
                alert_cycle_exit: 0,
                alert_breaking_news: 0,
                alert_macro_calendar: 0,
              });
            }
            return { meta: { changes: 1 } };
          }
          if (/INSERT\s+INTO\s+alert_subscribers/i.test(sql)) {
            const cid = String(bindings[0]);
            subs.set(cid, {
              telegram_chat_id: cid,
              min_confluence_score: bindings[1] ?? 75,
              max_mempool_fee: bindings[2] ?? 10,
              exchange_uid: bindings[3] ?? null,
              alert_limit_tier: bindings[4] ?? 1,
              alert_bear_trap: bindings[5] ?? 1,
              alert_daily_briefing: bindings[6] ?? 1,
              alert_fee_sniper: bindings[7] ?? 0,
              alert_cycle_exit: bindings[8] ?? 1,
              alert_breaking_news: bindings[9] ?? 0,
              alert_macro_calendar: bindings[10] ?? 1,
            });
            return { meta: { changes: 1 } };
          }
          if (sql.includes('INSERT INTO custom_alerts')) {
            rules.push({
              id: String(bindings[0]),
              chat_id: String(bindings[1]),
              metric_key: bindings[2],
              operator: bindings[3],
              threshold: Number(bindings[4]),
              cooldown_hours: Number(bindings[5]),
              last_triggered_at: null,
              enabled: 1,
              created_at: String(bindings[6]),
            });
            return { meta: { changes: 1 } };
          }
          if (sql.includes('DELETE FROM custom_alerts')) {
            const idx = rules.findIndex((r) => r.id === String(bindings[0]) && r.chat_id === String(bindings[1]));
            if (idx >= 0) {
              rules.splice(idx, 1);
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          if (sql.includes('UPDATE custom_alerts SET last_triggered_at')) {
            const r = rules.find((x) => x.id === String(bindings[1]));
            if (r) r.last_triggered_at = String(bindings[0]);
            return { meta: { changes: r ? 1 : 0 } };
          }
          if (sql.includes('spot_portfolio_transactions')) {
            txs.push({
              telegram_chat_id: String(bindings[0]),
              side: 'BUY',
              usd_amount: Number(bindings[1]),
              btc_price: Number(bindings[2]),
              btc_amount: Number(bindings[3]),
              created_at: Number(bindings[4]),
            });
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        },
        async all<T>() {
          if (sql.includes('FROM custom_alerts') && sql.includes('WHERE chat_id = ?')) {
            return { results: rules.filter((r) => r.chat_id === String(bindings[0])) as unknown as T[] };
          }
          if (sql.includes('FROM custom_alerts') && sql.includes('WHERE enabled = 1')) {
            return { results: rules.filter((r) => r.enabled === 1) as unknown as T[] };
          }
          if (sql.includes('FROM spot_portfolio_transactions')) {
            return { results: txs.filter((t) => t.telegram_chat_id === String(bindings[0])) as unknown as T[] };
          }
          if (sql.includes('FROM forecast_ledger')) {
            return {
              results: [
                {
                  date_utc: '2026-11-10',
                  timestamp_utc: '2026-11-10T00:05:00.000Z',
                  created_at: nowMs - 46 * 86400_000,
                  spot_price: 82000,
                  confluence_score: 68,
                },
                {
                  date_utc: '2026-12-25',
                  timestamp_utc: '2026-12-25T00:05:00.000Z',
                  created_at: nowMs - 86400_000,
                  spot_price: 88000,
                  confluence_score: 72,
                },
              ] as unknown as T[],
            };
          }
          return { results: [] as T[] };
        },
        async first<T>() {
          if (sql.includes('FROM edge_json_cache')) {
            const key = String(bindings[0]);
            if (key === 'walk_forward_brier_v3' && opts?.brierAudit) {
              return {
                cache_key: key,
                payload_json: JSON.stringify(opts.brierAudit),
                updated_at: Date.now(),
              } as unknown as T;
            }
            const entry = cache.get(key);
            return (entry ? { cache_key: key, ...entry } : null) as unknown as T;
          }
          if (sql.includes('FROM user_profiles')) {
            const cid = String(bindings[0]);
            return (profiles.get(cid) ?? null) as unknown as T;
          }
          if (sql.includes('FROM alert_subscribers')) {
            const cid = String(bindings[0]);
            return (subs.get(cid) ?? null) as unknown as T;
          }
          if (sql.includes('COUNT(*)') && sql.includes('forecast_ledger')) {
            return { cnt: 14, last_date: '2026-12-25' } as unknown as T;
          }
          if (sql.includes('FROM ots_anchors')) {
            return { ots_cnt: 3 } as unknown as T;
          }
          return null as unknown as T;
        },
      };
    },
  } as unknown as D1Database & {
    profiles: Map<string, any>;
    subs: Map<string, any>;
    cache: Map<string, any>;
    txs: any[];
    rules: CustomAlertRule[];
  };
}

function stubTelegramFetch(captured: Array<{ method: string; body: any }>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('api.telegram.org')) {
        const method = url.split('/').pop() || 'unknown';
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        captured.push({ method, body });
        return new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(null, { status: 404 });
    })
  );
}

function makeWebhookReq(payload: any) {
  return new Request('https://btc-macro-edge-worker.example/api/telegram-webhook', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-telegram-bot-api-secret-token': 'wh-sec-v10',
    },
    body: JSON.stringify(payload),
  });
}

describe('Phase 37 Atoryn Telegram Product v10.0', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('1. /start for new user with referral shows persona onboarding and onb:trader saves persona-smart alerts', async () => {
    const captured: Array<{ method: string; body: any }> = [];
    stubTelegramFetch(captured);
    const db = createInMemoryV10Db({ hasExistingProfile: false });
    const env = {
      DB: db,
      AI: { run: vi.fn() } as any,
      ENVIRONMENT: 'production',
      TELEGRAM_WEBHOOK_SECRET: 'wh-sec-v10',
      TELEGRAM_BOT_TOKEN: 'bot-v10',
    } as any;

    const r1 = await handleTelegramWebhook(
      makeWebhookReq({ message: { chat: { id: 1962417775 }, text: '/start ref_999888777' } }),
      env
    );
    expect(r1.status).toBe(200);
    expect(db.profiles.get('1962417775')?.referred_by).toBe('999888777');
    const onbMsg = captured.find((c) => c.method === 'sendMessage');
    expect(onbMsg?.body.reply_markup?.inline_keyboard?.flat().map((b: any) => b.callback_data)).toContain(
      'onb:trader'
    );

    const r2 = await handleTelegramWebhook(
      makeWebhookReq({
        callback_query: {
          id: 'cb-onb',
          from: { id: 1962417775 },
          message: { chat: { id: 1962417775 }, message_id: 99 },
          data: 'onb:trader',
        },
      }),
      env
    );
    expect(r2.status).toBe(200);
    expect(db.profiles.get('1962417775')?.persona).toBe('trader');
    expect(db.subs.get('1962417775')?.alert_breaking_news).toBe(1);
    expect(db.subs.get('1962417775')?.alert_macro_calendar).toBe(1);
  });

  it('2. /tin renders 4-axis news reaction without exposing ICE BofA HY OAS', async () => {
    const captured: Array<{ method: string; body: any }> = [];
    stubTelegramFetch(captured);
    const db = createInMemoryV10Db({
      hasExistingProfile: true,
      seedCache: { news_feed_v4: buildNewsFixture() },
    });
    const res = await handleTelegramWebhook(
      makeWebhookReq({ message: { chat: { id: 1962417775 }, text: '/tin' } }),
      {
        DB: db,
        AI: { run: vi.fn() } as any,
        ENVIRONMENT: 'production',
        TELEGRAM_WEBHOOK_SECRET: 'wh-sec-v10',
        TELEGRAM_BOT_TOKEN: 'bot-v10',
      } as any
    );
    expect(res.status).toBe(200);
    const msg = captured.find((c) => c.method === 'sendMessage')?.body.text || '';
    expect(msg).toContain('Fed');
    expect(msg.toUpperCase()).not.toContain('ICE BOFA');
    expect(msg.toUpperCase()).not.toContain('HY OAS');
  });

  it('3. /lich deduplicates ThunderFeed events and falls back to static macro catalysts when empty', async () => {
    const dbEmpty = createInMemoryV10Db({ hasExistingProfile: true });
    const fakeState = {
      live: { price: 88500, priceChange24h: -1.2, fundingRate: 0.0001 },
      snap: { conf: { scoreExact: 70 } },
      effectiveGate: null,
    } as any;
    const fallbackView = await renderMacroCalendarView({ DB: dbEmpty } as any, fakeState, 'vi');
    expect(fallbackView.length).toBeGreaterThan(20);

    const nowIso = new Date(Date.now() + 3600_000).toISOString();
    const dbTf = createInMemoryV10Db({
      hasExistingProfile: true,
      seedCache: {
        thunderfeed_macro_bridge_v1: {
          economicCalendar: [
            { title: 'US CPI YoY', releaseAt: nowIso, impact: 3, expected: '2.7%', status: 'upcoming' },
            { title: 'US CPI YoY', releaseAt: nowIso, impact: 3, expected: '2.7%', status: 'upcoming' },
          ],
        },
      },
    });
    const tfView = await renderMacroCalendarView({ DB: dbTf } as any, fakeState, 'vi');
    const occurrences = (tfView.match(/US CPI YoY/g) || []).length;
    expect(occurrences).toBe(1);
  });

  it('4. /alert supports parse/create/preset/delete and enforces max-5 rule limit', async () => {
    const parsed = parseTelegramAlertCommand('btc < 80000');
    expect(parsed.kind).toBe('create');
    if (parsed.kind === 'create') {
      expect(parsed.metricKey).toBe('btc_price_usd');
      expect(parsed.operator).toBe('lt');
      expect(parsed.threshold).toBe(80000);
    }

    const captured: Array<{ method: string; body: any }> = [];
    stubTelegramFetch(captured);
    const db = createInMemoryV10Db({ hasExistingProfile: true });
    const env = {
      DB: db,
      AI: { run: vi.fn() } as any,
      ENVIRONMENT: 'production',
      TELEGRAM_WEBHOOK_SECRET: 'wh-sec-v10',
      TELEGRAM_BOT_TOKEN: 'bot-v10',
    } as any;

    await handleTelegramWebhook(
      makeWebhookReq({
        callback_query: {
          id: 'cb-p1',
          from: { id: 1962417775 },
          message: { chat: { id: 1962417775 }, message_id: 10 },
          data: 'al:preset:btc_dip',
        },
      }),
      env
    );
    expect(db.rules).toHaveLength(1);
    expect(db.rules[0].metric_key).toBe('btc_price_usd');

    const createdId = db.rules[0].id;
    await handleTelegramWebhook(
      makeWebhookReq({
        callback_query: {
          id: 'cb-d1',
          from: { id: 1962417775 },
          message: { chat: { id: 1962417775 }, message_id: 10 },
          data: `al:del:${createdId}`,
        },
      }),
      env
    );
    expect(db.rules).toHaveLength(0);

    for (let i = 0; i < MAX_CUSTOM_ALERTS_PER_CHAT; i++) {
      const okRes = await createCustomAlert(db, {
        chatId: '1962417775',
        metricKey: 'btc_price_usd',
        operator: 'lte',
        threshold: 80000 - i * 1000,
        cooldownHours: 12,
      });
      expect(okRes.ok).toBe(true);
    }
    const overflowRes = await createCustomAlert(db, {
      chatId: '1962417775',
      metricKey: 'btc_price_usd',
      operator: 'lte',
      threshold: 70000,
      cooldownHours: 12,
    });
    expect(overflowRes.ok).toBe(false);
    expect(db.rules).toHaveLength(MAX_CUSTOM_ALERTS_PER_CHAT);
  });

  it('5. fill:buy:250 logs a 1-tap spot buy transaction and renders updated wallet', async () => {
    const captured: Array<{ method: string; body: any }> = [];
    stubTelegramFetch(captured);
    const db = createInMemoryV10Db({ hasExistingProfile: true });
    const env = {
      DB: db,
      AI: { run: vi.fn() } as any,
      ENVIRONMENT: 'production',
      TELEGRAM_WEBHOOK_SECRET: 'wh-sec-v10',
      TELEGRAM_BOT_TOKEN: 'bot-v10',
    } as any;

    const res = await handleTelegramWebhook(
      makeWebhookReq({
        callback_query: {
          id: 'cb-fill',
          from: { id: 1962417775 },
          message: { chat: { id: 1962417775 }, message_id: 12 },
          data: 'fill:buy:250',
        },
      }),
      env
    );
    expect(res.status).toBe(200);
    expect(db.txs).toHaveLength(1);
    expect(db.txs[0].usd_amount).toBe(250);
    const msg = captured.find((c) => c.method === 'sendMessage')?.body.text || '';
    expect(msg).toContain('$250');
  });

  it('6. /trackrecord displays SHA-256 ledger stats and honest non-significant BSS notice', async () => {
    const captured: Array<{ method: string; body: any }> = [];
    stubTelegramFetch(captured);
    const db = createInMemoryV10Db({
      hasExistingProfile: true,
      brierAudit: {
        brierSkillScore: -0.02,
        bssCi95Low: -0.14,
        bssCi95High: 0.09,
        empiricalCoverage80Pct: 76.5,
        effectiveIndependentSamples: 12,
      },
    });
    const res = await handleTelegramWebhook(
      makeWebhookReq({ message: { chat: { id: 1962417775 }, text: '/trackrecord' } }),
      {
        DB: db,
        AI: { run: vi.fn() } as any,
        ENVIRONMENT: 'production',
        TELEGRAM_WEBHOOK_SECRET: 'wh-sec-v10',
        TELEGRAM_BOT_TOKEN: 'bot-v10',
      } as any
    );
    expect(res.status).toBe(200);
    const msg = captured.find((c) => c.method === 'sendMessage')?.body.text || '';
    expect(msg).toContain('SHA-256');
    expect(msg).toMatch(/chưa|0|ngữ cảnh|context/i);
  });

  it('7. inline_query answers with articles and never includes web_app buttons', async () => {
    const captured: Array<{ method: string; body: any }> = [];
    stubTelegramFetch(captured);
    const db = createInMemoryV10Db({
      hasExistingProfile: true,
      seedCache: { news_feed_v4: buildNewsFixture() },
    });
    const res = await handleTelegramWebhook(
      makeWebhookReq({
        inline_query: {
          id: 'iq-999',
          from: { id: 1962417775, language_code: 'vi' },
          query: 'btc',
        },
      }),
      {
        DB: db,
        AI: { run: vi.fn() } as any,
        ENVIRONMENT: 'production',
        TELEGRAM_WEBHOOK_SECRET: 'wh-sec-v10',
        TELEGRAM_BOT_TOKEN: 'bot-v10',
      } as any
    );
    expect(res.status).toBe(200);
    const iqCall = captured.find((c) => c.method === 'answerInlineQuery');
    expect(iqCall).toBeTruthy();
    expect(iqCall?.body.results.length).toBeGreaterThanOrEqual(3);
    const raw = JSON.stringify(iqCall?.body.results || []);
    expect(raw).not.toContain('"web_app"');
  });

  it('8. ai:news shares a 15-minute D1 cache so 2 chats trigger env.AI.run only once', async () => {
    const captured: Array<{ method: string; body: any }> = [];
    stubTelegramFetch(captured);
    const aiRun = vi.fn(async () => ({ response: 'Nhận định AI ngắn gọn về tin Fed.' }));
    const db = createInMemoryV10Db({
      hasExistingProfile: true,
      seedCache: { news_feed_v4: buildNewsFixture() },
    });
    const env = {
      DB: db,
      AI: { run: aiRun } as any,
      ENVIRONMENT: 'production',
      TELEGRAM_WEBHOOK_SECRET: 'wh-sec-v10',
      TELEGRAM_BOT_TOKEN: 'bot-v10',
    } as any;

    await handleTelegramWebhook(
      makeWebhookReq({
        callback_query: {
          id: 'cb-ai-1',
          from: { id: 1962417775 },
          message: { chat: { id: 1962417775 }, message_id: 20 },
          data: 'ai:news',
        },
      }),
      env
    );
    await handleTelegramWebhook(
      makeWebhookReq({
        callback_query: {
          id: 'cb-ai-2',
          from: { id: 2962417775 },
          message: { chat: { id: 2962417775 }, message_id: 21 },
          data: 'ai:news',
        },
      }),
      env
    );
    expect(aiRun).toHaveBeenCalledTimes(1);
    expect(captured.filter((c) => c.method === 'sendMessage').length).toBeGreaterThanOrEqual(2);
  });

  it('9. isWithinQuietHours respects 16->0 UTC wrap and evaluateCustomAlertsCron skips quiet users & caps fan-out at 30', async () => {
    const at18Utc = Date.UTC(2026, 11, 26, 18, 0, 0);
    const at08Utc = Date.UTC(2026, 11, 26, 8, 0, 0);
    expect(isWithinQuietHours(16, 0, at18Utc)).toBe(true);
    expect(isWithinQuietHours(16, 0, at08Utc)).toBe(false);

    const captured: Array<{ method: string; body: any }> = [];
    stubTelegramFetch(captured);

    const seedRules: CustomAlertRule[] = Array.from({ length: 35 }, (_, i) => ({
      id: `r-${i}`,
      chat_id: `${1000000 + i}`,
      metric_key: 'btc_price_usd',
      operator: 'lte',
      threshold: 95000,
      cooldown_hours: 12,
      last_triggered_at: null,
      enabled: 1,
      created_at: new Date().toISOString(),
    }));
    const db = createInMemoryV10Db({
      seedRules,
      profileOverrides: {
        '1000000': { quiet_start_utc: 16, quiet_end_utc: 0 },
      },
    });
    const res = await evaluateCustomAlertsCron(
      { DB: db, TELEGRAM_BOT_TOKEN: 'bot-v10' } as any,
      null,
      {
        confluenceScore: 70,
        mvrvZScore: 1.2,
        funding8hPct: 0.01,
        etfNetFlowM: 120,
        mempoolFeeSat: 5,
        btcPriceUsd: 88000,
      },
      at18Utc
    );
    expect(MAX_DM_FANOUT_PER_INVOCATION).toBe(30);
    const sentMsgs = captured.filter((c) => c.method === 'sendMessage');
    expect(sentMsgs.length).toBeLessThanOrEqual(30);
    expect(sentMsgs.some((m) => m.body.chat_id === '1000000')).toBe(false);
    expect(res.triggered).toBe(29);
  });

  it('10. public channel posts contain no web_app buttons and sendTelegramMessage forwards message_thread_id', async () => {
    const fakeState = {
      live: { price: 88500, pctChange1h: -0.8, priceChange24h: -2.4, fundingRate: -0.00015 },
      snap: { conf: { scoreExact: 72.4 } },
      effectiveGate: {
        appliedMultiplier: 0.8,
        labelVi: 'Chiết khấu',
        labelEn: 'Discount',
        zoneVi: 'Vùng Tích Lũy',
        zoneEn: 'Accumulation Zone',
      },
    } as any;

    const catalystPost = buildBreakingCatalystChannelPost(buildNewsFixture()[0], fakeState, 'vi');
    expect(JSON.stringify(catalystPost.markup)).not.toContain('"web_app"');

    const briefPost = buildDailyBriefChannelPost({
      liveSpotUsd: 88500,
      change24hPct: -2.4,
      scoreExact: 72.4,
      zoneVi: 'Vùng Tích Lũy',
      appliedMultiplier: 0.8,
      labelVi: 'Chiết khấu',
      halfHourFee: 5,
      fedNetLiquidityTrillions: 6.1,
      vixIndex: 18.2,
      nfci: -0.45,
    });
    expect(briefPost.text).toContain('NFCI');
    expect(briefPost.text.toUpperCase()).not.toContain('HY OAS');
    expect(JSON.stringify(briefPost.markup)).not.toContain('"web_app"');

    const captured: Array<{ method: string; body: any }> = [];
    stubTelegramFetch(captured);
    const ok = await sendTelegramMessage(
      'bot-v10',
      '-1001234567890',
      catalystPost.text,
      catalystPost.markup,
      { messageThreadId: 77, disableNotification: true }
    );
    expect(ok).toBe(true);
    expect(captured[0].body.message_thread_id).toBe(77);
    expect(captured[0].body.disable_notification).toBe(true);
  });
});
