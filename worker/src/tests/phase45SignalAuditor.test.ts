import { describe, expect, it } from 'vitest';
import {
  computeSignalRiskMath,
  extractForwardMeta,
  formatSignalAuditMessage,
  isForwardedTelegramMessage,
  lookupChannelReputation,
  parseForwardedSignal,
  parseTelegramPostLink,
  type LiveChannelIntegrity,
} from '../telegram/signalAuditor';

describe('Phase 45 — @AtorynBot Forward-to-Audit & /soi Signal Inspector', () => {
  it('parses English structured futures signal (CRYPTOPRIME70 style)', () => {
    const text = `⚡️ #ZKC/USDT ⚡️
🟢 LONG
🌐 Leverage: Cross 25x
👉 Entry Price : 0.0199
🚀 Targets: 0.0203 - 0.021 - 0.0218 - 0.0239
❌ Stop Loss: 0.0172`;
    const p = parseForwardedSignal(text);
    expect(p.postType).toBe('SIGNAL');
    expect(p.coin).toBe('ZKC');
    expect(p.pair).toBe('ZKC/USDT');
    expect(p.side).toBe('long');
    expect(p.leverage).toBe(25);
    expect(p.entry).toBeCloseTo(0.0199, 5);
    expect(p.sl).toBeCloseTo(0.0172, 5);
    expect(p.tps.slice(0, 3)).toEqual([0.0203, 0.021, 0.0218]);
    expect(p.levelValid).toBe(true);
    expect(p.flags.some((f) => f.includes('25x'))).toBe(true);
  });

  it('parses Persian signal with entry range and multiple TPs (lmbloodi style)', () => {
    const text = `💠 $SUI/USDT ➟ SHORT 📉
نقطه ورود | ENTRY 🚩
➥ ۰.۵۸۱۸ - ۰.۵۸۲۶ ✅
حد سود | TARGETS 🔖
➥ TP1: 0.5769 💰
➥ TP2: 0.5635 💰
حد ضرر | STOP LOSS: 0.5910`;
    const p = parseForwardedSignal(text);
    expect(p.postType).toBe('SIGNAL');
    expect(p.coin).toBe('SUI');
    expect(p.side).toBe('short');
    expect(p.entryLow).toBeCloseTo(0.5818, 4);
    expect(p.entryHigh).toBeCloseTo(0.5826, 4);
    expect(p.entry).toBeCloseTo(0.5822, 4);
    expect(p.sl).toBeCloseTo(0.591, 4);
    expect(p.tps).toEqual([0.5769, 0.5635]);
    expect(p.levelValid).toBe(true);
  });

  it('flags missing SL, hindsight boasts, and extreme BTC entry deviation', () => {
    const noSl = parseForwardedSignal('BTC LONG Entry 50000 TP 54000');
    expect(noSl.postType).toBe('SIGNAL');
    expect(noSl.levelValid).toBe(false);
    expect(noSl.flags.some((f) => f.includes('THIẾU STOP LOSS'))).toBe(true);

    const boast = parseForwardedSignal('#CHIP LONG TARGET 01 HIT ✅ ROI: +327.48% Leverage: 50X');
    expect(boast.postType).toBe('HINDSIGHT_CLAIM');
    expect(boast.flags.some((f) => f.includes('50x'))).toBe(true);

    const staleBtc = parseForwardedSignal('BTC LONG Entry 95000 SL 92000 TP 102000', 49300);
    expect(staleBtc.flags.some((f) => f.includes('Spot hiện tại'))).toBe(true);
  });

  it('computes 1% risk sizing, R:R, and 0/0.5/1/2% slippage stress table', () => {
    const p = parseForwardedSignal('BTC LONG Entry 50000 SL 49000 TP 53000 50x', 50000);
    const math = computeSignalRiskMath(p, 10000, 1, 0.05);
    expect(math).not.toBeNull();
    expect(math!.riskBudgetUsd).toBe(100);
    expect(math!.slippage).toHaveLength(4);
    expect(math!.slippage[0].lossUsd).toBeCloseTo(100, 1);
    expect(math!.slippage[0].exceedsBudget).toBe(false);
    expect(math!.slippage[3].lossUsd).toBeGreaterThan(math!.slippage[0].lossUsd);
    expect(math!.slippage[3].exceedsBudget).toBe(true);
    expect(math!.rrTp1!).toBeGreaterThan(2.5);
    // 50x approx liq move ~1.8% vs 2% SL distance -> liquidation-before-SL warning condition
    expect(math!.riskDistancePct).toBeGreaterThan(math!.approxLiqMovePct! * 0.85);
  });

  it('detects Radar verified channels, lookalike trap, cross-source divergence, and live integrity', () => {
    const liveSample: LiveChannelIntegrity[] = [
      {
        handle: 'SepantaSignals',
        telegramId: 2172370135,
        ok: true,
        checked: Date.now(),
        error: null,
        edits: 2,
        missing: 1,
        wider: 0,
        review: 3,
        pending: 1,
        closedPairs: 2,
        pnl: [-10, -5, -12, -8],
        delta: 2,
      },
    ];

    const sep = lookupChannelReputation(
      { isForwarded: true, handle: 'SepantaSignals', chatId: -1002172370135, title: 'Sepanta', postId: 12, dateSec: 0, originType: 'channel' },
      liveSample
    );
    expect(sep.status).toBe('RADAR_VERIFIED');
    expect(sep.radar?.rank).toBe(2);
    expect(sep.live?.edits).toBe(2);
    expect(sep.live?.missing).toBe(1);

    const lookalike = lookupChannelReputation({
      isForwarded: true,
      handle: 'WhalesStrom',
      chatId: -1002018184696,
      title: 'WHALES STORM',
      postId: 99,
      dateSec: 0,
      originType: 'channel',
    });
    expect(lookalike.status).toBe('LOOKALIKE_ALERT');
    expect(lookalike.warningVi).toContain('WhalesStorm');

    const div = lookupChannelReputation({
      isForwarded: true,
      handle: 'eveningtrader',
      chatId: null,
      title: 'Evening Trader',
      postId: 1,
      dateSec: 0,
      originType: 'channel',
    });
    expect(div.status).toBe('DIVERGENT_CROSS_SOURCE');
  });

  it('extracts modern forward_origin & legacy forward_from_chat safely and validates t.me links', () => {
    const modern = {
      forward_origin: {
        type: 'channel',
        chat: { id: -1004322424895, title: 'CRYPTO PRIME', username: 'CRYPTOPRIME70' },
        message_id: 555,
        date: 1798280000,
      },
    };
    expect(isForwardedTelegramMessage(modern)).toBe(true);
    const meta = extractForwardMeta(modern);
    expect(meta.handle).toBe('CRYPTOPRIME70');
    expect(meta.postId).toBe(555);

    const legacy = { forward_from_chat: { id: -1002172370135, username: 'SepantaSignals', title: 'Sepanta' }, forward_from_message_id: 77 };
    expect(extractForwardMeta(legacy).handle).toBe('SepantaSignals');

    expect(parseTelegramPostLink('https://t.me/CRYPTOPRIME70/123')).toEqual({ handle: 'CRYPTOPRIME70', postId: 123 });
    expect(parseTelegramPostLink('https://t.me/s/SepantaSignals/456?single')).toEqual({ handle: 'SepantaSignals', postId: 456 });
    expect(parseTelegramPostLink('https://evil.com/CRYPTOPRIME70/123')).toBeNull();
    expect(parseTelegramPostLink('https://t.me/../../etc/passwd')).toBeNull();
  });

  it('renders escaped HTML Telegram audit report with slippage table', () => {
    const meta = extractForwardMeta({ forward_origin: { type: 'channel', chat: { id: -1002172370135, username: 'SepantaSignals', title: 'Sepanta <VIP>' }, message_id: 42, date: 0 } });
    const parsed = parseForwardedSignal('BTC LONG Entry 50000 SL 49000 TP 53000 10x', 50000);
    const risk = computeSignalRiskMath(parsed, 10000, 1, 0.05);
    const rep = lookupChannelReputation(meta);
    const html = formatSignalAuditMessage(meta, parsed, risk, rep, 'vi');
    expect(html).toContain('SOI KÈO TỰ ĐỘNG');
    expect(html).toContain('Radar #2/12');
    expect(html).toContain('0.5%');
    expect(html).toContain('2%');
    expect(html).not.toContain('<VIP>');
  });
});
