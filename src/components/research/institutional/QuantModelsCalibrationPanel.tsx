import React, { useEffect, useId, useMemo, useState } from 'react';
import { Cpu, Sliders, Activity, BarChart2, RotateCcw } from 'lucide-react';
import { useTerminalStore } from '../../../store/useTerminalStore';
import { HISTORICAL_DAILY_CANDLES } from '../../../data/historicalMultiCycleCandles';
import {
  computeBmaModelRegistryConsensus,
  computeConfigurableCompositeScore,
  evaluateQuantModelRegistry,
} from '../../../domain/quant/institutionalResearchEngine';
import { runLatestQuantWorkerTask } from '../../../lib/quantWorkerClient';
import {
  fetchHybridOnchain,
  fetchInstitutionalDerivatives,
} from '../../../infrastructure/api/institutionalQuantClient';

const DEFAULT_WEIGHTS = {
  trend: 0.25,
  momentum: 0.2,
  onchain: 0.2,
  derivatives: 0.2,
  volatility: 0.15,
};

const FEATURE_IMPORTANCE_META: Record<
  string,
  { labelVi: string; labelEn: string; descVi: string; descEn: string }
> = {
  ema_spread: {
    labelVi: 'Độ giãn EMA',
    labelEn: 'EMA Spread',
    descVi: 'Chênh lệch chuẩn hóa giữa các đường EMA ngắn hạn và trung hạn.',
    descEn: 'Normalized spread between short-term and medium-term EMAs.',
  },
  log_return: {
    labelVi: 'Lợi suất Log',
    labelEn: 'Log Return',
    descVi: 'Tốc độ biến thiên giá hàng ngày theo logarit tự nhiên.',
    descEn: 'Daily natural-log price return.',
  },
  volume_zscore: {
    labelVi: 'Đột biến Volume',
    labelEn: 'Volume Z-Score',
    descVi: 'Độ lệch chuẩn khối lượng giao dịch so với trung bình trượt.',
    descEn: 'Rolling Z-score of spot volume expansion or contraction.',
  },
  hv_30: {
    labelVi: 'Biến động 30D',
    labelEn: '30D Volatility',
    descVi: 'Độ biến động lịch sử chuẩn hóa năm trong 30 ngày gần nhất.',
    descEn: 'Annualized 30-day historical volatility.',
  },
  rsi_14: {
    labelVi: 'RSI 14',
    labelEn: 'RSI (14D)',
    descVi: 'Chỉ số sức mạnh tương đối 14 ngày đo vùng quá mua / quá bán.',
    descEn: '14-day Relative Strength Index momentum oscillator.',
  },
  atr_pct: {
    labelVi: 'Biên độ ATR%',
    labelEn: 'ATR % Range',
    descVi: 'Biên độ dao động thực trung bình (ATR) theo phần trăm giá.',
    descEn: 'Average True Range normalized as percentage of close price.',
  },
};

export function resolveFeatureImportanceLabel(
  featureKey: string,
  isVi: boolean
): { label: string; description: string; code: string } {
  const entry = FEATURE_IMPORTANCE_META[featureKey];
  if (!entry) {
    return { label: featureKey, description: featureKey, code: featureKey };
  }
  return {
    label: isVi ? entry.labelVi : entry.labelEn,
    description: isVi ? entry.descVi : entry.descEn,
    code: featureKey,
  };
}

type QuantModelFamilyResult = ReturnType<typeof evaluateQuantModelRegistry>[number];

