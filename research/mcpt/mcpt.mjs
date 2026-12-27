/**
 * Monte Carlo Permutation Test (MCPT) — Timothy Masters / neurotrader888/mcpt port
 * Zero-dependency, deterministic, reproducible ES module.
 *
 * Preserves exact marginal return distributions (skewness, fat tails, drift)
 * and start/end anchors while destroying serial temporal structure so strategies
 * are rigorously tested against data-mining / selection bias.
 */

export function createRng(seed = 20261227) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleInPlace(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Exact log-OHLC bar permutation (Masters, 2018; neurotrader888/mcpt).
 * Bars before `startIdx` are kept intact (anchored) for walk-forward OOS MCPT.
 * Separately shuffles inter-bar gaps ln(O_t / C_{t-1}) and intra-bar shapes
 * (ln(H/O), ln(L/O), ln(C/O)) so OHLC validity and volatility scale persist.
 *
 * @param {Array<{t:number,o:number,h:number,l:number,c:number}>} bars
 * @param {() => number} rng
 * @param {number} startIdx  First index allowed to permute (0 for in-sample; trainEnd for OOS)
 */
export function permuteOhlc(bars, rng, startIdx = 0) {
  const n = bars.length;
  if (n < 3) return bars.slice();
  const permStart = Math.max(1, Math.min(n - 2, startIdx));
  const out = new Array(n);
  for (let i = 0; i < permStart; i++) {
    out[i] = { ...bars[i] };
  }

  const count = n - permStart;
  const gaps = new Float64Array(count);
  const relH = new Float64Array(count);
  const relL = new Float64Array(count);
  const relC = new Float64Array(count);
  const orderBody = new Int32Array(count);
  const orderGap = new Int32Array(count);

  for (let k = 0; k < count; k++) {
    const i = permStart + k;
    const prevC = bars[i - 1].c;
    const b = bars[i];
    gaps[k] = Math.log(b.o / prevC);
    relH[k] = Math.log(b.h / b.o);
    relL[k] = Math.log(b.l / b.o);
    relC[k] = Math.log(b.c / b.o);
    orderBody[k] = k;
    orderGap[k] = k;
  }

  shuffleInPlace(orderBody, rng);
  shuffleInPlace(orderGap, rng);

  // Anchor first permuted bar's open to exact real gap? Use shuffled gap/body from permStart.
  let logPrevC = Math.log(bars[permStart - 1].c);
  for (let k = 0; k < count; k++) {
    const bi = orderBody[k];
    const gi = orderGap[k];
    const logO = logPrevC + gaps[gi];
    const logH = logO + relH[bi];
    const logL = logO + relL[bi];
    const logC = logO + relC[bi];
    const o = Math.exp(logO);
    const c = Math.exp(logC);
    const h = Math.max(o, c, Math.exp(logH));
    const l = Math.min(o, c, Math.exp(logL));
    out[permStart + k] = { t: bars[permStart + k].t, o, h, l, c };
    logPrevC = logC;
  }
  return out;
}

/**
 * Exact log-return permutation for close-only series (e.g. weekly BTC closes).
 * Preserves exact return multiset, start price, AND end price.
 */
export function permuteClose(closes, rng, startIdx = 0) {
  const n = closes.length;
  if (n < 3) return Float64Array.from(closes);
  const permStart = Math.max(1, Math.min(n - 2, startIdx));
  const out = new Float64Array(n);
  for (let i = 0; i < permStart; i++) out[i] = closes[i];

  const count = n - permStart;
  const rets = new Float64Array(count);
  for (let k = 0; k < count; k++) {
    const i = permStart + k;
    rets[k] = Math.log(closes[i] / closes[i - 1]);
  }
  shuffleInPlace(rets, rng);

  let logP = Math.log(closes[permStart - 1]);
  for (let k = 0; k < count; k++) {
    logP += rets[k];
    out[permStart + k] = Math.exp(logP);
  }
  return out;
}

/**
 * Phipson & Smyth (2010) exact unbiased Monte Carlo p-value: (1 + k) / (1 + N).
 * Never returns 0.
 */
export function pValue(realScore, permScores) {
  const N = permScores.length;
  if (N === 0) return 1;
  let ge = 0;
  for (let i = 0; i < N; i++) {
    if (permScores[i] >= realScore) ge++;
  }
  return (1 + ge) / (1 + N);
}

/**
 * Profit factor over an array of bar log/simple strategy returns.
 */
export function profitFactor(returns) {
  let gain = 0;
  let loss = 0;
  for (let i = 0; i < returns.length; i++) {
    const r = returns[i];
    if (r > 0) gain += r;
    else if (r < 0) loss -= r;
  }
  if (loss === 0) return gain > 0 ? 10 : 1;
  return gain / loss;
}

export function annualizedSharpe(returns, periodsPerYear) {
  const n = returns.length;
  if (n < 2) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += returns[i];
  const mean = sum / n;
  let sq = 0;
  for (let i = 0; i < n; i++) {
    const d = returns[i] - mean;
    sq += d * d;
  }
  const sd = Math.sqrt(sq / (n - 1));
  if (sd === 0) return 0;
  return (mean / sd) * Math.sqrt(periodsPerYear);
}
