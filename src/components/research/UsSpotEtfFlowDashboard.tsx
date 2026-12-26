
import React, { useEffect, useId, useMemo, useState } from 'react';
import { etfMonth, etfGateObservation } from '../../domain/quant/dataContractGuards';
import { useTerminalStore } from '../../store/useTerminalStore';
import { useUnifiedMetrics } from '../../lib/metricsSelector';
import {
  fetchLiveEtfFlows,
  LiveEtfFlowsResponse,
} from '../../infrastructure/api/institutionalQuantClient';
import {
  US_SPOT_BITCOIN_ETFS,
  RECENT_ETF_DAILY_FLOWS,
  ETF_AGGREGATE_SUMMARY,
  ETF_PROVENANCE_TAG,
  SpotEtfFundDetail,
} from '../../data/macroEtfData';
import {
  formatCompactBtc,
  formatShortDateDdMm,
} from '../../lib/macroMetricHelpers';
import { EtfFlowLightweightChart } from './EtfFlowLightweightChart';
import {
  Building2,
  TrendingUp,
  ShieldCheck,
  Zap,
  ArrowUpRight,
  ArrowDownRight,
  PieChart,
  RefreshCw,
  Sparkles,
} from 'lucide-react';

export const UsSpotEtfFlowDashboard: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const metrics = useUnifiedMetrics();
  const livePrice = metrics.livePrice;
  const candles = useTerminalStore((s) => s.candles);
  const resolvedTheme = useTerminalStore((s) => s.resolvedTheme);
  const fetchRealData = useTerminalStore((s) => s.fetchRealData);
  const isLoadingRealData = useTerminalStore((s) => s.isLoadingRealData);
  const openAiWithContext = useTerminalStore((s) => s.openAiWithContext);
  const isVi = locale === 'vi';
  const headingId = useId();
  const tableCaptionId = useId();

  const [liveEtf, setLiveEtf] = useState<LiveEtfFlowsResponse | null>(null);
  const [loadingEtf, setLoadingEtf] = useState(false);

  const loadLiveEtf = async () => {
    setLoadingEtf(true);
    const res = await fetchLiveEtfFlows();
    if (res && res.source !== 'unavailable') {
      setLiveEtf(res);
    }
    setLoadingEtf(false);
  };

  useEffect(() => {
    void loadLiveEtf();
  }, []);

  const isLiveEtf = Boolean(liveEtf && liveEtf.source !== 'unavailable');
  const usableUsdFlow = etfGateObservation(liveEtf).flow7d != null;
  const activeLatestDateShort = liveEtf?.latestDateLabel
    ? liveEtf.latestDateLabel.slice(0, 5)
    : '18/11';
  const activeDayFlowM =
    isLiveEtf && liveEtf?.dayNetInflowMillionsUSD != null
      ? liveEtf.dayNetInflowMillionsUSD
      : ETF_AGGREGATE_SUMMARY.dayNetInflowMillionsUSD;
  const month = etfMonth(liveEtf?.dailyHistory,liveEtf?.latestDateIso);
  const activeFlow30dB = month.observed == null ? null : month.observed/1000;
  const dynamicBtcAbsorbed =
    isLiveEtf && liveEtf?.dayBtcAbsorbed != null
      ? liveEtf.dayBtcAbsorbed
      : ETF_AGGREGATE_SUMMARY.dayBtcAbsorbed;
  const dynamicAbsorptionMultiple =
    isLiveEtf && liveEtf?.absorptionMultiple != null
      ? liveEtf.absorptionMultiple
      : ETF_AGGREGATE_SUMMARY.absorptionMultiple;
  const dynamicTotalAumB = parseFloat(
    ((ETF_AGGREGATE_SUMMARY.totalBtcHeld * livePrice) / 1e9).toFixed(2)
  );

  const activeDailyFlows = useMemo(() => {
    if (isLiveEtf && liveEtf) {
      const sourceRows =
        liveEtf.dailyHistory && liveEtf.dailyHistory.length >= 5
          ? liveEtf.dailyHistory
          : liveEtf.recent20Sessions;
      if (sourceRows.length >= 5) {
        return sourceRows.map((r) => ({
          dateIso: r.dateIso,
          date: r.dateLabel,
          netFlowMillionsUSD: r.netFlowMillionsUSD,
          cumulativeMillionsUSD: 0,
          btcAbsorbed: r.btcAbsorbed,
          minerDailySupply: r.minerDailySupply,
        }));
      }
    }
    return RECENT_ETF_DAILY_FLOWS;
  }, [isLiveEtf, liveEtf]);

  const hasPerFundLiveFlows = Boolean(
    isLiveEtf &&
      liveEtf &&
      liveEtf.perFundLatestMillionsUSD &&
      Object.keys(liveEtf.perFundLatestMillionsUSD).length >= 5
  );

  const activeFunds = useMemo(() => {
    const spotRef = livePrice > 1000 ? livePrice : 63636;
    const baseList = US_SPOT_BITCOIN_ETFS.map((fund) => ({
      ...fund,
      // Dynamically mark-to-market each fund's AUM (in $M) at the live BTC spot price
      aumMillionsUSD: Math.round((fund.btcHoldings * spotRef) / 1e6),
    }));
    if (hasPerFundLiveFlows && liveEtf) {
      const knownTickers = new Set(baseList.map((f) => f.ticker));
      const mappedKnown = baseList.map((fund) => {
        const hasRes = Number.isFinite(fund.btcHoldings) && fund.btcHoldings > 0;
        const raw24 = liveEtf.perFundLatestMillionsUSD[fund.ticker];
        const raw7 = liveEtf.perFund7dMillionsUSD?.[fund.ticker];
        return {
          ...fund,
          flow24hMillionsUSD:
            raw24 !== undefined && (hasRes || (Number.isFinite(raw24) && raw24 !== 0))
              ? raw24
              : hasRes
              ? 0
              : Number.NaN,
          flow7dMillionsUSD:
            raw7 !== undefined && (hasRes || (Number.isFinite(raw7) && raw7 !== 0))
              ? raw7
              : hasRes
              ? 0
              : Number.NaN,
        };
      });
      const extraFunds: SpotEtfFundDetail[] = Object.entries(liveEtf.perFundLatestMillionsUSD)
        .filter(([ticker]) => !knownTickers.has(ticker))
        .map(([ticker, flow24h]) => {
          const flow7d = liveEtf.perFund7dMillionsUSD?.[ticker];
          const has24h = typeof flow24h === 'number' && Number.isFinite(flow24h) && flow24h !== 0;
          const has7d = typeof flow7d === 'number' && Number.isFinite(flow7d) && flow7d !== 0;
          return {
            ticker,
            name: `${ticker} Spot Bitcoin ETF`,
            issuer: ticker,
            btcHoldings: Number.NaN,
            aumMillionsUSD: Number.NaN,
            flow24hMillionsUSD: has24h ? flow24h : Number.NaN,
            flow7dMillionsUSD: has7d ? flow7d : Number.NaN,
            expenseRatio: Number.NaN,
            custodian: 'Farside Live',
            sharePct: Number.NaN,
          };
        });
      return [...mappedKnown, ...extraFunds];
    }
    if (isLiveEtf) {
      // Tier-2 aggregate-only live feed (e.g. BGeometrics): never display stale static per-fund 24h flows contradicting live total
      return baseList.map((fund) => ({
        ...fund,
        flow24hMillionsUSD: Number.NaN,
        flow7dMillionsUSD: Number.NaN,
      }));
    }
    return baseList;
  }, [hasPerFundLiveFlows, isLiveEtf, liveEtf, livePrice]);

  const [sortField, setSortField] = useState<keyof SpotEtfFundDetail>('btcHoldings');
  const [sortAsc, setSortAsc] = useState<boolean>(false);
  const [selectedFund, setSelectedFund] = useState<string | null>('IBIT');

  const sortedFunds = [...activeFunds].sort((a, b) => {
    const valA = a[sortField];
    const valB = b[sortField];
    if (typeof valA === 'number' && typeof valB === 'number') {
      return sortAsc ? valA - valB : valB - valA;
    }
    return String(valA).localeCompare(String(valB)) * (sortAsc ? 1 : -1);
  });

  const handleSort = (field: keyof SpotEtfFundDetail) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      setSortAsc(false);
    }
  };

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-card p-5 sm:p-6 text-[var(--text-primary)] font-sans relative overflow-hidden"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-5 border-b border-[var(--border-card)]">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-purple-500/12 border border-purple-500/25 flex items-center justify-center text-[#7C3AED] dark:text-[#C4B5FD] shrink-0">
            <Building2 className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id={headingId}
                className="text-base sm:text-lg font-bold tracking-tight text-[var(--text-primary)]"
              >
                {isVi
                  ? 'Dòng tiền US Spot Bitcoin ETF'
                  : 'US Spot Bitcoin ETF Institutional Flows'}
              </h2>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-purple-500/12 text-[#7C3AED] dark:text-[#C4B5FD] border border-purple-500/25">
                Farside & Newhedge Benchmark
              </span>
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              {isVi
                ? `Theo dõi ${activeFunds.length} quỹ ETF Phố Wall, lượng BTC bảo chứng thực tế và bội số hấp thụ thợ đào.`
                : `Track ${activeFunds.length} Wall Street Spot ETFs, verifiable custodian reserves, and miner supply absorption.`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            data-testid="etf-ask-ai-btn"
            onClick={() =>
              openAiWithContext(
                isVi ? 'Dòng Tiền US Spot Bitcoin ETF' : 'US Spot Bitcoin ETF Flows',
                isVi
                  ? 'Phân tích dòng tiền US Spot ETF 7D/30D, tỷ lệ hấp thụ nguồn cung thợ đào và giá vốn trung bình các quỹ ETF hiện tại.'
                  : 'Analyze trailing 7D/30D US Spot ETF flows, miner absorption multiple, and estimated ETF cost basis.',
                isVi
                  ? [
                      'Dòng tiền ETF ròng gần đây đang nâng đỡ hay tạo áp lực bán BTC?',
                      'So sánh Spot BTC với Giá vốn trung bình (ETF Cost Basis)',
                      'IBIT và các quỹ lớn đang nắm giữ bao nhiêu % nguồn cung?',
                    ]
                  : [
                      'Are recent ETF flows supporting spot or adding net sell pressure?',
                      'Compare current spot against average ETF Cost Basis',
                      'How much of circulating supply do IBIT and US ETFs hold?',
                    ],
                {
                  route: '/research',
                  chartTitle: isVi ? 'Dòng Tiền US Spot Bitcoin ETF' : 'US Spot Bitcoin ETF Flows',
                  metricName: 'US Spot ETF Net Flow & Reserves',
                  metricValue: `${activeFunds.length} Funds Tracked`,
                  timeframe: '7D / 30D',
                }
              )
            }
            className="px-2.5 py-1.5 rounded-xl bg-[#2563EB]/10 hover:bg-[#2563EB]/20 border border-[#2563EB]/25 text-[#2563EB] dark:text-blue-300 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isVi ? 'Hỏi AI' : 'Ask AI'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void loadLiveEtf();
              void fetchRealData();
            }}
            disabled={isLoadingRealData || loadingEtf}
            className="px-3 py-1.5 rounded-xl bg-purple-500/12 hover:bg-purple-500/20 border border-purple-500/25 text-[#7C3AED] dark:text-[#C4B5FD] text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isLoadingRealData || loadingEtf ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{isVi ? 'Cập nhật ETF' : 'Refresh ETF'}</span>
          </button>
          <div className={`px-3 py-1.5 rounded-xl border flex items-center gap-2 ${
            activeDayFlowM >= 0
              ? 'bg-emerald-500/12 border-emerald-500/25'
              : 'bg-rose-500/12 border-rose-500/25'
          }`}>
            <span className={`w-2 h-2 rounded-full animate-pulse ${
              activeDayFlowM >= 0 ? 'bg-emerald-500' : 'bg-rose-500'
            }`} aria-hidden="true" />
            <span className={`text-xs font-semibold font-mono ${
              activeDayFlowM >= 0
                ? 'text-emerald-700 dark:text-emerald-300'
                : 'text-rose-700 dark:text-rose-300'
            }`}>
              {month.total != null ? '30D' : month.count+' '+(isVi?'phiên':'sessions')} · {activeFlow30dB == null ? '—' : (activeFlow30dB>=0?'+':'−')+'$'+Math.abs(activeFlow30dB).toFixed(2)+'B'} · {activeLatestDateShort}: {activeDayFlowM >= 0 ? '+' : '-'}${Math.abs(activeDayFlowM).toFixed(1)}M
            </span>
          </div>
        </div>
      </div>

      {/* Data Provenance Transparency Notice */}
      <div className={`mt-3.5 p-3 rounded-xl border flex items-start gap-2.5 text-xs text-[var(--text-secondary)] ${
        usableUsdFlow
          ? 'bg-emerald-500/10 border-emerald-500/25'
          : 'bg-amber-500/10 border-amber-500/25'
      }`}>
        <ShieldCheck
          className={`w-4 h-4 shrink-0 mt-0.5 ${
            usableUsdFlow ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
          }`}
          aria-hidden="true"
        />
        <div className="leading-relaxed">
          <span className={`font-semibold font-mono ${
            usableUsdFlow ? 'text-emerald-800 dark:text-emerald-300' : 'text-amber-800 dark:text-amber-300'
          }`}>
            {isLiveEtf && liveEtf
              ? `[ETF · ${
                  liveEtf.source === 'farside_etf_live'
                    ? 'Farside Investors'
                    : liveEtf.source === 'bitbo_etf_live'
                      ? 'Bitbo / Farside'
                      : 'BGeometrics'
                } · ${liveEtf.latestDateLabel}]: `
              : `[Snapshot Benchmark • ${ETF_PROVENANCE_TAG.lastUpdated}]: `}
          </span>
          <span>
            {isLiveEtf && liveEtf
              ? isVi
                ? liveEtf.source === 'bgeometrics_btc_live'
                  ? 'Nguồn ghi nhận BTC. USD quy đổi theo một giá tham chiếu, không dùng làm tín hiệu dòng tiền USD.'
                  : (usableUsdFlow ? 'Dòng tiền USD theo các phiên đã công bố.' : 'Dữ liệu cũ hoặc thiếu. Chỉ để tham khảo.')
                : liveEtf.source === 'bgeometrics_btc_live'
                  ? 'BTC flows converted at a single reference price. Excluded from USD signals.'
                  : (usableUsdFlow ? 'USD flows from published sessions.' : 'Stale or incomplete data. Reference only.')
              : isVi ? 'Dữ liệu tham khảo từ bản lưu Farside và Arkham.' : 'Archived Farside and Arkham references.'}
            {' '}{isVi ? 'AUM ước tính từ lượng BTC lưu ký tham chiếu.' : 'AUM estimated from benchmark BTC holdings.'}
          </span>
        </div>
      </div>

      {/* 4 High-Level Summary Stat Cards */}
      <div
        data-testid="etf-summary-kpi-grid"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 my-5"
      >
        <div className="min-w-0 p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] flex flex-col justify-between gap-1.5">
          <span
            title={isVi ? 'Tổng BTC các quỹ nắm giữ' : 'Total BTC In ETF Reserves'}
            className="text-[11px] font-medium text-[var(--text-muted)] flex items-center gap-1.5 min-w-0"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-[#7C3AED] dark:text-[#C4B5FD] shrink-0" aria-hidden="true" />
            <span className="truncate">{isVi ? 'Tổng BTC lưu ký ETF' : 'Total BTC In ETFs'}</span>
          </span>
          <div
            title={`${ETF_AGGREGATE_SUMMARY.totalBtcHeld.toLocaleString('en-US')} BTC`}
            className="text-lg font-semibold font-mono tracking-tight text-[var(--text-primary)] tabular-nums whitespace-nowrap"
          >
            {formatCompactBtc(ETF_AGGREGATE_SUMMARY.totalBtcHeld)}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
            <span className="text-[#7C3AED] dark:text-[#C4B5FD] font-medium whitespace-nowrap">
              {ETF_AGGREGATE_SUMMARY.pctOfCirculating}% {isVi ? 'tổng cung' : 'supply'}
            </span>
            <span className="text-[var(--text-muted)] whitespace-nowrap">
              {isVi ? 'Cập nhật' : 'Updated'}{' '}
              {formatShortDateDdMm(liveEtf?.latestDateIso ?? ETF_PROVENANCE_TAG.lastUpdated) ?? activeLatestDateShort}
            </span>
          </div>
        </div>

        <div className="min-w-0 p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] flex flex-col justify-between gap-1.5">
          <span
            title={isVi ? 'Tổng AUM ước tính' : 'Estimated ETF AUM'}
            className="text-[11px] font-medium text-[var(--text-muted)] flex items-center gap-1.5 min-w-0"
          >
            <TrendingUp className="w-3.5 h-3.5 text-[#7C3AED] dark:text-[#C4B5FD] shrink-0" aria-hidden="true" />
            <span className="truncate">{isVi ? 'Tổng AUM ước tính' : 'Estimated ETF AUM'}</span>
          </span>
          <div
            title={`$${dynamicTotalAumB}B`}
            className="text-lg font-semibold font-mono tracking-tight text-[#7C3AED] dark:text-[#C4B5FD] tabular-nums whitespace-nowrap"
          >
            ${dynamicTotalAumB}B
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
            <span className="text-[var(--text-secondary)] font-medium whitespace-nowrap">
              {isVi ? 'Vốn ròng:' : 'Cum:'} +${ETF_AGGREGATE_SUMMARY.cumulativeInflowsBillionsUSD}B
            </span>
            <span className="text-[var(--text-muted)] whitespace-nowrap">
              {isVi ? 'Cập nhật' : 'Updated'} {activeLatestDateShort}
            </span>
          </div>
        </div>

        <div className="min-w-0 p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] flex flex-col justify-between gap-1.5">
          <span
            title={isVi ? `Bội số hấp thụ thợ đào (${activeLatestDateShort})` : `Miner Supply Absorption (${activeLatestDateShort})`}
            className="text-[11px] font-medium text-[var(--text-muted)] flex items-center gap-1.5 min-w-0"
          >
            <Zap
              className={`w-3.5 h-3.5 shrink-0 ${
                dynamicAbsorptionMultiple >= 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
              aria-hidden="true"
            />
            <span className="truncate">
              {isVi ? 'Hấp thụ thợ đào' : 'Miner Absorption'}
            </span>
          </span>
          <div
            title={`${dynamicAbsorptionMultiple}x (${dynamicBtcAbsorbed >= 0 ? '+' : ''}${dynamicBtcAbsorbed.toLocaleString('en-US')} BTC vs 450/day)`}
            className={`text-lg font-semibold font-mono tracking-tight tabular-nums whitespace-nowrap ${
              dynamicAbsorptionMultiple >= 0
                ? 'text-amber-700 dark:text-amber-300'
                : 'text-rose-700 dark:text-rose-300'
            }`}
          >
            {dynamicAbsorptionMultiple}x
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
            <span
              className={`font-medium whitespace-nowrap ${
                dynamicAbsorptionMultiple >= 0
                  ? 'text-amber-700 dark:text-amber-300'
                  : 'text-rose-700 dark:text-rose-300'
              }`}
            >
              {dynamicBtcAbsorbed >= 0 ? '+' : ''}
              {dynamicBtcAbsorbed.toLocaleString('en-US')} BTC
            </span>
            <span className="text-[var(--text-muted)] whitespace-nowrap">
              ({activeLatestDateShort})
            </span>
          </div>
        </div>

        <div className="min-w-0 p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] flex flex-col justify-between gap-1.5">
          <span
            title={isVi ? 'Thị phần BlackRock (IBIT)' : 'BlackRock IBIT Share'}
            className="text-[11px] font-medium text-[var(--text-muted)] flex items-center gap-1.5 min-w-0"
          >
            <PieChart className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
            <span className="truncate">{isVi ? 'Thị phần BlackRock (IBIT)' : 'BlackRock IBIT Share'}</span>
          </span>
          <div
            title={`${ETF_AGGREGATE_SUMMARY.blackRockDominationPct}%`}
            className="text-lg font-semibold font-mono tracking-tight text-emerald-700 dark:text-emerald-300 tabular-nums whitespace-nowrap"
          >
            {ETF_AGGREGATE_SUMMARY.blackRockDominationPct}%
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
            <span className="text-emerald-700 dark:text-emerald-300 font-medium whitespace-nowrap">
              {isVi ? 'Quỹ dẫn đầu thanh khoản' : 'Primary liquidity'}
            </span>
          </div>
        </div>
      </div>

      {/* Dual Y-Axis Lightweight Charts Daily Net Flows + BTC Spot & Cost Basis */}
      <EtfFlowLightweightChart
        rows={activeDailyFlows}
        candles={candles}
        liveSpotPrice={livePrice}
        isVi={isVi}
        isDark={resolvedTheme === 'dark'}
      />

      {/* 11 Spot ETFs Responsive Table */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)] flex items-center gap-2">
            <PieChart className="w-4 h-4 text-[#7C3AED] dark:text-[#C4B5FD]" aria-hidden="true" />
            <span>
              {isVi
                ? `Bảng chi tiết ${activeFunds.length} quỹ US Spot ETF`
                : `${activeFunds.length} US Spot ETFs Reserves Breakdown`}
            </span>
          </h3>
          <span className="text-[11px] text-[var(--text-muted)] font-mono">
            {isVi ? 'Nhấn tiêu đề cột để sắp xếp' : 'Click column headers to sort'}
          </span>
        </div>

        <div
          tabIndex={0}
          role="region"
          aria-labelledby={tableCaptionId}
          className="responsive-table-wrap rounded-2xl border border-[var(--border-card)]"
        >
          <table className="responsive-data-table text-left text-xs font-mono">
            <caption id={tableCaptionId} className="visually-hidden">
              {isVi ? 'Bảng chi tiết các quỹ US Spot Bitcoin ETF' : 'US Spot Bitcoin ETF Reserves Table'}
            </caption>
            <thead className="border-b border-[var(--border-card)] text-[var(--text-muted)] text-[11px] font-sans">
              <tr>
                <th scope="col" className="py-3 px-3.5 font-semibold">
                  <button
                    type="button"
                    onClick={() => handleSort('ticker')}
                    className="hover:text-[var(--text-primary)] cursor-pointer font-semibold"
                  >
                    Ticker {sortField === 'ticker' ? (sortAsc ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th scope="col" className="py-3 px-3 font-semibold">
                  {isVi ? 'Nhà phát hành' : 'Issuer'}
                </th>
                <th scope="col" className="py-3 px-3 text-right font-semibold">
                  <button
                    type="button"
                    onClick={() => handleSort('btcHoldings')}
                    className="hover:text-[var(--text-primary)] cursor-pointer font-semibold"
                  >
                    {isVi ? 'BTC nắm giữ' : 'BTC Held'}{' '}
                    {sortField === 'btcHoldings' ? (sortAsc ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th scope="col" className="py-3 px-3 text-right font-semibold">
                  <button
                    type="button"
                    onClick={() => handleSort('aumMillionsUSD')}
                    className="hover:text-[var(--text-primary)] cursor-pointer font-semibold"
                  >
                    AUM ($M) {sortField === 'aumMillionsUSD' ? (sortAsc ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th scope="col" className="py-3 px-3 text-right font-semibold">
                  <button
                    type="button"
                    onClick={() => handleSort('flow24hMillionsUSD')}
                    className="hover:text-[var(--text-primary)] cursor-pointer font-semibold"
                  >
                    24h Flow ($M) {sortField === 'flow24hMillionsUSD' ? (sortAsc ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th scope="col" className="py-3 px-3 text-right font-semibold">
                  <button
                    type="button"
                    onClick={() => handleSort('expenseRatio')}
                    className="hover:text-[var(--text-primary)] cursor-pointer font-semibold"
                  >
                    Fee (%) {sortField === 'expenseRatio' ? (sortAsc ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th scope="col" className="py-3 px-3.5 font-semibold">
                  Custodian
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-card)]">
              {sortedFunds.map((fund) => {
                const isSelected = selectedFund === fund.ticker;
                const isPositive24h = fund.flow24hMillionsUSD >= 0;
                const hasReserves = Number.isFinite(fund.btcHoldings) && fund.btcHoldings > 0;
                const fundAumM = hasReserves ? Math.round((fund.btcHoldings * livePrice) / 1e6) : Number.NaN;

                return (
                  <tr
                    key={fund.ticker}
                    onClick={() => setSelectedFund(fund.ticker)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-purple-500/10 text-[var(--text-primary)]'
                        : 'hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                    }`}
                  >
                    <th scope="row" className="py-2.5 px-3.5 font-bold text-[var(--text-primary)]">
                      <span className="inline-flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-[#7C3AED]" aria-hidden="true" />
                        <span>{fund.ticker}</span>
                        {Number.isFinite(fund.sharePct) && fund.sharePct > 0 && (
                          <span className="text-[10px] font-normal text-[var(--text-muted)]">
                            ({fund.sharePct}%)
                          </span>
                        )}
                      </span>
                    </th>

                    <td data-label={isVi ? 'Nhà phát hành' : 'Issuer'} className="py-2.5 px-3 font-sans min-w-[180px]">
                      <span className="font-medium text-[var(--text-primary)]">{fund.issuer}</span>
                      <span className="block text-[10px] text-[var(--text-muted)] leading-snug">
                        {fund.name}
                      </span>
                    </td>

                    <td
                      data-label={isVi ? 'BTC nắm giữ' : 'BTC Held'}
                      className="py-2.5 px-3 text-right font-bold text-amber-700 dark:text-amber-300 tabular-nums"
                    >
                      {hasReserves ? (
                        `${fund.btcHoldings.toLocaleString('en-US')} BTC`
                      ) : (
                        <span
                          className="text-[10.5px] font-normal font-sans text-[var(--text-muted)]"
                          title={isVi ? 'Chưa có dữ liệu dự trữ BTC' : 'Reserves pending'}
                        >
                          —
                        </span>
                      )}
                    </td>

                    <td
                      data-label="AUM ($M)"
                      className="py-2.5 px-3 text-right text-[var(--text-primary)] font-semibold tabular-nums"
                    >
                      {Number.isFinite(fundAumM) ? (
                        `$${fundAumM.toLocaleString('en-US')}M`
                      ) : (
                        <span
                          className="text-[10.5px] font-normal font-sans text-[var(--text-muted)]"
                          title={isVi ? 'Chưa có dữ liệu' : 'No data yet'}
                        >
                          —
                        </span>
                      )}
                    </td>

                    <td data-label="24h Flow" className="py-2.5 px-3 text-right tabular-nums">
                      {Number.isFinite(fund.flow24hMillionsUSD) ? (
                        <span
                          className={`inline-flex items-center gap-0.5 font-semibold ${
                            isPositive24h
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : 'text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {isPositive24h ? (
                            <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                          ) : (
                            <ArrowDownRight className="w-3 h-3" aria-hidden="true" />
                          )}
                          {isPositive24h
                            ? `+$${fund.flow24hMillionsUSD.toLocaleString('en-US', { maximumFractionDigits: 1 })}M`
                            : `-$${Math.abs(fund.flow24hMillionsUSD).toLocaleString('en-US', { maximumFractionDigits: 1 })}M`}
                        </span>
                      ) : (
                        <span
                          className="text-[10.5px] font-sans text-[var(--text-muted)]"
                          title={
                            hasReserves
                              ? isVi
                                ? `Nguồn Tier 2 chỉ cung cấp tổng dòng tiền ${activeFunds.length} quỹ; cột từng quỹ tạm ẩn để tránh lệch số liệu`
                                : 'Aggregate-only live feed active; per-fund breakdown omitted to prevent stale mismatches'
                              : isVi
                              ? 'Chưa có dữ liệu dòng tiền từ Farside'
                              : 'Awaiting Farside data'
                          }
                        >
                          — ({hasReserves ? (isVi ? 'Chỉ tổng' : 'Agg only') : (isVi ? 'Chưa có dữ liệu' : 'Pending')})
                        </span>
                      )}
                    </td>

                    <td
                      data-label="Fee (%)"
                      className="py-2.5 px-3 text-right text-[var(--text-secondary)] tabular-nums"
                    >
                      {Number.isFinite(fund.expenseRatio) ? `${fund.expenseRatio.toFixed(2)}%` : '—'}
                    </td>

                    <td
                      data-label="Custodian"
                      className="py-2.5 px-3.5 text-[var(--text-muted)] font-sans text-[11px]"
                    >
                      {fund.custodian}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="bg-[var(--bg-elevated)] border-t border-[var(--border-card)] font-bold text-[var(--text-primary)]">
              <tr>
                <td data-label="Total" className="py-2.5 px-3.5">
                  {isVi ? `Tổng ${activeFunds.length} Quỹ ETF` : `Total ${activeFunds.length} ETFs`}
                </td>
                <td data-label={isVi ? 'Thị trường' : 'Region'} className="py-2.5 px-3 font-sans text-[var(--text-muted)] text-[11px]">
                  US Wall Street
                </td>
                <td
                  data-label={isVi ? 'Tổng BTC' : 'Total BTC'}
                  className="py-2.5 px-3 text-right text-amber-700 dark:text-amber-300 tabular-nums"
                >
                  {ETF_AGGREGATE_SUMMARY.totalBtcHeld.toLocaleString('en-US')} BTC
                </td>
                <td
                  data-label="Total AUM"
                  className="py-2.5 px-3 text-right text-[#7C3AED] dark:text-[#C4B5FD] tabular-nums"
                >
                  ${Math.round(dynamicTotalAumB * 1000).toLocaleString('en-US')}M
                </td>
                <td
                  data-label="24h Net"
                  className={`py-2.5 px-3 text-right tabular-nums ${
                    activeDayFlowM >= 0
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : 'text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {activeDayFlowM >= 0 ? '+' : '-'}${Math.abs(activeDayFlowM).toFixed(1)}M
                </td>
                <td data-label="Avg Fee" className="py-2.5 px-3 text-right text-[var(--text-muted)]">
                  Avg 0.25%
                </td>
                <td data-label="Custodians" className="py-2.5 px-3.5 text-[var(--text-muted)] text-[11px]">
                  Coinbase / Fidelity
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Farside Historical Summary Stats (V3 Sprint 1.4) */}
      <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] px-3.5 py-2.5">
          <span className="block text-[10.5px] text-[var(--text-muted)]">
            {isVi ? 'Tổng vốn ròng lũy kế' : 'Total Cumulative'}
          </span>
          <span className="font-mono font-bold text-sm text-[var(--text-primary)] tabular-nums">
            ${ETF_AGGREGATE_SUMMARY.cumulativeInflowsBillionsUSD.toFixed(2)}B
          </span>
        </div>
        <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] px-3.5 py-2.5">
          <span className="block text-[10.5px] text-[var(--text-muted)]">
            {isVi ? 'Trung bình / ngày' : 'Daily Average'}
          </span>
          <span className="font-mono font-bold text-sm text-emerald-700 dark:text-emerald-300 tabular-nums">
            +${ETF_AGGREGATE_SUMMARY.avgDailyFlowMillionsUSD.toFixed(1)}M
          </span>
        </div>
        <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] px-3.5 py-2.5">
          <span className="block text-[10.5px] text-[var(--text-muted)]">
            {isVi ? 'Phiên hút mạnh nhất' : 'Max Daily Inflow'}
          </span>
          <span className="font-mono font-bold text-sm text-emerald-700 dark:text-emerald-300 tabular-nums">
            +${ETF_AGGREGATE_SUMMARY.maxInflowMillionsUSD.toLocaleString('en-US', { maximumFractionDigits: 1 })}M
          </span>
        </div>
        <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] px-3.5 py-2.5">
          <span className="block text-[10.5px] text-[var(--text-muted)]">
            {isVi ? 'Phiên rút mạnh nhất' : 'Max Daily Outflow'}
          </span>
          <span className="font-mono font-bold text-sm text-rose-700 dark:text-rose-300 tabular-nums">
            -${Math.abs(ETF_AGGREGATE_SUMMARY.maxOutflowMillionsUSD).toLocaleString('en-US', { maximumFractionDigits: 1 })}M
          </span>
        </div>
      </div>

      {/* Institutional Commentary */}
      <div className="mt-5 p-4 rounded-2xl bg-purple-500/10 border border-purple-500/25 text-xs text-[var(--text-primary)] leading-relaxed flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-[#7C3AED] dark:text-[#C4B5FD] shrink-0 mt-0.5" aria-hidden="true" />
        <div>
          <strong className="text-[#7C3AED] dark:text-[#C4B5FD] font-semibold block mb-0.5">
            {isVi
              ? 'Áp lực cung - cầu hậu Halving (450 BTC/ngày)'
              : 'Post-Halving Supply Crunch Dynamic (450 BTC/day issuance)'}
          </strong>
          <p className="text-[var(--text-secondary)]">
            {isVi
              ? 'Toàn bộ mạng lưới thợ đào chỉ tạo ra 450 BTC/ngày sau Halving tháng 4/2024. Khi dòng vốn Spot ETF hấp thụ vượt sản lượng khai thác, lượng BTC thanh khoản trên OTC và sàn giao dịch có xu hướng thu hẹp.'
              : 'Post-April 2024 Halving issuance sits at 450 BTC/day. When Spot ETF net demand persistently exceeds daily issuance, liquid OTC and exchange reserves compress structurally.'}
          </p>
        </div>
      </div>
    </section>
  );
};
