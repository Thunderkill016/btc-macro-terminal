import { DEFAULT_CORS_HEADERS, constantTimeEqual, escapeTelegramHtml } from '../core/security';
import type { Env } from '../core/types';
import { buildEdgeQuantSnapshot, getLiveMarketSnapshot } from '../services/marketSnapshot';
import {
  clearPortfolio,
  getUserProfile,
  logSpotTransaction,
  updateUserBudget,
  updateUserFeeThreshold,
  updateUserLang,
} from './userRepo';
import {
  WEB_TERMINAL_URL,
  answerCallbackQuery,
  deleteTelegramMessage,
  editTelegramMessage,
  getFeesKeyboard,
  getInlineDashboardKeyboard,
  getStressTestKeyboard,
  sendTelegramMessage,
} from './telegramClient';
import {
  dispatchTelegramAiReply,
  renderFeesAndP2P,
  renderHybridScaleOutPlan,
  renderLiveBearTrapAlert,
  renderMacroAndOptions,
  renderMarkovAndOuRadar,
  renderPortfolioLedger,
  renderScoreAndDca,
  renderStartDashboard,
  renderTelegramStressTest,
} from './telegramRenderers';
import {
  handleColdWalletCommand,
  renderColdWalletDashboard,
  renderProofShareCardMessage,
  renderV3ExecutionPlan,
} from './telegramExecutionRenderers';


