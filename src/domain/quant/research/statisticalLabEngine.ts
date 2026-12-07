import type { CandlestickData } from '../../../types';
import {
  buildCausalFeatureRows,
  chiSquareSurvival,
  fTestPValue,
  mackinnonAdfCriticalAndPValue,
  mackinnonEngleGrangerCriticalAndPValue,
  mean,
  olsMulti,
  pearsonCorr,
  quantile,
  solveLinearSystem,
  spearmanCorr,
  stdSample,
  twoTailedStudentTP,
  type CausalFeatureRow,
  type ResearchVariableId,
  type StatisticalExperimentConfig,
  type StatisticalExperimentOutput,
} from './mathAndFeatures';

// ============================================================================
// 1. STATISTICAL RESEARCH LAB (10 METHODS)
// ============================================================================

function extractVar(rows: CausalFeatureRow[], id: ResearchVariableId, horizon: number): Array<number | null> {
  if (id === 'forward_return') {
    return rows.map((r, i) => {
      const target = rows[i + Math.max(1, horizon)];
      if (!target || r.close <= 0 || target.close <= 0) return null;
      return Math.log(target.close / r.close);
    });
  }
  return rows.map((r) => r[id] ?? null);
}

export function runStatisticalLabExperiment(
  candles: CandlestickData[],
  config: StatisticalExperimentConfig
): StatisticalExperimentOutput {
  const allRows = buildCausalFeatureRows(candles);
  const rows = allRows.slice(-Math.max(40, Math.min(config.lookback, allRows.length)));
  const xArr = extractVar(rows, config.xVariable, config.forecastHorizon);
  const yArr = extractVar(rows, config.yVariable, config.forecastHorizon);

  const pairs: Array<{ time: string; x: number; y: number }> = [];
  for (let i = 0; i < rows.length; i++) {
    if (xArr[i] !== null && yArr[i] !== null && Number.isFinite(xArr[i]) && Number.isFinite(yArr[i])) {
      pairs.push({ time: rows[i].time, x: xArr[i] as number, y: yArr[i] as number });
    }
  }

  const alpha = config.significanceLevel || 0.05;

  if (config.method === 'correlation_matrix') {
    const vars: ResearchVariableId[] = ['log_return', 'rsi_14', 'ema_spread', 'hv_30', 'atr_pct', 'volume_zscore'];
    const extracted = Object.fromEntries(vars.map((v) => [v, extractVar(rows, v, 1)]));
    const values: Record<string, Record<string, number | null>> = {};
    const pValues: Record<string, Record<string, number | null>> = {};
    const fn = config.corrMethod === 'spearman' ? spearmanCorr : pearsonCorr;

    for (const v1 of vars) {
      values[v1] = {};
      pValues[v1] = {};
      for (const v2 of vars) {
        if (v1 === v2) {
          values[v1][v2] = 1;
          pValues[v1][v2] = 0;
          continue;
        }
        const px: number[] = [];
        const py: number[] = [];
        for (let i = 0; i < rows.length; i++) {
          const a = extracted[v1][i];
          const b = extracted[v2][i];
          if (a !== null && b !== null) {
            px.push(a);
            py.push(b);
          }
        }
        const res = fn(px, py);
        values[v1][v2] = Number(res.r.toFixed(3));
        pValues[v1][v2] = Number(res.pValue.toFixed(5));
      }
    }
    return {
      method: 'correlation_matrix',
      titleVi: `Ma trận tương quan (${config.corrMethod === 'spearman' ? 'Spearman' : 'Pearson'})`,
      titleEn: `Factor Correlation Matrix (${config.corrMethod === 'spearman' ? 'Spearman' : 'Pearson'})`,
      observations: rows.length,
      pValue: null,
      isSignificant: null,
      summaryStats: {
        variables: vars.length,
        method: config.corrMethod || 'pearson',
        window_bars: rows.length,
      },
      matrix: { variables: vars, values, pValues },
      assumptionsVi: ['Chỉ dùng các cặp quan sát đầy đủ, không điền 0 thay dữ liệu thiếu.', 'Pearson đo tuyến tính; Spearman đo quan hệ đơn điệu theo hạng.'],
      assumptionsEn: ['Pairwise complete observations without zero-imputation.', 'Pearson tests linear dependence; Spearman tests monotonic rank dependence.'],
    };
  }

  if (config.method === 'rolling_correlation') {
    const w = Math.max(10, Math.min(config.window || 30, Math.max(10, pairs.length - 2)));
    const fn = config.corrMethod === 'spearman' ? spearmanCorr : pearsonCorr;
    const series: Array<{ time: string; value: number }> = [];
    for (let i = w - 1; i < pairs.length; i++) {
      const sub = pairs.slice(i - w + 1, i + 1);
      const { r } = fn(sub.map((p) => p.x), sub.map((p) => p.y));
      series.push({ time: pairs[i].time, value: Number(r.toFixed(4)) });
    }
    const overall = fn(pairs.map((p) => p.x), pairs.map((p) => p.y));
    const vals = series.map((s) => s.value);
    return {
      method: 'rolling_correlation',
      titleVi: `Tương quan trượt ${w} phiên: ${config.xVariable} vs ${config.yVariable}`,
      titleEn: `Rolling ${w}-Bar Correlation: ${config.xVariable} vs ${config.yVariable}`,
      observations: series.length,
      pValue: Number(overall.pValue.toFixed(6)),
      isSignificant: overall.pValue < alpha,
      summaryStats: {
        overall_corr: Number(overall.r.toFixed(4)),
        latest_corr: vals.length ? vals[vals.length - 1] : null,
        mean_corr: vals.length ? Number(mean(vals).toFixed(4)) : null,
        min_corr: vals.length ? Math.min(...vals) : null,
        max_corr: vals.length ? Math.max(...vals) : null,
      },
      series,
      assumptionsVi: [`Cửa sổ trượt ${w} phiên hoàn toàn nhân quả (không nhìn trước tương lai).`],
      assumptionsEn: [`Strictly causal trailing ${w}-bar window without look-ahead.`],
    };
  }

  if (config.method === 'adf') {
    const s = xArr.filter((v): v is number => v !== null && Number.isFinite(v));
    const diff = s.slice(1).map((v, i) => v - s[i]);
    const pLag = Math.max(1, Math.min(config.maxLag || 2, 6));
    const dim = 2 + pLag;
    const X: number[][] = [];
    const Y: number[] = [];
    for (let i = pLag; i < diff.length; i++) {
      const row = [1, s[i]];
      for (let l = 1; l <= pLag; l++) row.push(diff[i - l]);
      X.push(row);
      Y.push(diff[i]);
    }
    const { beta, rss } = olsMulti(X, Y);
    const gamma = beta[1] ?? 0;
    const s2 = rss / Math.max(1, Y.length - dim);
    const xtx = Array.from({ length: dim }, () => new Array(dim).fill(0));
    for (let i = 0; i < X.length; i++) {
      for (let a = 0; a < dim; a++) for (let b = 0; b < dim; b++) xtx[a][b] += X[i][a] * X[i][b];
    }
    const unit1 = new Array(dim).fill(0);
    unit1[1] = 1;
    const invCol1 = solveLinearSystem(xtx, unit1);
    const seGamma = Math.sqrt(Math.max(1e-12, s2 * Math.max(1e-12, invCol1[1])));
    const adfStat = gamma / seGamma;
    // Exact MacKinnon (1994/2010) finite-sample response-surface critical values & probit-interpolated p-value
    const { crit1, crit5, crit10, pValue: approxP } = mackinnonAdfCriticalAndPValue(adfStat, Y.length);

    return {
      method: 'adf',
      titleVi: `Kiểm định dừng Augmented Dickey-Fuller (${config.xVariable}, trễ=${pLag})`,
      titleEn: `ADF Stationarity Test (${config.xVariable}, lags=${pLag})`,
      observations: Y.length,
      pValue: Number(approxP.toFixed(5)),
      isSignificant: approxP < alpha,
      summaryStats: {
        adf_statistic: Number(adfStat.toFixed(4)),
        lags_used: pLag,
        critical_1pct: crit1,
        critical_5pct: crit5,
        critical_10pct: crit10,
        is_stationary: approxP < alpha,
      },
      assumptionsVi: ['Giả thuyết gốc H0: Chuỗi có nghiệm đơn vị (không dừng).', `Bác bỏ H0 khi p-value MacKinnon < α (${alpha}).`],
      assumptionsEn: ['Null hypothesis H0: Series contains a unit root (non-stationary).', `Reject H0 when MacKinnon p-value < α (${alpha}).`],
    };
  }

  if (config.method === 'cointegration') {
    const xs = pairs.map((p) => p.x);
    const ys = pairs.map((p) => p.y);
    const X = xs.map((v) => [1, v]);
    const { beta } = olsMulti(X, ys);
    const resid = ys.map((yv, i) => yv - ((beta[0] || 0) + (beta[1] || 0) * xs[i]));
    // Step 2: ADF on OLS residuals with MacKinnon 2-variable response surface
    const diff = resid.slice(1).map((v, i) => v - resid[i]);
    const Xr = diff.slice(1).map((_d, i) => [resid[i + 1], diff[i]]);
    const Yr = diff.slice(1);
    const { beta: rb, rss } = olsMulti(Xr, Yr);
    const s2 = rss / Math.max(1, Yr.length - 2);
    const xtx = [[0, 0], [0, 0]];
    for (let i = 0; i < Xr.length; i++) {
      xtx[0][0] += Xr[i][0] * Xr[i][0];
      xtx[0][1] += Xr[i][0] * Xr[i][1];
      xtx[1][0] += Xr[i][1] * Xr[i][0];
      xtx[1][1] += Xr[i][1] * Xr[i][1];
    }
    const inv0 = solveLinearSystem(xtx, [1, 0]);
    const tStat = (rb[0] || 0) / Math.sqrt(Math.max(1e-12, s2 * Math.max(1e-12, inv0[0])));
    const { crit5, pValue: approxP } = mackinnonEngleGrangerCriticalAndPValue(tStat, Yr.length);
    return {
      method: 'cointegration',
      titleVi: `Kiểm định đồng liên kết Engle-Granger (${config.xVariable} & ${config.yVariable})`,
      titleEn: `Engle-Granger Cointegration (${config.xVariable} & ${config.yVariable})`,
      observations: pairs.length,
      pValue: Number(approxP.toFixed(5)),
      isSignificant: approxP < alpha,
      summaryStats: {
        eg_t_statistic: Number(tStat.toFixed(4)),
        hedge_beta: Number((beta[1] || 0).toFixed(5)),
        critical_5pct: crit5,
        is_cointegrated: approxP < alpha,
      },
      series: resid.map((v, i) => ({ time: pairs[i].time, value: Number(v.toFixed(5)) })),
      assumptionsVi: ['Kiểm định 2 bước Engle-Granger trên phần dư hồi quy cân bằng dài hạn (MacKinnon p-value).'],
      assumptionsEn: ['2-step Engle-Granger residual unit-root test with MacKinnon continuous p-value.'],
    };
  }

  if (config.method === 'granger') {
    const maxLag = Math.max(1, Math.min(config.maxLag || 5, Math.floor(pairs.length / 10)));
    const xs = pairs.map((p) => p.x);
    const ys = pairs.map((p) => p.y);
    const lags: Array<{ lag: number; stat: number; pValue: number; significant: boolean }> = [];
    let minP = 1;
    for (let lag = 1; lag <= maxLag; lag++) {
      const Xr: number[][] = [];
      const Xu: number[][] = [];
      const Y: number[] = [];
      for (let t = lag; t < pairs.length; t++) {
        const rRow = [1];
        const uRow = [1];
        for (let l = 1; l <= lag; l++) {
          rRow.push(ys[t - l]);
          uRow.push(ys[t - l]);
        }
        for (let l = 1; l <= lag; l++) uRow.push(xs[t - l]);
        Xr.push(rRow);
        Xu.push(uRow);
        Y.push(ys[t]);
      }
      const resR = olsMulti(Xr, Y);
      const resU = olsMulti(Xu, Y);
      const df2 = Math.max(1, Y.length - (2 * lag + 1));
      const fStat = ((resR.rss - resU.rss) / lag) / Math.max(1e-12, resU.rss / df2);
      const pVal = fTestPValue(Math.max(0, fStat), lag, df2);
      minP = Math.min(minP, pVal);
      lags.push({
        lag,
        stat: Number(Math.max(0, fStat).toFixed(4)),
        pValue: Number(pVal.toFixed(6)),
        significant: pVal < alpha / maxLag,
      });
    }
    // Šidák / Bonferroni family-wise error rate correction across maxLag hypotheses
    const sidakP = Math.min(1, 1 - Math.pow(Math.max(0, 1 - minP), maxLag));
    return {
      method: 'granger',
      titleVi: `Nhân quả Granger: ${config.xVariable} → ${config.yVariable}`,
      titleEn: `Granger Causality: ${config.xVariable} → ${config.yVariable}`,
      observations: pairs.length,
      pValue: Number(sidakP.toFixed(6)),
      isSignificant: sidakP < alpha,
      summaryStats: {
        best_raw_p_value: Number(minP.toFixed(6)),
        sidak_adjusted_p_value: Number(sidakP.toFixed(6)),
        max_lag_tested: maxLag,
        significant_after_fwer: sidakP < alpha,
      },
      lags,
      assumptionsVi: ['Kiểm định khả năng dự báo trước (có hiệu chỉnh Šidák đa giả thuyết qua các độ trễ).'],
      assumptionsEn: ['Tests predictive precedence of lagged X on Y with Šidák multiple-lag FWER correction.'],
    };
  }

  if (config.method === 'distribution') {
    const s = yArr.filter((v): v is number => v !== null && Number.isFinite(v));
    const n = s.length;
    const m = mean(s);
    const sd = stdSample(s) || 1e-8;
    let m3 = 0;
    let m4 = 0;
    for (let i = 0; i < n; i++) {
      const z = (s[i] - m) / sd;
      m3 += z ** 3;
      m4 += z ** 4;
    }
    const skew = m3 / Math.max(1, n);
    const kurt = m4 / Math.max(1, n);
    const excessKurt = kurt - 3;
    const jb = (n / 6) * (skew * skew + (excessKurt * excessKurt) / 4);
    const jbP = chiSquareSurvival(jb, 2);

    const binsCount = 18;
    const minV = Math.min(...s);
    const maxV = Math.max(...s);
    const step = (maxV - minV) / binsCount || 1e-5;
    const counts = new Array<number>(binsCount).fill(0);
    for (const v of s) {
      const idx = Math.max(0, Math.min(binsCount - 1, Math.floor((v - minV) / step)));
      counts[idx]++;
    }
    const isReturnVar = config.yVariable === 'log_return' || config.yVariable === 'forward_return';
    const isPctVar = config.yVariable === 'hv_30' || config.yVariable === 'atr_pct' || config.yVariable === 'ema_spread';
    const histogram = counts.map((count, i) => {
      const mid = minV + (i + 0.5) * step;
      const label = isReturnVar
        ? `${(mid * 100).toFixed(1)}%`
        : config.yVariable === 'close'
          ? `$${Math.round(mid).toLocaleString('en-US')}`
          : isPctVar
            ? `${mid.toFixed(1)}%`
            : mid.toFixed(1);
      return { label, binMid: mid, count };
    });

    return {
      method: 'distribution',
      titleVi: `Phân phối & Đuôi béo (${config.yVariable})`,
      titleEn: `Return Distribution & Jarque-Bera (${config.yVariable})`,
      observations: n,
      pValue: Number(jbP.toFixed(6)),
      isSignificant: jbP < alpha,
      summaryStats: {
        mean: Number(m.toFixed(6)),
        median: Number(quantile(s, 0.5).toFixed(6)),
        std: Number(sd.toFixed(6)),
        skewness: Number(skew.toFixed(4)),
        excess_kurtosis: Number(excessKurt.toFixed(4)),
        jarque_bera: Number(jb.toFixed(3)),
        p05_quantile: Number(quantile(s, 0.05).toFixed(5)),
        p95_quantile: Number(quantile(s, 0.95).toFixed(5)),
      },
      histogram,
      assumptionsVi: ['Jarque-Bera H0: Phân phối chuẩn (p < α xác nhận đuôi béo / bất đối xứng).'],
      assumptionsEn: ['Jarque-Bera H0: Normality; p < α confirms fat-tail / skewed structure.'],
    };
  }

  if (config.method === 'autocorrelation') {
    const s = yArr.filter((v): v is number => v !== null && Number.isFinite(v));
    const n = s.length;
    const m = mean(s);
    const denom = s.reduce((acc, v) => acc + (v - m) ** 2, 0) || 1e-12;
    const maxLag = Math.min(16, Math.floor(n / 4));
    const acfVals: number[] = [];
    let lbQ = 0;
    for (let k = 1; k <= maxLag; k++) {
      let num = 0;
      for (let t = k; t < n; t++) num += (s[t] - m) * (s[t - k] - m);
      const r = num / denom;
      acfVals.push(r);
      if (k <= 10) lbQ += (r * r) / Math.max(1, n - k);
    }
    lbQ *= n * (n + 2);
    const lbP = chiSquareSurvival(lbQ, Math.min(10, maxLag));
    const bound = 1.96 / Math.sqrt(Math.max(1, n));
    return {
      method: 'autocorrelation',
      titleVi: `Tự tương quan ACF & Ljung-Box (${config.yVariable})`,
      titleEn: `Autocorrelation (ACF) & Ljung-Box (${config.yVariable})`,
      observations: n,
      pValue: Number(lbP.toFixed(6)),
      isSignificant: lbP < alpha,
      summaryStats: {
        ljung_box_q10: Number(lbQ.toFixed(3)),
        bartlett_95_bound: Number(bound.toFixed(4)),
        lag1_acf: acfVals[0] !== undefined ? Number(acfVals[0].toFixed(4)) : null,
      },
      lags: acfVals.map((r, i) => ({
        lag: i + 1,
        stat: Number(r.toFixed(4)),
        significant: Math.abs(r) > bound,
      })),
      bars: acfVals.map((r, i) => ({
        label: `Lag ${i + 1}`,
        value: Number((r * 100).toFixed(2)),
        highlight: Math.abs(r) > bound,
      })),
      assumptionsVi: ['Biên tin cậy Bartlett 95% ≈ ±1.96 / √N; Ljung-Box kiểm định tự tương quan đồng thời tới trễ 10.'],
      assumptionsEn: ['Bartlett 95% bands ±1.96 / √N; Ljung-Box tests joint serial dependence up to lag 10.'],
    };
  }

  if (config.method === 'seasonality') {
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const groups: number[][] = Array.from({ length: 7 }, () => []);
    for (const r of rows) {
      if (r.log_return === null) continue;
      const d = new Date(r.time);
      if (!Number.isNaN(d.getTime())) groups[d.getUTCDay()].push(r.log_return);
    }
    const allRets = groups.flat();
    const grandMean = mean(allRets);
    let ssBetween = 0;
    let ssWithin = 0;
    let kNonEmpty = 0;
    for (const g of groups) {
      if (g.length === 0) continue;
      kNonEmpty++;
      const gm = mean(g);
      ssBetween += g.length * (gm - grandMean) ** 2;
      for (const v of g) ssWithin += (v - gm) ** 2;
    }
    const df1 = Math.max(1, kNonEmpty - 1);
    const df2 = Math.max(1, allRets.length - kNonEmpty);
    const fStat = (ssBetween / df1) / Math.max(1e-12, ssWithin / df2);
    const pVal = fTestPValue(fStat, df1, df2);

    const bars = groups.map((g, i) => ({
      label: `${dayNames[i]} (n=${g.length})`,
      value: Number((mean(g) * 100).toFixed(3)),
      sublabel: `WR ${g.length ? ((g.filter((v) => v > 0).length / g.length) * 100).toFixed(0) : 0}%`,
    }));

    return {
      method: 'seasonality',
      titleVi: 'Hiệu ứng mùa vụ theo ngày trong tuần (ANOVA)',
      titleEn: 'Day-of-Week Return Seasonality (One-Way ANOVA)',
      observations: allRets.length,
      pValue: Number(pVal.toFixed(6)),
      isSignificant: pVal < alpha,
      summaryStats: {
        anova_f_stat: Number(fStat.toFixed(4)),
        sample_mean_daily_pct: Number((grandMean * 100).toFixed(3)),
      },
      bars,
      assumptionsVi: ['ANOVA kiểm định giả thuyết H0: lợi suất trung bình giữa các ngày trong tuần bằng nhau.'],
      assumptionsEn: ['One-way ANOVA tests H0 of equal mean returns across calendar weekdays.'],
    };
  }

  if (config.method === 'event_study') {
    const valid = rows.filter((r) => r.log_return !== null);
    const rets = valid.map((r) => r.log_return as number);
    const m = mean(rets);
    const sd = stdSample(rets) || 1e-6;
    const sigma = config.thresholdSigma || 2.0;
    const pre = 3;
    const post = 7;
    const eventIdx: number[] = [];
    let lastEventIdx = -999;
    // Decluster consecutive crash events with a 5-bar cooldown so overlapping windows do not bias SE
    for (let i = pre; i < rets.length - post; i++) {
      if (rets[i] <= m - sigma * sd && i - lastEventIdx >= 5) {
        eventIdx.push(i);
        lastEventIdx = i;
      }
    }
    const horizonLen = pre + post + 1;
    const carSums = new Array<number>(horizonLen).fill(0);
    const postDriftCars: number[] = [];
    for (const idx of eventIdx) {
      let cum = 0;
      let postOnlyCum = 0;
      for (let off = -pre; off <= post; off++) {
        const ar = rets[idx + off] - m;
        cum += ar;
        carSums[off + pre] += cum;
        if (off >= 1) postOnlyCum += ar;
      }
      // Test post-event drift [+1..+post] strictly after the conditioning t=0 shock
      postDriftCars.push(postOnlyCum);
    }
    const meanCar = eventIdx.length ? carSums.map((s) => s / eventIdx.length) : carSums;
    const postSd = stdSample(postDriftCars) || 1e-6;
    const tStat = eventIdx.length > 1 ? mean(postDriftCars) / (postSd / Math.sqrt(eventIdx.length)) : 0;
    // Exact Student-t(df = N - 1) p-value prevents 3-5x false significance on small shock samples
    const pVal = eventIdx.length > 1 ? twoTailedStudentTP(tStat, eventIdx.length - 1) : 1;

    return {
      method: 'event_study',
      titleVi: `Nghiên cứu sự kiện cú sốc ≤ -${sigma.toFixed(1)}σ (Declustered CAR)`,
      titleEn: `Declustered Shock Event Study ≤ -${sigma.toFixed(1)}σ (CAR Profile)`,
      observations: valid.length,
      pValue: Number(pVal.toFixed(6)),
      isSignificant: pVal < alpha,
      summaryStats: {
        events_detected: eventIdx.length,
        post_event_car_pct: Number((mean(postDriftCars) * 100).toFixed(3)),
        final_car_pct: Number(((meanCar[meanCar.length - 1] || 0) * 100).toFixed(3)),
        t_statistic_post_drift: Number(tStat.toFixed(3)),
      },
      bars: meanCar.map((v, i) => ({
        label: `t${i - pre >= 0 ? '+' : ''}${i - pre}`,
        value: Number((v * 100).toFixed(2)),
        highlight: i === pre,
      })),
      assumptionsVi: ['Tách cụm sự kiện cách nhau ≥ 5 phiên; kiểm định t-stat tính trên lợi suất bất thường hậu sự kiện [t+1..t+7] để loại bỏ thiên lệch tự chọn tại t=0.'],
      assumptionsEn: ['5-bar declustered shocks; t-statistic evaluates post-shock abnormal drift [t+1..t+7] excluding the conditioning t=0 shock.'],
    };
  }

  // Default: OLS Linear Regression with Newey-West HAC Standard Errors for overlapping forward returns
  const xs = pairs.map((p) => p.x);
  const ys = pairs.map((p) => p.y);
  const { r } = pearsonCorr(xs, ys);
  const mx = mean(xs);
  const my = mean(ys);
  const sxx = xs.reduce((a, v) => a + (v - mx) ** 2, 0) || 1e-12;
  const sxy = xs.reduce((a, v, i) => a + (v - mx) * (ys[i] - my), 0);
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  const fitted = xs.map((v) => intercept + slope * v);
  const resid = ys.map((v, i) => v - fitted[i]);
  const rss = resid.reduce((a, v) => a + v * v, 0);
  const olsSeSlope = Math.sqrt((rss / Math.max(1, pairs.length - 2)) / sxx);

  // Newey-West (1987) Bartlett-kernel HAC variance estimator for slope (at least H - 1 lags for overlapping H-day returns)
  const maxSafeLag = Math.max(1, Math.floor(pairs.length / 4));
  const nwLags =
    config.yVariable === 'forward_return'
      ? Math.max(1, Math.min(maxSafeLag, Math.max(1, (config.forecastHorizon || 1) - 1)))
      : Math.max(1, Math.min(maxSafeLag, Math.floor(Math.pow(pairs.length, 0.25))));
  const scoreTerms = xs.map((x, i) => (x - mx) * resid[i]);
  let nwMeat = scoreTerms.reduce((a, s) => a + s * s, 0);
  for (let l = 1; l <= nwLags; l++) {
    const w = 1 - l / (nwLags + 1);
    let gammaL = 0;
    for (let t = l; t < scoreTerms.length; t++) {
      gammaL += scoreTerms[t] * scoreTerms[t - l];
    }
    nwMeat += 2 * w * gammaL;
  }
  const dfFactor = pairs.length / Math.max(1, pairs.length - 2);
  const hacSeSlope = Math.sqrt(Math.max(1e-16, (dfFactor * nwMeat) / (sxx * sxx)));
  const seSlope = Math.max(olsSeSlope, hacSeSlope);
  const tSlope = slope / Math.max(1e-12, seSlope);
  const pValue = twoTailedStudentTP(tSlope, Math.max(1, pairs.length - 2));

  const dwNum = resid.slice(1).reduce((a, v, i) => a + (v - resid[i]) ** 2, 0);
  const dw = rss > 1e-12 ? dwNum / rss : 2.0;
  const zCrit = alpha <= 0.01 ? 2.5758 : alpha >= 0.1 ? 1.6449 : 1.95996;

  const step = Math.max(1, Math.floor(pairs.length / 160));
  const scatter = pairs
    .filter((_, i) => i % step === 0)
    .map((p, idx) => ({ x: p.x, y: p.y, fitted: fitted[idx * step] ?? intercept + slope * p.x }));

  return {
    method: 'regression',
    titleVi: `Hồi quy OLS (Newey-West HAC): ${config.yVariable} ~ ${config.xVariable}`,
    titleEn: `OLS Regression (Newey-West HAC): ${config.yVariable} ~ ${config.xVariable}`,
    observations: pairs.length,
    pValue: Number(pValue.toFixed(6)),
    isSignificant: pValue < alpha,
    confidenceInterval: {
      level: 1 - alpha,
      low: Number((slope - zCrit * seSlope).toFixed(6)),
      high: Number((slope + zCrit * seSlope).toFixed(6)),
    },
    summaryStats: {
      slope: Number(slope.toFixed(6)),
      intercept: Number(intercept.toFixed(6)),
      r_squared: Number((r * r).toFixed(4)),
      correlation_r: Number(r.toFixed(4)),
      hac_std_error: Number(seSlope.toFixed(6)),
      newey_west_lags: nwLags,
      durbin_watson: Number(dw.toFixed(3)),
    },
    scatter,
    assumptionsVi: [
      `Sai số chuẩn Newey-West HAC (trễ=${nwLags}) kháng phương sai thay đổi & tự tương quan phần dư.`,
      `Durbin-Watson = ${dw.toFixed(2)} (${
        dw < 1.5
          ? 'có tự tương quan dương bậc 1 — đã hiệu chỉnh bằng sai số chuẩn Newey-West HAC'
          : dw > 2.5
            ? 'có tự tương quan âm bậc 1 — đã hiệu chỉnh bằng sai số chuẩn Newey-West HAC'
            : 'nằm quanh 2.0 cho thấy ít tự tương quan bậc 1'
      }).`,
    ],
    assumptionsEn: [
      `Newey-West HAC robust standard errors (lags=${nwLags}) correct for heteroskedasticity and overlapping return autocorrelation.`,
      `Durbin-Watson = ${dw.toFixed(2)} (${
        dw < 1.5
          ? 'positive first-order residual autocorrelation detected — mitigated via Newey-West HAC'
          : dw > 2.5
            ? 'negative first-order residual autocorrelation detected — mitigated via Newey-West HAC'
            : 'near 2.0, consistent with minimal first-order autocorrelation'
      }).`,
    ],
  };
}

