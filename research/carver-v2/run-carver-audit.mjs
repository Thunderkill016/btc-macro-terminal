/**
 * 6-Year Real BTC Audit (2021-01-01 -> 2026-11-30, warmup from 2020-04-01)
 * Runs 1,000 deterministic MCPT permutations per strategy + Live GEX Flip + Live ETF check.
 *
 * Strictly read-only on historical datasets.
 * Note: cm-daily.json is used OFFLINE ONLY as a lagged research cycle proxy; never exposed publicly.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  computeEwmacForecasts,
  computeCycleForecast,
  computeBlendedVolAnn,
  computeShrinkageFdm2,
  gramSchmidtOrthogonalize,
  robustZScore,
  runCarverBacktest,
  runConditionalCarryBacktest,
  computeResidualEtfFlow,
  computeDealerGexFlip,
  runPurgedMetaLabeling,
  deflatedSharpeRatio,
  evaluateStatisticalGates,
  summarizeReturns,
} from './carver-engine.mjs';
import { createRng, permuteClose, pValue } from '../mcpt/mcpt.mjs';

const SPOT_CSV = 'C:/Users/thund/Documents/Code/atoryn-audit/arena-private/research/directions/spot.csv';
const PERP_CSV = 'C:/Users/thund/Documents/Code/atoryn-audit/arena-private/research/directions/perp.csv';
const FUND_CSV = 'C:/Users/thund/Documents/Code/atoryn-audit/arena-private/research/directions/fund.csv';
const CM_JSON = 'C:/Users/thund/Documents/Code/atoryn-audit/btc-lab/data/cm-daily.json';
const OUT_JSON = path.resolve('research/carver-v2/carver-audit-report.json');
const EDGE_BASE = 'https://btc-macro-edge-worker.thunderkill016.workers.dev';

const N_PERM = 1000;
const DAY_MS = 86_400_000;
const TRIAL_COUNT = 8; // honest count of strategies compared in this audit

function aggregateDailyClose(csvPath) {
  const raw = fs.readFileSync(csvPath, 'utf8');
  const lines = raw.trim().split('\n');
  const byDay = new Map();
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',');
    if (cols.length < 5) continue;
    const t = Number(cols[0]);
    const c = Number(cols[4]);
    if (!Number.isFinite(t) || !(c > 0)) continue;
    const dayKey = new Date(Math.floor(t / DAY_MS) * DAY_MS).toISOString().slice(0, 10);
    byDay.set(dayKey, c); // last 15m bar of the UTC day = daily close
  }
  return byDay;
}

function aggregateDailyFunding(csvPath) {
  const raw = fs.readFileSync(csvPath, 'utf8');
  const lines = raw.trim().split('\n');
  const byDay = new Map();
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',');
    if (cols.length < 2) continue;
    const t = Number(cols[0]);
    const rate = Number(cols[1]);
    if (!Number.isFinite(t) || !Number.isFinite(rate)) continue;
    const dayKey = new Date(Math.floor(t / DAY_MS) * DAY_MS).toISOString().slice(0, 10);
    byDay.set(dayKey, (byDay.get(dayKey) || 0) + rate);
  }
  return byDay;
}

function buildDailyDataset() {
  const spotMap = aggregateDailyClose(SPOT_CSV);
  const perpMap = aggregateDailyClose(PERP_CSV);
  const fundMap = aggregateDailyFunding(FUND_CSV);
  const cmRaw = JSON.parse(fs.readFileSync(CM_JSON, 'utf8'));

  const dates = [...spotMap.keys()].sort();
  const bars = [];
  let maxGapDays = 0;
  let lastTs = null;
  let lastMvrv = null;
  let lastBasis = 0;

  for (const date of dates) {
    const ts = Date.parse(date + 'T00:00:00Z');
    if (lastTs != null) {
      const gap = Math.round((ts - lastTs) / DAY_MS);
      if (gap > maxGapDays) maxGapDays = gap;
    }
    lastTs = ts;
    const close = spotMap.get(date);
    const perpClose = perpMap.get(date);
    const basisFrac = perpClose && close > 0 ? perpClose / close - 1 : lastBasis;
    lastBasis = basisFrac;
    const cmRow = cmRaw[date];
    const mvrv = Array.isArray(cmRow) && Number.isFinite(Number(cmRow[0])) ? Number(cmRow[0]) : lastMvrv;
    if (mvrv != null) lastMvrv = mvrv;
    bars.push({
      date,
      ts,
      close,
      perpClose: perpClose || close,
      basisFrac,
      fundingDaily: fundMap.get(date) || 0,
      mvrv: mvrv ?? NaN,
    });
  }
  return { bars, maxGapDays };
}

function sliceStats(res, startDate, endDate) {
  const rets = [];
  for (let i = 0; i < res.dates.length; i++) {
    const d = res.dates[i];
    if (d >= startDate && d <= endDate) rets.push(res.dailyRets[i]);
  }
  return summarizeReturns(rets, 0, 0, 0);
}

function evalFull(name, res, isEnd = '2024-12-31', oosStart = '2025-01-01', oosEnd = '2026-12-31', extra = {}) {
  const full = res.stats;
  const is = sliceStats(res, '2021-01-01', isEnd);
  const oos = sliceStats(res, oosStart, oosEnd);
  const wfe = is.sharpe > 0.05 ? oos.sharpe / is.sharpe : oos.sharpe > 0 ? 1 : -1;
  const dsrRes = deflatedSharpeRatio({
    sharpeAnn: full.sharpe,
    nObs: full.n,
    skewness: full.skewness,
    kurtosis: full.kurtosis,
    trials: TRIAL_COUNT,
  });
  return {
    name,
    full: {
      totalReturnPct: +full.totalReturnPct.toFixed(2),
      cagrPct: +full.cagrPct.toFixed(2),
      sharpe: +full.sharpe.toFixed(3),
      sortino: +full.sortino.toFixed(3),
      maxDdPct: +full.maxDdPct.toFixed(2),
      profitFactor: +full.profitFactor.toFixed(3),
      totalFeePct: +full.totalFeePct.toFixed(2),
      totalTurnover: +full.totalTurnover.toFixed(2),
      tradeCount: full.tradeCount,
    },
    is_2021_2024: { totalReturnPct: +is.totalReturnPct.toFixed(2), sharpe: +is.sharpe.toFixed(3), maxDdPct: +is.maxDdPct.toFixed(2) },
    oos_2025_2026: { totalReturnPct: +oos.totalReturnPct.toFixed(2), sharpe: +oos.sharpe.toFixed(3), maxDdPct: +oos.maxDdPct.toFixed(2) },
    wfe: +wfe.toFixed(3),
    dsr: +dsrRes.dsr.toFixed(4),
    mcptP: extra.mcptP != null ? +extra.mcptP.toFixed(4) : null,
    bss: extra.bss != null ? +extra.bss.toFixed(4) : null,
    gate: evaluateStatisticalGates({
      wfe,
      bss: extra.bss ?? null,
      mcptP: extra.mcptP ?? 1,
      dsr: dsrRes.dsr,
      profitFactor: full.profitFactor,
      nTrades: full.tradeCount,
    }),
  };
}

async function fetchJsonSafe(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

async function main() {
  const tStart = Date.now();
  const { bars, maxGapDays } = buildDailyDataset();
  const evalStartIdx = bars.findIndex((b) => b.date >= '2021-01-01');
  if (evalStartIdx < 256) throw new Error(`Insufficient warmup bars: ${evalStartIdx}`);
  const closes = bars.map((b) => b.close);
  const mvrvSeries = bars.map((b) => b.mvrv);

  console.log(`Dataset: ${bars.length} daily bars (${bars[0].date} -> ${bars.at(-1).date}), warmup=${evalStartIdx}d, maxGap=${maxGapDays}d`);

  // Forecasts (strictly causal)
  const ewmac = computeEwmacForecasts(closes);
  const cycle = computeCycleForecast(mvrvSeries, 365, 90, 8, 20);
  const cycleOrth = gramSchmidtOrthogonalize(ewmac.combined, cycle.forecast, 252, 60);
  const fdmCombo = computeShrinkageFdm2(ewmac.combined, cycleOrth, 0.65, 0.35, 252, 60);
  const ones = new Float64Array(bars.length).fill(10); // constant long forecast=10 for Vol20 B&H benchmark

  // 1. Real backtests
  const b0Raw = runCarverBacktest(bars, { forecasts: ones, startIdx: evalStartIdx, tauAnn: 10, sigmaFloor: 0.35, maxLev: 1.0, bufferFrac: 0.0, longOnly: true, costPerSide: 0.0012 });
  const b1Vol20 = runCarverBacktest(bars, { forecasts: ones, startIdx: evalStartIdx, tauAnn: 0.20, sigmaFloor: 0.35, maxLev: 1.0, bufferFrac: 0.10, longOnly: true, costPerSide: 0.0008 });
  const s1NoBuf = runCarverBacktest(bars, { forecasts: ewmac.combined, startIdx: evalStartIdx, tauAnn: 0.20, sigmaFloor: 0.35, maxLev: 1.0, bufferFrac: 0.0, longOnly: true, costPerSide: 0.0008 });
  const s2Buf10 = runCarverBacktest(bars, { forecasts: ewmac.combined, startIdx: evalStartIdx, tauAnn: 0.20, sigmaFloor: 0.35, maxLev: 1.0, bufferFrac: 0.10, longOnly: true, costPerSide: 0.0008 });
  const s2Ls = runCarverBacktest(bars, { forecasts: ewmac.combined, startIdx: evalStartIdx, tauAnn: 0.20, sigmaFloor: 0.35, maxLev: 1.0, bufferFrac: 0.10, longOnly: false, costPerSide: 0.0008, applyFunding: true });
  const s3Fdm = runCarverBacktest(bars, { forecasts: fdmCombo.combined, startIdx: evalStartIdx, tauAnn: 0.20, sigmaFloor: 0.35, maxLev: 1.0, bufferFrac: 0.10, longOnly: true, costPerSide: 0.0008 });
  const s4Carry = runConditionalCarryBacktest(bars, { startIdx: evalStartIdx, tBillPct: 4.46, entryHurdlePct: 3.0, dualLegSideCost: 0.0023, notionalFrac: 0.5 });

  // S5: Arithmetic blend 60% S2_EWMAC_BUF10 + 40% S4_CARRY_TBILL
  const comboRets = s2Buf10.dailyRets.map((r, i) => 0.6 * r + 0.4 * s4Carry.dailyRets[i]);
  const s5Combo = {
    dailyRets: comboRets,
    dates: s2Buf10.dates,
    stats: summarizeReturns(
      comboRets,
      0.6 * s2Buf10.stats.totalTurnover + 0.4 * s4Carry.stats.totalTurnover,
      0.6 * s2Buf10.stats.totalFeePct + 0.4 * s4Carry.stats.totalFeePct,
      s2Buf10.stats.tradeCount + s4Carry.stats.tradeCount
    ),
  };

  // S6: Purged & Embargoed L2 Logistic Meta-Labeling on S2 direction (<= 4 orthogonal features)
  const { volAnn } = computeBlendedVolAnn(closes, 0.35);
  const fundZ = robustZScore(bars.map((b, i) => (i > 0 ? bars[i - 1].fundingDaily : NaN)), 180, 40);
  const volZ = robustZScore(volAnn, 252, 60);
  const primarySig = bars.map((_, i) => (ewmac.combined[i] > 2 ? 1 : ewmac.combined[i] < -2 ? -1 : 0));
  const featRows = bars.map((_, i) => [
    ewmac.combined[i] / 10,
    cycle.z[i],
    Number.isFinite(fundZ[i]) ? fundZ[i] : 0,
    Number.isFinite(volZ[i]) ? volZ[i] : 0,
  ]);
  const s6Meta = runPurgedMetaLabeling(bars, primarySig, featRows, {
    maxHold: 14,
    tpMult: 1.5,
    slMult: 1.5,
    roundTripCost: 0.0016,
    purgeDays: 14,
    embargoDays: 7,
    minTrain: 80,
    lambda: 1.0,
    retrainEvery: 14,
  });

  // 2. Exact MCPT (1,000 permutations preserving exact return multiset & endpoints)
  console.log(`Running ${N_PERM} MCPT permutations...`);
  const rng = createRng(20261227);
  const permS1 = new Float64Array(N_PERM);
  const permS2 = new Float64Array(N_PERM);
  const permS2Ls = new Float64Array(N_PERM);
  const permS3 = new Float64Array(N_PERM);
  const permS4 = new Float64Array(N_PERM);

  // For Carry Hedge, permute funding daily sequence inside eval window to test timing edge
  const realFundEval = bars.slice(evalStartIdx).map((b) => b.fundingDaily);

  for (let p = 0; p < N_PERM; p++) {
    const pCloses = permuteClose(closes, rng, evalStartIdx);
    const pBars = bars.map((b, i) => ({
      ...b,
      close: pCloses[i],
      fundingDaily: i >= evalStartIdx ? realFundEval[Math.floor(rng() * realFundEval.length)] : b.fundingDaily,
    }));
    const pEw = computeEwmacForecasts(pCloses);
    const p1 = runCarverBacktest(pBars, { forecasts: pEw.combined, startIdx: evalStartIdx, tauAnn: 0.20, sigmaFloor: 0.35, maxLev: 1.0, bufferFrac: 0.0, longOnly: true, costPerSide: 0.0008 });
    const p2 = runCarverBacktest(pBars, { forecasts: pEw.combined, startIdx: evalStartIdx, tauAnn: 0.20, sigmaFloor: 0.35, maxLev: 1.0, bufferFrac: 0.10, longOnly: true, costPerSide: 0.0008 });
    const p2Ls = runCarverBacktest(pBars, { forecasts: pEw.combined, startIdx: evalStartIdx, tauAnn: 0.20, sigmaFloor: 0.35, maxLev: 1.0, bufferFrac: 0.10, longOnly: false, costPerSide: 0.0008, applyFunding: true });
    // Cycle uses original lagged series vs permuted price to destroy alignment
    const pFdm = computeShrinkageFdm2(pEw.combined, cycleOrth, 0.65, 0.35, 252, 60);
    const p3 = runCarverBacktest(pBars, { forecasts: pFdm.combined, startIdx: evalStartIdx, tauAnn: 0.20, sigmaFloor: 0.35, maxLev: 1.0, bufferFrac: 0.10, longOnly: true, costPerSide: 0.0008 });
    const p4 = runConditionalCarryBacktest(pBars, { startIdx: evalStartIdx, tBillPct: 4.46, entryHurdlePct: 3.0, dualLegSideCost: 0.0023, notionalFrac: 0.5 });

    permS1[p] = p1.stats.sharpe;
    permS2[p] = p2.stats.sharpe;
    permS2Ls[p] = p2Ls.stats.sharpe;
    permS3[p] = p3.stats.sharpe;
    permS4[p] = p4.stats.sharpe;
  }

  const results = [
    evalFull('B0_BH_RAW', b0Raw),
    evalFull('B1_BH_VOL20', b1Vol20),
    evalFull('S1_EWMAC_NOBUF', s1NoBuf, '2024-12-31', '2025-01-01', '2026-12-31', { mcptP: pValue(s1NoBuf.stats.sharpe, permS1) }),
    evalFull('S2_EWMAC_BUF10_LF', s2Buf10, '2024-12-31', '2025-01-01', '2026-12-31', { mcptP: pValue(s2Buf10.stats.sharpe, permS2) }),
    evalFull('S2_EWMAC_BUF10_LS', s2Ls, '2024-12-31', '2025-01-01', '2026-12-31', { mcptP: pValue(s2Ls.stats.sharpe, permS2Ls) }),
    evalFull('S3_EWMAC_CYCLE_FDM', s3Fdm, '2024-12-31', '2025-01-01', '2026-12-31', { mcptP: pValue(s3Fdm.stats.sharpe, permS3) }),
    evalFull('S4_CARRY_TBILL', s4Carry, '2024-12-31', '2025-01-01', '2026-12-31', { mcptP: pValue(s4Carry.stats.sharpe, permS4) }),
    evalFull('S5_COMBO_60_40', s5Combo, '2024-12-31', '2025-01-01', '2026-12-31', { mcptP: pValue(s5Combo.stats.sharpe, permS2) }),
  ];

  // 3. Live GEX Flip & Live Residual ETF Flow check
  const [strikeRes, etfRes, snapRes] = await Promise.all([
    fetchJsonSafe(`${EDGE_BASE}/api/v1/deribit/strike-walls`),
    fetchJsonSafe(`${EDGE_BASE}/api/v1/etf/flows`),
    fetchJsonSafe(`${EDGE_BASE}/api/v1/public/snapshot`),
  ]);

  const liveSpot = Number(strikeRes?.spotUsd ?? snapRes?.valuation?.spotPriceUsd ?? 0);
  const atmIv = Number(snapRes?.derivatives_summary?.atm_iv_pct ?? 55);
  const liveGex = strikeRes?.buckets ? computeDealerGexFlip(strikeRes.buckets, liveSpot, atmIv, 14) : { ready: false };

  const etfRows = Array.isArray(etfRes?.dailyHistory) ? etfRes.dailyHistory : [];
  const dailyRetMap = new Map();
  for (let i = 1; i < bars.length; i++) dailyRetMap.set(bars[i].date, bars[i].close / bars[i - 1].close - 1);
  const liveEtfRes = computeResidualEtfFlow(etfRows, dailyRetMap, { minSessions: 40 });

  const feeReductionPct =
    s1NoBuf.stats.totalFeePct > 0
      ? ((s1NoBuf.stats.totalFeePct - s2Buf10.stats.totalFeePct) / s1NoBuf.stats.totalFeePct) * 100
      : 0;

  const report = {
    generatedAtUtc: new Date().toISOString(),
    runtimeSec: +((Date.now() - tStart) / 1000).toFixed(2),
    dataset: {
      start: bars[0].date,
      evalStart: bars[evalStartIdx].date,
      end: bars.at(-1).date,
      totalBars: bars.length,
      evalBars: bars.length - evalStartIdx,
      maxGapDays,
      permutations: N_PERM,
      trialCountDsr: TRIAL_COUNT,
    },
    bufferEffect: {
      noBufFeePct: +s1NoBuf.stats.totalFeePct.toFixed(3),
      buf10FeePct: +s2Buf10.stats.totalFeePct.toFixed(3),
      feeReductionPct: +feeReductionPct.toFixed(1),
      noBufTrades: s1NoBuf.stats.tradeCount,
      buf10Trades: s2Buf10.stats.tradeCount,
    },
    strategies: results,
    metaLabelingShadow: s6Meta.ready
      ? {
          ready: true,
          eventCount: s6Meta.eventCount,
          oosCount: s6Meta.oosCount,
          activeTrades: s6Meta.activeTrades,
          baseRate: +s6Meta.baseRate.toFixed(4),
          brier: +s6Meta.brier.toFixed(4),
          brierRef: +s6Meta.brierRef.toFixed(4),
          bss: +s6Meta.bss.toFixed(4),
          rawAvgPct: +s6Meta.rawAvgPct.toFixed(3),
          metaAvgPct: +s6Meta.metaAvgPct.toFixed(3),
          metaProfitFactor: +s6Meta.metaProfitFactor.toFixed(3),
        }
      : s6Meta,
    liveDealerGex: liveGex,
    liveResidualEtf: liveEtfRes,
  };

  fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2));

  console.log(`\n=== CARVER V2 6-YEAR AUDIT (${bars[evalStartIdx].date} -> ${bars.at(-1).date}, ${N_PERM} MCPT perms, ${report.runtimeSec}s) ===`);
  console.log(`Buffer 10% effect: Fees ${report.bufferEffect.noBufFeePct}% -> ${report.bufferEffect.buf10FeePct}% (-${report.bufferEffect.feeReductionPct}%), Trades ${report.bufferEffect.noBufTrades} -> ${report.bufferEffect.buf10Trades}`);
  console.log('\nStrategy            | Ret%   | CAGR%  | Sharpe | MaxDD% | PF    | Fee%  | IS Sh  | OOS Sh | WFE   | DSR   | MCPT p | Gate');
  console.log('--------------------+--------+--------+--------+--------+-------+-------+--------+--------+-------+-------+--------+----------------');
  for (const r of results) {
    const pad = (v, w) => String(v).padStart(w);
    console.log(
      `${r.name.padEnd(19)} | ${pad(r.full.totalReturnPct.toFixed(1), 6)} | ${pad(r.full.cagrPct.toFixed(1), 6)} | ${pad(r.full.sharpe.toFixed(2), 6)} | ${pad(r.full.maxDdPct.toFixed(1), 6)} | ${pad(r.full.profitFactor.toFixed(2), 5)} | ${pad(r.full.totalFeePct.toFixed(2), 5)} | ${pad(r.is_2021_2024.sharpe.toFixed(2), 6)} | ${pad(r.oos_2025_2026.sharpe.toFixed(2), 6)} | ${pad(r.wfe.toFixed(2), 5)} | ${pad(r.dsr.toFixed(2), 5)} | ${pad(r.mcptP == null ? 'n/a' : r.mcptP.toFixed(3), 6)} | ${r.gate.status}`
    );
  }
  console.log('\n=== META-LABELING L2 (Purged Walk-Forward Triple-Barrier) ===');
  console.log(JSON.stringify(report.metaLabelingShadow));
  console.log('\n=== LIVE DEALER GEX FLIP ===');
  console.log(JSON.stringify(liveGex));
  console.log('\n=== LIVE RESIDUAL ETF FLOW ===');
  console.log(JSON.stringify({ ready: liveEtfRes.ready, reason: liveEtfRes.reason, sessions: liveEtfRes.sessions, minRequired: liveEtfRes.minRequired }));
  console.log(`\nSaved: ${OUT_JSON}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