export async function handleTelegramWebhook(request: Request, env: Env): Promise<Response> {
  const botToken = env.TELEGRAM_BOT_TOKEN;
  if (!botToken) {
    return new Response('Missing TELEGRAM_BOT_TOKEN', { status: 500 });
  }

  // Strictly enforce X-Telegram-Bot-Api-Secret-Token (fail-closed: omitting header MUST return 401)
  const expectedWebhookSecret = (env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  const providedWebhookSecret = (request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '').trim();
  if (expectedWebhookSecret) {
    if (!providedWebhookSecret || !constantTimeEqual(providedWebhookSecret, expectedWebhookSecret)) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized: missing or invalid Telegram webhook secret token' }),
        {
          status: 401,
          headers: DEFAULT_CORS_HEADERS,
        }
      );
    }
  } else if (env.ENVIRONMENT !== 'test') {
    return new Response(
      JSON.stringify({ error: 'Unauthorized: TELEGRAM_WEBHOOK_SECRET is not configured' }),
      {
        status: 401,
        headers: DEFAULT_CORS_HEADERS,
      }
    );
  }

  try {
    const update = (await request.json()) as any;

    // 1. Handle Inline Keyboard Callbacks (Tap buttons without typing)
    if (update?.callback_query) {
      const cb = update.callback_query;
      const cbId = cb.id;
      const chatId = cb.message?.chat?.id?.toString();
      const messageId = cb.message?.message_id;
      const data = cb.data as string;

      if (!chatId || !messageId) {
        await answerCallbackQuery(botToken, cbId);
        return new Response('OK', { status: 200 });
      }

      const profile = await getUserProfile(env, chatId);
      let lang = profile.lang || 'vi';

      if (data === 'cb:toggle_lang') {
        lang = lang === 'vi' ? 'en' : 'vi';
        await updateUserLang(env, chatId, lang);
        await answerCallbackQuery(
          botToken,
          cbId,
          lang === 'vi' ? 'Đã chuyển sang Tiếng Việt 🇻🇳' : 'Switched to English 🇺🇸'
        );
        const html = await renderStartDashboard(env, chatId, lang);
        await editTelegramMessage(botToken, chatId, messageId, html, getInlineDashboardKeyboard(lang, 'menu'));
        return new Response('OK', { status: 200 });
      }

      await answerCallbackQuery(botToken, cbId);

      if (data === 'cb:score') {
        const html = await renderScoreAndDca(env, chatId, lang);
        await editTelegramMessage(botToken, chatId, messageId, html, getInlineDashboardKeyboard(lang, 'score'));
      } else if (data === 'cb:plan') {
        const html = await renderV3ExecutionPlan(env, chatId, lang);
        await editTelegramMessage(botToken, chatId, messageId, html, getInlineDashboardKeyboard(lang, 'plan'));
      } else if (data === 'cb:coldwallet') {
        const html = await renderColdWalletDashboard(env, chatId, lang);
        await editTelegramMessage(botToken, chatId, messageId, html, getInlineDashboardKeyboard(lang, 'coldwallet'));
      } else if (data === 'cb:share') {
        const { text: shareHtml, ogCardUrl, verifyUrl } = await renderProofShareCardMessage(env, lang);
        const isVi = lang === 'vi';
        const shareMarkup = {
          inline_keyboard: [
            [
              { text: isVi ? '🖼️ Mở Thẻ OG Live' : '🖼️ Open Live OG Card', url: ogCardUrl },
              { text: isVi ? '🔐 Kiểm Chứng /verify' : '🔐 Verify /verify', url: verifyUrl },
            ],
            ...getInlineDashboardKeyboard(lang, 'share').inline_keyboard,
          ],
        };
        await editTelegramMessage(botToken, chatId, messageId, shareHtml, shareMarkup);
      } else if (data === 'cb:radar') {
        const live = await getLiveMarketSnapshot();
        const snap = buildEdgeQuantSnapshot(live, false);
        const html = renderMarkovAndOuRadar(live, snap, lang);
        await editTelegramMessage(botToken, chatId, messageId, html, getInlineDashboardKeyboard(lang, 'radar'));
      } else if (data === 'cb:stress' || data.startsWith('cb:stress:')) {
        const parsedShock = data.includes('cb:stress:') ? Number(data.split(':')[2]) : -30;
        const shockPct = Number.isFinite(parsedShock) ? parsedShock : -30;
        const live = await getLiveMarketSnapshot();
        const snap = buildEdgeQuantSnapshot(live, false);
        const html = await renderTelegramStressTest(env, chatId, live, snap, lang, shockPct);
        await editTelegramMessage(botToken, chatId, messageId, html, getStressTestKeyboard(lang));
      } else if (data === 'cb:exit') {
        const live = await getLiveMarketSnapshot();
        const snap = buildEdgeQuantSnapshot(live, false);
        const html = await renderHybridScaleOutPlan(env, chatId, live, snap, lang);
        await editTelegramMessage(botToken, chatId, messageId, html, getInlineDashboardKeyboard(lang, 'exit'));
      } else if (data === 'cb:macro') {
        const live = await getLiveMarketSnapshot();
        const snap = buildEdgeQuantSnapshot(live, false);
        const html = await renderMacroAndOptions(live, snap, lang, env.FRED_API_KEY);
        await editTelegramMessage(botToken, chatId, messageId, html, getInlineDashboardKeyboard(lang, 'macro'));
      } else if (data === 'cb:fees') {
        const html = await renderFeesAndP2P(lang);
        await editTelegramMessage(botToken, chatId, messageId, html, getFeesKeyboard(lang));
      } else if (data === 'cb:portfolio') {
        const html = await renderPortfolioLedger(env, chatId, lang);
        await editTelegramMessage(botToken, chatId, messageId, html, getInlineDashboardKeyboard(lang, 'portfolio'));
      } else if (data === 'cb:sim_shock') {
        const live = await getLiveMarketSnapshot();
        const snap = buildEdgeQuantSnapshot(live, true);
        const { text, markup } = renderLiveBearTrapAlert(live, snap, lang);
        await editTelegramMessage(botToken, chatId, messageId, text, markup);
      } else if (data === 'cb:fee_5') {
        await updateUserFeeThreshold(env, chatId, 5);
        const msg =
          lang === 'vi'
            ? `🎯 <b>ĐÃ CÀI ĐẶT CANH PHÍ: &le; 5 sat/vB</b>\n\nBạn sẽ nhận được thông báo đẩy tức thời khi phí Mempool Bitcoin giảm xuống dưới 5 sat/vB.`
            : `🎯 <b>FEE SNIPER ACTIVE: &le; 5 sat/vB</b>\n\nYou will receive an instant push notification when mempool fees drop below 5 sat/vB.`;
        await editTelegramMessage(botToken, chatId, messageId, msg, getFeesKeyboard(lang));
      } else if (data === 'cb:fee_10') {
        await updateUserFeeThreshold(env, chatId, 10);
        const msg =
          lang === 'vi'
            ? `🎯 <b>ĐÃ CÀI ĐẶT CANH PHÍ: &le; 10 sat/vB</b>\n\nBạn sẽ nhận được thông báo đẩy tức thời khi phí Mempool Bitcoin giảm xuống dưới 10 sat/vB.`
            : `🎯 <b>FEE SNIPER ACTIVE: &le; 10 sat/vB</b>\n\nYou will receive an instant push notification when mempool fees drop below 10 sat/vB.`;
        await editTelegramMessage(botToken, chatId, messageId, msg, getFeesKeyboard(lang));
      } else if (data === 'cb:menu') {
        const html = await renderStartDashboard(env, chatId, lang);
        await editTelegramMessage(botToken, chatId, messageId, html, getInlineDashboardKeyboard(lang, 'menu'));
      }

      return new Response('OK', { status: 200 });
    }

    // 2. Handle Text Messages & Slash Commands
    const message = update?.message;
    if (!message || !message.text) {
      return new Response('OK', { status: 200 });
    }

    const chatId = message.chat.id.toString();
    const text = message.text.trim();
    const profile = await getUserProfile(env, chatId);
    const lang = profile.lang || 'vi';
    const isVi = lang === 'vi';

    // Command: /start or /menu or /help
    if (text.startsWith('/start') || text.startsWith('/menu') || text.startsWith('/help')) {
      const dashboardHtml = await renderStartDashboard(env, chatId, lang);
      await sendTelegramMessage(botToken, chatId, dashboardHtml, getInlineDashboardKeyboard(lang, 'menu'));
      return new Response('OK', { status: 200 });
    }

    // Command: /score
    if (text.startsWith('/score')) {
      const scoreHtml = await renderScoreAndDca(env, chatId, lang);
      await sendTelegramMessage(botToken, chatId, scoreHtml, getInlineDashboardKeyboard(lang, 'score'));
      return new Response('OK', { status: 200 });
    }

    // Command: /kehoach or /plan (1:1 V3 3-Tier Limit Execution Ladder)
    if (text.startsWith('/kehoach') || text.startsWith('/plan')) {
      const planHtml = await renderV3ExecutionPlan(env, chatId, lang);
      await sendTelegramMessage(botToken, chatId, planHtml, getInlineDashboardKeyboard(lang, 'plan'));
      return new Response('OK', { status: 200 });
    }

    // Command: /vilanh or /coldwallet (Zero-Knowledge Watch-Only Cold Wallet & UTXO Fee Estimator)
    // MUST stay above /vi so '/vilanh' never collides with '/vi' prefix match
    if (text.startsWith('/vilanh') || text.startsWith('/coldwallet')) {
      const argsText = text.replace(/^\/(vilanh|coldwallet)(@\w+)?\s*/i, '').trim();
      const coldHtml = await handleColdWalletCommand(env, chatId, argsText, lang);
      await sendTelegramMessage(botToken, chatId, coldHtml, getInlineDashboardKeyboard(lang, 'coldwallet'));
      return new Response('OK', { status: 200 });
    }

    // Command: /share (Proof-of-Forecast Viral Card + Bitcoin Block Stamp + Dynamic OG SVG)
    if (text.startsWith('/share')) {
      const { text: shareHtml, ogCardUrl, verifyUrl } = await renderProofShareCardMessage(env, lang);
      const shareMarkup = {
        inline_keyboard: [
          [
            { text: isVi ? '🖼️ Mở Thẻ OG Live' : '🖼️ Open Live OG Card', url: ogCardUrl },
            { text: isVi ? '🔐 Kiểm Chứng /verify' : '🔐 Verify /verify', url: verifyUrl },
          ],
          ...getInlineDashboardKeyboard(lang, 'share').inline_keyboard,
        ],
      };
      await sendTelegramMessage(botToken, chatId, shareHtml, shareMarkup);
      return new Response('OK', { status: 200 });
    }

    // Command: /fees
    if (text.startsWith('/fees')) {
      const feesHtml = await renderFeesAndP2P(lang);
      await sendTelegramMessage(botToken, chatId, feesHtml, getFeesKeyboard(lang));
      return new Response('OK', { status: 200 });
    }

    // Command: /macro
    if (text.startsWith('/macro')) {
      const live = await getLiveMarketSnapshot();
      const snap = buildEdgeQuantSnapshot(live, false);
      const html = await renderMacroAndOptions(live, snap, lang, env.FRED_API_KEY);
      await sendTelegramMessage(botToken, chatId, html, getInlineDashboardKeyboard(lang, 'macro'));
      return new Response('OK', { status: 200 });
    }

    // Command: /radar
    if (text.startsWith('/radar')) {
      const live = await getLiveMarketSnapshot();
      const snap = buildEdgeQuantSnapshot(live, false);
      const html = renderMarkovAndOuRadar(live, snap, lang);
      await sendTelegramMessage(botToken, chatId, html, getInlineDashboardKeyboard(lang, 'radar'));
      return new Response('OK', { status: 200 });
    }

    // Command: /stress [shockPct]
    if (text.startsWith('/stress')) {
      const parts = text.split(/\s+/);
      const parsedShock = Number(parts[1]);
      const shockPct = Number.isFinite(parsedShock) ? parsedShock : -30;
      const live = await getLiveMarketSnapshot();
      const snap = buildEdgeQuantSnapshot(live, false);
      const html = await renderTelegramStressTest(env, chatId, live, snap, lang, shockPct);
      await sendTelegramMessage(botToken, chatId, html, getStressTestKeyboard(lang));
      return new Response('OK', { status: 200 });
    }

    // Command: /exit
    if (text.startsWith('/exit')) {
      const live = await getLiveMarketSnapshot();
      const snap = buildEdgeQuantSnapshot(live, false);
      const html = await renderHybridScaleOutPlan(env, chatId, live, snap, lang);
      await sendTelegramMessage(botToken, chatId, html, getInlineDashboardKeyboard(lang, 'exit'));
      return new Response('OK', { status: 200 });
    }

    // Command: /ai <question>
    if (text.startsWith('/ai')) {
      const question = text.replace(/^\/ai(@\w+)?\s*/i, '').trim();
      if (!question) {
        const promptHelp = isVi
          ? `🤖 <b>Atoryn Quant AI Copilot</b>\n\nVui lòng kèm câu hỏi sau lệnh <code>/ai</code> (hoặc nhắn trực tiếp bất kỳ câu hỏi nào!). Ví dụ:\n<code>/ai Với giá hiện tại có nên giải ngân mạnh hay giữ USDT?</code>`
          : `🤖 <b>Atoryn Quant AI Copilot</b>\n\nPlease include a question after <code>/ai</code> (or just type your question directly!). Example:\n<code>/ai Should I scale in aggressively at current valuation?</code>`;
        await sendTelegramMessage(botToken, chatId, promptHelp, getInlineDashboardKeyboard(lang));
        return new Response('OK', { status: 200 });
      }
      return dispatchTelegramAiReply(botToken, chatId, env, question, lang);
    }

    // Command: /von <USD> or /budget <USD>
    if (text.startsWith('/von') || text.startsWith('/budget')) {
      const parts = text.split(' ');
      const amount = parseFloat(parts[1]);

      if (isNaN(amount) || amount <= 0 || amount > 10_000_000) {
        const errMsg = isVi
          ? `⚠️ Vui lòng nhập số tiền hợp lệ (USD) mỗi tháng.\nVí dụ: <code>/von 500</code> hoặc <code>/von 1000</code>.`
          : `⚠️ Please enter a valid monthly USD budget.\nExample: <code>/budget 500</code> or <code>/budget 1000</code>.`;
        await sendTelegramMessage(botToken, chatId, errMsg, getInlineDashboardKeyboard(lang));
        return new Response('OK', { status: 200 });
      }

      await updateUserBudget(env, chatId, amount);
      const live = await getLiveMarketSnapshot();
      const vndAmount = Math.round(amount * live.p2pUsdtVnd).toLocaleString('vi-VN');
      const weeklyBase = (amount * 0.7) / 4.33;

      const confirmMsg = isVi
        ? `🎯 <b>ĐÃ CẬP NHẬT NGÂN SÁCH DCA HÀNG THÁNG</b>\n\n` +
          `• <b>Ngân Sách Mới:</b> <b>$${amount.toLocaleString()} / tháng</b> (~${vndAmount} ₫)\n` +
          `• <b>70% Vốn DCA Định Kỳ:</b> $${(amount * 0.7).toFixed(2)} (~$${weeklyBase.toFixed(2)} / tuần)\n` +
          `• <b>30% Quỹ USDT Bắt Đáy:</b> $${(amount * 0.3).toFixed(2)} (Dành riêng kích hoạt khi có Bẫy Chiến Sự)\n\n` +
          `👉 <i>Bấm nút bên dưới để xem khuyến nghị giải ngân tuần này.</i>`
        : `🎯 <b>MONTHLY DCA BUDGET UPDATED</b>\n\n` +
          `• <b>New Budget:</b> <b>$${amount.toLocaleString()} / month</b> (~${vndAmount} VND)\n` +
          `• <b>70% Base Scheduled DCA:</b> $${(amount * 0.7).toFixed(2)} (~$${weeklyBase.toFixed(2)} / week)\n` +
          `• <b>30% Dry Powder Reserve:</b> $${(amount * 0.3).toFixed(2)} (Reserved for Bear-Trap flashes)\n\n` +
          `👉 <i>Tap the button below to view your updated weekly order.</i>`;

      await sendTelegramMessage(botToken, chatId, confirmMsg, getInlineDashboardKeyboard(lang));
      return new Response('OK', { status: 200 });
    }

    // Command: /mua <USD> [Giá_BTC] or /buy <USD> [BTC_Price]
    if (text.startsWith('/mua') || text.startsWith('/buy')) {
      const parts = text.split(/\s+/);
      const usdAmount = parseFloat(parts[1]);
      let btcPrice = parseFloat(parts[2]);

      if (isNaN(usdAmount) || usdAmount <= 0) {
        const errMsg = isVi
          ? `⚠️ Cú pháp: <code>/mua &lt;Số_USD&gt; [Giá_BTC]</code>\n\n` +
            `• Ghi theo giá cụ thể: <code>/mua 250 75900</code>\n` +
            `• Ghi theo giá live Binance hiện tại: <code>/mua 250</code>`
          : `⚠️ Syntax: <code>/buy &lt;USD_Amount&gt; [BTC_Price]</code>\n\n` +
            `• With price: <code>/buy 250 75900</code>\n` +
            `• With live Binance price: <code>/buy 250</code>`;
        await sendTelegramMessage(botToken, chatId, errMsg, getInlineDashboardKeyboard(lang));
        return new Response('OK', { status: 200 });
      }

      const live = await getLiveMarketSnapshot();
      if (isNaN(btcPrice) || btcPrice <= 0) {
        btcPrice = live.price;
      }

      const { btcAmount, sats } = await logSpotTransaction(env, chatId, usdAmount, btcPrice);

      const successMsg = isVi
        ? `✅ <b>ĐÃ GHI SỔ LỆNH MUA SPOT THÀNH CÔNG</b>\n\n` +
          `• <b>Số Tiền Đã Mua:</b> <code>$${usdAmount.toLocaleString()}</code>\n` +
          `• <b>Giá Khớp Lệnh:</b> <code>$${btcPrice.toLocaleString()} / BTC</code>\n` +
          `• <b>Tích Lũy Thêm:</b> <code>+${btcAmount.toFixed(8)} BTC</code> (<b>+${sats.toLocaleString()} sats</b>)\n\n` +
          `👉 <i>Bấm <b>Sổ Tay Giá Vốn</b> để xem tổng tài sản & lãi/lỗ trung bình.</i>`
        : `✅ <b>SPOT PURCHASE LOGGED SUCCESSFULLY</b>\n\n` +
          `• <b>Amount Invested:</b> <code>$${usdAmount.toLocaleString()}</code>\n` +
          `• <b>Execution Price:</b> <code>$${btcPrice.toLocaleString()} / BTC</code>\n` +
          `• <b>Accumulated:</b> <code>+${btcAmount.toFixed(8)} BTC</code> (<b>+${sats.toLocaleString()} sats</b>)\n\n` +
          `👉 <i>Tap <b>Portfolio Ledger</b> below to see updated cost basis & PnL.</i>`;

      await sendTelegramMessage(botToken, chatId, successMsg, getInlineDashboardKeyboard(lang));
      return new Response('OK', { status: 200 });
    }

    // Command: /ketnoi, /api, /connect — Disabled on Telegram to enforce strict Zero-Knowledge (no plaintext secrets in D1 or chat logs)
    if (
      text.startsWith('/ketnoi') ||
      text.startsWith('/api') ||
      text.startsWith('/connect')
    ) {
      // Immediately attempt to delete the user's message if they pasted credentials into Telegram chat
      if (text.split(/\s+/).length >= 3 && update?.message?.message_id) {
        await deleteTelegramMessage(botToken, chatId, update.message.message_id);
      }

      // Proactively scrub any legacy plaintext Binance keys stored in D1 for this user
      try {
        await env.DB.prepare(
          `UPDATE user_profiles SET binance_api_key = '', binance_api_secret = '', updated_at = ? WHERE telegram_chat_id = ?`
        )
          .bind(Date.now(), chatId)
          .run();
      } catch {
        // Non-fatal if profile row does not yet exist
      }

      const zkMsg = isVi
        ? `🔒 <b>CHÍNH SÁCH ZERO-KNOWLEDGE (ĐÃ NGỪNG LƯU API TRÊN TELEGRAM)</b>\n\n` +
          `Để bảo vệ tuyệt đối tài sản của bạn, hệ thống <b>không còn lưu Binance API Key/Secret trên máy chủ D1 hay lịch sử chat Telegram</b>.\n\n` +
          `✅ <b>2 Cách theo dõi danh mục an toàn 100%:</b>\n` +
          `1. <b>Đồng bộ Binance Zero-Knowledge:</b> Mở <a href="${WEB_TERMINAL_URL}/portfolio">Web Terminal → Portfolio</a> — khóa được mã hóa AES-256-GCM (PBKDF2 600,000 vòng) ngay trên trình duyệt của bạn.\n` +
          `2. <b>Sổ tay Watch-Only trên Telegram:</b> Ghi lệnh mua thủ công bằng <code>/mua &lt;USD&gt; [Giá]</code> và xem P&amp;L bằng <code>/vi</code>.\n\n` +
          `⚠️ <i>Nếu bạn vừa dán API Key/Secret vào khung chat, hãy xóa tin nhắn và xoay (revoke) key đó trên Binance ngay lập tức.</i>`
        : `🔒 <b>ZERO-KNOWLEDGE POLICY (TELEGRAM API STORAGE DISABLED)</b>\n\n` +
          `To protect your keys, this bot <b>no longer stores plaintext Binance API credentials in D1 or Telegram chat history</b>.\n\n` +
          `✅ <b>Use either secure workflow:</b>\n` +
          `1. <b>Zero-Knowledge Web Vault:</b> Connect Binance Read-Only inside <a href="${WEB_TERMINAL_URL}/portfolio">Web Terminal → Portfolio</a> (browser-only AES-256-GCM, 600k PBKDF2).\n` +
          `2. <b>Watch-Only Telegram Ledger:</b> Track Spot buys manually with <code>/buy &lt;USD&gt; [Price]</code> and view <code>/portfolio</code>.\n\n` +
          `⚠️ <i>If you pasted credentials into chat, please delete the message and revoke that key on Binance immediately.</i>`;

      await sendTelegramMessage(botToken, chatId, zkMsg, getInlineDashboardKeyboard(lang));
      return new Response('OK', { status: 200 });
    }

    // Command: /xoa_api or /unlink_api
    if (text.startsWith('/xoa_api') || text.startsWith('/unlink_api')) {
      await env.DB.prepare(
        `UPDATE user_profiles SET binance_api_key = '', binance_api_secret = '', updated_at = ? WHERE telegram_chat_id = ?`
      )
        .bind(Date.now(), chatId)
        .run();

      const msg = isVi
        ? `🗑️ <b>ĐÃ XÓA KHÓA API BINANCE</b>\n\nAPI Key và Secret đã được gỡ bỏ khỏi tài khoản Telegram của bạn.`
        : `🗑️ <b>BINANCE API UNLINKED</b>\n\nAPI credentials have been removed.`;
      await sendTelegramMessage(botToken, chatId, msg, getInlineDashboardKeyboard(lang));
      return new Response('OK', { status: 200 });
    }

    // Command: /vi or /portfolio
    if (text.startsWith('/vi') || text.startsWith('/portfolio')) {
      const html = await renderPortfolioLedger(env, chatId, lang);
      await sendTelegramMessage(botToken, chatId, html, getInlineDashboardKeyboard(lang, 'portfolio'));
      return new Response('OK', { status: 200 });
    }

    // Command: /xoa_vi or /reset_portfolio
    if (text.startsWith('/xoa_vi') || text.startsWith('/reset_portfolio')) {
      const count = await clearPortfolio(env, chatId);
      const msg = isVi
        ? `🗑️ <b>ĐÃ XÓA SẠCH DỮ LIỆU SỔ TAY</b>\n\nĐã xóa <code>${count}</code> lệnh mua. Bạn có thể bắt đầu ghi sổ lại bằng lệnh <code>/mua &lt;USD&gt; [Giá]</code>.`
        : `🗑️ <b>PORTFOLIO CLEARED</b>\n\nDeleted <code>${count}</code> transactions. Start fresh with <code>/buy &lt;USD&gt; [Price]</code>.`;
      await sendTelegramMessage(botToken, chatId, msg, getInlineDashboardKeyboard(lang));
      return new Response('OK', { status: 200 });
    }

    // Command: /sniper <sat/vB>
    if (text.startsWith('/sniper')) {
      const parts = text.split(' ');
      const customFee = parseInt(parts[1], 10);

      if (isNaN(customFee) || customFee <= 0 || customFee > 150) {
        const errMsg = isVi
          ? `⚠️ Vui lòng nhập mức phí hợp lệ (sat/vB). Ví dụ: <code>/sniper 8</code>`
          : `⚠️ Please specify a valid fee in sat/vB. Example: <code>/sniper 8</code>`;
        await sendTelegramMessage(botToken, chatId, errMsg, getInlineDashboardKeyboard(lang));
        return new Response('OK', { status: 200 });
      }

      await updateUserFeeThreshold(env, chatId, customFee);

      const confirmMsg = isVi
        ? `🎯 <b>ĐÃ CẬP NHẬT CANH PHÍ RÚT VÍ: &le; ${customFee} sat/vB</b>\n\nBạn sẽ nhận thông báo đẩy khi mạng Bitcoin hạ nhiệt dưới ngưỡng này.`
        : `🎯 <b>FEE SNIPER UPDATED: &le; ${customFee} sat/vB</b>\n\nYou will receive a push notification when Bitcoin mempool drops below this threshold.`;

      await sendTelegramMessage(botToken, chatId, confirmMsg, getInlineDashboardKeyboard(lang));
      return new Response('OK', { status: 200 });
    }

    // Command: /shock
    if (text.startsWith('/shock')) {
      const live = await getLiveMarketSnapshot();
      const snap = buildEdgeQuantSnapshot(live, true);
      const { text: shockText, markup } = renderLiveBearTrapAlert(live, snap, lang);
      await sendTelegramMessage(botToken, chatId, shockText, markup);
      return new Response('OK', { status: 200 });
    }

    // Command: /lang
    if (text.startsWith('/lang')) {
      const newLang = lang === 'vi' ? 'en' : 'vi';
      await updateUserLang(env, chatId, newLang);
      const switchedMsg =
        newLang === 'vi'
          ? `🇻🇳 <b>ĐÃ CHUYỂN SANG TIẾNG VIỆT</b>\n\nNgôn ngữ mặc định của bạn đã được cập nhật.`
          : `🇺🇸 <b>SWITCHED TO ENGLISH</b>\n\nYour language preference has been updated.`;
      await sendTelegramMessage(botToken, chatId, switchedMsg, getInlineDashboardKeyboard(newLang));
      return new Response('OK', { status: 200 });
    }

    // Direct Natural-Language Chat -> Route non-slash messages straight to AI Copilot
    if (!text.startsWith('/') && text.length >= 2) {
      return dispatchTelegramAiReply(botToken, chatId, env, text, lang);
    }

    // Fallback: Show dashboard
    const fallbackHtml = await renderStartDashboard(env, chatId, lang);
    await sendTelegramMessage(botToken, chatId, fallbackHtml, getInlineDashboardKeyboard(lang, 'menu'));
    return new Response('OK', { status: 200 });
  } catch (err: any) {
    console.error('Webhook processing error', err);
    return new Response(
      JSON.stringify({ error: err?.message || String(err) }),
      { status: 500, headers: DEFAULT_CORS_HEADERS }
    );
  }
}

