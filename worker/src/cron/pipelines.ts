import { noteCronError } from '../core/cronUsage';
import { archiveNews, dailyRisks, eligibleNews, deliver, newsDeliveryKey } from '../services/newsDelivery';
import type { InstitutionalNewsItem } from '../services/newsFeed';
import {currentLimits} from '../../../src/domain/quant/v3/dailyLimits';

import {
  fetchLiveDeribitOptionsSurface,
  fetchLiveFredMacroSeries,

  fetchLiveWalkForwardBrierAudit,
  syncAndVerifyForecastLedger,
} from '../forecastQuantEdge';
import {
  fetchFreeOnchainAndLiquidationBrief,
  handleDataHealthEndpoint,
  handleHybridOnchainEndpoint,
  handleInstitutionalDerivativesEndpoint,
  upsertD1TelemetrySnapshot,
} from '../institutionalQuantApi';
import {
  claimD1AlertCooldown,
  readD1EdgeCache, readCacheSet, publishCacheSet,
  upsertD1PitFeatureSnapshot,
  writeD1EdgeCache,
} from '../core/edgeCache';
import { DEFAULT_CORS_HEADERS, runInBatches } from '../core/security';
import type {
  AlertSubscriberRow,
  DcaFrequency,
  Env,
  ExperienceMode,
  Locale,
  V3DailyLimitAnchor, LiveMarketSnapshot, EdgeQuantSnapshot,
} from '../core/types';
import { accumulateEtfHistoryInD1, fetchLiveUsSpotEtfFlows } from '../services/etfFlowsService';
import { fetchDeribitStrikeWalls } from '../services/deribitOptions';
import { applyBigQueryT0Overlay, COINTIME_BQ_T0_KEY } from '../services/cointimeUtxoService';
import { evaluatePersonalAlertsCron } from './personalAlerts';
import { stageDerivatives } from '../services/instDerivativesService';
import {
  anchorAndPersistOtsMerkleRoot,
  readOtsAnchor,
  upgradePendingOtsAnchors,
} from '../services/otsAnchorService';
import { fetchLiveStablecoinLiquidity } from '../services/stablecoinLiquidityService';
import { refreshInstitutionalNewsFeed, THUNDERFEED_BRIDGE_CACHE_KEY } from '../services/newsFeed';
import { runAndPersistDataIntegrityAudit } from '../services/dataIntegrityAuditService';
import { buildEdgeQuantSnapshot, getLiveMarketSnapshot } from '../services/marketSnapshot';
import { evaluateCustomAlertsCron, MAX_DM_FANOUT_PER_INVOCATION } from './alerts';
import { evaluateComboAlertsCron } from './comboAlerts';
import { NEWS_CACHE_KEY } from '../services/newsFeed';
import { updateNewsEventStudyCron } from '../services/newsEventStudyService';
import { evaluateWatchdogAlertCron } from './watchdogAlert';
import { recordStrategyGateTransition, readStrategyGateEvents } from '../services/strategyGateLedgerService';
import { countCacheCall } from '../core/cronUsage';
import { recordVintages } from '../services/macroVintages';
import { buildAndPersistAtorynV4Market, type AtorynV4MarketPayload } from '../services/atorynV4MarketService';
import { buildCanonical, CANDLE_REUSE_MS, CANONICAL_KEY, parseCanonical, currentStrategy, type CanonicalStrategy, type BasisData } from '../../../src/domain/quant/canonicalSnapshot';
import { buildEffectiveGate } from '../../../src/domain/quant/effectiveGateBuilder';
import { DEFAULT_MAX_AGE_MS, etfGateObservation, staleSthBasis, type EtfGatePayload } from '../../../src/domain/quant/dataContractGuards';
import { loadEdgeTelegramState } from '../telegram/edgeStateReader';
import { getUserProfile, isWithinQuietHours } from '../telegram/userRepo';
import {
  buildBreakingCatalystChannelPost,
  buildDailyBriefChannelPost,
  buildDailyLimitAnchor,
  buildDerivativesPulseChannelPost,
  buildEtfDailyPrintChannelPost,
  buildMacroPreEventChannelPost,
  computeEdgeV3AllocationPlan,
  ensureTelegramCommandsV9Synced,
  ensureTelegramWebhookAllowedUpdatesSynced,
  evaluateDerivativesExtremePulse,
  evaluateLimitTierTrigger,
  findImminentHighImpactMacroEvent,
  getFeesKeyboard,
  getInlineDashboardKeyboard,
  isValidTelegramSubscriberChatId,
  renderLimitTierTouchAlert,
  renderLiveBearTrapAlert,
  sendTelegramMessage,
  V3_LIMIT_ANCHOR_CACHE_KEY,
} from '../telegram/botService';

const BEAR_TRAP_COOLDOWN_MS = 12 * 3600 * 1000;
const FEE_SNIPER_D1_COOLDOWN_MS = 24 * 3600 * 1000;
const LIMIT_TIER_COOLDOWN_MS = 12 * 3600 * 1000;


