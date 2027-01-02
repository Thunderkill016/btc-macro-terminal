import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleTelegramWebhook } from '../telegram/webhookHandler';

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function createDesktopTestDb() {
  const tokens = new Map<string, { token_hash: string; chat_id: string; expires_at_ms: number; created_at_ms: number }>();
  const profiles = new Map<string, any>();
  const subs = new Map<string, any>();
  const cache = new Map<string, any>([
    ['tg_commands_ver_v9', { payload_json: JSON.stringify({ version: 'v12.1' }), updated_at: Date.now() }],
    ['tg_webhook_updates_ver_v1', { payload_json: JSON.stringify({ version: 'v11.0-inline' }), updated_at: Date.now() }],
  ]);

  const db = {
    tokens,
    prepare(sql: string) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      let args: any[] = [];
      const stmt = {
        bind(...a: any[]) {
          args = a;
          return stmt;
        },
        async run() {
          if (/^INSERT INTO telegram_link_tokens/i.test(normalized)) {
            const [token_hash, chat_id, expires_at_ms, created_at_ms] = args;
            tokens.set(token_hash, { token_hash, chat_id, expires_at_ms, created_at_ms });
            return { success: true, meta: { changes: 1 } };
          }
          if (/^DELETE FROM telegram_link_tokens/i.test(normalized)) {
            return { success: true, meta: { changes: 0 } };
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
            return { success: true, meta: { changes: 1 } };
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
            return { success: true, meta: { changes: 1 } };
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

describe('Phase 55 — /desktop & /web one-tap login command', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('issues a 5-min SHA-256 hashed magic token for owner 1962417775 on /desktop and /web', async () => {
    const sent: Array<{ chat_id: string; text: string; reply_markup?: any }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        if (u.includes('/sendMessage') && init?.body) {
          sent.push(JSON.parse(String(init.body)));
          return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const db = createDesktopTestDb();
    const env: any = {
      DB: db,
      ENVIRONMENT: 'test',
      TELEGRAM_BOT_TOKEN: '123456:TESTTOKEN',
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

    expect(sent).toHaveLength(2);
    expect(db.tokens.size).toBe(2);

    for (const msg of sent) {
      const url: string = msg.reply_markup?.inline_keyboard?.[0]?.[0]?.url || '';
      expect(url).toContain('https://atoryn-audit.thunderkill016.workers.dev/api/auth/desktop-redeem?token=');
      const token = new URL(url).searchParams.get('token') || '';
      expect(token).toMatch(/^[a-f0-9]{48,64}$/);
      // Plaintext token MUST NOT be stored
      expect(db.tokens.has(token)).toBe(false);
      const hash = await sha256Hex(token);
      const row = db.tokens.get(hash);
      expect(row?.chat_id).toBe('desktop_magic:1962417775');
      const ttlMs = (row?.expires_at_ms || 0) - (row?.created_at_ms || 0);
      expect(ttlMs).toBe(5 * 60_000);
    }
  });

  it('rejects non-owner users without minting any token', async () => {
    const sent: Array<{ chat_id: string; text: string; reply_markup?: any }> = [];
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
      ENVIRONMENT: 'test',
      TELEGRAM_BOT_TOKEN: '123456:TESTTOKEN',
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
    expect(db.tokens.size).toBe(0);
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain('chỉ dành cho tài khoản chủ');
  });
});
