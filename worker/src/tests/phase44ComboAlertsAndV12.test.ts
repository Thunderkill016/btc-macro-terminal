import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  buildComboPresetConditions,
  createComboAlert,
  deleteComboAlert,
  evaluateComboAlertsCron,
  evaluateComboConditions,
  listComboAlerts,
  MAX_COMBO_ALERTS_PER_CHAT,
  validateComboConditions,
  type ComboAlertSsotSnapshot,
} from '../cron/comboAlerts';
import { MAX_DM_FANOUT_PER_INVOCATION } from '../cron/alerts';
import {
  getPortfolioSummary,
  logSpotTransactionsBatch,
} from '../telegram/userRepo';
import { issueTelegramLinkToken } from '../telegram/chatAuthToken';
import worker from '../index';
import type { Env } from '../core/types';

function createMockDb() {
  const comboRows = new Map<string, any>();
  const txRows: any[] = [];
  const watchWallets = new Map<string, any>();
  const tokens = new Map<string, { chat_id: string; expires_at: number }>();
  const profiles = new Map<string, any>();
  const cacheRows = new Map<string, { data: string; updated_at: number }>();
  let nextTxId = 1;

  const db = {
    prepare(sql: string) {
      const s = sql.replace(/\s+/g, ' ').trim();
      let bound: any[] = [];
      const stmt = {
        bind(...args: any[]) {
          bound = args;
          return stmt;
        },
        async run() {
          if (/^CREATE /i.test(s)) return { meta: { changes: 0 } };
          if (/^INSERT INTO combo_alerts/i.test(s)) {
            const [id, chat_id, name, conditions_json, cooldown_hours, created_at] = bound;
            comboRows.set(id, {
              id,
              chat_id,
              name,
              conditions_json,
              logic: 'AND',
              cooldown_hours,
              last_triggered_at: null,
              enabled: 1,
              created_at,
            });
            return { meta: { changes: 1 } };
          }
          if (/^UPDATE combo_alerts SET enabled/i.test(s)) {
            const [enabled, id, chatId] = bound;
            const row = comboRows.get(id);
            if (!row || row.chat_id !== chatId) return { meta: { changes: 0 } };
            row.enabled = enabled;
            return { meta: { changes: 1 } };
          }
          if (/^UPDATE combo_alerts SET last_triggered_at/i.test(s)) {
            const [iso, id] = bound;
            const row = comboRows.get(id);
            if (!row) return { meta: { changes: 0 } };
            row.last_triggered_at = iso;
            return { meta: { changes: 1 } };
          }
          if (/^DELETE FROM combo_alerts/i.test(s)) {
            const [id, chatId] = bound;
            const row = comboRows.get(id);
            if (!row || row.chat_id !== chatId) return { meta: { changes: 0 } };
            comboRows.delete(id);
            return { meta: { changes: 1 } };
          }
          if (/^INSERT INTO spot_portfolio_transactions/i.test(s)) {
            const [telegram_chat_id, side, usd_amount, btc_price, btc_amount, created_at] = bound;
            txRows.push({ id: nextTxId++, telegram_chat_id, side, usd_amount, btc_price, btc_amount, created_at });
            return { meta: { changes: 1 } };
          }
          if (/^INSERT INTO user_watch_wallets/i.test(s)) {
            const [telegram_chat_id, address, label, last_confirmed_sats, last_utxo_count, created_at, updated_at] = bound;
            watchWallets.set(`${telegram_chat_id}:${address}`, {
              telegram_chat_id,
              address,
              label,
              last_confirmed_sats,
              last_utxo_count,
              created_at,
              updated_at,
            });
            return { meta: { changes: 1 } };
          }
          if (/^DELETE FROM user_watch_wallets WHERE telegram_chat_id = \? AND/i.test(s)) {
            const [chatId, addr, lbl] = bound;
            let changes = 0;
            for (const [k, w] of watchWallets.entries()) {
              if (w.telegram_chat_id === chatId && (w.address === addr || String(w.label).toLowerCase() === String(lbl).toLowerCase())) {
                watchWallets.delete(k);
                changes++;
              }
            }
            return { meta: { changes } };
          }
          if (/^INSERT OR REPLACE INTO edge_json_cache|^INSERT INTO edge_json_cache/i.test(s)) {
            const [key, data, updated_at] = bound;
            cacheRows.set(String(key), { data: String(data), updated_at: Number(updated_at) || Date.now() });
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        },
        async first<T = any>(): Promise<T | null> {
          if (/FROM user_profiles WHERE telegram_chat_id = \?/i.test(s)) {
            return (profiles.get(String(bound[0])) || null) as T | null;
          }
          if (/FROM edge_json_cache/i.test(s)) {
            const row = cacheRows.get(String(bound[0]));
            return (row ? { cache_key: bound[0], payload: row.data, updated_at: row.updated_at, data: row.data } : null) as T | null;
          }
          return null;
        },
        async all<T = any>(): Promise<{ results: T[] }> {
          if (/FROM combo_alerts WHERE chat_id = \?/i.test(s)) {
            const list = [...comboRows.values()].filter((r) => r.chat_id === bound[0]);
            return { results: list as T[] };
          }
          if (/FROM combo_alerts WHERE enabled = 1/i.test(s)) {
            const list = [...comboRows.values()].filter((r) => r.enabled === 1);
            return { results: list as T[] };
          }
          if (/FROM spot_portfolio_transactions/i.test(s)) {
            const list = txRows.filter((r) => r.telegram_chat_id === bound[0]);
            return { results: list as T[] };
          }
          if (/FROM user_watch_wallets/i.test(s)) {
            const list = [...watchWallets.values()].filter((r) => r.telegram_chat_id === bound[0]);
            return { results: list as T[] };
          }
          return { results: [] };
        },
      };
      return stmt;
    },
    async batch(stmts: any[]) {
      const out = [];
      for (const st of stmts) out.push(await st.run());
      return out;
    },
    _comboRows: comboRows,
    _profiles: profiles,
    _cacheRows: cacheRows,
    _tokens: tokens,
    _txRows: txRows,
  };
  return db as unknown as D1Database & typeof db;
}

function makeEnv(db: any): Env {
  return {
    DB: db,
    TELEGRAM_BOT_TOKEN: '123456:FAKE_TEST_TOKEN',
    TELEGRAM_WEBHOOK_SECRET: 'test-webhook-secret',
    ADMIN_API_SECRET: 'test-admin-secret',
    ENVIRONMENT: 'test',
  } as Env;
}

const baseSsot: ComboAlertSsotSnapshot = {
  confluenceScore: 80,
  mvrvZScore: 0.1,
  funding8hPct: -0.015,
  etfNetFlowM: 150,
  mempoolFeeSat: 3,
  btcPriceUsd: 46500,
  skew25dPct: 9.2,
  oiChange24hPct: -6.5,
};

describe('Atoryn v12: Combo Alerts, Watch-Wallet & Spot Batch APIs', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-26T12:00:00Z')); // 19:00 VN (outside 16..0 UTC quiet? Wait 12 UTC is outside 16..0)
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
  });

  it('validates and enforces AND logic with fail-closed nulls', () => {
    expect(validateComboConditions([{ metricKey: 'btc_price_usd', operator: 'lte', threshold: 47000 }])).toBeNull();
    const conds = validateComboConditions([
      { metricKey: 'btc_price_usd', operator: 'lte', threshold: 47000 },
      { metricKey: 'funding_8h_pct', operator: 'lt', threshold: 0 },
    ]);
    expect(conds).toHaveLength(2);
    expect(evaluateComboConditions(conds!, baseSsot).matched).toBe(true);
    expect(evaluateComboConditions(conds!, { ...baseSsot, funding8hPct: 0.005 }).matched).toBe(false);
    // Fail-closed when one metric is null
    expect(evaluateComboConditions(conds!, { ...baseSsot, funding8hPct: null }).matched).toBe(false);
  });

  it('enforces max 3 combo alerts per chat and supports presets + delete', async () => {
    const db = createMockDb();
    const p1 = buildComboPresetConditions('dip_neg_funding', 49200)!;
    const p2 = buildComboPresetConditions('score_etf_inflow', 49200)!;
    const p3 = buildComboPresetConditions('funding_skew_flush', 49200)!;

    expect((await createComboAlert(db, { chatId: '1962417775', name: 'P1', conditions: p1.conditions })).ok).toBe(true);
    expect((await createComboAlert(db, { chatId: '1962417775', name: 'P2', conditions: p2.conditions })).ok).toBe(true);
    expect((await createComboAlert(db, { chatId: '1962417775', name: 'P3', conditions: p3.conditions })).ok).toBe(true);

    const extra = await createComboAlert(db, { chatId: '1962417775', name: 'P4', conditions: p1.conditions });
    expect(extra.ok).toBe(false);
    const list = await listComboAlerts(db, '1962417775');
    expect(list).toHaveLength(MAX_COMBO_ALERTS_PER_CHAT);
    expect(await deleteComboAlert(db, list[0].id, '1962417775')).toBe(true);
    expect(await listComboAlerts(db, '1962417775')).toHaveLength(2);
  });

  it('respects quiet hours, cooldown, and 30-DM fan-out cap in cron', async () => {
    const db = createMockDb();
    const env = makeEnv(db);
    const sentTo: string[] = [];
    globalThis.fetch = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      sentTo.push(String(body.chat_id));
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 });
    }) as any;

    const p = buildComboPresetConditions('score_etf_inflow', 50000)!;
    // 1 user inside quiet hours (12 UTC is inside 10..15 UTC)
    db._profiles.set('900001', { lang: 'vi', quiet_start_utc: 10, quiet_end_utc: 15 });
    await createComboAlert(db, { chatId: '900001', name: 'Quiet', conditions: p.conditions, cooldownHours: 12 });

    // 35 eligible users -> capped at 30
    for (let i = 0; i < 35; i++) {
      await createComboAlert(db, {
        chatId: String(800000 + i),
        name: `U${i}`,
        conditions: p.conditions,
        cooldownHours: 12,
      });
    }

    const res1 = await evaluateComboAlertsCron(env, null, baseSsot, Date.now());
    expect(res1.evaluated).toBe(36);
    expect(sentTo.includes('900001')).toBe(false);
    expect(sentTo.length).toBeLessThanOrEqual(MAX_DM_FANOUT_PER_INVOCATION);

    // Run 1 capped 30 due rules [900001 (quiet, skipped), U0..U28 (29 sent)].
    // Run 2 picks up [900001 (still quiet, skipped), U29..U34 (6 sent)].
    const firstBatchCount = sentTo.length;
    expect(firstBatchCount).toBe(29);
    await evaluateComboAlertsCron(env, null, baseSsot, Date.now() + 60_000);
    expect(sentTo.length - firstBatchCount).toBe(6);
  });

  it('computes accurate WAC across bulk Spot CSV batch imports', async () => {
    const db = createMockDb();
    const env = makeEnv(db);
    const { inserted } = await logSpotTransactionsBatch(env, '1962417775', [
      { side: 'BUY', usdAmount: 1000, btcPrice: 50000, createdAt: 1700000001000 },
      { side: 'BUY', usdAmount: 1000, btcPrice: 100000, createdAt: 1700000002000 },
      { side: 'SELL', usdAmount: 1000, btcPrice: 100000, createdAt: 1700000003000 },
    ]);
    expect(inserted).toBe(3);
    const summary = await getPortfolioSummary(env, '1962417775', 80000);
    expect(summary).not.toBeNull();
    // Bought 0.02 + 0.01 = 0.03 BTC ($2000 cost -> WAC $66,666.67); Sold 0.01 BTC -> 0.02 BTC left
    expect(summary!.totalBtc).toBeCloseTo(0.02, 6);
    expect(summary!.avgCostBasis).toBeCloseTo(2000 / 0.03, 1);
  });

  it('gates /api/alerts/combo, /api/telegram/watch-wallet & /api/telegram/spot-tx-batch behind auth and blocks xpub', async () => {
    const db = createMockDb();
    const env = makeEnv(db);
    const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as any;

    // 401 without token
    const rUnauth1 = await worker.fetch(
      new Request('https://btc-macro-edge-worker.thunderkill016.workers.dev/api/alerts/combo?chatId=1962417775'),
      env,
      ctx
    );
    expect(rUnauth1.status).toBe(401);

    const rUnauth2 = await worker.fetch(
      new Request('https://btc-macro-edge-worker.thunderkill016.workers.dev/api/telegram/watch-wallet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatId: '1962417775', action: 'add', address: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh' }),
      }),
      env,
      ctx
    );
    expect(rUnauth2.status).toBe(401);

    // Authorized via admin secret -> test xpub blocked, valid bc1q allowed, >100 batch rejected
    const adminHeaders = { 'Content-Type': 'application/json', 'X-Admin-Secret': 'test-admin-secret' };

    const rXpub = await worker.fetch(
      new Request('https://btc-macro-edge-worker.thunderkill016.workers.dev/api/telegram/watch-wallet', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          chatId: '1962417775',
          action: 'add',
          address: 'xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8',
        }),
      }),
      env,
      ctx
    );
    expect(rXpub.status).toBe(400);

    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ chain_stats: { funded_txo_sum: 25000000, spent_txo_sum: 0, funded_txo_count: 1, spent_txo_count: 0 } }), { status: 200 })
    ) as any;

    const rAdd = await worker.fetch(
      new Request('https://btc-macro-edge-worker.thunderkill016.workers.dev/api/telegram/watch-wallet', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          chatId: '1962417775',
          action: 'add',
          address: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh',
          label: 'Ledger',
        }),
      }),
      env,
      ctx
    );
    expect(rAdd.status).toBe(200);
    const addJson = (await rAdd.json()) as any;
    expect(addJson.watchWallets).toHaveLength(1);

    const rTooMany = await worker.fetch(
      new Request('https://btc-macro-edge-worker.thunderkill016.workers.dev/api/telegram/spot-tx-batch', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          chatId: '1962417775',
          rows: Array.from({ length: 101 }, () => ({ side: 'BUY', usdAmount: 100, btcPrice: 50000 })),
        }),
      }),
      env,
      ctx
    );
    expect(rTooMany.status).toBe(400);

    // Issue owner token check still valid helper signature
    expect(typeof issueTelegramLinkToken).toBe('function');
  });
});
