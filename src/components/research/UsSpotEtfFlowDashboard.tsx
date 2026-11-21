import React, { useEffect, useId, useMemo, useState } from 'react';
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
  Building2,
  TrendingUp,
  ShieldCheck,
  Zap,
  ArrowUpRight,
  ArrowDownRight,
  Scale,
  PieChart,
  RefreshCw,
} from 'lucide-react';

export const UsSpotEtfFlowDashboard: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const metrics = useUnifiedMetrics();
  const livePrice = metrics.livePrice;
  const fetchRealData = useTerminalStore((s) => s.fetchRealData);
  const isLoadingRealData = useTerminalStore((s) => s.isLoadingRealData);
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
  const activeLatestDateShort = liveEtf?.latestDateLabel
    ? liveEtf.latestDateLabel.slice(0, 5)
    : '18/11';
  const activeDayFlowM =
    isLiveEtf && liveEtf?.dayNetInflowMillionsUSD != null
      ? liveEtf.dayNetInflowMillionsUSD
      : ETF_AGGREGATE_SUMMARY.dayNetInflowMillionsUSD;
  const activeFlow30dB =
    isLiveEtf && liveEtf?.flow30dMillionsUSD != null
      ? Number((liveEtf.flow30dMillionsUSD / 1000).toFixed(2))
      : ETF_AGGREGATE_SUMMARY.flow30dBillionsUSD;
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
    if (isLiveEtf && liveEtf && liveEtf.recent20Sessions.length >= 5) {
      return liveEtf.recent20Sessions.map((r) => ({
        date: r.dateLabel,
        netFlowMillionsUSD: r.netFlowMillionsUSD,
        cumulativeMillionsUSD: 0,
        btcAbsorbed: r.btcAbsorbed,
        minerDailySupply: r.minerDailySupply,
      }));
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
      const mappedKnown = baseList.map((fund) => ({
        ...fund,
        flow24hMillionsUSD:
          liveEtf.perFundLatestMillionsUSD[fund.ticker] !== undefined
            ? liveEtf.perFundLatestMillionsUSD[fund.ticker]
            : 0,
        flow7dMillionsUSD:
          liveEtf.perFund7dMillionsUSD?.[fund.ticker] !== undefined
            ? liveEtf.perFund7dMillionsUSD[fund.ticker]
            : 0,
      }));
      const extraFunds: SpotEtfFundDetail[] = Object.entries(liveEtf.perFundLatestMillionsUSD)
        .filter(([ticker]) => !knownTickers.has(ticker))
        .map(([ticker, flow24h]) => ({
          ticker,
          name: `${ticker} Spot Bitcoin ETF`,
          issuer: ticker,
          btcHoldings: 0,
          aumMillionsUSD: 0,
          flow24hMillionsUSD: flow24h ?? 0,
          flow7dMillionsUSD: liveEtf.perFund7dMillionsUSD?.[ticker] ?? 0,
          expenseRatio: 0.25,
          custodian: 'Farside Live',
          sharePct: 0,
        }));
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

  const maxFlow = Math.max(
    ...activeDailyFlows.map((f) => Math.abs(f.netFlowMillionsUSD)),
    400
  );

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
                ? 'Theo dõi 11 quỹ ETF Phố Wall, lượng BTC bảo chứng thực tế và bội số hấp thụ thợ đào.'
                : 'Track 11 Wall Street Spot ETFs, verifiable custodian reserves, and miner supply absorption.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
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
              {isVi ? 'Lũy kế 30D:' : '30D Net:'} {activeFlow30dB >= 0 ? '+' : '-'}${Math.abs(activeFlow30dB).toFixed(2)}B · {activeLatestDateShort}: {activeDayFlowM >= 0 ? '+' : '-'}${Math.abs(activeDayFlowM).toFixed(1)}M
            </span>
          </div>
        </div>
      </div>

      {/* Data Provenance Transparency Notice */}
      <div className={`mt-3.5 p-3 rounded-xl border flex items-start gap-2.5 text-xs text-[var(--text-secondary)] ${
        isLiveEtf
          ? 'bg-emerald-500/10 border-emerald-500/25'
          : 'bg-amber-500/10 border-amber-500/25'
      }`}>
        <ShieldCheck
          className={`w-4 h-4 shrink-0 mt-0.5 ${
            isLiveEtf ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
          }`}
          aria-hidden="true"
        />
        <div className="leading-relaxed">
          <span className={`font-semibold font-mono ${
            isLiveEtf ? 'text-emerald-800 dark:text-emerald-300' : 'text-amber-800 dark:text-amber-300'
          }`}>
            {isLiveEtf && liveEtf
              ? `[Auto-Live ETF Pipeline • ${liveEtf.source === 'bitbo_etf_live' ? 'Bitbo / Farside' : 'BGeometrics'} · ${liveEtf.latestDateLabel}]: `
              : `[Snapshot Benchmark • ${ETF_PROVENANCE_TAG.lastUpdated}]: `}
          </span>
          <span>
            {isLiveEtf && liveEtf
              ? isVi
                ? `Dòng tiền 20 phiên gần nhất và từng quỹ ETF được đồng bộ tự động qua Cloudflare Edge + D1 (${ETF_AGGREGATE_SUMMARY.totalBtcHeld.toLocaleString()} BTC lưu ký tổng; AUM tính theo giá live BTC SSOT).`
                : `Trailing 20-session and per-fund ETF flows stream automatically via Cloudflare Edge + D1 (${ETF_AGGREGATE_SUMMARY.totalBtcHeld.toLocaleString()} BTC custody baseline; live AUM marked to SSOT BTC spot).`
              : isVi
                ? `Bảng hiển thị dữ liệu khảo sát chuẩn Farside & Arkham (${ETF_AGGREGATE_SUMMARY.totalBtcHeld.toLocaleString()} BTC trên 11 quỹ US Spot ETF; AUM tính theo giá live BTC SSOT).`
                : `Displays benchmark custody snapshot (${ETF_AGGREGATE_SUMMARY.totalBtcHeld.toLocaleString()} BTC across all 11 US Spot ETFs; live AUM marked to current SSOT BTC price).`}
          </span>
        </div>
      </div>

      {/* 4 High-Level Summary Stat Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 my-5">
        <div className="p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] space-y-1">
          <span className="text-[11px] font-medium text-[var(--text-muted)] flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#7C3AED] dark:text-[#C4B5FD]" aria-hidden="true" />
            {isVi ? 'Tổng BTC các quỹ nắm giữ' : 'Total BTC In ETF Reserves'}
          </span>
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl sm:text-2xl font-bold font-mono tracking-tight text-[var(--text-primary)] tabular-nums">
              {ETF_AGGREGATE_SUMMARY.totalBtcHeld.toLocaleString()}
            </span>
            <span className="text-xs text-amber-700 dark:text-amber-300 font-mono">BTC</span>
          </div>
          <span className="text-[10px] text-[#7C3AED] dark:text-[#C4B5FD] font-mono font-medium block">
            {ETF_AGGREGATE_SUMMARY.pctOfCirculating}%{' '}
            {isVi ? 'Tổng cung lưu hành' : 'of circulating supply'}
          </span>
        </div>

        <div className="p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] space-y-1">
          <span className="text-[11px] font-medium text-[var(--text-muted)] flex items-center gap-1.5">
            <TrendingUp className="w-3.5 h-3.5 text-[#7C3AED] dark:text-[#C4B5FD]" aria-hidden="true" />
            {isVi ? 'Tổng AUM (Giá Live)' : 'Total ETF AUM (Live)'}
          </span>
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl sm:text-2xl font-bold font-mono tracking-tight text-[#7C3AED] dark:text-[#C4B5FD] tabular-nums">
              ${dynamicTotalAumB}B
            </span>
            <span className="text-xs text-[var(--text-muted)] font-mono">USD</span>
          </div>
          <span className="text-[10px] text-[var(--text-secondary)] font-mono font-medium block">
            {isVi ? 'Vốn ròng lũy kế:' : 'Cum. Inflow:'} +$
            {ETF_AGGREGATE_SUMMARY.cumulativeInflowsBillionsUSD}B
          </span>
        </div>

        <div className="p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] space-y-1">
          <span className="text-[11px] font-medium text-[var(--text-muted)] flex items-center gap-1.5">
            <Zap
              className={`w-3.5 h-3.5 ${
                dynamicAbsorptionMultiple >= 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
              aria-hidden="true"
            />
            {isVi ? `Bội số hấp thụ thợ đào (${activeLatestDateShort})` : `Miner Supply Absorption (${activeLatestDateShort})`}
          </span>
          <div className="flex items-baseline gap-1.5">
            <span
              className={`text-xl sm:text-2xl font-bold font-mono tracking-tight tabular-nums ${
                dynamicAbsorptionMultiple >= 0
                  ? 'text-amber-700 dark:text-amber-300'
                  : 'text-rose-700 dark:text-rose-300'
              }`}
            >
              {dynamicAbsorptionMultiple >= 0 ? `${dynamicAbsorptionMultiple}x` : `${dynamicAbsorptionMultiple}x`}
            </span>
          </div>
          <span
            className={`text-[10px] font-mono font-medium block ${
              dynamicAbsorptionMultiple >= 0
                ? 'text-amber-700 dark:text-amber-300'
                : 'text-rose-700 dark:text-rose-300'
            }`}
          >
            {dynamicBtcAbsorbed >= 0 ? '+' : ''}
            {dynamicBtcAbsorbed.toLocaleString()} BTC vs 450/day
          </span>
        </div>

        <div className="p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] space-y-1">
          <span className="text-[11px] font-medium text-[var(--text-muted)] flex items-center gap-1.5">
            <PieChart className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            {isVi ? 'Thị phần BlackRock (IBIT)' : 'BlackRock IBIT Share'}
          </span>
          <div className="text-xl sm:text-2xl font-bold font-mono tracking-tight text-emerald-700 dark:text-emerald-300 tabular-nums">
            {ETF_AGGREGATE_SUMMARY.blackRockDominationPct}%
          </div>
          <span className="text-[10px] text-emerald-700 dark:text-emerald-300 font-mono font-medium block">
            {isVi ? 'Quỹ ETF dẫn đầu thanh khoản' : 'Primary institutional liquidity'}
          </span>
        </div>
      </div>

      {/* 20-Day Daily Net Flows Bar Chart */}
      <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-4 sm:p-5 mb-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
          <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)] flex items-center gap-1.5">
            <Scale className="w-3.5 h-3.5 text-[#7C3AED] dark:text-[#C4B5FD]" aria-hidden="true" />
            {isVi
              ? 'Dòng tiền mua/bán ròng hàng ngày ($ Triệu USD)'
              : 'Daily Net Inflow / Outflow ($M USD)'}
          </span>
          <div className="flex items-center gap-4 text-xs font-mono">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" aria-hidden="true" />
              <span className="text-[var(--text-secondary)] text-[11px]">
                {isVi ? 'Mua ròng' : 'Net Inflow'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" aria-hidden="true" />
              <span className="text-[var(--text-secondary)] text-[11px]">
                {isVi ? 'Bán ròng' : 'Net Outflow'}
              </span>
            </div>
          </div>
        </div>

        <p className="sm:hidden text-[10px] font-mono text-[var(--text-muted)] text-right mb-1.5">
          ↔ {isVi ? 'Vuốt ngang để xem 20 phiên' : 'Swipe horizontally for all 20 sessions'}
        </p>

        <div className="w-full overflow-x-auto pb-1">
          <div className="flex items-end justify-between gap-1.5 sm:gap-2 h-44 pt-4 px-2 min-w-[540px]">
            {activeDailyFlows.map((item, idx) => {
              const isInflow = item.netFlowMillionsUSD >= 0;
              const barHeightPct = Math.max(
                8,
                Math.min(100, (Math.abs(item.netFlowMillionsUSD) / maxFlow) * 100)
              );

              return (
                <div
                  key={idx}
                  className="flex-1 flex flex-col items-center justify-end h-full group relative"
                >
                  <div className="opacity-0 group-hover:opacity-100 transition-opacity absolute -top-12 z-20 pointer-events-none whitespace-nowrap bg-[var(--bg-surface)] border border-[var(--border-card)] px-2.5 py-1 rounded-lg text-[10px] font-mono shadow-md text-center">
                    <div className="text-[var(--text-secondary)]">{item.date}</div>
                    <div
                      className={
                        isInflow
                          ? 'text-emerald-700 dark:text-emerald-300 font-bold'
                          : 'text-rose-700 dark:text-rose-300 font-bold'
                      }
                    >
                      {isInflow
                        ? `+$${item.netFlowMillionsUSD}M`
                        : `-$${Math.abs(item.netFlowMillionsUSD)}M`}
                    </div>
                  </div>

                  <div
                    style={{ height: `${barHeightPct}%` }}
                    className={`w-full max-w-[20px] rounded-t-sm transition-all duration-200 group-hover:brightness-110 ${
                      isInflow
                        ? 'bg-gradient-to-t from-emerald-600 to-emerald-400'
                        : 'bg-gradient-to-t from-rose-600 to-rose-400'
                    }`}
                  />

                  <span className="text-[9px] font-mono text-[var(--text-muted)] mt-2 truncate w-full text-center group-hover:text-[var(--text-primary)]">
                    {item.date}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 11 Spot ETFs Responsive Table */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)] flex items-center gap-2">
            <PieChart className="w-4 h-4 text-[#7C3AED] dark:text-[#C4B5FD]" aria-hidden="true" />
            <span>
              {isVi
                ? 'Bảng chi tiết 11 quỹ US Spot ETF'
                : '11 US Spot ETFs Reserves Breakdown'}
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
                const fundAumM = Math.round((fund.btcHoldings * livePrice) / 1e6);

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
                        <span className="text-[10px] font-normal text-[var(--text-muted)]">
                          ({fund.sharePct}%)
                        </span>
                      </span>
                    </th>

                    <td data-label={isVi ? 'Nhà phát hành' : 'Issuer'} className="py-2.5 px-3 font-sans">
                      <span className="font-medium text-[var(--text-primary)]">{fund.issuer}</span>
                      <span className="block text-[10px] text-[var(--text-muted)] truncate max-w-[140px]">
                        {fund.name}
                      </span>
                    </td>

                    <td
                      data-label={isVi ? 'BTC nắm giữ' : 'BTC Held'}
                      className="py-2.5 px-3 text-right font-bold text-amber-700 dark:text-amber-300 tabular-nums"
                    >
                      {fund.btcHoldings.toLocaleString()} BTC
                    </td>

                    <td
                      data-label="AUM ($M)"
                      className="py-2.5 px-3 text-right text-[var(--text-primary)] font-semibold tabular-nums"
                    >
                      ${fundAumM.toLocaleString()}M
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
                            ? `+$${fund.flow24hMillionsUSD}M`
                            : `-$${Math.abs(fund.flow24hMillionsUSD)}M`}
                        </span>
                      ) : (
                        <span
                          className="text-[10.5px] font-sans text-[var(--text-muted)]"
                          title={
                            isVi
                              ? 'Nguồn Tier 2 chỉ cung cấp tổng dòng tiền 11 quỹ; cột từng quỹ tạm ẩn để tránh lệch số liệu'
                              : 'Aggregate-only live feed active; per-fund breakdown omitted to prevent stale mismatches'
                          }
                        >
                          — ({isVi ? 'Chỉ tổng' : 'Agg only'})
                        </span>
                      )}
                    </td>

                    <td
                      data-label="Fee (%)"
                      className="py-2.5 px-3 text-right text-[var(--text-secondary)] tabular-nums"
                    >
                      {fund.expenseRatio.toFixed(2)}%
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
                  {isVi ? 'Tổng 11 Quỹ ETF' : 'Total 11 ETFs'}
                </td>
                <td data-label={isVi ? 'Thị trường' : 'Region'} className="py-2.5 px-3 font-sans text-[var(--text-muted)] text-[11px]">
                  US Wall Street
                </td>
                <td
                  data-label={isVi ? 'Tổng BTC' : 'Total BTC'}
                  className="py-2.5 px-3 text-right text-amber-700 dark:text-amber-300 tabular-nums"
                >
                  {ETF_AGGREGATE_SUMMARY.totalBtcHeld.toLocaleString()} BTC
                </td>
                <td
                  data-label="Total AUM"
                  className="py-2.5 px-3 text-right text-[#7C3AED] dark:text-[#C4B5FD] tabular-nums"
                >
                  ${(dynamicTotalAumB * 1000).toLocaleString()}M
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
