/**
 * Atoryn v4 Market Snapshot orchestrator:
 * - Reads active Markov parameters from D1 `markov_params_v4` (fallback `DEFAULT_MARKOV_PARAMS_V4`)
 * - Fetches OKX/Bybit orderflow + 1H closed candles and Deribit DVOL/IV Rank
 * - Computes EWMA volatility, Bayesian HMM posterior, and 3 pre-trade execution gates
 * - Persists snapshot into `market_snapshots_1h` and `edge_json_cache` (`atoryn_v4_market_latest`)
 */

import { claimD1AlertCooldown, readD1EdgeCache, writeD1EdgeCache } from '../core/edgeCache';
import type { Env } from '../core/types';
import {
  computeEwmaVol1h,
  DEFAULT_MARKOV_PARAMS_V4,
  evaluatePreTradeGates,
  runMarkovFilterSeries,
  validateMarkovParamsV4,
  type MarkovParamsV4,
  type MarkovStateV4,
} from '../quant/markovV4';
import { sendTelegramMessage } from '../telegram/telegramClient';
import { computeDvolPreShock, computeIvRank365d, computeVrp, fetchDvolV4 } from './dvolV4';
import { fetchOrderflowV4 } from './orderflowV4';

export const ATORYN_V4_LATEST_CACHE_KEY = 'atoryn_v4_market_latest';
const DEFAULT_OWNER_CHAT_ID = '1962417775';
const V4_SIGNAL_COOLDOWN_MS = 4 * 3600_000;

export interface AtorynV4MarketPayload {
  ok: true;
  tsHour: number;
  updatedAtUtc: string;
  priceUsd: number | null;
  orderflow: {
    oiBtc: number | null;
    oiBtcChg24hPct: number | null;
    spotDelta1hBtc: number | null;
    perpDelta1hBtc: number | null;
    spotCvd24hBtc: number | null;
    perpCvd24hBtc: number | null;
    obImbSpot2Pct: number | null;
    obImbPerp2Pct: number | null;
    obImbalance2Pct: number | null;
    spotLeading: boolean;
    dailyVolRatio: number | null;
    return24hPct: number;
    absorptionWarning: boolean;
    source: string;
  };
  dvol: {
    dvol30d: number | null;
    expectedDailyMovePct: number | null;
    ivRank365d: number | null;
    dvolChange4h: number | null;
    dvolPreShock: boolean;
    vrp: number | null;
    source: string;
  };
  vol: {
    ewmaSigma1h: number;
    sigmaAnn: number;
    volShockRatio: number;
    barZscore: number;
  };
  markov: {
    state: MarkovStateV4;
    probs: {
      down: number;
      range: number;
      up: number;
    };
    probThreshold: number;
    version: string;
  };
  gates: {
    passCount: number;
    total: 3;
    trend: boolean;
    noShock: boolean;
    costEdge: boolean;
  };
}

function roundNum(v: number | null, decimals: number): number | null {
  if (v == null || !Number.isFinite(v)) return null;
  const f = 10 ** decimals;
  return Math.round(v * f) / f;
}

export async function loadActiveMarkovParamsV4(db: D1Database): Promise<MarkovParamsV4> {
  try {
    const row = await db
      .prepare('SELECT params_json FROM markov_params_v4 WHERE id = 1')
      .first<{ params_json?: string }>();
    if (!row?.params_json) return DEFAULT_MARKOV_PARAMS_V4;
    const parsed = JSON.parse(row.params_json);
    const validated = validateMarkovParamsV4(parsed);
    return validated.ok ? validated.params : DEFAULT_MARKOV_PARAMS_V4;
  } catch {
    return DEFAULT_MARKOV_PARAMS_V4;
  }
}

export async function upsertMarkovParamsV4(
  db: D1Database,
  params: MarkovParamsV4,
  nowMs = Date.now()
): Promise<string> {
  const updatedAtUtc = new Date(nowMs).toISOString();
  await db
    .prepare(
      `INSERT INTO markov_params_v4 (id, params_json, updated_at_utc)
       VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         params_json = excluded.params_json,
         updated_at_utc = excluded.updated_at_utc`
    )
    .bind(JSON.stringify(params), updatedAtUtc)
    .run();
  return updatedAtUtc;
}

