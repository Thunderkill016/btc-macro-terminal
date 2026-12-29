/**
 * Atoryn v4 Market Snapshot orchestrator:
 * - Reads active Markov parameters from D1 `markov_params_v4` (fallback `DEFAULT_MARKOV_PARAMS_V4`)
 * - Fetches OKX/Bybit orderflow + 1H closed candles and Deribit DVOL/IV Rank
 * - Computes EWMA volatility, Bayesian HMM posterior, and 3 pre-trade execution gates
 * - Persists snapshot into `market_snapshots_1h` and `edge_json_cache` (`atoryn_v4_market_latest`)
 */

import { readD1EdgeCache, writeD1EdgeCache } from '../core/edgeCache';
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
import { fetchDvolV4 } from './dvolV4';
import { fetchOrderflowV4 } from './orderflowV4';

export const ATORYN_V4_LATEST_CACHE_KEY = 'atoryn_v4_market_latest';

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
    obImbalance2Pct: number | null;
    absorptionWarning: boolean;
    source: string;
  };
  dvol: {
    dvol30d: number | null;
    expectedDailyMovePct: number | null;
    ivRank365d: number | null;
    dvolChange4h: number | null;
    dvolPreShock: boolean;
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

export async function buildAndPersistAtorynV4Market(
  env: Env,
  nowMs = Date.now()
): Promise<AtorynV4MarketPayload> {
  const tsHour = Math.floor(nowMs / 3600_000) * 3600;
  const updatedAtUtc = new Date(nowMs).toISOString();

  const [markovParams, oiBtc24hAgo, termCache] = await Promise.all([
    loadActiveMarkovParamsV4(env.DB),
    readOiBtc24hAgo(env.DB, tsHour),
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

  const dvol = await fetchDvolV4({
    priceReturn4hPct: ewma.return4hPct || orderflow.return4hPct,
    spotPriceUsd: orderflow.priceUsd ?? fallbackSpot,
    db: env.DB,
    nowMs,
  });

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
      obImbalance2Pct: roundNum(orderflow.obImbalance2Pct, 6),
      absorptionWarning: orderflow.absorptionWarning,
      source: orderflow.source,
    },
    dvol: {
      dvol30d: roundNum(dvol.dvol30d, 2),
      expectedDailyMovePct: roundNum(dvol.expectedDailyMovePct, 4),
      ivRank365d: roundNum(dvol.ivRank365d, 2),
      dvolChange4h: roundNum(dvol.dvolChange4h, 2),
      dvolPreShock: dvol.dvolPreShock,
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