function parseOptionalThreadId(raw?: string): number | undefined {
  const n = Number(raw?.trim());
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

const PUBLIC_CHANNEL_CTA_MARKUP = {
  inline_keyboard: [
    [
      { text: '🤖 Mở @AtorynBot', url: 'https://t.me/AtorynBot?start=from_channel' },
      { text: '🌐 Terminal', url: 'https://btc.thunderkill016.workers.dev' },
    ],
  ],
};

// Keep a genuine realized-vol input distinct from a measured Deribit index.
// Without either input the caller may read the ledger but must not seal a forecast.
export function ledgerVolatility(opt: { source?: string | null; dvolIndex?: number | null; dvolObserved?: boolean } | null | undefined, rv?: number) {
  if (opt?.source === 'deribit_public_v2' && opt.dvolObserved && opt.dvolIndex != null &&
      Number.isFinite(opt.dvolIndex) && opt.dvolIndex > 0) {
    return { pct: opt.dvolIndex, source: 'deribit_dvol' as const };
  }
  return rv != null && Number.isFinite(rv) && rv > 0
    ? { pct: Number((rv * 100).toFixed(1)), source: 'realized_daily' as const } : null;
}

const SLOW_KEY = 'cron_market_basis_v1';
const FLASH_KEY = 'cron_market_flash_v1';
type Flash = { live: LiveMarketSnapshot; quant: EdgeQuantSnapshot };
export function reusableBasis(s?: LiveMarketSnapshot, now = Date.now()) {
  // Two 30-minute slots. Never renew aging candles with a newer ticker timestamp.
  return s && [s.timestamp, s.dailyBasis?.receivedAt, s.weeklyBasis?.receivedAt].every(t =>
    t != null && t <= now && now-t < CANDLE_REUSE_MS) && Array.isArray(s.dailyCloses) && Array.isArray(s.weeklyCloses) &&
    s.dailyCloses.length >= 30 && s.weeklyCloses.length >= 30 && !!s.fearGreed ? s : undefined;
}

export async function handle15MinCron(env: Env, ctx: ExecutionContext): Promise<void> {
  const read = await readCacheSet(env.DB,[SLOW_KEY, CANONICAL_KEY, V3_LIMIT_ANCHOR_CACHE_KEY,
    'cointime_utxo_v3',COINTIME_BQ_T0_KEY,'macro_live_v9','etf_flows_live_v4','derivatives_inst_live_v9','onchain_hybrid_live_v8'],'flash');
  const slow = reusableBasis(read<LiveMarketSnapshot>(SLOW_KEY)?.data);
  const live = await getLiveMarketSnapshot(slow, true);
  const rawCointimeForGate = read<BasisData>('cointime_utxo_v3');
  const bqT0ForGate = read<unknown>(COINTIME_BQ_T0_KEY);
  const cachedCointimeForGate = rawCointimeForGate?.data
    ? {
        ...rawCointimeForGate,
        data: applyBigQueryT0Overlay(rawCointimeForGate.data as any, bqT0ForGate?.data) as unknown as BasisData,
      }
    : rawCointimeForGate;
  const cointime = cachedCointimeForGate?.data;
  const cachedMacro = read<{
    fred?: Awaited<ReturnType<typeof fetchLiveFredMacroSeries>>;
    deribitOptions?: Awaited<ReturnType<typeof fetchLiveDeribitOptionsSurface>>;
  }>('macro_live_v9');
  const cachedEtf = read<EtfGatePayload & {dayNetInflowMillionsUSD?:number}>('etf_flows_live_v4');
  const cachedDerivOpts = read<{
      ingested_at?: string | null;
      coinbase_premium?: { coinbasePremiumPct?: number | null; referenceVenue?:string; updatedAtUtc?:string; coinbaseSource?:string };
      summary?: { avg_funding_8h_pct?: number | null; aggregated_oi_usd?:number|null; oi_change_24h_pct?: number | null; tracked_venues_names?:string[] };
      options_surface?: {
        fetched_at_utc?:string;
        dvol_index?: number | null;
        dvol_observed?: boolean;
        put_call_25d_skew_pct?: number | null;
        iv_term_slope_7d_30d_pct?: number | null;
        butterfly_25d_pct?: number | null;
        source?: string | null;
      } | null;
    }>('derivatives_inst_live_v9');
  const liveOptSurface = cachedDerivOpts?.data?.options_surface ?? null;
  const macroDeribitOpt = cachedMacro?.data?.deribitOptions ?? null;
  const ctOverrides = {
    trueMarketMeanUsd: cointime?.trueMarketMeanUtxoUsd,
    sthRealizedPriceUsd: cointime?.sthRealizedPriceUtxoUsd,
    realizedPriceUtxoUsd: cointime?.realizedPriceUtxoUsd,
    m2MomentumYoYPct: cachedMacro?.data?.fred?.usM2YoYPct ?? null,
    dxyChangePct: cachedMacro?.data?.fred?.dxy30dChangePct ?? null,
    etfNetFlow7dUsdM: etfGateObservation(cachedEtf?.data).flow7d,
    impliedVolDvol: liveOptSurface?.dvol_observed ? liveOptSurface.dvol_index : ledgerVolatility(macroDeribitOpt)?.pct ?? null,
    deribitSkew25d: liveOptSurface?.put_call_25d_skew_pct ?? macroDeribitOpt?.putCall25DeltaSkewPct ?? null,
    ivTermSlope7d30dPct: liveOptSurface?.iv_term_slope_7d_30d_pct ?? macroDeribitOpt?.ivTermSlope7d30dPct ?? null,
    butterfly25dPct: liveOptSurface?.butterfly_25d_pct ?? macroDeribitOpt?.butterfly25dPct ?? null,
    optionsSource: liveOptSurface?.source ?? macroDeribitOpt?.source ?? null,
  };
  const baseQuant = buildEdgeQuantSnapshot(live, false, ctOverrides);

  // Check Bear-Trap Flash conditions (requires GENUINE negative funding flush < 0, matching client SSOT)
  const isLeverageFlushed = Number.isFinite(live.fundingRate) && live.fundingRate < 0;
  const isPriceDumped = (Number.isFinite(live.pctChange1h) && live.pctChange1h <= -2.5) ||
    (Number.isFinite(live.priceChange24h) && live.priceChange24h <= -4.0);
  const isBearTrap = isPriceDumped && isLeverageFlushed && baseQuant.ahr999 < 1.2;

  const activeSnap = isBearTrap ? buildEdgeQuantSnapshot(live, true, ctOverrides) : baseQuant;
  const { daysSince, fairValue, sma200d, geom200d, sma200w, rsi14, ahr999, mayer, conf, institutional } =
    activeSnap;

  // If real Bear-Trap triggered, enforce persistent 12h D1 cooldown (eliminates 144/day spam & duplicate DB rows)
  if (isBearTrap && env.TELEGRAM_BOT_TOKEN) {
    try {
      const canFireBearTrap = await claimD1AlertCooldown(
        env.DB,
        'BEAR_TRAP:global',
        BEAR_TRAP_COOLDOWN_MS,
        live.price
      );
      if (canFireBearTrap) {
        await env.DB.prepare(
          `INSERT INTO macro_shock_events (timestamp, category, headline, btc_price_at_event, pct_change_1h, is_bear_trap)
           VALUES (?, 'ONCHAIN', 'Negative-Funding Liquidity Flush & Leverage Shakeout', ?, ?, 1)`
        )
          .bind(Date.now(), live.price, live.pctChange1h)
          .run();

        const subscribers = await env.DB.prepare(
          'SELECT * FROM alert_subscribers WHERE COALESCE(alert_bear_trap, 1) = 1 LIMIT 250'
        ).all<AlertSubscriberRow>();
        const validSubs = (subscribers.results || [])
          .filter((s) => isValidTelegramSubscriberChatId(s.telegram_chat_id))
          .slice(0, MAX_DM_FANOUT_PER_INVOCATION);
        const nowMs = Date.now();
        const channelId = env.TELEGRAM_PUBLIC_CHANNEL_ID?.trim();
        const derivTopic = parseOptionalThreadId(env.TELEGRAM_TOPIC_DERIVATIVES);
        ctx.waitUntil(
          (async () => {
            if (channelId) {
              const { text } = renderLiveBearTrapAlert(live, activeSnap, 'vi');
              await sendTelegramMessage(
                env.TELEGRAM_BOT_TOKEN,
                channelId,
                text,
                PUBLIC_CHANNEL_CTA_MARKUP,
                derivTopic ? { messageThreadId: derivTopic } : undefined
              );
            }
            await runInBatches(
              validSubs.map((sub) => async () => {
                const userProf = await getUserProfile(env, sub.telegram_chat_id);
                if (isWithinQuietHours(userProf.quiet_start_utc, userProf.quiet_end_utc, nowMs)) {
                  return;
                }
                const { text, markup } = renderLiveBearTrapAlert(live, activeSnap, userProf.lang || 'vi');
                await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, sub.telegram_chat_id, text, markup);
              }),
              3
            );
          })()
        );
      }
    } catch (e) {
      console.error('Failed bear trap broadcast', e);
    }
  }

  // Re-arm Fee Sniper hysteresis once congestion rises >= (threshold + 3 sat/vB)
  if (live.mempool.halfHourFee > 0) {
    await env.DB.prepare(
      `UPDATE alert_subscribers
       SET last_fee_above_threshold = 1
       WHERE COALESCE(alert_fee_sniper, 0) = 1
         AND COALESCE(last_fee_above_threshold, 1) = 0
         AND ? >= (max_mempool_fee + 3)`
    )
      .bind(live.mempool.halfHourFee)
      .run()
      .catch(() => {});
  }

  // Low Mempool Fee Alert (Edge-triggered on falling crossing; OFF by default unless enabled)
  if (live.mempool.halfHourFee <= 15 && env.TELEGRAM_BOT_TOKEN) {
    try {
      const eligible = await env.DB.prepare(
        `SELECT telegram_chat_id, max_mempool_fee
         FROM alert_subscribers
         WHERE COALESCE(alert_fee_sniper, 0) = 1
           AND COALESCE(last_fee_above_threshold, 1) = 1
           AND max_mempool_fee >= ?
         LIMIT 250`
      )
        .bind(live.mempool.halfHourFee)
        .all<AlertSubscriberRow>();

      const toNotify: AlertSubscriberRow[] = [];
      for (const sub of eligible.results || []) {
        if (!isValidTelegramSubscriberChatId(sub.telegram_chat_id)) continue;
        const canSend = await claimD1AlertCooldown(
          env.DB,
          `FEE_SNIPER:${sub.telegram_chat_id}`,
          FEE_SNIPER_D1_COOLDOWN_MS,
          live.mempool.halfHourFee
        );
        if (canSend) {
          toNotify.push(sub);
          await env.DB.prepare(
            'UPDATE alert_subscribers SET last_fee_above_threshold = 0 WHERE telegram_chat_id = ?'
          )
            .bind(sub.telegram_chat_id)
            .run()
            .catch(() => {});
        }
      }

      if (toNotify.length > 0) {
        ctx.waitUntil(
          runInBatches(
            toNotify.map((sub) => async () => {
              const userProf = await getUserProfile(env, sub.telegram_chat_id);
              const isVi = (userProf.lang || 'vi') === 'vi';
              const feeAlertHtml = isVi
                ? `🟢 <b>CANH PHÍ RÚT VÍ LẠNH: PHÍ MẠNG ĐÃ HẠ</b>\n\n` +
                  `• <b>Phí 30 Phút:</b> <code>${live.mempool.halfHourFee} sat/vB</code> (Ngưỡng của bạn: ≤ ${sub.max_mempool_fee} sat/vB)\n` +
                  `• <b>Phí Nhanh Nhất:</b> <code>${live.mempool.fastestFee} sat/vB</code>\n\n` +
                  `💡 <i>Thời điểm thuận lợi để gộp UTXO lẻ và rút BTC từ sàn về ví lạnh với chi phí tối thiểu.</i>`
                : `🟢 <b>COLD-WALLET FEE SNIPER: FEES DROPPED BELOW THRESHOLD</b>\n\n` +
                  `• <b>30-Min Fee:</b> <code>${live.mempool.halfHourFee} sat/vB</code> (Your cap: ≤ ${sub.max_mempool_fee} sat/vB)\n` +
                  `• <b>Fastest Fee:</b> <code>${live.mempool.fastestFee} sat/vB</code>\n\n` +
                  `💡 <i>Great window to consolidate UTXOs and withdraw Spot BTC to cold storage cheaply.</i>`;

              await sendTelegramMessage(
                env.TELEGRAM_BOT_TOKEN,
                sub.telegram_chat_id,
                feeAlertHtml,
                getFeesKeyboard(userProf.lang || 'vi')
              );
            }),
            3
          )
        );
      }
    } catch (e) {
      console.error('Fee sniper alert error', e);
    }
  }

  // Lock the first valid set of targets for this UTC day, independent of subsequent spot ticks.
  const previous = parseCanonical(read(CANONICAL_KEY)?.data);
  let activeAnchor = currentLimits(read<V3DailyLimitAnchor>(V3_LIMIT_ANCHOR_CACHE_KEY)?.data,Date.now());
  if (Number.isFinite(live.price) && live.price > 1000) {
    try {
      const dailyClose = live.dailyClose;
      if (!activeAnchor && dailyClose && dailyClose.date === new Date(Date.now()-86400000).toISOString().slice(0,10) &&
          Number.isFinite(dailyClose.close) && dailyClose.close > 0 && Number.isFinite(activeSnap.realizedPrice) &&
          Number.isFinite(sma200w)) {
        const basisLive = {...live,dailyClose,price:dailyClose.close};
        const v3Ctx = await computeEdgeV3AllocationPlan(env, basisLive, activeSnap, 500);
        const proposed = currentLimits(buildDailyLimitAnchor(basisLive,v3Ctx),Date.now());
        if (proposed) {
          await writeD1EdgeCache(env.DB,V3_LIMIT_ANCHOR_CACHE_KEY,proposed);
          activeAnchor = proposed;
        }
      }
      const hitTier = evaluateLimitTierTrigger(live.price, activeAnchor);
      if (hitTier && activeAnchor && env.TELEGRAM_BOT_TOKEN) {
        const cooldownKey =
          hitTier === 'TIER3_FLOOR' ? 'LIMIT_TIER3:global' : 'LIMIT_TIER2:global';
        const canFireLimitAlert = await claimD1AlertCooldown(
          env.DB,
          cooldownKey,
          LIMIT_TIER_COOLDOWN_MS,
          live.price
        );
        if (canFireLimitAlert) {
          const joinedSubs = await env.DB.prepare(
            `SELECT s.telegram_chat_id,
                    COALESCE(p.lang, 'vi') AS lang,
                    COALESCE(p.mode, 'simple') AS mode,
                    COALESCE(p.dca_frequency, 'monthly') AS dca_frequency,
                    COALESCE(p.monthly_budget, 500) AS monthly_budget,
                    p.quiet_start_utc,
                    p.quiet_end_utc
             FROM alert_subscribers s
             LEFT JOIN user_profiles p ON p.telegram_chat_id = s.telegram_chat_id
             WHERE COALESCE(s.alert_limit_tier, 1) = 1
             LIMIT 250`
          )
            .all<{
              telegram_chat_id: string;
              lang?: string;
              mode?: string;
              dca_frequency?: string;
              monthly_budget?: number;
              quiet_start_utc?: number | null;
              quiet_end_utc?: number | null;
            }>()
            .catch(async () =>
              env.DB.prepare(
                `SELECT s.telegram_chat_id,
                        COALESCE(p.lang, 'vi') AS lang,
                        COALESCE(p.mode, 'simple') AS mode,
                        COALESCE(p.dca_frequency, 'monthly') AS dca_frequency,
                        COALESCE(p.monthly_budget, 500) AS monthly_budget
                 FROM alert_subscribers s
                 LEFT JOIN user_profiles p ON p.telegram_chat_id = s.telegram_chat_id
                 WHERE COALESCE(s.alert_limit_tier, 1) = 1
                 LIMIT 250`
              ).all<{
                telegram_chat_id: string;
                lang?: string;
                mode?: string;
                dca_frequency?: string;
                monthly_budget?: number;
              }>()
            );

          const nowMs = Date.now();
          const validSubs = (joinedSubs.results || [])
            .filter((s) => isValidTelegramSubscriberChatId(s.telegram_chat_id))
            .filter((s) => {
              const row = s as { quiet_start_utc?: number | null; quiet_end_utc?: number | null };
              return !isWithinQuietHours(row.quiet_start_utc, row.quiet_end_utc, nowMs);
            })
            .slice(0, MAX_DM_FANOUT_PER_INVOCATION);
          if (validSubs.length > 0) {
            const anchorForPush = activeAnchor;
            ctx.waitUntil(
              runInBatches(
                validSubs.map((sub) => async () => {
                  const lang: Locale = sub.lang === 'en' ? 'en' : 'vi';
                  const mode: ExperienceMode = sub.mode === 'pro' ? 'pro' : 'simple';
                  const dcaFrequency: DcaFrequency =
                    sub.dca_frequency === 'daily' || sub.dca_frequency === 'weekly'
                      ? sub.dca_frequency
                      : 'monthly';
                  const budgetUsd =
                    Number.isFinite(sub.monthly_budget) && (sub.monthly_budget || 0) > 0
                      ? Number(sub.monthly_budget)
                      : 500;
                  const { text, markup } = renderLimitTierTouchAlert({
                    hitTier,
                    live,
                    snap: activeSnap,
                    anchor: anchorForPush,
                    lang,
                    monthlyBudgetUsd: budgetUsd,
                    mode,
                    dcaFrequency,
                  });
                  await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, sub.telegram_chat_id, text, markup);
                }),
                3
              )
            );
          }
        }
      }
    } catch (e) {
      console.error('Limit Tier 2/3 sniper alert error', e);
    }
  }

  // Unified Effective Gate builder (single source of truth across terminal_state_v4, JSON, HTML, brief, Telegram)
  // Reuse this invocation's coherent set of source observations.
  const existingGateEvents = await readStrategyGateEvents(env.DB, 1);
  const latestPersistedGate = existingGateEvents[0] ?? null;
  const derivIngestedMs = cachedDerivOpts?.data?.ingested_at
    ? Date.parse(cachedDerivOpts.data.ingested_at)
    : NaN;
  const oiStale =
    !cachedDerivOpts?.data ||
    !Number.isFinite(derivIngestedMs) || derivIngestedMs > Date.now() ||
    Date.now() - derivIngestedMs > DEFAULT_MAX_AGE_MS.oi_aggregated;
  const sthStale = staleSthBasis(cachedCointimeForGate?.data);
  const last = previous?.strategy?.effective;
  const premium = cachedDerivOpts?.data.coinbase_premium;
  const premiumAt = Date.parse(premium?.updatedAtUtc ?? '');
  const premiumCached = premium?.coinbaseSource === 'd1_lkg' || !Number.isFinite(premiumAt) ||
    premiumAt > Date.now() || Date.now()-premiumAt > DEFAULT_MAX_AGE_MS.oi_aggregated;
  const cbPremForGate = premiumCached ? null : premium?.coinbasePremiumPct;
  const summary = cachedDerivOpts?.data.summary;
  const venues = summary?.tracked_venues_names ?? [];
  const oiUsd = venues.length && Number.isFinite(summary?.aggregated_oi_usd) ? summary?.aggregated_oi_usd ?? null : null;
  const etfForGate = etfGateObservation(cachedEtf?.data);
  const bear = institutional.regimeResult?.probabilities?.DISTRIBUTION_BEAR;
  const hmmBearishProbForGate = Number.isFinite(bear) ? bear / 100 : NaN;
  let candidate: CanonicalStrategy['effective']['v61Decision'] | undefined;
  const terminalEffectiveGate = buildEffectiveGate({
    spotPrice: live.price,
    mvrv: activeSnap.mvrv,
    lastValidGate: last ? {...last,decisionDateUtc:previous?.gate?.asOf ?? null} : null,
    sma200d:live.dailyCloses.length >= 200 ? sma200d : null, oiUsd,
    realizedPrice: activeSnap.realizedPrice,
    trueMarketMean: activeSnap.trueMarketMean,
    sthCostBasis: cointime?.sthRealizedPriceUtxoUsd,
    sthStale,
    oiStale,
    etfStale: etfForGate.flow7d == null,
    sma200w:live.weeklyCloses.length >= 200 ? sma200w : null,
    powerLawFairValue: fairValue,
    etfNetFlow7dUsdM: etfForGate.flow7d,
    etfNetFlow30dUsdM: etfForGate.flow30d,
    coinbasePremiumPct: typeof cbPremForGate === 'number' && Number.isFinite(cbPremForGate) ? cbPremForGate : null,
    fedNetLiquidity4wRocPct: cachedMacro?.data?.fred?.fedNetLiquidity4wRocPct ?? null,
    vixIndex: cachedMacro?.data?.fred?.vixIndex ?? null,
    yieldCurve10y2y: cachedMacro?.data?.fred?.yieldCurve10y2yBps ?? null,
    hmmBearishProb: hmmBearishProbForGate,
    rawPillarMultiplier: conf.multiplier,
    rawKellyMultiplier: Number.isFinite(hmmBearishProbForGate) && hmmBearishProbForGate >= 0 && hmmBearishProbForGate <= 1 ? institutional?.kellyMultiplier : null,
    rawCapitulationUnlocked: Boolean(conf.capitulationUnlocked),
    rawZoneVi: conf.zoneVi,
    rawZoneEn: conf.zoneEn,
    persistedGate: latestPersistedGate
      ? {
          gateState: latestPersistedGate.new_gate_state,
          appliedMultiplier: latestPersistedGate.applied_multiplier,
          labelVi: latestPersistedGate.gate_label_vi,
          decisionDateUtc: latestPersistedGate.timestamp_utc ?? null,
          isHardGateLocked: latestPersistedGate.new_gate_state !== 'CONFIRMED_INFLOW_ACCUMULATION',
        }
      : null,
  }, raw => { candidate = raw; });

  const missingModel = !Number.isFinite(hmmBearishProbForGate) || hmmBearishProbForGate < 0 ||
    hmmBearishProbForGate > 1 || !Number.isFinite(institutional.kellyMultiplier);
  const heldModel = missingModel ? previous?.strategy : null;
  const strategy: CanonicalStrategy = {
    source: 'edge-v6.1', spotTime: live.timestamp, bmaProbUpPct: null,
    hmmBearishProb: heldModel?.hmmBearishProb ?? hmmBearishProbForGate,
    regimeFallback: missingModel || (institutional.dataProvenance?.regime_is_fallback ?? true),
    desk: heldModel?.desk ?? { regimeResult: institutional.regimeResult, kellyMultiplier: institutional.kellyMultiplier, payoffRatio: institutional.payoffRatio },
    effective: terminalEffectiveGate,
  };

  // Cache state for frontend
  const terminalStatePayload = {
    updatedAt: live.timestamp || Date.now(),
    live: {
      timestamp: live.timestamp || Date.now(),
      price: live.price,
      priceVnd: Math.round(live.price * live.p2pUsdtVnd),
      p2pUsdtVnd: live.p2pUsdtVnd,
      p2pSource: live.p2pSource,
      officialUsdVnd: live.officialUsdVnd,
      p2pPremiumPercent: live.p2pPremiumPercent,
      priceChange24h: live.priceChange24h,
      pctChange1h: live.pctChange1h,
      high24h: live.high24h,
      low24h: live.low24h,
      volume24h: live.volume24h,
      fundingRate: live.fundingRate,
      mempool: live.mempool,
      fearGreed: live.fearGreed,
      spotSources: live.spotSources ?? [],
      spotSpreadPct: live.spotSpreadPct ?? null,
    },
    quant: {
      daysSinceGenesis: Math.floor(daysSince),
      powerLawFairValue: fairValue,
      sma200d,
      geom200d,
      sma200w,
      rsi14,
      ahr999,
      legacyAhr999: activeSnap.legacyAhr999,
      mayerMultiple: mayer,
      confluenceScore: conf.score,
      confluenceScoreExact: conf.scoreExact,
      applied_multiplier: terminalEffectiveGate.appliedMultiplier,
      recommendedMultiplier: terminalEffectiveGate.appliedMultiplier,
      dcaMultiplier: terminalEffectiveGate.appliedMultiplier,
      capitulationUnlocked: terminalEffectiveGate.effectiveCapitulationUnlocked,
      hardGateLocked: terminalEffectiveGate.isHardGateLocked,
      raw_recommended_multiplier: terminalEffectiveGate.rawPillarMultiplier,
      raw_kelly_multiplier: terminalEffectiveGate.rawKellyMultiplier,
      raw_capitulation_unlocked: Boolean(conf.capitulationUnlocked),
      zone: terminalEffectiveGate.zoneEn,
      zoneVi: terminalEffectiveGate.zoneVi,
      effectiveGate: {
        frozenByMissingData: terminalEffectiveGate.frozenByMissingData,
        schemaVersion: terminalEffectiveGate.schemaVersion,
        gateState: terminalEffectiveGate.gateState,
        appliedMultiplier: terminalEffectiveGate.appliedMultiplier,
        isHardGateLocked: terminalEffectiveGate.isHardGateLocked,
        excludedStaleMetrics: terminalEffectiveGate.excludedStaleMetrics,
        labelVi: terminalEffectiveGate.labelVi,
        labelEn: terminalEffectiveGate.labelEn,
        decisionDateUtc: terminalEffectiveGate.decisionDateUtc,
        source: terminalEffectiveGate.source,
      },
      isBearTrapActive: isBearTrap,
      modAhr999: activeSnap.modAhr999,
      realizedPrice: activeSnap.realizedPrice,
      trueMarketMean: activeSnap.trueMarketMean,
      sth155dVwap: activeSnap.sth155dVwap,
      mvrv: activeSnap.mvrv,
      avivRatio: activeSnap.avivRatio,
      realizedVolPct: activeSnap.realizedVolPct,
      institutional,
    },
  };

  // Pre-warm L1 + Global D1 SWR Cache across all 6 core endpoints so end-users always receive <150ms hits
  const cache = typeof caches !== 'undefined' ? (caches as unknown as { default?: Cache }).default : undefined;
  // Publish independently. A missing series cannot prevent updates to its neighbours.
  const complete = live.dailyCloses.length >= 30 && live.weeklyCloses.length >= 30;
  const fg = live.fearGreed;
  const fredLens = cachedMacro?.data?.fred;
  const cm = read<{research?:{at:string; mvrv:number; nupl:number; activity:number}}>('onchain_hybrid_live_v8')?.data?.research;
  const coinDay = {source:'Coin Metrics Community',at:cm?.at,delayed:true};
  const fxSource = live.p2pSource;
  const received = (ms:number) => Number.isFinite(new Date(ms).getTime()) ? new Date(ms).toISOString() : null;
  const canonical = buildCanonical({
    lenses:{
      macro:{value:fredLens?.fedNetLiquidityTrillions,at:fredLens?.fedNetLiquidityUpdatedAt,
        source:fredLens?.liquidityVintageSource,
        delayed:fredLens?.fedNetLiquidityIsStale},
      flows:{value:etfForGate.flow7d,at:etfForGate.freshness.as_of,source:etfForGate.freshness.source},
      mvrv:{...coinDay,value:cm?.mvrv}, nupl:{...coinDay,value:cm?.nupl}, activity:{...coinDay,value:cm?.activity},
      cycle:{value:complete ? conf.scoreExact : null,at:received(live.timestamp),source:'Edge v6.1',received:true},
      derivatives:{value:liveOptSurface?.dvol_observed ? liveOptSurface.dvol_index : null,
        source:liveOptSurface?.source,at:liveOptSurface?.fetched_at_utc,received:true},
      vietnam:{value:fxSource && !fxSource.includes('fallback') ? live.p2pUsdtVnd : null,
        source:fxSource,at:received(slow?.timestamp ?? live.timestamp),received:true},
    },
    live:{...terminalStatePayload.live,timestamp:live.timestamp},
    quant:{geom200d:live.dailyCloses.length >= 30 ? geom200d : undefined,
      sma200w:live.weeklyCloses.length ? sma200w : undefined,
      dailyBasis:slow?.dailyBasis && !slow.dailyBasis.cached
        ? {...slow.dailyBasis,cached:true,scheduledReuse:true} : live.dailyBasis,
      weeklyBasis:slow?.weeklyBasis && !slow.weeklyBasis.cached
        ? {...slow.weeklyBasis,cached:true,scheduledReuse:true} : live.weeklyBasis,
      strategy: complete || terminalEffectiveGate.frozenByMissingData ? strategy : undefined},
  }, cointime ?? null, Date.now(), previous,
    etfForGate.flow7d == null ? null : {usdM:etfForGate.flow7d,asOf:etfForGate.freshness.as_of ?? ''});
  const anchor = activeAnchor ?? currentLimits(previous?.limits,Date.now());
  canonical.limits = anchor ? {dateUtc:anchor.dateUtc,basis:anchor.basis,anchoredAtUtc:anchor.anchoredAtUtc,
    tier2LimitUsd:anchor.tier2LimitUsd,tier3LimitUsd:anchor.tier3LimitUsd} : null;
  canonical.market = {
    aviv:canonical.spot && canonical.levels.tmm && !canonical.levels.tmm.estimated
      ? canonical.spot.value / canonical.levels.tmm.value : null,
    oiUsd, venues, oiAt:cachedDerivOpts?.data.ingested_at ?? null,
    premiumPct:Number.isFinite(premium?.coinbasePremiumPct) ? premium?.coinbasePremiumPct ?? null : null,
    reference:premium?.referenceVenue ?? null, premiumAt:premium?.updatedAtUtc ?? null, cached:premiumCached,
    fearGreed:fg?.asOf && Number.isFinite(fg.value) && fg.value >= 0 && fg.value <= 100 ? {value:fg.value,date:fg.asOf} : null,
  };
  if (canonical.spot) await publishCacheSet(env.DB, {
    [CANONICAL_KEY]: canonical,
    ...(!slow && reusableBasis(live) ? {[SLOW_KEY]:live} : {}),
    ...(complete ? { terminal_state_v4:terminalStatePayload, [FLASH_KEY]:{live,quant:activeSnap} } : {}),
  });
  if (complete && canonical.spot) {
    if (cache) {
      const cacheKey = new Request('https://btc-macro-terminal.internal/swr/terminal_state_v4');
      countCacheCall();
      ctx.waitUntil(
        cache.put(
          cacheKey,
          new Response(JSON.stringify(terminalStatePayload), {
            headers: {
              ...DEFAULT_CORS_HEADERS,
              'Cache-Control': 'public, max-age=120',
            },
          })
        )
      );
    }
  }

  // Self-healing Forecast Ledger Guard (runs directly with await BEFORE background ctx.waitUntil pre-warms
  // so FRED/Deribit/ETF network latency can NEVER abort or delay today's SHA-256 ledger seal).
  try {
    const todayIso = new Date().toISOString().slice(0, 10);
    const latestLedgerRow = await env.DB.prepare(
      'SELECT date_utc, timestamp_utc FROM forecast_ledger ORDER BY idx DESC LIMIT 1'
    )
      .first<{ date_utc: string; timestamp_utc: string }>()
      .catch(() => null);
    const latestSealedDate =
      latestLedgerRow?.date_utc || latestLedgerRow?.timestamp_utc?.slice(0, 10) || '';
    if (latestSealedDate !== todayIso && live.price > 1000 && currentStrategy(canonical)) {
      const vol = ledgerVolatility(macroDeribitOpt, live.realizedVol30d);
      // P1-1: Drop linear 0.35 + score*0.0045 formula; persist real Hard Gate appliedMultiplier & gateState.
      await syncAndVerifyForecastLedger(
        env.DB,
        live.price,
        vol?.pct ?? 0,
        conf.score,
        0,
        undefined,
        sma200w,
        !vol,
        {
          volatilitySource: vol?.source,
          appliedMultiplier: terminalEffectiveGate.appliedMultiplier,
          gateState: terminalEffectiveGate.gateState,
        }
      );
    }
  } catch (e) {
    console.error('Self-healing forecast_ledger seal check failed:', e);
  }

  // Record Hard Gate v6.1 transition state into additive strategy_gate_events SHA-256 log (0 outbound sockets)
  try {
    if (candidate && !terminalEffectiveGate.frozenByMissingData && Number.isFinite(live.price) && live.price > 1000 && currentStrategy(canonical)) {
      // Use the same observations and cutoffs as the decision above.
      const cbPrem = cbPremForGate;
      const etf = etfForGate;
      await recordStrategyGateTransition(env.DB, {
        candidate, latest: latestPersistedGate,
        spotPrice: live.price,
        mvrv: activeSnap.mvrv,
        realizedPrice: activeSnap.realizedPrice,
        trueMarketMean: activeSnap.trueMarketMean,
        sthCostBasis: activeSnap.sth155dVwap,
        sma200w,
        powerLawFairValue: fairValue,
        etfNetFlow7dUsdM: etf.flow7d,
        etfNetFlow30dUsdM: etf.flow30d,
        etfStale: etf.flow7d == null,
        sthStale,
        oiStale,
        coinbasePremiumPct: typeof cbPrem === 'number' && Number.isFinite(cbPrem) ? cbPrem : null,
        vixIndex: cachedMacro?.data?.fred?.vixIndex ?? null,
        fedNetLiquidity4wRocPct: cachedMacro?.data?.fred?.fedNetLiquidity4wRocPct ?? null,
        bmaProbUpPct: null,
        hmmBearishProb: hmmBearishProbForGate,
        rawKellyMultiplier: institutional.kellyMultiplier,
        rawPillarMultiplier: conf.multiplier,
      });
    }
  } catch (e) {
    console.error('Strategy gate SHA-256 audit log failed:', e);
  }

  // Evaluate @AtorynBot v9.0 user-defined custom threshold alerts (reuses D1 caches, 0 extra sockets)
  if (env.TELEGRAM_BOT_TOKEN && live.price > 1000) {
    try {
      const cachedOc = read<{ metrics?: Record<string, { value?: number | null }> }>('onchain_hybrid_live_v8');
      const cachedEtfAlert = cachedEtf, cachedDeriv = cachedDerivOpts;
      const mvrvZ = cachedOc?.data?.metrics?.mvrv_zscore?.value ?? null;
      const funding8h =
        cachedDeriv?.data?.summary?.avg_funding_8h_pct ??
        (Number.isFinite(live.fundingRate) ? live.fundingRate * 100 : null);
      const etfFlowM =
        cachedEtfAlert?.data?.dayNetInflowMillionsUSD ??
        cachedEtfAlert?.data?.flow7dMillionsUSD ??
        null;
      await evaluateCustomAlertsCron(env, ctx, {
        confluenceScore: conf.scoreExact,
        mvrvZScore: typeof mvrvZ === 'number' && Number.isFinite(mvrvZ) ? mvrvZ : null,
        funding8hPct: typeof funding8h === 'number' && Number.isFinite(funding8h) ? funding8h : null,
        etfNetFlowM: typeof etfFlowM === 'number' && Number.isFinite(etfFlowM) ? etfFlowM : null,
        mempoolFeeSat: live.mempool?.halfHourFee ?? 2,
        btcPriceUsd: live.price,
      });
      const skew25d = cachedDeriv?.data?.options_surface?.put_call_25d_skew_pct ?? null;
      const oiChg24h = cachedDeriv?.data?.summary?.oi_change_24h_pct ?? null;
      await evaluateComboAlertsCron(env, ctx, {
        confluenceScore: conf.scoreExact,
        mvrvZScore: typeof mvrvZ === 'number' && Number.isFinite(mvrvZ) ? mvrvZ : null,
        funding8hPct: typeof funding8h === 'number' && Number.isFinite(funding8h) ? funding8h : null,
        etfNetFlowM: typeof etfFlowM === 'number' && Number.isFinite(etfFlowM) ? etfFlowM : null,
        mempoolFeeSat: live.mempool?.halfHourFee ?? 2,
        btcPriceUsd: live.price,
        skew25dPct: typeof skew25d === 'number' && Number.isFinite(skew25d) ? skew25d : null,
        oiChange24hPct: typeof oiChg24h === 'number' && Number.isFinite(oiChg24h) ? oiChg24h : null,
      });
      const cachedNewsStudy = await readD1EdgeCache<any[]>(env.DB, NEWS_CACHE_KEY).catch(() => null);
      if (Array.isArray(cachedNewsStudy?.data) && cachedNewsStudy.data.length > 0) {
        await updateNewsEventStudyCron(env, cachedNewsStudy.data, live.price).catch(() => {});
      }
      await evaluateWatchdogAlertCron(env, live.timestamp).catch(() => {});
      const [cachedStrikeWalls, cachedFlows] = await Promise.all([
        readD1EdgeCache<{ gammaFlipUsd?: number | null; gammaRegime?: 'POSITIVE_DAMPENING' | 'NEGATIVE_AMPLIFYING' | 'NEUTRAL' }>(
          env.DB,
          'deribit_strike_walls_v1_ALL'
        ).catch(() => null),
        readD1EdgeCache<{
          coinbasePremium?: { avg24hPct?: number | null; hourly168?: Array<{ premiumPct?: number | null }> };
        }>(env.DB, 'onchain_flows_v3').catch(() => null),
      ]);
      await evaluatePersonalAlertsCron(env, {
        spotUsd: live.price,
        priceChange24hPct: Number.isFinite(live.priceChange24h) ? live.priceChange24h : null,
        gammaFlipUsd: cachedStrikeWalls?.data?.gammaFlipUsd ?? null,
        gammaRegime: cachedStrikeWalls?.data?.gammaRegime ?? null,
        sthRealizedPriceUsd: cointime?.sthRealizedPriceUtxoUsd ?? null,
        sthStale: Boolean((cointime as { sthStale?: boolean } | undefined)?.sthStale ?? true),
        cbPremiumAvg24hPct: cachedFlows?.data?.coinbasePremium?.avg24hPct ?? null,
        cbPremiumHourly: cachedFlows?.data?.coinbasePremium?.hourly168 ?? null,
        oiChange24hUsdPct: typeof oiChg24h === 'number' && Number.isFinite(oiChg24h) ? oiChg24h : null,
        funding8hPct: typeof funding8h === 'number' && Number.isFinite(funding8h) ? funding8h : null,
      }).catch(() => {});
    } catch (e) {
      console.error('Custom alerts cron evaluation failed:', e);
    }
  }

}
export function scheduledTask(cron: string, scheduledTime: number) {
  if (cron === '*/5 * * * *') return 'flash';
  // Allow old daily events while the two-trigger configuration propagates.
  if (cron === '0 0 * * *') return 'integrity';
  if (cron === '3 0 * * *' || cron === '5 0 * * *') return 'daily';
  const date = new Date(scheduledTime);
  if (date.getUTCHours() === 0 && date.getUTCMinutes() === 0) return 'integrity';
  if (date.getUTCHours() === 0 && date.getUTCMinutes() === 3) return 'daily';
  // Reuse idle slots of the maintenance trigger. Separate invocations from sealing and alerts.
  if (date.getUTCMinutes() === 3 && date.getUTCHours() === 2) return 'shadow';
  if (date.getUTCMinutes() === 3 && date.getUTCHours() === 3 && date.getUTCDay() === 1) return 'drift';
  if (date.getUTCMinutes() === 14) return 'v4_hourly';
  return maintenanceTask(scheduledTime);
}

