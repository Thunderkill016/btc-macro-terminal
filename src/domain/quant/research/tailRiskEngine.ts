import type { CandlestickData } from '../../../types';
import { buildCausalFeatureRows, mean, quantile, stdSample } from './mathAndFeatures';

// ============================================================================
// 2. INSTITUTIONAL RISK ANALYTICS SUITE (VaR 95/99, CVaR, Stress Tests)
// ============================================================================

export interface TailRiskBand {
  confidenceLevel: number;
  historicalVarPct: number;
  parametricVarPct: number;
  cornishFisherVarPct: number;
  expectedShortfallPct: number;
  historicalVarUsd: number;
  expectedShortfallUsd: number;
}

export interface StressScenarioRow {
  scenarioVi: string;
  scenarioEn: string;
  priceShockPct: number;
  volMultiplier: number;
  portfolioPnlUsd: number;
  postShockEquityUsd: number;
  stressedVar99Pct: number;
}

export interface InstitutionalRiskSuite {
  lookbackBars: number;
  portfolioValueUsd: number;
  annualizedVolPct: number;
  annualizedReturnPct: number;
  maxDrawdownPct: number;
  currentDrawdownPct: number;
  sharpeRatio: number;
  sortinoRatio: number;
  calmarRatio: number;
  var95: TailRiskBand;
  var99: TailRiskBand;
  drawdownSeries: Array<{ time: string; drawdownPct: number }>;
  rollingSeries: Array<{ time: string; volPct: number; sharpe: number; sortino: number }>;
  stressTests: StressScenarioRow[];
}