export async function readOiBtc24hAgo(
  db: D1Database,
  tsHour: number
): Promise<number | null> {
  try {
    const targetTs = tsHour - 24 * 3600;
    const row = await db
      .prepare(
        `SELECT oi_btc FROM market_snapshots_1h
         WHERE ts_hour BETWEEN ? AND ? AND oi_btc IS NOT NULL
         ORDER BY ABS(ts_hour - ?) ASC
         LIMIT 1`
      )
      .bind(targetTs - 7200, targetTs + 7200, targetTs)
      .first<{ oi_btc?: number | null }>();
    const v = Number(row?.oi_btc);
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

export async function readDvolHistoryFromD1(
  db: D1Database,
  tsHour: number
): Promise<{
  dvol4hAgo: number | null;
  recentDvols: number[];
  prevState: { markovState: string | null; gatesPassCount: number | null } | null;
}> {
  let dvol4hAgo: number | null = null;
  let recentDvols: number[] = [];
  let prevState: { markovState: string | null; gatesPassCount: number | null } | null = null;

  try {
    const target4h = tsHour - 4 * 3600;
    const [row4h, recentRows, prevRow] = await Promise.all([
      db
        .prepare(
          `SELECT dvol_30d FROM market_snapshots_1h
           WHERE ts_hour BETWEEN ? AND ? AND dvol_30d IS NOT NULL
           ORDER BY ABS(ts_hour - ?) ASC
           LIMIT 1`
        )
        .bind(tsHour - 5 * 3600, tsHour - 3 * 3600, target4h)
        .first<{ dvol_30d?: number | null }>(),
      db
        .prepare(
          `SELECT dvol_30d FROM market_snapshots_1h
           WHERE dvol_30d IS NOT NULL
           ORDER BY ts_hour DESC
           LIMIT 365`
        )
        .all<{ dvol_30d?: number | null }>(),
      db
        .prepare(
          `SELECT markov_state, gates_pass_count FROM market_snapshots_1h
           WHERE ts_hour < ?
           ORDER BY ts_hour DESC
           LIMIT 1`
        )
        .bind(tsHour)
        .first<{ markov_state?: string | null; gates_pass_count?: number | null }>(),
    ]);

    const v4h = Number(row4h?.dvol_30d);
    if (Number.isFinite(v4h) && v4h > 0) dvol4hAgo = v4h;
    recentDvols = (recentRows.results ?? [])
      .map((r) => Number(r.dvol_30d))
      .filter((v) => Number.isFinite(v) && v > 0);
    if (prevRow) {
      prevState = {
        markovState: prevRow.markov_state ?? null,
        gatesPassCount:
          prevRow.gates_pass_count != null && Number.isFinite(Number(prevRow.gates_pass_count))
            ? Number(prevRow.gates_pass_count)
            : null,
      };
    }
  } catch {
    // Non-fatal on cold or partial D1 schemas
  }

  return { dvol4hAgo, recentDvols, prevState };
}

export function shouldTriggerV4HourlyAlert(
  prevState: { markovState: string | null } | null,
  payload: AtorynV4MarketPayload
): { trigger: boolean; reasons: Array<'dvol_pre_shock' | 'regime_flip_3_of_3'> } {
  const reasons: Array<'dvol_pre_shock' | 'regime_flip_3_of_3'> = [];
  if (payload.dvol.dvolPreShock === true) {
    reasons.push('dvol_pre_shock');
  }
  if (
    payload.gates.passCount === 3 &&
    payload.markov.state !== 'RANGE' &&
    prevState?.markovState != null &&
    payload.markov.state !== prevState.markovState
  ) {
    reasons.push('regime_flip_3_of_3');
  }
  return { trigger: reasons.length > 0, reasons };
}

function formatV4OwnerAlertHtml(
  payload: AtorynV4MarketPayload,
  reasons: Array<'dvol_pre_shock' | 'regime_flip_3_of_3'>
): string {
  const spotStr =
    payload.priceUsd != null ? `$${Math.round(payload.priceUsd).toLocaleString('en-US')}` : '—';
  const dirVi =
    payload.markov.state === 'UP'
      ? 'TĂNG'
      : payload.markov.state === 'DOWN'
      ? 'GIẢM'
      : 'ĐI NGANG';
  const dvolStr = payload.dvol.dvol30d != null ? payload.dvol.dvol30d.toFixed(1) : '—';
  const dvolChgStr =
    payload.dvol.dvolChange4h != null
      ? `${payload.dvol.dvolChange4h >= 0 ? '+' : ''}${payload.dvol.dvolChange4h.toFixed(2)}`
      : '—';
  const moveStr =
    payload.dvol.expectedDailyMovePct != null
      ? `±${payload.dvol.expectedDailyMovePct.toFixed(2)}%`
      : '—';

  const header = reasons.includes('dvol_pre_shock')
    ? '⚡ <b>CẢNH BÁO BIẾN ĐỘNG · KỲ VỌNG TĂNG ĐỘT NGỘT</b>'
    : `🎯 <b>TÍN HIỆU ĐỔI PHA 3/3 · XU HƯỚNG ${dirVi}</b>`;
  return (
    `${header}\n` +
    `Giá BTC: <b>${spotStr}</b> · 3/3 điều kiện: <b>${payload.gates.passCount}/3</b>\n` +
    `Pha thị trường: <b>${dirVi}</b> · Biến động kỳ vọng: <b>${dvolStr}</b> (${dvolChgStr} / 4h · ${moveStr}/ngày)\n` +
    `Hành động: <b>Giảm đòn bẩy hoặc kiểm tra kế hoạch lệnh trước khi giá bùng nổ.</b>`
  );
}

export async function buildAndPersistAtorynV4Market(
  env: Env,
  nowMs = Date.now(),
  options?: { sendAlert?: boolean }
): Promise<AtorynV4MarketPayload> {
  const tsHour = Math.floor(nowMs / 3600_000) * 3600;
  const updatedAtUtc = new Date(nowMs).toISOString();

  const [markovParams, oiBtc24hAgo, dvolHist, termCache] = await Promise.all([
    loadActiveMarkovParamsV4(env.DB),
    readOiBtc24hAgo(env.DB, tsHour),
    readDvolHistoryFromD1(env.DB, tsHour),
    readD1EdgeCache<{ live?: { price?: number } }>(env.DB, 'terminal_state_v4').catch(() => null),
  ]);

  const fallbackSpot =
    Number(termCache?.data?.live?.price) > 1000
      ? Number(termCache!.data.live!.price)
      : null;

  const orderflow = await fetchOrderflowV4({
    oiBtc24hAgo,
    priceFallbackUsd: fallbackSpot,
  });

  const closes = orderflow.candles1h.map((c) => c.close);
  const ewma = computeEwmaVol1h(closes, 0.94);
  const markovOut = runMarkovFilterSeries(closes, markovParams);

  const ret4hPct = ewma.return4hPct || orderflow.return4hPct;
  const dvol = await fetchDvolV4({
    priceReturn4hPct: ret4hPct,
    spotPriceUsd: orderflow.priceUsd ?? fallbackSpot,
    db: env.DB,
    nowMs,
  });

  // Backfill dvolChange4h, dvolPreShock, and ivRank365d from D1 snapshot history when unavailable upstream.
  let dvolChange4h = dvol.dvolChange4h;
  let dvolPreShock = dvol.dvolPreShock;
  if (dvolChange4h == null && dvol.dvol30d != null && dvolHist.dvol4hAgo != null) {
    dvolChange4h = dvol.dvol30d - dvolHist.dvol4hAgo;
    dvolPreShock = computeDvolPreShock(dvolChange4h, ret4hPct);
  }
  let ivRank365d = dvol.ivRank365d;
  if (ivRank365d == null && dvol.dvol30d != null && dvolHist.recentDvols.length >= 2) {
    ivRank365d = computeIvRank365d(dvol.dvol30d, dvolHist.recentDvols);
  }
  const vrp = computeVrp(dvol.dvol30d, ewma.sigmaAnn);

  const expectedMoveBps =
    dvol.expectedDailyMovePct != null && Number.isFinite(dvol.expectedDailyMovePct)
      ? dvol.expectedDailyMovePct * 100
      : ewma.sigma1h * Math.sqrt(24) * 10_000;

  const gateResult = evaluatePreTradeGates({
    markovProbs: markovOut.probs,
    probThreshold: markovParams.probThreshold,
    volShockRatio: ewma.volShockRatio,
    barZscore: ewma.barZscore,
    expectedMoveBps,
    roundtripFeeBps: 10,
    estFundingBps: 1,
  });

  const payload: AtorynV4MarketPayload = {
    ok: true,
    tsHour,
    updatedAtUtc,
    priceUsd: roundNum(orderflow.priceUsd, 2),
    orderflow: {
      oiBtc: roundNum(orderflow.oiBtc, 4),
      oiBtcChg24hPct: roundNum(orderflow.oiBtcChg24hPct, 4),
      spotDelta1hBtc: roundNum(orderflow.spotDelta1hBtc, 4),
      perpDelta1hBtc: roundNum(orderflow.perpDelta1hBtc, 4),
      spotCvd24hBtc: roundNum(orderflow.spotCvd24hBtc, 4),
      perpCvd24hBtc: roundNum(orderflow.perpCvd24hBtc, 4),
      obImbSpot2Pct: roundNum(orderflow.obImbSpot2Pct, 6),
      obImbPerp2Pct: roundNum(orderflow.obImbPerp2Pct, 6),
      obImbalance2Pct: roundNum(orderflow.obImbPerp2Pct, 6),
      spotLeading: orderflow.spotLeading,
      dailyVolRatio: roundNum(orderflow.dailyVolRatio, 4),
      return24hPct: Number(orderflow.return24hPct.toFixed(4)),
      absorptionWarning: orderflow.absorptionWarning,
      source: orderflow.source,
    },
    dvol: {
      dvol30d: roundNum(dvol.dvol30d, 2),
      expectedDailyMovePct: roundNum(dvol.expectedDailyMovePct, 4),
      ivRank365d: roundNum(ivRank365d, 2),
      dvolChange4h: roundNum(dvolChange4h, 2),
      dvolPreShock,
      vrp,
      source: dvol.source,
    },
    vol: {
      ewmaSigma1h: Number(ewma.sigma1h.toFixed(6)),
      sigmaAnn: Number(ewma.sigmaAnn.toFixed(4)),
      volShockRatio: Number(ewma.volShockRatio.toFixed(4)),
      barZscore: Number(ewma.barZscore.toFixed(4)),
    },
    markov: {
      state: markovOut.state,
      probs: {
        down: Number(markovOut.probs.down.toFixed(6)),
        range: Number(markovOut.probs.range.toFixed(6)),
        up: Number(markovOut.probs.up.toFixed(6)),
      },
      probThreshold: markovParams.probThreshold,
      version: markovParams.version,
    },
    gates: {
      passCount: gateResult.passCount,
      total: 3,
      trend: gateResult.gates.trend,
      noShock: gateResult.gates.noShock,
      costEdge: gateResult.gates.costEdge,
    },
  };

  const payloadJson = JSON.stringify(payload);
  await env.DB.prepare(
    `INSERT INTO market_snapshots_1h (
      ts_hour, updated_at_utc, price_usd, oi_btc, oi_btc_chg_24h_pct,
      spot_delta_1h_btc, perp_delta_1h_btc, spot_cvd_24h_btc, perp_cvd_24h_btc,
      ob_imbalance_2pct, absorption_warning, dvol_30d, expected_daily_move_pct,
      iv_rank_365d, dvol_change_4h, dvol_pre_shock, ewma_sigma_1h, sigma_ann,
      vol_shock_ratio, bar_zscore, markov_state, pi_down, pi_range, pi_up,
      gates_pass_count, payload_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(ts_hour) DO UPDATE SET
      updated_at_utc = excluded.updated_at_utc,
      price_usd = excluded.price_usd,
      oi_btc = excluded.oi_btc,
      oi_btc_chg_24h_pct = excluded.oi_btc_chg_24h_pct,
      spot_delta_1h_btc = excluded.spot_delta_1h_btc,
      perp_delta_1h_btc = excluded.perp_delta_1h_btc,
      spot_cvd_24h_btc = excluded.spot_cvd_24h_btc,
      perp_cvd_24h_btc = excluded.perp_cvd_24h_btc,
      ob_imbalance_2pct = excluded.ob_imbalance_2pct,
      absorption_warning = excluded.absorption_warning,
      dvol_30d = excluded.dvol_30d,
      expected_daily_move_pct = excluded.expected_daily_move_pct,
      iv_rank_365d = excluded.iv_rank_365d,
      dvol_change_4h = excluded.dvol_change_4h,
      dvol_pre_shock = excluded.dvol_pre_shock,
      ewma_sigma_1h = excluded.ewma_sigma_1h,
      sigma_ann = excluded.sigma_ann,
      vol_shock_ratio = excluded.vol_shock_ratio,
      bar_zscore = excluded.bar_zscore,
      markov_state = excluded.markov_state,
      pi_down = excluded.pi_down,
      pi_range = excluded.pi_range,
      pi_up = excluded.pi_up,
      gates_pass_count = excluded.gates_pass_count,
      payload_json = excluded.payload_json`
  )
    .bind(
      payload.tsHour,
      payload.updatedAtUtc,
      payload.priceUsd,
      payload.orderflow.oiBtc,
      payload.orderflow.oiBtcChg24hPct,
      payload.orderflow.spotDelta1hBtc,
      payload.orderflow.perpDelta1hBtc,
      payload.orderflow.spotCvd24hBtc,
      payload.orderflow.perpCvd24hBtc,
      payload.orderflow.obImbalance2Pct,
      payload.orderflow.absorptionWarning ? 1 : 0,
      payload.dvol.dvol30d,
      payload.dvol.expectedDailyMovePct,
      payload.dvol.ivRank365d,
      payload.dvol.dvolChange4h,
      payload.dvol.dvolPreShock ? 1 : 0,
      payload.vol.ewmaSigma1h,
      payload.vol.sigmaAnn,
      payload.vol.volShockRatio,
      payload.vol.barZscore,
      payload.markov.state,
      payload.markov.probs.down,
      payload.markov.probs.range,
      payload.markov.probs.up,
      payload.gates.passCount,
      payloadJson
    )
    .run();

  await writeD1EdgeCache(env.DB, ATORYN_V4_LATEST_CACHE_KEY, payload);

  if (options?.sendAlert && env.TELEGRAM_BOT_TOKEN) {
    try {
      const check = shouldTriggerV4HourlyAlert(dvolHist.prevState, payload);
      if (check.trigger) {
        const canSend = await claimD1AlertCooldown(
          env.DB,
          'V4_HOURLY_SIGNAL',
          V4_SIGNAL_COOLDOWN_MS,
          payload.priceUsd ?? 0
        );
        if (canSend) {
          const chatId = env.TELEGRAM_ADMIN_CHAT_ID?.trim() || DEFAULT_OWNER_CHAT_ID;
          await sendTelegramMessage(
            env.TELEGRAM_BOT_TOKEN,
            chatId,
            formatV4OwnerAlertHtml(payload, check.reasons)
          );
        }
      }
    } catch {
      // Alert failure must never abort the hourly cron
    }
  }

  return payload;
}

export async function readLatestAtorynV4Market(
  env: Env
): Promise<AtorynV4MarketPayload | null> {
  try {
    const row = await env.DB.prepare(
      'SELECT payload_json FROM market_snapshots_1h ORDER BY ts_hour DESC LIMIT 1'
    ).first<{ payload_json?: string }>();
    if (row?.payload_json) {
      const parsed = JSON.parse(row.payload_json) as AtorynV4MarketPayload;
      if (parsed && parsed.ok === true && parsed.tsHour) return parsed;
    }
  } catch {
    // Fallback to edge_json_cache
  }

  const cached = await readD1EdgeCache<AtorynV4MarketPayload>(
    env.DB,
    ATORYN_V4_LATEST_CACHE_KEY
  ).catch(() => null);
  if (cached?.data && cached.data.ok === true && cached.data.tsHour) {
    return cached.data;
  }
  return null;
}
