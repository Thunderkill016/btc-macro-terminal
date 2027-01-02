import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleTelegramWebhook } from '../telegram/webhookHandler';

function createDesktopTestDb() {
  let tokenWrites = 0;
  const profiles = new Map<string, any>();
  const subs = new Map<string, any>();
  const cache = new Map<string, any>([
    ['tg_commands_ver_v9', { payload_json: JSON.stringify({ version: 'v12.2' }), updated_at: Date.now() }],
    ['tg_webhook_updates_ver_v1', { payload_json: JSON.stringify({ version: 'v11.0-inline' }), updated_at: Date.now() }],
  ]);

  const db = {
    get tokenWrites() {
      return tokenWrites;
    },
    prepare(sql: string) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      let args: any[] = [];
      const stmt = {
        bind(...a: any[]) {
          args = a;
          return stmt;
        },
        async run() {
          if (/telegram_link_tokens/i.test(normalized)) {
            tokenWrites++;
          }
          if (/^INSERT INTO user_profiles/i.test(normalized)) {
            const chatId = String(args[0]);
            if (!profiles.has(chatId)) {
              profiles.set(chatId, {
                telegram_chat_id: chatId,
                locale: 'vi',
                mode: 'pro',
                persona: 'trader',
                monthly_budget_usd: 1000,
                dca_frequency: 'weekly',
                quiet_hours_enabled: 0,
              });
            }
          }
          if (/^INSERT INTO alert_subscriptions/i.test(normalized)) {
            const chatId = String(args[0]);
            if (!subs.has(chatId)) {
              subs.set(chatId, {
                telegram_chat_id: chatId,
                active: 1,
                alert_breaking_news: 1,
                alert_macro_calendar: 1,
                alert_price_zone: 1,
                alert_derivatives: 1,
                alert_fee_sniper: 1,
                alert_cycle_exit: 1,
                alert_weekly_brief: 1,
              });
            }
          }
          return { success: true, meta: { changes: 0 } };
        },
        async first() {
          if (/FROM edge_json_cache/i.test(normalized)) {
            return cache.get(String(args[0])) ?? null;
          }
          if (/FROM user_profiles/i.test(normalized)) {
            return profiles.get(String(args[0])) ?? null;
          }
          if (/FROM alert_subscriptions/i.test(normalized)) {
            return subs.get(String(args[0])) ?? null;
          }
          return null;
        },
        async all() {
          return { results: [] };
        },
      };
      return stmt;
    },
  };
  return db;
}

describe('Phase 55 — /desktop & /web via ATORYN DO Service Binding (0 D1 writes)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('mints 15m login URL through env.ATORYN with ZERO D1 writes on /desktop and /web', async () => {
    const sent: Array<{ chat_id: string; text: string; reply_markup?: any }> = [];
    const atorynCalls: Array<{ url: string; method: string; headers: Headers }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).includes('/sendMessage') && init?.body) {
          sent.push(JSON.parse(String(init.body)));
          return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const db = createDesktopTestDb();
    let seq = 0;
    const atoryn = {
      async fetch(input: string | URL | Request, init?: RequestInit) {
        seq++;
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
        atorynCalls.push({ url, method: String(init?.method || 'GET'), headers });
        const token = `${seq}`.padStart(64, 'a');
        return Response.json({
          ok: true,
          token,
          url: `https://atoryn-audit.thunderkill016.workers.dev/api/auth/desktop-redeem?token=${token}`,
          expiresAtMs: Date.now() + 15 * 60_000,
        });
      },
    };
    const env: any = {
      DB: db,
      ATORYN: atoryn,
      ENVIRONMENT: 'test',
      TELEGRAM_BOT_TOKEN: '8479878458:TESTTOKEN',
      TELEGRAM_WEBHOOK_SECRET: 'sec-123',
    };

    for (const cmd of ['/desktop', '/web']) {
      const req = new Request('https://btc-macro-edge-worker.example/api/telegram-webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': 'sec-123',
        },
        body: JSON.stringify({ message: { chat: { id: 1962417775 }, text: cmd } }),
      });
      const res = await handleTelegramWebhook(req, env);
      expect(res.status).toBe(200);
    }

    expect(db.tokenWrites).toBe(0);
    expect(atorynCalls).toHaveLength(2);
    for (const call of atorynCalls) {
      expect(call.url).toBe('https://audit.internal/api/internal/desktop-link');
      expect(call.method).toBe('POST');
      expect(call.headers.get('X-Atoryn-Internal')).toBe('edge-bot');
      expect(call.headers.get('X-Atoryn-Bot-Id')).toBe('8479878458');
      expect(call.headers.get('X-Atoryn-Owner')).toBe('1962417775');
    }

    expect(sent).toHaveLength(2);
    for (const msg of sent) {
      expect(msg.text).toContain('15 phút');
      expect(msg.text).toContain('SameSite=Lax');
      const url: string = msg.reply_markup?.inline_keyboard?.[0]?.[0]?.url || '';
      expect(url).toContain('https://atoryn-audit.thunderkill016.workers.dev/api/auth/desktop-redeem?token=');
    }
  });

  it('rejects non-owner users without calling env.ATORYN or writing D1', async () => {
    const sent: Array<{ chat_id: string; text: string }> = [];
    const atorynFetch = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).includes('/sendMessage') && init?.body) {
          sent.push(JSON.parse(String(init.body)));
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const db = createDesktopTestDb();
    const env: any = {
      DB: db,
      ATORYN: { fetch: atorynFetch },
      ENVIRONMENT: 'test',
      TELEGRAM_BOT_TOKEN: '8479878458:TESTTOKEN',
      TELEGRAM_WEBHOOK_SECRET: 'sec-123',
      TELEGRAM_ADMIN_CHAT_ID: '1962417775',
    };

    const req = new Request('https://btc-macro-edge-worker.example/api/telegram-webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': 'sec-123',
      },
      body: JSON.stringify({ message: { chat: { id: 999888777 }, text: '/desktop' } }),
    });
    const res = await handleTelegramWebhook(req, env);
    expect(res.status).toBe(200);
    expect(atorynFetch).not.toHaveBeenCalled();
    expect(db.tokenWrites).toBe(0);
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain('chỉ dành cho tài khoản chủ');
  });
});
