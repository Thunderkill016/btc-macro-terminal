import { CenteredForecast } from './centeredForecast';
import { OrdinalForecast, rankAuc } from './cycleOrdinal';
import { DAY } from '../src/features/overview/cycleSignals';
import { CycleFrequencyModel, type CycleState } from '../src/domain/quant/cycleForecast';
import { iso, type Daily } from './cycleSources';

export type Row = CycleState & { score: number; day: string; sourceDay: string; m2Published: string };
type Probabilities = NonNullable<ReturnType<CycleFrequencyModel['predict']>>;
export type Forecast = { centered: number; score: number; ordinal: number; day: string; lastLabel: string; y: number; probabilities: Probabilities };
const avg = (a: number[]) => a.reduce((s,x) => s+x,0) / a.length;
const r = (v: number) => Number(v.toFixed(6));
const positive = (v: number | undefined): v is number => v !== undefined && Number.isFinite(v) && v > 0;

export function walkForward(rows: Row[], prices: Daily, h: number, cutoff: string) {
  const model = new CycleFrequencyModel(h);
  const ordinal = new OrdinalForecast(h);
  const centered = new CenteredForecast(h);
  const forecasts: Forecast[] = [];
  let next = 0, lastLabel = '', previous = '';
  const due = (row: Row) => iso(Date.parse(row.day) + h*DAY);
  for (const row of rows) {
    if (![row.day,row.sourceDay,row.m2Published].every(d => Number.isFinite(Date.parse(d)) && iso(Date.parse(d)) === d) ||
        row.day <= previous || row.sourceDay >= row.day || row.m2Published >= row.day ||
        !positive(row.price) || prices.get(row.day) !== row.price) throw Error('Invalid forecast origin ' + row.day);
    previous = row.day;
    if (due(row) > cutoff) break;
    // Gaps in source data remove an origin but never move its settlement.
    while (next < rows.length && due(rows[next]) < row.day) {
      const old = rows[next++], target = due(old);
      const outcome = prices.get(target);
      if (!positive(outcome)) continue;
      model.observe(old, outcome > old.price);
      ordinal.observe(old.score, outcome > old.price);
      centered.observe(old.score, outcome > old.price);
      lastLabel = target;
    }
    const probabilities = model.predict(row);
    if (!probabilities) continue;
    const end = prices.get(due(row));
    if (positive(end)) forecasts.push({ day: row.day, lastLabel, y: Number(end > row.price),
      probabilities, score: row.score, ordinal: ordinal.predict(row.score), centered: centered.predict(row.score) });
  }
  return forecasts;
}

export function nonOverlapping(dates: string[], h: number) {
  let until = -Infinity, n = 0;
  for (const date of dates) {
    const t = Date.parse(date);
    if (t >= until) { n++; until = t+h*DAY; }
  }
  return n;
}

// Circular paired block bootstrap, block size H calendar days. Preserve gaps and
// use the same draws for both models. No interval for fewer than ten full blocks.
export function pairedInterval(rows: {day:string}[], delta: number[], h: number) {
  const t0 = Date.parse(rows[0].day);
  const length = 1 + (Date.parse(rows[rows.length-1].day) - t0)/DAY;
  if (length < 10*h || nonOverlapping(rows.map(o => o.day), h) < 10) return null;
  const byDay = new Map(rows.map((o,i) => [(Date.parse(o.day)-t0)/DAY, delta[i]]));
  let seed = 58723;
  const draws = [];
  for (let j=0; j<2000; j++) {
    let n=0, sum=0;
    for (let i=0; i<length; i+=h) {
      seed = (Math.imul(1664525,seed) + 1013904223) >>> 0;
      const start = Math.floor(seed / 4294967296 * length);
      for (let k=0; k<h && i+k<length; k++) {
        const d = byDay.get((start+k)%length);
        if (d != null) { sum += d; n++; }
      }
    }
    if (n) draws.push(sum/n);
  }
  draws.sort((a,b)=>a-b);
  return [r(draws[Math.floor(draws.length*.025)]),r(draws[Math.floor(draws.length*.975)])];
}

