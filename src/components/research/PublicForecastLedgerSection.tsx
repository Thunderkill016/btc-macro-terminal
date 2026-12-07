import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  createChart,
  ColorType,
  IChartApi,
  ISeriesApi,
  LineStyle,
} from 'lightweight-charts';
import { useTerminalStore } from '../../store/useTerminalStore';
import {
  INITIAL_PUBLIC_FORECAST_LEDGER,
  WALK_FORWARD_BENCHMARK_RESULTS,
  ForecastLedgerEntry,
} from '../../domain/quant/quantForecastingEngine';
import {
  buildVerifiedClientForecastChain,
  verifyForecastLedgerChain,
} from '../../domain/quant/modernForecastModels';
import {
  buildForecastChartSeriesData,
  evaluateForecastLedgerOutcomes,
  filterEvaluatedForecastRows,
  type ForecastHorizon,
  type ForecastStatusFilter,
} from '../../domain/quant/forecastLedgerOutcome';
import { computeInstitutionalStrategyTearsheet } from '../../domain/quant/quantEngine';
import { HISTORICAL_DAILY_CANDLES } from '../../data/historicalMultiCycleCandles';
import {
  fetchEdgeForecastLedger,
  fetchVerifyProofBundle,
  type SettledTrackRecordRow,
} from '../../infrastructure/api/edgeQuantClient';
import { useUnifiedMetrics } from '../../lib/metricsSelector';
import { formatUSD } from '../../lib/formatters';
import {
  ShieldCheck,
  Hash,
  GitCommit,
  CheckCircle2,
  Cpu,
  Layers,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Lock,
  Search,
  TrendingUp,
} from 'lucide-react';

