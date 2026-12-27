import assert from 'node:assert/strict';
import {
  robustZScore,
  gramSchmidtOrthogonalize,
  computeEwmacForecasts,
  computeCycleForecast,
  runCarverBacktest,
  computeResidualEtfFlow,
  computeDealerGexFlip,
  runPurgedMetaLabeling,
  deflatedSharpeRatio,
  evaluateStatisticalGates,
} from './carver-engine.mjs';
import { createRng } from '../mcpt/mcpt.mjs';

function makeDailyBars(n = 600, seed = 42, drift = 0.0005, vol = 0.025) {
  const rng = createRng(seed);
  const bars = [];
  let px = 30000;
  const t0 = Date.UTC(2022, 0, 1);
  for (let i = 0; i < n; i++) {
    // Box-Muller normal
    const u1 = Math.max(1e-9, rng());
    const u2 = rng();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    px = Math.max(1000, px * Math.exp(drift + vol * z));
    bars.push({
      date: new Date(t0 + i * 86_400_000).toISOString().slice(0, 10),
      close: px,
      fundingDaily: 0.00025,
      basisFrac: 0.001,
    });
  }
  return bars;
}

// 1. Strict anti-lookahead test: mutate all prices after `cut` by 3x
const barsA = makeDailyBars(520, 7);
const cut = 380;
const barsB = barsA.map((b, i) => (i > cut ? { ...b, close: b.close * 3 } : { ...b }));
const ewA = computeEwmacForecasts(barsA.map((b) => b.close));
const ewB = computeEwmacForecasts(barsB.map((b) => b.close));
const btA = runCarverBacktest(barsA, { forecasts: ewA.combined, startIdx: 256, bufferFrac: 0.1 });
const btB = runCarverBacktest(barsB, { forecasts: ewB.combined, startIdx: 256, bufferFrac: 0.1 });
for (let i = 0; i <= cut; i++) {
  assert.equal(ewA.combined[i], ewB.combined[i], `EWMAC look-ahead leak at ${i}`);
  assert.equal(btA.weights[i], btB.weights[i], `Weight look-ahead leak at ${i}`);
}
const valA = barsA.map((b) => b.close / 30000);
const valB = barsB.map((b) => b.close / 30000);
const cyA = computeCycleForecast(valA);
const cyB = computeCycleForecast(valB);
for (let i = 0; i <= cut + 1; i++) {
  assert.equal(cyA.forecast[i], cyB.forecast[i], `Cycle lagged look-ahead leak at ${i}`);
}

// 2. No-Trade Buffer reduces turnover & fees strictly
const btNoBuf = runCarverBacktest(barsA, { forecasts: ewA.combined, startIdx: 256, bufferFrac: 0.0 });
assert(btA.stats.totalTurnover < btNoBuf.stats.totalTurnover, 'Buffer 10% must lower turnover');
assert(btA.stats.totalFeePct < btNoBuf.stats.totalFeePct, 'Buffer 10% must lower fees');

// 3. Robust Z & Gram-Schmidt orthogonalization sanity
const zTest = robustZScore(barsA.map((b) => b.close), 120, 40);
assert(Number.isFinite(zTest[200]));
const x1 = barsA.map((_, i) => Math.sin(i / 5));
const x2 = x1.map((v, i) => 2 * v + Math.cos(i / 7));
const x2Orth = gramSchmidtOrthogonalize(x1, x2, 120, 40);
assert(Number.isFinite(x2Orth[200]));

// 4. Residual ETF Flow: fail-closed <40 sessions, recovers planted shock when >=60
const shortEtf = Array.from({ length: 13 }, (_, i) => ({ dateIso: `2026-12-${String(i + 1).padStart(2, '0')}`, netFlowMillionsUSD: 100 }));
assert.equal(computeResidualEtfFlow(shortEtf, new Map()).ready, false);

