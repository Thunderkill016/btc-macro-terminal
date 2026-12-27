import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildInlineSignalAuditArticle,
  buildInlineSoiHintArticle,
  buildRiskManagerDeepLink,
  computeSignalRiskMath,
  extractForwardMeta,
  formatSignalAuditMessage,
  getSignalAuditKeyboard,
  isForwardedTelegramMessage,
  lookupChannelReputation,
  looksLikeSignalQuery,
  parseForwardedSignal,
  parseTelegramPostLink,
  type LiveChannelIntegrity,
} from '../telegram/signalAuditor';
import { handleTelegramWebhook } from '../telegram/webhookHandler';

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

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('builds pre-filled Risk Manager deep links and enforces url-only buttons in groups/inline', () => {
    const meta = extractForwardMeta({
      forward_origin: {
        type: 'channel',
        chat: { id: -1004322424895, title: 'CRYPTO PRIME', username: 'CRYPTOPRIME70' },
        message_id: 101,
        date: 0,
      },
    });
    const parsed = parseForwardedSignal('BTC/USDT LONG Entry 50000 SL 48800 TP 53000 10x', 50000);
    const url = buildRiskManagerDeepLink(parsed, meta);
    const u = new URL(url);
    expect(u.searchParams.get('view')).toBe('risk');
    expect(u.searchParams.get('sym')).toBe('BTCUSDT');
    expect(u.searchParams.get('side')).toBe('Long');
    expect(u.searchParams.get('entry')).toBe('50000');
    expect(u.searchParams.get('sl')).toBe('48800');
    expect(u.searchParams.get('tp')).toBe('53000');
    expect(u.searchParams.get('src')).toBe('@CRYPTOPRIME70');

    const dmKb = getSignalAuditKeyboard('vi', { parsed, meta, isGroupOrInline: false });
    expect(JSON.stringify(dmKb)).toContain('"web_app"');

    const grpKb = getSignalAuditKeyboard('vi', { parsed, meta, isGroupOrInline: true });
    expect(JSON.stringify(grpKb)).not.toContain('"web_app"');
    expect(JSON.stringify(grpKb)).toContain(url);
  });

  it('detects signal inline queries cleanly and builds inline audit & hint cards', () => {
    expect(looksLikeSignalQuery('BTC LONG Entry 50000 SL 48800 TP 53000 10x')).toBe(true);
    expect(looksLikeSignalQuery('https://t.me/CRYPTOPRIME70/123')).toBe(true);
    expect(looksLikeSignalQuery('hello')).toBe(false);
    expect(looksLikeSignalQuery('btc price')).toBe(false);

    const parsed = parseForwardedSignal('BTC LONG Entry 50000 SL 48800 TP 53000 10x', 50000);
    const risk = computeSignalRiskMath(parsed, 10000, 1, 0.05);
    const meta = extractForwardMeta(null);
    const card = buildInlineSignalAuditArticle(meta, parsed, risk, lookupChannelReputation(meta), 'vi');
    expect(card.id).toBe('atoryn_soi_card');
    expect(card.title).toContain('BTC/USDT');
    expect(card.htmlText).toContain('reply');
    expect(JSON.stringify(card.replyMarkup)).not.toContain('"web_app"');

    const hint = buildInlineSoiHintArticle('vi');
    expect(hint.id).toBe('atoryn_soi_hint');
    expect(JSON.stringify(hint.replyMarkup)).not.toContain('"web_app"');
  });

  it('handles inline /soi, zero group spam, and group reply /soi end-to-end in webhookHandler', async () => {
    const nowMs = Date.now();
    const cache = new Map<string, { payload_json: string; updated_at: number }>([
      ['tg_commands_ver_v9', { payload_json: JSON.stringify({ version: 'v12.0' }), updated_at: nowMs }],
      ['tg_webhook_allowed_v1', { payload_json: JSON.stringify({ ok: true }), updated_at: nowMs }],
      ['atoryn_radar_integrity_v1', { payload_json: JSON.stringify({ channels: [] }), updated_at: nowMs }],
      [
        'terminal_state_v4',
        {
          payload_json: JSON.stringify({
            updatedAt: nowMs,
            live: {
              price: 50000,
              priceChange24h: 1.2,
              pctChange1h: 0.2,
              p2pUsdtVnd: 25500,
              officialUsdVnd: 25300,
              fundingRate: 0.0001,
              fearGreed: { value: 45, labelVi: 'Trung tính', labelEn: 'Neutral', classification: 'Neutral' },
              mempool: { fastestFee: 4, halfHourFee: 3, hourFee: 2, economyFee: 1 },
              dailyCloses: Array(210).fill(50000),
              weeklyCloses: Array(210).fill(45000),
              realizedVol30d: 0.45,
              timestamp: nowMs,
            },
            quant: {
              ahr999: 0.8,
              modAhr999: 0.9,
              mvrv: 1.1,
              avivRatio: 1.0,
              sma200d: 52000,
              sma200w: 45000,
              geom200d: 51000,
              fairValue: 80000,
              trueMarketMean: 55000,
              realizedPrice: 49000,
              sth155dVwap: 53000,
              rsi14: 48,
              mayerMultiple: 0.96,
              daysSince: 600,
              conf: { score: 65, scoreExact: 65, zoneVi: 'Hấp dẫn', zoneEn: 'Attractive', multiplier: 1.0, capitulationUnlocked: false },
              institutional: {
                kellyMultiplier: 1.0,
                payoffRatio: 2.0,
                regimeResult: { regime: 'ACCUMULATION', probabilityPct: 60, probabilities: { DISTRIBUTION_BEAR: 20 }, labelVi: 'Tích lũy', labelEn: 'Accumulation' },
                cone90d: { equilibriumPrice: 60000, p10: 40000, p25: 45000, p50: 52000, p75: 60000, p90: 70000 },
              },
            },
          }),
          updated_at: nowMs,
        },
      ],
    ]);

    const mockDb = {
      prepare(sql: string) {
        let bound: any[] = [];
        const stmt = {
          bind(...args: any[]) {
            bound = args;
            return stmt;
          },
          async first() {
            if (sql.includes('edge_json_cache')) return cache.get(String(bound[0] || '')) || null;
            return null;
          },
          async all() {
            return { results: [] };
          },
          async run() {
            return { success: true };
          },
        };
        return stmt;
      },
    } as unknown as D1Database;

    const calls: Array<{ method: string; body: any }> = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const m = String(url).match(/\/bot[^/]+\/([a-zA-Z]+)/);
      calls.push({ method: m ? m[1] : String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
      return Response.json({ ok: true, result: true });
    });

    const env: any = { DB: mockDb, TELEGRAM_BOT_TOKEN: 'TEST:TOKEN', TELEGRAM_WEBHOOK_SECRET: 'sec' };
    const send = (payload: any) =>
      handleTelegramWebhook(
        new Request('https://edge.test/api/telegram/webhook', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': 'sec' },
          body: JSON.stringify(payload),
        }),
        env
      );

    // 1. Inline signal query
    await send({ inline_query: { id: 'iq1', from: { id: 1, language_code: 'vi' }, query: 'BTC LONG Entry 50000 SL 48800 TP 53000 10x' } });
    const inlineCall = calls.find((c) => c.method === 'answerInlineQuery');
    expect(inlineCall).toBeTruthy();
    expect(inlineCall!.body.results[0].id).toBe('atoryn_soi_card');
    expect(JSON.stringify(inlineCall!.body.results[0].reply_markup)).not.toContain('"web_app"');

    // 2. Group normal chatter + random forward -> ZERO outbound sendMessage calls
    calls.length = 0;
    await send({ message: { message_id: 10, chat: { id: -100999888777, type: 'supergroup', title: 'VN Traders' }, text: 'Anh em nghĩ BTC lên hay xuống?' } });
    await send({
      message: {
        message_id: 11,
        chat: { id: -100999888777, type: 'supergroup', title: 'VN Traders' },
        forward_origin: { type: 'channel', chat: { id: -1002172370135, username: 'SepantaSignals', title: 'Sepanta' }, message_id: 5, date: 0 },
        text: 'BTC LONG Entry 50000 SL 49000 TP 52000',
      },
    });
    expect(calls.filter((c) => c.method === 'sendMessage')).toHaveLength(0);

    // 3. Group reply /soi@AtorynBot -> 1 threaded reply with url-only Risk Manager deep-link
    await send({
      message: {
        message_id: 12,
        chat: { id: -100999888777, type: 'supergroup', title: 'VN Traders' },
        text: '/soi@AtorynBot',
        reply_to_message: {
          message_id: 11,
          forward_origin: { type: 'channel', chat: { id: -1002172370135, username: 'SepantaSignals', title: 'Sepanta' }, message_id: 5, date: 0 },
          text: 'BTC LONG Entry 50000 SL 49000 TP 52000 10x',
        },
      },
    });
    const sendCalls = calls.filter((c) => c.method === 'sendMessage');
    expect(sendCalls).toHaveLength(1);
    expect(sendCalls[0].body.reply_parameters).toEqual({ message_id: 11, allow_sending_without_reply: true });
    expect(sendCalls[0].body.text).toContain('Radar #2/12');
    expect(sendCalls[0].body.text).toContain('@AtorynBot');
    expect(JSON.stringify(sendCalls[0].body.reply_markup)).not.toContain('"web_app"');
    expect(JSON.stringify(sendCalls[0].body.reply_markup)).toContain('view=risk');
    expect(JSON.stringify(sendCalls[0].body.reply_markup)).toContain('entry=50000');
  });
});
