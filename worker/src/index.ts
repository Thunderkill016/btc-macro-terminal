import { isExplicitCorrection } from './services/marketRisk';
import { activeNews, dailyRisks } from './services/newsDelivery';
import { etfMonth, etfGateObservation, type EtfGatePayload } from '../../src/domain/quant/dataContractGuards';
/**
 * ==============================================================================
 * BTC Quant Analytics — Modular Cloudflare Edge Worker Router
 * ==============================================================================
 * Clean modular entry point delegating to:
 *  - core/types.ts & core/security.ts        (Env, CORS allowlist, Admin auth)
 *  - services/marketSnapshot.ts              (Multi-exchange & SSOT quant snapshot)
 *  - services/newsFeed.ts                    (Curated BTC/Macro RSS aggregator)
 *  - telegram/userRepo.ts & botService.ts    (@AtorynBot Telegram webhook & views)
 *  - cron/pipelines.ts                       (15-min flash & 00:05 UTC daily jobs)
 *  - institutionalQuantApi.ts                (On-chain hybrid, derivatives, D1 reports/labs)
 *  - forecastQuantEdge.ts & aiQuantAgent.ts  (FRED, Deribit, D1 ledger, Workers AI)
 */

import { syncBinancePortfolio } from './binancePrivate';
import {
  fetchLiveDeribitOptionsSurface,
  fetchLiveFredMacroSeries,
  fetchLiveVietnamP2PQuote,
  selectVietnamRate,
  fetchLiveWalkForwardBrierAudit,
  syncAndVerifyForecastLedger,
  type WalkForwardBrierAudit,
} from './forecastQuantEdge';
import { handleAiChatRequest, WORKERS_AI_MODEL_TIERS } from './aiQuantAgent';
import { withTimeout } from './ai/resilientChat';
import {
  buildCustomAlertTelegramHtml,
  createCustomAlert,
  deleteCustomAlert,
  isValidCustomMetricKey,
  isValidCustomOperator,
  listCustomAlerts,
  resolveMetricValueFromSsot,
  toggleCustomAlert,
  type CustomAlertRule,
  type CustomAlertSsotSnapshot,
} from './cron/alerts';
import {
  buildComboPresetConditions,
  COMBO_ALERT_PRESETS,
  createComboAlert,
  deleteComboAlert,
  listComboAlerts,
  toggleComboAlert,
  validateComboConditions,
} from './cron/comboAlerts';
import {
  fetchCrossExchangeConsistency,
  handleDataHealthEndpoint,
  handleExperimentsEndpoint,
  handleHistoricalCandlesEndpoint,
  handleHybridOnchainEndpoint,
  handleInstitutionalDerivativesEndpoint,
  handleReportsEndpoint,
  handleTelemetryHistoryEndpoint,
} from './institutionalQuantApi';
import {
  readD1EdgeCache,
  readD1PitFeatureSnapshots,
  serveJsonWithSWR,
  writeD1EdgeCache,
} from './core/edgeCache';
import {
  checkEdgeRateLimit,
  getClientIp,
  getCorsHeaders,
  isAuthorizedAdminRequest,
} from './core/security';
import {
  COINTIME_BQ_T0_KEY,
  getOrRefreshCointimeUtxo,
  validateBigQueryT0Payload,
} from './services/cointimeUtxoService';
import {
  accumulateEtfHistoryInD1,
  fetchLiveUsSpotEtfFlows,
} from './services/etfFlowsService';
import {
  fetchWatchOnlyAddressStats,
  validateBitcoinWatchAddress,
} from './services/coldWalletService';
import {
  anchorAndPersistOtsMerkleRoot,
  base64ToBytes,
  readOtsAnchor,
  upgradeOtsAnchorRecord,
  type OtsAnchorRecord,
} from './services/otsAnchorService';
import { fetchLiveStablecoinLiquidity } from './services/stablecoinLiquidityService';
import { fetchDeribitStrikeWalls } from './services/deribitOptions';
import { computeUrpdLiteDistribution } from '../../src/domain/quant/urpdLiteEngine';
import {
  classifyLynAldenCarryRegime,
  resolveFedNetLiquidity,
  type MacroMetricValue,
} from './services/fredMacroService';
import { fetchInstitutionalOnchainFlows } from './services/onchainFlowsService';
import {
  computeLiveTrackRecord,
  type DailyCloseInput,
  type ShockEventInput,
} from './services/liveTrackRecordService';
import type {
  EdgeForecastLedgerEntry,
  ForecastEventsPayload,
  QuantileBand,
} from './services/forecastLedgerService';
import {
  fetchLiveDerivativesMicrostructureSnapshot,
  fetchLiveMempoolNetworkSnapshot,
} from './services/networkMicrostructureService';
import type {
  AlertSubscriberRow,
  DailyMetricRow,
  DcaFrequency,
  Env,
  ExperienceMode,
  Locale,
  MacroShockRow,
  SpotTransactionRow,
  UserProfileRow,
} from './core/types';
import {
  BITCOIN_GENESIS_EPOCH,
  buildEdgeQuantSnapshot,
  calculatePowerLawFairValue,
  getDaysSinceGenesis,
  getLiveMarketSnapshot,
  getMonotonic200WMA,
} from './services/marketSnapshot';
import { CANONICAL_KEY, parseCanonical, currentStrategy, gateFields } from '../../src/domain/quant/canonicalSnapshot';
import {
  convertThunderFeedBriefToCatalysts, evaluateBtcCatalystAxes, clusterCatalystNewsItems, handleNewsFeedRequest,
  NEWS_CACHE_KEY,
  THUNDERFEED_BRIDGE_CACHE_KEY,
  type InstitutionalNewsItem,
} from './services/newsFeed';
import {
  collectOgCardSnapshot,
  renderOgCardSvg,
} from './services/ogCardService';
import {
  getHomeKeyboard,
  handleTelegramWebhook,
  isValidTelegramSubscriberChatId,
  registerTelegramCommands,
  sendTelegramMessage,
} from './telegram/botService';
import { runTelegramQuantAiQuestion } from './aiQuantAgent';
import { loadEdgeTelegramState } from './telegram/edgeStateReader';
import { issueTelegramLinkToken, verifyTelegramChatOwnerToken } from './telegram/chatAuthToken';
import { verifyTelegramWebAppInitData } from './telegram/webappAuth';
import {
  deleteLastSpotTransaction,
  deleteUserWatchWallet,
  ensureSubscriberDefaults,
  getAlertSubscription,
  getPortfolioSummary,
  getReferralCount,
  getUserProfile,
  listUserWatchWallets,
  logSpotSellTransaction,
  logSpotTransaction,
  logSpotTransactionsBatch,
  scrubLegacyBinanceKeys,
  setUserDcaFrequency,
  setUserLang,
  setUserMode,
  setUserPersona,
  setUserQuietHours,
  updateUserBudget,
  upsertAlertSubscription,
  upsertUserWatchWallet,
} from './telegram/userRepo';
import {
  dispatchNews, handle15MinCron, handleMaintenance, scheduledTask,
  handleDaily0000IntegrityAuditCron,
  handleDaily0005Cron,
  handleV4HourlyCron,
} from './cron/pipelines';
import { readLatestAtorynV4Market, upsertMarkovParamsV4 } from './services/atorynV4MarketService';
import { validateMarkovParamsV4 } from './quant/markovV4';
import {
  LAYER1_AUDIT_CACHE_KEY,
  runAndPersistDataIntegrityAudit,
  type Layer1DataIntegrityReport,
} from './services/dataIntegrityAuditService';

// Public exports preserved for test parity and external imports
export {
  BITCOIN_GENESIS_EPOCH,
  calculatePowerLawFairValue,
  getCorsHeaders,
  getDaysSinceGenesis,
  getMonotonic200WMA,
  registerTelegramCommands,
};
export type {
  AlertSubscriberRow,
  DailyMetricRow,
  Env,
  Locale,
  MacroShockRow,
  SpotTransactionRow,
  UserProfileRow,
};

const BINANCE_READONLY_PROXY_WHITELIST = new Set([
  '/api/v3/account',
  '/api/v3/time',
  '/sapi/v1/capital/config/getall',
  '/sapi/v1/asset/getUserAsset',
  '/sapi/v1/simple-earn/flexible/position',
  '/sapi/v1/simple-earn/locked/position',
  '/sapi/v1/asset/get-funding-asset',
  '/api/v3/myTrades',
  '/api/v3/openOrders',
]);

