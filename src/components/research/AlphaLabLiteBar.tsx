import React, { useState } from 'react';
import { FlaskConical, Plus, RotateCcw, Sparkles, X } from 'lucide-react';
import {
  DEFAULT_ALPHA_LAB_CONFIG,
  type AlphaCondition,
  type AlphaLabConfig,
  type AlphaLabResult,
  type AlphaMetric,
} from '../../domain/quant/alphaLabEngine';
import { formatPercent, formatUSD } from '../../lib/formatters';

interface AlphaLabLiteBarProps {
  config: AlphaLabConfig;
  onChange: (next: AlphaLabConfig) => void;
  result: AlphaLabResult | null;
  isVi: boolean;
}

const METRIC_LABELS: Record<
  AlphaMetric,
  { vi: string; en: string; defaultVal: number; defaultOp: AlphaCondition['op'] }
> = {
  mvrv: { vi: 'MVRV', en: 'MVRV', defaultVal: 1.0, defaultOp: '<' },
  mvrv_zscore: { vi: 'MVRV Z-Score', en: 'MVRV Z', defaultVal: 0.5, defaultOp: '<' },
  fear_greed: { vi: 'Fear & Greed', en: 'Fear & Greed', defaultVal: 25, defaultOp: '<' },
  price_vs_200wma: { vi: 'Giá / 200W MA', en: 'Price / 200W MA', defaultVal: 1.0, defaultOp: '<' },
  nupl: { vi: 'NUPL', en: 'NUPL', defaultVal: 0, defaultOp: '<' },
};

function formatConditionChip(cond: AlphaCondition, isVi: boolean): string {
  if (cond.metric === 'price_vs_200wma' && cond.value === 1.0 && (cond.op === '<' || cond.op === '<=')) {
    return isVi ? 'Giá < 200W MA' : 'Price < 200W MA';
  }
  const label = isVi ? METRIC_LABELS[cond.metric].vi : METRIC_LABELS[cond.metric].en;
  return `${label} ${cond.op} ${cond.value}`;
}

