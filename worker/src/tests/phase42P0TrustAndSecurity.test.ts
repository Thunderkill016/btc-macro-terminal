import { describe, expect, it } from 'vitest';
import worker from '../index';
import { computeCanonicalForwardBand } from '../../../src/domain/quant/canonicalForwardBand';
import { issueTelegramLinkToken, verifyTelegramChatOwnerToken } from '../telegram/chatAuthToken';
import { buildPublicSnapshotData } from '../services/mcpServerService';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function createInMemoryTokenDb() {
  const tokens = new Map<string, { chat_id: string; expires_at_ms: number; created_at_ms: number }>();
  const cache = new Map<string, { payload_json: string; updated_at: number }>();
  return {
    tokens,
    cache,
    prepare(sql: string) {
      let args: any[] = [];
      const stmt = {
        bind(...b: any[]) {
          args = b;
          return stmt;
        },
        async run() {
          if (sql.includes('INSERT INTO telegram_link_tokens')) {
            tokens.set(String(args[0]), {
              chat_id: String(args[1]),
              expires_at_ms: Number(args[2]),
              created_at_ms: Number(args[3]),
            });
          } else if (sql.includes('DELETE FROM telegram_link_tokens')) {
            const cutoff = Number(args[0]);
            for (const [k, v] of tokens.entries()) {
              if (v.expires_at_ms <= cutoff) tokens.delete(k);
            }
          }
          return { success: true };
        },
        async first() {
          if (sql.includes('INTO edge_rate_limits')) {
            return { window_start_ms: Date.now(), hit_count: 1 };
          }
          if (sql.includes('FROM telegram_link_tokens')) {
            return tokens.get(String(args[0])) ?? null;
          }
          if (sql.includes('FROM edge_json_cache')) {
            return cache.get(String(args[0])) ?? null;
          }
          return null;
        },
        async all() {
          return { results: [] };
        },
      };
      return stmt;
    },
  } as unknown as D1Database & {
    tokens: Map<string, { chat_id: string; expires_at_ms: number; created_at_ms: number }>;
    cache: Map<string, { payload_json: string; updated_at: number }>;
  };
}

