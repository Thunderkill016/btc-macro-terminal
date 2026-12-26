import { describe, expect, it } from 'vitest';
import {
  computeRegimeDna,
  validatePaperTradeInput,
  type PaperJournalTradeRow,
} from '../services/paperJournalService';
import worker from '../index';

describe('Phase 47 — Cloud Paper Journal, Regime DNA & Anti-Tilt Guardrail', () => {
  it('validates paper trade payload and rejects invalid inputs', () => {
    const ok = validatePaperTradeInput({
      chatId: '1962417775',
      side: 'long',
      lev: 5,
      marginUsd: 1000,
      entryPrice: 49000,
      exitPrice: 51000,
      pnlUsd: 199.5,
      roePct: 19.95,
      closeReason: 'TP',
      emotionTag: 'DISCIPLINED',
      ctxCycleScore: 85.3,
      ctxFunding8hPct: -0.005,
      ctxGateMult: 0.8,
      ctxFearGreed: 15,
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.row.side).toBe('LONG');
      expect(ok.row.emotion_tag).toBe('DISCIPLINED');
      expect(ok.row.ctx_cycle_score).toBe(85.3);
    }

    expect(validatePaperTradeInput({ chatId: '1', side: 'INVALID', lev: 5, marginUsd: 100, entryPrice: 50000, exitPrice: 51000, pnlUsd: 10, roePct: 10 }).ok).toBe(false);
    expect(validatePaperTradeInput({ chatId: '1', side: 'LONG', lev: 200, marginUsd: 100, entryPrice: 50000, exitPrice: 51000, pnlUsd: 10, roePct: 10 }).ok).toBe(false);
  });

  it('computes Regime DNA buckets, post-loss revenge trades & Anti-Tilt daily lock', () => {
    const now = Date.parse('2026-12-26T10:00:00Z');
    const row = (id: string, pnl: number, minsAgo: number, funding: number, score: number, emo: PaperJournalTradeRow['emotion_tag'], openDurMin = 10): PaperJournalTradeRow => ({
      id,
      chat_id: '1962417775',
      side: 'LONG',
      lev: 5,
      margin_usd: 1000,
      entry_price: 50000,
      exit_price: pnl >= 0 ? 51000 : 49000,
      sl_price: 49000,
      tp_price: 52000,
      pnl_usd: pnl,
      roe_pct: pnl / 10,
      close_reason: pnl >= 0 ? 'TP' : 'SL',
      emotion_tag: emo,
      note: null,
      ctx_cycle_score: score,
      ctx_funding_8h_pct: funding,
      ctx_gate_mult: 0.8,
      ctx_fear_greed: 20,
      ctx_magnet_dist_pct: -2.5,
      opened_at: now - (minsAgo + openDurMin) * 60_000,
      closed_at: now - minsAgo * 60_000,
    });

    const trades = [
      row('t3', -160, 15, 0.025, 35, 'REVENGE', 5), // opened right after t2 closed
      row('t2', -120, 30, 0.02, 50, 'FOMO', 10),
      row('t1', 200, 300, -0.005, 82, 'DISCIPLINED', 20),
    ];

    const dna = computeRegimeDna(trades, { daily_loss_limit_usd: 250, weekly_loss_limit_usd: 750, max_trades_per_day: 5 }, now);
    // Today PnL = -160 - 120 + 200 = -80 (not locked by daily limit if +200 was today)
    expect(dna.total).toBe(3);
    expect(dna.wins).toBe(1);
    expect(dna.losses).toBe(2);
    expect(dna.currentLossStreak).toBe(2);
    expect(dna.postLossTrades.count).toBe(1);
    expect(dna.postLossTrades.netPnlUsd).toBe(-160);
    expect(dna.byFunding.find((b) => b.key === 'neg')?.winRatePct).toBe(100);
    expect(dna.byFunding.find((b) => b.key === 'hot')?.winRatePct).toBe(0);
    expect(dna.byCycleZone.find((b) => b.key === 'disc')?.netPnlUsd).toBe(200);
    expect(dna.byEmotion.find((b) => b.key === 'REVENGE')?.netPnlUsd).toBe(-160);

    // Lower daily loss limit triggers lock
    const locked = computeRegimeDna(trades, { daily_loss_limit_usd: 50, weekly_loss_limit_usd: 750, max_trades_per_day: 5 }, now);
    expect(locked.guardrail.isLocked).toBe(true);
    expect(locked.guardrail.lockedReason).toBe('DAILY_LOSS_LIMIT');
  });

  it('rejects unauthenticated access to paper journal endpoints with 401', async () => {
    const res = await worker.fetch(
      new Request('https://btc-macro-edge-worker.thunderkill016.workers.dev/api/telegram/paper-journal?chatId=1962417775'),
      { DB: {} as any, ENVIRONMENT: 'production', ADMIN_API_SECRET: 'test-admin-secret' } as any,
      { waitUntil: () => {}, passThroughOnException: () => {} } as any
    );
    expect(res.status).toBe(401);
  });
});