export function computeInstitutionalRiskSuite(
  candles: CandlestickData[],
  lookbackDays = 180,
  portfolioValueUsd = 100000
): InstitutionalRiskSuite {
  const slice = candles.slice(-Math.max(45, lookbackDays + 30));
  const rets: number[] = [];
  const times: string[] = [];
  const prices: number[] = [];

  for (let i = 1; i < slice.length; i++) {
    if (slice[i - 1].close > 0 && slice[i].close > 0) {
      rets.push((slice[i].close - slice[i - 1].close) / slice[i - 1].close);
      times.push(slice[i].time);
      prices.push(slice[i].close);
    }
  }

  const winRets = rets.slice(-lookbackDays);
  const winTimes = times.slice(-lookbackDays);
  const winPrices = prices.slice(-lookbackDays);

  const ppy = 365;
  const rfPerDay = 0.04 / ppy;
  const mu = mean(winRets);
  const sd = stdSample(winRets) || 1e-6;
  const annVol = sd * Math.sqrt(ppy);
  // Compound (geometric) annualized return from log-returns to avoid +0.5*sigma^2 arithmetic drift bias
  const meanLogRet = mean(winRets.map((r) => Math.log(Math.max(0.05, 1 + r))));
  const annRet = Math.max(-0.95, Math.min(5.0, Math.expm1(meanLogRet * ppy)));

  const downsideSq = winRets.map((r) => Math.min(0, r - rfPerDay) ** 2);
  const downSd = Math.sqrt(mean(downsideSq)) || 1e-6;
  const sharpe = ((mu - rfPerDay) / sd) * Math.sqrt(ppy);
  const sortino = ((mu - rfPerDay) / downSd) * Math.sqrt(ppy);

  // Skewness & excess kurtosis clamped for monotonic Cornish-Fisher tail expansion
  const n = Math.max(1, winRets.length);
  const rawSkew = winRets.reduce((a, r) => a + ((r - mu) / sd) ** 3, 0) / n;
  const rawExKurt = winRets.reduce((a, r) => a + ((r - mu) / sd) ** 4, 0) / n - 3;
  const skew = Math.max(-1.2, Math.min(1.2, rawSkew));
  const exKurt = Math.max(0, Math.min(6.0, rawExKurt));

  const calcBand = (conf: number): TailRiskBand => {
    const q = quantile(winRets, 1 - conf);
    const histVar = Math.max(0, -q);
    const tail = winRets.filter((r) => r <= q);
    const es = tail.length ? Math.max(0, -mean(tail)) : histVar;
    const z = conf === 0.99 ? -2.32635 : -1.64485;
    const paramVar = Math.max(0, -(mu + z * sd));
    const zCf =
      z +
      ((z * z - 1) * skew) / 6 +
      ((z ** 3 - 3 * z) * exKurt) / 24 -
      ((2 * z ** 3 - 5 * z) * skew * skew) / 36;
    const cfVar = Math.max(paramVar * 0.65, -(mu + zCf * sd));
    return {
      confidenceLevel: conf,
      historicalVarPct: Number((histVar * 100).toFixed(3)),
      parametricVarPct: Number((paramVar * 100).toFixed(3)),
      cornishFisherVarPct: Number((cfVar * 100).toFixed(3)),
      expectedShortfallPct: Number((es * 100).toFixed(3)),
      historicalVarUsd: Math.round(histVar * portfolioValueUsd),
      expectedShortfallUsd: Math.round(es * portfolioValueUsd),
    };
  };

  let peak = winPrices[0] || 1;
  let maxDd = 0;
  const drawdownSeries = winPrices.map((p, i) => {
    peak = Math.max(peak, p);
    const dd = ((p / peak) - 1) * 100;
    if (dd < maxDd) maxDd = dd;
    return { time: winTimes[i], drawdownPct: Number(dd.toFixed(2)) };
  });
  const currentDd = drawdownSeries.length ? drawdownSeries[drawdownSeries.length - 1].drawdownPct : 0;

  const rollW = 30;
  const rollingSeries: Array<{ time: string; volPct: number; sharpe: number; sortino: number }> = [];
  for (let i = rollW; i < rets.length; i++) {
    const sub = rets.slice(i - rollW, i);
    const sm = mean(sub);
    const ssd = stdSample(sub) || 1e-6;
    const dsd = Math.sqrt(mean(sub.map((r) => Math.min(0, r - rfPerDay) ** 2))) || 1e-6;
    rollingSeries.push({
      time: times[i],
      volPct: Number((ssd * Math.sqrt(ppy) * 100).toFixed(2)),
      sharpe: Number((((sm - rfPerDay) / ssd) * Math.sqrt(ppy)).toFixed(2)),
      sortino: Number((((sm - rfPerDay) / dsd) * Math.sqrt(ppy)).toFixed(2)),
    });
  }

  const stressTemplates = [
    { vi: 'BTC giảm nhanh -10% (Pullback)', en: 'BTC -10% Flash Pullback', shock: -10, vm: 1.35 },
    { vi: 'BTC sập rũ đòn bẩy -20%', en: 'BTC -20% Leverage Flush', shock: -20, vm: 1.75 },
    { vi: 'Khủng hoảng thanh khoản vĩ mô -35%', en: 'BTC -35% Macro Crisis', shock: -35, vm: 2.25 },
    { vi: 'Bùng nổ biến động 2x (Vol Regime Shift)', en: 'Volatility 2x Spike Shift', shock: -12, vm: 2.0 },
    { vi: 'Đứt gãy tương quan tài sản (-15%)', en: 'Cross-Asset Correlation Shock', shock: -15, vm: 1.6 },
  ];
  const stressTests: StressScenarioRow[] = stressTemplates.map((st) => {
    const pnl = Math.round(portfolioValueUsd * (st.shock / 100));
    const stressedVol = annVol * st.vm;
    const stressedVar99 = Number((2.32635 * (stressedVol / Math.sqrt(365)) * 100).toFixed(2));
    return {
      scenarioVi: st.vi,
      scenarioEn: st.en,
      priceShockPct: st.shock,
      volMultiplier: st.vm,
      portfolioPnlUsd: pnl,
      postShockEquityUsd: portfolioValueUsd + pnl,
      stressedVar99Pct: stressedVar99,
    };
  });

  return {
    lookbackBars: winRets.length,
    portfolioValueUsd,
    annualizedVolPct: Number((annVol * 100).toFixed(2)),
    annualizedReturnPct: Number((annRet * 100).toFixed(2)),
    maxDrawdownPct: Number(maxDd.toFixed(2)),
    currentDrawdownPct: currentDd,
    sharpeRatio: Number(sharpe.toFixed(2)),
    sortinoRatio: Number(sortino.toFixed(2)),
    calmarRatio: Number(((annRet * 100) / Math.max(Math.abs(maxDd), 0.1)).toFixed(2)),
    var95: calcBand(0.95),
    var99: calcBand(0.99),
    drawdownSeries: drawdownSeries.slice(-180),
    rollingSeries: rollingSeries.slice(-150),
    stressTests,
  };
}

