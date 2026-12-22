import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import worker from '../index';
import { checkEdgeRateLimit, isAuthorizedAdminRequest } from '../core/security';
import { CANONICAL_MODEL_VER } from '../services/forecastLedgerService';
import { scoreMaturedForecastLedger30d } from '../services/mcpServerService';

describe('Phase 43 (P1 Đợt 2): Atomic Rate Limit, Secret Separation, Ledger v6.7, Gate-DCA & No Hardcoded Fallbacks', () => {
  it('P1-5: isolates ADMIN_API_SECRET strictly from TELEGRAM_WEBHOOK_SECRET', () => {
    const url = new URL('https://btc.thunderkill016.workers.dev/api/v1/reports');
    const envOnlyTg = {
      ENVIRONMENT: 'production',
      TELEGRAM_WEBHOOK_SECRET: 'tg-secret-only-1234',
    } as any;

    expect(
      isAuthorizedAdminRequest(
        new Request(url, {
          headers: { 'X-Telegram-Bot-Api-Secret-Token': 'tg-secret-only-1234' },
        }),
        url,
        envOnlyTg
      )
    ).toBe(false);

    const envBoth = {
      ENVIRONMENT: 'production',
      ADMIN_API_SECRET: 'real-admin-secret-9999',
      TELEGRAM_WEBHOOK_SECRET: 'tg-secret-only-1234',
    } as any;

    expect(
      isAuthorizedAdminRequest(
        new Request(url, { headers: { 'X-Admin-Secret': 'tg-secret-only-1234' } }),
        url,
        envBoth
      )
    ).toBe(false);
    expect(
      isAuthorizedAdminRequest(
        new Request(url, { headers: { 'X-Admin-Secret': 'real-admin-secret-9999' } }),
        url,
        envBoth
      )
    ).toBe(true);
  });

  it('P1-5: atomic UPSERT rate limit fails closed (503) on D1 error for AI/write routes', async () => {
    const brokenDb = {
      prepare() {
        return {
          bind() {
            return this;
          },
          async first() {
            throw new Error('D1_OUTAGE');
          },
          async run() {
            throw new Error('D1_OUTAGE');
          },
        };
      },
    } as unknown as D1Database;

    const env = { DB: brokenDb, ENVIRONMENT: 'production' } as any;
    const rl = await checkEdgeRateLimit(brokenDb, env, 'ai_chat:1.2.3.4', 30, 600_000, {
      failClosed: true,
    });
    expect(rl.allowed).toBe(false);
    expect(rl.unavailable).toBe(true);

    const aiRes = await worker.fetch(
      new Request('https://btc.thunderkill016.workers.dev/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'hi' }),
      }),
      env
    );
    expect(aiRes.status).toBe(503);
  });

  it('P1-1: bumps CANONICAL_MODEL_VER to v6.7-rw-hardgate-sha256', () => {
    expect(CANONICAL_MODEL_VER).toBe('v6.7-rw-hardgate-sha256');
  });

  it('P1-2: computes apples-to-apples Hard Gate DCA benchmark sorted by full ISO timestamp', () => {
    const out = scoreMaturedForecastLedger30d(
      [
        { date_utc: '2026-12-05', spot_price: 60000, confluence_score: 85 },
        { date_utc: '2026-12-06', timestamp_utc: '2026-12-06T08:00:00Z', spot_price: 48000, confluence_score: 88 },
        { date_utc: '2026-12-10', spot_price: 44000, confluence_score: 88 },
      ],
      46000,
      // Out-of-order DESC rows on the same day (1.25 glitch before 0.8 settled)
      [
        { date_utc: '2026-12-07', timestamp_utc: '2026-12-07T13:00:00Z', applied_multiplier: 0.8 },
        { date_utc: '2026-12-07', timestamp_utc: '2026-12-07T12:50:00Z', applied_multiplier: 1.25 },
        { date_utc: '2026-12-06', timestamp_utc: '2026-12-06T07:00:00Z', applied_multiplier: 0.8 },
      ]
    );
    expect(out.dca_benchmark?.gate_covered_days).toBe(2);
    expect(out.dca_benchmark?.gate_avg_multiplier).toBe(0.8);
    expect(out.dca_benchmark?.gate_dca_total_invested_usd).toBe(160);
    // Constant 0.8x over the exact same 2-day window has 0.00% alpha vs Equal-DCA 1.0x!
    expect(out.dca_benchmark?.gate_alpha_vs_equal_dca_pct).toBe(0);
    expect(out.dca_benchmark?.verdict_vi).toContain('cùng cửa sổ');
  });

  it('P1-3: removes hardcoded 53950/68033/72000 fallbacks from live ogCardService and edgeStateReader', () => {
    const ogSrc = readFileSync(resolve(process.cwd(), 'worker/src/services/ogCardService.ts'), 'utf8');
    const esSrc = readFileSync(resolve(process.cwd(), 'worker/src/telegram/edgeStateReader.ts'), 'utf8');
    expect(ogSrc).not.toContain('53950');
    expect(ogSrc).not.toContain('72000');
    expect(esSrc).not.toContain('53950');
    expect(esSrc).not.toContain('68033');
    expect(esSrc).not.toContain('72000');
  });
});