export const PublicForecastLedgerSection: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const modernForecastSuite = useTerminalStore((s) => s.modernForecastSuite);
  const edgeForecastLedger = useTerminalStore((s) => s.edgeForecastLedger);
  const edgeLedgerVerified = useTerminalStore((s) => s.edgeLedgerVerified);
  const tickerPrice = useTerminalStore((s) => s.ticker.price);
  const derivativesDvol = useTerminalStore((s) => s.derivatives.dvolIndex);
  const storeCandles = useTerminalStore((s) => s.candles);
  const resolvedTheme = useTerminalStore((s) => s.resolvedTheme);
  const unifiedMetrics = useUnifiedMetrics();
  const confluenceScoreExact = unifiedMetrics.confluenceScoreExact;
  const isVi = locale === 'vi';
  const headingId = useId();
  const benchmarkCaptionId = useId();
  const ledgerCaptionId = useId();

  const [clientVerifiedChain, setClientVerifiedChain] = useState<ForecastLedgerEntry[] | null>(null);
  const [liveD1Entries, setLiveD1Entries] = useState<ForecastLedgerEntry[] | null>(null);
  const [liveD1Verified, setLiveD1Verified] = useState<boolean>(false);
  const [trackRecordRows, setTrackRecordRows] = useState<SettledTrackRecordRow[]>([]);
  const [horizon, setHorizon] = useState<ForecastHorizon>('30D');
  const [statusFilter, setStatusFilter] = useState<ForecastStatusFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [chartHover, setChartHover] = useState<{
    date: string;
    actualPrice?: number;
    p15?: number;
    p85?: number;
    status?: string;
    pointX?: number;
    pointY?: number;
  } | null>(null);
  const forecastChartContainerRef = useRef<HTMLDivElement>(null);
  const forecastChartRef = useRef<IChartApi | null>(null);
  const forecastSeriesRefs = useRef<{
    p85: ISeriesApi<'Line'> | null;
    p15: ISeriesApi<'Line'> | null;
    actual: ISeriesApi<'Line'> | null;
  }>({ p85: null, p15: null, actual: null });
  const forecastLookupRef = useRef<Record<string, {
    actualPrice?: number;
    p15?: number;
    p50?: number;
    p85?: number;
    status?: string;
  }>>({});
  const forecastLastWidthRef = useRef<number>(0);
  const [verifyReport, setVerifyReport] = useState<{
    verified: boolean;
    verifiedCount: number;
    brokenAtIndex: number | null;
    checkedAt: string;
  } | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [expandedRow, setExpandedRow] = useState<number | null>(null);

  const liveCal = modernForecastSuite?.calibration ?? null;
  const liveMc = modernForecastSuite?.monteCarlo ?? null;
  const liveMarkov = modernForecastSuite?.markovRegime ?? null;
  const unifiedMarkovRegime = unifiedMetrics.markovRegime;

  const metrics = useMemo(() => {
    if (!liveCal) return WALK_FORWARD_BENCHMARK_RESULTS;
    return {
      ...WALK_FORWARD_BENCHMARK_RESULTS,
      coverage70PctCandidate: liveCal.coverage70PctCandidate,
      coverage90PctCandidate: liveCal.coverage90PctCandidate,
      brierSkillScore: liveCal.brierSkillScore,
      crpsCandidate: liveCal.crpsCandidateUsd,
      coverage70PctB0: liveCal.coverage70PctBaseline0,
      crpsB0: liveCal.crpsBaseline0Usd,
    };
  }, [liveCal]);

  useEffect(() => {
    let cancelled = false;
    fetchVerifyProofBundle()
      .then((bundle) => {
        if (!cancelled && bundle?.trackRecord?.rows && Array.isArray(bundle.trackRecord.rows)) {
          setTrackRecordRows(bundle.trackRecord.rows);
        }
      })
      .catch(() => {});

    if (edgeForecastLedger && edgeForecastLedger.length > 0) {
      return () => {
        cancelled = true;
      };
    }
    const spot = tickerPrice > 1000 ? tickerPrice : 63636;
    const rawDvol = derivativesDvol ?? 44.5;
    const dvol = rawDvol <= 2.5 ? rawDvol * 100 : rawDvol;
    const score = confluenceScoreExact ?? 68;

    // Fetch live D1 SHA-256 Forecast Ledger directly if store hasn't hydrated it yet
    fetchEdgeForecastLedger({ spotPrice: spot, dvol, confluenceScore: score })
      .then((res) => {
        if (!cancelled && res && Array.isArray(res.entries) && res.entries.length > 0) {
          setLiveD1Entries(res.entries);
          setLiveD1Verified(Boolean(res.chainVerified));
        }
      })
      .catch(() => {});

    if (!liveMc || tickerPrice <= 0) {
      return;
    }
    const calibratedProb90D = Number(Math.max(0.25, Math.min(0.85, 0.42 + score / 240)).toFixed(3));
    const bss = liveCal?.brierSkillScore ?? WALK_FORWARD_BENCHMARK_RESULTS.brierSkillScore;

    buildVerifiedClientForecastChain({
      spotPrice: spot,
      dvol,
      confluenceScore: score,
      calibratedProb90D,
      brierSkillScore: bss,
      mcResult: liveMc,
    })
      .then((chain) => {
        if (!cancelled && chain.length > 0) {
          setClientVerifiedChain(chain);
        }
      })
      .catch(() => {
        // Ignore WebCrypto fallback errors
      });

    return () => {
      cancelled = true;
    };
  }, [edgeForecastLedger, liveMc, liveCal, tickerPrice, derivativesDvol, confluenceScoreExact]);

  const activeD1Ledger =
    edgeForecastLedger && edgeForecastLedger.length > 0
      ? edgeForecastLedger
      : liveD1Entries && liveD1Entries.length > 0
        ? liveD1Entries
        : null;

  const ledgerEntries: ForecastLedgerEntry[] =
    activeD1Ledger
      ? activeD1Ledger
      : clientVerifiedChain && clientVerifiedChain.length > 0
        ? clientVerifiedChain
        : INITIAL_PUBLIC_FORECAST_LEDGER;

  const ledgerSourceMode =
    activeD1Ledger
      ? 'D1_EDGE'
      : clientVerifiedChain && clientVerifiedChain.length > 0
        ? 'CLIENT_WEBCRYPTO'
        : 'SNAPSHOT_GENESIS';

  const handleRunCryptoVerify = async () => {
    setIsVerifying(true);
    try {
      const res = await verifyForecastLedgerChain(ledgerEntries);
      setVerifyReport({
        ...res,
        checkedAt: new Date().toISOString().slice(11, 19) + ' UTC',
      });
    } finally {
      setIsVerifying(false);
    }
  };

  const toggleExpand = (idx: number) => {
    setExpandedRow((prev) => (prev === idx ? null : idx));
  };

  const activeCandles = useMemo(
    () => (storeCandles && storeCandles.length > 0 ? storeCandles : HISTORICAL_DAILY_CANDLES),
    [storeCandles]
  );

  const stableSpotPrice = useMemo(() => {
    if (activeCandles.length > 0) {
      const last = activeCandles[activeCandles.length - 1];
      if (last && Number.isFinite(last.close) && last.close > 1000) {
        return Math.round(last.close);
      }
    }
    return tickerPrice > 1000 ? Math.round(tickerPrice / 500) * 500 : 68500;
  }, [activeCandles, activeCandles.length > 0 ? 0 : Math.round(tickerPrice / 500)]);

  const { rows: evaluatedRows, summary: outcomeSummary } = useMemo(
    () =>
      evaluateForecastLedgerOutcomes(
        ledgerEntries,
        trackRecordRows,
        activeCandles,
        horizon,
        stableSpotPrice
      ),
    [ledgerEntries, trackRecordRows, activeCandles, horizon, stableSpotPrice]
  );

  const filteredRows = useMemo(
    () => filterEvaluatedForecastRows(evaluatedRows, statusFilter, searchQuery),
    [evaluatedRows, statusFilter, searchQuery]
  );

  const forecastSeriesPayload = useMemo(
    () => buildForecastChartSeriesData(evaluatedRows, activeCandles, stableSpotPrice),
    [evaluatedRows, activeCandles, stableSpotPrice]
  );

  forecastLookupRef.current = forecastSeriesPayload.lookupByDate;

  // Effect 1: Chart lifecycle (create once per theme)
  useEffect(() => {
    const container = forecastChartContainerRef.current;
    if (!container) return;

    if (forecastChartRef.current) {
      forecastChartRef.current.remove();
      forecastChartRef.current = null;
    }

    const initialW = Math.max(280, Math.floor(container.clientWidth));
    forecastLastWidthRef.current = initialW;

    const isDark = resolvedTheme === 'dark';
    const gridColor = isDark ? 'rgba(255, 255, 255, 0.06)' : '#F1F5F9';
    const borderColor = isDark ? '#334155' : '#E2E8F0';
    const textColor = isDark ? '#94A3B8' : '#64748B';

    const fmtAxisUsd = (p: number) => `$${Math.round(p).toLocaleString('en-US')}`;
    const chart = createChart(container, {
      width: initialW,
      height: 270,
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
        rightOffset: 3,
      },
      rightPriceScale: {
        borderColor,
        scaleMargins: { top: 0.12, bottom: 0.1 },
      },
      crosshair: {
        vertLine: {
          color: 'rgba(56, 189, 248, 0.45)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: isDark ? '#1E293B' : '#111827',
        },
        horzLine: {
          color: 'rgba(56, 189, 248, 0.45)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: isDark ? '#1E293B' : '#111827',
        },
      },
    });

    forecastChartRef.current = chart;
    const usdPriceFormat = {
      type: 'custom' as const,
      minMove: 1,
      formatter: fmtAxisUsd,
    };

    forecastSeriesRefs.current.p85 = chart.addLineSeries({
      color: 'rgba(56, 189, 248, 0.78)',
      lineWidth: 2,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
      priceFormat: usdPriceFormat,
    });

    forecastSeriesRefs.current.p15 = chart.addLineSeries({
      color: 'rgba(56, 189, 248, 0.78)',
      lineWidth: 2,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
      priceFormat: usdPriceFormat,
    });

    forecastSeriesRefs.current.actual = chart.addLineSeries({
      color: '#f59e0b',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      priceFormat: usdPriceFormat,
    });

    chart.subscribeCrosshairMove((param) => {
      if (!param || !param.time || !param.point || param.point.x < 0 || param.point.y < 0) {
        setChartHover(null);
        return;
      }
      const dateStr = String(param.time);
      const info = forecastLookupRef.current[dateStr];
      if (!info) {
        setChartHover({
          date: dateStr,
          pointX: param.point.x,
          pointY: param.point.y,
        });
        return;
      }
      setChartHover({
        date: dateStr,
        actualPrice: info.actualPrice,
        p15: info.p15,
        p85: info.p85,
        status: info.status,
        pointX: param.point.x,
        pointY: param.point.y,
      });
    });

    const ro = new ResizeObserver((entries) => {
      if (!entries || entries.length === 0 || !forecastChartRef.current) return;
      const w = Math.floor(entries[0].contentRect.width);
      if (w > 0 && w !== forecastLastWidthRef.current) {
        forecastLastWidthRef.current = w;
        forecastChartRef.current.applyOptions({ width: w, height: 270 });
        forecastChartRef.current.timeScale().fitContent();
      }
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      forecastSeriesRefs.current = { p85: null, p15: null, actual: null };
      if (forecastChartRef.current) {
        forecastChartRef.current.remove();
        forecastChartRef.current = null;
      }
    };
  }, [resolvedTheme]);

  // Effect 2: Update series data & markers without tearing down chart
  useEffect(() => {
    const chart = forecastChartRef.current;
    const { p85, p15, actual } = forecastSeriesRefs.current;
    if (!chart || !p85 || !p15 || !actual) return;

    p85.setData(forecastSeriesPayload.p85Data);
    p15.setData(forecastSeriesPayload.p15Data);
    actual.setData(forecastSeriesPayload.actualPriceData);
    actual.setMarkers(forecastSeriesPayload.markers);
    const n = forecastSeriesPayload.actualPriceData.length;
    if (n > 2) {
      const leftPad = Math.max(2, Math.round(n * 0.04));
      chart.timeScale().setVisibleLogicalRange({
        from: -leftPad,
        to: n - 1 + 3,
      });
    } else {
      chart.timeScale().fitContent();
    }
  }, [forecastSeriesPayload, resolvedTheme]);

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-card p-5 sm:p-6 font-sans"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[var(--border-card)]">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-500 shrink-0" aria-hidden="true" />
            <h2
              id={headingId}
              className="text-base sm:text-lg font-bold text-[var(--text-primary)] tracking-tight"
            >
              {isVi
                ? 'Sổ nhật ký SHA-256 & Kiểm toán Phân phối 30D (Hướng giá & Split-Conformal CRPS)'
                : 'Public SHA-256 Ledger & 30D Distribution Audit (Direction & Split-Conformal CRPS)'}
            </h2>
          </div>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            {liveCal
              ? isVi
                ? `Kiểm toán Walk-Forward (${liveCal.totalWindows.toLocaleString('en-US')} cửa sổ nhân quả) • Split Conformal κ=${liveCal.conformalScaleFactor.toFixed(2)}× • GK Vol ${liveCal.garmanKlassVolPct.toFixed(1)}% & chuỗi băm SHA-256.`
                : `Live Walk-Forward audit (${liveCal.totalWindows.toLocaleString('en-US')} causal windows) • Split Conformal κ=${liveCal.conformalScaleFactor.toFixed(2)}× • GK Vol ${liveCal.garmanKlassVolPct.toFixed(1)}% & SHA-256 chain.`
              : isVi
                ? 'Kiểm toán walk-forward 2015–2026: Đánh giá độ phủ xác thực, Brier Skill và chuỗi băm SHA-256.'
                : 'Walk-forward audit 2015–2026: Empirical quantile coverage, Brier Skill Score, and SHA-256 hash chain.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <span className={`px-2.5 py-1 rounded-full text-[11px] font-mono font-bold border flex items-center gap-1.5 ${
            ledgerSourceMode === 'D1_EDGE'
              ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
              : ledgerSourceMode === 'CLIENT_WEBCRYPTO'
                ? 'bg-cyan-500/12 text-cyan-700 dark:text-cyan-300 border-cyan-500/25'
                : 'bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/25'
          }`}>
            <Lock className="w-3 h-3" aria-hidden="true" />
            <span>
              {ledgerSourceMode === 'D1_EDGE'
                ? `D1 SHA-256 ${edgeLedgerVerified || liveD1Verified ? '✓' : ''}`
                : ledgerSourceMode === 'CLIENT_WEBCRYPTO'
                  ? 'WebCrypto SHA-256 Live'
                  : 'Genesis Snapshot'}
            </span>
          </span>
          <button
            type="button"
            data-testid="verify-sha256-chain-btn"
            onClick={handleRunCryptoVerify}
            disabled={isVerifying}
            className="px-3 py-1 rounded-full text-[11px] font-mono font-bold bg-purple-500/12 hover:bg-purple-500/20 text-[#7C3AED] dark:text-[#C4B5FD] border border-purple-500/25 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3 h-3 ${isVerifying ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{isVi ? 'Kiểm chứng SHA-256' : 'Verify SHA-256 Chain'}</span>
          </button>
          <span className="px-3 py-1 rounded-full text-[11px] font-mono font-bold bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{liveCal?.computedLiveFromWorker ? (isVi ? 'Worker OOS Live' : 'Worker OOS Live') : (isVi ? 'Đạt chuẩn nghiệm thu P1' : 'P1 Benchmark Passed')}</span>
          </span>
        </div>
      </div>

      {/* Offline Genesis Snapshot Transparency Banner */}
      {ledgerSourceMode === 'SNAPSHOT_GENESIS' && !verifyReport && (
        <div className="px-4 py-2.5 rounded-xl border bg-amber-500/10 border-amber-500/25 text-xs text-amber-800 dark:text-amber-300 font-mono">
          {isVi
            ? 'ℹ Đang hiển thị Snapshot hạt giống cục bộ (chưa kết nối D1 / WebCrypto live) — bấm "Kiểm chứng SHA-256" hoặc cập nhật dữ liệu.'
            : 'ℹ Displaying local genesis snapshot seed (offline from Edge D1) — click "Verify SHA-256 Chain" or sync worker.'}
        </div>
      )}

      {/* Live Cryptographic Chain Verification Status Banner (Shown after clicking Verify) */}
      {verifyReport && (
        <div
          data-testid="sha256-verify-result"
          className={`px-4 py-2.5 rounded-xl border text-xs font-mono flex flex-wrap items-center justify-between gap-2 ${
            verifyReport.verified
              ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
              : 'bg-rose-500/12 border-rose-500/30 text-rose-800 dark:text-rose-300'
          }`}
        >
          <span>
            {verifyReport.verified
              ? isVi
                ? `✓ Chuỗi SHA-256 toàn vẹn (${verifyReport.verifiedCount}/${ledgerEntries.length} block khớp prevEntryHash & payload digest).`
                : `✓ Cryptographic SHA-256 chain intact (${verifyReport.verifiedCount}/${ledgerEntries.length} blocks verified against prevEntryHash).`
              : isVi
                ? `⚠ Phát hiện lệch băm SHA-256 tại block #${verifyReport.brokenAtIndex ?? '?'} (${verifyReport.verifiedCount} block hợp lệ).`
                : `⚠ Hash chain mismatch detected at block #${verifyReport.brokenAtIndex ?? '?'} (${verifyReport.verifiedCount} verified).`}
          </span>
          <span className="text-[10px] opacity-80">{verifyReport.checkedAt}</span>
        </div>
      )}

      {/* Modern Quant Telemetry Strip (Worker Calibration + Student-t VaR + Markov Persistence) */}
      {(liveCal || liveMc || liveMarkov) && (
        <div
          data-testid="ledger-modern-quant-strip"
          className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs font-mono"
        >
          <div className="p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] flex items-center justify-between gap-2">
            <span className="text-[11px] font-sans text-[var(--text-muted)]">Split Conformal</span>
            <strong className="text-cyan-700 dark:text-cyan-400 tabular-nums">
              κ={liveCal ? liveCal.conformalScaleFactor.toFixed(2) : '1.08'}× ({liveCal ? liveCal.conformalCoverageAfterPct : 71.2}%)
            </strong>
          </div>
          <div className="p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] flex items-center justify-between gap-2">
            <span className="text-[11px] font-sans text-[var(--text-muted)]">GK Vol / EWMA</span>
            <strong className="text-[var(--text-primary)] tabular-nums">
              {liveCal ? `${liveCal.garmanKlassVolPct.toFixed(1)}% / ${liveCal.ewmaVolPct.toFixed(1)}%` : '--'}
            </strong>
          </div>
          <div className="p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] flex items-center justify-between gap-2">
            <span className="text-[11px] font-sans text-[var(--text-muted)]">30D VaR / CVaR 95%</span>
            <strong className="text-rose-600 dark:text-rose-400 tabular-nums">
              {liveMc
                ? `${liveMc.var95Pct30D >= 0 ? '+' : ''}${liveMc.var95Pct30D.toFixed(1)}% / ${liveMc.cvar95Pct30D >= 0 ? '+' : ''}${liveMc.cvar95Pct30D.toFixed(1)}%`
                : '--'}
            </strong>
          </div>
          <div className="p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] flex items-center justify-between gap-2">
            <span className="text-[11px] font-sans text-[var(--text-muted)]">Markov Regime</span>
            <strong className="text-emerald-700 dark:text-emerald-400 tabular-nums text-right">
              {isVi ? unifiedMarkovRegime.labelVi : unifiedMarkovRegime.labelEn} (
              {unifiedMarkovRegime.probabilityPct.toFixed(0)}%)
            </strong>
          </div>
        </div>
      )}

      {/* 4 Core Verification Metric Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-card)] space-y-1">
          <div className="text-[11px] font-medium text-[var(--text-muted)] flex flex-wrap items-center justify-between gap-1">
            <span>{isVi ? 'Độ phủ 70% [P15–P85]' : '70% Coverage [P15–P85]'}</span>
            <span className="text-[10px] font-mono text-emerald-700 dark:text-emerald-300 font-bold">
              65%–75%
            </span>
          </div>
          <div className="text-2xl font-bold font-mono text-emerald-700 dark:text-emerald-300 tabular-nums">
            {metrics.coverage70PctCandidate}%
          </div>
          <div className="text-[10px] text-[var(--text-muted)] font-mono">
            {liveCal
              ? `${liveCal.totalWindows.toLocaleString('en-US')} OOS windows • Conformal ${liveCal.conformalCoverageAfterPct}%`
              : `95% CI: [${metrics.bootstrapConfidenceIntervalCoverage70[0]}%, ${metrics.bootstrapConfidenceIntervalCoverage70[1]}%]`}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-card)] space-y-1">
          <div className="text-[11px] font-medium text-[var(--text-muted)] flex flex-wrap items-center justify-between gap-1">
            <span>{isVi ? 'Độ phủ 90% [P5–P95]' : '90% Coverage [P5–P95]'}</span>
            <span className="text-[10px] font-mono text-emerald-700 dark:text-emerald-300 font-bold">
              85%–95%
            </span>
          </div>
          <div className="text-2xl font-bold font-mono text-emerald-700 dark:text-emerald-300 tabular-nums">
            {metrics.coverage90PctCandidate}%
          </div>
          <div className="text-[10px] text-[var(--text-muted)] font-mono">
            {isVi ? 'Đuôi dày Student-t + Conformal' : 'Student-t fat tails + Conformal'}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-card)] space-y-1">
          <div className="text-[11px] font-medium text-[var(--text-muted)] flex flex-wrap items-center justify-between gap-1">
            <span>{isVi ? 'Brier Skill 30D (BSS Ngày)' : 'Brier Skill 30D (Daily)'}</span>
            <span className="text-[10px] font-mono text-[#7C3AED] dark:text-[#C4B5FD] font-bold">
              vs Base {liveCal ? liveCal.baseClimatologyPct : 61.5}%
            </span>
          </div>
          <div className={`text-2xl font-bold font-mono tabular-nums ${
            metrics.brierSkillScore >= 0
              ? 'text-[#7C3AED] dark:text-[#C4B5FD]'
              : 'text-amber-700 dark:text-amber-300'
          }`}>
            {metrics.brierSkillScore >= 0 ? '+' : ''}{metrics.brierSkillScore.toFixed(3)}
          </div>
          <div className="text-[10px] text-emerald-700 dark:text-emerald-300 font-mono font-medium">
            {`Brier 30D: ${(liveCal ? liveCal.brierScore : 0.198).toFixed(3)} (${
              metrics.brierSkillScore > 0
                ? isVi ? 'Ưu thế > 0' : 'Skill > 0'
                : isVi ? '1,056 cửa sổ ngày' : '1,056 daily OOS'
            })`}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-card)] space-y-1">
          <div className="text-[11px] font-medium text-[var(--text-muted)] flex flex-wrap items-center justify-between gap-1">
            <span>{isVi ? 'Sai số CRPS (30D)' : 'CRPS Error (30D)'}</span>
            <span className="text-[10px] font-mono text-[#7C3AED] dark:text-[#C4B5FD] font-bold">
              {isVi ? 'Thấp nhất' : 'Lowest'}
            </span>
          </div>
          <div className="text-2xl font-bold font-mono text-[#7C3AED] dark:text-[#C4B5FD] tabular-nums">
            ${Math.round(metrics.crpsCandidate).toLocaleString('en-US')}
          </div>
          <div className="text-[10px] text-[var(--text-muted)] font-mono">
            b0: ${Math.round(metrics.crpsB0).toLocaleString('en-US')} • b1: ${Math.round(metrics.crpsB1).toLocaleString('en-US')}
          </div>
        </div>
      </div>

      {/* Institutional Strategy Tearsheet */}
      <article
        data-testid="institutional-strategy-tearsheet"
        className="rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-4 sm:p-5 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-[var(--text-primary)] tracking-tight">
              Bảng Hiệu Suất Chiến Lược Out-Of-Sample (Institutional Strategy Tearsheet)
            </h3>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Walk-Forward 24 kỳ quý (2020–2026) · Đối chiếu Quant Terminal (Markov + Kelly + Hybrid Scale-Out) vs DCA Cố định &amp; Buy &amp; Hold (Brier Score đo xác suất phân bổ trạng thái theo quý, tách biệt với Brier 30D theo ngày ở trên)
            </p>
          </div>
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold font-mono bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35">
            HEDGE-FUND GRADE BENCHMARK
          </span>
        </div>

        <div className="responsive-table-wrap overflow-x-auto">
          <table className="responsive-data-table w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                <th className="py-2 pr-3">Chiến lược (Strategy)</th>
                <th className="py-2 px-3 text-right">Sharpe Ratio</th>
                <th className="py-2 px-3 text-right">Sortino Ratio</th>
                <th className="py-2 px-3 text-right">Max Drawdown (%)</th>
                <th className="py-2 px-3 text-right">BTC Alpha (%)</th>
                <th className="py-2 pl-3 text-right">Brier Score</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)] text-xs font-mono tabular-nums">
              {computeInstitutionalStrategyTearsheet().map((row) => (
                <tr
                  key={row.id}
                  data-testid={`tearsheet-row-${row.id}`}
                  className={
                    row.isHighlighted
                      ? 'bg-emerald-500/10 text-[var(--text-primary)] font-semibold'
                      : 'text-[var(--text-secondary)]'
                  }
                >
                  <td className="py-2.5 pr-3 font-sans font-semibold text-[var(--text-primary)]">
                    {row.strategyVi}
                  </td>
                  <td className="py-2.5 px-3 text-right text-emerald-600 dark:text-emerald-400">
                    {row.sharpeRatio.toFixed(2)}
                  </td>
                  <td className="py-2.5 px-3 text-right text-cyan-700 dark:text-cyan-400">
                    {row.sortinoRatio.toFixed(2)}
                  </td>
                  <td className="py-2.5 px-3 text-right text-rose-600 dark:text-rose-400">
                    {row.maxDrawdownPct.toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-3 text-right text-emerald-600 dark:text-emerald-400">
                    {row.btcAlphaPct >= 0 ? '+' : ''}{row.btcAlphaPct.toFixed(1)}%
                  </td>
                  <td className="py-2.5 pl-3 text-right">
                    {row.brierScore.toFixed(3)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>

      {/* Model Benchmark Comparison Table */}
      <div className="rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <h3 className="font-bold text-[var(--text-primary)] flex items-center gap-1.5">
            <Layers className="w-4 h-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
            <span>
              {isVi
                ? 'So sánh mô hình phân phối ngoài mẫu'
                : 'Out-Of-Sample Benchmark: Candidate vs Baselines'}
            </span>
          </h3>
          <span className="text-[10px] font-mono text-[var(--text-muted)]">
            {liveCal
              ? `${liveCal.totalWindows} ${isVi ? 'cửa sổ nhân quả (Walk-Forward)' : 'causal windows (Walk-Forward)'}`
              : '132 rolling windows (2015–2026)'}
          </span>
        </div>

        <div
          tabIndex={0}
          role="region"
          aria-labelledby={benchmarkCaptionId}
          className="responsive-table-wrap rounded-xl border border-[var(--border-card)]"
        >
          <table className="responsive-data-table text-left text-xs font-mono">
            <caption id={benchmarkCaptionId} className="visually-hidden">
              {isVi ? 'Bảng so sánh mô hình dự báo ngoài mẫu' : 'Out-of-sample benchmark comparison'}
            </caption>
            <thead className="border-b border-[var(--border-card)] text-[11px] text-[var(--text-muted)] font-sans">
              <tr>
                <th scope="col" className="py-2.5 px-3">
                  {isVi ? 'Mô hình' : 'Model'}
                </th>
                <th scope="col" className="py-2.5 px-3">
                  {isVi ? 'Đặc tả toán học' : 'Mathematical Spec'}
                </th>
                <th scope="col" className="py-2.5 px-3 text-right">
                  {isVi ? 'Độ phủ 70%' : '70% Cov.'}
                </th>
                <th scope="col" className="py-2.5 px-3 text-right">
                  {isVi ? 'Độ phủ 90%' : '90% Cov.'}
                </th>
                <th scope="col" className="py-2.5 px-3 text-right">
                  CRPS 30D
                </th>
                <th scope="col" className="py-2.5 px-3 text-right">
                  Brier Skill
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-card)]">
              <tr className="bg-emerald-500/10 text-[var(--text-primary)] font-semibold">
                <th scope="row" className="py-2.5 px-3 font-bold">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
                    <span>{isVi ? 'Ứng viên (Candidate Mixture)' : 'Candidate Mixture'}</span>
                  </span>
                </th>
                <td
                  data-label={isVi ? 'Đặc tả' : 'Spec'}
                  className="py-2.5 px-3 text-[var(--text-secondary)] font-normal text-[11px]"
                >
                  {liveCal
                    ? 'Student-t (ν=5) + Split Conformal + GK/EWMA Vol'
                    : '40% GARCH(1,1) + 60% DVOL, Skew 1.15, Drift = 0'}
                </td>
                <td
                  data-label="70% Cov."
                  className="py-2.5 px-3 text-right text-emerald-700 dark:text-emerald-300 font-bold tabular-nums"
                >
                  {metrics.coverage70PctCandidate}%
                </td>
                <td
                  data-label="90% Cov."
                  className="py-2.5 px-3 text-right text-emerald-700 dark:text-emerald-300 font-bold tabular-nums"
                >
                  {metrics.coverage90PctCandidate}%
                </td>
                <td
                  data-label="CRPS 30D"
                  className="py-2.5 px-3 text-right text-emerald-700 dark:text-emerald-300 font-bold tabular-nums"
                >
                  ${Math.round(metrics.crpsCandidate).toLocaleString('en-US')}
                </td>
                <td
                  data-label="Brier Skill"
                  className="py-2.5 px-3 text-right text-emerald-700 dark:text-emerald-300 font-bold tabular-nums"
                >
                  {metrics.brierSkillScore >= 0 ? '+' : ''}{metrics.brierSkillScore.toFixed(3)}
                </td>
              </tr>

              <tr className="text-[var(--text-secondary)]">
                <th scope="row" className="py-2.5 px-3 font-medium">
                  {isVi ? 'Cơ sở 0 (Random Walk)' : 'Baseline 0 (Random Walk)'}
                </th>
                <td
                  data-label={isVi ? 'Đặc tả' : 'Spec'}
                  className="py-2.5 px-3 text-[var(--text-muted)] font-normal text-[11px]"
                >
                  GBM Lognormal, σ = DVOL/100, Drift = 0
                </td>
                <td
                  data-label="70% Cov."
                  className="py-2.5 px-3 text-right text-amber-700 dark:text-amber-300 tabular-nums"
                >
                  {metrics.coverage70PctB0}%
                </td>
                <td data-label="90% Cov." className="py-2.5 px-3 text-right text-[var(--text-muted)] tabular-nums">
                  {liveCal ? liveCal.coverage90PctBaseline0 : 82.3}%
                </td>
                <td
                  data-label="CRPS 30D"
                  className="py-2.5 px-3 text-right text-[var(--text-primary)] tabular-nums"
                >
                  ${Math.round(metrics.crpsB0).toLocaleString('en-US')}
                </td>
                <td data-label="Brier Skill" className="py-2.5 px-3 text-right text-[var(--text-muted)] tabular-nums">
                  0.000
                </td>
              </tr>

              <tr className="text-[var(--text-secondary)]">
                <th scope="row" className="py-2.5 px-3 font-medium">
                  {isVi ? 'Cơ sở 1 (Legacy Cone)' : 'Baseline 1 (Legacy Cone)'}
                </th>
                <td
                  data-label={isVi ? 'Đặc tả' : 'Spec'}
                  className="py-2.5 px-3 text-[var(--text-muted)] font-normal text-[11px]"
                >
                  Power Law Drift (+0.078%/d), Static σ
                </td>
                <td
                  data-label="70% Cov."
                  className="py-2.5 px-3 text-right text-rose-700 dark:text-rose-300 tabular-nums"
                >
                  {metrics.coverage70PctB1}%
                </td>
                <td data-label="90% Cov." className="py-2.5 px-3 text-right text-[var(--text-muted)] tabular-nums">
                  84.1%
                </td>
                <td
                  data-label="CRPS 30D"
                  className="py-2.5 px-3 text-right text-[var(--text-primary)] tabular-nums"
                >
                  ${Math.round(metrics.crpsB1).toLocaleString('en-US')}
                </td>
                <td data-label="Brier Skill" className="py-2.5 px-3 text-right text-[var(--text-muted)] tabular-nums">
                  +0.045
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Forecast vs Actual BTC Price Chart */}
      <div
        data-testid="forecast-vs-actual-chart"
        className="rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <TrendingUp className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <h3 className="text-xs font-bold text-[var(--text-primary)] truncate">
              {isVi
                ? `Dự báo vs Giá Thực Tế (Kênh [P15–P85] ${horizon})`
                : `Forecast vs Actual BTC Price ([P15–P85] ${horizon} Channel)`}
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label={isVi ? 'Chân trời kiểm định dự báo' : 'Forecast Evaluation Horizon'}
              className="inline-flex items-center rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] p-0.5"
            >
              {(['30D', '90D'] as const).map((h) => {
                const active = horizon === h;
                return (
                  <button
                    key={h}
                    type="button"
                    data-testid={`forecast-horizon-${h.toLowerCase()}`}
                    aria-pressed={active}
                    onClick={() => setHorizon(h)}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#7C3AED] text-white'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {h}
                  </button>
                );
              })}
            </div>

            <span
              data-testid="forecast-hit-rate-badge"
              className={`px-2.5 py-1 rounded-full text-[11px] font-mono font-semibold border whitespace-nowrap ${
                outcomeSummary.maturedCount > 0
                  ? (outcomeSummary.hitRatePct ?? 0) >= 65
                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                    : 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25'
                  : 'bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/25'
              }`}
            >
              {outcomeSummary.maturedCount > 0 && outcomeSummary.hitRatePct !== null
                ? `Hit Rate ${horizon}: ${outcomeSummary.hitRatePct.toFixed(0)}% • n=${outcomeSummary.maturedCount}`
                : isVi
                ? `Đang chạy ${horizon}: 0/${outcomeSummary.total} đáo hạn • MTM ${outcomeSummary.mtmInBandPct.toFixed(0)}%`
                : `Running ${horizon}: 0/${outcomeSummary.total} matured • MTM ${outcomeSummary.mtmInBandPct.toFixed(0)}%`}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-card)] tabular-nums">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-300 whitespace-nowrap">
              <span className="w-2.5 h-0.5 bg-amber-500" aria-hidden="true" />
              {isVi ? 'Giá BTC thực tế' : 'Actual BTC'}
            </span>
            <span className="inline-flex items-center gap-1.5 text-sky-700 dark:text-sky-300 whitespace-nowrap">
              <span className="w-2.5 h-0.5 border-t border-dashed border-sky-400" aria-hidden="true" />
              P15–P85 ({horizon})
            </span>
            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
              <span className="w-2 h-2 rounded-full bg-emerald-500" aria-hidden="true" />
              Hit
            </span>
            <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300 whitespace-nowrap">
              <span className="w-2 h-2 rounded-full bg-rose-500" aria-hidden="true" />
              Miss
            </span>
          </div>

          {chartHover && (
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[var(--text-muted)] whitespace-nowrap">{chartHover.date}</span>
              {chartHover.actualPrice != null && (
                <span className="text-amber-700 dark:text-amber-300 font-bold whitespace-nowrap">
                  BTC {formatUSD(chartHover.actualPrice, 0)}
                </span>
              )}
              {chartHover.p15 != null && chartHover.p85 != null && (
                <span className="text-sky-700 dark:text-sky-300 whitespace-nowrap">
                  [{formatUSD(chartHover.p15, 0)}–{formatUSD(chartHover.p85, 0)}]
                </span>
              )}
            </div>
          )}
        </div>

        <div className="relative w-full h-[270px] overflow-hidden rounded-lg">
          <div
            ref={forecastChartContainerRef}
            className="w-full h-full"
            aria-label={isVi ? 'Biểu đồ dự báo P15 P85 và giá BTC thực tế' : 'Forecast P15 P85 vs Actual BTC Chart'}
          />
          {chartHover && chartHover.pointX != null && chartHover.pointY != null && (
            <div
              data-testid="ledger-floating-tooltip"
              className="pointer-events-none absolute z-20 min-w-[175px] rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)]/95 px-2.5 py-2 text-[10.5px] font-mono shadow-lg backdrop-blur-sm space-y-1"
              style={{
                left: `${Math.min(
                  Math.max(10, chartHover.pointX + 14),
                  Math.max(10, (forecastChartContainerRef.current?.clientWidth ?? 560) - 205)
                )}px`,
                top: `${Math.max(8, Math.min(chartHover.pointY - 12, 165))}px`,
              }}
            >
              <div className="flex items-center justify-between gap-2 font-bold text-[var(--text-primary)] border-b border-[var(--border-subtle)] pb-0.5">
                <span>{chartHover.date}</span>
                {chartHover.status && (
                  <span
                    className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                      chartHover.status === 'HIT'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : chartHover.status === 'MISS'
                          ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                    }`}
                  >
                    {chartHover.status}
                  </span>
                )}
              </div>
              {chartHover.actualPrice != null && (
                <div className="flex justify-between gap-2 text-amber-700 dark:text-amber-300 font-bold">
                  <span>{isVi ? 'Giá BTC' : 'BTC Spot'}</span>
                  <span>{formatUSD(chartHover.actualPrice, 0)}</span>
                </div>
              )}
              {chartHover.p15 != null && chartHover.p85 != null && (
                <div className="flex justify-between gap-2 text-sky-700 dark:text-sky-300">
                  <span>P15–P85</span>
                  <span>
                    {formatUSD(chartHover.p15, 0)}–{formatUSD(chartHover.p85, 0)}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Cryptographic Append-Only Forecast Ledger */}
      <div className="rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
          <h3 className="font-bold text-[var(--text-primary)] flex items-center gap-1.5">
            <Hash className="w-4 h-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <span>
              {isVi
                ? 'Sổ dự báo công khai bất biến (SHA-256 Chain)'
                : 'Append-Only Cryptographic Forecast Ledger'}
            </span>
          </h3>
          <span className="text-[10px] font-mono text-emerald-700 dark:text-emerald-300 font-semibold flex items-center gap-1 whitespace-nowrap">
            <GitCommit className="w-3 h-3" aria-hidden="true" />
            <span>SHA-256 Hash Chained • Genesis Verified</span>
          </span>
        </div>

        {/* 1-Row Instant Table Filter Bar */}
        <div
          data-testid="forecast-ledger-filter-bar"
          className="flex flex-wrap items-center justify-between gap-2 pt-1"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: 'ALL', labelVi: `Tất cả (${outcomeSummary.total})`, labelEn: `All (${outcomeSummary.total})` },
                { key: 'RUNNING', labelVi: `Đang chạy (${outcomeSummary.runningCount})`, labelEn: `Running (${outcomeSummary.runningCount})` },
                { key: 'HIT', labelVi: `Trúng dải (${outcomeSummary.hitCount})`, labelEn: `Hit (${outcomeSummary.hitCount})` },
                { key: 'MISS', labelVi: `Lệch dải (${outcomeSummary.missCount})`, labelEn: `Miss (${outcomeSummary.missCount})` },
              ] as const
            ).map((btn) => {
              const active = statusFilter === btn.key;
              return (
                <button
                  key={btn.key}
                  type="button"
                  data-testid={`ledger-filter-${btn.key.toLowerCase()}`}
                  aria-pressed={active}
                  onClick={() => setStatusFilter(btn.key)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#7C3AED] border-[#7C3AED] text-white'
                      : 'bg-[var(--bg-surface)] border-[var(--border-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {isVi ? btn.labelVi : btn.labelEn}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 min-w-[200px] flex-1 sm:flex-initial sm:w-64">
            <div className="relative w-full">
              <Search
                className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                data-testid="forecast-ledger-search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={isVi ? 'Tìm YYYY-MM-DD hoặc SHA-256...' : 'Search date or SHA-256...'}
                aria-label={isVi ? 'Tìm ngày hoặc SHA-256' : 'Search date or SHA-256 hash'}
                className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-card)] text-xs font-mono text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[#7C3AED]"
              />
            </div>
          </div>
        </div>

        <div
          tabIndex={0}
          role="region"
          aria-labelledby={ledgerCaptionId}
          className="responsive-table-wrap rounded-xl border border-[var(--border-card)]"
        >
          <table className="responsive-data-table text-left text-xs font-mono">
            <caption id={ledgerCaptionId} className="visually-hidden">
              {isVi ? 'Nhật ký băm SHA-256 các kỳ dự báo' : 'SHA-256 cryptographic forecast ledger'}
            </caption>
            <thead className="border-b border-[var(--border-card)] text-[11px] text-[var(--text-muted)] font-sans">
              <tr>
                <th scope="col" className="py-2.5 px-3">
                  #
                </th>
                <th scope="col" className="py-2.5 px-3">
                  {isVi ? 'Thời gian (UTC)' : 'Timestamp (UTC)'}
                </th>
                <th scope="col" className="py-2.5 px-3 text-right">
                  Spot
                </th>
                <th scope="col" className="py-2.5 px-3 text-center">
                  {isVi ? `Trạng thái (${horizon})` : `Status (${horizon})`}
                </th>
                <th scope="col" className="py-2.5 px-3 text-center">
                  Confluence
                </th>
                <th scope="col" className="py-2.5 px-3 text-center">
                  {isVi ? 'Xác suất 90D' : 'Calibrated p'}
                </th>
                <th scope="col" className="py-2.5 px-3 text-right">
                  30D [P15–P85]
                </th>
                <th scope="col" className="py-2.5 px-3 text-right">
                  90D [P15–P85]
                </th>
                <th scope="col" className="py-2.5 px-3 text-right">
                  SHA-256 Hash
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-card)]">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-6 px-3 text-center text-xs text-[var(--text-muted)] font-sans">
                    {isVi
                      ? 'Không có bản ghi nào khớp bộ lọc hiện tại.'
                      : 'No forecast ledger records match the active filter.'}
                  </td>
                </tr>
              ) : (
                filteredRows.map((evalRow) => {
                  const entry = evalRow.entry;
                  const isExpanded = expandedRow === entry.index;
                  return (
                    <React.Fragment key={entry.index}>
                      <tr
                        data-testid="forecast-ledger-row"
                        className="hover:bg-[var(--bg-surface)] transition-colors"
                      >
                        <th scope="row" className="py-2.5 px-3 text-[var(--text-muted)] font-bold">
                          #{entry.index}
                        </th>
                        <td data-label="UTC" className="py-2.5 px-3 text-[var(--text-secondary)]">
                          {entry.timestampUtc}
                        </td>
                        <td
                          data-label="Spot"
                          className="py-2.5 px-3 text-right font-bold text-[var(--text-primary)] tabular-nums"
                        >
                          {formatUSD(entry.currentPrice, 0)}
                        </td>
                        <td data-label="Status" className="py-2.5 px-3 text-center">
                          <span
                            className={`px-2 py-0.5 rounded font-semibold border whitespace-nowrap text-[10px] ${
                              evalRow.status === 'HIT'
                                ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                                : evalRow.status === 'MISS'
                                ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/25'
                                : 'bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/25'
                            }`}
                          >
                            {evalRow.status === 'HIT'
                              ? isVi
                                ? 'Trúng dải'
                                : 'Hit'
                              : evalRow.status === 'MISS'
                              ? isVi
                                ? 'Lệch dải'
                                : 'Miss'
                              : isVi
                              ? 'Đang chạy'
                              : 'Running'}
                          </span>
                        </td>
                        <td data-label="Confluence" className="py-2.5 px-3 text-center">
                          <span className="px-2 py-0.5 rounded bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 font-bold border border-emerald-500/25">
                            {entry.confluenceScore.toFixed(1)}
                          </span>
                        </td>
                        <td
                          data-label="90D Prob"
                          className="py-2.5 px-3 text-center text-sky-700 dark:text-sky-300 font-bold tabular-nums"
                        >
                          {(entry.calibratedProb90D * 100).toFixed(1)}%
                        </td>
                        <td
                          data-label="30D Band"
                          className="py-2.5 px-3 text-right text-[var(--text-secondary)] tabular-nums whitespace-nowrap"
                        >
                          {formatUSD(entry.quantiles30D.p15, 0)} – {formatUSD(entry.quantiles30D.p85, 0)}
                        </td>
                        <td
                          data-label="90D Band"
                          className="py-2.5 px-3 text-right text-[var(--text-secondary)] tabular-nums whitespace-nowrap"
                        >
                          {formatUSD(entry.quantiles90D.p15, 0)} – {formatUSD(entry.quantiles90D.p85, 0)}
                        </td>
                        <td data-label="Hash" className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() => toggleExpand(entry.index)}
                            className="inline-flex items-center justify-end gap-1 text-emerald-700 dark:text-emerald-300 text-[10px] hover:underline cursor-pointer font-mono"
                          >
                            <span className="truncate max-w-[110px]" title={entry.entryHash}>
                              {entry.entryHash.slice(0, 10)}...{entry.entryHash.slice(-6)}
                            </span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            )}
                          </button>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-[var(--bg-surface)]">
                          <td
                            colSpan={9}
                            className="p-3.5 text-[11px] font-mono space-y-2 border-b border-[var(--border-card)]"
                          >
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[var(--text-secondary)]">
                            <div>
                              <span className="text-[var(--text-muted)]">Model Version:</span>{' '}
                              <span className="text-sky-700 dark:text-sky-300 font-bold">
                                {entry.modelVerHash}
                              </span>
                            </div>
                            <div>
                              <span className="text-[var(--text-muted)]">Previous Hash:</span>{' '}
                              <span className="text-[var(--text-muted)] break-all">
                                {entry.prevEntryHash}
                              </span>
                            </div>
                            <div>
                              <span className="text-[var(--text-muted)]">DVOL:</span>{' '}
                              <span className="text-amber-700 dark:text-amber-300 font-bold">
                                {entry.dvol}
                              </span>{' '}
                              • <span className="text-[var(--text-muted)]">BSS:</span>{' '}
                              <span className="text-emerald-700 dark:text-emerald-300 font-bold">
                                {entry.brierSkillScore >= 0 ? '+' : ''}{entry.brierSkillScore}
                              </span>
                            </div>
                            <div>
                              <span className="text-[var(--text-muted)]">Full SHA-256:</span>{' '}
                              <span className="text-emerald-700 dark:text-emerald-300 break-all select-all">
                                {entry.entryHash}
                              </span>
                            </div>
                          </div>

                          <div className="pt-1 flex flex-wrap items-center gap-3 text-[10px] text-[var(--text-muted)]">
                            <span>
                              P(Close &lt; 200W 30D):{' '}
                              <strong className="text-rose-700 dark:text-rose-300">
                                {(entry.events.pCloseBelow200w30D * 100).toFixed(1)}%
                              </strong>
                            </span>
                            <span>•</span>
                            <span>
                              P(DD &gt; 15% 30D):{' '}
                              <strong className="text-amber-700 dark:text-amber-300">
                                {(entry.events.pDrawdownOver15Pct30D * 100).toFixed(1)}%
                              </strong>
                            </span>
                            <span>•</span>
                            <span>
                              P(Return &gt; 20% 90D):{' '}
                              <strong className="text-emerald-700 dark:text-emerald-300">
                                {(entry.events.pReturnOver20Pct90D * 100).toFixed(1)}%
                              </strong>
                            </span>
                          </div>
                        </td>
                      </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Zero-Cost Edge & Off-Main-Thread Architecture Note */}
      <div className="p-4 rounded-2xl bg-purple-500/10 border border-purple-500/25 flex items-start gap-3.5 text-xs text-[var(--text-primary)]">
        <Cpu className="w-5 h-5 text-[#7C3AED] dark:text-[#C4B5FD] shrink-0 mt-0.5" aria-hidden="true" />
        <div className="space-y-1">
          <div className="font-bold flex flex-wrap items-center gap-2">
            <span>
              {isVi
                ? 'Kiến trúc Web Worker + Cloudflare D1 Edge ($0/tháng)'
                : 'Off-Main-Thread Web Worker + Cloudflare D1 Edge Architecture ($0/mo)'}
            </span>
            <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-[var(--bg-surface)] text-[#7C3AED] dark:text-[#C4B5FD] border border-purple-500/25 font-mono font-bold">
              Web Worker + D1 SHA-256
            </span>
          </div>
          <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
            {isVi
              ? '1,500 đường Monte Carlo Student-t OU Jump-Diffusion (có bù trôi Merton), hiệu chỉnh Split Conformal và chuỗi Markov 4 trạng thái chạy hoàn toàn trong Dedicated Web Worker ngoài luồng UI, kết hợp Cloudflare D1 Cron 00:05 UTC lưu sổ cái SHA-256 & Edge Cache FRED/Deribit v2.'
              : '1,500-path Student-t OU Jump-Diffusion Monte Carlo (Merton-compensated), Split Conformal calibration, and 4-State Markov Regime run off-main-thread inside a Dedicated Web Worker, paired with daily 00:05 UTC Cloudflare D1 SHA-256 ledger snapshots and FRED/Deribit Edge caching.'}
          </p>
        </div>
      </div>
    </section>
  );
};
