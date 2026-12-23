/**
 * ==============================================================================
 * @AtorynBot v9.0 Clean Webhook Router & AI Chat Orchestrator
 * ==============================================================================
 */

import { runTelegramQuantAiQuestion } from '../aiQuantAgent';
import { checkEdgeRateLimit, constantTimeEqual, escapeTelegramHtml } from '../core/security';
import type { DcaFrequency, Env, ExperienceMode, Locale } from '../core/types';
import { loadEdgeTelegramState, type EdgeTelegramState } from './edgeStateReader';
import { issueTelegramLinkToken } from './chatAuthToken';
import {
  answerCallbackQuery,
  editTelegramMessage,
  ensureTelegramCommandsV9Synced,
  getAnalysisDetailKeyboard,
  getAnalysisHubKeyboard,
  getFeesKeyboard,
  getHomeKeyboard,
  getPlanKeyboard,
  getSettingsKeyboard,
  getWalletKeyboard,
  isValidTelegramSubscriberChatId,
  markdownToTelegramHtml,
  sendChatAction,
  sendTelegramMessage,
} from './telegramClient';
import {
  handleColdWalletCommand,
  renderColdWalletDashboard,
  renderProofShareCardMessage,
  renderV3ExecutionPlanFromState,
} from './telegramExecutionRenderers';
import {
  renderAnalysisHub,
  renderChatIdConnectView,
  renderCycleRadarView,
  renderDerivativesStressView,
  renderExitLadderView,
  renderHomeDashboard,
  renderMacroEtfView,
  renderMempoolFeesView,
  renderSettingsView,
  renderSystemStatusView,
  renderUnifiedWalletView,
} from './telegramRenderers';
import {
  deleteLastSpotTransaction,
  ensureSubscriberDefaults,
  getAlertSubscription,
  getPortfolioSummary,
  getUserProfile,
  logSpotSellTransaction,
  logSpotTransaction,
  scrubLegacyBinanceKeys,
  setUserDcaFrequency,
  setUserLang,
  setUserMode,
  toggleAlertChannel,
  updateUserBudget,
  type AlertChannelKey,
} from './userRepo';

async function runTelegramAiWithRateLimit(
  env: Env,
  chatId: string,
  question: string,
  lang: Locale,
  state: EdgeTelegramState,
  mode: ExperienceMode
): Promise<{ limited: boolean; text: string; model?: string }> {
  const rl = await checkEdgeRateLimit(env.DB, env, `tg_ai:${chatId}`, 15, 10 * 60_000);
  if (!rl.allowed) {
    const text =
      lang === 'vi'
        ? `⏳ Bạn đã hỏi Atoryn AI quá 15 lần trong 10 phút. Vui lòng thử lại sau ~${rl.retryAfterSec} giây.`
        : `⏳ AI rate limit reached (15 requests / 10 min). Please retry in ~${rl.retryAfterSec}s.`;
    return { limited: true, text };
  }
  const aiRes = await runTelegramQuantAiQuestion(
    env.AI,
    question,
    lang,
    buildTelegramAiTelemetry(state),
    mode
  );
  return { limited: false, text: aiRes.text, model: aiRes.model };
}

