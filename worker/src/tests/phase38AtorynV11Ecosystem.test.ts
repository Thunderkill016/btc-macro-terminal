import { afterEach, describe, expect, it, vi } from 'vitest';
import workerDefault from '../index';
import { dispatchMacroPreEventAlerts } from '../cron/pipelines';
import {
  buildDerivativesPulseChannelPost,
  buildEtfDailyPrintChannelPost,
  buildMacroPreEventChannelPost,
  evaluateDerivativesExtremePulse,
  findImminentHighImpactMacroEvent,
} from '../telegram/telegramIntelligence';
import { verifyTelegramWebAppInitData } from '../telegram/webappAuth';
import { handleTelegramWebhook } from '../telegram/webhookHandler';

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function signInitData(
  userObj: Record<string, unknown>,
  botToken: string,
  authDateSec: number
): Promise<string> {
  const params = new URLSearchParams();
  params.set('auth_date', String(authDateSec));
  params.set('user', JSON.stringify(userObj));
  const pairs: Array<[string, string]> = [];
  params.forEach((v, k) => pairs.push([k, v]));
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const dataCheckString = pairs.map(([k, v]) => `${k}=${v}`).join('\n');

  const enc = new TextEncoder();
  const webAppKey = await crypto.subtle.importKey(
    'raw',
    enc.encode('WebAppData'),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const secretBytes = new Uint8Array(
    await crypto.subtle.sign('HMAC', webAppKey, enc.encode(botToken))
  );
  const dataKey = await crypto.subtle.importKey(
    'raw',
    secretBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const hashBytes = new Uint8Array(
    await crypto.subtle.sign('HMAC', dataKey, enc.encode(dataCheckString))
  );
  params.set('hash', bytesToHex(hashBytes));
  return params.toString();
}

function buildTermFixture(nowMs = Date.now()) {
  return {
    updatedAt: nowMs,
    live: {
      price: 89000,
      priceChange24h: 1.5,
      pctChange1h: 0.4,
      p2pUsdtVnd: 25450,
      officialUsdVnd: 25300,
      fundingRate: 0.0001,
      fearGreed: { value: 44, labelVi: 'Sợ Hãi', labelEn: 'Fear' },
      mempool: { fastestFee: 6, halfHourFee: 4, hourFee: 3, economyFee: 2 },
      dailyCloses: Array(210).fill(86000),
      weeklyCloses: Array(210).fill(62000),
      realizedVol30d: 0.41,
      timestamp: nowMs,
    },
    quant: {
      ahr999: 0.76,
      modAhr999: 0.88,
      mvrv: 1.5,
      avivRatio: 1.15,
      sma200d: 82500,
      sma200w: 56500,
      geom200d: 79500,
      fairValue: 99000,
      trueMarketMean: 76500,
      realizedPrice: 68500,
      sth155dVwap: 84500,
      rsi14: 45.2,
      mayerMultiple: 1.09,
      daysSince: 600,
      conf: {
        score: 71,
        scoreExact: 71.2,
        zoneVi: 'Vùng Tích Lũy',
        zoneEn: 'Accumulation Zone',
        multiplier: 1.2,
        capitulationUnlocked: false,
      },
      institutional: {
        kellyMultiplier: 1.1,
        payoffRatio: 2.0,
        regimeResult: {
          regime: 'ACCUMULATION_CAPITULATION',
          probabilityPct: 65,
          probabilities: { DISTRIBUTION_BEAR: 20 },
          labelVi: 'Tích Lũy',
          labelEn: 'Accumulation',
        },
        cone90d: {
          equilibriumPrice: 93000,
          p10: 72000,
          p25: 80000,
          p50: 90000,
          p75: 103000,
          p90: 119000,
        },
      },
    },
  };
}

function createV11MockDb(opts?: {
  calendar?: any[];
  calSubs?: Array<{ telegram_chat_id: string; lang: string; quiet_start_utc: number | null; quiet_end_utc: number | null }>;
  spotTxs?: Array<{ telegram_chat_id: string; side: string; usd_amount: number; btc_price: number; btc_amount: number; created_at: number }>;
  referralCount?: number;
}) {
  const nowMs = Date.now();
  const tokens = new Map<string, { chat_id: string; expires_at_ms: number }>();
  const cache = new Map<string, { payload_json: string; updated_at: number }>();
  const cooldowns = new Set<string>();

  cache.set('tg_commands_ver_v9', {
    payload_json: JSON.stringify({ version: 'v11.0' }),
    updated_at: nowMs,
  });
  cache.set('terminal_state_v4', {
    payload_json: JSON.stringify(buildTermFixture(nowMs)),
    updated_at: nowMs,
  });
  if (opts?.calendar) {
    cache.set('thunderfeed_macro_bridge_v1', {
      payload_json: JSON.stringify({ economicCalendar: opts.calendar }),
      updated_at: nowMs,
    });
  }

  return {
    prepare(sql: string) {
      let bindings: any[] = [];
      return {
        bind(...args: any[]) {
          bindings = args;
          return this;
        },
        async run() {
          if (sql.includes('INSERT INTO telegram_link_tokens')) {
            tokens.set(String(bindings[0]), {
              chat_id: String(bindings[1]),
              expires_at_ms: Number(bindings[2]),
            });
            return { meta: { changes: 1 } };
          }
          if (sql.includes('alert_cooldowns') || sql.includes('INSERT OR IGNORE INTO')) {
            const k = String(bindings[0]);
            if (cooldowns.has(k)) return { meta: { changes: 0 } };
            cooldowns.add(k);
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 1 } };
        },
        async all<T>() {
          if (sql.includes('alert_macro_calendar')) {
            return { results: (opts?.calSubs || []) as unknown as T[] };
          }
          if (sql.includes('FROM spot_portfolio_transactions')) {
            const cid = String(bindings[0]);
            return {
              results: (opts?.spotTxs || []).filter((t) => t.telegram_chat_id === cid) as unknown as T[],
            };
          }
          return { results: [] as T[] };
        },
        async first<T>() {
          if (sql.includes('FROM edge_json_cache')) {
            const entry = cache.get(String(bindings[0]));
            return (entry ? { cache_key: String(bindings[0]), ...entry } : null) as unknown as T;
          }
          if (sql.includes('FROM telegram_link_tokens')) {
            return (tokens.get(String(bindings[0])) ?? null) as unknown as T;
          }
          if (sql.includes('COUNT(*)') && sql.includes('referred_by')) {
            return { cnt: opts?.referralCount ?? 0 } as unknown as T;
          }
          if (sql.includes('FROM user_profiles')) {
            return {
              telegram_chat_id: String(bindings[0]),
              lang: 'vi',
              mode: 'simple',
              persona: 'spot',
              dca_frequency: 'weekly',
              monthly_budget: 800,
              min_confluence_score: 75,
              max_mempool_fee: 10,
              updated_at: nowMs,
            } as unknown as T;
          }
          if (sql.includes('FROM alert_subscribers')) {
            return {
              telegram_chat_id: String(bindings[0]),
              min_confluence_score: 75,
              max_mempool_fee: 10,
              alert_limit_tier: 1,
              alert_bear_trap: 1,
              alert_daily_briefing: 1,
              alert_fee_sniper: 0,
              alert_cycle_exit: 1,
              alert_breaking_news: 0,
              alert_macro_calendar: 1,
            } as unknown as T;
          }
          return null as unknown as T;
        },
      };
    },
  } as unknown as D1Database;
}

describe('Phase 38 Atoryn v11.0 Ecosystem (Cổng 2 + Cổng 3)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('1. verifyTelegramWebAppInitData validates real HMAC-SHA256, rejects tampered hash and expired auth_date', async () => {
    const botToken = '8479878458:TEST_BOT_TOKEN_FOR_UNIT_TESTS_12345';
    const nowSec = 1_800_000_000;
    const valid = await signInitData({ id: 1962417775, first_name: 'Atoryn', language_code: 'vi' }, botToken, nowSec - 60);

    const ok = await verifyTelegramWebAppInitData(valid, botToken, nowSec);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.chatId).toBe('1962417775');
      expect(ok.user.firstName).toBe('Atoryn');
    }

    const tampered = valid.replace('Atoryn', 'Hacker');
    expect((await verifyTelegramWebAppInitData(tampered, botToken, nowSec)).ok).toBe(false);

    const expired = await signInitData({ id: 1962417775 }, botToken, nowSec - 7200);
    expect((await verifyTelegramWebAppInitData(expired, botToken, nowSec)).ok).toBe(false);
  });

  it('2. /api/telegram/webapp-auth issues linkToken used by /api/telegram/portfolio and isolates cross-chat access', async () => {
    const botToken = '8479878458:TEST_BOT_TOKEN_FOR_UNIT_TESTS_12345';
    const nowSec = Math.floor(Date.now() / 1000);
    const initData = await signInitData({ id: 1962417775, first_name: 'Owner' }, botToken, nowSec - 10);
    const db = createV11MockDb({
      referralCount: 4,
      spotTxs: [
        {
          telegram_chat_id: '1962417775',
          side: 'BUY',
          usd_amount: 1000,
          btc_price: 80000,
          btc_amount: 0.0125,
          created_at: Date.now() - 10000,
        },
      ],
    });
    const env = {
      DB: db,
      TELEGRAM_BOT_TOKEN: botToken,
      ADMIN_API_SECRET: 'admin-test-secret-xyz',
      ENVIRONMENT: 'test',
    } as any;
    const ctx = { waitUntil: vi.fn() } as any;

    const authRes = await workerDefault.fetch(
      new Request('https://btc-macro-edge-worker.example/api/telegram/webapp-auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData }),
      }),
      env,
      ctx
    );
    expect(authRes.status).toBe(200);
    const authJson = (await authRes.json()) as any;
    expect(authJson.ok).toBe(true);
    expect(authJson.chatId).toBe('1962417775');
    expect(authJson.referralCount).toBe(4);
    expect(authJson.linkToken).toBeTruthy();

    const portOk = await workerDefault.fetch(
      new Request('https://btc-macro-edge-worker.example/api/telegram/portfolio?chatId=1962417775', {
        headers: { 'X-Telegram-Link-Token': authJson.linkToken },
      }),
      env,
      ctx
    );
    expect(portOk.status).toBe(200);
    const portJson = (await portOk.json()) as any;
    expect(portJson.portfolio.totalBtc).toBeCloseTo(0.0125, 6);

    const crossChat = await workerDefault.fetch(
      new Request('https://btc-macro-edge-worker.example/api/telegram/portfolio?chatId=999999999', {
        headers: { 'X-Telegram-Link-Token': authJson.linkToken },
      }),
      env,
      ctx
    );
    expect(crossChat.status).toBe(401);
  });

  it('3. Macro Pre-Event T-30m countdown detects 10–50m events, ignores T-120m, and skips quiet hours', async () => {
    const nowMs = Date.UTC(2026, 11, 26, 18, 0, 0);
    const in30m = new Date(nowMs + 30 * 60_000).toISOString();
    const in120m = new Date(nowMs + 120 * 60_000).toISOString();

    expect(
      findImminentHighImpactMacroEvent([{ title: 'US CPI YoY', releaseAt: in120m, impact: 3 }], nowMs)
    ).toBeNull();

    const found = findImminentHighImpactMacroEvent(
      [
        { title: 'US CPI YoY', releaseAt: in30m, impact: 3, expected: '2.7%', prior: '2.6%' },
        { title: 'US CPI YoY', releaseAt: in30m, impact: 3, expected: '2.7%', prior: '2.6%' },
      ],
      nowMs
    );
    expect(found?.title).toBe('US CPI YoY');
    expect(found?.minsUntil).toBe(30);

    const sent: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('sendMessage')) {
          sent.push(JSON.parse(String(init?.body || '{}')));
          return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 });
        }
        return new Response(null, { status: 404 });
      })
    );

    const db = createV11MockDb({
      calendar: [{ title: 'US CPI YoY', releaseAt: in30m, impact: 3, expected: '2.7%' }],
      calSubs: [
        { telegram_chat_id: '1111111', lang: 'vi', quiet_start_utc: 16, quiet_end_utc: 0 }, // quiet at 18 UTC
        { telegram_chat_id: '2222222', lang: 'en', quiet_start_utc: null, quiet_end_utc: null },
      ],
    });
    const res = await dispatchMacroPreEventAlerts(
      {
        DB: db,
        TELEGRAM_BOT_TOKEN: 'bot-v11',
        TELEGRAM_PUBLIC_CHANNEL_ID: '-1005658349155',
      } as any,
      nowMs
    );
    expect(res.fired).toBe(true);
    expect(res.dmSent).toBe(1);
    expect(sent.some((m) => m.chat_id === '-1005658349155')).toBe(true);
    expect(sent.some((m) => m.chat_id === '1111111')).toBe(false);
    expect(sent.some((m) => m.chat_id === '2222222')).toBe(true);
    expect(JSON.stringify(sent)).not.toContain('"web_app"');

    const post = buildMacroPreEventChannelPost(found!, {
      live: { price: 89000, pctChange1h: 0.2, priceChange24h: 1.1, fundingRate: 0.0001 },
      effectiveGate: null,
    } as any);
    expect(post.text).toContain('T-30m');
    expect(JSON.stringify(post.markup)).not.toContain('"web_app"');
  });

  it('4. buildEtfDailyPrintChannelPost formats Day/7D/30D/top funds with no web_app and no HY OAS', () => {
    const post = buildEtfDailyPrintChannelPost(
      {
        latestDateIso: '2026-12-25',
        latestDateLabel: '25/12',
        dayNetInflowMillionsUSD: 285.4,
        dayBtcAbsorbed: 3206,
        absorptionMultiple: 7.1,
        flow7dMillionsUSD: 910.2,
        flow30dMillionsUSD: 2450.0,
        perFundLatestMillionsUSD: { IBIT: 220, FBTC: 85, GBTC: -19.6 },
        sourceLabel: 'Farside ETF Live',
      },
      89000,
      'vi'
    );
    expect(post.text).toContain('+$285.4M');
    expect(post.text).toContain('IBIT');
    expect(post.text).toContain('7.1x');
    expect(post.text.toUpperCase()).not.toContain('HY OAS');
    expect(JSON.stringify(post.markup)).not.toContain('"web_app"');
  });

  it('5. evaluateDerivativesExtremePulse triggers on extremes, ignores neutral, and labels model estimates', () => {
    const neutral = evaluateDerivativesExtremePulse({
      summary: { aggregated_oi_usd: 30e9, tracked_venues_count: 10, avg_funding_8h_pct: 0.01 },
      options_surface: { put_call_25d_skew_pct: 1.5 },
    });
    expect(neutral).toBeNull();

    const longCrowd = evaluateDerivativesExtremePulse({
      summary: { aggregated_oi_usd: 35e9, tracked_venues_count: 10, avg_funding_8h_pct: 0.055, futures_basis_bps: 14.2 },
      options_surface: { put_call_25d_skew_pct: 4.0 },
      liquidation_heatmap: { top_long_magnet: { priceUsd: 84200 }, top_short_magnet: { priceUsd: 92500 } },
    });
    expect(longCrowd?.kind).toBe('EXTREME_LONG_CROWDED');

    const negFund = evaluateDerivativesExtremePulse({
      summary: { aggregated_oi_usd: 32e9, tracked_venues_count: 9, avg_funding_8h_pct: -0.02 },
    });
    expect(negFund?.kind).toBe('NEGATIVE_FUNDING_SQUEEZE');

    const post = buildDerivativesPulseChannelPost(longCrowd!, 89000, 'vi');
    expect(post.text).toContain('ước lượng mô hình');
    expect(post.text).toContain('$84,200');
    expect(JSON.stringify(post.markup)).not.toContain('"web_app"');
  });

  it('6. /ref and nav:ref render referral link, count, and share URL', async () => {
    const sent: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('sendMessage') || String(input).includes('editMessageText')) {
          sent.push(JSON.parse(String(init?.body || '{}')));
          return new Response(JSON.stringify({ ok: true, result: { message_id: 50 } }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );
    const db = createV11MockDb({ referralCount: 7 });
    const res = await handleTelegramWebhook(
      new Request('https://btc-macro-edge-worker.example/api/telegram-webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-telegram-bot-api-secret-token': 'wh-sec-v11',
        },
        body: JSON.stringify({ message: { chat: { id: 1962417775 }, text: '/ref' } }),
      }),
      {
        DB: db,
        TELEGRAM_BOT_TOKEN: 'bot-v11',
        TELEGRAM_WEBHOOK_SECRET: 'wh-sec-v11',
        ENVIRONMENT: 'production',
      } as any
    );
    expect(res.status).toBe(200);
    expect(sent[0].text).toContain('ref_1962417775');
    expect(sent[0].text).toContain('7');
    expect(JSON.stringify(sent[0].reply_markup)).toContain('t.me/share/url');
  });

  it('7. Natural-language AI chat injects real Spot WAC userContext into env.AI.run system prompt', async () => {
    const capturedPrompts: string[] = [];
    const aiRun = vi.fn(async (_model: string, inputs: any) => {
      capturedPrompts.push(JSON.stringify(inputs));
      return { response: 'Tư vấn cá nhân hóa theo sổ lệnh Spot của bạn.' };
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ ok: true, result: { message_id: 51 } }), { status: 200 }))
    );
    const db = createV11MockDb({
      spotTxs: [
        {
          telegram_chat_id: '1962417775',
          side: 'BUY',
          usd_amount: 1600,
          btc_price: 80000,
          btc_amount: 0.02,
          created_at: Date.now() - 10000,
        },
      ],
    });
    const res = await handleTelegramWebhook(
      new Request('https://btc-macro-edge-worker.example/api/telegram-webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-telegram-bot-api-secret-token': 'wh-sec-v11',
        },
        body: JSON.stringify({
          message: { chat: { id: 1962417775 }, text: 'Tôi đang lời hay lỗ và nên mua thêm không?' },
        }),
      }),
      {
        DB: db,
        AI: { run: aiRun } as any,
        TELEGRAM_BOT_TOKEN: 'bot-v11',
        TELEGRAM_WEBHOOK_SECRET: 'wh-sec-v11',
        ENVIRONMENT: 'production',
      } as any
    );
    expect(res.status).toBe(200);
    expect(aiRun).toHaveBeenCalledTimes(1);
    expect(capturedPrompts[0]).toContain('userContext');
    expect(capturedPrompts[0]).toContain('0.02');
    expect(capturedPrompts[0]).toContain('80000');
  });

  it('8. POST /api/telegram/spot-tx supports buy & undo with owner token and blocks unauthenticated calls', async () => {
    const botToken = '8479878458:TEST_BOT_TOKEN_FOR_UNIT_TESTS_12345';
    const nowSec = Math.floor(Date.now() / 1000);
    const initData = await signInitData({ id: 1962417775, first_name: 'Owner' }, botToken, nowSec - 5);
    const txs: any[] = [];
    const baseDb = createV11MockDb({ spotTxs: txs });
    const wrapDb = {
      prepare(sql: string) {
        const stmt = baseDb.prepare(sql);
        const origBind = stmt.bind.bind(stmt);
        return {
          bind(...args: any[]) {
            const bound = origBind(...args);
            const origRun = bound.run.bind(bound);
            const origFirst = bound.first.bind(bound);
            return {
              ...bound,
              async first() {
                if (sql.includes('FROM spot_portfolio_transactions')) {
                  const found = [...txs].reverse().find((t) => t.telegram_chat_id === String(args[0]));
                  return found ?? null;
                }
                return origFirst();
              },
              async run() {
                if (sql.includes('INSERT INTO spot_portfolio_transactions')) {
                  txs.push({
                    id: txs.length + 1,
                    telegram_chat_id: String(args[0]),
                    side: 'BUY',
                    usd_amount: Number(args[1]),
                    btc_price: Number(args[2]),
                    btc_amount: Number(args[3]),
                    created_at: Number(args[4]),
                  });
                  return { meta: { changes: 1 } };
                }
                if (sql.includes('DELETE FROM spot_portfolio_transactions')) {
                  const removed = txs.pop();
                  return { meta: { changes: removed ? 1 : 0 } };
                }
                return origRun();
              },
            };
          },
          run: stmt.run.bind(stmt),
          all: stmt.all.bind(stmt),
          first: stmt.first.bind(stmt),
        };
      },
    } as unknown as D1Database;
    const env = { DB: wrapDb, TELEGRAM_BOT_TOKEN: botToken, ADMIN_API_SECRET: 'adm-sec', ENVIRONMENT: 'test' } as any;
    const ctx = { waitUntil: vi.fn() } as any;

    const noTok = await workerDefault.fetch(
      new Request('https://btc-macro-edge-worker.example/api/telegram/spot-tx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatId: '1962417775', action: 'buy', usdAmount: 250 }),
      }),
      env,
      ctx
    );
    expect(noTok.status).toBe(401);

    const authJson = (await (
      await workerDefault.fetch(
        new Request('https://btc-macro-edge-worker.example/api/telegram/webapp-auth', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ initData }),
        }),
        env,
        ctx
      )
    ).json()) as any;

    const buyRes = await workerDefault.fetch(
      new Request('https://btc-macro-edge-worker.example/api/telegram/spot-tx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Telegram-Link-Token': authJson.linkToken },
        body: JSON.stringify({ chatId: '1962417775', action: 'buy', usdAmount: 250, btcPrice: 50000 }),
      }),
      env,
      ctx
    );
    expect(buyRes.status).toBe(200);
    const buyJson = (await buyRes.json()) as any;
    expect(buyJson.ok).toBe(true);
    expect(buyJson.portfolio.totalBtc).toBeCloseTo(0.005, 6);

    const undoRes = await workerDefault.fetch(
      new Request('https://btc-macro-edge-worker.example/api/telegram/spot-tx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Telegram-Link-Token': authJson.linkToken },
        body: JSON.stringify({ chatId: '1962417775', action: 'undo' }),
      }),
      env,
      ctx
    );
    expect(undoRes.status).toBe(200);
    expect(txs).toHaveLength(0);
  });

  it('9. POST /api/telegram/preferences persists persona, quiet hours, and alert toggles and blocks cross-chat', async () => {
    const botToken = '8479878458:TEST_BOT_TOKEN_FOR_UNIT_TESTS_12345';
    const nowSec = Math.floor(Date.now() / 1000);
    const initData = await signInitData({ id: 1962417775, first_name: 'Owner' }, botToken, nowSec - 5);
    const env = { DB: createV11MockDb(), TELEGRAM_BOT_TOKEN: botToken, ADMIN_API_SECRET: 'adm-sec', ENVIRONMENT: 'test' } as any;
    const ctx = { waitUntil: vi.fn() } as any;

    const authJson = (await (
      await workerDefault.fetch(
        new Request('https://btc-macro-edge-worker.example/api/telegram/webapp-auth', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ initData }),
        }),
        env,
        ctx
      )
    ).json()) as any;

    const cross = await workerDefault.fetch(
      new Request('https://btc-macro-edge-worker.example/api/telegram/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Telegram-Link-Token': authJson.linkToken },
        body: JSON.stringify({ chatId: '999999999', persona: 'trader' }),
      }),
      env,
      ctx
    );
    expect(cross.status).toBe(401);

    const okRes = await workerDefault.fetch(
      new Request('https://btc-macro-edge-worker.example/api/telegram/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Telegram-Link-Token': authJson.linkToken },
        body: JSON.stringify({
          chatId: '1962417775',
          persona: 'trader',
          quietHoursOn: true,
          alertBreakingNews: true,
          alertMacroCalendar: true,
        }),
      }),
      env,
      ctx
    );
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as any;
    expect(okJson.ok).toBe(true);
  });
});