export async function handleV4HourlyCron(env: Env): Promise<AtorynV4MarketPayload> {
  return buildAndPersistAtorynV4Market(env, Date.now(), { sendAlert: true });
}

export function maintenanceTask(scheduledTime: number) {
  const minute = new Date(scheduledTime).getUTCMinutes() % 30;
  switch (minute) {
    case 1: return 'macro';
    case 2: return 'etf';
    case 4: return 'health';
    case 6: case 21: return 'venues';
    case 7: case 22: return 'options';
    case 8: case 23: return 'derivatives';
    case 9: return 'basis';
    case 11: return 'onchain';
    case 12: case 27: return 'news';
    case 13: return 'ots';
    default: return null;
  }
}
export async function handleMaintenance(env: Env, scheduledTime: number) {
  const task = maintenanceTask(scheduledTime);
  if (!task) return;
  if (task === 'ots') {
    await upgradePendingOtsAnchors(env.DB);
    await ensureTelegramCommandsV9Synced(env);
    await ensureTelegramWebhookAllowedUpdatesSynced(env);
    return;
  }
  if (task === 'basis') {
    const slow = await getLiveMarketSnapshot(undefined,true);
    if (reusableBasis(slow)) await publishCacheSet(env.DB,{[SLOW_KEY]:slow});
    return;
  }
  if (task === 'news') {
    const items = await refreshInstitutionalNewsFeed(env.DB, env.AI, env.THUNDERFEED);
    try {
      await dispatchNews(env,items);
    } finally {
      await dispatchMacroPreEventAlerts(env, Date.now()).catch(e=>noteCronError('macro_alert',e));
    }
    return;
  }
  const live = (await readD1EdgeCache<Flash>(env.DB,FLASH_KEY))?.data.live;
  if (!live || !live.timestamp || live.timestamp > Date.now() || Date.now()-live.timestamp > DEFAULT_MAX_AGE_MS.spot) {
    throw new Error('Maintenance requires a recent flash snapshot');
  }
  if (task === 'macro') {
        try {
          const fred = await fetchLiveFredMacroSeries(env.FRED_API_KEY, env.THUNDERFEED);
          await recordVintages(env.DB,'macro',fred);
          const [deribitOptions, stablecoinLiquidity] = await Promise.all([
            fetchLiveDeribitOptionsSurface(live.price, env.DB), fetchLiveStablecoinLiquidity(5000),
          ]);
          const {officialUsdVnd,p2pUsdtVnd,p2pPremiumPercent:p2pSpreadPercent} = live;
          if (fred.source !== 'fallback_model' && fred.fedNetLiquidityTrillions != null) {
            const nowUtc = new Date().toISOString();
            await writeD1EdgeCache(env.DB, 'macro_live_v9', {
              fred,
              stablecoinLiquidity,
              deribitOptions,
              vietnamFx: {
                p2pUsdtVnd,
                officialUsdVnd,
                p2pSpreadPercent,
                source: live.p2pSource ?? 'fallback_model',
              },
              cachedAtUtc: nowUtc,
            });
            await upsertD1PitFeatureSnapshot(env.DB, {
              featureDate: nowUtc.slice(0, 10),
              availableAtUtc: nowUtc,
              domain: 'MACRO',
              provenance: 'LIVE',
              payload: {
                usM2Billions: fred.usM2Billions,
                usM2YoYPct: fred.usM2YoYPct,
                usM2Date: fred.usM2Date,
                fedWalclTrillions: fred.fedWalclTrillions,
                fedTgaBillions: fred.fedTgaBillions ?? null,
                fedRrpBillions: fred.fedRrpBillions ?? null,
                fedNetLiquidityTrillions: fred.fedNetLiquidityTrillions ?? null,
                fedNetLiquidity4wRocPct: fred.fedNetLiquidity4wRocPct ?? null,
                fedBankReservesTrillions: fred.fedBankReservesTrillions ?? null,
                us10yYieldPct: fred.us10yYieldPct,
                us2yYieldPct: fred.us2yYieldPct ?? null,
                yieldCurve10y2yBps: fred.yieldCurve10y2yBps ?? null,
                dxyBroadIndex: fred.dxyBroadIndex,
                dxy30dChangePct: fred.dxy30dChangePct,
                hyCreditSpreadPct: fred.hyCreditSpreadPct ?? null,
                hyCreditSpread30dDeltaBps: fred.hyCreditSpread30dDeltaBps ?? null,
                vixIndex: fred.vixIndex ?? null,
                macroStressRegime: fred.macroStressRegime ?? null,
                stablecoinSupplyBillionsUsd:
                  stablecoinLiquidity.source === 'defillama_live'
                    ? stablecoinLiquidity.totalSupplyBillionsUsd
                    : null,
                stablecoin30dRocPct:
                  stablecoinLiquidity.source === 'defillama_live'
                    ? stablecoinLiquidity.change30dPct
                    : null,
              },
            });
          }
        } catch (e) {
          console.error('Pre-warm macro_live_v9 failed:', e);
        }
  } else if (task === 'etf') {
        try {
          const etfFlows = await fetchLiveUsSpotEtfFlows(live.price);
          await recordVintages(env.DB,'etf',etfFlows);
          if (
            etfFlows.source !== 'unavailable' &&
            (Math.abs(etfFlows.dayNetInflowMillionsUSD ?? 0) > 0.001 ||
              (etfFlows.recent20Sessions?.length ?? 0) >= 5)
          ) {
            const nowUtc = new Date().toISOString();
            const mergedEtf = await accumulateEtfHistoryInD1(env.DB, etfFlows, live.price);
            await writeD1EdgeCache(env.DB, 'etf_flows_live_v4', mergedEtf);
            if (
              env.TELEGRAM_BOT_TOKEN &&
              env.TELEGRAM_PUBLIC_CHANNEL_ID?.trim() &&
              etfFlows.latestDateIso &&
              etfFlows.dayNetInflowMillionsUSD != null &&
              Math.abs(etfFlows.dayNetInflowMillionsUSD) >= 1
            ) {
              const etfDateMs = Date.parse(`${etfFlows.latestDateIso}T00:00:00.000Z`);
              if (Number.isFinite(etfDateMs) && Math.abs(Date.now() - etfDateMs) <= 4 * 86400_000) {
                const canFireEtf = await claimD1AlertCooldown(
                  env.DB,
                  `ETF_PRINT:${etfFlows.latestDateIso}`,
                  36 * 3600_000,
                  Date.now()
                );
                if (canFireEtf) {
                  const signalsTopic = parseOptionalThreadId(env.TELEGRAM_TOPIC_SIGNALS);
                  const etfPost = buildEtfDailyPrintChannelPost(etfFlows, live.price, 'vi');
                  await sendTelegramMessage(
                    env.TELEGRAM_BOT_TOKEN,
                    env.TELEGRAM_PUBLIC_CHANNEL_ID.trim(),
                    etfPost.text,
                    etfPost.markup,
                    signalsTopic ? { messageThreadId: signalsTopic } : undefined
                  );
                }
              }
            }
            await upsertD1PitFeatureSnapshot(env.DB, {
              featureDate: etfFlows.latestDateIso || nowUtc.slice(0, 10),
              availableAtUtc: nowUtc,
              domain: 'ETF',
              provenance: 'LIVE',
              payload: {
                source: etfFlows.source,
                dayNetInflowMillionsUSD: etfFlows.dayNetInflowMillionsUSD,
                flow7dMillionsUSD: etfFlows.flow7dMillionsUSD,
                flow30dMillionsUSD: etfFlows.flow30dMillionsUSD,
                dayBtcAbsorbed: etfFlows.dayBtcAbsorbed,
                absorptionMultiple: etfFlows.absorptionMultiple,
              },
            });
          }
        } catch (e) {
          console.error('Pre-warm etf_flows_live_v4 failed:', e);
        }
  } else if (task === 'health') {
        try {
          const healthRes = await handleDataHealthEndpoint(env, live, DEFAULT_CORS_HEADERS);
          const hJson = await healthRes.json();
          await writeD1EdgeCache(env.DB, 'data_health_v3', hJson);

          const wfCached = await readD1EdgeCache(env.DB, 'walk_forward_brier_v3');
          if (!wfCached || Date.now() - wfCached.updatedAt > 6 * 3600_000) {
            const wfAudit = await fetchLiveWalkForwardBrierAudit();
            if (wfAudit.status === 'verified_causal_walk_forward') {
              await writeD1EdgeCache(env.DB, 'walk_forward_brier_v3', wfAudit);
            }
          }
        } catch (e) {
          console.error('Pre-warm data_health / walk_forward failed:', e);
        }
  } else if (task === 'onchain') {
        try {
          const onchainRes = await handleHybridOnchainEndpoint(
            env,
            new URL('https://btc-macro-terminal.internal/api/v1/onchain/hybrid?mode=live'),
            live,
            DEFAULT_CORS_HEADERS
          );
          const ocJson = (await onchainRes.json()) as {
            observed_count?: number;
            live_count?: number;
            metrics?: Record<string, { value?: number | null }>;
            cointime_utxo?: {
              trueMarketMeanUtxoUsd?: number | null;
              trueMarketMeanUtxoDate?: string | null;
              sthRealizedPriceUtxoUsd?: number | null;
              lthRealizedPriceUtxoUsd?: number | null;
              realizedPriceUtxoUsd?: number | null;
              avivRatio?: number | null;
              sthSoprUtxo?: number | null;
            } | null;
          };
          await recordVintages(env.DB,'onchain',ocJson);
          if ((ocJson?.observed_count ?? 0) >= 4 && ocJson?.cointime_utxo?.trueMarketMeanUtxoUsd != null) {
            await writeD1EdgeCache(env.DB, 'onchain_hybrid_live_v8', ocJson);
          }
          // A complete delayed snapshot may be cached, but cannot be recorded as LIVE.
          if ((ocJson?.live_count ?? 0) >= 4 && ocJson?.cointime_utxo?.trueMarketMeanUtxoUsd != null) {
            const nowUtc = new Date().toISOString();
            await upsertD1PitFeatureSnapshot(env.DB, {
              featureDate: ocJson.cointime_utxo.trueMarketMeanUtxoDate || nowUtc.slice(0, 10),
              availableAtUtc: nowUtc,
              domain: 'ONCHAIN',
              provenance: 'LIVE',
              payload: {
                spotPriceUsd: live.price,
                trueMarketMeanUtxoUsd: ocJson.cointime_utxo.trueMarketMeanUtxoUsd,
                sthRealizedPriceUtxoUsd: ocJson.cointime_utxo.sthRealizedPriceUtxoUsd ?? null,
                lthRealizedPriceUtxoUsd: ocJson.cointime_utxo.lthRealizedPriceUtxoUsd ?? null,
                realizedPriceUtxoUsd: ocJson.cointime_utxo.realizedPriceUtxoUsd ?? null,
                avivRatio: ocJson.cointime_utxo.avivRatio ?? null,
                sthSoprUtxo: ocJson.cointime_utxo.sthSoprUtxo ?? null,
                exchangeNetflowBtc: ocJson.metrics?.exchange_netflow_btc?.value ?? null,
                offExchangeSupplyPct: ocJson.metrics?.off_exchange_supply_pct?.value ?? null,
              },
            });
          }
        } catch (e) {
          console.error('Pre-warm onchain_hybrid_live_v8 failed:', e);
        }
  } else if (task === 'venues' || task === 'options') {
    await stageDerivatives(env, task, scheduledTime, live.price);
    if (task === 'options') {
      await fetchDeribitStrikeWalls('ALL', live.price, env.DB)
        .then((w) => writeD1EdgeCache(env.DB, 'deribit_strike_walls_v1_ALL', w))
        .catch(() => {});
    }
  } else if (task === 'derivatives') {
        try {
          const prevDeriv = await readD1EdgeCache<any>(env.DB, 'derivatives_inst_live_v9').catch(() => null);
          const derivRes = await handleInstitutionalDerivativesEndpoint(
            env,
            new URL('https://btc-macro-terminal.internal/api/v1/derivatives/institutional?mode=live'),
            live, DEFAULT_CORS_HEADERS, scheduledTime
          );
          const drvJson = (await derivRes.json()) as {
            ingested_at?: string;
            summary?: {
              aggregated_oi_usd?: number | null;
              tracked_venues_count?: number;
              avg_funding_8h_pct?: number;
              futures_basis_bps?: number;
            };
            options_surface?: {
              dvol_index?: number;
              atm_iv_pct?: number;
              put_call_oi_ratio?: number;
              put_call_25d_skew_pct?: number;
              max_pain_usd?: number;
              total_options_oi_btc?: number;
            };
            liquidation_heatmap?: {
              candle_hours?: number;
              total_long_cluster_usd?: number;
              total_short_cluster_usd?: number;
              top_long_magnet?: { priceUsd?: number; distancePct?: number; estLiqUsd?: number } | null;
              top_short_magnet?: { priceUsd?: number; distancePct?: number; estLiqUsd?: number } | null;
            } | null;
          };
          if (
            prevDeriv?.data &&
            Date.now() - prevDeriv.updatedAt <= 2 * 3600_000
          ) {
            if ((drvJson?.options_surface?.total_options_oi_btc ?? 0) <= 0 && prevDeriv.data.options_surface?.total_options_oi_btc > 0) {
              drvJson.options_surface = prevDeriv.data.options_surface;
            }
            if ((drvJson?.liquidation_heatmap?.candle_hours ?? 0) < 24 && prevDeriv.data.liquidation_heatmap?.candle_hours >= 24) {
              drvJson.liquidation_heatmap = prevDeriv.data.liquidation_heatmap;
            }
          }
          if (
            (drvJson?.summary?.aggregated_oi_usd ?? 0) > 10e9 &&
            (drvJson?.summary?.tracked_venues_count ?? 0) >= 8 &&
            (drvJson?.options_surface?.total_options_oi_btc ?? 0) > 0 &&
            (drvJson?.liquidation_heatmap?.candle_hours ?? 0) >= 24
          ) {
            const nowUtc = new Date().toISOString();
            await writeD1EdgeCache(env.DB, 'derivatives_inst_live_v9', drvJson);
            if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_PUBLIC_CHANNEL_ID?.trim()) {
              const pulse = evaluateDerivativesExtremePulse(drvJson);
              if (pulse) {
                const canFirePulse = await claimD1AlertCooldown(
                  env.DB,
                  `DERIV_PULSE:${pulse.kind}`,
                  12 * 3600_000,
                  Date.now()
                );
                if (canFirePulse) {
                  const derivTopic = parseOptionalThreadId(env.TELEGRAM_TOPIC_DERIVATIVES);
                  const pulsePost = buildDerivativesPulseChannelPost(pulse, live.price, 'vi');
                  await sendTelegramMessage(
                    env.TELEGRAM_BOT_TOKEN,
                    env.TELEGRAM_PUBLIC_CHANNEL_ID.trim(),
                    pulsePost.text,
                    pulsePost.markup,
                    derivTopic ? { messageThreadId: derivTopic } : undefined
                  );
                }
              }
            }
            await upsertD1PitFeatureSnapshot(env.DB, {
              featureDate: nowUtc.slice(0, 10),
              availableAtUtc: nowUtc,
              domain: 'DERIVATIVES',
              provenance: 'LIVE',
              payload: {
                spotPriceUsd: live.price,
                aggregatedOiUsd: drvJson.summary?.aggregated_oi_usd ?? null,
                avgFunding8hPct: drvJson.summary?.avg_funding_8h_pct ?? null,
                futuresBasisBps: drvJson.summary?.futures_basis_bps ?? null,
                dvolIndex: drvJson.options_surface?.dvol_index ?? null,
                atmIvPct: drvJson.options_surface?.atm_iv_pct ?? null,
                putCallOiRatio: drvJson.options_surface?.put_call_oi_ratio ?? null,
                skew25d30dPct: drvJson.options_surface?.put_call_25d_skew_pct ?? null,
                maxPainNearestUsd: drvJson.options_surface?.max_pain_usd ?? null,
              },
            });
            const hm = drvJson.liquidation_heatmap;
            if (hm) {
              const longC = hm.total_long_cluster_usd ?? 0;
              const shortC = hm.total_short_cluster_usd ?? 0;
              const liqAsym = longC + shortC > 0 ? Number(((shortC - longC) / (longC + shortC)).toFixed(4)) : 0;
              await upsertD1PitFeatureSnapshot(env.DB, {
                featureDate: nowUtc.slice(0, 10),
                availableAtUtc: nowUtc,
                domain: 'LIQUIDATION',
                provenance: 'LIVE',
                payload: {
                  spotPriceUsd: live.price,
                  longMagnetPriceUsd: hm.top_long_magnet?.priceUsd ?? null,
                  longMagnetDistancePct: hm.top_long_magnet?.distancePct ?? null,
                  shortMagnetPriceUsd: hm.top_short_magnet?.priceUsd ?? null,
                  totalLongClusterUsd: longC,
                  totalShortClusterUsd: shortC,
                  liqAsymmetry: liqAsym,
                },
              });
            }
          }
        } catch (e) {
          console.error('Pre-warm derivatives_inst_live_v9 failed:', e);
          throw e;
        }
  }
}