function buildTelegramAiTelemetry(state: EdgeTelegramState) {
  const { live, snap, v3Decision, effectiveGate, etfData } = state;
  const appliedMult = effectiveGate?.appliedMultiplier ?? null;
  return {
    spotPrice: Math.round(live.price),
    priceChange24h: live.priceChange24h,
    confluenceScore: Number(snap.conf.scoreExact.toFixed(1)),
    zoneVi: snap.conf.zoneVi,
    zoneEn: snap.conf.zoneEn,
    modAhr999: snap.modAhr999,
    ahr999: snap.ahr999,
    mvrv: snap.mvrv,
    avivRatio: snap.avivRatio,
    sma200w: Math.round(snap.sma200w),
    mempoolHalfHourFee: live.mempool.halfHourFee,
    etfFlow7dMillionsUSD: etfData?.flow7dMillionsUSD ?? etfData?.rolling7dNetFlowMillionsUSD ?? null,
    kernelV3Multiplier: appliedMult,
    ssotSnapshot: !effectiveGate ? null : {
      liveSpotUsd: Math.round(live.price),
      heroScore: Number(snap.conf.scoreExact.toFixed(1)),
      hardGateActive: effectiveGate.isHardGateLocked,
      rawKellyMultiplier: snap.institutional.kellyMultiplier,
      effectiveMultiplier: appliedMult,
      weeklyBudgetUsd: Math.round(v3Decision.totalBudgetUsd),
    },
    institutionalQuant: {
      markovRegime: snap.institutional.regimeResult.labelVi,
      markovRegimeEn: snap.institutional.regimeResult.labelEn,
      markovProbabilityPct: snap.institutional.regimeResult.probabilityPct,
      ouEquilibriumPrice: snap.institutional.cone90d.equilibriumPrice ?? Math.round(snap.fairValue),
      ou90dP10: snap.institutional.cone90d.p10,
      ou90dP50: snap.institutional.cone90d.p50,
      ou90dP90: snap.institutional.cone90d.p90,
      trueMarketMean: Math.round(snap.trueMarketMean),
      realizedPrice: snap.realizedPrice != null ? Math.round(snap.realizedPrice) : 0,
      kellyMultiplier: effectiveGate?.rawKellyMultiplier ?? null,
      payoffRatio: snap.institutional.payoffRatio,
    },
  };
}

function parseTradeArgs(argsRaw: string, liveSpotUsd: number): { usd: number; price: number } | null {
  const tokens = argsRaw
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => Number(t.replace(/[$,_]/g, '').replace(/(usd|usdt)$/i, '')));

  if (tokens.length === 0 || !Number.isFinite(tokens[0]) || tokens[0] <= 0) {
    return null;
  }
  const usd = tokens[0];
  const price =
    tokens.length >= 2 && Number.isFinite(tokens[1]) && tokens[1] > 100
      ? tokens[1]
      : liveSpotUsd;
  if (!Number.isFinite(price) || price <= 100) return null;
  return { usd, price };
}

function parseCadenceToken(raw: string | undefined): DcaFrequency | null {
  if (!raw) return null;
  const c = raw.toLowerCase();
  if (c === 'daily' || c === 'ngay' || c === 'd') return 'daily';
  if (c === 'weekly' || c === 'tuan' || c === 'w') return 'weekly';
  if (c === 'monthly' || c === 'thang' || c === 'm') return 'monthly';
  return null;
}

