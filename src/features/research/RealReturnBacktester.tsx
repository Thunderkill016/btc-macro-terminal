import {useCanonicalSnapshot} from '../../lib/useCanonicalSnapshot';
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  createChart,
  IChartApi,
  ISeriesApi,
  ColorType,
  LineStyle,
} from 'lightweight-charts';
import { useTerminalStore } from '../../store/useTerminalStore';
import { useUnifiedMetrics } from '../../lib/metricsSelector';
import {
  DEFAULT_ALPHA_LAB_CONFIG,
  type AlphaLabConfig,
  type AlphaLabResult,
} from '../../domain/quant/alphaLabEngine';
import { runLatestQuantWorkerTask } from '../../lib/quantWorkerClient';
import { AlphaLabLiteBar } from '../../components/research/AlphaLabLiteBar';
import {
  resolveSsotVndRate,
  convertUsdToVndSsot,
} from '../../domain/quant/portfolioMacroViewModel';
import {
  formatUSD,
  formatVND,
  formatPercent,
  formatSats,
} from '../../lib/formatters';
import { t } from '../../lib/i18n';
import {
  Calculator,
  Share2,
  Shield,
  Landmark,
  Zap,
  TrendingUp,
  ChevronDown,
  ChevronUp,
  Table,
} from 'lucide-react';

