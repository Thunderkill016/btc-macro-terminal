/**
 * ==============================================================================
 * @AtorynBot v9.0 Clean Webhook Router & AI Chat Orchestrator
 * ==============================================================================
 */

import { runTelegramQuantAiQuestion } from '../aiQuantAgent';
import { readD1EdgeCache, writeD1EdgeCache } from '../core/edgeCache';
import { checkEdgeRateLimit, constantTimeEqual, escapeTelegramHtml } from '../core/security';
import type { DcaFrequency, Env, ExperienceMode, Locale, UserPersona, UserProfileRow } from '../core/types';
import { createCustomAlert, deleteCustomAlert, listCustomAlerts } from '../cron/alerts';
import {
  buildComboPresetConditions,
  COMBO_ALERT_PRESETS,
  createComboAlert,
  deleteComboAlert,
  formatComboConditionShort,
  listComboAlerts,
} from '../cron/comboAlerts';
import {
  NEWS_CACHE_KEY,
  normalizeInstitutionalNewsList,
  type InstitutionalNewsItem,
} from '../services/newsFeed';
import { loadEdgeTelegramState, type EdgeTelegramState } from './edgeStateReader';
import { issueTelegramLinkToken } from './chatAuthToken';
import {
  answerCallbackQuery,
  answerInlineQuery,
  editTelegramMessage,
  ensureTelegramCommandsV9Synced,
  ensureTelegramWebhookAllowedUpdatesSynced,
  getAlertsManagerKeyboard,
  getAnalysisDetailKeyboard,
  getAnalysisHubKeyboard,
  getFeesKeyboard,
  getHomeKeyboard,
  getNewsCalendarKeyboard,
  getOnboardingPersonaKeyboard,
  getPlanKeyboard,
  getReferralKeyboard,
  getSettingsKeyboard,
  getTrackRecordKeyboard,
  getWalletKeyboard,
  isValidTelegramSubscriberChatId,
  markdownToTelegramHtml,
  MINI_APP_URL,
  sendChatAction,
  sendTelegramMessage,
} from './telegramClient';
import {
  buildInlineQueryResults,
  parseTelegramAlertCommand,
  renderCustomAlertsView,
  renderMacroCalendarView,
  renderNewsCatalystView,
  renderOnboardingPersonaView,
  renderReferralView,
  renderTrackRecordView,
} from './telegramIntelligence';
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
  buildInlineSignalAuditArticle,
  buildInlineSoiHintArticle,
  computeSignalRiskMath,
  extractForwardMeta,
  fetchTelegramEmbedPost,
  formatSignalAuditMessage,
  getSignalAuditKeyboard,
  isForwardedTelegramMessage,
  loadLiveRadarIntegrity,
  lookupChannelReputation,
  looksLikeSignalQuery,
  parseForwardedSignal,
  parseTelegramPostLink,
} from './signalAuditor';
import {
  deleteLastSpotTransaction,
  ensureSubscriberDefaults,
  getAlertSubscription,
  getPortfolioSummary,
  getUserProfile,
  hasExistingUserProfile,
  logSpotSellTransaction,
  logSpotTransaction,
  recordReferralIfNew,
  scrubLegacyBinanceKeys,
  setUserDcaFrequency,
  setUserLang,
  setUserMode,
  setUserPersona,
  setUserQuietHours,
  toggleAlertChannel,
  updateUserBudget,
  upsertAlertSubscription,
  type AlertChannelKey,
  type PortfolioSummaryResult,
} from './userRepo';

async function runTelegramAiWithRateLimit(
  env: Env,
  chatId: string,
  question: string,
  lang: Locale,
  state: EdgeTelegramState,
  mode: ExperienceMode,
  profile?: UserProfileRow,
  portfolio?: PortfolioSummaryResult | null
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
    buildTelegramAiTelemetry(state, profile, portfolio),
    mode, env.DB, !!state.effectiveGate?.isHardGateLocked
  );
  return { limited: false, text: aiRes.text, model: aiRes.model };
}