const rng = createRng(99);
const etfRows = [];
const retMap = new Map();
let prevF = 0;
for (let i = 0; i < 100; i++) {
  const dt = new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
  const r = (rng() - 0.5) * 0.04;
  retMap.set(dt, r);
  const shock = i === 95 ? 500 : 0;
  const flow = 1500 * r + 0.4 * prevF + shock;
  etfRows.push({ dateIso: dt, netFlowMillionsUSD: flow });
  prevF = flow;
}
const resEtf = computeResidualEtfFlow(etfRows, retMap, { minSessions: 40, ridgeLambda: 0.5 });
assert.equal(resEtf.ready, true);
const shockRow = resEtf.residuals.find((x) => x.dateIso === etfRows[95].dateIso);
assert(shockRow && shockRow.residualM > 350, `Expected shock >350, got ${shockRow?.residualM}`);

// 5. Dealer GEX & Gamma Flip sits between Put wall and Call wall
const buckets = [
  { strike: 40000, callOiBtc: 100, putOiBtc: 4000 },
  { strike: 45000, callOiBtc: 200, putOiBtc: 3000 },
  { strike: 50000, callOiBtc: 1500, putOiBtc: 1500 },
  { strike: 55000, callOiBtc: 3500, putOiBtc: 300 },
  { strike: 60000, callOiBtc: 4500, putOiBtc: 100 },
];
const gexHigh = computeDealerGexFlip(buckets, 57000, 55, 14);
const gexLow = computeDealerGexFlip(buckets, 43000, 55, 14);
assert.equal(gexHigh.gexRegime, 'POSITIVE_DAMPENING');
assert.equal(gexLow.gexRegime, 'NEGATIVE_AMPLIFYING');
assert(gexHigh.gammaFlipUsd > 45000 && gexHigh.gammaFlipUsd < 55000, `Flip out of band: ${gexHigh.gammaFlipUsd}`);
assert.equal(gexLow.relativeModeOnly, true);

// 6. Meta-Labeling L2: positive BSS on planted signal, drops <= 0 on shuffled noise
const metaBars = [];
const primary = [];
const featPlanted = [];
const featNoise = [];
const rngM = createRng(123);
let mpx = 50000;
let curRegime = 1;
for (let i = 0; i < 480; i++) {
  if (i % 15 === 0) curRegime = rngM() > 0.5 ? 1 : -1;
  const ret = 0.01 * curRegime + (rngM() - 0.5) * 0.008;
  mpx *= 1 + ret;
  metaBars.push({ date: new Date(Date.UTC(2024, 0, 1) + i * 86_400_000).toISOString().slice(0, 10), close: mpx });
  primary.push(1);
  featPlanted.push([curRegime, (rngM() - 0.5) * 0.4]);
  featNoise.push([rngM() - 0.5, rngM() - 0.5]);
}
const metaGood = runPurgedMetaLabeling(metaBars, primary, featPlanted, { maxHold: 8, purgeDays: 8, embargoDays: 4, minTrain: 40 });
const metaBad = runPurgedMetaLabeling(metaBars, primary, featNoise, { maxHold: 8, purgeDays: 8, embargoDays: 4, minTrain: 40 });
assert.equal(metaGood.ready, true);
assert(metaGood.bss > 0.1, `Expected strong BSS on planted feature, got ${metaGood.bss}`);
assert(metaBad.bss <= 0.05, `Expected near/below 0 BSS on noise, got ${metaBad.bss}`);

// 7. DSR & Gate Evaluator reject weak strategies
const dsrWeak = deflatedSharpeRatio({ sharpeAnn: 0.4, nObs: 1000, trials: 20 });
const gateReject = evaluateStatisticalGates({ wfe: 0.2, bss: -0.05, mcptP: 0.4, dsr: dsrWeak.dsr, profitFactor: 1.05, nTrades: 20 });
assert.equal(gateReject.status, 'REJECT');

console.log(`PASS carver-engine: no-lookahead verified, buffer cuts fees ${btNoBuf.stats.totalFeePct.toFixed(2)}%->${btA.stats.totalFeePct.toFixed(2)}%, ETF shock=${shockRow.residualM.toFixed(0)}M, GEX flip=$${gexHigh.gammaFlipUsd}, Meta BSS planted=${metaGood.bss.toFixed(3)} vs noise=${metaBad.bss.toFixed(3)}`);
