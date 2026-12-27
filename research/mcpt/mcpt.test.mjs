import assert from 'node:assert/strict';
import { createRng, permuteOhlc, permuteClose, pValue, profitFactor } from './mcpt.mjs';

// 1. OHLC permutation preserves length, anchored prefix, OHLC validity, start & end prices
const synthBars = [];
let p = 100;
const rng0 = createRng(42);
for (let i = 0; i < 120; i++) {
  const o = p * Math.exp((rng0() - 0.5) * 0.01);
  const c = o * Math.exp((rng0() - 0.49) * 0.04);
  const h = Math.max(o, c) * Math.exp(rng0() * 0.02);
  const l = Math.min(o, c) * Math.exp(-rng0() * 0.02);
  synthBars.push({ t: i, o, h, l, c });
  p = c;
}

const pBars = permuteOhlc(synthBars, createRng(99), 40);
assert.equal(pBars.length, synthBars.length);
for (let i = 0; i < 40; i++) {
  assert.equal(pBars[i].c, synthBars[i].c, 'Prefix before startIdx must be untouched');
}
for (let i = 0; i < pBars.length; i++) {
  const b = pBars[i];
  assert(b.h >= Math.max(b.o, b.c) - 1e-9, 'High invariant');
  assert(b.l <= Math.min(b.o, b.c) + 1e-9, 'Low invariant');
}
assert(
  Math.abs(pBars.at(-1).c / synthBars.at(-1).c - 1) < 1e-9,
  'End price must be preserved exactly under full log-return permutation'
);

// 2. Close permutation preserves exact start/end and reproducibility
const closes = synthBars.map((b) => b.c);
const pc1 = permuteClose(closes, createRng(1234), 0);
const pc2 = permuteClose(closes, createRng(1234), 0);
assert.equal(pc1[0], closes[0]);
assert(Math.abs(pc1.at(-1) / closes.at(-1) - 1) < 1e-9);
assert.deepEqual(Array.from(pc1), Array.from(pc2));

// 3. Phipson & Smyth unbiased p-value never returns 0
assert.equal(pValue(10, [1, 2, 3, 4]), 1 / 5);
assert.equal(pValue(2, [1, 2, 3, 4]), 4 / 5);

// 4. Planted strong trend edge MUST achieve p < 0.02; pure random walk stays non-significant
function momentumPf(arr) {
  const rets = [];
  for (let i = 2; i < arr.length; i++) {
    const pos = arr[i - 1] > arr[i - 2] ? 1 : -1;
    rets.push(pos * Math.log(arr[i] / arr[i - 1]));
  }
  return profitFactor(rets);
}

const trend = [100];
const rngTrend = createRng(7);
for (let i = 1; i < 300; i++) {
  // Strong positive autocorrelation (AR(1) rho=0.55)
  const prev = i > 1 ? Math.log(trend[i - 1] / trend[i - 2]) : 0;
  trend.push(trend[i - 1] * Math.exp(0.55 * prev + (rngTrend() - 0.5) * 0.03));
}
const trendReal = momentumPf(trend);
const trendPerms = Array.from({ length: 199 }, (_, k) => momentumPf(permuteClose(trend, createRng(1000 + k), 0)));
const trendP = pValue(trendReal, trendPerms);
assert(trendP < 0.02, `Expected planted trend edge p < 0.02, got ${trendP}`);

const rw = [100];
const rngRw = createRng(8);
for (let i = 1; i < 300; i++) {
  rw.push(rw[i - 1] * Math.exp((rngRw() - 0.5) * 0.03));
}
const rwReal = momentumPf(rw);
const rwPerms = Array.from({ length: 199 }, (_, k) => momentumPf(permuteClose(rw, createRng(2000 + k), 0)));
const rwP = pValue(rwReal, rwPerms);
assert(rwP > 0.05, `Expected pure random walk p > 0.05, got ${rwP}`);

console.log(`PASS mcpt.test.mjs | plantedTrend p=${trendP.toFixed(4)} (PF ${trendReal.toFixed(2)}) | randomWalk p=${rwP.toFixed(4)} (PF ${rwReal.toFixed(2)})`);