function buildTelegramAiTelemetry(
  state: EdgeTelegramState,
  profile?: UserProfileRow,
  portfolio?: PortfolioSummaryResult | null
) {
  const { live, snap, v3Decision, effectiveGate, etfData } = state;
  const appliedMult = effectiveGate?.appliedMultiplier ?? null;
  const userContext =
    profile || portfolio
      ? {
          persona: profile?.persona ?? 'spot',
          monthlyBudgetUsd: Math.round(profile?.monthly_budget ?? 500),
          dcaFrequency: profile?.dca_frequency ?? 'monthly',
          spotBtcHeld: portfolio ? Number(portfolio.totalBtc.toFixed(6)) : 0,
          avgCostBasisUsd: portfolio && portfolio.totalBtc > 0 ? Math.round(portfolio.avgCostBasis) : null,
          unrealizedPnlPct:
            portfolio && portfolio.totalBtc > 0 ? Number(portfolio.pnlPercent.toFixed(2)) : null,
          txCount: portfolio?.txCount ?? 0,
        }
      : undefined;
  return {
    spotPrice: Math.round(live.price),
    priceChange24h: live.priceChange24h,
    confluenceScore: Number(snap.conf.scoreExact.toFixed(1)),
    zoneVi: snap.conf.zoneVi,
    zoneEn: snap.conf.zoneEn,
    modAhr999: snap.modAhr999,
    ...(userContext ? { userContext } : {}),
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

function getSuggestedT1Usd(state: EdgeTelegramState): number | undefined {
  return state.effectiveGate ? state.v3Decision.tranches[0]?.amountUsd : undefined;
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
  const persona: UserPersona = profile.persona || 'spot';

  if (action === 'onb:spot' || action === 'onb:trader' || action === 'onb:hybrid') {
    const picked: UserPersona =
      action === 'onb:trader' ? 'trader' : action === 'onb:hybrid' ? 'hybrid' : 'spot';
    await setUserPersona(env, chatId, picked);
    profile.persona = picked;
    await upsertAlertSubscription(env, chatId, {
      alertLimitTier: true,
      alertBearTrap: true,
      alertDailyBriefing: true,
      alertFeeSniper: picked === 'hybrid',
      alertCycleExit: true,
      alertBreakingNews: picked !== 'spot',
      alertMacroCalendar: true,
    });
    const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
    const portfolio = await getPortfolioSummary(env, chatId, state.live.price);
    const welcomeVi: Record<UserPersona, string> = {
      spot: '✅ Đã chọn hồ sơ <b>Tích sản Spot</b> (ít nhiễu: bật Gate, Limit Tier, Bản tin sáng & Lịch vĩ mô).\n\n',
      trader: '✅ Đã chọn hồ sơ <b>Trader Phái sinh</b> (bật Tin nóng HIGH, Bear-Trap, Lịch vĩ mô & Bản tin sáng).\n\n',
      hybrid: '✅ Đã chọn hồ sơ <b>Kết hợp</b> (bật đầy đủ 7 kênh cảnh báo; có thể tùy chỉnh trong Cài đặt).\n\n',
    };
    const welcomeEn: Record<UserPersona, string> = {
      spot: '✅ Persona set to <b>Spot Accumulator</b> (low-noise defaults).\n\n',
      trader: '✅ Persona set to <b>Perp & Macro Trader</b> (breaking catalysts & derivatives defaults).\n\n',
      hybrid: '✅ Persona set to <b>Hybrid</b> (all 7 alert channels enabled).\n\n',
    };
    return {
      text: (lang === 'vi' ? welcomeVi[picked] : welcomeEn[picked]) + renderHomeDashboard(state, profile, portfolio),
      markup: getHomeKeyboard(lang, mode, picked),
      editInPlace: true,
    };
  }

  if (action === 'nav:settings' || action === 'cmd_settings') {
    const sub = await getAlertSubscription(env, chatId);
    return {
      text: renderSettingsView(profile, sub),
      markup: getSettingsKeyboard(lang, profile, sub),
      editInPlace: true,
    };
  }

  if (action === 'set:persona') {
    const order: UserPersona[] = ['spot', 'trader', 'hybrid'];
    const nextPersona = order[(order.indexOf(persona) + 1) % order.length];
    await setUserPersona(env, chatId, nextPersona);
    profile.persona = nextPersona;
    const sub = await getAlertSubscription(env, chatId);
    return {
      text: renderSettingsView(profile, sub),
      markup: getSettingsKeyboard(lang, profile, sub),
      editInPlace: true,
    };
  }

  if (action === 'set:quiet') {
    const isCurrentlySet = profile.quiet_start_utc != null && profile.quiet_end_utc != null;
    const nextStart = isCurrentlySet ? null : 16;
    const nextEnd = isCurrentlySet ? null : 0;
    await setUserQuietHours(env, chatId, nextStart, nextEnd);
    profile.quiet_start_utc = nextStart;
    profile.quiet_end_utc = nextEnd;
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
      markup: getPlanKeyboard(lang, nextMode, getSuggestedT1Usd(state)),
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
    if (
      key === 'limit' ||
      key === 'bear' ||
      key === 'daily' ||
      key === 'fee' ||
      key === 'exit' ||
      key === 'news' ||
      key === 'cal'
    ) {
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
      markup: getHomeKeyboard(lang, mode, persona),
      editInPlace: true,
    };
  }

  if (action === 'nav:news') {
    const view = await renderNewsCatalystView(env, state, lang);
    return {
      text: view.text,
      markup: getNewsCalendarKeyboard(lang, 'news'),
      editInPlace: true,
    };
  }

  if (action === 'nav:cal') {
    const text = await renderMacroCalendarView(env, state, lang);
    return {
      text,
      markup: getNewsCalendarKeyboard(lang, 'cal'),
      editInPlace: true,
    };
  }

  if (action === 'nav:proof') {
    const text = await renderTrackRecordView(env, state, lang);
    return {
      text,
      markup: getTrackRecordKeyboard(lang),
      editInPlace: true,
    };
  }

  if (action === 'nav:ref') {
    const refView = await renderReferralView(env, chatId, lang);
    return {
      text: refView.text,
      markup: getReferralKeyboard(lang, refView.shareUrl),
      editInPlace: true,
    };
  }

  if (action === 'nav:alerts') {
    const view = await renderCustomAlertsView(env, chatId, state, lang);
    return {
      text: view.text,
      markup: getAlertsManagerKeyboard(lang, view.rules),
      editInPlace: true,
    };
  }

  if (action.startsWith('al:preset:')) {
    const preset = action.slice('al:preset:'.length);
    const created =
      preset === 'btc_dip'
        ? await createCustomAlert(env.DB, {
            chatId,
            metricKey: 'btc_price_usd',
            operator: 'lte',
            threshold: Math.round((state.live.price * 0.95) / 100) * 100,
            cooldownHours: 12,
          })
        : preset === 'funding_neg'
          ? await createCustomAlert(env.DB, {
              chatId,
              metricKey: 'funding_8h_pct',
              operator: 'lt',
              threshold: 0,
              cooldownHours: 12,
            })
          : preset === 'etf_inflow'
            ? await createCustomAlert(env.DB, {
                chatId,
                metricKey: 'etf_net_flow_m',
                operator: 'gte',
                threshold: 200,
                cooldownHours: 24,
              })
            : preset === 'fee_low'
              ? await createCustomAlert(env.DB, {
                  chatId,
                  metricKey: 'mempool_fee_sat',
                  operator: 'lte',
                  threshold: 5,
                  cooldownHours: 12,
                })
              : { ok: false as const, error: lang === 'vi' ? 'Preset không hợp lệ.' : 'Invalid preset.' };
    const banner = created.ok
      ? lang === 'vi'
        ? '✅ Đã tạo cảnh báo nhanh thành công.'
        : '✅ Quick alert rule added.'
      : `⚠️ ${escapeTelegramHtml(created.error)}`;
    const view = await renderCustomAlertsView(env, chatId, state, lang, banner);
    return {
      text: view.text,
      markup: getAlertsManagerKeyboard(lang, view.rules),
      editInPlace: true,
    };
  }

  if (action.startsWith('al:del:')) {
    const ruleId = action.slice('al:del:'.length);
    const deleted = await deleteCustomAlert(env.DB, ruleId, chatId);
    const banner = deleted
      ? lang === 'vi'
        ? '🗑️ Đã xóa cảnh báo.'
        : '🗑️ Alert rule deleted.'
      : lang === 'vi'
        ? '⚠️ Không tìm thấy cảnh báo cần xóa.'
        : '⚠️ Alert rule not found.';
    const view = await renderCustomAlertsView(env, chatId, state, lang, banner);
    return {
      text: view.text,
      markup: getAlertsManagerKeyboard(lang, view.rules),
      editInPlace: true,
    };
  }

  if (action.startsWith('fill:buy:')) {
    const usdRaw = Number(action.slice('fill:buy:'.length));
    if (!Number.isFinite(usdRaw) || usdRaw < 10 || usdRaw > 1_000_000) {
      return {
        text: lang === 'vi' ? '⚠️ Số tiền ghi lệnh nhanh không hợp lệ.' : '⚠️ Invalid 1-tap buy amount.',
        markup: getWalletKeyboard(lang),
        editInPlace: false,
      };
    }
    const { btcAmount, sats } = await logSpotTransaction(env, chatId, usdRaw, state.live.price);
    const portfolio = await getPortfolioSummary(env, chatId, state.live.price);
    const header =
      lang === 'vi'
        ? `✅ <b>Đã ghi khớp lệnh 1 chạm:</b> <code>$${usdRaw.toLocaleString()}</code> @ <code>$${Math.round(state.live.price).toLocaleString()}</code> (+<code>${btcAmount.toFixed(6)} BTC</code> ≈ ${sats.toLocaleString()} sats)\n\n`
        : `✅ <b>1-Tap Buy Logged:</b> <code>$${usdRaw.toLocaleString()}</code> @ <code>$${Math.round(state.live.price).toLocaleString()}</code> (+<code>${btcAmount.toFixed(6)} BTC</code>)\n\n`;
    return {
      text: header + (await renderUnifiedWalletView(env, state, profile, portfolio)),
      markup: getWalletKeyboard(lang),
      editInPlace: false,
    };
  }

  if (action === 'ai:news') {
    const newsView = await renderNewsCatalystView(env, state, lang);
    const topItem = newsView.topItem;
    if (!topItem) {
      return {
        text: lang === 'vi' ? 'ℹ️ Chưa có tin tức trong bộ nhớ đệm để phân tích.' : 'ℹ️ No cached news item available yet.',
        markup: getNewsCalendarKeyboard(lang, 'news'),
        editInPlace: false,
      };
    }
    const cacheKey = `tg_ai_news_cache:${topItem.id}:${lang}`;
    const cached = await readD1EdgeCache<{ text: string; model?: string }>(env.DB, cacheKey).catch(
      () => null
    );
    if (cached?.data?.text && Date.now() - cached.updatedAt < 15 * 60_000) {
      const footer =
        lang === 'vi'
          ? `\n\n<i>⚡ Phản hồi AI dùng chung (cache 15p · 0 neuron phụ)</i>`
          : `\n\n<i>⚡ Shared AI brief (15m cache · 0 extra neurons)</i>`;
      return {
        text: markdownToTelegramHtml(cached.data.text) + footer,
        markup: getNewsCalendarKeyboard(lang, 'news'),
        editInPlace: false,
      };
    }
    const headline = lang === 'vi' ? topItem.titleVi || topItem.title : topItem.title;
    const q =
      lang === 'vi'
        ? `Phân tích ngắn gọn tác động thực tế của tin tức này lên BTC (thanh khoản, lợi suất, phái sinh, rủi ro phản ứng ngược): "${headline}"`
        : `Briefly analyze the BTC market impact (liquidity, yields, derivatives, fade risk) of: "${headline}"`;
    const aiRes = await runTelegramAiWithRateLimit(env, chatId, q, lang, state, mode);
    if (aiRes.limited) {
      return {
        text: escapeTelegramHtml(aiRes.text),
        markup: getNewsCalendarKeyboard(lang, 'news'),
        editInPlace: false,
      };
    }
    await writeD1EdgeCache(env.DB, cacheKey, { text: aiRes.text, model: aiRes.model }).catch(() => {});
    return {
      text:
        markdownToTelegramHtml(aiRes.text) +
        `\n\n<i>🤖 ${escapeTelegramHtml(aiRes.model || 'Atoryn AI')} · ${lang === 'vi' ? 'Đã lưu cache 15p dùng chung' : 'Cached 15m'}</i>`,
      markup: getNewsCalendarKeyboard(lang, 'news'),
      editInPlace: false,
    };
  }

  if (action === 'nav:plan' || action === 'cmd_kehoach') {
    return {
      text: renderV3ExecutionPlanFromState(state, lang, mode, monthlyBudget, freq),
      markup: getPlanKeyboard(lang, mode, getSuggestedT1Usd(state)),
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
    const portfolio = await getPortfolioSummary(env, chatId, state.live.price).catch(() => null);
    const aiRes = await runTelegramAiWithRateLimit(env, chatId, q, lang, state, mode, profile, portfolio);
    if (aiRes.limited) {
      return {
        text: escapeTelegramHtml(aiRes.text),
        markup: getHomeKeyboard(lang, mode, persona),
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
      markup: getHomeKeyboard(lang, mode, persona),
      editInPlace: false,
    };
  }

  const portfolio = await getPortfolioSummary(env, chatId, state.live.price);
  return {
    text: renderHomeDashboard(state, profile, portfolio),
    markup: getHomeKeyboard(lang, mode, persona),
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
    await ensureTelegramWebhookAllowedUpdatesSynced(env);
    const update = (await request.json()) as any;
    const token = env.TELEGRAM_BOT_TOKEN?.trim();

    if (update.inline_query?.id) {
      const iq = update.inline_query;
      const iqQuery = String(iq.query || '').trim();
      const iqLang: Locale = String(iq.from?.language_code || '').toLowerCase().startsWith('en')
        ? 'en'
        : 'vi';
      const [state, newsCache] = await Promise.all([
        loadEdgeTelegramState(env, 500, 'monthly'),
        readD1EdgeCache<InstitutionalNewsItem[]>(env.DB, NEWS_CACHE_KEY).catch(() => null),
      ]);
      const newsItems = normalizeInstitutionalNewsList(newsCache?.data || []);
      let articles = buildInlineQueryResults(iqQuery, state, newsItems, iqLang);
      if (looksLikeSignalQuery(iqQuery)) {
        const meta = extractForwardMeta(null);
        const link = parseTelegramPostLink(iqQuery);
        let inspectText = iqQuery;
        if (link) {
          meta.handle = link.handle;
          meta.postId = link.postId;
          meta.originType = 'link';
          const fetched = await fetchTelegramEmbedPost(link.handle, link.postId);
          if (fetched) inspectText = fetched;
        }
        const liveChannels = await loadLiveRadarIntegrity(env);
        const parsed = parseForwardedSignal(inspectText, state?.live?.price ?? null);
        const risk = computeSignalRiskMath(parsed, 10000, 1, 0.05);
        const rep = lookupChannelReputation(meta, liveChannels);
        articles = [buildInlineSignalAuditArticle(meta, parsed, risk, rep, iqLang), ...articles];
      } else if (!iqQuery) {
        articles = [...articles, buildInlineSoiHintArticle(iqLang)];
      }
      const sent = await answerInlineQuery(token, String(iq.id), articles, 30);
      return okRes(sent);
    }

    if (update.callback_query) {
      const cb = update.callback_query;
      const chatId = cb.message?.chat?.id?.toString() || cb.from?.id?.toString();
      const messageId = cb.message?.message_id;
      const data = String(cb.data || 'nav:home');

      if (!chatId || !isValidTelegramSubscriberChatId(chatId)) {
        return okRes();
      }

      await answerCallbackQuery(token, cb.id);
      if (data === 'ai:prompt' || data === 'ai:news') {
        await sendChatAction(token, chatId, 'typing');
      }

      const rendered = await renderCallbackTarget(env, chatId, data);
      const sent =
        rendered.editInPlace && typeof messageId === 'number'
          ? await editTelegramMessage(token, chatId, messageId, rendered.text, rendered.markup)
          : await sendTelegramMessage(token, chatId, rendered.text, rendered.markup);
      return okRes(sent);
    }

    if (!update.message || (!update.message.text && !update.message.caption)) {
      return new Response('ok', { status: 200 });
    }

    const msg = update.message;
    const chatId = msg.chat?.id?.toString();
    if (!chatId || !isValidTelegramSubscriberChatId(chatId)) {
      return new Response('ok', { status: 200 });
    }
    const chatType = String(msg.chat?.type || 'private');
    const isGroupChat = chatType === 'group' || chatType === 'supergroup';

    const rawText = String(msg.text || msg.caption || '').trim();
    const isStartCmd = /^\/start(?:@[a-z0-9_]+)?(?:\s|$)/i.test(rawText);
    const existedBeforeStart = !isGroupChat && isStartCmd ? await hasExistingUserProfile(env, chatId) : true;
    const profile = await getUserProfile(env, chatId);
    const lang: Locale = profile.lang === 'en' ? 'en' : 'vi';
    const isVi = lang === 'vi';
    const mode: ExperienceMode = profile.mode === 'pro' ? 'pro' : 'simple';
    const freq: DcaFrequency = profile.dca_frequency || 'monthly';
    const monthlyBudget = profile.monthly_budget || 500;
    const persona: UserPersona = profile.persona || 'spot';

    // Forward-to-Audit (DM only — never spam groups on forwarded chatter)
    if (!isGroupChat && isForwardedTelegramMessage(msg)) {
      const meta = extractForwardMeta(msg);
      const [liveChannels, state] = await Promise.all([
        loadLiveRadarIntegrity(env),
        loadEdgeTelegramState(env, monthlyBudget, freq).catch(() => null),
      ]);
      const parsed = parseForwardedSignal(rawText, state?.live?.price ?? null);
      const refCap = Math.max(1000, monthlyBudget * 10);
      const risk = computeSignalRiskMath(parsed, refCap, 1, 0.05);
      const rep = lookupChannelReputation(meta, liveChannels);
      const sent = await sendTelegramMessage(
        token,
        chatId,
        formatSignalAuditMessage(meta, parsed, risk, rep, lang),
        getSignalAuditKeyboard(lang, { parsed, meta, isGroupOrInline: false })
      );
      return okRes(sent);
    }

    if (rawText.startsWith('/')) {
      const spaceIdx = rawText.indexOf(' ');
      const rawCmd = (spaceIdx === -1 ? rawText : rawText.slice(0, spaceIdx)).toLowerCase();
      const cmd = rawCmd.split('@')[0];
      const argsRaw = spaceIdx === -1 ? '' : rawText.slice(spaceIdx + 1).trim();

      if (cmd === '/start' || cmd === '/help') {
        if (isGroupChat) {
          const sent = await sendTelegramMessage(
            token,
            chatId,
            isVi
              ? `🛡️ <b>ATORYN · SOI KÈO TRONG GROUP</b>\n• Reply <code>/soi</code> vào bất kỳ tin nhắn kèo nào để kiểm toán rủi ro, cảnh báo thanh lý trước SL và trượt giá.\n• Hoặc gõ inline: <code>@AtorynBot BTC LONG 50000 SL 49000 TP 52000 10x</code>\n\n<i>Bot không spam hội thoại thường trong group.</i>`
              : `🛡️ <b>ATORYN · GROUP SIGNAL AUDITOR</b>\n• Reply <code>/soi</code> to any signal message for instant risk audit, liquidation check &amp; slippage stress.\n• Or type inline: <code>@AtorynBot BTC LONG 50000 SL 49000 TP 52000 10x</code>\n\n<i>Bot stays silent on normal group chat.</i>`,
            getSignalAuditKeyboard(lang, { isGroupOrInline: true }),
            { replyToMessageId: msg.message_id }
          );
          return okRes(sent);
        }
        await ensureSubscriberDefaults(env, chatId);
        await scrubLegacyBinanceKeys(env, chatId);
        if (argsRaw.toLowerCase().startsWith('ref_')) {
          await recordReferralIfNew(env, chatId, argsRaw.slice(4));
        }
        if (argsRaw.toLowerCase() === 'soi') {
          const sent = await sendTelegramMessage(
            token,
            chatId,
            isVi
              ? `🔎 <b>SOI KÈO TỰ ĐỘNG (@AtorynBot)</b>\nHãy <b>Forward trực tiếp</b> bài kèo bất kỳ vào đây, dán link <code>t.me/...</code> hoặc nhập:\n<code>/soi BTC LONG Entry 50000 SL 48800 TP 53000 10x</code>\n\n💡 <i>Trong group chat:</i> gõ <code>@AtorynBot &lt;kèo&gt;</code> hoặc reply <code>/soi</code> vào tin nhắn kèo.`
              : `🔎 <b>SIGNAL AUDITOR (@AtorynBot)</b>\n<b>Forward</b> any signal post here, paste a <code>t.me/...</code> link, or type:\n<code>/soi BTC LONG Entry 50000 SL 48800 TP 53000 10x</code>\n\n💡 <i>In group chats:</i> type <code>@AtorynBot &lt;signal&gt;</code> or reply <code>/soi</code> to any signal.`,
            getSignalAuditKeyboard(lang, { isGroupOrInline: false })
          );
          return okRes(sent);
        }
        if (argsRaw.toLowerCase() === 'connect' || argsRaw.toLowerCase() === 'web') {
          await sendTelegramMessage(
            token,
            chatId,
            renderChatIdConnectView(chatId, lang),
            getHomeKeyboard(lang, mode, persona)
          );
          return new Response('ok', { status: 200 });
        }
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        if (cmd === '/start' && !existedBeforeStart && argsRaw.toLowerCase() !== 'skip') {
          const sent = await sendTelegramMessage(
            token,
            chatId,
            renderOnboardingPersonaView(lang, state.live.price, state.live.p2pUsdtVnd),
            getOnboardingPersonaKeyboard(lang)
          );
          return okRes(sent);
        }
        const portfolio = await getPortfolioSummary(env, chatId, state.live.price);
        const sent = await sendTelegramMessage(
          token,
          chatId,
          renderHomeDashboard(state, profile, portfolio),
          getHomeKeyboard(lang, mode, persona)
        );
        return okRes(sent);
      }

      if (cmd === '/hoso' || cmd === '/persona') {
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        const sent = await sendTelegramMessage(
          token,
          chatId,
          renderOnboardingPersonaView(lang, state.live.price, state.live.p2pUsdtVnd),
          getOnboardingPersonaKeyboard(lang)
        );
        return okRes(sent);
      }

      if (cmd === '/tin' || cmd === '/news') {
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        const view = await renderNewsCatalystView(env, state, lang);
        const sent = await sendTelegramMessage(
          token,
          chatId,
          view.text,
          getNewsCalendarKeyboard(lang, 'news')
        );
        return okRes(sent);
      }

      if (cmd === '/lich' || cmd === '/cal' || cmd === '/calendar') {
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        const text = await renderMacroCalendarView(env, state, lang);
        const sent = await sendTelegramMessage(
          token,
          chatId,
          text,
          getNewsCalendarKeyboard(lang, 'cal')
        );
        return okRes(sent);
      }

      if (cmd === '/trackrecord' || cmd === '/proof' || cmd === '/kiemchung') {
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        const text = await renderTrackRecordView(env, state, lang);
        const sent = await sendTelegramMessage(token, chatId, text, getTrackRecordKeyboard(lang));
        return okRes(sent);
      }

      if (cmd === '/ref' || cmd === '/moi' || cmd === '/invite') {
        const refView = await renderReferralView(env, chatId, lang);
        const sent = await sendTelegramMessage(
          token,
          chatId,
          refView.text,
          getReferralKeyboard(lang, refView.shareUrl)
        );
        return okRes(sent);
      }

      if (cmd === '/alert' || cmd === '/canhbao') {
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        const parsed = parseTelegramAlertCommand(argsRaw);
        let banner: string | undefined;
        if (parsed.kind === 'create') {
          const res = await createCustomAlert(env.DB, {
            chatId,
            metricKey: parsed.metricKey,
            operator: parsed.operator,
            threshold: parsed.threshold,
            cooldownHours: parsed.cooldownHours,
          });
          banner = res.ok
            ? isVi
              ? '✅ Đã tạo cảnh báo tùy biến.'
              : '✅ Custom alert created.'
            : `⚠️ ${escapeTelegramHtml(res.error)}`;
        } else if (parsed.kind === 'delete') {
          const rules = await listCustomAlerts(env.DB, chatId);
          const idxNum = /^\d+$/.test(parsed.target) ? Number(parsed.target) : NaN;
          const targetId =
            Number.isFinite(idxNum) && idxNum >= 1 && idxNum <= rules.length
              ? rules[idxNum - 1].id
              : parsed.target;
          const deleted = await deleteCustomAlert(env.DB, targetId, chatId);
          banner = deleted
            ? isVi
              ? '🗑️ Đã xóa cảnh báo.'
              : '🗑️ Alert deleted.'
            : isVi
              ? '⚠️ Không tìm thấy cảnh báo phù hợp.'
              : '⚠️ Alert not found.';
        } else if (parsed.kind === 'invalid') {
          banner = `⚠️ ${escapeTelegramHtml(isVi ? parsed.hintVi : parsed.hintEn)}`;
        }
        const view = await renderCustomAlertsView(env, chatId, state, lang, banner);
        const sent = await sendTelegramMessage(
          token,
          chatId,
          view.text,
          getAlertsManagerKeyboard(lang, view.rules)
        );
        return okRes(sent);
      }

      if (cmd === '/combo') {
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        const argTrim = argsRaw.trim();
        let banner = '';
        if (/^[123]$/.test(argTrim)) {
          const built = buildComboPresetConditions(argTrim, state.live.price);
          if (built) {
            const res = await createComboAlert(env.DB, {
              chatId,
              name: isVi ? built.preset.nameVi : built.preset.nameEn,
              conditions: built.conditions,
              cooldownHours: 12,
            });
            banner = res.ok
              ? isVi
                ? `✅ Đã tạo Combo Alert: <b>${escapeTelegramHtml(res.rule.name)}</b>\n\n`
                : `✅ Combo Alert created: <b>${escapeTelegramHtml(res.rule.name)}</b>\n\n`
              : `⚠️ ${escapeTelegramHtml(res.error)}\n\n`;
          }
        } else if (argTrim.toLowerCase().startsWith('del ')) {
          const target = argTrim.slice(4).trim();
          const existing = await listComboAlerts(env.DB, chatId);
          const idxNum = /^\d+$/.test(target) ? Number(target) : NaN;
          const targetId =
            Number.isFinite(idxNum) && idxNum >= 1 && idxNum <= existing.length
              ? existing[idxNum - 1].id
              : target;
          const okDel = await deleteComboAlert(env.DB, targetId, chatId);
          banner = okDel
            ? isVi
              ? '🗑️ Đã xóa Combo Alert.\n\n'
              : '🗑️ Combo Alert deleted.\n\n'
            : isVi
              ? '⚠️ Không tìm thấy Combo Alert.\n\n'
              : '⚠️ Combo Alert not found.\n\n';
        }
        const rules = await listComboAlerts(env.DB, chatId);
        const activeBlock = rules.length
          ? rules
              .map(
                (r, idx) =>
                  `${idx + 1}. <b>${escapeTelegramHtml(r.name)}</b>\n` +
                  `   <i>${r.conditions.map((c) => escapeTelegramHtml(formatComboConditionShort(c, lang))).join(' VÀ ')}</i>`
              )
              .join('\n')
          : isVi
            ? '<i>Chưa có Combo Alert nào.</i>'
            : '<i>No combo alerts yet.</i>';
        const presetBlock = COMBO_ALERT_PRESETS.map(
          (p) => `• <code>/combo ${p.index}</code> — ${escapeTelegramHtml(isVi ? p.nameVi : p.nameEn)}`
        ).join('\n');
        const msg =
          banner +
          (isVi
            ? `🎯 <b>COMBO ALERTS (ĐA ĐIỀU KIỆN AND · ${rules.length}/3)</b>\n<blockquote>${activeBlock}</blockquote>\n<b>Tạo nhanh preset:</b>\n${presetBlock}\nXóa: <code>/combo del 1</code>`
            : `🎯 <b>COMBO ALERTS (AND LOGIC · ${rules.length}/3)</b>\n<blockquote>${activeBlock}</blockquote>\n<b>Quick presets:</b>\n${presetBlock}\nDelete: <code>/combo del 1</code>`);
        const sent = await sendTelegramMessage(token, chatId, msg, {
          inline_keyboard: [
            [
              {
                text: isVi ? '🚀 Mở Alert Studio (Mini App)' : '🚀 Open Alert Studio',
                web_app: { url: MINI_APP_URL },
              },
            ],
          ],
        });
        return okRes(sent);
      }

      if (cmd === '/imlang' || cmd === '/quiet') {
        const argLower = argsRaw.toLowerCase();
        const turnOff = argLower === 'off' || argLower === 'tat';
        const isCurrentlySet = profile.quiet_start_utc != null && profile.quiet_end_utc != null;
        const nextStart = turnOff ? null : isCurrentlySet && argLower === '' ? null : 16;
        const nextEnd = turnOff ? null : isCurrentlySet && argLower === '' ? null : 0;
        await setUserQuietHours(env, chatId, nextStart, nextEnd);
        profile.quiet_start_utc = nextStart;
        profile.quiet_end_utc = nextEnd;
        const sub = await getAlertSubscription(env, chatId);
        const notice =
          nextStart != null
            ? isVi
              ? '🌙 Đã bật <b>Giờ yên lặng (23:00–07:00 VN)</b>. Cảnh báo khẩn/exit vẫn được gửi.\n\n'
              : '🌙 <b>Quiet Hours ON (23:00–07:00 VN / 16:00–00:00 UTC)</b>.\n\n'
            : isVi
              ? '🔔 Đã tắt <b>Giờ yên lặng</b>.\n\n'
              : '🔔 <b>Quiet Hours OFF</b>.\n\n';
        const sent = await sendTelegramMessage(
          token,
          chatId,
          notice + renderSettingsView(profile, sub),
          getSettingsKeyboard(lang, profile, sub)
        );
        return okRes(sent);
      }

      if (cmd === '/status') {
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        const sent = await sendTelegramMessage(
          token,
          chatId,
          renderSystemStatusView(state, profile),
          getHomeKeyboard(lang, mode, persona)
        );
        return okRes(sent);
      }

      if (cmd === '/desktop' || cmd === '/web') {
        const configuredAdmin = String(env.TELEGRAM_ADMIN_CHAT_ID || '1962417775').trim();
        const isOwnerChat =
          String(chatId).trim() === '1962417775' || String(chatId).trim() === configuredAdmin;
        if (!isOwnerChat) {
          await sendTelegramMessage(
            token,
            chatId,
            '🔒 Lệnh <code>/desktop</code> chỉ dành cho tài khoản chủ Atoryn.',
            getHomeKeyboard(lang, mode, persona)
          );
          return new Response('ok', { status: 200 });
        }
        const botId = String(token || '').split(':')[0] || '8479878458';
        let desktopUrl = '';
        try {
          const resp = await env.ATORYN?.fetch('https://audit.internal/api/internal/desktop-link', {
            method: 'POST',
            headers: {
              'X-Atoryn-Internal': 'edge-bot',
              'X-Atoryn-Bot-Id': botId,
              'X-Atoryn-Owner': '1962417775',
            },
            signal: AbortSignal.timeout(5000),
          });
          if (resp?.ok) {
            const data = (await resp.json().catch(() => null)) as { ok?: boolean; url?: string } | null;
            if (data?.ok && typeof data.url === 'string' && data.url) {
              desktopUrl = data.url;
            }
          }
        } catch (err) {
          console.error('[Telegram] /desktop link mint failed:', err instanceof Error ? err.message : String(err));
        }
        if (!desktopUrl) {
          await sendTelegramMessage(
            token,
            chatId,
            '⚠️ Chưa tạo được link Desktop lúc này. Hãy thử lại sau ít giây hoặc mở Bản Desktop từ Mini App.',
            getHomeKeyboard(lang, mode, persona)
          );
          return new Response('ok', { status: 200 });
        }
        const textHtml =
          `🖥️ <b>Đăng nhập Atoryn Desktop (1 chạm)</b>\n\n` +
          `• Link có hiệu lực <b>15 phút</b> và <b>chỉ dùng 1 lần</b>.\n` +
          `• Sau khi mở, trình duyệt sẽ giữ đăng nhập <b>7 ngày</b> bằng cookie bảo mật (HttpOnly, SameSite=Lax).\n` +
          `• Tự đồng bộ <b>Sổ Lãi/Lỗ</b>, <b>Binance</b>, <b>Radar 95 kênh</b> và <b>Cảnh báo Bot</b>.\n\n` +
          `<i>Không chuyển tiếp link này cho người khác.</i>`;
        await sendTelegramMessage(token, chatId, textHtml, {
          inline_keyboard: [
            [{ text: '🖥️ Mở Atoryn Desktop (Đăng nhập 1 chạm)', url: desktopUrl }],
          ],
        });
        return new Response('ok', { status: 200 });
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
          getHomeKeyboard(lang, mode, persona)
        );
        return new Response('ok', { status: 200 });
      }

      if (cmd === '/kehoach' || cmd === '/plan' || cmd === '/score') {
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        await sendTelegramMessage(
          token,
          chatId,
          renderV3ExecutionPlanFromState(state, lang, mode, monthlyBudget, freq),
          getPlanKeyboard(lang, mode, getSuggestedT1Usd(state))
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
            getHomeKeyboard(lang, mode, persona)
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
          getPlanKeyboard(lang, mode, getSuggestedT1Usd(state))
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

      if (cmd === '/soi' || cmd === '/checksignal') {
        const replyMsg = msg.reply_to_message;
        const replyText = String(replyMsg?.text || replyMsg?.caption || '').trim();
        let inspectText = argsRaw;
        let meta = extractForwardMeta(null);

        if (!inspectText && replyMsg && replyText) {
          inspectText = replyText;
          meta = extractForwardMeta(replyMsg);
          if (!meta.isForwarded) {
            meta.originType = 'chat';
            meta.handle = replyMsg.from?.username || null;
            meta.title =
              [replyMsg.from?.first_name, replyMsg.from?.last_name].filter(Boolean).join(' ') ||
              replyMsg.from?.username ||
              msg.chat?.title ||
              null;
          }
        }

        if (!inspectText) {
          await sendTelegramMessage(
            token,
            chatId,
            isVi
              ? `🔎 <b>SOI KÈO TỰ ĐỘNG</b>\nHãy <b>Reply</b> <code>/soi</code> vào tin nhắn kèo, <b>Forward</b> bài kèo vào bot, hoặc dán nội dung / link:\n<code>/soi https://t.me/CRYPTOPRIME70/123</code>\n<code>/soi BTC LONG Entry 50000 SL 48800 TP 53000 10x</code>`
              : `🔎 <b>SIGNAL AUDITOR</b>\n<b>Reply</b> <code>/soi</code> to a signal message, <b>forward</b> it to this bot, or pass text / link:\n<code>/soi https://t.me/CRYPTOPRIME70/123</code>\n<code>/soi BTC LONG Entry 50000 SL 48800 TP 53000 10x</code>`,
            getSignalAuditKeyboard(lang, { isGroupOrInline: isGroupChat }),
            isGroupChat ? { replyToMessageId: msg.message_id } : undefined
          );
          return new Response('ok', { status: 200 });
        }

        const link = parseTelegramPostLink(inspectText);
        if (link) {
          meta.handle = link.handle;
          meta.postId = link.postId;
          meta.originType = 'link';
          const fetched = await fetchTelegramEmbedPost(link.handle, link.postId);
          if (!fetched) {
            await sendTelegramMessage(
              token,
              chatId,
              isVi
                ? `⚠️ Không đọc được bài công khai <code>t.me/${escapeTelegramHtml(link.handle)}/${link.postId}</code>. Kênh có thể riêng tư — hãy <b>forward trực tiếp</b> bài vào bot.`
                : `⚠️ Could not read public post <code>t.me/${escapeTelegramHtml(link.handle)}/${link.postId}</code>. Try <b>forwarding</b> it directly.`,
              getSignalAuditKeyboard(lang, { isGroupOrInline: isGroupChat }),
              isGroupChat ? { replyToMessageId: msg.message_id } : undefined
            );
            return new Response('ok', { status: 200 });
          }
          inspectText = fetched;
        }
        const [liveChannels, state] = await Promise.all([
          loadLiveRadarIntegrity(env),
          loadEdgeTelegramState(env, monthlyBudget, freq).catch(() => null),
        ]);
        const parsed = parseForwardedSignal(inspectText, state?.live?.price ?? null);
        const refCap = isGroupChat ? 10000 : Math.max(1000, monthlyBudget * 10);
        const risk = computeSignalRiskMath(parsed, refCap, 1, 0.05);
        const rep = lookupChannelReputation(meta, liveChannels);
        const sent = await sendTelegramMessage(
          token,
          chatId,
          formatSignalAuditMessage(meta, parsed, risk, rep, lang, { isGroupOrInline: isGroupChat }),
          getSignalAuditKeyboard(lang, { parsed, meta, isGroupOrInline: isGroupChat }),
          isGroupChat ? { replyToMessageId: replyMsg?.message_id ?? msg.message_id } : undefined
        );
        return okRes(sent);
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
            getHomeKeyboard(lang, mode, persona)
          );
          return new Response('ok', { status: 200 });
        }
        await sendChatAction(token, chatId, 'typing');
        const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
        const portfolio = await getPortfolioSummary(env, chatId, state.live.price).catch(() => null);
        const aiRes = await runTelegramAiWithRateLimit(env, chatId, argsRaw, lang, state, mode, profile, portfolio);
        await sendTelegramMessage(
          token,
          chatId,
          aiRes.limited
            ? escapeTelegramHtml(aiRes.text)
            : markdownToTelegramHtml(aiRes.text) +
                `\n\n<i>🤖 ${escapeTelegramHtml(aiRes.model)} · /start</i>`,
          getHomeKeyboard(lang, mode, persona)
        );
        return new Response('ok', { status: 200 });
      }
    }

    // Never run natural-language AI chatter inside group chats
    if (isGroupChat) {
      return new Response('ok', { status: 200 });
    }

    // Natural-language AI Q&A
    await sendChatAction(token, chatId, 'typing');
    const state = await loadEdgeTelegramState(env, monthlyBudget, freq);
    const portfolio = await getPortfolioSummary(env, chatId, state.live.price).catch(() => null);
    const aiRes = await runTelegramAiWithRateLimit(env, chatId, rawText, lang, state, mode, profile, portfolio);
    const sent = await sendTelegramMessage(
      token,
      chatId,
      aiRes.limited
        ? escapeTelegramHtml(aiRes.text)
        : markdownToTelegramHtml(aiRes.text) +
            `\n\n<i>🤖 ${escapeTelegramHtml(aiRes.model)} · ${isVi ? 'Gõ /start để về bảng điều khiển' : 'Type /start for Home'}</i>`,
      getHomeKeyboard(lang, mode, persona)
    );
    return okRes(sent);
  } catch (err) {
    console.error('Telegram webhook error:', err instanceof Error ? err.message : String(err));
    return okRes(false);
  }
}