async function renderCallbackTarget(
  env: Env,
  chatId: string,
  action: string
): Promise<{ text: string; markup: any; editInPlace: boolean }> {
  const profile = await getUserProfile(env, chatId);
  const lang: Locale = profile.lang === 'en' ? 'en' : 'vi';
  const mode: ExperienceMode = profile.mode === 'pro' ? 'pro' : 'simple';
  const freq: DcaFrequency = profile.dca_frequency || 'monthly';
  const monthlyBudget = profile.monthly_budget || 500;

  if (action === 'nav:settings' || action === 'cmd_settings') {
    const sub = await getAlertSubscription(env, chatId);
    return {
      text: renderSettingsView(profile, sub),
      markup: getSettingsKeyboard(lang, profile, sub),
      editInPlace: true,
    };
  }

  if (action === 'set:mode' || action === 'set:mode_plan') {
    const nextMode: ExperienceMode = mode === 'simple' ? 'pro' : 'simple';
    await setUserMode(env, chatId, nextMode);
    profile.mode = nextMode;
    if (action === 'set:mode') {
      const sub = await getAlertSubscription(env, chatId);
      return {
        text: renderSettingsView(profile, sub),
        markup: getSettingsKeyboard(lang, profile, sub),
        editInPlace: true,
      };
    }
    const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
    return {
      text: renderV3ExecutionPlanFromState(state, lang, nextMode, monthlyBudget, freq),
      markup: getPlanKeyboard(lang, nextMode),
      editInPlace: true,
    };
  }

  if (action === 'set:lang' || action === 'cmd_lang_vi' || action === 'cmd_lang_en') {
    const nextLang: Locale =
      action === 'cmd_lang_vi'
        ? 'vi'
        : action === 'cmd_lang_en'
          ? 'en'
          : lang === 'vi'
            ? 'en'
            : 'vi';
    await setUserLang(env, chatId, nextLang);
    profile.lang = nextLang;
    const sub = await getAlertSubscription(env, chatId);
    return {
      text: renderSettingsView(profile, sub),
      markup: getSettingsKeyboard(nextLang, profile, sub),
      editInPlace: true,
    };
  }

  if (action === 'set:freq') {
    const order: DcaFrequency[] = ['monthly', 'weekly', 'daily'];
    const nextFreq = order[(order.indexOf(freq) + 1) % order.length];
    await setUserDcaFrequency(env, chatId, nextFreq);
    profile.dca_frequency = nextFreq;
    const sub = await getAlertSubscription(env, chatId);
    return {
      text: renderSettingsView(profile, sub),
      markup: getSettingsKeyboard(lang, profile, sub),
      editInPlace: true,
    };
  }

  if (action.startsWith('tog:')) {
    const key = action.slice(4) as AlertChannelKey;
    if (key === 'limit' || key === 'bear' || key === 'daily' || key === 'fee' || key === 'exit') {
      const sub = await toggleAlertChannel(env, chatId, key);
      return {
        text: renderSettingsView(profile, sub),
        markup: getSettingsKeyboard(lang, profile, sub),
        editInPlace: true,
      };
    }
  }

  const state = await loadEdgeTelegramState(env, monthlyBudget, freq);

  if (action === 'nav:home' || action === 'cmd_score') {
    const portfolio = await getPortfolioSummary(env, chatId, state.live.price);
    return {
      text: renderHomeDashboard(state, profile, portfolio),
      markup: getHomeKeyboard(lang, mode),
      editInPlace: true,
    };
  }

  if (action === 'nav:plan' || action === 'cmd_kehoach') {
    return {
      text: renderV3ExecutionPlanFromState(state, lang, mode, monthlyBudget, freq),
      markup: getPlanKeyboard(lang, mode),
      editInPlace: true,
    };
  }

  if (action === 'nav:wallet' || action === 'cmd_vi') {
    const portfolio = await getPortfolioSummary(env, chatId, state.live.price);
    return {
      text: await renderUnifiedWalletView(env, state, profile, portfolio),
      markup: getWalletKeyboard(lang),
      editInPlace: true,
    };
  }

  if (action === 'nav:cold') {
    return {
      text: await renderColdWalletDashboard(env, chatId, lang, state),
      markup: getWalletKeyboard(lang),
      editInPlace: true,
    };
  }

  if (action === 'nav:share' || action === 'cmd_share') {
    const card = await renderProofShareCardMessage(env, lang);
    return {
      text: card.text,
      markup: getWalletKeyboard(lang),
      editInPlace: false,
    };
  }

  if (action === 'nav:analysis') {
    return {
      text: renderAnalysisHub(state, profile),
      markup: getAnalysisHubKeyboard(lang),
      editInPlace: true,
    };
  }

  if (action === 'an:radar' || action === 'cmd_radar' || action === 'cb:radar') {
    return {
      text: renderCycleRadarView(state, profile),
      markup: getAnalysisDetailKeyboard(lang, 'radar'),
      editInPlace: true,
    };
  }

  if (action === 'an:stress' || action === 'cmd_stress' || action === 'cb:stress' || action === 'cb:stress:-40') {
    const shockPct = action.endsWith(':-40') ? -40 : -30;
    return {
      text: renderDerivativesStressView(state, profile, shockPct),
      markup: getAnalysisDetailKeyboard(lang, 'stress'),
      editInPlace: true,
    };
  }

  if (action === 'an:exit' || action === 'cmd_exit' || action === 'cb:exit') {
    const portfolio = await getPortfolioSummary(env, chatId, state.live.price);
    return {
      text: renderExitLadderView(state, profile, portfolio),
      markup: getAnalysisDetailKeyboard(lang, 'exit'),
      editInPlace: true,
    };
  }

  if (action === 'an:macro' || action === 'cmd_macro' || action === 'cb:macro') {
    return {
      text: renderMacroEtfView(state, profile),
      markup: getAnalysisDetailKeyboard(lang, 'macro'),
      editInPlace: true,
    };
  }

  if (action === 'an:fees' || action === 'cmd_fees') {
    return {
      text: renderMempoolFeesView(state, profile),
      markup: getFeesKeyboard(lang),
      editInPlace: true,
    };
  }

  if (action === 'ai:prompt') {
    const q =
      lang === 'vi'
        ? 'Tóm tắt nhanh tình hình Bitcoin hôm nay, vùng giá an toàn và bước hành động chia vốn nên làm?'
        : 'Summarize today’s BTC market state, key safety floors, and practical next split-buy action.';
    const aiRes = await runTelegramAiWithRateLimit(env, chatId, q, lang, state, mode);
    if (aiRes.limited) {
      return {
        text: escapeTelegramHtml(aiRes.text),
        markup: getHomeKeyboard(lang, mode),
        editInPlace: false,
      };
    }
    const html =
      markdownToTelegramHtml(aiRes.text) +
      `\n\n💬 <i>${
        lang === 'vi'
          ? 'Bạn có thể gõ bất kỳ câu hỏi nào tiếp theo để chat trực tiếp với AI.'
          : 'Type any follow-up question below to chat directly with AI.'
      }</i>`;
    return {
      text: html,
      markup: getHomeKeyboard(lang, mode),
      editInPlace: false,
    };
  }

  const portfolio = await getPortfolioSummary(env, chatId, state.live.price);
  return {
    text: renderHomeDashboard(state, profile, portfolio),
    markup: getHomeKeyboard(lang, mode),
    editInPlace: true,
  };
}