export const AlphaLabLiteBar: React.FC<AlphaLabLiteBarProps> = ({
  config,
  onChange,
  result,
  isVi,
}) => {
  const [addingTarget, setAddingTarget] = useState<'boost' | 'trim' | null>(null);
  const [draftMetric, setDraftMetric] = useState<AlphaMetric>('mvrv_zscore');
  const [draftOp, setDraftOp] = useState<AlphaCondition['op']>('<');
  const [draftValue, setDraftValue] = useState<string>('0.5');

  const openAddPopover = (target: 'boost' | 'trim') => {
    setAddingTarget((prev) => (prev === target ? null : target));
    if (target === 'boost') {
      setDraftMetric('mvrv_zscore');
      setDraftOp('<');
      setDraftValue('0.5');
    } else {
      setDraftMetric('nupl');
      setDraftOp('>');
      setDraftValue('0.55');
    }
  };

  const commitAddCondition = () => {
    if (!addingTarget) return;
    const val = Number(draftValue);
    if (!Number.isFinite(val)) return;
    const nextCond: AlphaCondition = {
      id: `${addingTarget}_${Date.now().toString(36)}`,
      metric: draftMetric,
      op: draftOp,
      value: val,
    };
    if (addingTarget === 'boost') {
      onChange({ ...config, boostRules: [...config.boostRules, nextCond] });
    } else {
      onChange({ ...config, trimRules: [...config.trimRules, nextCond] });
    }
    setAddingTarget(null);
  };

  const removeRule = (target: 'boost' | 'trim', idx: number) => {
    if (target === 'boost') {
      onChange({
        ...config,
        boostRules: config.boostRules.filter((_, i) => i !== idx),
      });
    } else {
      onChange({
        ...config,
        trimRules: config.trimRules.filter((_, i) => i !== idx),
      });
    }
  };

  const handleReset = () => {
    onChange({
      ...DEFAULT_ALPHA_LAB_CONFIG,
      monthlyBudgetUsd: config.monthlyBudgetUsd,
      horizonYears: config.horizonYears,
    });
    setAddingTarget(null);
  };

  return (
    <div
      data-testid="alpha-lab-lite-bar"
      className="rounded-xl border border-cyan-500/30 bg-cyan-500/[0.04] p-3.5 sm:p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-cyan-700 dark:text-cyan-300">
            <FlaskConical className="w-4 h-4" aria-hidden="true" />
          </span>
          <div>
            <div className="text-xs font-extrabold text-[var(--text-primary)] flex items-center gap-1.5">
              <span>Alpha Lab Lite</span>
              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-500/25">
                {result ? `${result.computeMs}ms · Web Worker` : 'Client Worker'}
              </span>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              {isVi
                ? 'Thử nghiệm quy tắc DCA theo điều kiện định lượng ngay trên lịch sử D1 (không gọi API).'
                : 'Test rule-based DCA rules directly against loaded D1 candle history with zero API calls.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleReset}
          className="px-2.5 py-1 rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" />
          <span>{isVi ? 'Mặc định' : 'Reset'}</span>
        </button>
      </div>

      {/* Natural Language Boost Sentence */}
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="font-semibold text-[var(--text-secondary)]">
          {isVi ? 'Tăng gấp' : 'Boost DCA'}
        </span>
        <select
          aria-label={isVi ? 'Hệ số tăng vốn Alpha Lab' : 'Alpha Lab boost multiplier'}
          data-testid="alpha-boost-mult-select"
          value={config.boostMultiplier}
          onChange={(e) => onChange({ ...config, boostMultiplier: Number(e.target.value) })}
          className="px-2 py-1 rounded-lg border border-cyan-500/35 bg-[var(--bg-surface)] font-mono font-bold text-cyan-700 dark:text-cyan-300 cursor-pointer"
        >
          <option value={1.5}>1.5×</option>
          <option value={2.0}>2.0×</option>
          <option value={2.5}>2.5×</option>
          <option value={3.0}>3.0×</option>
        </select>
        <span className="font-semibold text-[var(--text-secondary)]">
          {isVi ? 'vốn DCA khi thỏa' : 'capital when'}
        </span>
        <button
          type="button"
          data-testid="alpha-match-mode-btn"
          onClick={() =>
            onChange({ ...config, matchMode: config.matchMode === 'ANY' ? 'ALL' : 'ANY' })
          }
          className="px-2 py-0.5 rounded-md border border-[var(--border-card)] bg-[var(--bg-surface)] font-mono text-[11px] font-bold text-[var(--text-primary)] cursor-pointer"
        >
          {config.matchMode === 'ANY' ? (isVi ? 'BẤT KỲ (ANY)' : 'ANY') : isVi ? 'TẤT CẢ (ALL)' : 'ALL'}
        </button>
        <span className="text-[var(--text-muted)]">:</span>

        {config.boostRules.map((rule, idx) => (
          <span
            key={rule.id || `${rule.metric}-${idx}`}
            data-testid="alpha-boost-chip"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 border border-emerald-500/30 font-mono text-[11px] font-bold"
          >
            <span>{formatConditionChip(rule, isVi)}</span>
            <button
              type="button"
              onClick={() => removeRule('boost', idx)}
              aria-label={`Remove ${rule.metric}`}
              className="hover:text-rose-500 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </span>
        ))}

        <button
          type="button"
          data-testid="alpha-add-boost-btn"
          onClick={() => openAddPopover('boost')}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-dashed border-cyan-500/45 text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/10 text-[11px] font-bold cursor-pointer"
        >
          <Plus className="w-3 h-3" />
          <span>{isVi ? 'Thêm điều kiện' : 'Add rule'}</span>
        </button>
      </div>

      {/* Natural Language Trim Sentence */}
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="font-semibold text-[var(--text-secondary)]">
          {isVi ? 'Giảm còn' : 'Trim DCA to'}
        </span>
        <select
          aria-label={isVi ? 'Hệ số giảm vốn Alpha Lab' : 'Alpha Lab trim multiplier'}
          data-testid="alpha-trim-mult-select"
          value={config.trimMultiplier}
          onChange={(e) => onChange({ ...config, trimMultiplier: Number(e.target.value) })}
          className="px-2 py-1 rounded-lg border border-amber-500/35 bg-[var(--bg-surface)] font-mono font-bold text-amber-700 dark:text-amber-300 cursor-pointer"
        >
          <option value={0}>0.0×</option>
          <option value={0.25}>0.25×</option>
          <option value={0.5}>0.50×</option>
          <option value={0.75}>0.75×</option>
        </select>
        <span className="font-semibold text-[var(--text-secondary)]">{isVi ? 'khi:' : 'when:'}</span>

        {config.trimRules.map((rule, idx) => (
          <span
            key={rule.id || `${rule.metric}-${idx}`}
            data-testid="alpha-trim-chip"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-500/12 text-rose-700 dark:text-rose-200 border border-rose-500/30 font-mono text-[11px] font-bold"
          >
            <span>{formatConditionChip(rule, isVi)}</span>
            <button
              type="button"
              onClick={() => removeRule('trim', idx)}
              aria-label={`Remove ${rule.metric}`}
              className="hover:text-rose-500 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </span>
        ))}

        <button
          type="button"
          data-testid="alpha-add-trim-btn"
          onClick={() => openAddPopover('trim')}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-dashed border-amber-500/45 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 text-[11px] font-bold cursor-pointer"
        >
          <Plus className="w-3 h-3" />
          <span>{isVi ? 'Thêm điều kiện' : 'Add rule'}</span>
        </button>
      </div>

      {/* Inline Add Condition Builder */}
      {addingTarget && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-cyan-500/30 bg-[var(--bg-surface)] p-2.5 text-xs">
          <span className="font-bold text-cyan-700 dark:text-cyan-300">
            {addingTarget === 'boost'
              ? isVi
                ? '+ Điều kiện Tăng vốn:'
                : '+ Boost Condition:'
              : isVi
              ? '+ Điều kiện Giảm vốn:'
              : '+ Trim Condition:'}
          </span>
          <select
            value={draftMetric}
            onChange={(e) => {
              const m = e.target.value as AlphaMetric;
              setDraftMetric(m);
              setDraftOp(METRIC_LABELS[m].defaultOp);
              setDraftValue(String(METRIC_LABELS[m].defaultVal));
            }}
            className="px-2 py-1 rounded border border-[var(--border-card)] bg-[var(--bg-elevated)] font-semibold"
          >
            {(Object.keys(METRIC_LABELS) as AlphaMetric[]).map((m) => (
              <option key={m} value={m}>
                {isVi ? METRIC_LABELS[m].vi : METRIC_LABELS[m].en}
              </option>
            ))}
          </select>
          <select
            value={draftOp}
            onChange={(e) => setDraftOp(e.target.value as AlphaCondition['op'])}
            className="px-2 py-1 rounded border border-[var(--border-card)] bg-[var(--bg-elevated)] font-mono font-bold"
          >
            <option value="<">&lt;</option>
            <option value="<=">&lt;=</option>
            <option value=">">&gt;</option>
            <option value=">=">&gt;=</option>
          </select>
          <input
            type="number"
            step="any"
            value={draftValue}
            onChange={(e) => setDraftValue(e.target.value)}
            className="w-20 px-2 py-1 rounded border border-[var(--border-card)] bg-[var(--bg-elevated)] font-mono"
          />
          <button
            type="button"
            onClick={commitAddCondition}
            className="px-3 py-1 rounded bg-cyan-600 hover:bg-cyan-700 text-white font-bold cursor-pointer"
          >
            {isVi ? 'Áp dụng' : 'Apply'}
          </button>
          <button
            type="button"
            onClick={() => setAddingTarget(null)}
            className="px-2 py-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            {isVi ? 'Hủy' : 'Cancel'}
          </button>
        </div>
      )}

      {/* 3 Quick Alpha Lab Comparison Cards */}
      {result && (
        <div
          data-testid="alpha-lab-kpis"
          className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 text-xs"
        >
          <div className="rounded-lg border border-cyan-500/25 bg-[var(--bg-surface)] p-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              {isVi ? 'Giá Vốn TB (Alpha Lab)' : 'Avg Cost Basis (Alpha Lab)'}
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-2 font-mono">
              <strong className="text-sm font-extrabold text-cyan-700 dark:text-cyan-300 tabular-nums">
                {formatUSD(result.avgCostUsd)}
              </strong>
              <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                DCA đều: {formatUSD(result.flatDcaAvgCostUsd)}
              </span>
            </div>
          </div>

          <div className="rounded-lg border border-cyan-500/25 bg-[var(--bg-surface)] p-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              {isVi ? 'XIRR & Max Drawdown' : 'Money-Weighted XIRR & MaxDD'}
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-2 font-mono">
              <strong className="text-sm font-extrabold text-emerald-700 dark:text-emerald-300 tabular-nums">
                XIRR {formatPercent(result.xirrPct)}/{isVi ? 'năm' : 'yr'}
              </strong>
              <span className="text-[11px] text-rose-600 dark:text-rose-300 font-bold tabular-nums">
                MaxDD -{result.maxDrawdownPct.toFixed(1)}%
              </span>
            </div>
          </div>

          <div className="rounded-lg border border-cyan-500/25 bg-[var(--bg-surface)] p-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-cyan-600 dark:text-cyan-400" aria-hidden="true" />
              <span>{isVi ? 'Alpha Thực Tế vs Benchmarks' : 'Actual Alpha vs Benchmarks'}</span>
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-2 font-mono text-[11px]">
              <span className="font-extrabold text-cyan-700 dark:text-cyan-300 tabular-nums">
                vs DCA: {result.alphaVsFlatDcaPct >= 0 ? '+' : ''}
                {result.alphaVsFlatDcaPct.toFixed(1)}%
              </span>
              <span className="font-extrabold text-amber-700 dark:text-amber-300 tabular-nums">
                vs SJC: {result.alphaVsSjcGoldPct >= 0 ? '+' : ''}
                {result.alphaVsSjcGoldPct.toFixed(1)}%
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
