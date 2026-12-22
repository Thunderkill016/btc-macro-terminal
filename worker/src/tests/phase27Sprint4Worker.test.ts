import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildCustomAlertTelegramHtml,
  createCustomAlert,
  evaluateAlertOperator,
  evaluateCustomAlertsCron,
  isRuleCooldownElapsed,
  MAX_CUSTOM_ALERTS_PER_CHAT,
  type CustomAlertRule,
} from '../cron/alerts';
import { fetchCrossExchangeConsistency } from '../services/instDataHealthService';
import { sendTelegramMessage } from '../telegram/telegramClient';
import { handleTelegramWebhook } from '../telegram/webhookHandler';

function createCustomAlertMockDb(initialRules: CustomAlertRule[] = []) {
  const rules = [...initialRules];
  return {
    rules,
    prepare(sql: string) {
      let bindings: any[] = [];
      return {
        bind(...args: any[]) {
          bindings = args;
          return this;
        },
        async run() {
          if (sql.includes('INSERT INTO custom_alerts')) {
            rules.push({
              id: bindings[0],
              chat_id: bindings[1],
              metric_key: bindings[2],
              operator: bindings[3],
              threshold: bindings[4],
              cooldown_hours: bindings[5],
              last_triggered_at: null,
              enabled: 1,
              created_at: bindings[6],
            });
            return { meta: { changes: 1 } };
          }
          if (sql.includes('UPDATE custom_alerts SET last_triggered_at')) {
            const r = rules.find((x) => x.id === bindings[1]);
            if (r) r.last_triggered_at = bindings[0];
            return { meta: { changes: r ? 1 : 0 } };
          }
          return { meta: { changes: 0 } };
        },
        async all<T>() {
          if (sql.includes('FROM custom_alerts') && sql.includes('WHERE chat_id = ?')) {
            return { results: rules.filter((r) => r.chat_id === bindings[0]) as unknown as T[] };
          }
          if (sql.includes('FROM custom_alerts') && sql.includes('WHERE enabled = 1')) {
            return { results: rules.filter((r) => r.enabled === 1) as unknown as T[] };
          }
          return { results: [] as T[] };
        },
        async first<T>() {
          if (sql.includes('FROM user_profiles')) {
            return { lang: 'vi' } as unknown as T;
          }
          return null as unknown as T;
        },
      };
    },
  } as unknown as D1Database & { rules: CustomAlertRule[] };
}