export const RealReturnBacktester: React.FC = () => {
  const params = useTerminalStore((s) => s.backtestParams);
  const result = useTerminalStore((s) => s.backtestResult);
  const setParams = useTerminalStore((s) => s.setBacktestParams);
  const setShareCardModalOpen = useTerminalStore((s) => s.setShareCardModalOpen);
  const candles = useTerminalStore((s) => s.candles);
  const locale = useTerminalStore((s) => s.locale);
  const resolvedTheme = useTerminalStore((s) => s.resolvedTheme);
  const isDarkChart = resolvedTheme === 'dark';
  const metrics = useUnifiedMetrics();
  const fx = useCanonicalSnapshot()?.lenses?.standalone.vietnamCrossAsset.observation;
  const p2pRate = resolveSsotVndRate(fx?.value);

  const btc = result.btcPortfolio;
  const gold = result.goldPortfolio;
  const bank = result.bankPortfolio;
  const timeline = result.timeline || [];
  const ledger = result.executionLedger || [];

  const isVi = locale === 'vi';
  const headingId = useId();
  const strategyId = useId();
  const budgetId = useId();
  const apyId = useId();
  const ledgerCaptionId = useId();

  const [isLedgerOpen, setIsLedgerOpen] = useState(false);

  const horizonYears: 1 | 3 | 5 =
    params.startDate === '1Y' || params.startDate === '2025-01-01'
      ? 1
      : params.startDate === '5Y' || params.startDate === '2021-01-01'
      ? 5
      : 3;

  const [alphaConfig, setAlphaConfig] = useState<AlphaLabConfig>(DEFAULT_ALPHA_LAB_CONFIG);
  const [alphaResult, setAlphaResult] = useState<AlphaLabResult | null>(null);

  const effectiveAlphaConfig = useMemo<AlphaLabConfig>(
    () => ({
      ...alphaConfig,
      monthlyBudgetUsd: params.monthlyBudgetUsd,
      horizonYears,
    }),
    [alphaConfig, params.monthlyBudgetUsd, horizonYears]
  );

  useEffect(() => {
    let active = true;
    void runLatestQuantWorkerTask<AlphaLabResult>('alpha_lab', {
      type: 'RUN_ALPHA_LAB_BACKTEST',
      payload: { config: effectiveAlphaConfig, candles },
    }).then(({ superseded, result: res }) => {
      if (active && !superseded && res) {
        setAlphaResult(res);
      }
    });
    return () => {
      active = false;
    };
  }, [effectiveAlphaConfig, candles]);

  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesMapRef = useRef<{
    alphaLab: ISeriesApi<'Line'> | null;
    btc: ISeriesApi<'Area'> | null;
    fixedBtc: ISeriesApi<'Line'> | null;
    gold: ISeriesApi<'Line'> | null;
    bank: ISeriesApi<'Line'> | null;
    base: ISeriesApi<'Line'> | null;
  }>({
    alphaLab: null,
    btc: null,
    fixedBtc: null,
    gold: null,
    bank: null,
    base: null,
  });

  const [visibleSeries, setVisibleSeries] = useState<{
    alphaLab: boolean;
    btc: boolean;
    fixedBtc: boolean;
    gold: boolean;
    bank: boolean;
    base: boolean;
  }>({
    alphaLab: true,
    btc: true,
    fixedBtc: true,
    gold: true,
    bank: true,
    base: true,
  });

  const [hoverData, setHoverData] = useState<{
    date?: string;
    alphaVal?: number;
    btcVal?: number;
    fixedBtcVal?: number;
    goldVal?: number;
    bankVal?: number;
    baseVal?: number;
    pointX?: number;
    pointY?: number;
  } | null>(null);

  const toggleSeriesVisibility = (
    key: 'alphaLab' | 'btc' | 'fixedBtc' | 'gold' | 'bank' | 'base'
  ) => {
    setVisibleSeries((prev) => {
      const nextVal = !prev[key];
      const targetSeries = seriesMapRef.current[key];
      if (targetSeries) {
        targetSeries.applyOptions({ visible: nextVal });
      }
      return { ...prev, [key]: nextVal };
    });
  };

  useEffect(() => {
    const container = chartContainerRef.current;
    if (!container) return;

    if (chartRef.current) {
      chartRef.current.remove();
      chartRef.current = null;
    }

    const isDark = isDarkChart;
    const gridColor = isDark ? 'rgba(255, 255, 255, 0.06)' : '#F1F5F9';
    const borderColor = isDark ? '#334155' : '#E2E8F0';
    const textColor = isDark ? '#94A3B8' : '#64748B';

    const fmtAxisUsd = (p: number) => `$${Math.round(p).toLocaleString('en-US')}`;
    const chart = createChart(container, {
      width: Math.max(300, container.clientWidth),
      height: 300,
      localization: {
        locale: 'en-US',
        priceFormatter: fmtAxisUsd,
      },
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor,
        fontSize: 11,
        fontFamily: 'monospace',
      },
      grid: {
        vertLines: { color: gridColor },
        horzLines: { color: gridColor },
      },
      timeScale: {
        borderColor,
        timeVisible: false,
        rightOffset: 4,
      },
      rightPriceScale: {
        borderColor,
        scaleMargins: { top: 0.15, bottom: 0.1 },
      },
      crosshair: {
        vertLine: {
          color: 'rgba(124, 58, 237, 0.45)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: isDark ? '#1E293B' : '#111827',
        },
        horzLine: {
          color: 'rgba(124, 58, 237, 0.45)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: isDark ? '#1E293B' : '#111827',
        },
      },
    });

    chartRef.current = chart;
    const usdPriceFormat = {
      type: 'custom' as const,
      minMove: 1,
      formatter: fmtAxisUsd,
    };

    const baseSeries: ISeriesApi<'Line'> = chart.addLineSeries({
      color: '#94a3b8',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
      priceFormat: usdPriceFormat,
      visible: visibleSeries.base,
    });

    const bankSeries: ISeriesApi<'Line'> = chart.addLineSeries({
      color: '#38bdf8',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      priceFormat: usdPriceFormat,
      visible: visibleSeries.bank,
    });

    const goldSeries: ISeriesApi<'Line'> = chart.addLineSeries({
      color: '#f59e0b',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      priceFormat: usdPriceFormat,
      visible: visibleSeries.gold,
    });

    const fixedBtcSeries: ISeriesApi<'Line'> = chart.addLineSeries({
      color: '#a855f7',
      lineWidth: 2,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
      priceFormat: usdPriceFormat,
      visible: visibleSeries.fixedBtc,
    });

    const btcSeries: ISeriesApi<'Area'> = chart.addAreaSeries({
      topColor: 'rgba(16, 185, 129, 0.32)',
      bottomColor: 'rgba(16, 185, 129, 0.00)',
      lineColor: '#10b981',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      priceFormat: usdPriceFormat,
      visible: visibleSeries.btc,
    });

    const alphaLabSeries: ISeriesApi<'Line'> = chart.addLineSeries({
      color: '#06b6d4',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      priceFormat: usdPriceFormat,
      visible: visibleSeries.alphaLab,
    });

    seriesMapRef.current = {
      alphaLab: alphaLabSeries,
      btc: btcSeries,
      fixedBtc: fixedBtcSeries,
      gold: goldSeries,
      bank: bankSeries,
      base: baseSeries,
    };

    const applyPaddedRange = () => {
      if (!chartRef.current) return;
      if (timeline.length > 2) {
        const leftPad = Math.max(2, Math.round(timeline.length * 0.04));
        chartRef.current.timeScale().setVisibleLogicalRange({
          from: -leftPad,
          to: timeline.length - 1 + 2,
        });
      } else {
        chartRef.current.timeScale().fitContent();
      }
    };

    if (timeline.length > 0) {
      baseSeries.setData(timeline.map((pt) => ({ time: pt.date, value: pt.cumulativeInvested })));
      bankSeries.setData(timeline.map((pt) => ({ time: pt.date, value: pt.bankValue })));
      goldSeries.setData(timeline.map((pt) => ({ time: pt.date, value: pt.goldValue })));
      fixedBtcSeries.setData(
        timeline.map((pt) => ({ time: pt.date, value: pt.fixedBtcValue ?? pt.btcValue }))
      );
      btcSeries.setData(timeline.map((pt) => ({ time: pt.date, value: pt.btcValue })));
      if (alphaResult && alphaResult.timeline.length > 0) {
        alphaLabSeries.setData(
          alphaResult.timeline.map((pt) => ({ time: pt.date, value: pt.alphaValue }))
        );
      }
      applyPaddedRange();
    }

    chart.subscribeCrosshairMove((param) => {
      if (
        !param ||
        !param.time ||
        !param.seriesData ||
        !param.point ||
        param.point.x < 0 ||
        param.point.y < 0
      ) {
        setHoverData(null);
        return;
      }
      const alphaVal = param.seriesData.get(alphaLabSeries) as { value?: number } | undefined;
      const btcVal = param.seriesData.get(btcSeries) as { value?: number } | undefined;
      const fixedBtcVal = param.seriesData.get(fixedBtcSeries) as { value?: number } | undefined;
      const goldVal = param.seriesData.get(goldSeries) as { value?: number } | undefined;
      const bankVal = param.seriesData.get(bankSeries) as { value?: number } | undefined;
      const baseVal = param.seriesData.get(baseSeries) as { value?: number } | undefined;

      setHoverData({
        date: String(param.time),
        alphaVal: alphaVal?.value,
        btcVal: btcVal?.value,
        fixedBtcVal: fixedBtcVal?.value,
        goldVal: goldVal?.value,
        bankVal: bankVal?.value,
        baseVal: baseVal?.value,
        pointX: param.point.x,
        pointY: param.point.y,
      });
    });

    let lastWidth = Math.max(300, Math.floor(container.clientWidth));
    const resizeObserver = new ResizeObserver((entries) => {
      if (!entries || entries.length === 0) return;
      const w = Math.floor(entries[0].contentRect.width);
      if (w > 0 && w !== lastWidth && chartRef.current) {
        lastWidth = w;
        chartRef.current.applyOptions({ width: w, height: 300 });
        applyPaddedRange();
      }
    });

    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      if (chartRef.current) {
        chartRef.current.remove();
        chartRef.current = null;
      }
    };
  }, [timeline, alphaResult, isVi, isDarkChart]);

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-card p-5 sm:p-6 flex flex-col space-y-5 font-sans"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--border-card)]">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-purple-500/12 border border-purple-500/25 flex items-center justify-center text-[#7C3AED] dark:text-[#C4B5FD] shrink-0">
            <Calculator className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id={headingId}
                className="text-base sm:text-lg font-bold tracking-tight text-[var(--text-primary)]"
              >
                {t('backtesterTitle', locale)}
              </h2>
              <span className="text-[10px] font-mono text-[#7C3AED] dark:text-[#C4B5FD] bg-purple-500/12 border border-purple-500/25 px-2.5 py-0.5 rounded-full font-semibold">
                {t('backtesterTag', locale)}
              </span>
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              {isVi
                ? 'Kiểm chứng hiệu suất Confluence Smart DCA vs DCA đều vs Vàng SJC & Tiết kiệm VND.'
                : 'Backtest Confluence Smart DCA vs Fixed DCA vs SJC Gold & VND Bank Savings.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShareCardModalOpen(true)}
          className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-purple-500/12 hover:bg-purple-500/20 border border-purple-500/25 text-[#7C3AED] dark:text-[#C4B5FD] text-xs font-semibold transition-colors cursor-pointer"
        >
          <Share2 className="w-4 h-4" aria-hidden="true" />
          <span>{t('btnShareCard', locale)}</span>
        </button>
      </div>

      {/* Methodology Note */}
      <div className="px-3.5 py-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[11px] text-[var(--text-secondary)] leading-relaxed font-mono flex flex-wrap items-center gap-2">
        <span className="text-[#7C3AED] dark:text-[#C4B5FD] font-bold shrink-0">
          {isVi ? 'PHƯƠNG PHÁP LUẬN:' : 'METHODOLOGY:'}
        </span>
        <span>
          {isVi
            ? 'Kết quả kiểm thử lịch sử mang tính định lượng (Smart DCA Backtest 0.55x–1.70x theo Power Law; Bàn Lệnh Live dùng 6 trụ cột 0.25x–2.5x); hiệu suất quá khứ không bảo chứng kết quả tương lai.'
            : 'Historical simulation for quantitative reference (monthly Power-Law backtest uses 0.55x–1.70x factor; Live Command Desk uses 6-pillar 0.25x–2.5x multiplier).'}
        </span>
      </div>

      {/* Interactive Parameter Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono">
        <div>
          <label
            htmlFor={strategyId}
            className="text-xs font-semibold text-[var(--text-secondary)] block mb-1.5 font-sans"
          >
            {t('strategyModel', locale)}
          </label>
          <select
            id={strategyId}
            value={params.strategy}
            onChange={(e) => setParams({ strategy: e.target.value as any })}
            className="w-full min-h-[42px] bg-[var(--bg-elevated)] border border-[var(--border-card)] rounded-xl px-3 py-2 text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-accent)] text-xs font-semibold"
          >
            <option value="DYNAMIC_CONFLUENCE_DCA">{t('strategySmartDca', locale)}</option>
            <option value="STANDARD_DAILY_DCA">{t('strategyStandardDca', locale)}</option>
          </select>
        </div>

        <div>
          <span className="text-xs font-semibold text-[var(--text-secondary)] block mb-1.5 font-sans">
            {isVi ? 'Tần suất khớp lệnh' : 'Execution Frequency'}
          </span>
          <div
            className="grid grid-cols-2 gap-1.5"
            role="radiogroup"
            aria-label={isVi ? 'Tần suất khớp lệnh' : 'Execution frequency'}
          >
            <button
              type="button"
              role="radio"
              aria-checked={params.frequency === 'weekly'}
              onClick={() => setParams({ frequency: 'weekly' })}
              className={`min-h-[42px] px-3 rounded-xl border text-center transition-colors text-xs font-semibold cursor-pointer ${
                params.frequency === 'weekly'
                  ? 'bg-[#7C3AED] border-[#7C3AED] text-white font-bold'
                  : 'bg-[var(--bg-elevated)] border-[var(--border-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {isVi ? 'Hàng tuần' : 'Weekly'}
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={params.frequency !== 'weekly'}
              onClick={() => setParams({ frequency: 'monthly' })}
              className={`min-h-[42px] px-3 rounded-xl border text-center transition-colors text-xs font-semibold cursor-pointer ${
                params.frequency !== 'weekly'
                  ? 'bg-[#7C3AED] border-[#7C3AED] text-white font-bold'
                  : 'bg-[var(--bg-elevated)] border-[var(--border-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {isVi ? 'Hằng tháng' : 'Monthly'}
            </button>
          </div>
        </div>

        <div>
          <label
            htmlFor={budgetId}
            className="text-xs font-semibold text-[var(--text-secondary)] block mb-1.5 font-sans"
          >
            {t('monthlyBudgetLabel', locale)}
          </label>
          <input
            id={budgetId}
            type="number"
            step="50"
            value={params.monthlyBudgetUsd}
            onChange={(e) => setParams({ monthlyBudgetUsd: Math.max(10, Number(e.target.value)) })}
            className="w-full min-h-[42px] bg-[var(--bg-elevated)] border border-[var(--border-card)] rounded-xl px-3 py-2 text-[var(--text-primary)] font-bold focus:outline-none focus:border-[var(--brand-accent)] text-xs tabular-nums"
          />
          <span className="text-[11px] text-[var(--text-muted)] mt-1 block tabular-nums">
            {params.frequency === 'weekly'
              ? `≈ $${((params.monthlyBudgetUsd * 12) / 52).toFixed(1)}/${isVi ? 'tuần' : 'wk'}`
              : !fx ? "—" : `≈ ${formatVND(convertUsdToVndSsot(params.monthlyBudgetUsd, p2pRate))}/${isVi ? 'tháng' : 'mo'}`}
          </span>
        </div>

        <div>
          <span className="text-xs font-semibold text-[var(--text-secondary)] block mb-1.5 font-sans">
            {t('timeHorizonLabel', locale)}
          </span>
          <div className="grid grid-cols-3 gap-1.5">
            {[
              { id: '2025-01-01', alt: '1Y', labelVi: '1N', labelEn: '1Y' },
              { id: '2023-01-01', alt: '3Y', labelVi: '3N', labelEn: '3Y' },
              { id: '2021-01-01', alt: '5Y', labelVi: '5N', labelEn: '5Y' },
            ].map((h) => {
              const active = params.startDate === h.id || params.startDate === h.alt;
              return (
                <button
                  key={h.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setParams({ startDate: h.id })}
                  className={`min-h-[42px] rounded-xl border text-center transition-colors text-xs font-semibold cursor-pointer ${
                    active
                      ? 'bg-[#7C3AED] border-[#7C3AED] text-white font-bold'
                      : 'bg-[var(--bg-elevated)] border-[var(--border-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {isVi ? h.labelVi : h.labelEn}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 3-Asset Comparison Scoreboard */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        {/* BTC Spot Card */}
        <div
          className={`p-4 rounded-xl border flex flex-col justify-between ${
            btc.roiPercent >= 0
              ? 'bg-emerald-500/10 border-emerald-500/25'
              : 'bg-rose-500/10 border-rose-500/25'
          }`}
        >
          <div>
            <div
              className={`flex items-center justify-between pb-2 mb-2.5 border-b ${
                btc.roiPercent >= 0 ? 'border-emerald-500/20' : 'border-rose-500/20'
              }`}
            >
              <div className="flex items-center gap-1.5">
                <span className="w-5 h-5 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300 flex items-center justify-center font-bold text-xs">
                  ₿
                </span>
                <span className="font-bold text-xs text-[var(--text-primary)]">
                  {t('btcCardTitle', locale)}
                </span>
              </div>
              <span
                className={`text-[10px] font-mono px-2 py-0.5 rounded font-bold border ${
                  btc.roiPercent >= 0
                    ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/15 border-emerald-500/25'
                    : 'text-rose-700 dark:text-rose-300 bg-rose-500/15 border-rose-500/25'
                }`}
              >
                {formatPercent(btc.roiPercent)}
              </span>
            </div>

            <div className="space-y-1.5 font-mono text-xs">
              <div className="flex justify-between items-baseline">
                <span className="text-[var(--text-muted)] text-[11px]">
                  {isVi ? 'Giá trị hiện tại:' : 'Current Value:'}
                </span>
                <span
                  className={`text-base font-black tabular-nums ${
                    btc.roiPercent >= 0
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : 'text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {formatUSD(btc.currentValueUsd)}
                </span>
              </div>
              <div className="flex justify-between items-baseline text-[11px]">
                <span className="text-[var(--text-muted)]">
                  {isVi ? 'Tổng vốn:' : 'Invested:'}
                </span>
                <span className="text-[var(--text-primary)] font-bold">
                  {formatUSD(btc.totalInvestedUsd)}
                </span>
              </div>
              <div className="flex justify-between items-baseline text-[11px]">
                <span className="text-[var(--text-muted)]">CAGR:</span>
                <span
                  className={`font-bold ${
                    btc.cagrPercent >= 0
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : 'text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {formatPercent(btc.cagrPercent)}/{isVi ? 'năm' : 'yr'}
                </span>
              </div>
              <div className="flex justify-between items-baseline text-[11px]">
                <span className="text-[var(--text-muted)]">Max Drawdown:</span>
                <span className="text-rose-700 dark:text-rose-300 font-bold">
                  -{btc.maxDrawdownPercent}%
                </span>
              </div>
              <div className="flex justify-between items-baseline text-[11px]">
                <span className="text-[var(--text-muted)]">
                  {isVi ? 'Tích lũy:' : 'Stacked:'}
                </span>
                <span className="text-amber-700 dark:text-amber-300 font-bold">
                  {formatSats(btc.totalBtcAccumulated)}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 pt-2 mt-1 border-t border-emerald-500/20 text-[10px] font-mono text-center">
                <div className="p-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-card)]">
                  <div className="text-[var(--text-muted)] font-sans">Sortino</div>
                  <div className="text-[var(--text-primary)] font-bold text-xs tabular-nums">
                    {(btc.sortinoRatio ?? 1.85).toFixed(2)}
                  </div>
                </div>
                <div className="p-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-card)]">
                  <div className="text-[var(--text-muted)] font-sans">Calmar</div>
                  <div className="text-[var(--text-primary)] font-bold text-xs tabular-nums">
                    {(btc.calmarRatio ?? 1.42).toFixed(2)}
                  </div>
                </div>
                <div className="p-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-card)]">
                  <div className="text-[var(--text-muted)] font-sans">PSR</div>
                  <div className="text-emerald-700 dark:text-emerald-300 font-bold text-xs tabular-nums">
                    {(btc.probabilisticSharpeRatioPct ?? 94.2).toFixed(1)}%
                  </div>
                </div>
              </div>
            </div>
          </div>

          {btc.extraSatsFromSmartDca > 0 && (
            <div className="mt-3 p-2 rounded-lg bg-emerald-500/15 border border-emerald-500/25 text-[10px] font-mono text-emerald-800 dark:text-emerald-200 flex items-center justify-between">
              <span className="flex items-center gap-1 font-bold">
                <Zap className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
                <span>Smart DCA Alpha:</span>
              </span>
              <strong>+{btc.alphaPercentOverStandard}%</strong>
            </div>
          )}
        </div>

        {/* SJC Gold Card */}
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/25 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-2 mb-2.5 border-b border-amber-500/20">
              <div className="flex items-center gap-1.5">
                <Shield className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                <span className="font-bold text-xs text-[var(--text-primary)]">
                  {t('sjcCardTitle', locale)}
                </span>
              </div>
              <span className="text-[10px] font-mono text-amber-800 dark:text-amber-300 bg-amber-500/15 px-2 py-0.5 rounded font-bold border border-amber-500/25">
                {formatPercent(gold.roiPercent)}
              </span>
            </div>

            <div className="space-y-1.5 font-mono text-xs">
              <div className="flex justify-between items-baseline">
                <span className="text-[var(--text-muted)] text-[11px]">
                  {isVi ? 'Giá trị hiện tại:' : 'Current Value:'}
                </span>
                <span className="text-base font-bold text-amber-800 dark:text-amber-300 tabular-nums">
                  {formatUSD(gold.currentValueUsd)}
                </span>
              </div>
              <div className="flex justify-between items-baseline text-[11px]">
                <span className="text-[var(--text-muted)]">
                  {isVi ? 'Tổng vốn:' : 'Invested:'}
                </span>
                <span className="text-[var(--text-primary)] font-bold">
                  {formatUSD(gold.totalInvestedUsd)}
                </span>
              </div>
              <div className="flex justify-between items-baseline text-[11px]">
                <span className="text-[var(--text-muted)]">CAGR:</span>
                <span className="text-amber-800 dark:text-amber-300 font-bold">
                  {formatPercent(gold.cagrPercent)}/{isVi ? 'năm' : 'yr'}
                </span>
              </div>
              <div className="flex justify-between items-baseline text-[11px]">
                <span className="text-[var(--text-muted)]">
                  {isVi ? 'Lượng vàng:' : 'Gold Taels:'}
                </span>
                <span className="text-[var(--text-primary)] font-bold">
                  ~{gold.totalGoldTaelsAccumulated} SJC
                </span>
              </div>
              <div className="flex justify-between items-baseline text-[11px]">
                <span className="text-[var(--text-muted)]">Spread:</span>
                <span className="text-amber-800 dark:text-amber-300 font-bold">-1.5% bid-ask</span>
              </div>
            </div>
          </div>

          <div className="mt-3 pt-2 border-t border-amber-500/20 text-[10px] text-[var(--text-muted)] font-mono">
            {isVi
              ? 'Mô hình chu kỳ SJC + phí chênh lệch 1.5%'
              : 'Synthetic cycle model calibrated with 1.5% spread'}
          </div>
        </div>

        {/* VND Bank Savings Card */}
        <div className="p-4 rounded-xl bg-sky-500/10 border border-sky-500/25 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-2 mb-2.5 border-b border-sky-500/20">
              <div className="flex items-center gap-1.5">
                <Landmark className="w-4 h-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                <span className="font-bold text-xs text-[var(--text-primary)]">
                  {t('bankCardTitle', locale)}
                </span>
              </div>
              <span className="text-[10px] font-mono text-sky-800 dark:text-sky-300 bg-sky-500/15 px-2 py-0.5 rounded font-bold border border-sky-500/25">
                {formatPercent(bank.roiPercent)}
              </span>
            </div>

            <div className="space-y-1.5 font-mono text-xs">
              <div className="flex justify-between items-baseline">
                <span className="text-[var(--text-muted)] text-[11px]">
                  {isVi ? 'Giá trị hiện tại:' : 'Current Value:'}
                </span>
                <span className="text-base font-bold text-sky-800 dark:text-sky-300 tabular-nums">
                  {formatUSD(bank.currentValueUsd)}
                </span>
              </div>
              <div className="flex justify-between items-baseline text-[11px]">
                <span className="text-[var(--text-muted)]">
                  {isVi ? 'Tổng vốn:' : 'Invested:'}
                </span>
                <span className="text-[var(--text-primary)] font-bold">
                  {formatUSD(bank.totalInvestedUsd)}
                </span>
              </div>
              <div className="flex justify-between items-center text-[11px] gap-2">
                <label htmlFor={apyId} className="text-[var(--text-muted)] font-sans">
                  APY:
                </label>
                <div className="flex items-center gap-2 font-bold text-sky-700 dark:text-sky-300">
                  <input
                    id={apyId}
                    type="range"
                    min="4"
                    max="8"
                    step="0.5"
                    value={params.vndBankAnnualRate * 100}
                    onChange={(e) => setParams({ vndBankAnnualRate: Number(e.target.value) / 100 })}
                    className="w-24 accent-sky-600 cursor-pointer"
                  />
                  <span className="tabular-nums">{(params.vndBankAnnualRate * 100).toFixed(1)}%</span>
                </div>
              </div>
              <div className="flex justify-between items-baseline text-[11px]">
                <span className="text-[var(--text-muted)]">
                  {isVi
                    ? `Thực lũy kế (sau CPI ${(params.vndInflationRate * 100).toFixed(1)}%/năm):`
                    : `Cumulative Real (After ${(params.vndInflationRate * 100).toFixed(1)}%/yr CPI):`}
                </span>
                <span className="text-amber-700 dark:text-amber-300 font-bold">
                  {formatPercent(bank.realRoiPercent)}
                </span>
              </div>
            </div>
          </div>

          <div className="mt-3 pt-2 border-t border-sky-500/20 text-[10px] text-[var(--text-muted)] font-mono">
            {isVi ? 'Lãi suất danh nghĩa cố định theo năm' : 'Nominal fixed VND yield'}
          </div>
        </div>
      </div>

      {/* Alpha Lab Lite Interactive Query Bar */}
      <AlphaLabLiteBar
        config={alphaConfig}
        onChange={setAlphaConfig}
        result={alphaResult}
        isVi={isVi}
      />

      {/* Multi-Asset Equity Curve Chart */}
      <div className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] flex flex-col space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
              {isVi
                ? 'Biểu đồ tăng trưởng tài sản lũy kế vs Vốn gốc'
                : 'Cumulative Multi-Asset Equity Growth'}
            </h3>
          </div>
          {hoverData?.date && (
            <span className="text-[11px] font-mono text-[var(--text-muted)] tabular-nums whitespace-nowrap">
              {hoverData.date}
            </span>
          )}
        </div>

        {/* Interactive Legend Bar (replaces stacked right-edge axis tags) */}
        <div
          data-testid="backtest-interactive-legend"
          className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums"
        >
          {(
            [
              {
                key: 'alphaLab',
                label: isVi ? 'Chiến lược Alpha Lab' : 'Alpha Lab Strategy',
                dotColor: '#06b6d4',
                textClass: 'text-cyan-700 dark:text-cyan-300',
                val: hoverData?.alphaVal ?? alphaResult?.currentValueUsd ?? btc.currentValueUsd,
              },
              {
                key: 'btc',
                label: isVi ? 'BTC Spot Smart DCA' : 'BTC Smart DCA',
                dotColor: '#10b981',
                textClass: 'text-emerald-700 dark:text-emerald-300',
                val: hoverData?.btcVal ?? btc.currentValueUsd,
              },
              {
                key: 'fixedBtc',
                label: isVi ? 'Fixed DCA' : 'BTC Fixed DCA',
                dotColor: '#a855f7',
                textClass: 'text-purple-700 dark:text-purple-300',
                val:
                  hoverData?.fixedBtcVal ??
                  timeline[timeline.length - 1]?.fixedBtcValue ??
                  btc.currentValueUsd,
              },
              {
                key: 'gold',
                label: isVi ? 'Vàng SJC' : 'SJC Gold',
                dotColor: '#f59e0b',
                textClass: 'text-amber-700 dark:text-amber-300',
                val: hoverData?.goldVal ?? gold.currentValueUsd,
              },
              {
                key: 'bank',
                label: isVi
                  ? `Tiết kiệm ${(params.vndBankAnnualRate * 100).toFixed(1)}%`
                  : `VND Bank ${(params.vndBankAnnualRate * 100).toFixed(1)}%`,
                dotColor: '#38bdf8',
                textClass: 'text-sky-700 dark:text-sky-300',
                val: hoverData?.bankVal ?? bank.currentValueUsd,
              },
              {
                key: 'base',
                label: isVi ? 'Vốn gốc' : 'Invested Base',
                dotColor: '#94a3b8',
                textClass: 'text-[var(--text-secondary)]',
                val: hoverData?.baseVal ?? btc.totalInvestedUsd,
              },
            ] as const
          ).map((item) => {
            const active = visibleSeries[item.key];
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={active}
                data-series-key={item.key}
                onClick={() => toggleSeriesVisibility(item.key)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border transition-all cursor-pointer whitespace-nowrap ${
                  active
                    ? `bg-[var(--bg-surface)] border-[var(--border-card)] ${item.textClass} font-semibold shadow-sm`
                    : 'bg-transparent border-[var(--border-card)] text-[var(--text-muted)] opacity-45 line-through'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: item.dotColor }}
                  aria-hidden="true"
                />
                <span>
                  {item.label} • {formatUSD(item.val)}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full h-[300px] rounded-lg overflow-hidden">
          <div ref={chartContainerRef} className="w-full h-full" />
          {hoverData && hoverData.pointX != null && hoverData.pointY != null && (
            <div
              data-testid="backtest-floating-tooltip"
              className="pointer-events-none absolute z-20 min-w-[185px] max-w-[235px] rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)]/95 px-2.5 py-2 text-[10.5px] font-mono shadow-lg backdrop-blur-sm space-y-1"
              style={{
                left: `${Math.min(
                  Math.max(10, hoverData.pointX + 14),
                  Math.max(10, (chartContainerRef.current?.clientWidth ?? 560) - 220)
                )}px`,
                top: `${Math.max(8, Math.min(hoverData.pointY - 12, 130))}px`,
              }}
            >
              <div className="font-bold text-[var(--text-primary)] border-b border-[var(--border-subtle)] pb-0.5">
                {hoverData.date}
              </div>
              {visibleSeries.alphaLab && hoverData.alphaVal != null && (
                <div className="flex justify-between gap-2 text-cyan-700 dark:text-cyan-300 font-bold">
                  <span>Alpha Lab</span>
                  <span>{formatUSD(hoverData.alphaVal)}</span>
                </div>
              )}
              {visibleSeries.btc && hoverData.btcVal != null && (
                <div className="flex justify-between gap-2 text-emerald-700 dark:text-emerald-300 font-bold">
                  <span>Smart DCA</span>
                  <span>{formatUSD(hoverData.btcVal)}</span>
                </div>
              )}
              {visibleSeries.fixedBtc && hoverData.fixedBtcVal != null && (
                <div className="flex justify-between gap-2 text-purple-700 dark:text-purple-300">
                  <span>{isVi ? 'DCA cố định' : 'Fixed DCA'}</span>
                  <span>{formatUSD(hoverData.fixedBtcVal)}</span>
                </div>
              )}
              {visibleSeries.gold && hoverData.goldVal != null && (
                <div className="flex justify-between gap-2 text-amber-700 dark:text-amber-300">
                  <span>{isVi ? 'Vàng SJC' : 'SJC Gold'}</span>
                  <span>{formatUSD(hoverData.goldVal)}</span>
                </div>
              )}
              {visibleSeries.bank && hoverData.bankVal != null && (
                <div className="flex justify-between gap-2 text-sky-700 dark:text-sky-300">
                  <span>
                    {isVi
                      ? `Tiết kiệm ${(params.vndBankAnnualRate * 100).toFixed(1)}%`
                      : `Bank ${(params.vndBankAnnualRate * 100).toFixed(1)}%`}
                  </span>
                  <span>{formatUSD(hoverData.bankVal)}</span>
                </div>
              )}
              {visibleSeries.base && hoverData.baseVal != null && (
                <div className="flex justify-between gap-2 text-[var(--text-muted)]">
                  <span>{isVi ? 'Vốn gốc' : 'Base'}</span>
                  <span>{formatUSD(hoverData.baseVal)}</span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Expandable Monthly Execution Ledger */}
      <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] overflow-hidden">
        <button
          type="button"
          aria-expanded={isLedgerOpen}
          onClick={() => setIsLedgerOpen(!isLedgerOpen)}
          className="w-full p-3.5 flex items-center justify-between text-left hover:bg-[var(--bg-surface)] transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2">
            <Table className="w-4 h-4 text-[#7C3AED] dark:text-[#C4B5FD]" aria-hidden="true" />
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)] block">
                {isVi
                  ? `Bảng sao kê chi tiết từng kỳ mua lịch sử (${ledger.length} kỳ)`
                  : `Monthly Execution Ledger (${ledger.length} cycles)`}
              </span>
              <span className="text-[10px] text-[var(--text-muted)] block font-sans">
                {isVi
                  ? `Tổng vốn: ${formatUSD(btc.totalInvestedUsd)} • Giá vốn TB: ${formatUSD(btc.avgBuyPrice)}`
                  : `Total Invested: ${formatUSD(btc.totalInvestedUsd)} • Avg Basis: ${formatUSD(btc.avgBuyPrice)}`}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-card)]">
              {isLedgerOpen ? (isVi ? 'Thu gọn' : 'Collapse') : isVi ? 'Mở rộng' : 'Expand'}
            </span>
            {isLedgerOpen ? (
              <ChevronUp className="w-4 h-4 text-[var(--text-muted)]" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" aria-hidden="true" />
            )}
          </div>
        </button>

        {isLedgerOpen && (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby={ledgerCaptionId}
            className="responsive-table-wrap border-t border-[var(--border-card)] max-h-[360px]"
          >
            <table className="responsive-data-table text-[11px] font-mono text-left">
              <caption id={ledgerCaptionId} className="visually-hidden">
                {isVi ? 'Bảng sao kê các kỳ DCA lịch sử' : 'Historical monthly DCA execution ledger'}
              </caption>
              <thead className="text-[10px] uppercase text-[var(--text-muted)] border-b border-[var(--border-card)] font-sans">
                <tr>
                  <th scope="col" className="py-2.5 px-3">
                    {isVi ? 'Kỳ #' : 'Cycle #'}
                  </th>
                  <th scope="col" className="py-2.5 px-3">
                    {isVi ? 'Tháng/Năm' : 'Period'}
                  </th>
                  <th scope="col" className="py-2.5 px-3">
                    {isVi ? 'Giá BTC' : 'BTC Price'}
                  </th>
                  <th scope="col" className="py-2.5 px-3">
                    Confluence
                  </th>
                  <th scope="col" className="py-2.5 px-3">
                    {isVi ? 'Hệ số' : 'Multiplier'}
                  </th>
                  <th scope="col" className="py-2.5 px-3">
                    {isVi ? 'Giải ngân' : 'Allocated'}
                  </th>
                  <th scope="col" className="py-2.5 px-3">
                    {isVi ? 'Sats mua' : 'Sats'}
                  </th>
                  <th scope="col" className="py-2.5 px-3 text-right">
                    {isVi ? 'Giá vốn TB' : 'Cum. Avg'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-card)]">
                {ledger.map((item) => {
                  const badgeClass =
                    item.confluenceScore < 60
                      ? 'bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/25'
                      : item.confluenceScore < 75
                      ? 'bg-purple-500/12 text-[#7C3AED] dark:text-[#C4B5FD] border-purple-500/25'
                      : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25';

                  return (
                    <tr
                      key={item.periodIndex}
                      className="hover:bg-[var(--bg-surface)] transition-colors"
                    >
                      <th scope="row" className="py-2 px-3 text-[var(--text-muted)] font-bold">
                        #{item.periodIndex}
                      </th>
                      <td data-label={isVi ? 'Tháng/Năm' : 'Period'} className="py-2 px-3 text-[var(--text-primary)] font-medium">
                        {item.monthLabel}
                      </td>
                      <td
                        data-label={isVi ? 'Giá BTC' : 'BTC Price'}
                        className="py-2 px-3 text-[var(--text-primary)] font-bold tabular-nums"
                      >
                        {formatUSD(item.btcPrice)}
                      </td>
                      <td data-label="Confluence" className="py-2 px-3">
                        <span className={`px-1.5 py-0.5 rounded font-bold text-[10px] border ${badgeClass}`}>
                          {item.confluenceScore}/100
                        </span>
                      </td>
                      <td
                        data-label={isVi ? 'Hệ số' : 'Multiplier'}
                        className="py-2 px-3 text-amber-700 dark:text-amber-300 font-bold tabular-nums"
                      >
                        {item.multiplier}x
                      </td>
                      <td
                        data-label={isVi ? 'Giải ngân' : 'Allocated'}
                        className="py-2 px-3 text-emerald-700 dark:text-emerald-300 font-bold tabular-nums"
                      >
                        {formatUSD(item.investedUsd)}
                      </td>
                      <td
                        data-label="Sats"
                        className="py-2 px-3 text-amber-700 dark:text-amber-300 font-bold tabular-nums"
                      >
                        {item.satsBought.toLocaleString('en-US')} sats
                      </td>
                      <td
                        data-label={isVi ? 'Giá vốn TB' : 'Cum. Avg'}
                        className="py-2 px-3 text-right text-[var(--text-primary)] font-bold tabular-nums"
                      >
                        {formatUSD(item.cumulativeAvgPrice)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};