export function evaluate(f: Forecast[], h: number, interval = true) {
  if (!f.length) throw Error('No matched out-of-sample forecasts');
  const dates = f.map(row => row.day);
  const losses = (key: keyof Probabilities) => f.map(o => (o.probabilities[key]-o.y)**2);
  const baseline = avg(losses('base'));
  const measure = (key: keyof Probabilities) => {
    const brier = avg(losses(key));
    const hit = avg(f.map(o => Number((o.probabilities[key] >= .5) === Boolean(o.y))));
    const logLoss = -avg(f.map(o => {
      const p = Math.min(1-1e-12,Math.max(1e-12,o.probabilities[key]));
      return Math.log(o.y ? p : 1-p);
    }));
    return { brier: r(brier), skill: baseline > 0 ? r(1-brier/baseline) : null, accuracy: r(hit), logLoss: r(logLoss) };
  };
  const scores = { base: measure('base'), coinFlip: measure('coinFlip'), conservative: measure('conservative'), trend: measure('trend'), score: measure('score'),
    mvrv: measure('mvrv'), weekly: measure('weekly'), noMiner: measure('noMiner'),
    noScore: measure('noScore'), candidate: measure('candidate') };
  const previous = losses('trend');
  const change = losses('candidate').map((x,i)=>x-previous[i]);
  return { h, n: f.length, first: dates[0], last: dates[dates.length-1],
    disjoint: nonOverlapping(dates,h), positive: r(avg(f.map(o=>o.y))), scores,
    deltaBrier: r(avg(change)), interval95: interval ? pairedInterval(f,change,h) : null };
}

// Report separately from the frozen first experiment. Reuse the exact same
// forecasts, training cutoffs and calendar days for each paired comparison.
export function evaluateOrdinal(f: Forecast[], h: number, intervals = true) {
  if (!f.length) throw Error('No matched out-of-sample forecasts');
  const errors = f.map(o => (o.ordinal-o.y)**2);
  const brier = avg(errors);
  const comparisons = (['coinFlip','base','trend','score','candidate'] as const).map(key => {
    const delta = f.map((o,i) => errors[i]-(o.probabilities[key]-o.y)**2);
    return [key, { delta: r(avg(delta)),
      interval95: intervals && (key==='coinFlip' || key==='trend') ? pairedInterval(f,delta,h) : null }];
  });
  const years = [...new Set(f.map(o=>o.day.slice(0,4)))].map(year => {
    const subset = f.filter(o=>o.day.startsWith(year));
    return { year, n:subset.length, rawAuc:rankAuc(subset),
      brier:r(avg(subset.map(o=>(o.ordinal-o.y)**2))),
      trend:r(avg(subset.map(o=>(o.probabilities.trend-o.y)**2))) };
  });
  return { h, n:f.length, first:f[0].day, last:f[f.length-1].day, rawAuc:rankAuc(f),
    brier:r(brier), accuracy:r(avg(f.map(o=>Number((o.ordinal>=.5) === Boolean(o.y))))),
    logLoss:r(-avg(f.map(o=>Math.log(o.y ? o.ordinal : 1-o.ordinal)))),
    comparisons:Object.fromEntries(comparisons), years };
}

// Descriptive association of the reconstructed valuation bands with future returns.
// Separate from daily out-of-sample probability scoring.
export function bandOutcomes(rows: Row[], prices: Daily, h: number, cutoff: string) {
  const mature = rows.filter(row => iso(Date.parse(row.day)+h*DAY) <= cutoff);
  const summaries = ['hot','neutral','discount','deep','all'].map(band => {
    const subset = mature.filter(row => band==='all' || row.band===band);
    if (!subset.length) return { band, n: 0 };
    const observations = subset.map(row=>{
      const start = Date.parse(row.day);
      let peak=row.price, worst=0, units=0, entry=0, end=0;
      for (let i=1;i<=h;i++) {
        const p = prices.get(iso(start+i*DAY));
        if (!positive(p)) throw Error('Missing price path');
        if (i===1) entry=p;
        peak=Math.max(peak,p);
        worst=Math.min(worst,p/peak-1);
        units+=1/h/p;
        end=p;
      }
      return { gain: end/row.price-1, worst, single: end/entry*.999**2-1, dca: end*units*.999**2-1 };
    });
    const gains = observations.map(o=>o.gain).sort((a,b)=>a-b);
    return { band, n: subset.length, first: subset[0].day, last: subset[subset.length-1].day,
      disjoint: nonOverlapping(subset.map(row=>row.day),h), wins: gains.filter(g=>g>0).length,
      median: r((gains[Math.floor((gains.length-1)/2)]+gains[Math.floor(gains.length/2)])/2),
      worstDrawdown: r(Math.min(...observations.map(o=>o.worst))),
      singleNet: r(avg(observations.map(o=>o.single))), dailyNet: r(avg(observations.map(o=>o.dca))) };
  });
  return summaries;
}
