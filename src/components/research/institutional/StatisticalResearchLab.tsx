import React, { useEffect, useId, useMemo, useState } from 'react';
import { FlaskConical, Play, Save, CheckCircle2, AlertCircle, History } from 'lucide-react';
import { useTerminalStore } from '../../../store/useTerminalStore';
import { HISTORICAL_DAILY_CANDLES } from '../../../data/historicalMultiCycleCandles';
import {
  ResearchVariableId,
  StatisticalExperimentConfig,
  StatisticalMethodId,
  runStatisticalLabExperiment,
} from '../../../domain/quant/institutionalResearchEngine';
import {
  SavedResearchExperiment,
  listInstitutionalExperiments,
  saveInstitutionalExperiment,
} from '../../../infrastructure/api/institutionalQuantClient';

const METHOD_OPTIONS: Array<{ id: StatisticalMethodId; vi: string; en: string; needsTwoVars: boolean }> = [
  { id: 'regression', vi: '1. Hồi quy tuyến tính (OLS)', en: '1. Linear Regression (OLS)', needsTwoVars: true },
  { id: 'correlation_matrix', vi: '2. Ma trận tương quan (Pearson / Spearman)', en: '2. Correlation Matrix (Pearson / Spearman)', needsTwoVars: false },
  { id: 'rolling_correlation', vi: '3. Tương quan trượt (Rolling Corr)', en: '3. Rolling Correlation', needsTwoVars: true },
  { id: 'adf', vi: '4. Kiểm định tính dừng (ADF)', en: '4. Stationarity Test (ADF)', needsTwoVars: false },
  { id: 'cointegration', vi: '5. Đồng liên kết (Engle-Granger)', en: '5. Cointegration (Engle-Granger)', needsTwoVars: true },
  { id: 'granger', vi: '6. Nhân quả Granger (Lag 1–5)', en: '6. Granger Causality (Lags 1–5)', needsTwoVars: true },
  { id: 'distribution', vi: '7. Phân phối & Độ lệch/Độ nhọn (Jarque-Bera)', en: '7. Return Distribution & Jarque-Bera', needsTwoVars: false },
  { id: 'autocorrelation', vi: '8. Tự tương quan ACF & Ljung-Box', en: '8. Autocorrelation (ACF) & Ljung-Box', needsTwoVars: false },
  { id: 'seasonality', vi: '9. Tính mùa vụ theo thứ (ANOVA)', en: '9. Day-of-Week Seasonality (ANOVA)', needsTwoVars: false },
  { id: 'event_study', vi: '10. Nghiên cứu sự kiện cú sốc (CAR)', en: '10. Shock Event Study (CAR)', needsTwoVars: false },
];

const VARIABLE_OPTIONS: Array<{ id: ResearchVariableId; vi: string; en: string }> = [
  { id: 'log_return', vi: 'Lợi suất Log hàng ngày', en: 'Daily Log Return' },
  { id: 'forward_return', vi: 'Lợi suất tương lai (H phiên)', en: 'Forward Return (H bars)' },
  { id: 'rsi_14', vi: 'Chỉ báo Wilder RSI-14', en: 'Wilder RSI-14' },
  { id: 'ema_spread', vi: 'Chênh lệch EMA20 / EMA50 (%)', en: 'EMA20/EMA50 Spread (%)' },
  { id: 'hv_30', vi: 'Biến động lịch sử 30D (%)', en: '30D Historical Volatility (%)' },
  { id: 'atr_pct', vi: 'Biên độ thực ATR-14 (%)', en: 'ATR-14 (% of Price)' },
  { id: 'volume_zscore', vi: 'Z-Score Khối lượng 20D', en: '20D Volume Z-Score' },
  { id: 'close', vi: 'Giá đóng cửa BTC (USD)', en: 'BTC Close Price (USD)' },
];