export async function dispatchNews(env: Env, items: InstitutionalNewsItem[]) {
  await archiveNews(env.DB,items);
  const nowMs = Date.now();
  const candidates = eligibleNews(items, nowMs);
  if (!candidates.length) return;
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) throw new Error('NEWS_TELEGRAM_TOKEN_MISSING');
  const channel = env.TELEGRAM_PUBLIC_CHANNEL_ID?.trim();
  const topic = parseOptionalThreadId(env.TELEGRAM_TOPIC_CATALYST);
  const day = 86400000;
  let state: Promise<Awaited<ReturnType<typeof loadEdgeTelegramState>> | null> | undefined;
  let incomplete = false;
  const seen = new Set<string>();
  for (const item of candidates) {
    const key = newsDeliveryKey(item);
    if (seen.has(key)) continue;
    const legacy = item.origin === 'thunderfeed' ? item.id : item.link.split(/[?#]/)[0];
    const done = await env.DB.prepare('SELECT last_sent_at FROM alert_cooldowns WHERE alert_key IN (?,?) AND last_sent_at>? LIMIT 1')
      .bind('CATALYST:'+item.id, 'NEWS:'+legacy, nowMs-day).first();
    if (done) continue;
    seen.add(key);
    const send = async (id:string, lang:Locale, publicPost=false) => {
      const result = await deliver(env.DB,key,id,async () => {
        state ??= loadEdgeTelegramState(env,500,'monthly',true).catch(()=>null);
        const post = buildBreakingCatalystChannelPost(item, await state, lang);
        return sendTelegramMessage(token,id,post.text,post.markup,publicPost && topic ? {messageThreadId:topic}:undefined);
      },day);
      if (result === 'failed') incomplete = true;
    };
    if (channel) await send(channel,'vi',true);
    // Keyset pages skip completed destinations on retry, including partial Queue deliveries.
    let cursor = '';
    for (;;) {
      const page = await env.DB.prepare(`SELECT s.telegram_chat_id,p.lang,p.quiet_start_utc,p.quiet_end_utc
        FROM alert_subscribers s LEFT JOIN user_profiles p ON p.telegram_chat_id=s.telegram_chat_id
        WHERE s.alert_breaking_news=1 AND s.telegram_chat_id>? AND s.telegram_chat_id<>?
          AND NOT EXISTS (SELECT 1 FROM news_delivery_v1 d WHERE d.event_id=?
            AND d.destination=s.telegram_chat_id AND d.status='sent' AND d.updated_ms>=?)
        ORDER BY s.telegram_chat_id LIMIT ?`)
        .bind(cursor,channel || '',key,nowMs-day,MAX_DM_FANOUT_PER_INVOCATION)
        .all<{telegram_chat_id:string;lang?:string;quiet_start_utc?:number|null;quiet_end_utc?:number|null}>();
      const subs = page.results;
      await runInBatches(subs
        .filter(s=>isValidTelegramSubscriberChatId(s.telegram_chat_id))
        .filter(s=>!isWithinQuietHours(s.quiet_start_utc,s.quiet_end_utc,nowMs))
        .map(s=>()=>send(s.telegram_chat_id,s.lang==='en'?'en':'vi')),3);
      if (subs.length < MAX_DM_FANOUT_PER_INVOCATION) break;
      cursor = subs[subs.length-1].telegram_chat_id;
    }
  }
  if (incomplete) throw new Error('News delivery incomplete');
}

export async function dispatchMacroPreEventAlerts(
  env: Env,
  nowMs = Date.now()
): Promise<{ fired: boolean; eventKey?: string; dmSent: number }> {
  if (!env.TELEGRAM_BOT_TOKEN) return { fired: false, dmSent: 0 };
  const bridge = await readD1EdgeCache<any>(env.DB, THUNDERFEED_BRIDGE_CACHE_KEY).catch(() => null);
  const rawCal = Array.isArray(bridge?.data?.economicCalendar)
    ? bridge!.data.economicCalendar
    : [];
  const imminent = findImminentHighImpactMacroEvent(rawCal, nowMs);
  if (!imminent) return { fired: false, dmSent: 0 };

  const canFire = await claimD1AlertCooldown(
    env.DB,
    `MACRO_PRE:${imminent.eventKey}`,
    12 * 3600_000,
    nowMs
  );
  if (!canFire) return { fired: false, eventKey: imminent.eventKey, dmSent: 0 };

  const state = await loadEdgeTelegramState(env, 500, 'monthly');
  const channelId = env.TELEGRAM_PUBLIC_CHANNEL_ID?.trim();
  const catalystTopic = parseOptionalThreadId(env.TELEGRAM_TOPIC_CATALYST);
  if (channelId) {
    const chPost = buildMacroPreEventChannelPost(imminent, state, 'vi');
    await sendTelegramMessage(
      env.TELEGRAM_BOT_TOKEN,
      channelId,
      chPost.text,
      chPost.markup,
      catalystTopic ? { messageThreadId: catalystTopic } : undefined
    );
  }

  const calSubs = await env.DB.prepare(
    `SELECT s.telegram_chat_id,
            COALESCE(p.lang, 'vi') AS lang,
            p.quiet_start_utc,
            p.quiet_end_utc
     FROM alert_subscribers s
     LEFT JOIN user_profiles p ON p.telegram_chat_id = s.telegram_chat_id
     WHERE COALESCE(s.alert_macro_calendar, 0) = 1
     LIMIT 250`
  )
    .all<{
      telegram_chat_id: string;
      lang?: string;
      quiet_start_utc?: number | null;
      quiet_end_utc?: number | null;
    }>()
    .catch(() => ({ results: [] }));

  const eligibleSubs = (calSubs.results || [])
    .filter((s) => isValidTelegramSubscriberChatId(s.telegram_chat_id))
    .filter((s) => !isWithinQuietHours(s.quiet_start_utc, s.quiet_end_utc, nowMs))
    .slice(0, MAX_DM_FANOUT_PER_INVOCATION);

  let dmSent = 0;
  if (eligibleSubs.length > 0) {
    await runInBatches(
      eligibleSubs.map((sub) => async () => {
        const lang: Locale = sub.lang === 'en' ? 'en' : 'vi';
        const post = buildMacroPreEventChannelPost(imminent, state, lang);
        const ok = await sendTelegramMessage(
          env.TELEGRAM_BOT_TOKEN,
          sub.telegram_chat_id,
          post.text,
          post.markup
        );
        if (ok) dmSent += 1;
      }),
      3
    );
  }

  return { fired: true, eventKey: imminent.eventKey, dmSent };
}

export async function handleDaily0005Cron(env: Env): Promise<void> {
  try {
    const read = await readCacheSet(env.DB, [FLASH_KEY,CANONICAL_KEY,'macro_live_v9']);
    const flash = read<Flash>(FLASH_KEY)?.data;
    const strategy = currentStrategy(parseCanonical(read(CANONICAL_KEY)?.data));
    if (!flash || !strategy || strategy.spotTime !== flash.live.timestamp ||
        new Date(flash.live.timestamp).toISOString().slice(0,10) !== new Date().toISOString().slice(0,10)) {
      throw new Error('Daily job requires a matching UTC flash and canonical Gate');
    }
    const {live,quant:dailySnap} = flash;
    const { sma200d, geom200d, sma200w, rsi14, ahr999, mayer, conf, institutional } = dailySnap;
    const dailyEffectiveGate = strategy.effective;
    const macro = read<{fred:Awaited<ReturnType<typeof fetchLiveFredMacroSeries>>;
      deribitOptions:Awaited<ReturnType<typeof fetchLiveDeribitOptionsSurface>>}>('macro_live_v9')?.data;
    const fred = macro?.fred, deribitOpt = macro?.deribitOptions;
    // The first flash of each UTC day already anchors V3 and seals the ledger.

    // Priority 1: Seal today's SHA-256 Forecast Ledger immediately (trusted server write path)
    // P1-1: Drop linear 0.35 + score*0.0045 formula; persist real Hard Gate state.
    const vol = ledgerVolatility(deribitOpt, live.realizedVol30d);

    const ledgerSummary = await syncAndVerifyForecastLedger(
      env.DB,
      live.price,
      vol?.pct ?? 0,
      conf.score,
      0,
      undefined,
      sma200w,
      !vol,
      {
        volatilitySource: vol?.source,
        appliedMultiplier: dailyEffectiveGate.appliedMultiplier,
        gateState: dailyEffectiveGate.gateState,
      }
    );

    // Anchor SHA-256 Merkle Root to Bitcoin Mainnet via free OpenTimestamps calendar (every Sunday or first unanchored root)
    try {
      const isSundayUtc = new Date().getUTCDay() === 0;
      const existingOts = await readOtsAnchor(env.DB);
      if (
        ledgerSummary.merkleRoot &&
        ledgerSummary.merkleLeafCount > 0 &&
        (isSundayUtc || !existingOts)
      ) {
        await anchorAndPersistOtsMerkleRoot(
          env.DB,
          ledgerSummary.merkleRoot,
          ledgerSummary.merkleLeafCount,
          new Date().toISOString().slice(0, 10)
        );
      }
      await upgradePendingOtsAnchors(env.DB);
    } catch {
      // Non-fatal if external OTS calendar pool is temporarily unreachable
    }

    const [freeBrief, etfFlows] = await Promise.all([
      fetchFreeOnchainAndLiquidationBrief(live.price),
      fetchLiveUsSpotEtfFlows(live.price),
    ]);
    if (
      etfFlows.source !== 'unavailable' &&
      (Math.abs(etfFlows.dayNetInflowMillionsUSD ?? 0) > 0.001 ||
        (etfFlows.recent20Sessions?.length ?? 0) >= 5)
    ) {
      const mergedEtf = await accumulateEtfHistoryInD1(env.DB, etfFlows, live.price);
      await writeD1EdgeCache(env.DB, 'etf_flows_live_v4', mergedEtf);
    }



    const todayDate = new Date().toISOString().split('T')[0];

    await env.DB.prepare(
      `INSERT INTO daily_metrics 
       (date, close_price, sma200d, sma200w, geom200d, rsi14, ahr999, mayer_multiple, 
        fear_greed, etf_netflow_usd, dxy, us10y, vnd_p2p_rate, confluence_score)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(date) DO UPDATE SET
        close_price = excluded.close_price,
        sma200d = excluded.sma200d,
        sma200w = excluded.sma200w,
        geom200d = excluded.geom200d,
        rsi14 = excluded.rsi14,
        ahr999 = excluded.ahr999,
        mayer_multiple = excluded.mayer_multiple,
        fear_greed = excluded.fear_greed,
        etf_netflow_usd = excluded.etf_netflow_usd,
        dxy = excluded.dxy,
        us10y = excluded.us10y,
        vnd_p2p_rate = excluded.vnd_p2p_rate,
        confluence_score = excluded.confluence_score`
    )
      .bind(
        todayDate,
        live.price,
        sma200d,
        sma200w,
        geom200d,
        rsi14,
        ahr999,
        mayer,
        live.fearGreed.value,
        etfFlows.dayNetInflowMillionsUSD != null ? Math.round(etfFlows.dayNetInflowMillionsUSD * 1_000_000) : 0,
        fred?.dxyBroadIndex ?? 103.9,
        fred?.us10yYieldPct ?? 4.4,
        live.p2pUsdtVnd,
        conf.score
      )
      .run();

    // Persist daily On-Chain & 24H Liquidation snapshot to D1 telemetry_snapshots
    await upsertD1TelemetrySnapshot(env.DB, {
      snapshot_date: todayDate,
      spot_price_usd: live.price,
      exchange_netflow_btc: freeBrief.exchangeNetflowBtc,
      sopr: freeBrief.sopr,
      off_exchange_supply_pct: freeBrief.offExchangeSupplyPct,
      long_liq_24h_usd: freeBrief.longLiq24hUsd,
      short_liq_24h_usd: freeBrief.shortLiq24hUsd,
      total_liq_24h_usd: freeBrief.totalLiq24hUsd,
      funding_8h_pct: Number((live.fundingRate * 100).toFixed(4)),
    });

    // Broadcast Daily Morning Briefing / Overheat / Gate Flip via @AtorynBot (Per-Channel D1 Opt-in + Public Channel)
    if (env.TELEGRAM_BOT_TOKEN) {
      try {
        const joinedSubs = await env.DB.prepare(
          `SELECT s.telegram_chat_id,
                  s.min_confluence_score,
                  s.max_mempool_fee,
                  COALESCE(s.alert_daily_briefing, 0) AS alert_daily_briefing,
                  COALESCE(s.alert_cycle_exit, 0) AS alert_cycle_exit,
                  COALESCE(p.lang, 'vi') AS lang,
                  COALESCE(p.mode, 'simple') AS mode,
                  p.quiet_start_utc,
                  p.quiet_end_utc
           FROM alert_subscribers s
           LEFT JOIN user_profiles p ON p.telegram_chat_id = s.telegram_chat_id
           LIMIT 500`
        )
          .all<
            AlertSubscriberRow & {
              lang?: string;
              mode?: string;
              alert_daily_briefing?: number;
              alert_cycle_exit?: number;
              quiet_start_utc?: number | null;
              quiet_end_utc?: number | null;
            }
          >()
          .catch(async () =>
            env.DB.prepare(
              `SELECT s.telegram_chat_id,
                      s.min_confluence_score,
                      s.max_mempool_fee,
                      COALESCE(s.alert_daily_briefing, 0) AS alert_daily_briefing,
                      COALESCE(s.alert_cycle_exit, 0) AS alert_cycle_exit,
                      COALESCE(p.lang, 'vi') AS lang,
                      COALESCE(p.mode, 'simple') AS mode
               FROM alert_subscribers s
               LEFT JOIN user_profiles p ON p.telegram_chat_id = s.telegram_chat_id
               LIMIT 500`
            ).all<
              AlertSubscriberRow & {
                lang?: string;
                mode?: string;
                alert_daily_briefing?: number;
                alert_cycle_exit?: number;
                quiet_start_utc?: number | null;
                quiet_end_utc?: number | null;
              }
            >()
          );

        // Detect UTXO Capitulation Gate transition (uses effective Hard Gate v6.1 state)
        const prevGateCache = await readD1EdgeCache<{ unlocked: boolean }>(
          env.DB,
          'cap_gate_state_v1'
        ).catch(() => null);
        const effectiveCapUnlocked = dailyEffectiveGate.effectiveCapitulationUnlocked;
        const gateChanged =
          prevGateCache != null && prevGateCache.data.unlocked !== effectiveCapUnlocked;
        await writeD1EdgeCache(env.DB, 'cap_gate_state_v1', {
          unlocked: effectiveCapUnlocked,
          spotUsd: live.price,
          updatedAtUtc: new Date().toISOString(),
        }).catch(() => {});
        const allowGateAlert =
          gateChanged &&
          (await claimD1AlertCooldown(
            env.DB,
            'CAP_GATE:global',
            24 * 3600_000,
            effectiveCapUnlocked ? 1 : 0
          ));

        const channelId = env.TELEGRAM_PUBLIC_CHANNEL_ID?.trim();
        const headlines = (await dailyRisks(env.DB).catch(()=>[])).slice(0,3);
        const digest = (vi:boolean) => headlines.length ? '\n\n🌐 <b>'+(vi?'Sự kiện 24 giờ':'24h events')+'</b>\n'+headlines.map(n=>'• '+String(vi?n.titleVi||n.title:n.title).slice(0,130).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')).join('\n') : '';
        if (channelId) {
          const briefTopic = parseOptionalThreadId(env.TELEGRAM_TOPIC_BRIEF);
          const channelPost = buildDailyBriefChannelPost({
            liveSpotUsd: live.price,
            change24hPct: live.priceChange24h,
            scoreExact: conf.scoreExact,
            zoneVi: dailyEffectiveGate.zoneVi,
            appliedMultiplier: dailyEffectiveGate.appliedMultiplier,
            labelVi: dailyEffectiveGate.labelVi,
            halfHourFee: live.mempool.halfHourFee,
            fedNetLiquidityTrillions: fred?.fedNetLiquidityTrillions ?? null,
            vixIndex: fred?.vixIndex ?? null,
            nfci: fred?.nfci ?? null,
          });
          await sendTelegramMessage(
            env.TELEGRAM_BOT_TOKEN,
            channelId,
            channelPost.text + digest(true),
            channelPost.markup,
            briefTopic ? { messageThreadId: briefTopic } : undefined
          );

          if (allowGateAlert) {
            const signalsTopic = parseOptionalThreadId(env.TELEGRAM_TOPIC_SIGNALS);
            const gatePostText =
              (effectiveCapUnlocked
                ? `🔓 <b>ATORYN GATE FLIP · UNLOCKED (1.85x → 2.50x)</b>`
                : `🔒 <b>ATORYN GATE FLIP · LOCKED (Hard Gate v6.1)</b>`) +
              `\n<blockquote>` +
              `₿ <b>BTC Spot:</b> <code>$${Math.round(live.price).toLocaleString()}</code>\n` +
              `🛡 <b>Hard Gate hiệu lực:</b> <b>${dailyEffectiveGate.appliedMultiplier.toFixed(2)}x</b> (${dailyEffectiveGate.labelVi})\n` +
              `📊 <b>Điểm 6 Trụ:</b> <b>${conf.scoreExact.toFixed(1)}/100</b> (${dailyEffectiveGate.zoneVi})` +
              `</blockquote>\n` +
              `<i>Kiểm chứng chuyển trạng thái tại <a href="https://btc.thunderkill016.workers.dev/verify">/verify</a></i>`;
            await sendTelegramMessage(
              env.TELEGRAM_BOT_TOKEN,
              channelId,
              gatePostText,
              PUBLIC_CHANNEL_CTA_MARKUP,
              signalsTopic ? { messageThreadId: signalsTopic } : undefined
            );
          }
        }

        const isOverheatedAlert = conf.score < 30;
        const nfText =
          freeBrief.exchangeNetflowBtc !== null
            ? `${freeBrief.exchangeNetflowBtc >= 0 ? '+' : ''}${Math.round(freeBrief.exchangeNetflowBtc).toLocaleString()} BTC/d`
            : 'N/A';
        const soprText = freeBrief.sopr !== null ? freeBrief.sopr.toFixed(4) : 'N/A';
        const offExText =
          freeBrief.offExchangeSupplyPct !== null ? `${freeBrief.offExchangeSupplyPct.toFixed(2)}%` : 'N/A';
        const liqWindowTag = freeBrief.windowHours ? ` ~${freeBrief.windowHours}h` : '';
        const liqText =
          freeBrief.totalLiq24hUsd > 0
            ? `$${(freeBrief.totalLiq24hUsd / 1e6).toFixed(2)}M`
            : 'N/A';

        const nowMs = Date.now();
        let dmSentCount = 0;
        for (const sub of joinedSubs.results || []) {
          if (dmSentCount >= MAX_DM_FANOUT_PER_INVOCATION) break;
          if (!isValidTelegramSubscriberChatId(sub.telegram_chat_id)) continue;
          const wantsExitAlert = (sub.alert_cycle_exit ?? 0) === 1 && (isOverheatedAlert || allowGateAlert);
          const wantsDailyBriefing = (sub.alert_daily_briefing ?? 0) === 1;
          if (!wantsExitAlert && !wantsDailyBriefing) continue;
          if (
            !wantsExitAlert &&
            isWithinQuietHours(sub.quiet_start_utc, sub.quiet_end_utc, nowMs)
          ) {
            continue;
          }

          const lang: Locale = sub.lang === 'en' ? 'en' : 'vi';
          const isVi = lang === 'vi';
          const isPro = sub.mode === 'pro';
          const headerLine = allowGateAlert
            ? isVi
              ? effectiveCapUnlocked
                ? `🔓 <b>MỞ KHÓA CỔNG CAPITULATION (1.85x → 2.50x)</b>`
                : `🔒 <b>KHÓA CỔNG CAPITULATION (Hard Gate v6.1 Active)</b>`
              : effectiveCapUnlocked
                ? `🔓 <b>CAPITULATION GATE UNLOCKED (1.85x → 2.50x)</b>`
                : `🔒 <b>CAPITULATION GATE LOCKED (Hard Gate v6.1 Active)</b>`
            : isOverheatedAlert
            ? isVi
              ? `🔥 <b>CẢNH BÁO QUÁ NHIỆT CHU KỲ • HẠ TỶ TRỌNG / CHỐT LỜI</b>`
              : `🔥 <b>CYCLE OVERHEAT WARNING • REDUCE / SCALE-OUT</b>`
            : isVi
            ? `🌅 <b>BẢN TIN SÁNG • @AtorynBot</b>`
            : `🌅 <b>MORNING BRIEFING • @AtorynBot</b>`;

          const macroSummaryVi =
            fred?.fedNetLiquidityTrillions != null || fred?.vixIndex != null
              ? `\n• <b>Fed Net Liq / VIX / 10Y−2Y:</b> <code>${
                  fred.fedNetLiquidityTrillions != null
                    ? `$${fred.fedNetLiquidityTrillions.toFixed(2)}T`
                    : 'N/A'
                }</code> · VIX <code>${
                  fred.vixIndex != null ? fred.vixIndex.toFixed(1) : 'N/A'
                }</code>${
                  fred.yieldCurve10y2yBps != null
                    ? ` · <code>${fred.yieldCurve10y2yBps >= 0 ? '+' : ''}${fred.yieldCurve10y2yBps}bp</code>`
                    : ''
                }`
              : '';
          const macroSummaryEn = macroSummaryVi.replace('Fed Net Liq / VIX / 10Y−2Y', 'Fed Net Liq / VIX / Curve');

          const briefingHtml = !isPro
            ? isVi
              ? `${headerLine}\n` +
                `━━━━━━━━━━━━━━━━━━\n` +
                `• <b>Giá BTC:</b> <code>$${Math.round(live.price).toLocaleString()}</code> (${live.priceChange24h >= 0 ? '+' : ''}${live.priceChange24h.toFixed(2)}%)\n` +
                `• <b>Điểm chu kỳ:</b> <b>${conf.scoreExact.toFixed(1)}/100</b> (${dailyEffectiveGate.zoneVi})\n` +
                `• <b>Mức mua hiệu lực (Hard Gate):</b> <b>${dailyEffectiveGate.appliedMultiplier.toFixed(2)}x</b> ngân sách · Phí rút ví: <code>${live.mempool.halfHourFee} sat/vB</code>${macroSummaryVi}`
              : `${headerLine}\n` +
                `━━━━━━━━━━━━━━━━━━\n` +
                `• <b>BTC Spot:</b> <code>$${Math.round(live.price).toLocaleString()}</code> (${live.priceChange24h >= 0 ? '+' : ''}${live.priceChange24h.toFixed(2)}%)\n` +
                `• <b>Cycle Score:</b> <b>${conf.scoreExact.toFixed(1)}/100</b> (${dailyEffectiveGate.zoneEn})\n` +
                `• <b>Effective Gate Sizing:</b> <b>${dailyEffectiveGate.appliedMultiplier.toFixed(2)}x</b> · Mempool Fee: <code>${live.mempool.halfHourFee} sat/vB</code>${macroSummaryEn}`
            : isVi
              ? `${headerLine}\n` +
                `━━━━━━━━━━━━━━━━━━\n` +
                `• <b>Spot BTC:</b> <code>$${Math.round(live.price).toLocaleString()}</code> (${live.priceChange24h >= 0 ? '+' : ''}${live.priceChange24h.toFixed(2)}%)\n` +
                `• <b>Điểm Hợp Lưu:</b> <b>${conf.scoreExact.toFixed(1)}/100</b> → <b>DCA hiệu lực ${dailyEffectiveGate.appliedMultiplier.toFixed(2)}x</b> (${dailyEffectiveGate.labelVi}) · <i>raw_pillar ${conf.multiplier.toFixed(2)}x</i>\n` +
                `• <b>Markov / Raw Kelly (tham chiếu):</b> ${institutional.regimeResult.labelVi} • raw_kelly <code>${institutional.kellyMultiplier.toFixed(2)}x</code>\n` +
                `• <b>Netflow / SOPR / Ngoài sàn:</b> <code>${nfText}</code> · <code>${soprText}</code> · <code>${offExText}</code>\n` +
                `• <b>Thanh lý OKX (${liqWindowTag.trim() || 'gần nhất'}):</b> <code>${liqText}</code>${macroSummaryVi}`
              : `${headerLine}\n` +
                `━━━━━━━━━━━━━━━━━━\n` +
                `• <b>Spot BTC:</b> <code>$${Math.round(live.price).toLocaleString()}</code> (${live.priceChange24h >= 0 ? '+' : ''}${live.priceChange24h.toFixed(2)}%)\n` +
                `• <b>Confluence Score:</b> <b>${conf.scoreExact.toFixed(1)}/100</b> → <b>Effective DCA ${dailyEffectiveGate.appliedMultiplier.toFixed(2)}x</b> (${dailyEffectiveGate.labelEn}) · <i>raw_pillar ${conf.multiplier.toFixed(2)}x</i>\n` +
                `• <b>Markov / Raw Kelly (ref):</b> ${institutional.regimeResult.labelEn} • raw_kelly <code>${institutional.kellyMultiplier.toFixed(2)}x</code>\n` +
                `• <b>Netflow / SOPR / Off-Ex:</b> <code>${nfText}</code> · <code>${soprText}</code> · <code>${offExText}</code>\n` +
                `• <b>OKX Liq (${liqWindowTag.trim() || 'recent'}):</b> <code>${liqText}</code>${macroSummaryEn}`;

          await sendTelegramMessage(
            env.TELEGRAM_BOT_TOKEN,
            sub.telegram_chat_id,
            briefingHtml + digest(lang === 'vi'),
            getInlineDashboardKeyboard(lang)
          );
          dmSentCount += 1;
        }
      } catch (e) {
        console.error('Daily Telegram briefing broadcast error', e);
      }
    }
    // Bounded daily retention pruning for ephemeral rate-limit, cooldown, quality & cold-wallet cache rows
    await pruneStaleD1MaintenanceRows(env.DB);
  } catch (err) {
    console.error('Failed daily 00:05 UTC cron', err);
  }
}

export async function handleDaily0000IntegrityAuditCron(env: Env): Promise<void> {
  try {
    const canonical = parseCanonical((await readD1EdgeCache(env.DB,CANONICAL_KEY))?.data);
    await runAndPersistDataIntegrityAudit(env, { simulateOutage: false,
      liveSpotOverride:currentStrategy(canonical) ? canonical?.spot?.value : undefined });
  } catch (err) {
    console.error('Failed daily 00:00 UTC Layer 1 Integrity Audit cron', err);
  }
}

export async function pruneStaleD1MaintenanceRows(
  db: D1Database,
  nowMs: number = Date.now()
): Promise<void> {
  const rateLimitCutoff = nowMs - 24 * 3600_000;
  const cooldownCutoff = nowMs - 7 * 86400_000;
  const dqEventsCutoff = nowMs - 30 * 86400_000;
  const coldWalletCacheCutoff = nowMs - 7 * 86400_000;
  const newsDeliveryCutoff = nowMs - 7 * 86400_000;
  const newsArchiveCutoff = nowMs - 2 * 86400_000;

  await Promise.all([
    db
      .prepare('DELETE FROM edge_rate_limits WHERE window_start_ms < ?')
      .bind(rateLimitCutoff)
      .run()
      .catch(() => {}),
    db
      .prepare('DELETE FROM alert_cooldowns WHERE (last_sent_at + cooldown_ms) < ?')
      .bind(cooldownCutoff)
      .run()
      .catch(() => {}),
    db
      .prepare('DELETE FROM data_quality_events WHERE observed_at < ?')
      .bind(dqEventsCutoff)
      .run()
      .catch(() => {}),
    db
      .prepare(
        `DELETE FROM edge_json_cache
         WHERE (cache_key LIKE 'cold_addr:%' OR cache_key LIKE 'watch_wallet_v1:%')
           AND updated_at < ?`
      )
      .bind(coldWalletCacheCutoff)
      .run()
      .catch(() => {}),
    db
      .prepare('DELETE FROM news_delivery_v1 WHERE updated_ms < ?')
      .bind(newsDeliveryCutoff)
      .run()
      .catch(() => {}),
    db
      .prepare('DELETE FROM news_archive_v1 WHERE event_ms < ?')
      .bind(newsArchiveCutoff)
      .run()
      .catch(() => {}),
    db
      .prepare("DELETE FROM edge_json_cache WHERE cache_key LIKE 'cron_usage_v1:error:%:%' AND updated_at < ?")
      .bind(rateLimitCutoff)
      .run()
      .catch(() => {}),
    db
      .prepare('DELETE FROM telegram_link_tokens WHERE expires_at_ms <= ?')
      .bind(nowMs)
      .run()
      .catch(() => {}),
  ]);
}