describe('Phase 27 Sprint 4 Worker Upgrades', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('fetchCrossExchangeConsistency falls back to Deribit BTC-PERPETUAL if get_index_price fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.includes('coinbase.com')) {
          return new Response(JSON.stringify({ price: '68450.00' }), { status: 200 });
        }
        if (u.includes('okx.com')) {
          return new Response(JSON.stringify({ data: [{ last: '68460.00' }] }), { status: 200 });
        }
        if (u.includes('get_index_price')) {
          return new Response('upstream error', { status: 503 });
        }
        if (u.includes('BTC-PERPETUAL')) {
          return new Response(JSON.stringify({ result: { index_price: 68455.5 } }), { status: 200 });
        }
        if (u.includes('kraken.com')) {
          return new Response(JSON.stringify({ result: { XXBTZUSD: { c: ['68452.0'] } } }), { status: 200 });
        }
        return new Response(null, { status: 404 });
      })
    );

    const payload = await fetchCrossExchangeConsistency(undefined, 68458, true);
    expect(payload.cross_exchange_consistency.deribit_index_usd).toBeCloseTo(68455.5, 1);
    expect(payload.cross_exchange_consistency.valid_venues_count).toBe(4);
  });

  it('custom alerts enforce operator semantics, cooldown_hours, max 5 limit, and cron Telegram dispatch', async () => {
    expect(evaluateAlertOperator(82, 'gte', 80)).toBe(true);
    expect(evaluateAlertOperator(79.9, 'gte', 80)).toBe(false);
    expect(isRuleCooldownElapsed(null, 12, 1_700_000_000_000)).toBe(true);
    expect(
      isRuleCooldownElapsed('2026-12-07T10:00:00.000Z', 12, Date.parse('2026-12-07T18:00:00.000Z'))
    ).toBe(false);
    expect(
      isRuleCooldownElapsed('2026-12-07T10:00:00.000Z', 12, Date.parse('2026-12-07T22:01:00.000Z'))
    ).toBe(true);

    const db = createCustomAlertMockDb();
    for (let i = 0; i < MAX_CUSTOM_ALERTS_PER_CHAT; i++) {
      const res = await createCustomAlert(db, {
        chatId: '1962417775',
        metricKey: 'btc_price_usd',
        operator: 'lte',
        threshold: 70000 - i * 1000,
        cooldownHours: 12,
      });
      expect(res.ok).toBe(true);
    }
    const sixth = await createCustomAlert(db, {
      chatId: '1962417775',
      metricKey: 'confluence_score',
      operator: 'gte',
      threshold: 85,
    });
    expect(sixth.ok).toBe(false);

    const preview = buildCustomAlertTelegramHtml(db.rules[0], 65000, 'vi', false);
    expect(preview.html).toContain('https://btc.thunderkill016.workers.dev/market');

    const sentPayloads: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        sentPayloads.push(JSON.parse(String(init?.body || '{}')));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const nowMs = Date.parse('2026-12-07T14:00:00.000Z');
    const firstPass = await evaluateCustomAlertsCron(
      { DB: db, TELEGRAM_BOT_TOKEN: 'dummy-token' } as any,
      null,
      {
        confluenceScore: 88,
        mvrvZScore: 0.2,
        funding8hPct: 0.005,
        etfNetFlowM: 150,
        mempoolFeeSat: 3,
        btcPriceUsd: 65000,
      },
      nowMs
    );
    expect(firstPass.triggered).toBe(5);
    expect(sentPayloads).toHaveLength(5);

    // Second pass within 12h cooldown must trigger 0
    const secondPass = await evaluateCustomAlertsCron(
      { DB: db, TELEGRAM_BOT_TOKEN: 'dummy-token' } as any,
      null,
      {
        confluenceScore: 88,
        mvrvZScore: 0.2,
        funding8hPct: 0.005,
        etfNetFlowM: 150,
        mempoolFeeSat: 3,
        btcPriceUsd: 65000,
      },
      nowMs + 2 * 3600_000
    );
    expect(secondPass.triggered).toBe(0);
  });

  it('sendTelegramMessage trims CRLF tokens and logs status/detail without leaking token', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const seenUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        seenUrls.push(String(input));
        return new Response(JSON.stringify({ ok: false, error_code: 401, description: 'Unauthorized' }), {
          status: 401,
        });
      })
    );

    const ok = await sendTelegramMessage('secret-token-xyz\r\n', '123456789', '<b>Hello</b>');
    expect(ok).toBe(false);
    expect(seenUrls).toHaveLength(1);
    expect(seenUrls[0]).toBe('https://api.telegram.org/botsecret-token-xyz/sendMessage');
    expect(errSpy).toHaveBeenCalledTimes(1);
    const logged = String(errSpy.mock.calls[0]?.[0] || '');
    expect(logged).toContain('status=401');
    expect(logged).toContain('Unauthorized');
    expect(logged).not.toContain('secret-token-xyz');
  });

  it('handleTelegramWebhook serves /status instantly without AI and sets X-TG-Sent header', async () => {
    const sentBodies: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const u = String(input);
        if (u.includes('api.telegram.org') && u.endsWith('/sendMessage')) {
          sentBodies.push(JSON.parse(String(init?.body || '{}')));
          return new Response(JSON.stringify({ ok: true, result: { message_id: 900 } }), { status: 200 });
        }
        if (u.includes('api.telegram.org') && u.endsWith('/setMyCommands')) {
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response('not found', { status: 404 });
      })
    );

    const terminalState = {
      updatedAt: Date.now(),
      live: {
        price: 45123,
        priceChange24h: 1.5,
        p2pUsdtVnd: 26300,
        officialUsdVnd: 26000,
        mempool: { fastestFee: 4, halfHourFee: 3, economyFee: 2 },
        fearGreed: { value: 28, labelVi: 'Sợ Hãi', labelEn: 'Fear' },
      },
      quant: {
        sma200w: 68823,
        realizedPrice: 54000,
        trueMarketMean: 72000,
        mvrv: 0.84,
        ahr999: 0.65,
        modAhr999: 0.65,
        mayerMultiple: 0.72,
        rsi14: 38,
        institutional: {
          kellyMultiplier: 1.2,
          payoffRatio: 2.1,
          regimeResult: {
            regime: 'ACCUMULATION_CAPITULATION',
            probabilityPct: 75,
            probabilities: { DISTRIBUTION_BEAR: 18 },
            labelVi: 'Tích Lũy',
            labelEn: 'Accumulation',
          },
          cone90d: { p10: 30000, p25: 38000, p50: 55000, p75: 70000, p90: 85000 },
        },
        effectiveGate: {
          gateState: 'DEEP_DISCOUNT_UNCONFIRMED',
          appliedMultiplier: 0.8,
          isHardGateLocked: true,
          labelVi: 'Chiết khấu sâu',
        },
      },
    };

    const mockDb = {
      prepare(sql: string) {
        let bindings: any[] = [];
        return {
          bind(...args: any[]) {
            bindings = args;
            return this;
          },
          async run() {
            return { meta: { changes: 0 } };
          },
          async all<T>() {
            return { results: [] as T[] };
          },
          async first<T>() {
            if (sql.includes('edge_json_cache') && bindings[0] === 'terminal_state_v4') {
              return {
                cache_key: 'terminal_state_v4',
                payload_json: JSON.stringify(terminalState),
                updated_at: terminalState.updatedAt,
              } as unknown as T;
            }
            if (sql.includes('edge_json_cache') && bindings[0] === 'tg_commands_ver_v9') {
              return {
                cache_key: 'tg_commands_ver_v9',
                payload_json: JSON.stringify({ version: 'v9.1' }),
                updated_at: terminalState.updatedAt,
              } as unknown as T;
            }
            if (sql.includes('FROM user_profiles')) {
              return {
                telegram_chat_id: '1962417775',
                lang: 'vi',
                mode: 'simple',
                dca_frequency: 'weekly',
                monthly_budget: 500,
                min_confluence_score: 75,
                max_mempool_fee: 10,
                updated_at: terminalState.updatedAt,
              } as unknown as T;
            }
            return null as unknown as T;
          },
        };
      },
    } as unknown as D1Database;

    const aiRun = vi.fn();
    const res = await handleTelegramWebhook(
      new Request('https://btc-macro-edge-worker.example/api/telegram-webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-telegram-bot-api-secret-token': 'wh-sec-123',
        },
        body: JSON.stringify({ message: { chat: { id: 1962417775 }, text: '/status' } }),
      }),
      {
        DB: mockDb,
        AI: { run: aiRun } as any,
        ENVIRONMENT: 'production',
        TELEGRAM_WEBHOOK_SECRET: 'wh-sec-123\r\n',
        TELEGRAM_BOT_TOKEN: 'bot-tok-456\r\n',
      } as any
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('X-TG-Sent')).toBe('1');
    expect(aiRun).not.toHaveBeenCalled();
    expect(sentBodies).toHaveLength(1);
    expect(sentBodies[0].text).toContain('$45,123');
    // A stored 0.80 must not override the tighter missing-flow limit of 1.20 * 0.62.
    expect(sentBodies[0].text).toContain('0.74x');
    expect(sentBodies[0].text).not.toContain('0.80x');
    expect(sentBodies[0].text).toContain('/status');
  });
});
