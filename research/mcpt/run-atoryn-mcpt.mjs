/**
 * Run exact Timothy Masters / neurotrader888 Monte Carlo Permutation Tests (MCPT)
 * against REAL BTC historical datasets and REAL Atoryn/BTC-Macro strategy rules.
 *
 * Strictly read-only on input datasets:
 *  - Binance USDT-M BTC 15m 2021-2025 -> aggregated to 4H and 1D OHLC
 *  - btc-weekly.json (2017-2026, 588 weekly BTC closes)
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRng, permuteOhlc, permuteClose, pValue, profitFactor, annualizedSharpe } from './mcpt.mjs';

const CSV_15M = 'C:/Users/thund/Documents/Code/atoryn-audit/arena-private/research/binance-btc-15m/BTCUSDT-UM-15m-2021-2025.csv';
const WEEKLY_JSON = 'C:/Users/thund/Documents/Code/atoryn-audit/public/btc-weekly.json';
const OUT_JSON = path.resolve('research/mcpt/mcpt-report.json');

const N_PERM_DAILY = 500;
const N_PERM_4H = 250;
const N_PERM_WEEKLY = 1000;
const FEE_SIDE = 0.0005; // 0.05% taker per side (Binance USDT-M realistic)
const FEE_SPOT = 0.0012; // 0.12% per side matching q3-core.js spot fee

function aggregateBars(csvPath, bucketMs) {
  const lines = fs.readFileSync(csvPath, 'utf8').trim().split('\n');
  const bars = [];
  let cur = null;
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',');
    if (cols.length < 5) continue;
    const t = Number(cols[0]);
    const o = Number(cols[1]);
    const h = Number(cols[2]);
    const l = Number(cols[3]);
    const c = Number(cols[4]);
    if (!Number.isFinite(t) || !(c > 0)) continue;
    const bucket = Math.floor(t / bucketMs) * bucketMs;
    if (!cur || cur.t !== bucket) {
      if (cur) bars.push(cur);
      cur = { t: bucket, o, h, l, c };
    } else {
      if (h > cur.h) cur.h = h;
      if (l < cur.l) cur.l = l;
      cur.c = c;
    }
  }
  if (cur) bars.push(cur);
  return bars;
}

// Compute Donchian breakout (exact neurotrader benchmark) returning bar log returns net of fees
function donchianReturns(bars, lookback, feeSide = FEE_SIDE, startIdx = 0) {
  const n = bars.length;
  const rets = [];
  let pos = 0; // +1 long, -1 short
  const begin = Math.max(lookback, startIdx);
  for (let i = begin; i < n - 1; i++) {
    // Signal at close of bar i using ONLY past [i-lookback .. i-1] highs/lows
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - lookback; j < i; j++) {
      if (bars[j].h > hi) hi = bars[j].h;
      if (bars[j].l < lo) lo = bars[j].l;
    }
    const prevPos = pos;
    if (bars[i].c > hi) pos = 1;
    else if (bars[i].c < lo) pos = -1;
    const turn = Math.abs(pos - prevPos);
    const barRet = pos * Math.log(bars[i + 1].c / bars[i].c) - turn * feeSide;
    rets.push(barRet);
  }
  return rets;
}

function bestDonchian(bars, grid, feeSide = FEE_SIDE, startIdx = 0) {
  let best = { lookback: grid[0], pf: -Infinity, sharpe: -Infinity, rets: [] };
  for (const lb of grid) {
    const rets = donchianReturns(bars, lb, feeSide, startIdx);
    const pf = profitFactor(rets);
    if (pf > best.pf) {
      best = { lookback: lb, pf, rets };
    }
  }
  return best;
}

// Walk-forward Donchian: every `step` bars, choose best lookback over trailing `trainWin` bars, trade next `step` OOS
function walkForwardDonchian(bars, grid, trainWin, step, startOosIdx, feeSide = FEE_SIDE) {
  const rets = [];
  let pos = 0;
  for (let w = startOosIdx; w < bars.length - 1; w += step) {
    const trStart = Math.max(0, w - trainWin);
    const trBars = bars.slice(trStart, w);
    let bestLb = grid[0];
    let bestPf = -Infinity;
    for (const lb of grid) {
      if (trBars.length <= lb + 2) continue;
      const pf = profitFactor(donchianReturns(trBars, lb, feeSide, lb));
      if (pf > bestPf) {
        bestPf = pf;
        bestLb = lb;
      }
    }
    const end = Math.min(bars.length - 1, w + step);
    for (let i = w; i < end; i++) {
      let hi = -Infinity;
      let lo = Infinity;
      for (let j = i - bestLb; j < i; j++) {
        if (bars[j].h > hi) hi = bars[j].h;
        if (bars[j].l < lo) lo = bars[j].l;
      }
      const prevPos = pos;
      if (bars[i].c > hi) pos = 1;
      else if (bars[i].c < lo) pos = -1;
      rets.push(pos * Math.log(bars[i + 1].c / bars[i].c) - Math.abs(pos - prevPos) * feeSide);
    }
  }
  return rets;
}

// Exact q3-core.js BTC Dual-Momentum rule: 30D > 0 && 90D > 0 -> long, else flat; weekly rebalance
function q3MomentumReturns(bars, feeSide = FEE_SPOT) {
  const rets = [];
  let pos = 0;
  for (let i = 91; i < bars.length - 1; i++) {
    const prevPos = pos;
    if ((i - 91) % 7 === 0) {
      const r30 = bars[i].c / bars[i - 30].c - 1;
      const r90 = bars[i].c / bars[i - 90].c - 1;
      pos = r30 > 0 && r90 > 0 ? 1 : 0;
    }
    const turn = Math.abs(pos - prevPos);
    rets.push(pos * Math.log(bars[i + 1].c / bars[i].c) - turn * feeSide);
  }
  return rets;
}

// Classic EMA cross long/flat grid
function emaSeries(closes, period) {
  const out = new Float64Array(closes.length);
  const k = 2 / (period + 1);
  out[0] = closes[0];
  for (let i = 1; i < closes.length; i++) out[i] = closes[i] * k + out[i - 1] * (1 - k);
  return out;
}

function emaCrossReturns(bars, fast, slow, feeSide = FEE_SIDE) {
  const closes = bars.map((b) => b.c);
  const ef = emaSeries(closes, fast);
  const es = emaSeries(closes, slow);
  const rets = [];
  let pos = 0;
  for (let i = slow; i < bars.length - 1; i++) {
    const prevPos = pos;
    pos = ef[i] > es[i] ? 1 : 0;
    rets.push(pos * Math.log(bars[i + 1].c / bars[i].c) - Math.abs(pos - prevPos) * feeSide);
  }
  return rets;
}

// Contrarian 20-bar Z-score mean reversion (buy z < -1.5, exit z > 0)
function zScoreMeanRevReturns(bars, win = 20, entryZ = -1.5, feeSide = FEE_SIDE) {
  const rets = [];
  let pos = 0;
  for (let i = win; i < bars.length - 1; i++) {
    let sum = 0;
    for (let j = i - win + 1; j <= i; j++) sum += bars[j].c;
    const mean = sum / win;
    let sq = 0;
    for (let j = i - win + 1; j <= i; j++) {
      const d = bars[j].c - mean;
      sq += d * d;
    }
    const sd = Math.sqrt(sq / win) || 1e-9;
    const z = (bars[i].c - mean) / sd;
    const prevPos = pos;
    if (pos === 0 && z < entryZ) pos = 1;
    else if (pos === 1 && z > 0) pos = 0;
    rets.push(pos * Math.log(bars[i + 1].c / bars[i].c) - Math.abs(pos - prevPos) * feeSide);
  }
  return rets;
}

// Atoryn weekly DCA Backtester rules: compares BTC accumulated per USD spent vs Equal-DCA
function dcaEfficiencyRatio(closes, mode) {
  let usdEq = 0, btcEq = 0;
  let usdAd = 0, btcAd = 0;
  let ath = closes[0];
  let sum = 0;
  const fee = 0.001; // 0.1% spot fee matching quant-sync.js
  for (let i = 0; i < closes.length; i++) {
    const px = closes[i];
    if (px > ath) ath = px;
    sum += px;
    if (i >= 200) sum -= closes[i - 200];
    const ma200 = sum / Math.min(200, i + 1);
    const ratio = px / ma200;
    const ddPct = ((px - ath) / ath) * 100;

    // Skip cold start first 4 weeks so both compare over identical horizon
    const spendEq = 100;
    let mult = 1;
    if (mode === 'ma200w') {
      mult = ratio <= 1 ? 1.5 : ratio <= 1.6 ? 1.0 : ratio <= 2.5 ? 0.65 : 0.4;
    } else if (mode === 'drawdown') {
      mult = ddPct <= -60 ? 1.8 : ddPct <= -40 ? 1.35 : ddPct <= -20 ? 1.0 : 0.6;
    }
    const spendAd = 100 * mult;
    usdEq += spendEq;
    btcEq += (spendEq * (1 - fee)) / px;
    usdAd += spendAd;
    btcAd += (spendAd * (1 - fee)) / px;
  }
  const avgEq = usdEq / btcEq;
  const avgAd = usdAd / btcAd;
  // Positive % improvement in BTC per USD spent (i.e. lower avg cost than Equal-DCA)
  return (avgEq / avgAd - 1) * 100;
}

function benjaminiHochberg(tests) {
  const m = tests.length;
  const indexed = tests.map((t, i) => ({ i, p: t.pValue })).sort((a, b) => a.p - b.p);
  const q = new Array(m);
  let prev = 1;
  for (let k = m - 1; k >= 0; k--) {
    const val = Math.min(prev, (indexed[k].p * m) / (k + 1));
    q[indexed[k].i] = val;
    prev = val;
  }
  return tests.map((t, i) => ({ ...t, qValueBH: Number(q[i].toFixed(4)), passBH05: q[i] < 0.05 }));
}

function summarize(name, dataset, method, nPerm, metricName, realScore, realSharpe, permScores, extra = {}) {
  const pv = pValue(realScore, permScores);
  const sorted = [...permScores].sort((a, b) => a - b);
  const med = sorted[Math.floor(sorted.length / 2)];
  const p95 = sorted[Math.floor(sorted.length * 0.95)];
  return {
    strategy: name,
    dataset,
    method,
    nPerm,
    metric: metricName,
    realValue: Number(realScore.toFixed(4)),
    realSharpe: realSharpe == null ? null : Number(realSharpe.toFixed(3)),
    permMedian: Number(med.toFixed(4)),
    permP95: Number(p95.toFixed(4)),
    pValue: Number(pv.toFixed(4)),
    passRaw05: pv < 0.05,
    ...extra,
  };
}

console.log('Loading real BTC datasets (read-only)...');
const bars1d = aggregateBars(CSV_15M, 86400_000);
const bars4h = aggregateBars(CSV_15M, 4 * 3600_000);
const weeklyObj = JSON.parse(fs.readFileSync(WEEKLY_JSON, 'utf8'));
const weeklyCloses = weeklyObj.weeks.map((w) => Number(w[1]));

console.log(`Loaded: 1D=${bars1d.length} bars, 4H=${bars4h.length} bars, 1W=${weeklyCloses.length} closes (${weeklyObj.start}..${weeklyObj.end})`);

const results = [];
const grid1d = [10, 15, 20, 30, 45, 60, 90, 120];
const grid4h = [12, 24, 36, 48, 72, 96, 120, 168];
const emaGrid = [[10, 30], [20, 50], [20, 100], [50, 200]];

// 1. Donchian 1D — In-Sample Selection-Bias MCPT (exact neurotrader benchmark)
{
  const real = bestDonchian(bars1d, grid1d, FEE_SIDE);
  const realNetSh = annualizedSharpe(real.rets, 365);
  const perms = [];
  for (let k = 0; k < N_PERM_DAILY; k++) {
    const pb = permuteOhlc(bars1d, createRng(10000 + k), 0);
    perms.push(bestDonchian(pb, grid1d, FEE_SIDE).pf);
  }
  results.push(summarize('Donchian Breakout (Grid max)', 'BTCUSDT 1D (2021-2025)', 'In-Sample MCPT (fee 0.05%/side)', N_PERM_DAILY, 'Profit Factor', real.pf, realNetSh, perms, { bestParams: `lookback=${real.lookback}` }));
}

// 2. Donchian 1D — Walk-Forward OOS MCPT (Train 365d, step 90d, permute OOS 2022-2025)
{
  const oosStart = 365;
  const realRets = walkForwardDonchian(bars1d, grid1d, 365, 90, oosStart, FEE_SIDE);
  const realPf = profitFactor(realRets);
  const realSh = annualizedSharpe(realRets, 365);
  const perms = [];
  for (let k = 0; k < N_PERM_DAILY; k++) {
    const pb = permuteOhlc(bars1d, createRng(20000 + k), oosStart);
    perms.push(profitFactor(walkForwardDonchian(pb, grid1d, 365, 90, oosStart, FEE_SIDE)));
  }
  results.push(summarize('Donchian Breakout (Walk-Forward)', 'BTCUSDT 1D OOS (2022-2025)', 'Walk-Forward MCPT (fee 0.05%/side)', N_PERM_DAILY, 'Profit Factor', realPf, realSh, perms));
}

// 3. Donchian 4H — In-Sample Selection-Bias MCPT
{
  const real = bestDonchian(bars4h, grid4h, FEE_SIDE);
  const realSh = annualizedSharpe(real.rets, 365 * 6);
  const perms = [];
  for (let k = 0; k < N_PERM_4H; k++) {
    const pb = permuteOhlc(bars4h, createRng(30000 + k), 0);
    perms.push(bestDonchian(pb, grid4h, FEE_SIDE).pf);
  }
  results.push(summarize('Donchian Breakout (Grid max)', 'BTCUSDT 4H (2021-2025)', 'In-Sample MCPT (fee 0.05%/side)', N_PERM_4H, 'Profit Factor', real.pf, realSh, perms, { bestParams: `lookback=${real.lookback}` }));
}

// 4. Atoryn q3-core.js Dual-Momentum (30D > 0 && 90D > 0, weekly rebalance, fee 0.12% spot)
{
  const realRets = q3MomentumReturns(bars1d, FEE_SPOT);
  const realPf = profitFactor(realRets);
  const realSh = annualizedSharpe(realRets, 365);
  const perms = [];
  for (let k = 0; k < N_PERM_DAILY; k++) {
    const pb = permuteOhlc(bars1d, createRng(40000 + k), 0);
    perms.push(profitFactor(q3MomentumReturns(pb, FEE_SPOT)));
  }
  results.push(summarize('Atoryn q3 BTC Dual-Momentum (30D/90D)', 'BTCUSDT 1D (2021-2025)', 'In-Sample MCPT (fee 0.12%/side)', N_PERM_DAILY, 'Profit Factor', realPf, realSh, perms));
}

// 5. Atoryn q3 BTC Dual-Momentum — Gross (0% fee) diagnostic to inspect fee drag
{
  const realRets = q3MomentumReturns(bars1d, 0);
  const realPf = profitFactor(realRets);
  const realSh = annualizedSharpe(realRets, 365);
  const perms = [];
  for (let k = 0; k < N_PERM_DAILY; k++) {
    const pb = permuteOhlc(bars1d, createRng(45000 + k), 0);
    perms.push(profitFactor(q3MomentumReturns(pb, 0)));
  }
  results.push(summarize('Atoryn q3 BTC Dual-Momentum (0% fee diag)', 'BTCUSDT 1D (2021-2025)', 'In-Sample MCPT (gross)', N_PERM_DAILY, 'Profit Factor', realPf, realSh, perms));
}

// 6. EMA Cross Grid (long/flat)
{
  let best = { pair: emaGrid[0], pf: -Infinity, rets: [] };
  for (const [f, s] of emaGrid) {
    const r = emaCrossReturns(bars1d, f, s, FEE_SIDE);
    const pf = profitFactor(r);
    if (pf > best.pf) best = { pair: [f, s], pf, rets: r };
  }
  const perms = [];
  for (let k = 0; k < N_PERM_DAILY; k++) {
    const pb = permuteOhlc(bars1d, createRng(50000 + k), 0);
    let maxPf = -Infinity;
    for (const [f, s] of emaGrid) {
      const pf = profitFactor(emaCrossReturns(pb, f, s, FEE_SIDE));
      if (pf > maxPf) maxPf = pf;
    }
    perms.push(maxPf);
  }
  results.push(summarize('EMA Cross Long/Flat (Grid max)', 'BTCUSDT 1D (2021-2025)', 'In-Sample MCPT (fee 0.05%/side)', N_PERM_DAILY, 'Profit Factor', best.pf, annualizedSharpe(best.rets, 365), perms, { bestParams: `EMA(${best.pair[0]},${best.pair[1]})` }));
}

// 7. Z-Score Mean Reversion (contrarian baseline)
{
  const realRets = zScoreMeanRevReturns(bars1d, 20, -1.5, FEE_SIDE);
  const realPf = profitFactor(realRets);
  const perms = [];
  for (let k = 0; k < N_PERM_DAILY; k++) {
    const pb = permuteOhlc(bars1d, createRng(60000 + k), 0);
    perms.push(profitFactor(zScoreMeanRevReturns(pb, 20, -1.5, FEE_SIDE)));
  }
  results.push(summarize('Z-Score Mean Reversion (20D, -1.5σ)', 'BTCUSDT 1D (2021-2025)', 'In-Sample MCPT (fee 0.05%/side)', N_PERM_DAILY, 'Profit Factor', realPf, annualizedSharpe(realRets, 365), perms));
}

// 8. Atoryn DCA Backtester: MA200W Adaptive vs Equal-DCA (2017-2026 weekly)
{
  const realEff = dcaEfficiencyRatio(weeklyCloses, 'ma200w');
  const perms = [];
  for (let k = 0; k < N_PERM_WEEKLY; k++) {
    const pc = permuteClose(weeklyCloses, createRng(70000 + k), 0);
    perms.push(dcaEfficiencyRatio(pc, 'ma200w'));
  }
  results.push(summarize('Atoryn DCA: MA200W Adaptive vs Equal', 'BTC Weekly (2017-2026, n=588)', 'Return-Perm MCPT (fee 0.10%)', N_PERM_WEEKLY, 'AvgCost Advantage (%)', realEff, null, perms));
}

// 9. Atoryn DCA Backtester: Drawdown Boost vs Equal-DCA (2017-2026 weekly)
{
  const realEff = dcaEfficiencyRatio(weeklyCloses, 'drawdown');
  const perms = [];
  for (let k = 0; k < N_PERM_WEEKLY; k++) {
    const pc = permuteClose(weeklyCloses, createRng(80000 + k), 0);
    perms.push(dcaEfficiencyRatio(pc, 'drawdown'));
  }
  results.push(summarize('Atoryn DCA: Drawdown Boost vs Equal', 'BTC Weekly (2017-2026, n=588)', 'Return-Perm MCPT (fee 0.10%)', N_PERM_WEEKLY, 'AvgCost Advantage (%)', realEff, null, perms));
}

const corrected = benjaminiHochberg(results);
const passRawCount = corrected.filter((r) => r.passRaw05).length;
const passBHCount = corrected.filter((r) => r.passBH05).length;

const report = {
  generatedAtUtc: new Date().toISOString(),
  algorithm: 'Timothy Masters / neurotrader888 Monte Carlo Permutation Test (log-OHLC & log-return permutation, Phipson & Smyth unbiased p-value)',
  datasets: {
    intradaySource: 'BTCUSDT-UM-15m-2021-2025.csv (Binance Futures, read-only)',
    bars1d: bars1d.length,
    bars4h: bars4h.length,
    weeklySource: 'btc-weekly.json (2017-01-05..2026-11-05, read-only)',
    weeklyCount: weeklyCloses.length,
  },
  summary: {
    totalTested: corrected.length,
    passedRawP05: passRawCount,
    passedBH05: passBHCount,
    passRawRatePct: Number(((passRawCount / corrected.length) * 100).toFixed(1)),
    passBHRatePct: Number(((passBHCount / corrected.length) * 100).toFixed(1)),
  },
  results: corrected,
};

fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2));
console.log('\n=== MCPT RESULTS SUMMARY ===');
for (const r of corrected) {
  console.log(
    `${r.passBH05 ? 'PASS_BH' : r.passRaw05 ? 'RAW_05 ' : 'FAIL   '} | p=${r.pValue.toFixed(4)} qBH=${r.qValueBH.toFixed(4)} | real=${r.realValue} (permMed=${r.permMedian}, p95=${r.permP95})${r.realSharpe != null ? ` Sh=${r.realSharpe}` : ''} | ${r.strategy} [${r.dataset}]`
  );
}
console.log(`\nPassed raw p<0.05: ${passRawCount}/${corrected.length} (${report.summary.passRawRatePct}%) | Passed BH q<0.05: ${passBHCount}/${corrected.length} (${report.summary.passBHRatePct}%)`);
console.log(`Saved: ${OUT_JSON}`);