export async function handleTelegramWebhook(request: Request, env: Env): Promise<Response> {
  const webhookSecret = env.TELEGRAM_WEBHOOK_SECRET?.trim() || '';
  if (env.ENVIRONMENT === 'production' && !webhookSecret) {
    return new Response('Webhook secret not configured', { status: 401 });
  }
  if (webhookSecret) {
    const secretHeader = (request.headers.get('x-telegram-bot-api-secret-token') || '').trim();
    if (!constantTimeEqual(secretHeader, webhookSecret)) {
      return new Response('Unauthorized webhook signature', { status: 401 });
    }
  }

  const okRes = (sent?: boolean) =>
    new Response('ok', {
      status: 200,
      headers: sent === undefined ? undefined : { 'X-TG-Sent': sent ? '1' : '0' },
    });

  try {
    await ensureTelegramCommandsV9Synced(env);
    const update = (await request.json()) as any;
    const token = env.TELEGRAM_BOT_TOKEN?.trim();

    if (update.callback_query) {
      const cb = update.callback_query;
      const chatId = cb.message?.chat?.id?.toString() || cb.from?.id?.toString();
      const messageId = cb.message?.message_id;
      const data = String(cb.data || 'nav:home');

      if (!chatId || !isValidTelegramSubscriberChatId(chatId)) {
        return okRes();
      }

      await answerCallbackQuery(token, cb.id);
      if (data === 'ai:prompt') {
        await sendChatAction(token, chatId, 'typing');
      }

      const rendered = await renderCallbackTarget(env, chatId, data);
      const sent =
        rendered.editInPlace && typeof messageId === 'number'
          ? await editTelegramMessage(token, chatId, messageId, rendered.text, rendered.markup)
          : await sendTelegramMessage(token, chatId, rendered.text, rendered.markup);
      return okRes(sent);
    }

    if (!update.message || !update.message.text) {
      return new Response('ok', { status: 200 });
    }

    const msg = update.message;
    const chatId = msg.chat?.id?.toString();
    if (!chatId || !isValidTelegramSubscriberChatId(chatId)) {
      return new Response('ok', { status: 200 });
    }

    const rawText = String(msg.text).trim();
    const profile = await getUserProfile(env, chatId);
    const lang: Locale = profile.lang === 'en' ? 'en' : 'vi';
    const isVi = lang === 'vi';
    const mode: ExperienceMode = profile.mode === 'pro' ? 'pro' : 'simple';
    const freq: DcaFrequency = profile.dca_frequency || 'monthly';
    const monthlyBudget = profile.monthly_budget || 500;

    if (rawText.startsWith('/')) {
      const spaceIdx = rawText.indexOf(' ');
      const rawCmd = (spaceIdx === -1 ? rawText : rawText.slice(0, spaceIdx)).toLowerCase();
      const cmd = rawCmd.split('@')[0];
      const argsRaw = spaceIdx === -1 ? '' : rawText.slice(spaceIdx + 1).trim();

      if (cmd === '/start' || cmd === '/help') {
        await ensureSubscriberDefaults(env, chatId);
        await scrubLegacyBinanceKeys(env, chatId);
        if (argsRaw.toLowerCase() === 'connect' || argsRaw.toLowerCase() === 'web') {
          await sendTelegramMessage(
            token,
            chatId,
            renderChatIdConnectView(chatId, lang),
            getHomeKeyboard(lang, mode)
          );
          return new Response('ok', { status: 200 });
        }
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        const portfolio = await getPortfolioSummary(env, chatId, state.live.price);
        const sent = await sendTelegramMessage(
          token,
          chatId,
          renderHomeDashboard(state, profile, portfolio),
          getHomeKeyboard(lang, mode)
        );
        return okRes(sent);
      }

      if (cmd === '/status') {
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        const sent = await sendTelegramMessage(
          token,
          chatId,
          renderSystemStatusView(state, profile),
          getHomeKeyboard(lang, mode)
        );
        return okRes(sent);
      }

      if (cmd === '/chatid' || cmd === '/connect' || cmd === '/xacthuc' || cmd === '/token') {
        await ensureSubscriberDefaults(env, chatId);
        const linkToken = await issueTelegramLinkToken(env.DB, chatId);
        const connectUrl = `https://btc.thunderkill016.workers.dev/settings?tg_chat=${encodeURIComponent(chatId)}&tg_token=${encodeURIComponent(linkToken)}`;
        const tokenBlock =
          lang === 'en'
            ? `\n\n🔐 <b>One-time Owner Token (24h, bound to this chat):</b>\n<code>${linkToken}</code>\n<a href="${connectUrl}">Open BTC Quant Settings with token</a>`
            : `\n\n🔐 <b>Mã xác thực chủ chat (24h, chỉ dùng cho chat này):</b>\n<code>${linkToken}</code>\n<a href="${connectUrl}">Mở Cài đặt BTC Quant (tự điền mã)</a>`;
        await sendTelegramMessage(
          token,
          chatId,
          renderChatIdConnectView(chatId, lang) + tokenBlock,
          getHomeKeyboard(lang, mode)
        );
        return new Response('ok', { status: 200 });
      }

      if (cmd === '/kehoach' || cmd === '/plan' || cmd === '/score') {
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        await sendTelegramMessage(
          token,
          chatId,
          renderV3ExecutionPlanFromState(state, lang, mode, monthlyBudget, freq),
          getPlanKeyboard(lang, mode)
        );
        return new Response('ok', { status: 200 });
      }

      if (cmd === '/vi' || cmd === '/portfolio') {
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        const portfolio = await getPortfolioSummary(env, chatId, state.live.price);
        await sendTelegramMessage(
          token,
          chatId,
          await renderUnifiedWalletView(env, state, profile, portfolio),
          getWalletKeyboard(lang)
        );
        return new Response('ok', { status: 200 });
      }

      if (cmd === '/mua' || cmd === '/buy') {
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        const parsed = parseTradeArgs(argsRaw, state.live.price);
        if (!parsed) {
          await sendTelegramMessage(
            token,
            chatId,
            isVi
              ? `⚠️ Cú pháp chưa đúng.\nVí dụ: <code>/mua 200</code> (dùng giá hiện tại) hoặc <code>/mua 200 58000</code>`
              : `⚠️ Invalid syntax.\nExample: <code>/mua 200</code> or <code>/mua 200 58000</code>`,
            getWalletKeyboard(lang)
          );
          return new Response('ok', { status: 200 });
        }
        const { btcAmount, sats } = await logSpotTransaction(env, chatId, parsed.usd, parsed.price);
        const portfolio = await getPortfolioSummary(env, chatId, state.live.price);
        const header = isVi
          ? `✅ <b>Đã ghi lệnh MUA:</b> <code>$${parsed.usd.toLocaleString()}</code> @ <code>$${Math.round(parsed.price).toLocaleString()}</code> (+<code>${btcAmount.toFixed(6)} BTC</code> ≈ ${sats.toLocaleString()} sats)\n\n`
          : `✅ <b>Logged BUY:</b> <code>$${parsed.usd.toLocaleString()}</code> @ <code>$${Math.round(parsed.price).toLocaleString()}</code> (+<code>${btcAmount.toFixed(6)} BTC</code>)\n\n`;
        await sendTelegramMessage(
          token,
          chatId,
          header + (await renderUnifiedWalletView(env, state, profile, portfolio)),
          getWalletKeyboard(lang)
        );
        return new Response('ok', { status: 200 });
      }

      if (cmd === '/ban' || cmd === '/sell') {
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        const parsed = parseTradeArgs(argsRaw, state.live.price);
        if (!parsed) {
          await sendTelegramMessage(
            token,
            chatId,
            isVi
              ? `⚠️ Cú pháp chưa đúng.\nVí dụ: <code>/ban 200</code> hoặc <code>/ban 200 95000</code>`
              : `⚠️ Invalid syntax.\nExample: <code>/ban 200</code> or <code>/ban 200 95000</code>`,
            getWalletKeyboard(lang)
          );
          return new Response('ok', { status: 200 });
        }
        const res = await logSpotSellTransaction(env, chatId, parsed.usd, parsed.price);
        if (res.btcSold <= 0) {
          await sendTelegramMessage(
            token,
            chatId,
            isVi
              ? `ℹ️ Sổ lệnh Spot chưa có BTC để ghi bán. Hãy dùng <code>/mua 200</code> trước.`
              : `ℹ️ Your Spot ledger holds 0 BTC. Log a buy first via <code>/mua 200</code>.`,
            getWalletKeyboard(lang)
          );
          return new Response('ok', { status: 200 });
        }
        const portfolio = await getPortfolioSummary(env, chatId, state.live.price);
        const header = isVi
          ? `📉 <b>Đã ghi lệnh BÁN:</b> <code>-${res.btcSold.toFixed(6)} BTC</code> @ <code>$${Math.round(parsed.price).toLocaleString()}</code>${res.capped ? ' <i>(đã giới hạn bằng toàn bộ số dư hiện có)</i>' : ''}\n\n`
          : `📉 <b>Logged SELL:</b> <code>-${res.btcSold.toFixed(6)} BTC</code> @ <code>$${Math.round(parsed.price).toLocaleString()}</code>${res.capped ? ' <i>(capped at held balance)</i>' : ''}\n\n`;
        await sendTelegramMessage(
          token,
          chatId,
          header + (await renderUnifiedWalletView(env, state, profile, portfolio)),
          getWalletKeyboard(lang)
        );
        return new Response('ok', { status: 200 });
      }

      if (cmd === '/xoa' || cmd === '/undo') {
        const removed = await deleteLastSpotTransaction(env, chatId);
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        const portfolio = await getPortfolioSummary(env, chatId, state.live.price);
        const prefix = removed
          ? isVi
            ? `🗑️ <b>Đã hoàn tác lệnh gần nhất:</b> ${(removed.side || 'BUY').toUpperCase()} <code>$${Math.round(removed.usd_amount).toLocaleString()}</code> @ <code>$${Math.round(removed.btc_price).toLocaleString()}</code>.\n\n`
            : `🗑️ <b>Undid latest entry:</b> ${(removed.side || 'BUY').toUpperCase()} <code>$${Math.round(removed.usd_amount).toLocaleString()}</code> @ <code>$${Math.round(removed.btc_price).toLocaleString()}</code>.\n\n`
          : isVi
            ? `ℹ️ Sổ lệnh Spot hiện đang trống.\n\n`
            : `ℹ️ Spot ledger is already empty.\n\n`;
        await sendTelegramMessage(
          token,
          chatId,
          prefix + (await renderUnifiedWalletView(env, state, profile, portfolio)),
          getWalletKeyboard(lang)
        );
        return new Response('ok', { status: 200 });
      }

      if (cmd === '/vilanh' || cmd === '/coldwallet') {
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        const body = await handleColdWalletCommand(env, chatId, argsRaw, lang, state);
        await sendTelegramMessage(token, chatId, body, getWalletKeyboard(lang));
        return new Response('ok', { status: 200 });
      }

      if (cmd === '/von' || cmd === '/budget') {
        const parts = argsRaw.split(/\s+/).filter(Boolean);
        const amount = parts[0] ? Number(parts[0].replace(/[$,_]/g, '')) : NaN;
        const nextFreq = parseCadenceToken(parts[1]) ?? parseCadenceToken(parts[0]);
        if ((!Number.isFinite(amount) || amount < 10) && !nextFreq) {
          await sendTelegramMessage(
            token,
            chatId,
            isVi
              ? `⚠️ Cú pháp: <code>/von 500</code> hoặc <code>/von 1000 weekly</code> (daily / weekly / monthly)`
              : `⚠️ Syntax: <code>/von 500</code> or <code>/von 1000 weekly</code> (daily / weekly / monthly)`,
            getHomeKeyboard(lang, mode)
          );
          return new Response('ok', { status: 200 });
        }
        const finalBudget = Number.isFinite(amount) && amount >= 10 ? Math.round(amount) : monthlyBudget;
        const finalFreq = nextFreq ?? freq;
        if (Number.isFinite(amount) && amount >= 10) await updateUserBudget(env, chatId, finalBudget);
        if (nextFreq) await setUserDcaFrequency(env, chatId, finalFreq);

        const state = await loadEdgeTelegramState(env, finalBudget, finalFreq);
        await sendTelegramMessage(
          token,
          chatId,
          renderV3ExecutionPlanFromState(state, lang, mode, finalBudget, finalFreq),
          getPlanKeyboard(lang, mode)
        );
        return new Response('ok', { status: 200 });
      }

      if (cmd === '/caidat' || cmd === '/settings') {
        const sub = await getAlertSubscription(env, chatId);
        await sendTelegramMessage(
          token,
          chatId,
          renderSettingsView(profile, sub),
          getSettingsKeyboard(lang, profile, sub)
        );
        return new Response('ok', { status: 200 });
      }

      if (cmd === '/radar') {
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        const sent = await sendTelegramMessage(
          token,
          chatId,
          renderCycleRadarView(state, profile),
          getAnalysisDetailKeyboard(lang, 'radar')
        );
        return okRes(sent);
      }

      if (cmd === '/stress') {
        const shockNum = Number(argsRaw);
        const shockPct =
          Number.isFinite(shockNum) && shockNum < 0 && shockNum >= -85 ? shockNum : -30;
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        await sendTelegramMessage(
          token,
          chatId,
          renderDerivativesStressView(state, profile, shockPct),
          getAnalysisDetailKeyboard(lang, 'stress')
        );
        return new Response('ok', { status: 200 });
      }

      if (cmd === '/exit') {
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        const portfolio = await getPortfolioSummary(env, chatId, state.live.price);
        await sendTelegramMessage(
          token,
          chatId,
          renderExitLadderView(state, profile, portfolio),
          getAnalysisDetailKeyboard(lang, 'exit')
        );
        return new Response('ok', { status: 200 });
      }

      if (cmd === '/macro') {
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        await sendTelegramMessage(
          token,
          chatId,
          renderMacroEtfView(state, profile),
          getAnalysisDetailKeyboard(lang, 'macro')
        );
        return new Response('ok', { status: 200 });
      }

      if (cmd === '/fees' || cmd === '/fee') {
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        await sendTelegramMessage(
          token,
          chatId,
          renderMempoolFeesView(state, profile),
          getFeesKeyboard(lang)
        );
        return new Response('ok', { status: 200 });
      }

      if (cmd === '/share') {
        const card = await renderProofShareCardMessage(env, lang);
        await sendTelegramMessage(token, chatId, card.text, getWalletKeyboard(lang));
        return new Response('ok', { status: 200 });
      }

      if (cmd === '/ketnoi') {
        await scrubLegacyBinanceKeys(env, chatId);
        await sendTelegramMessage(
          token,
          chatId,
          isVi
            ? `🔒 <b>BẢO MẬT ZERO-KNOWLEDGE ĐÃ NÂNG CẤP</b>\n` +
              `━━━━━━━━━━━━━━━━━━\n` +
              `Bot Telegram <b>không còn lưu trữ Binance API Key/Secret</b> trên máy chủ để đảm bảo an toàn tuyệt đối cho tài khoản của bạn (mọi khóa cũ nếu có đã được xóa sạch).\n\n` +
              `• Ghi sổ lệnh Spot trực tiếp: <code>/mua 200</code> · <code>/ban 200</code> · <code>/vi</code>\n` +
              `• Theo dõi ví lạnh công khai: <code>/vilanh bc1q... Ledger</code>\n` +
              `• Lấy Chat ID kết nối Web: <code>/chatid</code>`
            : `🔒 <b>ZERO-KNOWLEDGE SECURITY UPGRADE</b>\n` +
              `━━━━━━━━━━━━━━━━━━\n` +
              `The Telegram bot <b>no longer stores Binance API Keys/Secrets</b> on server infrastructure (any legacy credentials have been wiped).\n\n` +
              `• Log Spot fills locally: <code>/mua 200</code> · <code>/ban 200</code> · <code>/vi</code>\n` +
              `• Track cold addresses: <code>/vilanh bc1q... Ledger</code>\n` +
              `• Sync Web alerts: <code>/chatid</code>`,
          getWalletKeyboard(lang)
        );
        return new Response('ok', { status: 200 });
      }

      if (cmd === '/ai') {
        if (!argsRaw) {
          await sendTelegramMessage(
            token,
            chatId,
            isVi
              ? `🤖 Hãy gõ câu hỏi sau <code>/ai</code> hoặc nhắn trực tiếp câu hỏi bất kỳ!\nVí dụ: <code>/ai Hôm nay nên mua hay chờ?</code>`
              : `🤖 Add your question after <code>/ai</code> or simply type naturally!\nExample: <code>/ai Should I accumulate today?</code>`,
            getHomeKeyboard(lang, mode)
          );
          return new Response('ok', { status: 200 });
        }
        await sendChatAction(token, chatId, 'typing');
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        const aiRes = await runTelegramAiWithRateLimit(env, chatId, argsRaw, lang, state, mode);
        await sendTelegramMessage(
          token,
          chatId,
          aiRes.limited
            ? escapeTelegramHtml(aiRes.text)
            : markdownToTelegramHtml(aiRes.text) +
                `\n\n<i>🤖 ${escapeTelegramHtml(aiRes.model)} · /start</i>`,
          getHomeKeyboard(lang, mode)
        );
        return new Response('ok', { status: 200 });
      }
    }

    // Natural-language AI Q&A
    await sendChatAction(token, chatId, 'typing');
    const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
    const aiRes = await runTelegramAiWithRateLimit(env, chatId, rawText, lang, state, mode);
    const sent = await sendTelegramMessage(
      token,
      chatId,
      aiRes.limited
        ? escapeTelegramHtml(aiRes.text)
        : markdownToTelegramHtml(aiRes.text) +
            `\n\n<i>🤖 ${escapeTelegramHtml(aiRes.model)} · ${isVi ? 'Gõ /start để về bảng điều khiển' : 'Type /start for Home'}</i>`,
      getHomeKeyboard(lang, mode)
    );
    return okRes(sent);
  } catch (err) {
    console.error('Telegram webhook error:', err instanceof Error ? err.message : String(err));
    return okRes(false);
  }
}