const BINANCE_READONLY_POST_WHITELIST = new Set([
  '/sapi/v1/asset/getUserAsset',
  '/sapi/v1/asset/get-funding-asset',
]);

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const corsHeaders = getCorsHeaders(request);

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    const isAdminReq = isAuthorizedAdminRequest(request, url, env);
    // Prevent unauthenticated ?nocache=1 cache-busting DoS amplification
    const bypassSwr =
      env.ENVIRONMENT === 'test' || (url.searchParams.get('nocache') === '1' && isAdminReq);

    // 1. Live Terminal State (D1 SWR <150ms + live D1 historical metrics & macro shocks)
    if (url.pathname === '/api/v1/mcp' && (request.method === 'GET' || request.method === 'POST')) {
      const { handleMcpJsonRpcRequest } = await import('./services/mcpServerService');
      return handleMcpJsonRpcRequest(request, env, corsHeaders);
    }
    if (url.pathname === '/api/v1/canonical' && request.method === 'GET') {
      const { CANONICAL_KEY, parseCanonical } = await import('../../src/domain/quant/canonicalSnapshot');
      const row = await readD1EdgeCache(env.DB, CANONICAL_KEY);
      const snapshot = parseCanonical(row?.data);
      return Response.json(snapshot, { status: snapshot ? 200 : 503,
        headers: { ...corsHeaders, 'Cache-Control': snapshot ? 'public, max-age=30' : 'no-store' } });
    }
    if (url.pathname === '/api/v1/public/snapshot' && request.method === 'GET') {
      const { handlePublicSnapshotEndpoint } = await import('./services/mcpServerService');
      const slim = url.searchParams.get('slim') === '1';
      return handlePublicSnapshotEndpoint(env, corsHeaders, { slim });
    }
    if (url.pathname === '/api/v1/calibration/model-card' && request.method === 'GET') {
      const { CALIBRATION_MODEL_CARD, buildCalibratedRwAciCone90d } = await import('./services/calibrationService');
      const { CANONICAL_KEY, parseCanonical } = await import('../../src/domain/quant/canonicalSnapshot');
      const [canonRow, derivRow] = await Promise.all([
        readD1EdgeCache(env.DB, CANONICAL_KEY).catch(() => null),
        readD1EdgeCache<any>(env.DB, 'inst_derivatives_v1').catch(() => null),
      ]);
      const canon = parseCanonical(canonRow?.data);
      const spotUsd = canon?.spot?.value ?? derivRow?.data?.spot_price_usd ?? null;
      const volPct = derivRow?.data?.options_surface?.atm_iv_pct ?? null;
      const calibrated_cone_90d = buildCalibratedRwAciCone90d(spotUsd, volPct);
      return Response.json(
        { ...CALIBRATION_MODEL_CARD, calibrated_cone_90d },
        { headers: { ...corsHeaders, 'Cache-Control': 'public, max-age=300' } }
      );
    }
    if (url.pathname === '/api/v1/news/event-study' && request.method === 'GET') {
      const { readNewsEventStudySummary } = await import('./services/newsEventStudyService');
      const summary = await readNewsEventStudySummary(env);
      return Response.json(summary, {
        headers: { ...corsHeaders, 'Cache-Control': 'public, max-age=180' },
      });
    }
    if (url.pathname === '/api/v1/watchdog/status' && request.method === 'GET') {
      const { readWatchdogStatusSummary } = await import('./cron/watchdogAlert');
      const summary = await readWatchdogStatusSummary(env);
      return Response.json(summary, {
        headers: { ...corsHeaders, 'Cache-Control': 'public, max-age=60' },
      });
    }
    if (url.pathname === '/api/v1/brief' && request.method === 'GET') {
      const { handleBtcBriefEndpoint } = await import('./services/mcpServerService');
      return handleBtcBriefEndpoint(request, env, corsHeaders);
    }
    if (url.pathname === '/api/v1/macro-bridge' && request.method === 'GET') {
      const bridge = await readD1EdgeCache<any>(env.DB, THUNDERFEED_BRIDGE_CACHE_KEY).catch(() => null);
      return new Response(
        JSON.stringify(
          bridge?.data ?? {
            status: 'warming',
            source: 'https://thunderfeed.thunderkill016.workers.dev',
          }
        ),
        { headers: { ...corsHeaders, 'Cache-Control': 'public, max-age=120' } }
      );
    }
    if (url.pathname === '/llms.txt' && request.method === 'GET') {
      const { renderBtcLlmsTxt } = await import('./services/mcpServerService');
      return new Response(renderBtcLlmsTxt(), {
        headers: {
          ...corsHeaders,
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
        },
      });
    }
    if (url.pathname === '/rss.xml' && request.method === 'GET') {
      const { renderBtcRssXml } = await import('./services/mcpServerService');
      const { normalizeInstitutionalNewsList } = await import('./services/newsFeed');
      const cachedNews = await readD1EdgeCache<InstitutionalNewsItem[]>(env.DB, NEWS_CACHE_KEY).catch(() => null);
      const cleanNews = normalizeInstitutionalNewsList(Array.isArray(cachedNews?.data) ? cachedNews.data : []);
      return new Response(renderBtcRssXml(cleanNews), {
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/rss+xml; charset=utf-8',
          'Cache-Control': 'public, max-age=180',
        },
      });
    }
    if (url.pathname === '/api/terminal-state' && request.method === 'GET') {
      try {
        const coreRes = await serveJsonWithSWR({
          db: env.DB,
          ctx,
          cacheKey: 'terminal_state_v4',
          freshTtlMs: 90_000,
          maxStaleMs: 6 * 3600_000,
          bypassCache: bypassSwr,
          corsHeaders,
          browserCacheMaxAgeSec: 45,
          shouldCache: (data) => Boolean(data?.live?.price > 1000 && data?.hasRealDailyKlines !== false),
          producer: async () => {
            const live = await getLiveMarketSnapshot();
            const [cointime, cachedMacro, cachedEtf] = await Promise.all([
              env.ENVIRONMENT !== 'test'
                ? getOrRefreshCointimeUtxo({ db: env.DB, spotPriceUsd: live.price }).catch(() => null)
                : Promise.resolve(null),
              readD1EdgeCache<{
                fred?: {
                  usM2YoYPct?: number;
                  dxy30dChangePct?: number;
                  usdtP2pVnd?: number | null;
                  fedNetLiquidity4wRocPct?: number | null;
                  vixIndex?: number | null;
                  yieldCurve10y2yBps?: number | null;
                };
              }>(
                env.DB,
                'macro_live_v9'
              ).catch(() => null),
              readD1EdgeCache<EtfGatePayload>(
                env.DB,
                'etf_flows_live_v4'
              ).catch(() => null),
            ]);
            const ssotUsdtP2p = cachedMacro?.data?.fred?.usdtP2pVnd;
            const { rate: unifiedP2pUsdtVnd, source: p2pSource } = selectVietnamRate(ssotUsdtP2p, {
              rate: live.p2pUsdtVnd, source: live.p2pSource,
            });
            const unifiedP2pPremiumPct = Number(
              (((unifiedP2pUsdtVnd - live.officialUsdVnd) / Math.max(1, live.officialUsdVnd)) * 100).toFixed(2)
            );
            const snap = buildEdgeQuantSnapshot(live, false, {
              trueMarketMeanUsd: cointime?.trueMarketMeanUtxoUsd,
              sthRealizedPriceUsd: cointime?.sthRealizedPriceUtxoUsd,
              realizedPriceUtxoUsd: cointime?.realizedPriceUtxoUsd,
              m2MomentumYoYPct: cachedMacro?.data?.fred?.usM2YoYPct ?? null,
              dxyChangePct: cachedMacro?.data?.fred?.dxy30dChangePct ?? null,
              etfNetFlow7dUsdM: etfGateObservation(cachedEtf?.data).flow7d,
            });
            const canonical = parseCanonical((await readD1EdgeCache(env.DB, CANONICAL_KEY))?.data);
            const strategy = currentStrategy(canonical);
            return {
              updatedAt: live.timestamp,
              hasRealDailyKlines: live.dailyCloses.filter((c) => Number.isFinite(c) && c > 0).length >= 30,
              live: {
                timestamp: live.timestamp,
                price: live.price,
                priceVnd: Math.round(live.price * unifiedP2pUsdtVnd),
                p2pUsdtVnd: unifiedP2pUsdtVnd,
                p2pSource,
                officialUsdVnd: live.officialUsdVnd,
                p2pPremiumPercent: unifiedP2pPremiumPct,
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
                daysSinceGenesis: Math.floor(snap.daysSince),
                powerLawFairValue: snap.fairValue,
                sma200d: snap.sma200d,
                geom200d: snap.geom200d,
                sma200w: snap.sma200w,
                rsi14: snap.rsi14,
                rsi14w: snap.rsi14w,
                ahr999: snap.ahr999,
                legacyAhr999: snap.legacyAhr999,
                modAhr999: snap.modAhr999,
                mayerMultiple: snap.mayer,
                confluenceScore: snap.conf.score,
                confluenceScoreExact: snap.conf.scoreExact,
                ...gateFields(canonical),
                isBearTrapActive: false,
                realizedPrice: snap.realizedPrice,
                trueMarketMean: snap.trueMarketMean,
                sth155dVwap: snap.sth155dVwap,
                mvrv: snap.mvrv,
                avivRatio: snap.avivRatio,
                realizedVolPct: snap.realizedVolPct,
                institutional: {...snap.institutional, ...strategy?.desk},
              },
            };
          },
        });
        const corePayload = (await coreRes.json()) as Record<string, unknown>;
        const [latest, historical, shocks] = await Promise.all([
          readD1EdgeCache(env.DB, CANONICAL_KEY),
          env.DB.prepare('SELECT * FROM daily_metrics ORDER BY date DESC LIMIT 365')
            .all<DailyMetricRow>()
            .catch(() => ({ results: [] as DailyMetricRow[] })),
          env.DB.prepare('SELECT * FROM macro_shock_events ORDER BY timestamp DESC LIMIT 10')
            .all<MacroShockRow>()
            .catch(() => ({ results: [] as MacroShockRow[] })),
        ]);
        const snapshot = parseCanonical(latest?.data);
        const quant = corePayload.quant as Record<string,any> | undefined;
        const published = currentStrategy(snapshot);
        const investor = snapshot?.lenses?.leading.investorBehaviour;
        if (quant) corePayload.quant = {...quant, ...gateFields(snapshot),
          ...(snapshot ? {mvrv:investor?.primary.observation?.value ?? null,
            mvrv_as_of:investor?.primary.observation?.asOf ?? null,
            nupl:investor?.referenceOnly.observation?.value ?? null,avivRatio:snapshot.market?.aviv ?? null} : {}),
          institutional:{...quant.institutional,...published?.desk,
            dataProvenance:{...quant.institutional?.dataProvenance,regime_is_fallback:published?.regimeFallback ?? true}}};
        if (snapshot?.market && corePayload.live) {
          const live = corePayload.live as Record<string,any>;
          const fx = snapshot.lenses?.standalone.vietnamCrossAsset.observation;
          corePayload.live = {...live, openInterestUsd:snapshot.market.oiUsd, tracked_venues_names:snapshot.market.venues,
            coinbase_premium_pct:snapshot.market.premiumPct,coinbase_premium_as_of:snapshot.market.premiumAt,
            fearGreed:snapshot.market.fearGreed, p2pUsdtVnd:fx?.value ?? null, p2pSource:fx?.source ?? null,
            priceVnd:fx && Number.isFinite(live.price) ? Math.round(live.price*fx.value) : null};
        }
        return new Response(
          JSON.stringify({
            ...corePayload,
            historicalMetrics: historical.results || [],
            recentShocks: shocks.results || [],
          }),
          {
            headers: {
              ...corsHeaders,
              'X-Cache-Status': coreRes.headers.get('X-Cache-Status') || 'LIVE',
            },
          }
        );
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: corsHeaders,
        });
      }
    }

    // 2. Telegram Webhook, Mini App Auto-Auth, Portfolio Sync & Admin Setup
    if (url.pathname === '/api/telegram-webhook' && request.method === 'POST') {
      return handleTelegramWebhook(request, env);
    }
    if (url.pathname === '/api/telegram/webapp-auth' && request.method === 'POST') {
      const ip = getClientIp(request);
      const rl = await checkEdgeRateLimit(env.DB, env, `tma_auth:${ip}`, 20, 10 * 60_000, {
        failClosed: true,
      });
      if (!rl.allowed) {
        return new Response(
          JSON.stringify({
            error: rl.unavailable ? 'Rate limiter unavailable.' : 'Too many auth attempts.',
          }),
          { status: rl.unavailable ? 503 : 429, headers: corsHeaders }
        );
      }
      const body = (await request.json().catch(() => null)) as { initData?: string } | null;
      const auth = await verifyTelegramWebAppInitData(
        String(body?.initData || ''),
        env.TELEGRAM_BOT_TOKEN
      );
      if (!auth.ok) {
        return new Response(JSON.stringify({ ok: false, error: auth.error }), {
          status: 401,
          headers: corsHeaders,
        });
      }
      await ensureSubscriberDefaults(env, auth.chatId);
      const [linkToken, profile, subscription, termCached, watchWallets, referralCount] =
        await Promise.all([
          issueTelegramLinkToken(env.DB, auth.chatId),
          getUserProfile(env, auth.chatId),
          getAlertSubscription(env, auth.chatId),
          readD1EdgeCache<{ live?: { price?: number } }>(env.DB, 'terminal_state_v4').catch(() => null),
          listUserWatchWallets(env, auth.chatId),
          getReferralCount(env, auth.chatId),
        ]);
      const spotUsd =
        typeof termCached?.data?.live?.price === 'number' && termCached.data.live.price > 100
          ? termCached.data.live.price
          : 0;
      const portfolio = await getPortfolioSummary(env, auth.chatId, spotUsd || 1);
      return new Response(
        JSON.stringify({
          ok: true,
          chatId: auth.chatId,
          linkToken,
          user: auth.user,
          profile,
          subscription,
          spotUsd,
          portfolio,
          watchWalletsCount: watchWallets.length,
          referralCount,
        }),
        { headers: corsHeaders }
      );
    }
    if (url.pathname === '/api/telegram/portfolio' && request.method === 'GET') {
      const chatId = String(url.searchParams.get('chatId') || '').trim();
      if (!isValidTelegramSubscriberChatId(chatId)) {
        return new Response(JSON.stringify({ error: 'Numeric Telegram Chat ID is required.' }), {
          status: 400,
          headers: corsHeaders,
        });
      }
      if (!(isAdminReq || (await verifyTelegramChatOwnerToken(env.DB, request, chatId)))) {
        return new Response(
          JSON.stringify({ error: 'Unauthorized: valid X-Telegram-Link-Token is required.' }),
          { status: 401, headers: corsHeaders }
        );
      }
      const [termCached, watchWallets, referralCount] = await Promise.all([
        readD1EdgeCache<{ live?: { price?: number } }>(env.DB, 'terminal_state_v4').catch(() => null),
        listUserWatchWallets(env, chatId),
        getReferralCount(env, chatId),
      ]);
      const spotUsd =
        typeof termCached?.data?.live?.price === 'number' && termCached.data.live.price > 100
          ? termCached.data.live.price
          : 0;
      const portfolio = await getPortfolioSummary(env, chatId, spotUsd || 1);
      return new Response(
        JSON.stringify({ ok: true, chatId, spotUsd, portfolio, watchWallets, referralCount }),
        { headers: corsHeaders }
      );
    }
    if (url.pathname === '/api/admin/ingest-onchain-t0' && request.method === 'POST') {
      if (!isAdminReq) {
        return new Response(JSON.stringify({ error: 'Unauthorized: X-Admin-Secret required' }), {
          status: 401,
          headers: corsHeaders,
        });
      }
      let rawBody: unknown = null;
      try {
        rawBody = await request.json();
      } catch {
        return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
          status: 400,
          headers: corsHeaders,
        });
      }
      const validated = validateBigQueryT0Payload(rawBody);
      if (!validated) {
        return new Response(JSON.stringify({ error: 'Payload failed BigQuery T-0 schema validation' }), {
          status: 400,
          headers: corsHeaders,
        });
      }
      await writeD1EdgeCache(env.DB, COINTIME_BQ_T0_KEY, validated);
      return new Response(JSON.stringify({ ok: true, key: COINTIME_BQ_T0_KEY, record: validated }), {
        status: 200,
        headers: corsHeaders,
      });
    }
    if (url.pathname === '/api/admin/sync-telegram-webhook' && request.method === 'POST') {
      if (!isAdminReq) {
        return new Response(JSON.stringify({ error: 'Unauthorized: X-Admin-Secret required' }), {
          status: 401,
          headers: corsHeaders,
        });
      }
      const token = env.TELEGRAM_BOT_TOKEN?.trim();
      const secret = env.TELEGRAM_WEBHOOK_SECRET?.trim();
      if (!token || !secret) {
        return new Response(
          JSON.stringify({ error: 'TELEGRAM_BOT_TOKEN or TELEGRAM_WEBHOOK_SECRET missing.' }),
          { status: 500, headers: corsHeaders }
        );
      }
      const allowedUpdates = ['message', 'callback_query', 'inline_query'];
      const tgRes = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: 'https://btc-macro-edge-worker.thunderkill016.workers.dev/api/telegram-webhook',
          secret_token: secret,
          allowed_updates: allowedUpdates,
        }),
      });
      const tgJson = (await tgRes.json().catch(() => ({ ok: false }))) as { ok?: boolean };
      return new Response(
        JSON.stringify({ ok: Boolean(tgJson?.ok), allowed_updates: allowedUpdates }),
        { status: tgJson?.ok ? 200 : 502, headers: corsHeaders }
      );
    }
    if (url.pathname === '/api/telegram/spot-tx' && request.method === 'POST') {
      const body = (await request.json().catch(() => null)) as {
        chatId?: string;
        action?: string;
        usdAmount?: number;
        btcPrice?: number;
      } | null;
      const chatId = String(body?.chatId || '').trim();
      if (!isValidTelegramSubscriberChatId(chatId)) {
        return new Response(JSON.stringify({ error: 'Numeric Telegram Chat ID is required.' }), {
          status: 400,
          headers: corsHeaders,
        });
      }
      if (!(isAdminReq || (await verifyTelegramChatOwnerToken(env.DB, request, chatId)))) {
        return new Response(
          JSON.stringify({ error: 'Unauthorized: valid X-Telegram-Link-Token is required.' }),
          { status: 401, headers: corsHeaders }
        );
      }
      const action = String(body?.action || '').toLowerCase();
      const termCached = await readD1EdgeCache<{ live?: { price?: number } }>(
        env.DB,
        'terminal_state_v4'
      ).catch(() => null);
      const cachedSpot =
        typeof termCached?.data?.live?.price === 'number' && termCached.data.live.price > 100
          ? termCached.data.live.price
          : 0;
      const btcPrice =
        typeof body?.btcPrice === 'number' && Number.isFinite(body.btcPrice) && body.btcPrice > 100
          ? body.btcPrice
          : cachedSpot;

      if (action === 'undo') {
        const removed = await deleteLastSpotTransaction(env, chatId);
        const portfolio = await getPortfolioSummary(env, chatId, cachedSpot || 1);
        return new Response(
          JSON.stringify({ ok: true, action: 'undo', removed: Boolean(removed), spotUsd: cachedSpot, portfolio }),
          { headers: corsHeaders }
        );
      }
      const usdAmount = Number(body?.usdAmount);
      if (
        (action !== 'buy' && action !== 'sell') ||
        !Number.isFinite(usdAmount) ||
        usdAmount < 1 ||
        usdAmount > 10_000_000 ||
        !Number.isFinite(btcPrice) ||
        btcPrice <= 100
      ) {
        return new Response(
          JSON.stringify({ error: 'Invalid action, usdAmount (1..10,000,000), or btcPrice.' }),
          { status: 400, headers: corsHeaders }
        );
      }
      if (action === 'buy') {
        const tx = await logSpotTransaction(env, chatId, usdAmount, btcPrice);
        const portfolio = await getPortfolioSummary(env, chatId, cachedSpot || btcPrice);
        return new Response(
          JSON.stringify({ ok: true, action: 'buy', tx, spotUsd: cachedSpot || btcPrice, portfolio }),
          { headers: corsHeaders }
        );
      }
      const sellRes = await logSpotSellTransaction(env, chatId, usdAmount, btcPrice);
      const portfolio = await getPortfolioSummary(env, chatId, cachedSpot || btcPrice);
      return new Response(
        JSON.stringify({ ok: true, action: 'sell', tx: sellRes, spotUsd: cachedSpot || btcPrice, portfolio }),
        { headers: corsHeaders }
      );
    }
    if (url.pathname === '/api/telegram/watch-wallet' && request.method === 'POST') {
      const ip = getClientIp(request);
      const rl = await checkEdgeRateLimit(env.DB, env, `watch_wallet:${ip}`, 15, 10 * 60_000, { failClosed: true });
      if (!rl.allowed) {
        return new Response(
          JSON.stringify({ error: rl.unavailable ? 'Rate limiter unavailable — please retry shortly.' : 'Too many watch-wallet requests. Please wait a moment.' }),
          { status: rl.unavailable ? 503 : 429, headers: corsHeaders }
        );
      }
      const body = (await request.json().catch(() => null)) as {
        chatId?: string;
        action?: string;
        address?: string;
        label?: string;
        target?: string;
      } | null;
      const chatId = String(body?.chatId || '').trim();
      if (!isValidTelegramSubscriberChatId(chatId)) {
        return new Response(JSON.stringify({ error: 'Numeric Telegram Chat ID is required.' }), {
          status: 400,
          headers: corsHeaders,
        });
      }
      if (!(isAdminReq || (await verifyTelegramChatOwnerToken(env.DB, request, chatId)))) {
        return new Response(
          JSON.stringify({ error: 'Unauthorized: valid X-Telegram-Link-Token is required.' }),
          { status: 401, headers: corsHeaders }
        );
      }
      const action = String(body?.action || '').toLowerCase();
      if (action === 'delete') {
        const target = String(body?.target || body?.address || '').trim();
        const deleted = await deleteUserWatchWallet(env, chatId, target);
        const watchWallets = await listUserWatchWallets(env, chatId);
        return new Response(
          JSON.stringify({ ok: true, deleted, watchWallets }),
          { headers: corsHeaders }
        );
      }
      if (action !== 'add') {
        return new Response(JSON.stringify({ error: 'Invalid action (expected add or delete).' }), {
          status: 400,
          headers: corsHeaders,
        });
      }
      const validation = validateBitcoinWatchAddress(String(body?.address || ''));
      if (!validation.valid) {
        return new Response(
          JSON.stringify({ error: validation.reason || 'Invalid Bitcoin address.', kind: validation.kind }),
          { status: 400, headers: corsHeaders }
        );
      }
      let confirmedSats = 0;
      let utxoCount = 0;
      let syncWarning = false;
      try {
        const snap = await fetchWatchOnlyAddressStats(validation.normalized);
        confirmedSats = snap.confirmedSats;
        utxoCount = snap.utxoCount;
      } catch {
        syncWarning = true;
      }
      const saved = await upsertUserWatchWallet(
        env,
        chatId,
        validation.normalized,
        String(body?.label || 'Cold Vault'),
        confirmedSats,
        utxoCount
      );
      if (!saved.saved) {
        return new Response(
          JSON.stringify({ error: 'Tối đa 5 địa chỉ ví lạnh cho mỗi Chat ID.' }),
          { status: 400, headers: corsHeaders }
        );
      }
      const watchWallets = await listUserWatchWallets(env, chatId);
      return new Response(
        JSON.stringify({ ok: true, watchWallets, syncWarning }),
        { headers: corsHeaders }
      );
    }
    if (url.pathname === '/api/telegram/spot-tx-batch' && request.method === 'POST') {
      const ip = getClientIp(request);
      const rl = await checkEdgeRateLimit(env.DB, env, `spot_tx_batch:${ip}`, 10, 10 * 60_000, { failClosed: true });
      if (!rl.allowed) {
        return new Response(
          JSON.stringify({ error: rl.unavailable ? 'Rate limiter unavailable — please retry shortly.' : 'Too many batch import requests. Please wait a moment.' }),
          { status: rl.unavailable ? 503 : 429, headers: corsHeaders }
        );
      }
      const body = (await request.json().catch(() => null)) as {
        chatId?: string;
        rows?: Array<{ side?: string; usdAmount?: unknown; btcPrice?: unknown; createdAt?: unknown }>;
      } | null;
      const chatId = String(body?.chatId || '').trim();
      if (!isValidTelegramSubscriberChatId(chatId)) {
        return new Response(JSON.stringify({ error: 'Numeric Telegram Chat ID is required.' }), {
          status: 400,
          headers: corsHeaders,
        });
      }
      if (!(isAdminReq || (await verifyTelegramChatOwnerToken(env.DB, request, chatId)))) {
        return new Response(
          JSON.stringify({ error: 'Unauthorized: valid X-Telegram-Link-Token is required.' }),
          { status: 401, headers: corsHeaders }
        );
      }
      if (!Array.isArray(body?.rows) || body.rows.length === 0 || body.rows.length > 100) {
        return new Response(
          JSON.stringify({ error: 'rows must be an array of 1..100 Spot transactions.' }),
          { status: 400, headers: corsHeaders }
        );
      }
      const sanitized: Array<{ side: 'BUY' | 'SELL'; usdAmount: number; btcPrice: number; createdAt?: number }> = [];
      for (const item of body.rows) {
        const sideRaw = String(item?.side || '').trim().toUpperCase();
        if (sideRaw !== 'BUY' && sideRaw !== 'SELL') {
          return new Response(JSON.stringify({ error: 'Each row side must be BUY or SELL.' }), {
            status: 400,
            headers: corsHeaders,
          });
        }
        const usdAmount = Number(item?.usdAmount);
        const btcPrice = Number(item?.btcPrice);
        if (
          !Number.isFinite(usdAmount) ||
          usdAmount < 1 ||
          usdAmount > 10_000_000 ||
          !Number.isFinite(btcPrice) ||
          btcPrice <= 100 ||
          btcPrice > 10_000_000
        ) {
          return new Response(JSON.stringify({ error: 'Invalid usdAmount or btcPrice in batch rows.' }), {
            status: 400,
            headers: corsHeaders,
          });
        }
        const ts = item?.createdAt != null ? Number(item.createdAt) : undefined;
        sanitized.push({
          side: sideRaw,
          usdAmount,
          btcPrice,
          ...(ts != null && Number.isFinite(ts) ? { createdAt: ts } : {}),
        });
      }
      const { inserted } = await logSpotTransactionsBatch(env, chatId, sanitized);
      const termCached = await readD1EdgeCache<{ live?: { price?: number } }>(
        env.DB,
        'terminal_state_v4'
      ).catch(() => null);
      const cachedSpot =
        typeof termCached?.data?.live?.price === 'number' && termCached.data.live.price > 100
          ? termCached.data.live.price
          : sanitized[sanitized.length - 1].btcPrice;
      const portfolio = await getPortfolioSummary(env, chatId, cachedSpot);
      return new Response(
        JSON.stringify({ ok: true, inserted, spotUsd: cachedSpot, portfolio }),
        { headers: corsHeaders }
      );
    }
    if (url.pathname === '/api/telegram/preferences' && request.method === 'POST') {
      const body = (await request.json().catch(() => null)) as {
        chatId?: string;
        persona?: 'spot' | 'trader' | 'hybrid';
        mode?: 'simple' | 'pro';
        lang?: 'vi' | 'en';
        monthlyBudget?: number;
        dcaFrequency?: 'daily' | 'weekly' | 'monthly';
        quietHoursOn?: boolean;
        maxMempoolFee?: number;
        alertLimitTier?: boolean;
        alertBearTrap?: boolean;
        alertDailyBriefing?: boolean;
        alertFeeSniper?: boolean;
        alertCycleExit?: boolean;
        alertBreakingNews?: boolean;
        alertMacroCalendar?: boolean;
      } | null;
      const chatId = String(body?.chatId || '').trim();
      if (!isValidTelegramSubscriberChatId(chatId)) {
        return new Response(JSON.stringify({ error: 'Numeric Telegram Chat ID is required.' }), {
          status: 400,
          headers: corsHeaders,
        });
      }
      if (!(isAdminReq || (await verifyTelegramChatOwnerToken(env.DB, request, chatId)))) {
        return new Response(
          JSON.stringify({ error: 'Unauthorized: valid X-Telegram-Link-Token is required.' }),
          { status: 401, headers: corsHeaders }
        );
      }
      if (body?.persona === 'spot' || body?.persona === 'trader' || body?.persona === 'hybrid') {
        await setUserPersona(env, chatId, body.persona);
      }
      if (body?.mode === 'simple' || body?.mode === 'pro') {
        await setUserMode(env, chatId, body.mode);
      }
      if (body?.lang === 'vi' || body?.lang === 'en') {
        await setUserLang(env, chatId, body.lang);
      }
      if (typeof body?.monthlyBudget === 'number' && Number.isFinite(body.monthlyBudget) && body.monthlyBudget >= 10) {
        await updateUserBudget(env, chatId, body.monthlyBudget);
      }
      if (
        body?.dcaFrequency === 'daily' ||
        body?.dcaFrequency === 'weekly' ||
        body?.dcaFrequency === 'monthly'
      ) {
        await setUserDcaFrequency(env, chatId, body.dcaFrequency);
      }
      if (typeof body?.quietHoursOn === 'boolean') {
        await setUserQuietHours(env, chatId, body.quietHoursOn ? 16 : null, body.quietHoursOn ? 0 : null);
      }
      const subscription = await upsertAlertSubscription(env, chatId, {
        ...(typeof body?.maxMempoolFee === 'number' ? { maxMempoolFee: body.maxMempoolFee } : {}),
        ...(typeof body?.alertLimitTier === 'boolean' ? { alertLimitTier: body.alertLimitTier } : {}),
        ...(typeof body?.alertBearTrap === 'boolean' ? { alertBearTrap: body.alertBearTrap } : {}),
        ...(typeof body?.alertDailyBriefing === 'boolean' ? { alertDailyBriefing: body.alertDailyBriefing } : {}),
        ...(typeof body?.alertFeeSniper === 'boolean' ? { alertFeeSniper: body.alertFeeSniper } : {}),
        ...(typeof body?.alertCycleExit === 'boolean' ? { alertCycleExit: body.alertCycleExit } : {}),
        ...(typeof body?.alertBreakingNews === 'boolean' ? { alertBreakingNews: body.alertBreakingNews } : {}),
        ...(typeof body?.alertMacroCalendar === 'boolean' ? { alertMacroCalendar: body.alertMacroCalendar } : {}),
      });
      const profile = await getUserProfile(env, chatId);
      return new Response(
        JSON.stringify({ ok: true, chatId, profile, subscription }),
        { headers: corsHeaders }
      );
    }
    if (url.pathname === '/api/telegram/ai-brief' && request.method === 'POST') {
      const body = (await request.json().catch(() => null)) as {
        chatId?: string;
        question?: string;
      } | null;
      const chatId = String(body?.chatId || '').trim();
      const question = String(body?.question || '').trim().slice(0, 600);
      if (!isValidTelegramSubscriberChatId(chatId) || !question) {
        return new Response(JSON.stringify({ error: 'Valid chatId and question are required.' }), {
          status: 400,
          headers: corsHeaders,
        });
      }
      if (!(isAdminReq || (await verifyTelegramChatOwnerToken(env.DB, request, chatId)))) {
        return new Response(
          JSON.stringify({ error: 'Unauthorized: valid X-Telegram-Link-Token is required.' }),
          { status: 401, headers: corsHeaders }
        );
      }
      const rl = await checkEdgeRateLimit(env.DB, env, `tg_ai:${chatId}`, 15, 10 * 60_000);
      if (!rl.allowed) {
        return new Response(
          JSON.stringify({ error: `Rate limit reached. Retry in ~${rl.retryAfterSec}s.` }),
          { status: 429, headers: corsHeaders }
        );
      }
      const profile = await getUserProfile(env, chatId);
      const lang: Locale = profile.lang === 'en' ? 'en' : 'vi';
      const mode: ExperienceMode = profile.mode === 'pro' ? 'pro' : 'simple';
      const state = await loadEdgeTelegramState(env, profile.monthly_budget || 500, profile.dca_frequency || 'monthly');
      const portfolio = await getPortfolioSummary(env, chatId, state.live.price).catch(() => null);
      const telemetry = {
        spotPrice: Math.round(state.live.price),
        priceChange24h: state.live.priceChange24h,
        confluenceScore: Number(state.snap.conf.scoreExact.toFixed(1)),
        zoneVi: state.snap.conf.zoneVi,
        zoneEn: state.snap.conf.zoneEn,
        mvrv: state.snap.mvrv,
        sma200w: Math.round(state.snap.sma200w),
        effectiveMultiplier: state.effectiveGate?.appliedMultiplier ?? null,
        userContext: {
          persona: profile.persona ?? 'spot',
          monthlyBudgetUsd: Math.round(profile.monthly_budget ?? 500),
          dcaFrequency: profile.dca_frequency ?? 'monthly',
          spotBtcHeld: portfolio ? Number(portfolio.totalBtc.toFixed(6)) : 0,
          avgCostBasisUsd: portfolio && portfolio.totalBtc > 0 ? Math.round(portfolio.avgCostBasis) : null,
          unrealizedPnlPct: portfolio && portfolio.totalBtc > 0 ? Number(portfolio.pnlPercent.toFixed(2)) : null,
        },
      };
      const aiRes = await runTelegramQuantAiQuestion(env.AI, question, lang, telemetry, mode, env.DB, !!state.effectiveGate?.isHardGateLocked);
      return new Response(
        JSON.stringify({ ok: true, reply: aiRes.text, model: aiRes.model }),
        { headers: corsHeaders }
      );
    }
    if (url.pathname === '/api/setup-telegram-commands') {
      if (!isAuthorizedAdminRequest(request, url, env)) {
        return new Response(JSON.stringify({ error: 'Unauthorized: X-Admin-Secret required' }), {
          status: 401,
          headers: corsHeaders,
        });
      }
      const ok = await registerTelegramCommands(env.TELEGRAM_BOT_TOKEN);
      return new Response(
        JSON.stringify({ success: ok, message: 'Telegram native command menu registered' }),
        { headers: corsHeaders }
      );
    }

    if (url.pathname === '/api/v1/news-status' && request.method === 'GET') {
      const [feed, study, bridge, archive, audit] = await Promise.all([
        readD1EdgeCache<InstitutionalNewsItem[]>(env.DB, NEWS_CACHE_KEY),
        readD1EdgeCache<{events:any[]}>(env.DB, 'news_event_study_24h_v1'),
        readD1EdgeCache<any>(env.DB, THUNDERFEED_BRIDGE_CACHE_KEY),
        dailyRisks(env.DB).catch(()=>[]),
        env.ATORYN?.fetch('https://audit.internal/api/wire-health',{signal:AbortSignal.timeout(1800)})
          .then(r=>r.ok?r.json<{reader:boolean}>():null).catch(()=>null)
      ]);
      return Response.json({
        version:1, archive, audit:!!audit, reader:audit?.reader===true, refreshed:feed?.updatedAt, thunderfeed:bridge?.updatedAt,
        count:feed?.data?.length ?? 0, observations:(study?.data?.events || []).slice(0,40),
        calendar: Array.isArray(bridge?.data?.economicCalendar)
          ? bridge.data.economicCalendar
              .filter((e: any) => !/bamlh0a0hym2|hy[_\s-]?oas/i.test(`${e?.id ?? ''} ${e?.title ?? ''}`))
              .slice(0, 25)
          : [],
        macro: (bridge?.data?.macro || []).filter((m:any)=>/VIX|DGS10|US10Y|DXY|DTWEXBGS|SP500|T10YIE|NFCI|DFII10/i.test(String(m.seriesCode || ''))).slice(0,10),
        markets: (bridge?.data?.instruments || []).filter((i:any)=> !/\bBTC\b/i.test(String(i.ticker || '')) && /DXY|S&P|NASDAQ|OIL|BRENT|WTI|XAU|GOLD/i.test(String(i.ticker || ''))).slice(0,12),
        fomcOdds: bridge?.data?.fomc_odds ?? null,
        creditStress: bridge?.data?.credit_stress
          ? {
              breakeven_10y: bridge.data.credit_stress.breakeven_10y ?? null,
              nfci: bridge.data.credit_stress.nfci ?? null,
              real_yield_10y: bridge.data.credit_stress.real_yield_10y ?? null,
            }
          : null,
      },{headers:{...corsHeaders,'Cache-Control':'public, max-age=60'}});
    }

    // 3. Curated Institutional Bitcoin, ETF, Fed/SEC & ThunderFeed Catalyst Wire
    if ((url.pathname === '/api/news' || url.pathname === '/api/v1/news') && request.method === 'GET') {
      return handleNewsFeedRequest(corsHeaders, env.DB, env.AI, url, env.THUNDERFEED);
    }

    // 4. Zero-Knowledge Binance Read-Only Portfolio Sync & Pre-Signed CORS Proxy
    if (url.pathname === '/api/binance/portfolio') {
      try {
        let clientKey = (request.headers.get('X-Binance-API-Key') || '').trim();
        let clientSecret = (request.headers.get('X-Binance-API-Secret') || '').trim();
        if (request.method === 'POST') {
          try {
            const body = (await request.json()) as any;
            if (typeof body?.apiKey === 'string' && body.apiKey.trim()) clientKey = body.apiKey.trim();
            if (typeof body?.apiSecret === 'string' && body.apiSecret.trim()) {
              clientSecret = body.apiSecret.trim();
            }
          } catch {}
        }

        const isAdmin = isAuthorizedAdminRequest(request, url, env);
        if (env.ENVIRONMENT === 'production' && !isAdmin && clientSecret) {
          return new Response(
            JSON.stringify({
              connected: false,
              authError:
                'Direct apiSecret transmission is disabled in production Zero-Knowledge mode. Use client-side HMAC signing via /api/binance/proxy.',
              isServerPersisted: false,
            }),
            { status: 403, headers: { ...corsHeaders, 'Cache-Control': 'no-store' } }
          );
        }
        const apiKey = clientKey || (isAdmin ? (env.BINANCE_API_KEY || '').trim() : '');
        const apiSecret = clientSecret || (isAdmin ? (env.BINANCE_API_SECRET || '').trim() : '');
        if (!apiKey || !apiSecret) {
          return new Response(
            JSON.stringify({
              connected: false,
              authError:
                'Client read-only Binance API Key & Secret required (Zero-Knowledge mode; D1 secret fallback disabled)',
              isServerPersisted: false,
            }),
            { status: 401, headers: { ...corsHeaders, 'Cache-Control': 'no-store' } }
          );
        }

        const live = await getLiveMarketSnapshot();
        const portfolio = await syncBinancePortfolio(
          { apiKey, apiSecret },
          live.price,
          live.p2pUsdtVnd
        );
        return new Response(
          JSON.stringify({
            ...portfolio,
            isServerPersisted: false,
            maskedApiKey: apiKey.length > 8 ? `${apiKey.slice(0, 4)}...${apiKey.slice(-4)}` : undefined,
          }),
          { headers: { ...corsHeaders, 'Cache-Control': 'no-store' } }
        );
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: corsHeaders,
        });
      }
    }

    if (url.pathname === '/api/binance/proxy' && request.method === 'POST') {
      try {
        const ip = getClientIp(request);
        const rl = await checkEdgeRateLimit(env.DB, env, `binance_proxy:${ip}`, 60, 10 * 60_000);
        if (!rl.allowed) {
          return new Response(JSON.stringify({ error: 'Rate limit exceeded. Retry later.' }), {
            status: 429,
            headers: { ...corsHeaders, 'Retry-After': String(rl.retryAfterSec) },
          });
        }
        const body = (await request.json()) as any;
        const targetPath = body?.path || '';
        const query = typeof body?.query === 'string' ? body.query : '';
        const apiKey = typeof body?.apiKey === 'string' ? body.apiKey.trim() : '';
        const method = (body?.method || 'GET').toUpperCase();

        if (!BINANCE_READONLY_PROXY_WHITELIST.has(targetPath)) {
          return new Response(JSON.stringify({ error: 'Endpoint not permitted on read-only proxy' }), {
            status: 403,
            headers: corsHeaders,
          });
        }

        if (!/^[A-Za-z0-9]{16,128}$/.test(apiKey)) {
          return new Response(JSON.stringify({ error: 'Invalid Binance API key format' }), {
            status: 400,
            headers: corsHeaders,
          });
        }

        if (query.length > 1024 || (query !== '' && !/^[A-Za-z0-9_=&.%-]+$/.test(query))) {
          return new Response(JSON.stringify({ error: 'Malformed query string' }), {
            status: 400,
            headers: corsHeaders,
          });
        }

        if (
          targetPath !== '/api/v3/time' &&
          (!query.includes('timestamp=') || !/(^|&)signature=[a-f0-9]{64}(&|$)/i.test(query))
        ) {
          return new Response(JSON.stringify({ error: 'Missing signed timestamp or HMAC signature' }), {
            status: 400,
            headers: corsHeaders,
          });
        }

        // Strict Read-Only enforcement: allow GET globally and POST only for Binance's read-only wallet SAPI queries
        const isAllowedMethod =
          method === 'GET' || (method === 'POST' && BINANCE_READONLY_POST_WHITELIST.has(targetPath));
        if (!isAllowedMethod) {
          return new Response(
            JSON.stringify({ error: 'Method Not Allowed: Read-only proxy permits whitelisted read queries only' }),
            {
              status: 405,
              headers: corsHeaders,
            }
          );
        }

        const binanceUrl = `https://api.binance.com${targetPath}${query ? '?' + query : ''}`;
        const binanceRes = await fetch(binanceUrl, {
          method,
          headers: {
            'X-MBX-APIKEY': apiKey,
            'User-Agent': 'binance-connector-node/3.0.0',
            Accept: 'application/json',
          },
        });
        return new Response(await binanceRes.text(), {
          status: binanceRes.status,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: corsHeaders,
        });
      }
    }

    // 5. Telegram Alert Subscription & Admin Cron Trigger
    if (url.pathname === '/api/alerts/subscribe' && request.method === 'POST') {
      try {
        const ip = getClientIp(request);
        const rl = await checkEdgeRateLimit(env.DB, env, `alerts_sub:${ip}`, 10, 10 * 60_000, { failClosed: true });
        if (!rl.allowed) {
          return new Response(
            JSON.stringify({ error: rl.unavailable ? 'Rate limiter unavailable — please retry shortly.' : 'Too many subscription requests. Try again later.' }),
            {
              status: rl.unavailable ? 503 : 429,
              headers: { ...corsHeaders, 'Retry-After': String(rl.retryAfterSec) },
            }
          );
        }
        const body = (await request.json()) as any;
        const chatId = body?.chatId?.toString().trim();
        const parsedScore = Number(body?.minConfluenceScore);
        const parsedFee = Number(body?.maxMempoolFee);
        const minScore = Number.isFinite(parsedScore) ? Math.max(0, Math.min(100, parsedScore)) : 75;
        const maxFee = Number.isFinite(parsedFee) ? Math.max(1, Math.min(200, parsedFee)) : 10;
        const rawExchangeUid = typeof body?.exchangeUid === 'string' ? body.exchangeUid.trim() : '';
        const exchangeUid = /^[A-Za-z0-9_-]{1,32}$/.test(rawExchangeUid) ? rawExchangeUid : null;

        if (!chatId || !isValidTelegramSubscriberChatId(chatId)) {
          return new Response(
            JSON.stringify({
              error:
                'Telegram Chat ID phải là dãy số (ví dụ 1962417775), không hỗ trợ @username. Bấm mở @AtorynBot (/chatid) để lấy số.',
            }),
            {
              status: 400,
              headers: corsHeaders,
            }
          );
        }

        if (!(isAdminReq || (await verifyTelegramChatOwnerToken(env.DB, request, chatId)))) {
          return new Response(
            JSON.stringify({
              error:
                'Unauthorized: cần mã xác thực chủ chat từ @AtorynBot (/xacthuc hoặc /chatid) trong header X-Telegram-Link-Token.',
            }),
            { status: 401, headers: corsHeaders }
          );
        }

        const chatRl = await checkEdgeRateLimit(env.DB, env, `alerts_chat:${chatId}`, 3, 5 * 60_000);
        if (!chatRl.allowed) {
          return new Response(
            JSON.stringify({
              error: 'Too many sync requests for this Telegram Chat ID. Please wait a few minutes.',
            }),
            {
              status: 429,
              headers: { ...corsHeaders, 'Retry-After': String(chatRl.retryAfterSec) },
            }
          );
        }

        const existingSub = await getAlertSubscription(env, chatId);
        if (
          existingSub.exchange_uid &&
          (!exchangeUid || existingSub.exchange_uid !== exchangeUid)
        ) {
          return new Response(
            JSON.stringify({
              error:
                'This Telegram Chat ID is protected by an existing Exchange UID lock. Update settings directly inside @AtorynBot via /caidat.',
            }),
            {
              status: 403,
              headers: corsHeaders,
            }
          );
        }

        const sub = await upsertAlertSubscription(env, chatId, {
          minConfluenceScore: minScore,
          maxMempoolFee: maxFee,
          exchangeUid,
          alertLimitTier: typeof body?.alertLimitTier === 'boolean' ? body.alertLimitTier : true,
          alertBearTrap: typeof body?.alertBearTrap === 'boolean' ? body.alertBearTrap : true,
          alertDailyBriefing:
            typeof body?.alertDailyBriefing === 'boolean' ? body.alertDailyBriefing : false,
          alertFeeSniper: typeof body?.alertFeeSniper === 'boolean' ? body.alertFeeSniper : false,
          alertCycleExit: typeof body?.alertCycleExit === 'boolean' ? body.alertCycleExit : false,
        });

        const lang: Locale = body?.lang === 'en' ? 'en' : 'vi';
        const mode: ExperienceMode = body?.mode === 'pro' ? 'pro' : 'simple';
        const dcaFrequency: DcaFrequency =
          body?.dcaFrequency === 'daily' || body?.dcaFrequency === 'weekly'
            ? body.dcaFrequency
            : 'monthly';
        const monthlyBudget = Number(body?.monthlyBudget);

        await setUserLang(env, chatId, lang);
        await setUserMode(env, chatId, mode);
        await setUserDcaFrequency(env, chatId, dcaFrequency);
        if (Number.isFinite(monthlyBudget) && monthlyBudget >= 10) {
          await updateUserBudget(env, chatId, monthlyBudget);
        }
        await scrubLegacyBinanceKeys(env, chatId);

        if (env.TELEGRAM_BOT_TOKEN) {
          const isVi = lang === 'vi';
          const enabledList = [
            sub.alert_limit_tier ? (isVi ? 'Chạm Limit T2/T3' : 'Limit T2/T3') : null,
            sub.alert_bear_trap ? (isVi ? 'Bẫy Giảm Bear-Trap' : 'Bear-Trap Flush') : null,
            sub.alert_daily_briefing ? (isVi ? `Bản Tin Sáng (≥${minScore})` : `Morning Brief (≥${minScore})`) : null,
            sub.alert_fee_sniper ? (isVi ? `Canh Phí Rút (≤${maxFee} sat)` : `Fee Sniper (≤${maxFee} sat)`) : null,
            sub.alert_cycle_exit ? (isVi ? 'Quá Nhiệt / Exit' : 'Overheat / Exit') : null,
          ].filter(Boolean);

          const msgHtml = isVi
            ? `✅ <b>ĐỒNG BỘ CẢNH BÁO WEB ↔ @AtorynBot THÀNH CÔNG</b>\n` +
              `━━━━━━━━━━━━━━━━━━\n` +
              `• <b>Chế độ:</b> ${mode === 'pro' ? 'Chuyên sâu' : 'Dễ hiểu'}\n` +
              `• <b>Kênh đang bật:</b> ${enabledList.length > 0 ? enabledList.join(', ') : 'Không có'}\n` +
              `<i>Mọi thay đổi đồng bộ tự động với lệnh /caidat trên bot.</i>`
            : `✅ <b>WEB ↔ @AtorynBot ALERTS SYNCED</b>\n` +
              `━━━━━━━━━━━━━━━━━━\n` +
              `• <b>Mode:</b> ${mode === 'pro' ? 'Pro' : 'Simple'}\n` +
              `• <b>Active Channels:</b> ${enabledList.length > 0 ? enabledList.join(', ') : 'None'}\n` +
              `<i>Managed cleanly anytime via /caidat in Telegram.</i>`;

          ctx.waitUntil(
            sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, msgHtml, getHomeKeyboard(lang, mode))
          );
        }
        return new Response(JSON.stringify({ success: true, chatId, subscription: sub }), {
          headers: corsHeaders,
        });
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: corsHeaders,
        });
      }
    }

    if (url.pathname === '/api/alerts/custom' && request.method === 'GET') {
      const chatId = String(url.searchParams.get('chatId') || '').trim();
      if (!isValidTelegramSubscriberChatId(chatId)) {
        return new Response(
          JSON.stringify({ error: 'Numeric Telegram Chat ID is required.' }),
          { status: 400, headers: corsHeaders }
        );
      }
      if (!(isAdminReq || (await verifyTelegramChatOwnerToken(env.DB, request, chatId)))) {
        return new Response(
          JSON.stringify({ error: 'Unauthorized: valid X-Telegram-Link-Token for this chatId is required.' }),
          { status: 401, headers: corsHeaders }
        );
      }
      const rules = await listCustomAlerts(env.DB, chatId);
      return new Response(JSON.stringify({ chatId, rules }), { headers: corsHeaders });
    }

    if (url.pathname === '/api/alerts/custom' && request.method === 'POST') {
      const ip = getClientIp(request);
      const rl = await checkEdgeRateLimit(env.DB, env, `custom_alert_create:${ip}`, 15, 10 * 60_000, { failClosed: true });
      if (!rl.allowed) {
        return new Response(
          JSON.stringify({ error: rl.unavailable ? 'Rate limiter unavailable — please retry shortly.' : 'Too many custom alert requests. Please wait a moment.' }),
          { status: rl.unavailable ? 503 : 429, headers: corsHeaders }
        );
      }
      try {
        const body = (await request.json().catch(() => null)) as {
          chatId?: string;
          metricKey?: unknown;
          operator?: unknown;
          threshold?: unknown;
          cooldownHours?: unknown;
        } | null;
        const chatId = String(body?.chatId || '').trim();
        const threshold = Number(body?.threshold);
        if (!isValidTelegramSubscriberChatId(chatId)) {
          return new Response(
            JSON.stringify({
              error: 'Telegram Chat ID phải là dãy số hợp lệ (5–20 chữ số).',
            }),
            { status: 400, headers: corsHeaders }
          );
        }
        if (!(isAdminReq || (await verifyTelegramChatOwnerToken(env.DB, request, chatId)))) {
          return new Response(
            JSON.stringify({ error: 'Unauthorized: valid X-Telegram-Link-Token for this chatId is required.' }),
            { status: 401, headers: corsHeaders }
          );
        }
        if (!isValidCustomMetricKey(body?.metricKey) || !isValidCustomOperator(body?.operator)) {
          return new Response(
            JSON.stringify({ error: 'Invalid metricKey or operator.' }),
            { status: 400, headers: corsHeaders }
          );
        }
        if (!Number.isFinite(threshold)) {
          return new Response(
            JSON.stringify({ error: 'Threshold must be a finite number.' }),
            { status: 400, headers: corsHeaders }
          );
        }
        const created = await createCustomAlert(env.DB, {
          chatId,
          metricKey: body.metricKey,
          operator: body.operator,
          threshold,
          cooldownHours: Number(body?.cooldownHours) || 12,
        });
        if (!created.ok) {
          return new Response(JSON.stringify({ error: created.error }), {
            status: created.status,
            headers: corsHeaders,
          });
        }
        return new Response(JSON.stringify({ success: true, rule: created.rule }), {
          headers: corsHeaders,
        });
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: corsHeaders,
        });
      }
    }

    if (url.pathname === '/api/alerts/custom' && request.method === 'PATCH') {
      try {
        const body = (await request.json().catch(() => null)) as {
          id?: string;
          chatId?: string;
          enabled?: boolean;
        } | null;
        const id = String(body?.id || '').trim();
        const chatId = String(body?.chatId || '').trim();
        if (!id || !isValidTelegramSubscriberChatId(chatId) || typeof body?.enabled !== 'boolean') {
          return new Response(
            JSON.stringify({ error: 'Invalid id, chatId, or enabled flag.' }),
            { status: 400, headers: corsHeaders }
          );
        }
        if (!(isAdminReq || (await verifyTelegramChatOwnerToken(env.DB, request, chatId)))) {
          return new Response(
            JSON.stringify({ error: 'Unauthorized: valid X-Telegram-Link-Token for this chatId is required.' }),
            { status: 401, headers: corsHeaders }
          );
        }
        const updated = await toggleCustomAlert(env.DB, id, chatId, body.enabled);
        return new Response(JSON.stringify({ success: updated }), {
          status: updated ? 200 : 404,
          headers: corsHeaders,
        });
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: corsHeaders,
        });
      }
    }

    if (url.pathname === '/api/alerts/custom' && request.method === 'DELETE') {
      try {
        const body = (await request.json().catch(() => null)) as {
          id?: string;
          chatId?: string;
        } | null;
        const id = String(body?.id || url.searchParams.get('id') || '').trim();
        const chatId = String(body?.chatId || url.searchParams.get('chatId') || '').trim();
        if (!id || !isValidTelegramSubscriberChatId(chatId)) {
          return new Response(
            JSON.stringify({ error: 'Invalid id or chatId.' }),
            { status: 400, headers: corsHeaders }
          );
        }
        if (!(isAdminReq || (await verifyTelegramChatOwnerToken(env.DB, request, chatId)))) {
          return new Response(
            JSON.stringify({ error: 'Unauthorized: valid X-Telegram-Link-Token for this chatId is required.' }),
            { status: 401, headers: corsHeaders }
          );
        }
        const deleted = await deleteCustomAlert(env.DB, id, chatId);
        return new Response(JSON.stringify({ success: deleted }), {
          status: deleted ? 200 : 404,
          headers: corsHeaders,
        });
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: corsHeaders,
        });
      }
    }

    if (url.pathname === '/api/alerts/custom/test' && request.method === 'POST') {
      const ip = getClientIp(request);
      const rl = await checkEdgeRateLimit(env.DB, env, `custom_alert_test:${ip}`, 5, 5 * 60_000, { failClosed: true });
      if (!rl.allowed) {
        return new Response(
          JSON.stringify({ error: rl.unavailable ? 'Rate limiter unavailable — please retry shortly.' : 'Rate limit exceeded for Telegram test sends.' }),
          { status: rl.unavailable ? 503 : 429, headers: corsHeaders }
        );
      }
      try {
        const body = (await request.json().catch(() => null)) as {
          chatId?: string;
          ruleId?: string;
          lang?: string;
        } | null;
        const chatId = String(body?.chatId || '').trim();
        if (!isValidTelegramSubscriberChatId(chatId)) {
          return new Response(
            JSON.stringify({ error: 'Numeric Telegram Chat ID is required.' }),
            { status: 400, headers: corsHeaders }
          );
        }
        if (!(isAdminReq || (await verifyTelegramChatOwnerToken(env.DB, request, chatId)))) {
          return new Response(
            JSON.stringify({ error: 'Unauthorized: valid X-Telegram-Link-Token for this chatId is required.' }),
            { status: 401, headers: corsHeaders }
          );
        }
        const rules = await listCustomAlerts(env.DB, chatId);
        const targetRule: CustomAlertRule =
          (body?.ruleId ? rules.find((r) => r.id === body.ruleId) : rules[0]) ?? {
            id: 'test_preview',
            chat_id: chatId,
            metric_key: 'confluence_score',
            operator: 'gte',
            threshold: 75,
            cooldown_hours: 12,
            last_triggered_at: null,
            enabled: 1,
            created_at: new Date().toISOString(),
          };
        const [cachedState, cachedOnchain, cachedEtf, cachedDeriv] = await Promise.all([
          readD1EdgeCache<any>(env.DB, 'terminal_state_v4').catch(() => null),
          readD1EdgeCache<any>(env.DB, 'onchain_hybrid_live_v8').catch(() => null),
          readD1EdgeCache<any>(env.DB, 'etf_flows_live_v4').catch(() => null),
          readD1EdgeCache<any>(env.DB, 'derivatives_inst_live_v9').catch(() => null),
        ]);
        const ssotSnap: CustomAlertSsotSnapshot = {
          confluenceScore: Number(cachedState?.data?.quant?.confluenceScoreExact ?? cachedState?.data?.quant?.confluenceScore ?? 75),
          mvrvZScore: cachedOnchain?.data?.metrics?.mvrv_zscore?.value ?? null,
          funding8hPct: cachedDeriv?.data?.summary?.avg_funding_8h_pct ?? null,
          etfNetFlowM: cachedEtf?.data?.dayNetInflowMillionsUSD ?? cachedEtf?.data?.flow7dMillionsUSD ?? null,
          mempoolFeeSat: Number(cachedState?.data?.live?.mempool?.halfHourFee ?? 2),
          btcPriceUsd: Number(cachedState?.data?.live?.price ?? 68000),
        };
        const currentValue = resolveMetricValueFromSsot(targetRule.metric_key, ssotSnap);
        const lang: Locale = body?.lang === 'en' ? 'en' : 'vi';
        const { html, targetUrl } = buildCustomAlertTelegramHtml(targetRule, currentValue, lang, true);
        let delivered = false;
        if (env.TELEGRAM_BOT_TOKEN) {
          delivered = await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, html, {
            inline_keyboard: [[{ text: lang === 'en' ? '📊 Open BTC Quant' : '📊 Mở BTC Quant', url: targetUrl }]],
          });
        }
        return new Response(
          JSON.stringify({ success: true, delivered, targetUrl, currentValue }),
          { headers: corsHeaders }
        );
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: corsHeaders,
        });
      }
    }

    if (url.pathname === '/api/telegram/paper-journal' && request.method === 'GET') {
      const chatId = String(url.searchParams.get('chatId') || '').trim();
      if (!isValidTelegramSubscriberChatId(chatId)) {
        return Response.json({ error: 'Numeric Telegram Chat ID is required.' }, { status: 400, headers: corsHeaders });
      }
      if (!(isAdminReq || (await verifyTelegramChatOwnerToken(env.DB, request, chatId)))) {
        return Response.json({ error: 'Unauthorized: valid X-Telegram-Link-Token required.' }, { status: 401, headers: corsHeaders });
      }
      const { listPaperTrades, getPaperGuardrail, computeRegimeDna } = await import('./services/paperJournalService');
      const [trades, guardrail] = await Promise.all([listPaperTrades(env.DB, chatId, 60), getPaperGuardrail(env.DB, chatId)]);
      return Response.json({ ok: true, trades, guardrail, dna: computeRegimeDna(trades, guardrail) }, { headers: corsHeaders });
    }

    if (url.pathname === '/api/telegram/paper-journal' && request.method === 'POST') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const chatId = String(body?.chatId || '').trim();
      if (!isValidTelegramSubscriberChatId(chatId)) {
        return Response.json({ error: 'Numeric Telegram Chat ID is required.' }, { status: 400, headers: corsHeaders });
      }
      if (!(isAdminReq || (await verifyTelegramChatOwnerToken(env.DB, request, chatId)))) {
        return Response.json({ error: 'Unauthorized: valid X-Telegram-Link-Token required.' }, { status: 401, headers: corsHeaders });
      }
      const { validatePaperTradeInput, insertPaperTrade, listPaperTrades, getPaperGuardrail, computeRegimeDna } = await import('./services/paperJournalService');
      const checked = validatePaperTradeInput({ ...(body || {}), chatId } as any);
      if (!checked.ok) return Response.json({ error: checked.error }, { status: 400, headers: corsHeaders });
      await insertPaperTrade(env.DB, checked.row);
      const [trades, guardrail] = await Promise.all([listPaperTrades(env.DB, chatId, 60), getPaperGuardrail(env.DB, chatId)]);
      return Response.json({ ok: true, savedId: checked.row.id, trades, guardrail, dna: computeRegimeDna(trades, guardrail) }, { headers: corsHeaders });
    }

    if (url.pathname === '/api/telegram/paper-journal/guardrail' && request.method === 'PATCH') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const chatId = String(body?.chatId || '').trim();
      if (!isValidTelegramSubscriberChatId(chatId)) {
        return Response.json({ error: 'Numeric Telegram Chat ID is required.' }, { status: 400, headers: corsHeaders });
      }
      if (!(isAdminReq || (await verifyTelegramChatOwnerToken(env.DB, request, chatId)))) {
        return Response.json({ error: 'Unauthorized: valid X-Telegram-Link-Token required.' }, { status: 401, headers: corsHeaders });
      }
      const { savePaperGuardrail, listPaperTrades, computeRegimeDna } = await import('./services/paperJournalService');
      const guardrail = await savePaperGuardrail(env.DB, chatId, body || {});
      const trades = await listPaperTrades(env.DB, chatId, 60);
      return Response.json({ ok: true, guardrail, dna: computeRegimeDna(trades, guardrail) }, { headers: corsHeaders });
    }

    if (url.pathname === '/api/telegram/paper-journal' && request.method === 'DELETE') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const chatId = String(body?.chatId || url.searchParams.get('chatId') || '').trim();
      const id = String(body?.id || url.searchParams.get('id') || '').trim();
      if (!isValidTelegramSubscriberChatId(chatId) || !id) {
        return Response.json({ error: 'chatId and id are required.' }, { status: 400, headers: corsHeaders });
      }
      if (!(isAdminReq || (await verifyTelegramChatOwnerToken(env.DB, request, chatId)))) {
        return Response.json({ error: 'Unauthorized: valid X-Telegram-Link-Token required.' }, { status: 401, headers: corsHeaders });
      }
      const { deletePaperTrade, listPaperTrades, getPaperGuardrail, computeRegimeDna } = await import('./services/paperJournalService');
      const deleted = await deletePaperTrade(env.DB, chatId, id);
      const [trades, guardrail] = await Promise.all([listPaperTrades(env.DB, chatId, 60), getPaperGuardrail(env.DB, chatId)]);
      return Response.json({ ok: deleted, trades, guardrail, dna: computeRegimeDna(trades, guardrail) }, { headers: corsHeaders });
    }

    if (url.pathname === '/api/alerts/combo' && request.method === 'GET') {
      const chatId = String(url.searchParams.get('chatId') || '').trim();
      if (!isValidTelegramSubscriberChatId(chatId)) {
        return new Response(
          JSON.stringify({ error: 'Numeric Telegram Chat ID is required.' }),
          { status: 400, headers: corsHeaders }
        );
      }
      if (!(isAdminReq || (await verifyTelegramChatOwnerToken(env.DB, request, chatId)))) {
        return new Response(
          JSON.stringify({ error: 'Unauthorized: valid X-Telegram-Link-Token for this chatId is required.' }),
          { status: 401, headers: corsHeaders }
        );
      }
      const rules = await listComboAlerts(env.DB, chatId);
      return new Response(JSON.stringify({ chatId, rules, presets: COMBO_ALERT_PRESETS }), {
        headers: corsHeaders,
      });
    }

    if (url.pathname === '/api/alerts/combo' && request.method === 'POST') {
      const ip = getClientIp(request);
      const rl = await checkEdgeRateLimit(env.DB, env, `combo_alert_create:${ip}`, 15, 10 * 60_000, { failClosed: true });
      if (!rl.allowed) {
        return new Response(
          JSON.stringify({ error: rl.unavailable ? 'Rate limiter unavailable — please retry shortly.' : 'Too many combo alert requests. Please wait a moment.' }),
          { status: rl.unavailable ? 503 : 429, headers: corsHeaders }
        );
      }
      try {
        const body = (await request.json().catch(() => null)) as {
          chatId?: string;
          name?: string;
          presetId?: string;
          conditions?: unknown;
          cooldownHours?: unknown;
        } | null;
        const chatId = String(body?.chatId || '').trim();
        if (!isValidTelegramSubscriberChatId(chatId)) {
          return new Response(
            JSON.stringify({ error: 'Numeric Telegram Chat ID is required.' }),
            { status: 400, headers: corsHeaders }
          );
        }
        if (!(isAdminReq || (await verifyTelegramChatOwnerToken(env.DB, request, chatId)))) {
          return new Response(
            JSON.stringify({ error: 'Unauthorized: valid X-Telegram-Link-Token for this chatId is required.' }),
            { status: 401, headers: corsHeaders }
          );
        }
        let name = String(body?.name || '').trim();
        let conditions = body?.conditions ? validateComboConditions(body.conditions) : null;
        if (!conditions && body?.presetId) {
          const termCached = await readD1EdgeCache<{ live?: { price?: number } }>(
            env.DB,
            'terminal_state_v4'
          ).catch(() => null);
          const spotUsd =
            typeof termCached?.data?.live?.price === 'number' ? termCached.data.live.price : 0;
          const built = buildComboPresetConditions(String(body.presetId), spotUsd);
          if (built) {
            name = name || built.preset.nameVi;
            conditions = built.conditions;
          }
        }
        if (!conditions) {
          return new Response(
            JSON.stringify({ error: 'Provide 2..4 valid conditions or a valid presetId.' }),
            { status: 400, headers: corsHeaders }
          );
        }
        const created = await createComboAlert(env.DB, {
          chatId,
          name: name || 'Combo AND',
          conditions,
          cooldownHours: Number(body?.cooldownHours) || 12,
        });
        if (!created.ok) {
          return new Response(JSON.stringify({ error: created.error }), {
            status: created.status,
            headers: corsHeaders,
          });
        }
        return new Response(JSON.stringify({ success: true, rule: created.rule }), {
          headers: corsHeaders,
        });
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: corsHeaders,
        });
      }
    }

    if (url.pathname === '/api/alerts/combo' && request.method === 'PATCH') {
      try {
        const body = (await request.json().catch(() => null)) as {
          id?: string;
          chatId?: string;
          enabled?: boolean;
        } | null;
        const id = String(body?.id || '').trim();
        const chatId = String(body?.chatId || '').trim();
        if (!id || !isValidTelegramSubscriberChatId(chatId) || typeof body?.enabled !== 'boolean') {
          return new Response(
            JSON.stringify({ error: 'Invalid id, chatId, or enabled flag.' }),
            { status: 400, headers: corsHeaders }
          );
        }
        if (!(isAdminReq || (await verifyTelegramChatOwnerToken(env.DB, request, chatId)))) {
          return new Response(
            JSON.stringify({ error: 'Unauthorized: valid X-Telegram-Link-Token for this chatId is required.' }),
            { status: 401, headers: corsHeaders }
          );
        }
        const updated = await toggleComboAlert(env.DB, id, chatId, body.enabled);
        return new Response(JSON.stringify({ success: updated }), {
          status: updated ? 200 : 404,
          headers: corsHeaders,
        });
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: corsHeaders,
        });
      }
    }

    if (url.pathname === '/api/alerts/combo' && request.method === 'DELETE') {
      try {
        const body = (await request.json().catch(() => null)) as {
          id?: string;
          chatId?: string;
        } | null;
        const id = String(body?.id || url.searchParams.get('id') || '').trim();
        const chatId = String(body?.chatId || url.searchParams.get('chatId') || '').trim();
        if (!id || !isValidTelegramSubscriberChatId(chatId)) {
          return new Response(
            JSON.stringify({ error: 'Invalid id or chatId.' }),
            { status: 400, headers: corsHeaders }
          );
        }
        if (!(isAdminReq || (await verifyTelegramChatOwnerToken(env.DB, request, chatId)))) {
          return new Response(
            JSON.stringify({ error: 'Unauthorized: valid X-Telegram-Link-Token for this chatId is required.' }),
            { status: 401, headers: corsHeaders }
          );
        }
        const deleted = await deleteComboAlert(env.DB, id, chatId);
        return new Response(JSON.stringify({ success: deleted }), {
          status: deleted ? 200 : 404,
          headers: corsHeaders,
        });
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: corsHeaders,
        });
      }
    }

    if (url.pathname === '/api/trigger-cron') {
      if (!isAuthorizedAdminRequest(request, url, env)) {
        return new Response(JSON.stringify({ error: 'Unauthorized: X-Admin-Secret required' }), {
          status: 401,
          headers: corsHeaders,
        });
      }
      try {
        const type = url.searchParams.get('type');
        if (type === 'daily') {
          await handleDaily0005Cron(env);
          return new Response(
            JSON.stringify({ status: 'ok', triggered: 'daily_0005_cron', timestamp: Date.now() }),
            { headers: corsHeaders }
          );
        }
        await handle15MinCron(env, ctx);
        return new Response(
          JSON.stringify({ status: 'ok', triggered: '15min_flash_cron', timestamp: Date.now() }),
          { headers: corsHeaders }
        );
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: corsHeaders,
        });
      }
    }

    // 6. Telemetry, Live Macro (FRED + Deribit + Vietnam FX), & D1 SHA-256 Forecast Ledger
    if (url.pathname === '/api/telemetry' && request.method === 'POST') {
      try {
        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
        if (body && typeof body.event === 'string') {
          console.log(
            '[CWV Telemetry]',
            JSON.stringify({
              event: body.event,
              path: body.path,
              lcpMs: body.lcpMs,
              inpMs: body.inpMs,
              cls: body.cls,
            })
          );
        }
      } catch {}
      return new Response(null, { status: 204, headers: { ...corsHeaders, 'Cache-Control': 'no-store' } });
    }

    if (url.pathname === '/api/macro-live' && request.method === 'GET') {
      const rawRes = await serveJsonWithSWR({
        db: env.DB,
        ctx,
        cacheKey: 'macro_live_v9',
        freshTtlMs: 300_000,
        maxStaleMs: 12 * 3600_000,
        bypassCache: bypassSwr,
        corsHeaders,
        browserCacheMaxAgeSec: 120,
        shouldCache: (data) =>
          data?.fred?.source !== 'fallback_model' &&
          data?.fred?.fedNetLiquidityTrillions != null &&
          data?.fred?.fedRrpBillions != null &&
          data?.fred?.vixIndex != null,
        producer: async () => {
          // Fetch Fed data first (<= 4 sockets/batch), then Deribit + P2P + FX + Stablecoins (4 sockets)
          const fred = await fetchLiveFredMacroSeries(env.FRED_API_KEY, env.THUNDERFEED);

          // Shared Fed Net Liquidity LKG persistence & fallback in D1
          const fedNetLiqLkgKey = 'fed_net_liq_lkg_v1';
          if (typeof fred.fedNetLiquidityTrillions === 'number' && Number.isFinite(fred.fedNetLiquidityTrillions)) {
            const lkgPayload: MacroMetricValue = {
              value: fred.fedNetLiquidityTrillions,
              deltaPct: fred.fedNetLiquidity4wRocPct ?? null,
              deltaLabel: '4W',
              updatedAt: fred.fedNetLiquidityUpdatedAt ?? fred.fedWalclDate ?? null,
              isStale: false,
            };
            ctx.waitUntil(writeD1EdgeCache(env.DB, fedNetLiqLkgKey, lkgPayload));
          } else if (fred.fedRrpBillions != null && fred.fedNetLiquiditySource !== 'unavailable') {
            const cachedLkg = await readD1EdgeCache<MacroMetricValue>(env.DB, fedNetLiqLkgKey);
            const fallbackVal = resolveFedNetLiquidity({
              fedNetLiquidity: fred.fedNetLiquidityTrillions,
              walcl: fred.fedWalclTrillions,
              tga: typeof fred.fedTgaBillions === 'number' ? fred.fedTgaBillions / 1000 : null,
              rrp: typeof fred.fedRrpBillions === 'number' ? fred.fedRrpBillions / 1000 : null,
              lastKnownGood: cachedLkg?.data?.value ?? null,
            });
            if (fallbackVal != null) {
              fred.fedNetLiquidityTrillions = fallbackVal;
              fred.fedNetLiquidity4wRocPct =
                fred.fedNetLiquidity4wRocPct ?? cachedLkg?.data?.deltaPct ?? null;
              fred.fedNetLiquidityUpdatedAt =
                fred.fedNetLiquidityUpdatedAt ?? cachedLkg?.data?.updatedAt ?? fred.fedWalclDate ?? null;
              fred.fedNetLiquidityIsStale = true;
              fred.fedNetLiquidityMeta = {
                value: fallbackVal,
                deltaPct: fred.fedNetLiquidity4wRocPct,
                deltaLabel: '4W',
                updatedAt: fred.fedNetLiquidityUpdatedAt,
                isStale: true,
              };
            }
          }

          const [deribitOptions, p2pQuote, fxJson, stablecoinLiquidity] = await Promise.all([
            fetchLiveDeribitOptionsSurface(Number(url.searchParams.get('spot')) || 65000),
            fetchLiveVietnamP2PQuote(25603),
            fetch('https://open.er-api.com/v6/latest/USD')
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null),
            fetchLiveStablecoinLiquidity(5000),
          ]);
          const fxVnd = Number((fxJson as any)?.rates?.VND);
          const fxJpy = Number((fxJson as any)?.rates?.JPY);
          if (Number.isFinite(fxJpy) && fxJpy > 80 && fxJpy < 300) {
            if (fred.usdJpyRate != null && fred.usdJpyRate > 80 && fred.usdJpy30dChangePct != null) {
              const approxPrior = fred.usdJpyRate / (1 + fred.usdJpy30dChangePct / 100);
              if (approxPrior > 80) {
                fred.usdJpy30dChangePct = Number((((fxJpy - approxPrior) / approxPrior) * 100).toFixed(2));
              }
            }
            fred.usdJpyRate = Number(fxJpy.toFixed(2));
            fred.usdJpyDate = new Date().toISOString().slice(0, 10);
            fred.lynAldenCarryRegime = classifyLynAldenCarryRegime({
              sofrIorbSpreadBps: fred.sofrIorbSpreadBps ?? null,
              japan10yYieldPct: fred.japan10yYieldPct ?? null,
              usdJpy30dChangePct: fred.usdJpy30dChangePct ?? null,
            });
          }
          const officialUsdVnd = Number.isFinite(fxVnd) && fxVnd > 20000 ? Math.round(fxVnd) : 25450;
          const { rate: p2pUsdtVnd, source } = selectVietnamRate(fred.usdtP2pVnd,
            p2pQuote ?? { rate: Math.round(officialUsdVnd * 1.007), source: 'fallback_model' }
          );
          const p2pSpreadPercent = Number(
            (((p2pUsdtVnd - officialUsdVnd) / Math.max(1, officialUsdVnd)) * 100).toFixed(2)
          );
          return {
            fred,
            stablecoinLiquidity,
            deribitOptions,
            vietnamFx: {
              p2pUsdtVnd,
              officialUsdVnd,
              p2pSpreadPercent,
              source,
            },
            cachedAtUtc: new Date().toISOString(),
          };
        },
      });
      // Redact ICE BofA HY OAS from public HTTP response per FRED license matrix (internal D1 cache untouched)
      try {
        const payload = (await rawRes.clone().json()) as Record<string, any>;
        if (payload && payload.fred && typeof payload.fred === 'object') {
          payload.fred = {
            ...payload.fred,
            hyCreditSpreadPct: null,
            hyCreditSpread30dDeltaBps: null,
            hyCreditSpreadDate: null,
            hyCreditSpreadPolicy: 'internal_only_ice_bofa',
          };
          const headers = new Headers(rawRes.headers);
          headers.delete('content-length');
          return new Response(JSON.stringify(payload), { status: rawRes.status, headers });
        }
      } catch {
        // Fallback to raw response if body is non-JSON
      }
      return rawRes;
    }

    if (url.pathname === '/api/forecast-ledger' && request.method === 'GET') {
      try {
        // STRICT READ-ONLY PUBLIC AUDIT ENDPOINT:
        // Never accept client query params (spot/dvol/score) or write rows into D1 on GET.
        // Daily SHA-256 commits happen exclusively inside trusted server-side Cron pipelines.
        const latestMetric = await env.DB.prepare(
          'SELECT close_price, confluence_score FROM daily_metrics ORDER BY date DESC LIMIT 1'
        ).first<{ close_price: number; confluence_score: number }>();

        const refSpot = latestMetric?.close_price && latestMetric.close_price > 1000 ? latestMetric.close_price : 65000;
        const refScore = latestMetric?.confluence_score ?? 68.0;
        const calibratedProb90D = Number(
          Math.max(0.25, Math.min(0.84, 0.35 + (refScore / 100) * 0.45)).toFixed(3)
        );
        const ledger = await syncAndVerifyForecastLedger(
          env.DB,
          refSpot,
          44.5,
          refScore,
          calibratedProb90D,
          undefined,
          undefined,
          true // readOnly = true (closes unauthenticated ledger poisoning vector)
        );

        // Live Causal 30D Walk-Forward Brier Audit (D1 SWR cached 6h, shared between /api/forecast-ledger & /api/v1/verify/proof)
        let walkForwardAudit: WalkForwardBrierAudit | null = null;
        const wfCached = !bypassSwr
          ? await readD1EdgeCache<WalkForwardBrierAudit>(env.DB, 'walk_forward_brier_v3')
          : null;
        if (wfCached && wfCached.data.status === 'verified_causal_walk_forward') {
          walkForwardAudit = wfCached.data;
          if (Date.now() - wfCached.updatedAt > 6 * 3600_000) {
            ctx.waitUntil(
              fetchLiveWalkForwardBrierAudit()
                .then((fresh) => {
                  if (fresh.status === 'verified_causal_walk_forward') {
                    return writeD1EdgeCache(env.DB, 'walk_forward_brier_v3', fresh);
                  }
                })
                .catch(() => {})
            );
          }
        } else {
          const freshWf = await fetchLiveWalkForwardBrierAudit().catch(() => null);
          if (freshWf && freshWf.status === 'verified_causal_walk_forward') {
            walkForwardAudit = freshWf;
            if (!bypassSwr) {
              ctx.waitUntil(writeD1EdgeCache(env.DB, 'walk_forward_brier_v3', freshWf));
            }
          } else {
            walkForwardAudit = wfCached?.data ?? freshWf ?? null;
          }
        }

        return new Response(JSON.stringify({ ...ledger, walkForwardAudit }), { headers: corsHeaders });
      } catch (err: any) {
        return new Response(
          JSON.stringify({ error: err?.message || 'Failed to read forecast ledger' }),
          { status: 500, headers: corsHeaders }
        );
      }
    }

    // 6b. Internal Service-Binding Workers AI route for atoryn-audit (0 D1 reads/writes)
    if (url.pathname === '/api/internal/atoryn-ai' && request.method === 'POST') {
      const internalHeaders = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
      const isInternalAudit =
        url.hostname === 'edge.internal' &&
        !request.headers.get('cf-connecting-ip') &&
        request.headers.get('X-Atoryn-Internal') === 'atoryn-audit';
      if (!isInternalAudit) {
        return new Response(JSON.stringify({ ok: false, error: 'Forbidden' }), {
          status: 403,
          headers: internalHeaders,
        });
      }
      if (!env.AI) {
        return new Response(JSON.stringify({ ok: false, error: 'AI_UNAVAILABLE' }), {
          status: 503,
          headers: internalHeaders,
        });
      }
      const rawText = await request.text();
      if (rawText.length > 32768) {
        return new Response(JSON.stringify({ ok: false, error: 'PAYLOAD_TOO_LARGE' }), {
          status: 413,
          headers: internalHeaders,
        });
      }
      let parsed: { system?: unknown; user?: unknown; maxTokens?: unknown };
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return new Response(JSON.stringify({ ok: false, error: 'INVALID_JSON' }), {
          status: 400,
          headers: internalHeaders,
        });
      }
      const system = typeof parsed?.system === 'string' ? parsed.system.trim() : '';
      const user = typeof parsed?.user === 'string' ? parsed.user.trim() : '';
      if (!system || !user || system.length > 3000 || user.length > 16000) {
        return new Response(JSON.stringify({ ok: false, error: 'INVALID_MESSAGES' }), {
          status: 400,
          headers: internalHeaders,
        });
      }
      const requestedMax = Number(parsed?.maxTokens);
      const maxTokens = Number.isFinite(requestedMax)
        ? Math.min(900, Math.max(200, Math.round(requestedMax)))
        : 700;
      const model = '@cf/meta/llama-3.1-8b-instruct-fast';
      try {
        const aiRes = await withTimeout(
          env.AI.run(model, {
            messages: [
              { role: 'system', content: system },
              { role: 'user', content: user },
            ],
            max_tokens: maxTokens,
            temperature: 0.2,
          }),
          12_000,
          'ATORYN_INTERNAL_AI'
        );
        const reply = String(
          (aiRes as { response?: unknown; choices?: Array<{ message?: { content?: unknown } }> })?.response ??
            (aiRes as { choices?: Array<{ message?: { content?: unknown } }> })?.choices?.[0]?.message?.content ??
            ''
        ).trim();
        if (!reply) {
          return new Response(JSON.stringify({ ok: false, error: 'EMPTY_REPLY' }), {
            status: 502,
            headers: internalHeaders,
          });
        }
        return new Response(JSON.stringify({ ok: true, reply, model }), {
          status: 200,
          headers: internalHeaders,
        });
      } catch {
        return new Response(JSON.stringify({ ok: false, error: 'AI_ERROR' }), {
          status: 502,
          headers: internalHeaders,
        });
      }
    }

    // 7. Workers AI Copilot & Institutional Quant Analytics v1 APIs
    if (url.pathname === '/api/ai/health' && request.method === 'GET') {
      return new Response(
        JSON.stringify({
          status: 'ok',
          workersAiConfigured: Boolean(env.AI),
          modelTiers: WORKERS_AI_MODEL_TIERS,
          byokSupported: ['gemini', 'openai', 'openrouter'],
          time: Date.now(),
        }),
        { headers: corsHeaders }
      );
    }

    if (url.pathname === '/api/ai/chat' && request.method === 'POST') {
      const ip = getClientIp(request);
      const rl = await checkEdgeRateLimit(env.DB, env, `ai_chat:${ip}`, 30, 10 * 60_000, { failClosed: true });
      if (!rl.allowed) {
        return new Response(
          JSON.stringify({
            error: rl.unavailable
              ? 'Rate limiter unavailable — AI Copilot temporarily paused.'
              : 'AI Copilot rate limit reached. Please retry in a few minutes.',
          }),
          {
            status: rl.unavailable ? 503 : 429,
            headers: { ...corsHeaders, 'Retry-After': String(rl.retryAfterSec) },
          }
        );
      }
      const contentLen = Number(request.headers.get('Content-Length') || 0);
      if (contentLen > 65536) {
        return new Response(JSON.stringify({ error: 'Request payload exceeds 64KB limit.' }), {
          status: 413,
          headers: corsHeaders,
        });
      }
      return handleAiChatRequest(
        request,
        env.AI,
        async () => {
          const live = await getLiveMarketSnapshot();
          const [cointime, cachedMacro, cachedEtf] = await Promise.all([
            env.ENVIRONMENT !== 'test'
              ? getOrRefreshCointimeUtxo({ db: env.DB, spotPriceUsd: live.price }).catch(() => null)
              : Promise.resolve(null),
            readD1EdgeCache<{ fred?: { usM2YoYPct?: number; dxy30dChangePct?: number } }>(
              env.DB,
              'macro_live_v9'
            ).catch(() => null),
            readD1EdgeCache<EtfGatePayload>(
              env.DB,
              'etf_flows_live_v4'
            ).catch(() => null),
          ]);
          const snap = buildEdgeQuantSnapshot(live, false, {
            trueMarketMeanUsd: cointime?.trueMarketMeanUtxoUsd,
            sthRealizedPriceUsd: cointime?.sthRealizedPriceUtxoUsd,
            realizedPriceUtxoUsd: cointime?.realizedPriceUtxoUsd,
            m2MomentumYoYPct: cachedMacro?.data?.fred?.usM2YoYPct ?? null,
            dxyChangePct: cachedMacro?.data?.fred?.dxy30dChangePct ?? null,
            etfNetFlow7dUsdM: etfGateObservation(cachedEtf?.data).flow7d,
          });
          return { ...live, ...snap };
        },
        corsHeaders
      );
    }

    if (url.pathname === '/api/v1/market/cross-exchange' && request.method === 'GET') {
      const cachedState = await readD1EdgeCache<{ live?: { price?: number } }>(
        env.DB,
        'terminal_state_v4'
      ).catch(() => null);
      const refSpot =
        Number(cachedState?.data?.live?.price) > 1000
          ? Number(cachedState!.data.live!.price)
          : (await getLiveMarketSnapshot()).price;
      const result = await fetchCrossExchangeConsistency(env.DB, refSpot, bypassSwr);
      return new Response(
        JSON.stringify({
          asset: result.asset,
          checked_at: result.checked_at,
          probe_latency_ms: result.probe_latency_ms,
          is_lkg: result.is_lkg,
          cached_venues: result.cached_venues,
          fallback_checked_at: result.fallback_checked_at,
          coinbase_time: result.coinbase_time,
          cross_exchange_consistency: result.cross_exchange_consistency,
        }),
        {
          headers: {
            ...corsHeaders,
            'Cache-Control': 'public, max-age=12, s-maxage=15, stale-while-revalidate=60',
          },
        }
      );
    }
    if (url.pathname === '/api/v1/system/data-health' && request.method === 'GET') {
      return serveJsonWithSWR({
        db: env.DB,
        ctx,
        cacheKey: 'data_health_v3',
        freshTtlMs: 60_000,
        maxStaleMs: 15 * 60_000,
        bypassCache: bypassSwr,
        corsHeaders,
        browserCacheMaxAgeSec: 30,
        shouldCache: (d: any) =>
          (d?.cross_exchange_consistency?.valid_venues_count ?? 0) >= 2,
        producer: async () => {
          const res = await handleDataHealthEndpoint(env, await getLiveMarketSnapshot(), corsHeaders);
          return await res.json();
        },
      });
    }
    if (url.pathname === '/api/v1/onchain/urpd-lite' && request.method === 'GET') {
      return serveJsonWithSWR({
        db: env.DB,
        ctx,
        cacheKey: 'onchain_urpd_lite_v1',
        freshTtlMs: 5 * 60_000,
        maxStaleMs: 60 * 60_000,
        bypassCache: bypassSwr,
        corsHeaders,
        browserCacheMaxAgeSec: 120,
        producer: async () => {
          const [cachedState, cachedOnchain] = await Promise.all([
            readD1EdgeCache<{ live?: { price?: number } }>(env.DB, 'terminal_state_v4').catch(() => null),
            readD1EdgeCache<{
              metrics?: Record<string, { value?: number | null }>;
              history?: Array<{
                date: string;
                price_usd?: number | null;
                realized_price_usd?: number | null;
              }>;
            }>(env.DB, 'onchain_hybrid_live_v8').catch(() => null),
          ]);
          const live = await getLiveMarketSnapshot();
          const spotUsd =
            Number(cachedState?.data?.live?.price) > 1000
              ? Number(cachedState!.data.live!.price)
              : live.price;
          const histPoints = (cachedOnchain?.data?.history || [])
            .filter((h) => typeof h.price_usd === 'number' && h.price_usd > 500)
            .map((h) => ({
              date: h.date,
              priceUsd: h.price_usd as number,
              realizedCapUsd:
                typeof h.realized_price_usd === 'number' ? h.realized_price_usd * 19_800_000 : null,
            }));
          const dailyFallback =
            histPoints.length >= 90
              ? histPoints
              : live.dailyCloses.map((px, i) => ({
                  date: `d_${i}`,
                  priceUsd: px,
                  volumeQuoteUsd: null,
                }));
          const urpd = computeUrpdLiteDistribution(spotUsd, dailyFallback);
          return {
            ...urpd,
            generatedAtUtc: new Date().toISOString(),
            source: histPoints.length >= 90 ? 'd1_onchain_history' : 'edge_daily_closes',
          };
        },
      });
    }
    if (url.pathname === '/api/v1/onchain/cointime' && request.method === 'GET') {
      try {
        const live = await getLiveMarketSnapshot();
        const cointime = await getOrRefreshCointimeUtxo({
          db: env.DB,
          spotPriceUsd: live.price,
          bypassCache: bypassSwr,
        });
        return new Response(JSON.stringify(cointime), {
          headers: {
            ...corsHeaders,
            'Cache-Control': 'public, max-age=300',
          },
        });
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err?.message || 'Cointime UTXO error' }), {
          status: 500,
          headers: corsHeaders,
        });
      }
    }
    if (url.pathname === '/api/v1/onchain/hybrid' && request.method === 'GET') {
      const mode = url.searchParams.get('mode') === 'simulated' ? 'simulated' : 'live';
      if (mode === 'simulated') {
        return handleHybridOnchainEndpoint(env, url, await getLiveMarketSnapshot(), corsHeaders);
      }
      return serveJsonWithSWR({
        db: env.DB,
        ctx,
        cacheKey: 'onchain_hybrid_live_v8',
        freshTtlMs: 300_000,
        maxStaleMs: 12 * 3600_000,
        bypassCache: bypassSwr,
        corsHeaders,
        browserCacheMaxAgeSec: 120,
        shouldCache: (data: any) =>
          (data?.observed_count ?? 0) >= 4 &&
          data?.cointime_utxo?.trueMarketMeanUtxoUsd != null &&
          data?.cointime_utxo?.supplyInProfitPct != null,
        producer: async () => {
          const res = await handleHybridOnchainEndpoint(env, url, await getLiveMarketSnapshot(), corsHeaders);
          return await res.json();
        },
      });
    }
    if (url.pathname === '/api/v1/onchain/flows' && request.method === 'GET') {
      return serveJsonWithSWR({
        db: env.DB,
        ctx,
        cacheKey: 'onchain_flows_v3',
        freshTtlMs: 300_000,
        maxStaleMs: 2 * 3600_000,
        bypassCache: bypassSwr,
        corsHeaders,
        browserCacheMaxAgeSec: 120,
        shouldCache: (data: any) =>
          (data?.coinbasePremium?.hourly168?.length ?? 0) >= 12 &&
          data?.stablecoinSsr?.source === 'defillama_live',
        producer: async () => {
          const cachedState = await readD1EdgeCache<{ live?: { price?: number } }>(
            env.DB,
            'terminal_state_v4'
          ).catch(() => null);
          const refSpot =
            Number(cachedState?.data?.live?.price) > 1000 ? Number(cachedState!.data.live!.price) : 0;
          return fetchInstitutionalOnchainFlows(refSpot);
        },
      });
    }
    if (url.pathname === '/api/v1/derivatives/institutional' && request.method === 'GET') {
      const mode = url.searchParams.get('mode') === 'simulated' ? 'simulated' : 'live';
      if (mode === 'simulated') {
        return handleInstitutionalDerivativesEndpoint(env, url, await getLiveMarketSnapshot(), corsHeaders);
      }
      return serveJsonWithSWR({
        db: env.DB,
        ctx,
        cacheKey: 'derivatives_inst_live_v9',
        freshTtlMs: 90_000,
        maxStaleMs: 6 * 3600_000,
        bypassCache: bypassSwr,
        corsHeaders,
        browserCacheMaxAgeSec: 45,
        shouldCache: (data: any) =>
          (data?.summary?.aggregated_oi_usd ?? 0) > 10e9 &&
          (data?.summary?.tracked_venues_count ?? 0) >= 8 &&
          (data?.options_surface?.total_options_oi_btc ?? 0) > 0 &&
          (data?.liquidation_heatmap?.candle_hours ?? 0) >= 24,
        producer: async () => {
          const cachedState = await readD1EdgeCache<{
            live?: {
              price?: number;
              priceChange24h?: number;
              volume24h?: number;
              fundingRate?: number;
              fearGreed?: { value?: number; classification?: string; labelVi?: string; labelEn?: string };
            };
          }>(env.DB, 'terminal_state_v4').catch(() => null);
          const cachedLive = cachedState?.data?.live;
          const liveSummary =
            cachedLive && Number(cachedLive.price) > 1000
              ? {
                  price: Number(cachedLive.price),
                  priceChange24h: Number(cachedLive.priceChange24h) || 0,
                  volume24h: Number(cachedLive.volume24h) || 0,
                  fundingRate: Number(cachedLive.fundingRate) || 0,
                  fearGreed: {
                    value: Number(cachedLive.fearGreed?.value) || 50,
                    classification: cachedLive.fearGreed?.classification,
                    labelVi: cachedLive.fearGreed?.labelVi,
                    labelEn: cachedLive.fearGreed?.labelEn,
                  },
                }
              : await getLiveMarketSnapshot();
          const res = await handleInstitutionalDerivativesEndpoint(
            env,
            url,
            liveSummary,
            corsHeaders
          );
          return await res.json();
        },
      });
    }
    if (url.pathname === '/api/v1/etf/flows' && request.method === 'GET') {
      return serveJsonWithSWR({
        db: env.DB,
        ctx,
        cacheKey: 'etf_flows_live_v4',
        freshTtlMs: 1800_000, // 30m fresh TTL (US ETF settles once per NY trading day)
        maxStaleMs: 24 * 3600_000,
        bypassCache: bypassSwr,
        corsHeaders,
        browserCacheMaxAgeSec: 300,
        shouldCache: (data) =>
          data?.source !== 'unavailable' &&
          (Math.abs(data?.dayNetInflowMillionsUSD ?? 0) > 0.001 ||
            Object.values(data?.perFundLatestMillionsUSD || {}).some((v) => Math.abs(Number(v) || 0) > 0.001)),
        isValidCached: (data) =>
          data?.source !== 'unavailable' &&
          data?.flow30dMillionsUSD === etfMonth(data?.dailyHistory,data?.latestDateIso).total &&
          (Math.abs(data?.dayNetInflowMillionsUSD ?? 0) > 0.001 ||
            Object.values(data?.perFundLatestMillionsUSD || {}).some((v) => Math.abs(Number(v) || 0) > 0.001)),
        producer: async () => {
          const live = await getLiveMarketSnapshot();
          const fresh = await fetchLiveUsSpotEtfFlows(live.price);
          return accumulateEtfHistoryInD1(env.DB, fresh, live.price);
        },
      });
    }
    if (url.pathname === '/api/v1/reports') {
      if (request.method !== 'GET') {
        if (!isAdminReq) {
          return new Response(
            JSON.stringify({ error: 'Unauthorized: admin secret required to publish research reports.' }),
            { status: 401, headers: corsHeaders }
          );
        }
        const ip = getClientIp(request);
        const rl = await checkEdgeRateLimit(env.DB, env, `reports_post:${ip}`, 20, 10 * 60_000, { failClosed: true });
        if (!rl.allowed) {
          return new Response(JSON.stringify({ error: rl.unavailable ? 'Rate limiter unavailable.' : 'Rate limit exceeded for report creation.' }), {
            status: rl.unavailable ? 503 : 429,
            headers: { ...corsHeaders, 'Retry-After': String(rl.retryAfterSec) },
          });
        }
      }
      return handleReportsEndpoint(request, env, corsHeaders);
    }
    if (url.pathname === '/api/v1/experiments') {
      if (request.method !== 'GET') {
        if (!isAdminReq) {
          return new Response(
            JSON.stringify({ error: 'Unauthorized: admin secret required to persist research experiments.' }),
            { status: 401, headers: corsHeaders }
          );
        }
        const ip = getClientIp(request);
        const rl = await checkEdgeRateLimit(env.DB, env, `experiments_post:${ip}`, 20, 10 * 60_000, { failClosed: true });
        if (!rl.allowed) {
          return new Response(JSON.stringify({ error: rl.unavailable ? 'Rate limiter unavailable.' : 'Rate limit exceeded for experiment persistence.' }), {
            status: rl.unavailable ? 503 : 429,
            headers: { ...corsHeaders, 'Retry-After': String(rl.retryAfterSec) },
          });
        }
      }
      return handleExperimentsEndpoint(request, env, corsHeaders);
    }
    if (url.pathname === '/api/v1/telemetry/history' && request.method === 'GET') {
      return handleTelemetryHistoryEndpoint(env, corsHeaders);
    }
    if (url.pathname === '/api/v1/features/pit' && request.method === 'GET') {
      const daysParam = Number(url.searchParams.get('days'));
      const days = Number.isFinite(daysParam) && daysParam > 0 ? Math.min(365, Math.floor(daysParam)) : 90;
      const snapshots = await readD1PitFeatureSnapshots(env.DB, days);
      return new Response(
        JSON.stringify({
          asset: 'BTC/USDT',
          storage: 'cloudflare_d1_pit_feature_store',
          days,
          count: snapshots.length,
          snapshots,
        }),
        { headers: { ...corsHeaders, 'Cache-Control': 'public, max-age=120' } }
      );
    }
    if (url.pathname === '/api/v1/verify/proof' && request.method === 'GET') {
      try {
        const latestMetric = await env.DB.prepare(
          'SELECT close_price, confluence_score FROM daily_metrics ORDER BY date DESC LIMIT 1'
        ).first<{ close_price: number; confluence_score: number }>();
        const refSpot =
          latestMetric?.close_price && latestMetric.close_price > 1000
            ? latestMetric.close_price
            : 65000;
        const refScore = latestMetric?.confluence_score ?? 68.0;
        const calibratedProb90D = Number(
          Math.max(0.25, Math.min(0.84, 0.35 + (refScore / 100) * 0.45)).toFixed(3)
        );
        const ledger = await syncAndVerifyForecastLedger(
          env.DB,
          refSpot,
          44.5,
          refScore,
          calibratedProb90D,
          undefined,
          undefined,
          true
        );
        const [wfCached, otsAnchor, dailyMetricsRes, shockEventsRes, extendedLedgerRes, terminalStateCached] =
          await Promise.all([
            readD1EdgeCache<WalkForwardBrierAudit>(env.DB, 'walk_forward_brier_v3').catch(() => null),
            readOtsAnchor(env.DB, ledger.merkleRoot).catch(() => null),
            env.DB.prepare('SELECT date, close_price FROM daily_metrics ORDER BY date DESC LIMIT 365')
              .all<DailyCloseInput>()
              .catch(() => ({ results: [] as DailyCloseInput[] })),
            env.DB.prepare(
              'SELECT id, timestamp, category, headline, btc_price_at_event, pct_change_1h, is_bear_trap FROM macro_shock_events WHERE is_bear_trap = 1 ORDER BY timestamp DESC LIMIT 20'
            )
              .all<ShockEventInput>()
              .catch(() => ({ results: [] as ShockEventInput[] })),
            env.DB.prepare(
              'SELECT idx, date_utc, timestamp_utc, model_ver_hash, prev_entry_hash, entry_hash, spot_price, dvol, confluence_score, calibrated_prob_90d, brier_skill_score, quantiles_30d_json, quantiles_90d_json, events_json FROM forecast_ledger ORDER BY idx DESC LIMIT 180'
            )
              .all<{
                idx: number;
                date_utc: string;
                timestamp_utc: string;
                model_ver_hash: string;
                prev_entry_hash: string;
                entry_hash: string;
                spot_price: number;
                dvol: number;
                confluence_score: number;
                calibrated_prob_90d: number;
                brier_skill_score: number;
                quantiles_30d_json: string;
                quantiles_90d_json: string;
                events_json: string;
              }>()
              .catch(() => ({ results: [] })),
            readD1EdgeCache<{ live?: { price?: number } }>(env.DB, 'terminal_state_v4').catch(() => null),
          ]);

        const targetDate = (url.searchParams.get('date') || '').trim().slice(0, 10);
        const matchedEntry = targetDate
          ? ledger.entries.find((e) => e.dateUtc === targetDate) ?? null
          : ledger.entries[0] ?? null;

        let trackEntriesAsc: EdgeForecastLedgerEntry[] = [...ledger.entries].reverse();
        const extRows = extendedLedgerRes?.results || [];
        if (extRows.length > trackEntriesAsc.length) {
          try {
            trackEntriesAsc = [...extRows].reverse().map((r) => ({
              index: r.idx,
              dateUtc: r.date_utc,
              timestampUtc: r.timestamp_utc,
              modelVerHash: r.model_ver_hash,
              prevEntryHash: r.prev_entry_hash,
              entryHash: r.entry_hash,
              currentPrice: r.spot_price,
              dvol: r.dvol,
              confluenceScore: r.confluence_score,
              calibratedProb90D: r.calibrated_prob_90d,
              brierSkillScore: r.brier_skill_score,
              quantiles30D: JSON.parse(r.quantiles_30d_json) as QuantileBand,
              quantiles90D: JSON.parse(r.quantiles_90d_json) as QuantileBand,
              events: JSON.parse(r.events_json) as ForecastEventsPayload,
            }));
          } catch {
            trackEntriesAsc = [...ledger.entries].reverse();
          }
        }

        const cachedLivePrice = Number(terminalStateCached?.data?.live?.price);
        const liveSpotUsd =
          Number.isFinite(cachedLivePrice) && cachedLivePrice > 1000 ? cachedLivePrice : refSpot;

        const trackRecord = computeLiveTrackRecord({
          entriesAsc: trackEntriesAsc,
          dailyMetrics: dailyMetricsRes?.results || [],
          shockEvents: shockEventsRes?.results || [],
          liveSpotUsd,
        });

        const formatOtsAnchor = (a: OtsAnchorRecord | null) =>
          a
            ? {
                merkleRoot: a.merkle_root,
                anchoredDateUtc: a.anchored_date_utc,
                leafCount: a.leaf_count,
                calendarUrl: a.calendar_url,
                status: a.status,
                downloadUrl: `/api/v1/verify/ots?root=${a.merkle_root}`,
                createdAtUtc: new Date(a.created_at).toISOString(),
                bitcoinTxid: a.bitcoin_txid ?? null,
                bitcoinBlockHeight: a.bitcoin_block_height ?? null,
                bitcoinBlockHash: a.bitcoin_block_hash ?? null,
                bitcoinBlockTimeUtc: a.bitcoin_block_time_utc ?? null,
                upgradedAtUtc: a.upgraded_at ? new Date(a.upgraded_at).toISOString() : null,
                bitcoinHeaderVerified: a.status === 'BITCOIN_BLOCK_CONFIRMED',
                mempoolTxUrl: a.bitcoin_txid ? `https://mempool.space/tx/${a.bitcoin_txid}` : null,
                mempoolBlockUrl: a.bitcoin_block_hash
                  ? `https://mempool.space/block/${a.bitcoin_block_hash}`
                  : a.bitcoin_block_height
                  ? `https://mempool.space/block/${a.bitcoin_block_height}`
                  : null,
              }
            : null;

        // Opportunistically check OTS calendar upgrade in background if still unconfirmed & > 5 min since last check
        if (
          otsAnchor &&
          otsAnchor.status !== 'BITCOIN_BLOCK_CONFIRMED' &&
          Date.now() - (otsAnchor.upgraded_at || otsAnchor.created_at) > 5 * 60_000
        ) {
          ctx.waitUntil(upgradeOtsAnchorRecord(env.DB, otsAnchor).catch(() => null));
        }

        // Guarantee /api/v1/verify/proof never returns walkForwardAudit: null if D1 cache expired or cold
        let resolvedWfAudit = wfCached?.data ?? null;
        if (!resolvedWfAudit || resolvedWfAudit.status !== 'verified_causal_walk_forward') {
          const computedWf = await fetchLiveWalkForwardBrierAudit().catch(() => null);
          if (computedWf?.status === 'verified_causal_walk_forward') {
            resolvedWfAudit = computedWf;
            ctx.waitUntil(writeD1EdgeCache(env.DB, 'walk_forward_brier_v3', computedWf));
          }
        } else if (wfCached && Date.now() - wfCached.updatedAt > 6 * 3600_000) {
          ctx.waitUntil(
            fetchLiveWalkForwardBrierAudit()
              .then((fresh) => {
                if (fresh.status === 'verified_causal_walk_forward') {
                  return writeD1EdgeCache(env.DB, 'walk_forward_brier_v3', fresh);
                }
              })
              .catch(() => {})
          );
        }

        return new Response(
          JSON.stringify({
            ...ledger,
            walkForwardAudit: resolvedWfAudit,
            trackRecord,
            matchedEntry,
            otsAnchor: formatOtsAnchor(otsAnchor),
            anchorProtocol: {
              standard: 'OpenTimestamps / Bitcoin Merkle Root Anchor',
              cadence: 'weekly_sunday_0005_utc',
              proofSpec: ledger.proofSpec,
              merkleRoot: ledger.merkleRoot,
              leafCount: ledger.merkleLeafCount,
              canonicalFormula:
                'SHA256(JSON.stringify({index,time,ver,prev,price,dvol,score,p90,bss,q30,q90,ev}))',
              merkleFormula: 'Pairwise SHA256(left + ":" + right) over ascending entryHash leaves',
              writePolicy: 'STRICT_SERVER_CRON_ONLY_READ_ONLY_PUBLIC_API',
            },
            verifiedAtUtc: new Date().toISOString(),
          }),
          { headers: { ...corsHeaders, 'Cache-Control': 'public, max-age=60' } }
        );
      } catch (err: any) {
        return new Response(
          JSON.stringify({ error: err?.message || 'Failed to build proof bundle' }),
          { status: 500, headers: corsHeaders }
        );
      }
    }
    if (url.pathname === '/api/v1/verify/strategy-gates' && request.method === 'GET') {
      try {
        const { readStrategyGateEvents } = await import('./services/strategyGateLedgerService');
        const limit = Number(url.searchParams.get('limit') || '30');
        const events = await readStrategyGateEvents(env.DB, Number.isFinite(limit) ? limit : 30);
        return new Response(
          JSON.stringify({
            events,
            count: events.length,
            hash_algorithm: 'SHA-256',
            writePolicy: 'STRICT_SERVER_CRON_ONLY_READ_ONLY_PUBLIC_API',
          }),
          { headers: { ...corsHeaders, 'Cache-Control': 'public, max-age=60' } }
        );
      } catch (err: any) {
        return new Response(
          JSON.stringify({ error: err?.message || 'Failed to read strategy gate events' }),
          { status: 500, headers: corsHeaders }
        );
      }
    }
    if (url.pathname === '/api/v1/verify/ots' && request.method === 'GET') {
      const ip = getClientIp(request);
      const rl = await checkEdgeRateLimit(env.DB, env, `verify_ots:${ip}`, 15, 60_000);
      if (!rl.allowed) {
        return new Response(JSON.stringify({ error: 'Rate limit reached for OTS proof download.' }), {
          status: 429,
          headers: { ...corsHeaders, 'Retry-After': String(rl.retryAfterSec) },
        });
      }
      try {
        const reqRoot = (url.searchParams.get('root') || '').trim().toLowerCase();
        if (reqRoot && !/^[0-9a-f]{64}$/.test(reqRoot)) {
          return new Response(JSON.stringify({ error: 'Invalid Merkle Root hex format' }), {
            status: 400,
            headers: corsHeaders,
          });
        }
        let anchor = await readOtsAnchor(env.DB, reqRoot || undefined);
        if (!anchor || (reqRoot && anchor.merkle_root !== reqRoot)) {
          // If caller asks for the current live ledger Merkle Root and it isn't anchored yet, submit once to OTS calendar
          const ledger = await syncAndVerifyForecastLedger(
            env.DB,
            65000,
            44.5,
            68,
            0.65,
            undefined,
            undefined,
            true
          );
          const targetRoot = reqRoot && reqRoot === ledger.merkleRoot ? reqRoot : ledger.merkleRoot;
          if (!reqRoot || reqRoot === ledger.merkleRoot) {
            anchor = await anchorAndPersistOtsMerkleRoot(
              env.DB,
              targetRoot,
              ledger.merkleLeafCount,
              ledger.entries[0]?.dateUtc || new Date().toISOString().slice(0, 10)
            );
          }
        }
        if (!anchor || !anchor.ots_proof_b64) {
          return new Response(
            JSON.stringify({ error: 'OpenTimestamps .ots proof unavailable for requested Merkle Root' }),
            { status: 404, headers: corsHeaders }
          );
        }
        const rawBytes = base64ToBytes(anchor.ots_proof_b64);
        return new Response(rawBytes.buffer as ArrayBuffer, {
          status: 200,
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/octet-stream',
            'Content-Disposition': `attachment; filename="btc-quant-merkle-${anchor.merkle_root.slice(0, 12)}.ots"`,
            'X-OTS-Merkle-Root': anchor.merkle_root,
            'X-OTS-Calendar': anchor.calendar_url,
            'Cache-Control': 'public, max-age=300',
          },
        });
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err?.message || 'OTS proof error' }), {
          status: 500,
          headers: corsHeaders,
        });
      }
    }
    if (url.pathname === '/api/v1/verify/ots/upgrade' && request.method === 'POST') {
      const ip = getClientIp(request);
      const rl = await checkEdgeRateLimit(env.DB, env, `verify_ots_upgrade:${ip}`, 10, 60_000);
      if (!rl.allowed) {
        return new Response(JSON.stringify({ error: 'Rate limit reached for OTS upgrade check.' }), {
          status: 429,
          headers: { ...corsHeaders, 'Retry-After': String(rl.retryAfterSec) },
        });
      }
      try {
        const reqRoot = (url.searchParams.get('root') || '').trim().toLowerCase();
        if (reqRoot && !/^[0-9a-f]{64}$/.test(reqRoot)) {
          return new Response(JSON.stringify({ error: 'Invalid Merkle Root hex format' }), {
            status: 400,
            headers: corsHeaders,
          });
        }
        const existing = await readOtsAnchor(env.DB, reqRoot || undefined);
        if (!existing) {
          return new Response(JSON.stringify({ error: 'No OpenTimestamps anchor found yet.' }), {
            status: 404,
            headers: corsHeaders,
          });
        }
        const upgraded = await upgradeOtsAnchorRecord(env.DB, existing);
        return new Response(
          JSON.stringify({
            otsAnchor: {
              merkleRoot: upgraded.merkle_root,
              anchoredDateUtc: upgraded.anchored_date_utc,
              leafCount: upgraded.leaf_count,
              calendarUrl: upgraded.calendar_url,
              status: upgraded.status,
              downloadUrl: `/api/v1/verify/ots?root=${upgraded.merkle_root}`,
              createdAtUtc: new Date(upgraded.created_at).toISOString(),
              bitcoinTxid: upgraded.bitcoin_txid ?? null,
              bitcoinBlockHeight: upgraded.bitcoin_block_height ?? null,
              bitcoinBlockHash: upgraded.bitcoin_block_hash ?? null,
              bitcoinBlockTimeUtc: upgraded.bitcoin_block_time_utc ?? null,
              upgradedAtUtc: upgraded.upgraded_at ? new Date(upgraded.upgraded_at).toISOString() : null,
              bitcoinHeaderVerified: upgraded.status === 'BITCOIN_BLOCK_CONFIRMED',
              mempoolTxUrl: upgraded.bitcoin_txid
                ? `https://mempool.space/tx/${upgraded.bitcoin_txid}`
                : null,
              mempoolBlockUrl: upgraded.bitcoin_block_hash
                ? `https://mempool.space/block/${upgraded.bitcoin_block_hash}`
                : upgraded.bitcoin_block_height
                ? `https://mempool.space/block/${upgraded.bitcoin_block_height}`
                : null,
            },
            checkedAtUtc: new Date().toISOString(),
          }),
          { headers: { ...corsHeaders, 'Cache-Control': 'no-store' } }
        );
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err?.message || 'OTS upgrade failed' }), {
          status: 500,
          headers: corsHeaders,
        });
      }
    }
    if (url.pathname === '/api/v1/wallet/watch' && request.method === 'GET') {
      const ip = getClientIp(request);
      const rl = await checkEdgeRateLimit(env.DB, env, `wallet_watch:${ip}`, 30, 60_000);
      if (!rl.allowed) {
        return new Response(
          JSON.stringify({ error: 'Watch-only wallet lookup rate limit reached. Retry shortly.' }),
          { status: 429, headers: { ...corsHeaders, 'Retry-After': String(rl.retryAfterSec) } }
        );
      }
      const rawAddress = (url.searchParams.get('address') || '').trim();
      const validation = validateBitcoinWatchAddress(rawAddress);
      if (!validation.valid) {
        return new Response(
          JSON.stringify({
            error: validation.reason || 'Invalid Bitcoin address',
            kind: validation.kind,
          }),
          { status: 400, headers: corsHeaders }
        );
      }
      return serveJsonWithSWR({
        db: env.DB,
        ctx,
        cacheKey: `watch_wallet_v1:${validation.normalized}`,
        freshTtlMs: 60_000,
        maxStaleMs: 3600_000,
        bypassCache: bypassSwr,
        corsHeaders,
        browserCacheMaxAgeSec: 30,
        producer: () => fetchWatchOnlyAddressStats(validation.normalized),
      });
    }
    if (url.pathname === '/api/v1/network/mempool' && request.method === 'GET') {
      return serveJsonWithSWR({
        db: env.DB,
        ctx,
        cacheKey: 'network_mempool_v2',
        freshTtlMs: 60_000,
        maxStaleMs: 3600_000,
        bypassCache: bypassSwr,
        corsHeaders,
        browserCacheMaxAgeSec: 30,
        shouldCache: (data) => data?.source === 'mempool_edge_live' && data?.hasDifficultyLive !== false,
        producer: async () => {
          const prev = await readD1EdgeCache<any>(env.DB, 'network_mempool_v2').catch(() => null);
          return fetchLiveMempoolNetworkSnapshot(prev?.data ?? null);
        },
      });
    }
    if (url.pathname === '/api/v1/derivatives/microstructure' && request.method === 'GET') {
      return serveJsonWithSWR({
        db: env.DB,
        ctx,
        cacheKey: 'derivatives_microstructure_v1',
        freshTtlMs: 120_000,
        maxStaleMs: 3600_000,
        bypassCache: bypassSwr,
        corsHeaders,
        browserCacheMaxAgeSec: 60,
        shouldCache: (data) => data?.source !== 'fallback_model',
        producer: () => fetchLiveDerivativesMicrostructureSnapshot(),
      });
    }
    if (url.pathname === '/api/v1/deribit/strike-walls' && request.method === 'GET') {
      const rawExpiry = (url.searchParams.get('expiry') || 'ALL').trim().toUpperCase();
      const safeExpiry =
        rawExpiry === 'ALL' || /^\d{1,2}[A-Z]{3}\d{2}$/.test(rawExpiry) ? rawExpiry : 'ALL';
      return serveJsonWithSWR({
        db: env.DB,
        ctx,
        cacheKey: `deribit_strike_walls_v1_${safeExpiry}`,
        freshTtlMs: 300_000, // 5m fresh edge cache
        maxStaleMs: 24 * 3600_000, // 24h D1 LKG safety net
        bypassCache: bypassSwr,
        corsHeaders,
        browserCacheMaxAgeSec: 120,
        shouldCache: (data) => (data?.totalCallOiBtc ?? 0) + (data?.totalPutOiBtc ?? 0) > 0,
        producer: async () => {
          const cachedState = await readD1EdgeCache<{ live?: { price?: number } }>(
            env.DB,
            'terminal_state_v4'
          ).catch(() => null);
          const fallbackSpot =
            Number(cachedState?.data?.live?.price) > 1000
              ? Number(cachedState!.data.live!.price)
              : (await getLiveMarketSnapshot()).price;
          return fetchDeribitStrikeWalls(safeExpiry, fallbackSpot);
        },
      });
    }
    if (url.pathname === '/api/v1/alerts/personal-state' && request.method === 'GET') {
      const { PERSONAL_ALERTS_STATE_KEY } = await import('./cron/personalAlerts');
      const row = await readD1EdgeCache<Record<string, unknown>>(env.DB, PERSONAL_ALERTS_STATE_KEY).catch(() => null);
      return new Response(
        JSON.stringify({ ok: true, state: row?.data ?? null, updatedAt: row?.updatedAt ?? null }),
        { status: 200, headers: { ...corsHeaders, 'Cache-Control': 'no-store' } }
      );
    }
    if (url.pathname === '/api/v1/ledger/v2' && request.method === 'GET') {
      const { handleLedgerV2Endpoint } = await import('./services/ledgerV2Service');
      return handleLedgerV2Endpoint(url, env, corsHeaders);
    }
    if (url.pathname === '/api/v1/audit/data-integrity' && request.method === 'GET') {
      const simulateOutage = url.searchParams.get('simulateOutage') === '1';
      const forceRefresh = url.searchParams.get('refresh') === '1' || bypassSwr;
      if (simulateOutage || forceRefresh) {
        try {
          const fresh = await runAndPersistDataIntegrityAudit(env, { simulateOutage });
          return new Response(JSON.stringify(fresh), {
            headers: {
              ...corsHeaders,
              'Cache-Control': 'no-store',
            },
          });
        } catch (err: any) {
          return new Response(JSON.stringify({ error: err?.message || 'Layer 1 audit failed' }), {
            status: 500,
            headers: corsHeaders,
          });
        }
      }
      return serveJsonWithSWR({
        db: env.DB,
        ctx,
        cacheKey: LAYER1_AUDIT_CACHE_KEY,
        freshTtlMs: 15 * 60_000,
        maxStaleMs: 24 * 3600_000,
        bypassCache: false,
        corsHeaders,
        browserCacheMaxAgeSec: 60,
        shouldCache: (d: Layer1DataIntegrityReport) => Array.isArray(d?.checks) && d.checks.length >= 4,
        producer: () => runAndPersistDataIntegrityAudit(env, { simulateOutage: false }),
      });
    }
    if (url.pathname === '/api/v1/candles/history' && request.method === 'GET') {
      return handleHistoricalCandlesEndpoint(url, corsHeaders, ctx);
    }
    if (url.pathname === '/api/v1/og-card' && request.method === 'GET') {
      try {
        const lang: Locale = url.searchParams.get('lang') === 'en' ? 'en' : 'vi';
        const theme: 'dark' | 'light' =
          url.searchParams.get('theme') === 'light' ? 'light' : 'dark';
        const format = url.searchParams.get('format') === 'json' ? 'json' : 'svg';
        const snapshot = await collectOgCardSnapshot(env);

        if (format === 'json') {
          return new Response(JSON.stringify(snapshot), {
            status: 200,
            headers: {
              ...corsHeaders,
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'public, max-age=120, stale-while-revalidate=600',
            },
          });
        }

        const svg = renderOgCardSvg(snapshot, lang, theme);
        return new Response(svg, {
          status: 200,
          headers: {
            ...corsHeaders,
            'Content-Type': 'image/svg+xml; charset=utf-8',
            'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'public, max-age=120, stale-while-revalidate=600',
            'X-Bitcoin-Block-Height': snapshot.bitcoinBlockHeight
              ? String(snapshot.bitcoinBlockHeight)
              : 'pending',
          },
        });
      } catch (err: any) {
        return new Response(
          JSON.stringify({ error: err?.message || 'Failed to render dynamic OG card' }),
          { status: 500, headers: corsHeaders }
        );
      }
    }
    if (url.pathname === '/api/v4/health' && request.method === 'GET') {
      let lastSnapshotTsUtc: string | null = null;
      try {
        const row = await env.DB.prepare(
          'SELECT updated_at_utc FROM market_snapshots_1h ORDER BY ts_hour DESC LIMIT 1'
        ).first<{ updated_at_utc?: string | null }>();
        if (typeof row?.updated_at_utc === 'string' && row.updated_at_utc) {
          lastSnapshotTsUtc = row.updated_at_utc;
        }
      } catch {
        // Fallback to cache key below
      }
      if (!lastSnapshotTsUtc) {
        const cached = await readD1EdgeCache<{ updatedAtUtc?: string }>(
          env.DB,
          'atoryn_v4_market_latest'
        ).catch(() => null);
        if (typeof cached?.data?.updatedAtUtc === 'string' && cached.data.updatedAtUtc) {
          lastSnapshotTsUtc = cached.data.updatedAtUtc;
        }
      }
      return new Response(
        JSON.stringify({
          status: 'ok',
          worker_name: 'btc-macro-edge-worker',
          schema_version: 'v4.1',
          last_snapshot_ts_utc: lastSnapshotTsUtc,
        }),
        {
          status: 200,
          headers: {
            ...corsHeaders,
            'Cache-Control': 'public, max-age=30',
          },
        }
      );
    }
    if (url.pathname === '/api/v4/market/latest' && request.method === 'GET') {
      try {
        let payload = await readLatestAtorynV4Market(env);
        if (!payload) {
          payload = await handleV4HourlyCron(env);
        }
        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: {
            ...corsHeaders,
            'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
          },
        });
      } catch (err: any) {
        return new Response(
          JSON.stringify({ ok: false, error: err?.message || 'Failed to compute v4 market snapshot' }),
          { status: 500, headers: corsHeaders }
        );
      }
    }
    if (url.pathname === '/api/v4/market/refresh' && request.method === 'POST') {
      if (!isAdminReq) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401,
          headers: corsHeaders,
        });
      }
      try {
        const payload = await handleV4HourlyCron(env);
        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: { ...corsHeaders, 'Cache-Control': 'no-store' },
        });
      } catch (err: any) {
        return new Response(
          JSON.stringify({ ok: false, error: err?.message || 'Failed to refresh v4 market snapshot' }),
          { status: 500, headers: corsHeaders }
        );
      }
    }
    if (url.pathname === '/api/v4/markov-params' && request.method === 'POST') {
      if (!isAdminReq) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401,
          headers: corsHeaders,
        });
      }
      try {
        const body = await request.json().catch(() => null);
        const validation = validateMarkovParamsV4(body);
        if (!validation.ok) {
          return new Response(JSON.stringify({ ok: false, error: validation.error }), {
            status: 400,
            headers: corsHeaders,
          });
        }
        const updatedAtUtc = await upsertMarkovParamsV4(env.DB, validation.params);
        return new Response(
          JSON.stringify({ ok: true, updatedAtUtc, params: validation.params }),
          { status: 200, headers: { ...corsHeaders, 'Cache-Control': 'no-store' } }
        );
      } catch (err: any) {
        return new Response(
          JSON.stringify({ ok: false, error: err?.message || 'Failed to save Markov params' }),
          { status: 500, headers: corsHeaders }
        );
      }
    }
    if (url.pathname === '/api/health') {
      return new Response(JSON.stringify({ status: 'ok', time: Date.now() }), {
        headers: corsHeaders,
      });
    }

    return new Response(JSON.stringify({ error: 'Endpoint Not Found' }), {
      status: 404,
      headers: corsHeaders,
    });
  },

  async queue(batch: MessageBatch<{version:number; events: unknown[]}>, env: Env) {
    for (const msg of batch.messages) {
      if (msg.body.version !== 1 || !Array.isArray(msg.body.events)) throw Error('Unsupported news schema');
      const incoming = convertThunderFeedBriefToCatalysts(msg.body).filter(i => i.risk?.verified && (i.risk.shock || isExplicitCorrection(i.title)));
      if (!incoming.length) continue;
      for (const item of incoming) item.quantAxes = evaluateBtcCatalystAxes(item);
      const prior = await readD1EdgeCache<InstitutionalNewsItem[]>(env.DB, NEWS_CACHE_KEY);
      const previous = prior?.data || [];
      const active = await activeNews(env.DB,[...incoming,...previous]);
      const updates = incoming.filter(i=>active.includes(i));
      const retained = previous.filter(i=>active.includes(i));
      const merged = clusterCatalystNewsItems([...updates,...retained.filter(p=>!updates.some(i=>i.id===p.id))]).slice(0,40);
      if (retained.length !== previous.length || updates.some(i=>!retained.some(p=>p.id===i.id && p.title===i.title && p.risk?.verified))) {
        const result = await env.DB.prepare(`INSERT INTO edge_json_cache(cache_key,payload_json,updated_at) VALUES(?,?,?)
          ON CONFLICT(cache_key) DO UPDATE SET payload_json=excluded.payload_json,updated_at=excluded.updated_at
          WHERE edge_json_cache.updated_at=?`).bind(NEWS_CACHE_KEY,JSON.stringify(merged),Date.now(),prior?.updatedAt || 0).run();
        if (!result.meta.changes) throw new Error('Concurrent news refresh');
      }
      await dispatchNews(env,updates);
    }
  },

  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    const { measureCron } = await import('./core/cronUsage');
    const job = scheduledTask(event.cron, event.scheduledTime);
    if (!job) return;
    ctx.waitUntil(measureCron(event.cron, env, ctx, async (bindings, context) => {
      if (job === 'integrity') await handleDaily0000IntegrityAuditCron(bindings);
      else if (job === 'daily') await handleDaily0005Cron(bindings);
      else if (job === 'flash') await handle15MinCron(bindings, context);
      else if (job === 'v4_hourly') await handleV4HourlyCron(bindings);
      else if (job === 'shadow' || job === 'drift') {
        const { logShadow, logDrift } = await import('./services/shadowResearch');
        if (job === 'shadow') await logShadow(bindings.DB);
        else await logDrift(bindings.DB);
      } else await handleMaintenance(bindings, event.scheduledTime);
    }, job));
  },
};
