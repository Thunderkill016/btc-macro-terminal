
import {
  fetchLiveDeribitOptionsSurface,
  fetchLiveFredMacroSeries,
  fetchLiveVietnamP2PQuote,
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
  readD1EdgeCache,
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
  V3DailyLimitAnchor,
} from '../core/types';
import { fetchLiveUsSpotEtfFlows } from '../services/etfFlowsService';
import { getOrRefreshCointimeUtxo } from '../services/cointimeUtxoService';
import {
  anchorAndPersistOtsMerkleRoot,
  readOtsAnchor,
  upgradePendingOtsAnchors,
} from '../services/otsAnchorService';
import { fetchLiveStablecoinLiquidity } from '../services/stablecoinLiquidityService';
import { refreshInstitutionalNewsFeed } from '../services/newsFeed';
import { runAndPersistDataIntegrityAudit } from '../services/dataIntegrityAuditService';
import { buildEdgeQuantSnapshot, getLiveMarketSnapshot } from '../services/marketSnapshot';
import { evaluateCustomAlertsCron } from './alerts';
import { recordStrategyGateTransition, readStrategyGateEvents } from '../services/strategyGateLedgerService';
import { countCacheCall } from '../core/cronUsage';
import { buildCanonical, CANONICAL_KEY, parseCanonical, type BasisData } from '../../../src/domain/quant/canonicalSnapshot';
import { buildEffectiveGate } from '../../../src/domain/quant/effectiveGateBuilder';
import { DEFAULT_MAX_AGE_MS, etfGateObservation, staleSthBasis, type EtfGatePayload } from '../../../src/domain/quant/dataContractGuards';
import { getUserProfile } from '../telegram/userRepo';
import {
  buildDailyLimitAnchor,
  computeEdgeV3AllocationPlan,
  ensureTelegramCommandsV9Synced,
  evaluateLimitTierTrigger,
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

export async function handle15MinCron(env: Env, ctx: ExecutionContext): Promise<void> {
  ctx.waitUntil(ensureTelegramCommandsV9Synced(env));
  const live = await getLiveMarketSnapshot();
  const [cointime, cachedMacro, cachedEtf, cachedDerivOpts] = await Promise.all([
    env.ENVIRONMENT !== 'test'
      ? getOrRefreshCointimeUtxo({
          db: env.DB,
          spotPriceUsd: live.price,
          bgeometricsApiKey: env.BGEOMETRICS_API_KEY,
        }).catch(() => null)
      : Promise.resolve(null),
    readD1EdgeCache<{
      fred?: { usM2YoYPct?: number; dxy30dChangePct?: number };
      deribitOptions?: {
        dvolIndex?: number | null;
        dvolObserved?: boolean;
        putCall25DeltaSkewPct?: number | null;
        ivTermSlope7d30dPct?: number | null;
        butterfly25dPct?: number | null;
        source?: string | null;
      } | null;
    }>(env.DB, 'macro_live_v9').catch(() => null),
    readD1EdgeCache<EtfGatePayload>(
      env.DB,
      'etf_flows_live_v4'
    ).catch(() => null),
    readD1EdgeCache<{
      options_surface?: {
        dvol_index?: number | null;
        dvol_observed?: boolean;
        put_call_25d_skew_pct?: number | null;
        iv_term_slope_7d_30d_pct?: number | null;
        butterfly_25d_pct?: number | null;
        source?: string | null;
      } | null;
    }>(env.DB, 'derivatives_inst_live_v9').catch(() => null),
  ]);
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
  const isLeverageFlushed = live.fundingRate < 0;
  const isPriceDumped = live.pctChange1h <= -2.5 || live.priceChange24h <= -4.0;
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
        const validSubs = (subscribers.results || []).filter((s) =>
          isValidTelegramSubscriberChatId(s.telegram_chat_id)
        );
        ctx.waitUntil(
          runInBatches(
            validSubs.map((sub) => async () => {
              const userProf = await getUserProfile(env, sub.telegram_chat_id);
              const { text, markup } = renderLiveBearTrapAlert(live, activeSnap, userProf.lang || 'vi');
              await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, sub.telegram_chat_id, text, markup);
            }),
            3
          )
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

  // V3 Limit Tier 2 & Tier 3 Execution Touch Sniper (checks live Spot vs daily anchored Tier 2/3 limits)
  if (live.price > 1000) {
    try {
      const todayUtc = new Date().toISOString().slice(0, 10);
      const cachedAnchor = await readD1EdgeCache<V3DailyLimitAnchor>(
        env.DB,
        V3_LIMIT_ANCHOR_CACHE_KEY
      ).catch(() => null);
      let activeAnchor = cachedAnchor?.data ?? null;

      // Lazily anchor today's V3 Limit Tier 2/3 targets on first cron tick of the UTC day
      if (!activeAnchor || activeAnchor.dateUtc !== todayUtc) {
        const v3Ctx = await computeEdgeV3AllocationPlan(env, live, activeSnap, 500);
        activeAnchor = buildDailyLimitAnchor(live, v3Ctx);
        await writeD1EdgeCache(env.DB, V3_LIMIT_ANCHOR_CACHE_KEY, activeAnchor).catch(() => {});
      }

      const hitTier = evaluateLimitTierTrigger(live.price, activeAnchor);
      if (hitTier && env.TELEGRAM_BOT_TOKEN) {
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
          }>();

          const validSubs = (joinedSubs.results || []).filter((s) =>
            isValidTelegramSubscriberChatId(s.telegram_chat_id)
          );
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
  const [cachedEtfForGate, cachedDerivForGate, cachedMacroForGate, cachedCointimeForGate, existingGateEvents] = await Promise.all([
    readD1EdgeCache<EtfGatePayload>(
      env.DB,
      'etf_flows_live_v4'
    ).catch(() => null),
    readD1EdgeCache<{ ingested_at?: string | null; coinbase_premium?: { coinbasePremiumPct?: number | null } }>(
      env.DB,
      'derivatives_inst_live_v9'
    ).catch(() => null),
    readD1EdgeCache<{ fred?: { fedNetLiquidity4wRocPct?: number | null; vixIndex?: number | null; yieldCurve10y2yBps?: number | null } }>(
      env.DB,
      'macro_live_v9'
    ).catch(() => null),
    readD1EdgeCache<BasisData & { sthStale?: boolean }>(
      env.DB,
      'cointime_utxo_v3'
    ).catch(() => null),
    readStrategyGateEvents(env.DB, 1).catch(() => []),
  ]);
  const latestPersistedGate = existingGateEvents[0] ?? null;
  const derivIngestedMs = cachedDerivForGate?.data?.ingested_at
    ? Date.parse(cachedDerivForGate.data.ingested_at)
    : NaN;
  const oiStale =
    !cachedDerivForGate?.data ||
    !Number.isFinite(derivIngestedMs) || derivIngestedMs > Date.now() ||
    Date.now() - derivIngestedMs > DEFAULT_MAX_AGE_MS.oi_aggregated;
  const sthStale = staleSthBasis(cachedCointimeForGate?.data);
  const cbPremForGate = !oiStale
    ? cachedDerivForGate?.data?.coinbase_premium?.coinbasePremiumPct ?? null
    : null;
  const etfForGate = etfGateObservation(cachedEtfForGate?.data);
  const hmmBearishProbForGate =
    typeof activeSnap.institutional?.regimeResult?.probabilities?.DISTRIBUTION_BEAR === 'number'
      ? activeSnap.institutional.regimeResult.probabilities.DISTRIBUTION_BEAR / 100
      : null;
  const terminalEffectiveGate = buildEffectiveGate({
    spotPrice: live.price,
    mvrv: activeSnap.mvrv,
    realizedPrice: activeSnap.realizedPrice,
    trueMarketMean: activeSnap.trueMarketMean,
    sthCostBasis: activeSnap.sth155dVwap,
    sthStale,
    oiStale,
    etfStale: etfForGate.flow7d == null,
    sma200w,
    powerLawFairValue: fairValue,
    etfNetFlow7dUsdM: etfForGate.flow7d,
    etfNetFlow30dUsdM: etfForGate.flow30d,
    coinbasePremiumPct: typeof cbPremForGate === 'number' && Number.isFinite(cbPremForGate) ? cbPremForGate : null,
    fedNetLiquidity4wRocPct: cachedMacroForGate?.data?.fred?.fedNetLiquidity4wRocPct ?? null,
    vixIndex: cachedMacroForGate?.data?.fred?.vixIndex ?? null,
    yieldCurve10y2y: cachedMacroForGate?.data?.fred?.yieldCurve10y2yBps ?? null,
    hmmBearishProb: hmmBearishProbForGate,
    rawPillarMultiplier: conf.multiplier,
    rawKellyMultiplier: institutional?.kellyMultiplier ?? conf.multiplier,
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
  });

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
      raw_recommended_multiplier: Number(conf.multiplier.toFixed(2)),
      raw_kelly_multiplier: Number((institutional?.kellyMultiplier ?? conf.multiplier).toFixed(2)),
      raw_capitulation_unlocked: Boolean(conf.capitulationUnlocked),
      zone: terminalEffectiveGate.zoneEn,
      zoneVi: terminalEffectiveGate.zoneVi,
      effectiveGate: {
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
  const prior = await readD1EdgeCache(env.DB, CANONICAL_KEY);
  const canonical = buildCanonical({
    live:{...terminalStatePayload.live,timestamp:live.timestamp},
    quant:{geom200d:live.dailyCloses.length >= 30 ? geom200d : undefined,
      sma200w:live.weeklyCloses.length ? sma200w : undefined,
      dailyBasis:live.dailyBasis, weeklyBasis:live.weeklyBasis,
      effectiveGate:complete ? terminalStatePayload.quant.effectiveGate : undefined},
  }, cointime ?? cachedCointimeForGate?.data ?? null, Date.now(), parseCanonical(prior?.data),
    etfForGate.flow7d == null ? null : {usdM:etfForGate.flow7d,asOf:etfForGate.freshness.as_of ?? ''});
  if (canonical.spot) await writeD1EdgeCache(env.DB, CANONICAL_KEY, canonical);
  if (complete) {
    await writeD1EdgeCache(env.DB, 'terminal_state_v4', terminalStatePayload);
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
    if (latestSealedDate !== todayIso && live.price > 1000) {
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
    if (live.price > 1000) {
      // Use the same observations and cutoffs as the decision above.
      const cachedEtf = cachedEtfForGate;
      const cachedDeriv = cachedDerivForGate;
      const cbPrem = cachedDeriv?.data?.coinbase_premium?.coinbasePremiumPct ?? null;
      // Keep the original observed values in the event payload, even if excluded from sizing.
      const etf = etfGateObservation(cachedEtf?.data);
      await recordStrategyGateTransition(env.DB, {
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
        vixIndex: cachedMacroForGate?.data?.fred?.vixIndex ?? null,
        fedNetLiquidity4wRocPct: cachedMacroForGate?.data?.fred?.fedNetLiquidity4wRocPct ?? null,
        bmaProbUpPct: null,
        hmmBearishProb: hmmBearishProbForGate,
        rawKellyMultiplier: activeSnap.institutional?.kellyMultiplier ?? conf.multiplier,
        rawPillarMultiplier: conf.multiplier,
      });
    }
  } catch (e) {
    console.error('Strategy gate SHA-256 audit log failed:', e);
  }

  // Evaluate @AtorynBot v9.0 user-defined custom threshold alerts (reuses D1 caches, 0 extra sockets)
  if (env.TELEGRAM_BOT_TOKEN && live.price > 1000) {
    try {
      const [cachedOc, cachedEtfAlert, cachedDeriv] = await Promise.all([
        readD1EdgeCache<{ metrics?: Record<string, { value?: number | null }> }>(
          env.DB,
          'onchain_hybrid_live_v8'
        ).catch(() => null),
        readD1EdgeCache<{ dayNetInflowMillionsUSD?: number | null; flow7dMillionsUSD?: number | null }>(
          env.DB,
          'etf_flows_live_v4'
        ).catch(() => null),
        readD1EdgeCache<{ summary?: { avg_funding_8h_pct?: number | null } }>(
          env.DB,
          'derivatives_inst_live_v9'
        ).catch(() => null),
      ]);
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
    } catch (e) {
      console.error('Custom alerts cron evaluation failed:', e);
    }
  }

  // Stagger heavy institutional pre-warms across 6 dedicated 5-minute slots:
  //  - Derivatives runs ALONE in slots 1 & 4 (every 15m, <35 subrequests -> never hits 50-subrequest limit or 30m stale!)
  //  - News & OTS run in slots 3 & 5 (every 15m -> news never lags >30m)
  //  - Macro + ETF + DataHealth run in slot 0 (:00, :30)
  //  - On-Chain Hybrid runs ALONE in slot 2 (:10, :40)
  const cronSlot = Math.floor(new Date().getUTCMinutes() / 5) % 6;

  ctx.waitUntil(
    (async () => {
      if (cronSlot === 0) {
        try {
          const fred = await fetchLiveFredMacroSeries(env.FRED_API_KEY, env.THUNDERFEED);
          const [deribitOptions, p2pQuote, fxJson, stablecoinLiquidity] = await Promise.all([
            fetchLiveDeribitOptionsSurface(live.price, env.DB),
            fetchLiveVietnamP2PQuote(25603),
            fetch('https://open.er-api.com/v6/latest/USD')
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null),
            fetchLiveStablecoinLiquidity(5000),
          ]);
          const fxVnd = Number((fxJson as any)?.rates?.VND);
          const officialUsdVnd = Number.isFinite(fxVnd) && fxVnd > 20000 ? Math.round(fxVnd) : 25450;
          const p2pUsdtVnd = p2pQuote?.rate || Math.round(officialUsdVnd * 1.007);
          const p2pSpreadPercent = Number(
            (((p2pUsdtVnd - officialUsdVnd) / Math.max(1, officialUsdVnd)) * 100).toFixed(2)
          );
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
                source: p2pQuote ? p2pQuote.source : 'fallback_model',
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

        try {
          const etfFlows = await fetchLiveUsSpotEtfFlows(live.price);
          if (
            etfFlows.source !== 'unavailable' &&
            (Math.abs(etfFlows.dayNetInflowMillionsUSD ?? 0) > 0.001 ||
              (etfFlows.recent20Sessions?.length ?? 0) >= 5)
          ) {
            const nowUtc = new Date().toISOString();
            await writeD1EdgeCache(env.DB, 'etf_flows_live_v4', etfFlows);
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
      } else if (cronSlot === 2) {
        // Slot 2 (:10, :40): On-Chain Hybrid ONLY (dedicated subrequest budget)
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
      } else if (cronSlot === 1 || cronSlot === 4) {
        // Slots 1 & 4 (:05, :20, :35, :50): Multi-Venue Derivatives Institutional ALONE (every 15m, <35 subrequests)
        try {
          const prevDeriv = await readD1EdgeCache<any>(env.DB, 'derivatives_inst_live_v9').catch(() => null);
          const derivRes = await handleInstitutionalDerivativesEndpoint(
            env,
            new URL('https://btc-macro-terminal.internal/api/v1/derivatives/institutional?mode=live'),
            live,
            DEFAULT_CORS_HEADERS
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
        }
      } else {
        // Slots 3 & 5 (:15, :25, :45, :55): OpenTimestamps Auto-Upgrade + Institutional News Feed
        await upgradePendingOtsAnchors(env.DB).catch(() => null);

        // Pre-warm multi-source Bitcoin/Macro/ThunderFeed catalyst wire (<= 4 sockets/batch)
        await refreshInstitutionalNewsFeed(env.DB, env.AI, env.THUNDERFEED).catch((e) => {
          console.error('Pre-warm news_feed_v4 failed:', e);
        });
      }
    })()
  );
}

export async function handleDaily0005Cron(env: Env): Promise<void> {
  try {
    const live = await getLiveMarketSnapshot();
    const cointime =
      env.ENVIRONMENT !== 'test'
        ? await getOrRefreshCointimeUtxo({
            db: env.DB,
            spotPriceUsd: live.price,
            bgeometricsApiKey: env.BGEOMETRICS_API_KEY,
          }).catch(() => null)
        : null;
    // Fetch FRED (<=4 sockets) then Deribit (2 sockets) sequentially to keep strict <=4 socket headroom,
    // catching individually so an upstream blip can NEVER abort today's SHA-256 Forecast Ledger seal
    const fred = await fetchLiveFredMacroSeries(env.FRED_API_KEY, env.THUNDERFEED).catch(() => null);
    const deribitOpt = await fetchLiveDeribitOptionsSurface(live.price).catch(() => null);
    const cachedEtf = await readD1EdgeCache<EtfGatePayload>(
      env.DB,
      'etf_flows_live_v4'
    ).catch(() => null);

    const dailySnap = buildEdgeQuantSnapshot(live, false, {
      trueMarketMeanUsd: cointime?.trueMarketMeanUtxoUsd,
      sthRealizedPriceUsd: cointime?.sthRealizedPriceUtxoUsd,
      realizedPriceUtxoUsd: cointime?.realizedPriceUtxoUsd,
      m2MomentumYoYPct: fred?.usM2YoYPct ?? null,
      dxyChangePct: fred?.dxy30dChangePct ?? null,
      etfNetFlow7dUsdM: etfGateObservation(cachedEtf?.data).flow7d,
    });
    const { sma200d, geom200d, sma200w, rsi14, ahr999, mayer, conf, institutional } =
      dailySnap;
    const dailyGateEvents = await readStrategyGateEvents(env.DB, 1).catch(() => []);
    const latestDailyGate = dailyGateEvents[0] ?? null;
    const dailyEffectiveGate = buildEffectiveGate({
      spotPrice: live.price,
      mvrv: dailySnap.mvrv,
      realizedPrice: dailySnap.realizedPrice,
      trueMarketMean: dailySnap.trueMarketMean,
      sthCostBasis: dailySnap.sth155dVwap,
      sthStale: staleSthBasis(cointime),
      etfStale: etfGateObservation(cachedEtf?.data).flow7d == null,
      sma200w,
      powerLawFairValue: dailySnap.fairValue,
      etfNetFlow7dUsdM: etfGateObservation(cachedEtf?.data).flow7d,
      fedNetLiquidity4wRocPct: fred?.fedNetLiquidity4wRocPct ?? null,
      vixIndex: fred?.vixIndex ?? null,
      yieldCurve10y2y: fred?.yieldCurve10y2yBps ?? null,
      rawPillarMultiplier: conf.multiplier,
      rawKellyMultiplier: institutional?.kellyMultiplier ?? conf.multiplier,
      rawCapitulationUnlocked: Boolean(conf.capitulationUnlocked),
      rawZoneVi: conf.zoneVi,
      rawZoneEn: conf.zoneEn,
      persistedGate: latestDailyGate
        ? {
            gateState: latestDailyGate.new_gate_state,
            appliedMultiplier: latestDailyGate.applied_multiplier,
            labelVi: latestDailyGate.gate_label_vi,
            decisionDateUtc: latestDailyGate.timestamp_utc ?? null,
            isHardGateLocked: latestDailyGate.new_gate_state !== 'CONFIRMED_INFLOW_ACCUMULATION',
          }
        : null,
    });

    // Lock today's canonical V3 Limit Tier 2 & Tier 3 alert anchor at 00:05 UTC
    try {
      const dailyV3Ctx = await computeEdgeV3AllocationPlan(env, live, dailySnap, 500);
      await writeD1EdgeCache(
        env.DB,
        V3_LIMIT_ANCHOR_CACHE_KEY,
        buildDailyLimitAnchor(live, dailyV3Ctx)
      );
    } catch {
      // Non-fatal; 15-min cron will lazily initialize if skipped
    }

    // Priority 1: Seal today's SHA-256 Forecast Ledger immediately (trusted server write path)
    // P1-1: Drop linear 0.35 + score*0.0045 formula; persist real Hard Gate state.
    const vol = ledgerVolatility(deribitOpt, live.realizedVol30d);
    const latestGateRows = await readStrategyGateEvents(env.DB, 1).catch(() => []);
    const latestGateDaily = latestGateRows[0] ?? null;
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
        appliedMultiplier: latestGateDaily ? Number(latestGateDaily.applied_multiplier) : null,
        gateState: latestGateDaily?.new_gate_state ?? null,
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
      await writeD1EdgeCache(env.DB, 'etf_flows_live_v4', etfFlows);
    }

    const wfAudit = await fetchLiveWalkForwardBrierAudit().catch(() => null);
    if (wfAudit && wfAudit.status === 'verified_causal_walk_forward') {
      await writeD1EdgeCache(env.DB, 'walk_forward_brier_v3', wfAudit);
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

    // Broadcast Daily Morning Briefing / Overheat / Gate Flip via @AtorynBot (Per-Channel D1 Opt-in)
    if (env.TELEGRAM_BOT_TOKEN) {
      try {
        const joinedSubs = await env.DB.prepare(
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
          }
        >();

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

        for (const sub of joinedSubs.results || []) {
          if (!isValidTelegramSubscriberChatId(sub.telegram_chat_id)) continue;
          const minScore = Number.isFinite(sub.min_confluence_score) ? sub.min_confluence_score : 75;
          const wantsExitAlert = (sub.alert_cycle_exit ?? 0) === 1 && (isOverheatedAlert || allowGateAlert);
          const wantsDailyBriefing = (sub.alert_daily_briefing ?? 0) === 1 && conf.score >= minScore;
          if (!wantsExitAlert && !wantsDailyBriefing) continue;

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
            briefingHtml,
            getInlineDashboardKeyboard(lang)
          );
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
    await runAndPersistDataIntegrityAudit(env, { simulateOutage: false });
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
  ]);
}