export const StatisticalResearchLab: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const storeCandles = useTerminalStore((s) => s.candles);
  const isVi = locale === 'vi';
  const formId = useId();

  const candles = useMemo(
    () => (storeCandles && storeCandles.length >= 120 ? storeCandles : HISTORICAL_DAILY_CANDLES),
    [storeCandles]
  );

  const [config, setConfig] = useState<StatisticalExperimentConfig>({
    method: 'regression',
    xVariable: 'rsi_14',
    yVariable: 'forward_return',
    lookback: 365,
    forecastHorizon: 7,
    window: 30,
    significanceLevel: 0.05,
    corrMethod: 'pearson',
    maxLag: 5,
    thresholdSigma: 2.0,
  });

  const [appliedConfig, setAppliedConfig] = useState<StatisticalExperimentConfig>(config);
  const [savedRuns, setSavedRuns] = useState<SavedResearchExperiment[]>([]);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    let active = true;
    void listInstitutionalExperiments().then((rows) => {
      if (active) setSavedRuns(rows);
    });
    return () => {
      active = false;
    };
  }, []);

  const result = useMemo(
    () => runStatisticalLabExperiment(candles, appliedConfig),
    [candles, appliedConfig]
  );

  const activeMethodMeta =
    METHOD_OPTIONS.find((m) => m.id === config.method) || METHOD_OPTIONS[0];

  const handleRunSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setAppliedConfig({ ...config });
    setSaveMessage(null);
  };

  const handleSaveRun = async () => {
    setIsSaving(true);
    setSaveMessage(null);
    try {
      const saved = await saveInstitutionalExperiment({
        title: isVi ? result.titleVi : result.titleEn,
        experiment_type: result.method,
        asset: 'BTC/USDT',
        parameters: { ...appliedConfig },
        summary: {
          observations: result.observations,
          pValue: result.pValue,
          isSignificant: result.isSignificant,
          ...result.summaryStats,
        },
      });
      setSavedRuns((prev) => [saved, ...prev.filter((x) => x.id !== saved.id)].slice(0, 20));
      setSaveMessage(
        isVi
          ? `Đã lưu thí nghiệm (${saved.storage === 'cloudflare_d1' ? 'Cloudflare D1' : 'Bộ nhớ cục bộ'}).`
          : `Saved experiment (${saved.storage === 'cloudflare_d1' ? 'Cloudflare D1' : 'Local storage'}).`
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-5" data-testid="institutional-statistical-lab">
      {/* Experiment Builder Form */}
      <section className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-500/12 border border-indigo-500/25 text-indigo-600 dark:text-indigo-300 flex items-center justify-center shrink-0">
              <FlaskConical className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 id={`${formId}-heading`} className="text-sm sm:text-base font-bold text-[var(--text-primary)]">
                {isVi ? 'Phòng Lab Nghiên Cứu Thống Kê (10 Kiểm Định Kinh Tế Lượng)' : 'Statistical Research Lab (10 Econometric Tests)'}
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                {isVi
                  ? 'Kiểm định giả thuyết nhân quả trên chuỗi nến lịch sử BTC/USDT thực với p-value, khoảng tin cậy & giả định.'
                  : 'Hypothesis testing on causal BTC/USDT historical series with p-values, confidence intervals & assumptions.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleSaveRun()}
            disabled={isSaving}
            data-testid="save-experiment-btn"
            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] border border-[var(--border-card)] text-xs font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
            <span>{isVi ? 'Lưu Thí Nghiệm' : 'Save Experiment'}</span>
          </button>
        </div>

        <form
          onSubmit={handleRunSubmit}
          aria-labelledby={`${formId}-heading`}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
        >
          <div className="lg:col-span-2 flex flex-col gap-1">
            <label htmlFor={`${formId}-method`} className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              {isVi ? 'Phương pháp kiểm định' : 'Statistical Method'}
            </label>
            <select
              id={`${formId}-method`}
              name="method"
              value={config.method}
              onChange={(e) => setConfig((c) => ({ ...c, method: e.target.value as StatisticalMethodId }))}
              className="min-h-[40px] rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-3 text-xs font-semibold text-[var(--text-primary)]"
            >
              {METHOD_OPTIONS.map((m) => (
                <option key={m.id} value={m.id}>
                  {isVi ? m.vi : m.en}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={`${formId}-xvar`} className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              {activeMethodMeta.needsTwoVars ? (isVi ? 'Biến độc lập (X)' : 'Variable X') : (isVi ? 'Biến phân tích' : 'Target Series')}
            </label>
            <select
              id={`${formId}-xvar`}
              name="xVariable"
              value={activeMethodMeta.needsTwoVars ? config.xVariable : config.yVariable}
              onChange={(e) => {
                const v = e.target.value as ResearchVariableId;
                setConfig((c) => (activeMethodMeta.needsTwoVars ? { ...c, xVariable: v } : { ...c, yVariable: v }));
              }}
              className="min-h-[40px] rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-3 text-xs font-semibold text-[var(--text-primary)]"
            >
              {VARIABLE_OPTIONS.map((v) => (
                <option key={v.id} value={v.id}>
                  {isVi ? v.vi : v.en}
                </option>
              ))}
            </select>
          </div>

          {activeMethodMeta.needsTwoVars ? (
            <div className="flex flex-col gap-1">
              <label htmlFor={`${formId}-yvar`} className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                {isVi ? 'Biến phụ thuộc (Y)' : 'Variable Y'}
              </label>
              <select
                id={`${formId}-yvar`}
                name="yVariable"
                value={config.yVariable}
                onChange={(e) => setConfig((c) => ({ ...c, yVariable: e.target.value as ResearchVariableId }))}
                className="min-h-[40px] rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-3 text-xs font-semibold text-[var(--text-primary)]"
              >
                {VARIABLE_OPTIONS.map((v) => (
                  <option key={v.id} value={v.id}>
                    {isVi ? v.vi : v.en}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              <label htmlFor={`${formId}-alpha`} className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                {isVi ? 'Mức ý nghĩa α' : 'Alpha Level'}
              </label>
              <select
                id={`${formId}-alpha`}
                name="significanceLevel"
                value={String(config.significanceLevel)}
                onChange={(e) => setConfig((c) => ({ ...c, significanceLevel: Number(e.target.value) }))}
                className="min-h-[40px] rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-3 text-xs font-semibold text-[var(--text-primary)]"
              >
                <option value="0.01">1% (α = 0.01)</option>
                <option value="0.05">5% (α = 0.05)</option>
                <option value="0.1">10% (α = 0.10)</option>
              </select>
            </div>
          )}

          <div className="flex flex-col gap-1">
            <label htmlFor={`${formId}-lookback`} className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              {isVi ? 'Cửa sổ mẫu (Ngày)' : 'Lookback (Days)'}
            </label>
            <select
              id={`${formId}-lookback`}
              name="lookback"
              value={String(config.lookback)}
              onChange={(e) => setConfig((c) => ({ ...c, lookback: Number(e.target.value) }))}
              className="min-h-[40px] rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-3 text-xs font-semibold text-[var(--text-primary)]"
            >
              <option value="120">120D</option>
              <option value="180">180D</option>
              <option value="365">365D (1Y)</option>
              <option value="730">730D (2Y)</option>
              <option value="1460">1460D (4Y Cycle)</option>
            </select>
          </div>

          <button
            type="submit"
            data-testid="run-stat-test-btn"
            className="min-h-[40px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isVi ? 'Chạy Kiểm Định' : 'Run Test'}</span>
          </button>
        </form>

        {saveMessage && (
          <div role="status" className="text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-3 py-2">
            {saveMessage}
          </div>
        )}
      </section>

      {/* Experiment Results Card */}
      <section className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-card)]">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-[var(--text-primary)]">
              {isVi ? result.titleVi : result.titleEn}
            </h3>
            <p className="text-xs font-mono text-[var(--text-muted)]">
              N = {result.observations} {isVi ? 'quan sát' : 'observations'}
              {result.pValue !== null ? ` • p-value = ${result.pValue.toFixed(4)}` : ''}
              {result.confidenceInterval
                ? ` • ${Math.round(result.confidenceInterval.level * 100)}% CI [${result.confidenceInterval.low}, ${result.confidenceInterval.high}]`
                : ''}
            </p>
          </div>

          {result.isSignificant !== null && (
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${
                result.isSignificant
                  ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                  : 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/30'
              }`}
            >
              {result.isSignificant ? (
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>
                {result.isSignificant
                  ? isVi
                    ? `Có ý nghĩa thống kê (p < ${appliedConfig.significanceLevel})`
                    : `Statistically Significant (p < ${appliedConfig.significanceLevel})`
                  : isVi
                  ? `Chưa đủ ý nghĩa bác bỏ H₀ (p ≥ ${appliedConfig.significanceLevel})`
                  : `Fail to Reject H₀ (p ≥ ${appliedConfig.significanceLevel})`}
              </span>
            </span>
          )}
        </div>

        {/* Summary Statistics Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {Object.entries(result.summaryStats).map(([k, v]) => (
            <div
              key={k}
              className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-3"
            >
              <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] truncate">
                {k.replace(/_/g, ' ')}
              </div>
              <div className="text-sm font-mono font-bold text-[var(--text-primary)] mt-1 tabular-nums">
                {v === null ? 'N/A' : typeof v === 'boolean' ? (v ? 'YES' : 'NO') : String(v)}
              </div>
            </div>
          ))}
        </div>

        {/* Visual Output */}
        {result.scatter && result.scatter.length > 2 && <ScatterPlotSvg data={result.scatter} />}
        {result.series && result.series.length > 2 && <LineSeriesSvg data={result.series} />}
        {result.histogram && result.histogram.length > 0 && (
          <BarChartSvg
            bars={result.histogram.map((h) => ({ label: h.label, value: h.count }))}
            unit="bars"
          />
        )}
        {result.bars && result.bars.length > 0 && <BarChartSvg bars={result.bars} unit="%" />}
        {result.matrix && <CorrelationMatrixTable matrix={result.matrix} isVi={isVi} />}

        {/* Statistical Assumptions & Diagnostics */}
        <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-3 space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
            {isVi ? 'Giả Định & Lưu Ý Phương Pháp Luận' : 'Statistical Assumptions & Diagnostics'}
          </div>
          <ul className="list-disc pl-4 space-y-0.5 text-xs text-[var(--text-secondary)]">
            {(isVi ? result.assumptionsVi : result.assumptionsEn).map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>
      </section>

      {/* Persisted Experiment History */}
      {savedRuns.length > 0 && (
        <section className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-card p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[var(--brand-accent)]" aria-hidden="true" />
            <h3 id={`${formId}-history`} className="text-sm font-bold text-[var(--text-primary)]">
              {isVi ? `Nhật Ký Thí Nghiệm Đã Lưu (${savedRuns.length})` : `Saved Experiment Log (${savedRuns.length})`}
            </h3>
          </div>
          <div
            tabIndex={0}
            role="region"
            aria-labelledby={`${formId}-history`}
            className="quant-table-wrapper"
          >
            <table className="text-xs">
              <thead>
                <tr className="border-b border-[var(--border-card)] text-left text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                  <th scope="col" className="px-3 py-2.5 font-bold">{isVi ? 'Thí nghiệm' : 'Experiment'}</th>
                  <th scope="col" className="px-3 py-2.5 font-bold">{isVi ? 'Phương pháp' : 'Method'}</th>
                  <th scope="col" className="px-3 py-2.5 font-bold text-right">N</th>
                  <th scope="col" className="px-3 py-2.5 font-bold text-right">p-value</th>
                  <th scope="col" className="px-3 py-2.5 font-bold">{isVi ? 'Thời điểm' : 'Timestamp'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-card)]">
                {savedRuns.slice(0, 8).map((run) => (
                  <tr key={run.id} className="hover:bg-[var(--bg-elevated)]/60">
                    <th scope="row" className="px-3 py-2 font-semibold text-left text-[var(--text-primary)] whitespace-nowrap">
                      {run.title}
                    </th>
                    <td className="px-3 py-2 font-mono text-[var(--text-secondary)]">{run.experiment_type}</td>
                    <td className="px-3 py-2 font-mono text-right tabular-nums">{String(run.summary?.observations ?? '—')}</td>
                    <td className="px-3 py-2 font-mono text-right tabular-nums">
                      {typeof run.summary?.pValue === 'number' ? run.summary.pValue.toFixed(4) : '—'}
                    </td>
                    <td className="px-3 py-2 font-mono text-[var(--text-muted)] whitespace-nowrap">
                      {new Date(run.created_at).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};

const ScatterPlotSvg: React.FC<{ data: Array<{ x: number; y: number; fitted: number }> }> = ({ data }) => {
  const w = 720;
  const h = 230;
  const pad = 34;
  const xs = data.map((d) => d.x);
  const ys = data.flatMap((d) => [d.y, d.fitted]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs) || minX + 1;
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys) || minY + 1;

  const sx = (v: number) => pad + ((v - minX) / Math.max(1e-9, maxX - minX)) * (w - 2 * pad);
  const sy = (v: number) => h - pad - ((v - minY) / Math.max(1e-9, maxY - minY)) * (h - 2 * pad);

  const sorted = [...data].sort((a, b) => a.x - b.x);
  const lineStart = sorted[0];
  const lineEnd = sorted[sorted.length - 1];

  return (
    <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-3">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-52" role="img" aria-label="OLS Regression Scatter Plot">
        <line x1={pad} y1={h - pad} x2={w - pad} y2={h - pad} stroke="currentColor" strokeOpacity="0.2" />
        <line x1={pad} y1={pad} x2={pad} y2={h - pad} stroke="currentColor" strokeOpacity="0.2" />
        {data.map((d, idx) => (
          <circle key={idx} cx={sx(d.x)} cy={sy(d.y)} r={2.8} fill="#6366F1" fillOpacity="0.58" />
        ))}
        <line
          x1={sx(lineStart.x)}
          y1={sy(lineStart.fitted)}
          x2={sx(lineEnd.x)}
          y2={sy(lineEnd.fitted)}
          stroke="#16A34A"
          strokeWidth={2.5}
        />
        <text x={pad} y={18} className="fill-current text-[10px] font-mono opacity-65">
          Y: [{minY.toFixed(3)}, {maxY.toFixed(3)}] • X: [{minX.toFixed(2)}, {maxX.toFixed(2)}]
        </text>
      </svg>
    </div>
  );
};

const LineSeriesSvg: React.FC<{ data: Array<{ time: string; value: number }> }> = ({ data }) => {
  const w = 720;
  const h = 210;
  const pad = 30;
  const vals = data.map((d) => d.value);
  const minY = Math.min(-0.2, ...vals);
  const maxY = Math.max(0.2, ...vals);
  const sx = (i: number) => pad + (i / Math.max(1, data.length - 1)) * (w - 2 * pad);
  const sy = (v: number) => h - pad - ((v - minY) / Math.max(1e-9, maxY - minY)) * (h - 2 * pad);
  const pts = data.map((d, i) => `${sx(i).toFixed(1)},${sy(d.value).toFixed(1)}`).join(' ');
  const zeroY = sy(0);

  return (
    <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-3">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-48" role="img" aria-label="Rolling Correlation Series">
        <line x1={pad} y1={zeroY} x2={w - pad} y2={zeroY} stroke="currentColor" strokeDasharray="4 4" strokeOpacity="0.3" />
        <polyline fill="none" stroke="#2563EB" strokeWidth={2} points={pts} />
        <text x={pad} y={16} className="fill-current text-[10px] font-mono opacity-65">
          Range [{minY.toFixed(2)}, {maxY.toFixed(2)}] • {data[0].time} → {data[data.length - 1].time}
        </text>
      </svg>
    </div>
  );
};

const BarChartSvg: React.FC<{
  bars: Array<{ label: string; value: number; sublabel?: string; highlight?: boolean }>;
  unit: string;
}> = ({ bars, unit }) => {
  const maxAbs = Math.max(1e-6, ...bars.map((b) => Math.abs(b.value)));
  return (
    <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-3 space-y-2">
      <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2">
        {bars.map((b, idx) => {
          const pct = Math.min(100, Math.max(6, (Math.abs(b.value) / maxAbs) * 100));
          const positive = b.value >= 0;
          return (
            <div key={idx} className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-card)] p-2 flex flex-col justify-between gap-1.5">
              <div className="text-[10px] font-mono text-[var(--text-muted)] truncate" title={b.label}>
                {b.label}
              </div>
              <div className="h-14 flex items-end">
                <div
                  style={{ height: `${pct}%` }}
                  className={`w-full rounded-sm ${
                    b.highlight
                      ? 'bg-violet-500'
                      : positive
                      ? 'bg-emerald-500/80'
                      : 'bg-rose-500/80'
                  }`}
                />
              </div>
              <div className="text-[11px] font-mono font-bold tabular-nums text-[var(--text-primary)]">
                {b.value}
                {unit === '%' ? '%' : ''}
              </div>
              {b.sublabel && <div className="text-[9.5px] font-mono text-[var(--text-muted)]">{b.sublabel}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
};

const CorrelationMatrixTable: React.FC<{
  matrix: {
    variables: string[];
    values: Record<string, Record<string, number | null>>;
    pValues: Record<string, Record<string, number | null>>;
  };
  isVi: boolean;
}> = ({ matrix, isVi }) => {
  const tableId = useId();
  return (
    <div
      tabIndex={0}
      role="region"
      aria-labelledby={tableId}
      className="quant-table-wrapper"
    >
      <table className="text-xs">
        <caption id={tableId} className="sr-only">
          {isVi ? 'Ma trận tương quan các nhân tố định lượng BTC' : 'BTC Quantitative Factor Correlation Matrix'}
        </caption>
        <thead>
          <tr className="border-b border-[var(--border-card)] text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
            <th scope="col" className="px-3 py-2 text-left font-bold">Factor</th>
            {matrix.variables.map((v) => (
              <th key={v} scope="col" className="px-2.5 py-2 text-right font-bold whitespace-nowrap">
                {v}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border-card)]">
          {matrix.variables.map((rowVar) => (
            <tr key={rowVar}>
              <th scope="row" className="px-3 py-2 text-left font-mono font-bold text-[var(--text-primary)] whitespace-nowrap">
                {rowVar}
              </th>
              {matrix.variables.map((colVar) => {
                const val = matrix.values[rowVar]?.[colVar];
                const pVal = matrix.pValues[rowVar]?.[colVar];
                const intensity = val !== null ? Math.min(0.45, Math.abs(val) * 0.45) : 0;
                const bg =
                  val === null
                    ? 'transparent'
                    : val >= 0
                    ? `rgba(22, 134, 92, ${intensity})`
                    : `rgba(220, 87, 87, ${intensity})`;
                return (
                  <td
                    key={colVar}
                    style={{ backgroundColor: bg }}
                    className="px-2.5 py-2 text-right font-mono tabular-nums whitespace-nowrap"
                    title={pVal !== null ? `p = ${pVal.toFixed(4)}` : undefined}
                  >
                    <div className="font-bold text-[var(--text-primary)]">{val !== null ? val.toFixed(2) : '—'}</div>
                    {pVal !== null && rowVar !== colVar && (
                      <div className="text-[9px] text-[var(--text-muted)]">p={pVal.toFixed(2)}</div>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