describe('Phase 42 (P0 Đợt 1): Trust, Auth Locks & Single Canonical Forward Band', () => {
  it('P0-1: PublicForecastLedgerSection no longer imports or generates client-side synthetic ledger rows', () => {
    const src = readFileSync(
      resolve(process.cwd(), 'src/components/research/PublicForecastLedgerSection.tsx'),
      'utf8'
    );
    expect(src).not.toContain('buildVerifiedClientForecastChain');
    expect(src).not.toContain('INITIAL_PUBLIC_FORECAST_LEDGER');
    expect(src).not.toContain('WebCrypto SHA-256 Live');
    expect(src).toContain('ledger-unavailable-banner');
  });

  it('P0-2: POST /api/v1/reports and /api/v1/experiments return 401 without admin secret', async () => {
    const db = createInMemoryTokenDb();
    const env = {
      DB: db,
      ENVIRONMENT: 'production',
      ADMIN_API_SECRET: 'super-secret-admin-key-1234',
    } as any;

    const r1 = await worker.fetch(
      new Request('https://btc.thunderkill016.workers.dev/api/v1/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Fake spam report', author: 'anon' }),
      }),
      env
    );
    expect(r1.status).toBe(401);

    const r2 = await worker.fetch(
      new Request('https://btc.thunderkill016.workers.dev/api/v1/experiments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Fake exp', experiment_type: 'alpha' }),
      }),
      env
    );
    expect(r2.status).toBe(401);
  });

  it('P0-3: /api/alerts/* rejects missing, expired, or cross-chat tokens with 401 and accepts valid owner token', async () => {
    const db = createInMemoryTokenDb();
    const env = {
      DB: db,
      ENVIRONMENT: 'production',
      ADMIN_API_SECRET: 'admin-only-secret-xyz',
    } as any;

    // 1. Issue token strictly for chat 111111
    const token111 = await issueTelegramLinkToken(db, '111111', 3600_000);
    // 2. Expired token for chat 333333
    const expired333 = await issueTelegramLinkToken(db, '333333', -1000);

    // Direct helper checks
    expect(
      await verifyTelegramChatOwnerToken(
        db,
        new Request('https://btc.thunderkill016.workers.dev/api/alerts/custom?chatId=111111', {
          headers: { 'X-Telegram-Link-Token': token111 },
        }),
        '111111'
      )
    ).toBe(true);
    expect(
      await verifyTelegramChatOwnerToken(
        db,
        new Request('https://btc.thunderkill016.workers.dev/api/alerts/custom?chatId=222222', {
          headers: { 'X-Telegram-Link-Token': token111 },
        }),
        '222222'
      )
    ).toBe(false);
    expect(
      await verifyTelegramChatOwnerToken(
        db,
        new Request('https://btc.thunderkill016.workers.dev/api/alerts/custom?chatId=333333', {
          headers: { 'X-Telegram-Link-Token': expired333 },
        }),
        '333333'
      )
    ).toBe(false);

    // Missing token -> 401 on GET /api/alerts/custom
    const noTok = await worker.fetch(
      new Request('https://btc.thunderkill016.workers.dev/api/alerts/custom?chatId=111111'),
      env
    );
    expect(noTok.status).toBe(401);

    // Cross-chat token (111111 token targeting 222222) -> 401 on POST /api/alerts/subscribe
    const crossSub = await worker.fetch(
      new Request('https://btc.thunderkill016.workers.dev/api/alerts/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Telegram-Link-Token': token111 },
        body: JSON.stringify({ chatId: '222222', minConfluenceScore: 80 }),
      }),
      env
    );
    expect(crossSub.status).toBe(401);

    // Cross-chat token -> 401 on DELETE /api/alerts/custom
    const crossDel = await worker.fetch(
      new Request('https://btc.thunderkill016.workers.dev/api/alerts/custom', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', 'X-Telegram-Link-Token': token111 },
        body: JSON.stringify({ id: 'rule-1', chatId: '222222' }),
      }),
      env
    );
    expect(crossDel.status).toBe(401);

    // Valid owner token -> 200 on GET /api/alerts/custom
    const okGet = await worker.fetch(
      new Request('https://btc.thunderkill016.workers.dev/api/alerts/custom?chatId=111111', {
        headers: { 'X-Telegram-Link-Token': token111 },
      }),
      env
    );
    expect(okGet.status).toBe(200);
  });

  it('P0-4: legacy model ID does not imply matching backtest or measured coverage', async () => {
    const band = computeCanonicalForwardBand({ spotUsd: 45420, annualVolPct: 55, horizonDays: 90 });
    expect(band.modelId).toBe('rw_student_t_calibrated');
    expect(band.isBacktested).toBe(false);
    expect(band.calibrationNote).not.toContain('80.6%');
    expect(band.p50).toBe(45420);
    expect(band.p5).toBeLessThan(band.p10);
    expect(band.p10).toBeLessThan(band.p50);
    expect(band.p50).toBeLessThan(band.p90);
    expect(band.p90).toBeLessThan(band.p95);

    const db = createInMemoryTokenDb();
    db.cache.set('terminal_state_v4', {
      updated_at: Date.now(),
      payload_json: JSON.stringify({
        live: { price: 45420, timestamp: Date.now() },
        quant: {
          mvrv: 0.91,
          sma200w: 68800,
          confluenceScore: 88,
          realizedVolPct: 55,
          institutional: {
            cone90d: { p10: 30000, p50: 58384, p90: 92000, effectiveVol: 0.55 },
          },
        },
      }),
    });

    const snap: any = await buildPublicSnapshotData({ DB: db } as any);
    expect(snap.forward_band_90d.modelId).toBe('rw_student_t_calibrated');
    expect(snap.forward_band_90d.isBacktested).toBe(false);
    expect(snap.forward_band_90d.p50).toBe(45420);
    expect(snap.ou_90d_cone.scenario_only).toBe(true);
    expect(snap.ou_90d_cone.isBacktested).toBe(false);
    expect(snap.ou_90d_cone.warning).toContain('NOT backtested');
  });
});