export const QuantModelsCalibrationPanel: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const storeCandles = useTerminalStore((s) => s.candles);
  const isVi = locale === 'vi';
  const idBase = useId();

  const candles = useMemo(
    () => (storeCandles && storeCandles.length >= 120 ? storeCandles : HISTORICAL_DAILY_CANDLES),
    [storeCandles]
  );

  const [weights, setWeights] = useState(DEFAULT_WEIGHTS);
  const [externalZ, setExternalZ] = useState<{ onchainZ: number | null; derivativesZ: number | null }>({
    onchainZ: null,
    derivativesZ: null,
  });

  useEffect(() => {
    let active = true;
    void Promise.all([fetchHybridOnchain('live'), fetchInstitutionalDerivatives('live')]).then(
      ([oc, deriv]) => {
        if (!active) return;
        setExternalZ({
          onchainZ: oc?.onchain_pillar_z ?? null,
          derivativesZ: deriv?.summary?.derivatives_pillar_z ?? null,
        });
      }
    );
    return () => {
      active = false;
    };
  }, []);

  const [models, setModels] = useState<QuantModelFamilyResult[]>([]);
  const [modelsComputing, setModelsComputing] = useState<boolean>(true);
  const [expandedModelKey, setExpandedModelKey] = useState<string | null>(null);
  const [hoveredBin, setHoveredBin] = useState<{
    binRange: string;
    observedFreq: number;
    meanPredicted: number;
    count: number;
  } | null>(null);
  const [hoveredFeature, setHoveredFeature] = useState<{
    feature: string;
    importancePct: number;
  } | null>(null);

  useEffect(() => {
    let active = true;
    setModelsComputing(true);
    void runLatestQuantWorkerTask<QuantModelFamilyResult[]>('model_registry', {
      type: 'EVALUATE_MODEL_REGISTRY',
      payload: { candles },
    })
      .then(({ superseded, result }) => {
        if (!active || superseded || !result) return;
        setModels(result);
        setModelsComputing(false);
      })
      .catch(() => {
        if (active) setModelsComputing(false);
      });
    return () => {
      active = false;
    };
  }, [candles]);

  const composite = useMemo(
    () => computeConfigurableCompositeScore(candles, weights, externalZ),
    [candles, weights, externalZ]
  );

  const primaryClassifier = models[0] ?? null;
  const hmmModel = models.find((m) => m.key === 'hmm_3state') ?? null;
  const bmaConsensus = useMemo(() => computeBmaModelRegistryConsensus(models), [models]);

  const pillarLabels: Record<
    'trend' | 'momentum' | 'onchain' | 'derivatives' | 'volatility',
    { vi: string; en: string }
  > = {
    trend: { vi: 'Xu hướng (EMA Spread)', en: 'Trend (EMA Spread)' },
    momentum: { vi: 'Động lượng (RSI-14)', en: 'Momentum (RSI-14)' },
    onchain: { vi: 'On-Chain (CoinMetrics MVRV Z)', en: 'On-Chain (CoinMetrics MVRV Z)' },
    derivatives: { vi: 'Phái sinh (Funding/Basis Z)', en: 'Derivatives (Funding/Basis Z)' },
    volatility: { vi: 'Biến động (30D HV Z)', en: 'Volatility (30D HV Z)' },
  };

  return (
    <div className="space-y-5" data-testid="institutional-quant-models">
      {/* 5-Model Registry & Walk-Forward Comparison */}
      <section className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-violet-500/12 border border-violet-500/25 text-violet-600 dark:text-violet-300 flex items-center justify-center shrink-0">
              <Cpu className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 id={`${idBase}-models-heading`} className="text-sm sm:text-base font-bold text-[var(--text-primary)]">
                {isVi ? 'Sổ Đăng Ký 5 Mô Hình Định Lượng (Walk-Forward OOS)' : '5-Model Institutional Quant Registry (Purged Walk-Forward)'}
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                {isVi
                  ? 'Kiểm định ngoài mẫu (Purged Walk-Forward) không rò rỉ dữ liệu tương lai, kèm độ hiệu chuẩn xác suất Brier & ROC-AUC.'
                  : 'Strictly causal purged walk-forward out-of-sample evaluation with Brier Score, Log Loss & ROC-AUC calibration.'}
              </p>
            </div>
          </div>
          <span className="text-[11px] font-mono font-bold px-2.5 py-1 rounded-full bg-violet-500/12 text-violet-700 dark:text-violet-300 border border-violet-500/25 shrink-0">
            {modelsComputing ? 'Web Worker Computing...' : `${models.length} Active Families · Worker`}
          </span>
        </div>

        {bmaConsensus.bmaProbUpPct !== null && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)]/70 px-3.5 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-3 font-mono">
              <span className="font-bold text-[var(--text-primary)]">
                {isVi ? 'Đồng Thuận BMA (Trọng Số Brier):' : 'Bayesian Model Averaging (BMA):'}
              </span>
              <span>
                BMA P(Up): <strong className="text-[#2563EB]">{bmaConsensus.bmaProbUpPct.toFixed(1)}%</strong>
              </span>
              <span>
                Disagreement σ: <strong>{bmaConsensus.modelDisagreementSdPct.toFixed(1)}%</strong>
              </span>
              <span>
                N_eff: <strong>{bmaConsensus.effectiveModelCount.toFixed(2)}</strong>
              </span>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                bmaConsensus.consensusBias === 'BULLISH'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : bmaConsensus.consensusBias === 'BEARISH'
                  ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                  : 'bg-slate-500/15 text-slate-700 dark:text-slate-300'
              }`}
            >
              {bmaConsensus.consensusBias}
            </span>
          </div>
        )}

        <div
          tabIndex={0}
          role="region"
          aria-labelledby={`${idBase}-models-heading`}
          className="quant-table-wrapper max-w-full overflow-x-auto"
        >
          <table className="w-full text-xs" data-testid="quant-5model-table">
            <thead>
              <tr className="border-b border-[var(--border-card)] text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                <th scope="col" className="px-2.5 sm:px-3 py-2.5 text-left font-bold">{isVi ? 'Mô Hình' : 'Model'}</th>
                <th scope="col" className="px-2 sm:px-3 py-2.5 text-right font-bold">P(Up) / Vol</th>
                <th scope="col" className="px-2 sm:px-3 py-2.5 text-right font-bold">{isVi ? 'Dự Báo' : 'Forecast'}</th>
                <th scope="col" className="px-2 sm:px-3 py-2.5 text-right font-bold">OOS Acc</th>
                <th scope="col" className="px-2 sm:px-3 py-2.5 text-right font-bold">ROC-AUC</th>
                <th scope="col" className="px-2 sm:px-3 py-2.5 text-right font-bold">{isVi ? 'Chi Tiết' : 'Meta'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-card)]">
              {models.map((m) => {
                const isExpanded = expandedModelKey === m.key;
                const tooltipText = `${m.family} ${m.version} · Brier ${
                  m.brierScore !== null ? m.brierScore.toFixed(4) : '—'
                } · ${m.validationProtocol}`;
                return (
                  <React.Fragment key={m.key}>
                    <tr
                      title={tooltipText}
                      className="hover:bg-[var(--bg-elevated)]/60"
                    >
                      <th scope="row" className="px-2.5 sm:px-3 py-2.5 text-left font-bold text-[var(--text-primary)]">
                        <div className="leading-snug">{isVi ? m.nameVi : m.nameEn}</div>
                        <div className="text-[10px] font-normal text-[var(--text-muted)]">
                          {m.family} <span className="font-mono">{m.version}</span>
                        </div>
                      </th>
                      <td className="px-2 sm:px-3 py-2.5 text-right font-mono font-bold tabular-nums text-[var(--text-primary)] whitespace-nowrap">
                        {m.predictedVolAnnPct !== null
                          ? `${m.predictedVolAnnPct.toFixed(1)}% σ`
                          : m.probabilityUp !== null
                          ? `${(m.probabilityUp * 100).toFixed(1)}%`
                          : '—'}
                      </td>
                      <td className="px-2 sm:px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {m.regimeLabel ? (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              m.regimeLabel === 'bullish'
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : m.regimeLabel === 'bearish'
                                ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            {m.regimeLabel}
                          </span>
                        ) : m.expectedReturnPct !== null ? (
                          <span className={m.expectedReturnPct >= 0 ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-rose-600 dark:text-rose-400 font-bold'}>
                            {m.expectedReturnPct >= 0 ? '+' : ''}
                            {m.expectedReturnPct.toFixed(2)}%
                          </span>
                        ) : m.extra?.horizon_7d_vol_pct !== undefined ? (
                          <span className="text-[var(--text-secondary)]">7D: {m.extra.horizon_7d_vol_pct}%</span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-2 sm:px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {m.accuracyPct !== null ? `${m.accuracyPct.toFixed(1)}%` : '—'}
                      </td>
                      <td className="px-2 sm:px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {m.rocAuc !== null ? m.rocAuc.toFixed(3) : '—'}
                      </td>
                      <td className="px-2 sm:px-3 py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() => setExpandedModelKey(isExpanded ? null : m.key)}
                          className="px-2 py-0.5 rounded-md border border-[var(--border-card)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] text-[10px] font-mono font-bold text-[var(--text-secondary)] cursor-pointer"
                        >
                          {isExpanded ? (isVi ? 'Thu gọn' : 'Hide') : 'Brier / Info'}
                        </button>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="bg-[var(--bg-elevated)]/60">
                        <td colSpan={6} className="px-3 py-2 text-[11px] font-mono text-[var(--text-secondary)]">
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                            <span>
                              <strong>Brier:</strong>{' '}
                              {m.brierScore !== null ? m.brierScore.toFixed(4) : '—'}
                            </span>
                            {m.logLoss != null && (
                              <span>
                                <strong>LogLoss:</strong> {m.logLoss.toFixed(4)}
                              </span>
                            )}
                            <span>
                              <strong>{isVi ? 'Kiểm định:' : 'Protocol:'}</strong> {m.validationProtocol}
                            </span>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Calibration Reliability Diagram + Feature Importance + HMM Posterior */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-card p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-indigo-500" aria-hidden="true" />
              <h3 className="text-sm font-bold text-[var(--text-primary)]">
                {isVi ? 'Biểu Đồ Hiệu Chuẩn Xác Suất (Reliability Diagram)' : 'Probability Calibration & Reliability Diagram'}
              </h3>
            </div>
            <span className="text-[11px] font-mono text-[var(--text-muted)]">
              LogLoss {primaryClassifier?.logLoss?.toFixed(3) ?? '—'} • N={(primaryClassifier?.oosSamples ?? 0).toLocaleString('en-US')}
            </span>
          </div>

          <div className="space-y-2">
            {(primaryClassifier?.reliabilityBins || []).map((bin) => (
              <div
                key={bin.binRange}
                onMouseEnter={() => setHoveredBin(bin)}
                onMouseLeave={() => setHoveredBin(null)}
                className="grid grid-cols-12 items-center gap-2 text-xs rounded-md px-1 py-0.5 hover:bg-[var(--bg-elevated)]/70 transition-colors"
              >
                <span className="col-span-3 font-mono text-[11px] text-[var(--text-muted)]">{bin.binRange}</span>
                <div className="col-span-6 h-3 rounded-full bg-[var(--bg-elevated)] overflow-hidden relative">
                  <div
                    className="h-full bg-indigo-500/70 rounded-full"
                    style={{ width: `${Math.min(100, bin.observedFreq)}%` }}
                  />
                  <div
                    title={`Predicted ${bin.meanPredicted}%`}
                    className="absolute top-0 bottom-0 w-0.5 bg-amber-500"
                    style={{ left: `${Math.min(100, bin.meanPredicted)}%` }}
                  />
                </div>
                <span className="col-span-3 text-right font-mono text-[11px] tabular-nums text-[var(--text-secondary)] whitespace-nowrap">
                  Obs {bin.observedFreq}% (n={bin.count.toLocaleString('en-US')})
                </span>
              </div>
            ))}
            <div className="grid grid-cols-12 items-center gap-2 pt-1 pr-4 border-t border-[var(--border-card)] text-[10px] font-mono text-[var(--text-muted)]">
              <span className="col-span-3">{hoveredBin ? hoveredBin.binRange : isVi ? 'Thang xác suất' : 'Calib Scale'}</span>
              <div className="col-span-6 flex justify-between tabular-nums">
                <span>0%</span>
                <span>25%</span>
                <span>50%</span>
                <span>75%</span>
                <span>100%</span>
              </div>
              <span className="col-span-3 text-right tabular-nums break-words pr-1">
                {hoveredBin
                  ? `Pred ${hoveredBin.meanPredicted}% · Gap ${(hoveredBin.observedFreq - hoveredBin.meanPredicted >= 0 ? '+' : '')}${(hoveredBin.observedFreq - hoveredBin.meanPredicted).toFixed(1)}%`
                  : isVi
                  ? 'Vạch vàng = Kỳ vọng'
                  : 'Amber = Predicted'}
              </span>
            </div>
          </div>

          {hmmModel?.regimeProbabilities && (
            <div className="pt-3 border-t border-[var(--border-card)] space-y-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                {isVi ? 'Xác Suất Hậu Nghiệm 3 Trạng Thái (Gaussian HMM 14D)' : '3-State Gaussian HMM Posterior (14D Drift & Vol)'}
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs font-mono">
                <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/25 p-2 text-center">
                  <div className="text-[10px] text-emerald-700 dark:text-emerald-300 font-bold">BULLISH</div>
                  <div className="font-bold text-sm text-[var(--text-primary)]">
                    {(hmmModel.regimeProbabilities.bullish * 100).toFixed(1)}%
                  </div>
                </div>
                <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 p-2 text-center">
                  <div className="text-[10px] text-amber-700 dark:text-amber-300 font-bold">SIDEWAYS</div>
                  <div className="font-bold text-sm text-[var(--text-primary)]">
                    {(hmmModel.regimeProbabilities.sideways * 100).toFixed(1)}%
                  </div>
                </div>
                <div className="rounded-lg bg-rose-500/10 border border-rose-500/25 p-2 text-center">
                  <div className="text-[10px] text-rose-700 dark:text-rose-300 font-bold">BEARISH</div>
                  <div className="font-bold text-sm text-[var(--text-primary)]">
                    {(hmmModel.regimeProbabilities.bearish * 100).toFixed(1)}%
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>

        <section className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-card p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2">
            <BarChart2 className="w-4 h-4 text-emerald-500" aria-hidden="true" />
            <h3 className="text-sm font-bold text-[var(--text-primary)]">
              {isVi ? 'Tầm Quan Trọng Nhân Tố Chuẩn Hóa (Feature Importance)' : 'Standardized Feature Importance (L2 Logistic)'}
            </h3>
          </div>
          <div className="space-y-2.5">
            {(primaryClassifier?.featureImportance || []).map((fi) => {
              const meta = resolveFeatureImportanceLabel(fi.feature, isVi);
              return (
                <div
                  key={fi.feature}
                  data-testid={`fi-row-${fi.feature}`}
                  title={`${meta.label} (${meta.code}): ${meta.description}`}
                  onMouseEnter={() => setHoveredFeature(fi)}
                  onMouseLeave={() => setHoveredFeature(null)}
                  className="space-y-1 rounded-md px-1.5 py-1 hover:bg-[var(--bg-elevated)]/70 transition-colors cursor-help"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--text-primary)] font-semibold">{meta.label}</span>
                    <span className="font-mono text-[var(--text-muted)] tabular-nums">
                      {fi.importancePct.toFixed(1)}%
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-500"
                      style={{ width: `${Math.min(100, fi.importancePct * 2.2)}%` }}
                    />
                  </div>
                </div>
              );
            })}
            <div className="pt-1 border-t border-[var(--border-card)] space-y-1">
              <div className="flex justify-between text-[10px] font-mono text-[var(--text-muted)] tabular-nums">
                <span>0%</span>
                <span>15%</span>
                <span>30%</span>
                <span>45%+</span>
              </div>
              {hoveredFeature && (() => {
                const hoverMeta = resolveFeatureImportanceLabel(hoveredFeature.feature, isVi);
                return (
                  <div
                    data-testid="feature-importance-tooltip"
                    className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-800 dark:text-emerald-200 tabular-nums"
                  >
                    <span className="font-bold">{hoverMeta.label}</span>{' '}
                    <span className="font-mono opacity-80">({hoverMeta.code})</span>:{' '}
                    <strong className="font-mono">{hoveredFeature.importancePct.toFixed(2)}%</strong> —{' '}
                    <span>{hoverMeta.description}</span>
                  </div>
                );
              })()}
            </div>
          </div>
        </section>
      </div>

      {/* Configurable Composite Quant Score Q(t) = SUM(w_i * Z_i(t)) */}
      <section className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-sky-500/12 border border-sky-500/25 text-sky-600 dark:text-sky-300 flex items-center justify-center shrink-0">
              <Sliders className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-[var(--text-primary)]">
                {isVi
                  ? 'Điểm Xu Hướng Ngắn Hạn Q(t) = Σ wᵢ·Zᵢ(t) (Short-Term Momentum Regime)'
                  : 'Short-Term Momentum Regime Q(t) = Σ wᵢ·Zᵢ(t)'}
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                {isVi
                  ? 'Đo động lượng/pha ngắn hạn (nghịch chiều với Điểm Định Giá Tích Sản Contrarian khi thị trường chiết khấu sâu). Tự tái chuẩn hóa trọng số, tuyệt đối không điền 0.'
                  : 'Measures short-term momentum regime (inversely correlated with Contrarian Valuation during deep pullbacks). Dynamically re-normalizes live weights without zero-imputation.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="px-3 py-1.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] text-right">
              <div className="text-[10px] font-bold uppercase text-[var(--text-muted)]">Composite Q(t)</div>
              <div className="text-base font-mono font-extrabold text-[var(--brand-accent)] tabular-nums">
                {composite.score0To100 !== null ? `${composite.score0To100.toFixed(1)}/100` : 'N/A'}
                <span className="text-xs font-normal text-[var(--text-muted)] ml-1.5">
                  ({composite.scoreZ !== null ? `${composite.scoreZ >= 0 ? '+' : ''}${composite.scoreZ.toFixed(2)}σ` : '—'})
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setWeights(DEFAULT_WEIGHTS)}
              className="min-h-[36px] px-2.5 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] border border-[var(--border-card)] text-xs font-bold text-[var(--text-secondary)] inline-flex items-center gap-1 cursor-pointer"
              title={isVi ? 'Khôi phục trọng số mặc định' : 'Reset default weights'}
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3" data-testid="quant-qt-pillars-grid">
          {composite.pillars.map((p) => (
            <div
              key={p.key}
              className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-3.5 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`${idBase}-w-${p.key}`}
                  className="text-xs font-bold text-[var(--text-primary)] leading-snug"
                >
                  {isVi ? pillarLabels[p.key].vi : pillarLabels[p.key].en}
                </label>
                <span
                  title={p.available ? 'LIVE' : 'UNAVAILABLE'}
                  aria-label={p.available ? 'LIVE' : 'UNAVAILABLE'}
                  className="inline-flex items-center gap-1 shrink-0"
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      p.available ? 'bg-emerald-500' : 'bg-amber-500'
                    }`}
                  />
                  <span className="sr-only">{p.available ? 'LIVE' : 'UNAVAILABLE'}</span>
                </span>
              </div>
              <input
                id={`${idBase}-w-${p.key}`}
                type="range"
                min={0}
                max={0.6}
                step={0.05}
                value={weights[p.key]}
                onChange={(e) =>
                  setWeights((prev) => ({ ...prev, [p.key]: Number(e.target.value) }))
                }
                className="w-full cursor-pointer"
              />
              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[var(--text-muted)]">
                <span>
                  Z: <strong className="text-[var(--text-primary)]">{p.zScore !== null ? `${p.zScore >= 0 ? '+' : ''}${p.zScore.toFixed(2)}` : '—'}</strong>
                </span>
                <span>Eff {(p.effectiveWeight * 100).toFixed(0)}%</span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
