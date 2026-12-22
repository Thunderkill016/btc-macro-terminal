import { useSourceSummary } from '../../shared/ui/SourceSummary';
import React, { useId, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  HardDrive,
  Key,
  Lock,
  PlusCircle,
  RefreshCw,
  Share2,
  Shield,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  buildPortfolioUtf8Csv,
  compareUserPortfolioVsVnBenchmarks,
  computeVietnamAssetsInBtc,
  parsePortfolioCsvImport,
} from '../../domain/quant/vietnamWealthMetrics';
import { useTerminalStore } from '../../store/useTerminalStore';
import { selectUnifiedMetrics } from '../../lib/metricsSelector';
import {
  buildUnifiedExitPlan,
  ExitPresetType,
  filterPortfolioTransactions,
  reconcileCombinedPortfolioPosition,
  resolveSsotVndRate,
  StorageFilterType,
} from '../../domain/quant/portfolioMacroViewModel';
import {
  computeMultiAssetVnRebalancePlan,
  type VnRiskProfile,
} from '../../domain/quant/multiAssetVnAllocator';
import { describeMempoolPlain } from '../../lib/plainQuantCopy';
import {
  MetricKpiCard,
  PlainGuideBanner,
  SectionCard,
  TrafficLightBadge,
} from '../../shared/ui/InstitutionalPrimitives';

export const PortfolioCustodyPage: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const currency = useTerminalStore((s) => s.currency);
  const ticker = useTerminalStore((s) => s.ticker);
  const realCyclePoints = useTerminalStore((s) => s.realCyclePoints);
  const liveCoinMetrics = useTerminalStore((s) => s.liveCoinMetrics);
  const confluenceResult = useTerminalStore((s) => s.confluenceResult);
  const realFutures = useTerminalStore((s) => s.realFutures);
  const derivatives = useTerminalStore((s) => s.derivatives);
  const macro = useTerminalStore((s) => s.macro);
  const quantMaster = useTerminalStore((s) => s.quantMaster);
  const deribitOptions = useTerminalStore((s) => s.deribitOptions);
  const modernForecastSuite = useTerminalStore((s) => s.modernForecastSuite);
  const mempool = useTerminalStore((s) => s.mempool);

  const transactions = useTerminalStore((s) => s.transactions);
  const portfolioSummary = useTerminalStore((s) => s.portfolioSummary);
  const watchOnlyWallets = useTerminalStore((s) => s.watchOnlyWallets);
  const isWatchWalletsRefreshing = useTerminalStore((s) => s.isWatchWalletsRefreshing);
  const addWatchOnlyWallet = useTerminalStore((s) => s.addWatchOnlyWallet);
  const removeWatchOnlyWallet = useTerminalStore((s) => s.removeWatchOnlyWallet);
  const refreshWatchOnlyWallets = useTerminalStore((s) => s.refreshWatchOnlyWallets);
  const binancePortfolio = useTerminalStore((s) => s.binancePortfolio);
  const isBinanceSyncing = useTerminalStore((s) => s.isBinanceSyncing);
  const isVaultLocked = useTerminalStore((s) => s.isVaultLocked);
  const vaultMeta = useTerminalStore((s) => s.vaultMeta);
  const lockVaultNow = useTerminalStore((s) => s.lockVaultNow);
  const manualDryPowderUsd = useTerminalStore((s) => s.manualDryPowderUsd);
  const setAddTransactionModalOpen = useTerminalStore((s) => s.setAddTransactionModalOpen);
  const setBinanceModalOpen = useTerminalStore((s) => s.setBinanceModalOpen);
  const setSelfCustodyModalOpen = useTerminalStore((s) => s.setSelfCustodyModalOpen);
  const setShareCardModalOpen = useTerminalStore((s) => s.setShareCardModalOpen);
  const addTransaction = useTerminalStore((s) => s.addTransaction);
  const deleteTransaction = useTerminalStore((s) => s.deleteTransaction);
  const fetchBinancePortfolio = useTerminalStore((s) => s.fetchBinancePortfolio);

  const XPUB_STORAGE_KEY = 'btc_terminal_xpub_vaults_v1';
  interface LocalXpubVaultEntry {
    id: string;
    label: string;
    kind: string;
    maskedKey: string;
    addedAt: number;
  }
  const [xpubVaults, setXpubVaults] = useState<LocalXpubVaultEntry[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem(XPUB_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [customVnAssetTrieuVnd, setCustomVnAssetTrieuVnd] = useState<number>(500);
  const [csvImportMsg, setCsvImportMsg] = useState<string | null>(null);

  const isVi = locale === 'vi';
  const walletFormId = useId();
  const [custodyFilter, setCustodyFilter] = useState<StorageFilterType>('all');
  const [exitPreset, setExitPreset] = useState<ExitPresetType>('my_portfolio');
  const [vnRiskProfile, setVnRiskProfile] = useState<VnRiskProfile>('balanced');
  const [sjcGoldInputUsd, setSjcGoldInputUsd] = useState<number>(3000);
  const [vndSavingsInputUsd, setVndSavingsInputUsd] = useState<number>(4000);
  const [walletLabelInput, setWalletLabelInput] = useState('');
  const [walletAddressInput, setWalletAddressInput] = useState('');
  const [addressTouched, setAddressTouched] = useState(false);
  const [walletSubmitting, setWalletSubmitting] = useState(false);
  const [walletServerError, setWalletServerError] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  const BTC_MAINNET_PATTERN =
    '^(bc1q[ac-hj-np-z02-9]{38,58}|bc1p[ac-hj-np-z02-9]{58}|1[1-9A-HJ-NP-Za-km-z]{25,34}|3[1-9A-HJ-NP-Za-km-z]{25,34}|(xpub|ypub|zpub|tpub)[1-9A-HJ-NP-Za-km-z]{90,120})$';
  const btcAddressRegex = useMemo(
    () => /^(bc1q[ac-hj-np-z02-9]{38,58}|bc1p[ac-hj-np-z02-9]{58}|1[1-9A-HJ-NP-Za-km-z]{25,34}|3[1-9A-HJ-NP-Za-km-z]{25,34})$/,
    []
  );
  const xpubRegex = useMemo(() => /^(xpub|ypub|zpub|tpub)[1-9A-HJ-NP-Za-km-z]{90,120}$/, []);

  const trimmedAddr = walletAddressInput.trim();
  const isXpubAttempt = xpubRegex.test(trimmedAddr);
  const isValidBtcAddr = btcAddressRegex.test(trimmedAddr.startsWith('BC1') ? trimmedAddr.toLowerCase() : trimmedAddr);
  const showAddressClientError = addressTouched && !isValidBtcAddr && !isXpubAttempt;

  const watchOnlyTotalBtc = useMemo(
    () =>
      watchOnlyWallets.reduce((sum, w) => sum + (w.stats?.totalBtc || 0), 0),
    [watchOnlyWallets]
  );
  const watchOnlyTotalUtxos = useMemo(
    () => watchOnlyWallets.reduce((sum, w) => sum + (w.stats?.utxoCount || 0), 0),
    [watchOnlyWallets]
  );

  const handleAddWatchWallet = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setAddressTouched(true);
    setWalletServerError(null);

    if (isXpubAttempt) {
      const kind = trimmedAddr.slice(0, 4).toUpperCase();
      const entry: LocalXpubVaultEntry = {
        id: `xpub-${Date.now()}`,
        label: walletLabelInput.trim() || `${kind} Cold Descriptor`,
        kind,
        maskedKey: `${trimmedAddr.slice(0, 10)}…${trimmedAddr.slice(-8)}`,
        addedAt: Date.now(),
      };
      const next = [entry, ...xpubVaults];
      setXpubVaults(next);
      try {
        window.localStorage.setItem(XPUB_STORAGE_KEY, JSON.stringify(next));
      } catch {}
      setWalletLabelInput('');
      setWalletAddressInput('');
      setAddressTouched(false);
      setLiveAnnouncement(
        isVi
          ? `Đã lưu khóa mở rộng ${kind} chỉ đọc cục bộ trên trình duyệt (tuyệt đối không gửi ra máy chủ).`
          : `Saved read-only ${kind} descriptor locally in browser (never transmitted externally).`
      );
      return;
    }

    if (!isValidBtcAddr) {
      const msg = isVi
        ? 'Vui lòng nhập địa chỉ Bitcoin Mainnet hợp lệ bắt đầu bằng bc1q, bc1p, 1 hoặc 3.'
        : 'Enter a valid Bitcoin mainnet address starting with bc1q, bc1p, 1, or 3.';
      setLiveAnnouncement(msg);
      return;
    }

    setWalletSubmitting(true);
    const res = await addWatchOnlyWallet(walletLabelInput, trimmedAddr);
    setWalletSubmitting(false);
    if (res.success) {
      setWalletLabelInput('');
      setWalletAddressInput('');
      setAddressTouched(false);
      setWalletServerError(null);
      setLiveAnnouncement(
        isVi ? 'Đã thêm ví lạnh Watch-Only thành công.' : 'Watch-only cold wallet added.'
      );
    } else {
      const errMsg = res.error || 'Failed to add watch-only address';
      setWalletServerError(errMsg);
      setLiveAnnouncement(errMsg);
    }
  };

  const unified = useMemo(
    () =>
      selectUnifiedMetrics({
        ticker,
        realCyclePoints,
        liveCoinMetrics,
        confluenceResult,
        realFutures,
        derivatives,
        macro,
        quantMaster,
        deribitOptions,
        modernForecastSuite,
      }),
    [
      ticker,
      realCyclePoints,
      liveCoinMetrics,
      confluenceResult,
      realFutures,
      derivatives,
      macro,
      quantMaster,
      deribitOptions,
      modernForecastSuite,
    ]
  );

  const livePrice = unified.livePrice;
  const p2pRate = resolveSsotVndRate(unified.p2pRate);

  const combined = useMemo(
    () =>
      reconcileCombinedPortfolioPosition({
        binancePortfolio,
        manualSummary: portfolioSummary,
        transactions,
        manualDryPowderUsd,
      }),
    [binancePortfolio, portfolioSummary, transactions, manualDryPowderUsd]
  );

  const totalBtc = combined.totalBtc;
  const avgCostUsd = combined.avgBuyPriceUsd;
  const currentValUsd = totalBtc * livePrice;
  const sources = useSourceSummary(isVi);
  const knownBasis = !combined.unpricedBtc && totalBtc > 0 && combined.avgBuyPriceUsd > 0 && combined.totalInvestedUsd > 0;
  const priced = knownBasis && sources.spot.price != null && sources.spot.price === livePrice;
  const investedUsd = combined.totalInvestedUsd;
  const pnlUsd = currentValUsd - investedUsd;
  const pnlPct = investedUsd > 0 ? (pnlUsd / investedUsd) * 100 : 0;

  const exitPlan = useMemo(
    () =>
      buildUnifiedExitPlan({
        realTotalBtc: totalBtc,
        realAvgBuyPriceUsd: priced ? avgCostUsd : 0,
        livePriceUsd: livePrice,
        realizedPriceUsd: unified.realizedPrice,
        ssotP2pRate: p2pRate,
        preset: exitPreset,
        filter: 'all',
      }),
    [totalBtc, avgCostUsd, priced, livePrice, unified.realizedPrice, p2pRate, exitPreset]
  );

  const filteredTxs = useMemo(
    () => filterPortfolioTransactions(transactions, custodyFilter),
    [transactions, custodyFilter]
  );

  const feeSat = mempool?.halfHourFee ?? 2;
  const estTxUsd = ((feeSat * 140) / 1e8) * livePrice;
  const estTxVnd = Math.round(estTxUsd * p2pRate);

  const fmtMoney = (usd: number) =>
    currency === 'VND'
      ? `${Math.round(usd * p2pRate).toLocaleString('vi-VN')} ₫`
      : `$${Math.round(usd).toLocaleString('en-US')}`;

  const vnMultiAssetPlan = useMemo(
    () =>
      computeMultiAssetVnRebalancePlan({
        mvrvRatio: unified.mvrv,
        riskProfile: vnRiskProfile,
        holdingsUsd: {
          btcUsd: currentValUsd,
          sjcGoldUsd: sjcGoldInputUsd,
          vndSavingsUsd: vndSavingsInputUsd,
          usdDryPowderUsd: combined.dryPowderUsd,
        },
        p2pUsdtVndRate: p2pRate,
      }),
    [
      unified.mvrv,
      vnRiskProfile,
      currentValUsd,
      livePrice,
      sjcGoldInputUsd,
      vndSavingsInputUsd,
      combined.dryPowderUsd,
      p2pRate,
    ]
  );

  const vnBenchmarkComparison = useMemo(
    () =>
      compareUserPortfolioVsVnBenchmarks({
        transactions,
        liveSpotUsd: livePrice,
        p2pUsdtVnd: p2pRate,
      }),
    [transactions, livePrice, p2pRate]
  );

  const vnAssetsInBtc = useMemo(
    () =>
      computeVietnamAssetsInBtc({
        liveSpotUsd: livePrice,
        p2pUsdtVnd: p2pRate,
        customAssetVnd: customVnAssetTrieuVnd * 1_000_000,
      }),
    [livePrice, p2pRate, customVnAssetTrieuVnd]
  );

  const handleImportCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const rows = parsePortfolioCsvImport(text);
      for (const r of rows) {
        addTransaction(r);
      }
      setCsvImportMsg(
        isVi
          ? `Đã nhập ${rows.length} giao dịch từ CSV vào sổ cục bộ.`
          : `Imported ${rows.length} rows from CSV.`
      );
    } catch {
      setCsvImportMsg(isVi ? 'Không đọc được tệp CSV.' : 'Failed to read CSV file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleExportUtf8Csv = () => {
    const csv = buildPortfolioUtf8Csv(transactions, livePrice, p2pRate);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `btc-quant-portfolio-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6" data-testid="portfolio-custody-page">
      <div className="audit-note" data-testid="portfolio-basis">
        <strong>{combined.hasBinanceData ? (isVi ? 'Số dư sàn và sổ ví lạnh' : 'Exchange and cold wallet ledger') : (isVi ? 'Sổ giao dịch nhập tay' : 'Manual transaction ledger')}</strong>
        <p>{isVi ? 'Ví theo dõi hiển thị riêng. Các bảng kế hoạch chỉ mô phỏng, không gửi lệnh. P/L chưa trừ phí thoát vị thế, thuế hay trượt giá.' : 'Watch-only balances are separate. Scenarios never submit orders. P/L excludes exit fees, taxes and slippage.'}</p>
        {combined.unpricedBtc > 0 && <p>{isVi ? 'Đã biết giá vốn' : 'Known basis'} · {(totalBtc - combined.unpricedBtc).toFixed(8)} BTC
          {' · '}{isVi ? 'Thiếu giá vốn' : 'Missing basis'} · {combined.unpricedBtc.toFixed(8)} BTC</p>}
        {!priced && (
          <span>
            {totalBtc <= 0
              ? isVi ? 'Chưa có giao dịch để tính P/L.' : 'No transactions recorded yet for P/L.'
              : isVi ? 'Chưa đủ giá vốn hoặc báo giá hợp lệ để tính P/L.' : 'Missing cost basis or valid quote for P/L.'}
          </span>
        )}
        {priced && !sources.spot.fresh && (
          <span className="text-[#B45309] dark:text-amber-300">
            {isVi ? `P/L tạm tính theo ${sources.spot.source}.` : `P/L estimated using ${sources.spot.source}.`}
          </span>
        )}
      </div>
      <PlainGuideBanner
        title={isVi ? 'Quản Lý Giá Vốn, Kế Hoạch Chốt Lời & Rút Ví Lạnh' : 'Cost-Basis Ledger, 5-Tier Exit Plan & Cold Storage'}
        description={
          isVi
            ? 'Ghi lại các lần mua, nhập CSV/XPUB chỉ đọc cục bộ hoặc kết nối Binance Read-Only để so sánh danh mục với Vàng SJC, Tiết kiệm VND và xuất thẻ Alpha PNG.'
            : 'Track weighted-average cost basis, import CSV or local read-only xpub, compare vs SJC Gold & VND savings, and export Alpha PNG cards.'
        }
        action={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setAddTransactionModalOpen(true)}
              className="px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>{isVi ? 'Thêm giao dịch' : 'Add Transaction'}</span>
            </button>
            <label className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-card)] hover:border-[#2563EB]/40 text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5 text-[#16865C]" />
              <span>{isVi ? 'Nhập CSV' : 'Import CSV'}</span>
              <input type="file" accept=".csv,text/csv" onChange={handleImportCsv} className="sr-only" />
            </label>
            <button
              type="button"
              onClick={handleExportUtf8Csv}
              className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-card)] hover:border-[#2563EB]/40 text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#2563EB]" />
              <span>{isVi ? 'Tải CSV' : 'Export CSV'}</span>
            </button>
            <button
              type="button"
              data-testid="portfolio-share-alpha-btn"
              onClick={() => setShareCardModalOpen(true)}
              className="px-2.5 py-1.5 rounded-lg bg-[#7C3AED]/10 border border-[#7C3AED]/30 hover:bg-[#7C3AED]/15 text-xs font-bold text-[#7C3AED] dark:text-[#C4B5FD] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>{isVi ? 'Thẻ Alpha PNG' : 'Alpha PNG'}</span>
            </button>
            <button
              type="button"
              onClick={() => setBinanceModalOpen(true)}
              className="px-3 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-card)] hover:border-[#2563EB]/40 text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Key className="w-3.5 h-3.5 text-[#D97706]" />
              <span>{isVi ? 'Đồng bộ Binance' : 'Binance Sync'}</span>
            </button>
          </div>
        }
      />

      {csvImportMsg && (
        <div className="rounded-lg border border-[#16865C]/30 bg-[#16865C]/10 px-4 py-2 text-xs font-semibold text-[#16865C] dark:text-emerald-300">
          {csvImportMsg}
        </div>
      )}

      {/* Row 1: 4 Portfolio KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricKpiCard
          label={isVi ? 'Tổng Bitcoin Đang Nắm Giữ' : 'Total Bitcoin Holdings'}
          value={`${totalBtc.toFixed(5)} BTC`}
          delta={`${combined.totalSats.toLocaleString('en-US')} sats`}
          tone="info"
          badgeText={
            combined.hasBinanceData
              ? isVi
                ? 'Binance + Ví lạnh'
                : 'Binance + Cold'
              : isVi
              ? 'Sổ ghi chép'
              : 'Manual Ledger'
          }
          plainExplanation={
            isVi
              ? `Quy đổi tham khảo: ${fmtMoney(currentValUsd)} (tỷ giá P2P ${p2pRate.toLocaleString('vi-VN')} ₫).`
              : `Current market value: ${fmtMoney(currentValUsd)} at reference price.`
          }
        />

        <MetricKpiCard
          label={isVi ? 'Giá Vốn Mua Trung Bình (WAC)' : 'Weighted Average Cost Basis'}
          value={knownBasis ? `$${Math.round(avgCostUsd).toLocaleString('en-US')}` : '—'}
          tone={priced && livePrice >= avgCostUsd ? 'positive' : 'neutral'}
          badgeText={
            !priced ? (isVi ? "Chưa xác nhận" : "Unconfirmed") : totalBtc <= 0
              ? isVi
                ? 'Chưa có lệnh'
                : 'No entries'
              : livePrice >= avgCostUsd
              ? isVi
                ? 'Giá vốn tốt'
                : 'In Profit'
              : isVi
              ? 'Đang tích lũy'
              : 'Accumulating'
          }
          plainExplanation={isVi
            ? 'Sổ ví lạnh cộng phí mua đã nhập vào giá vốn và giảm vốn theo tỷ lệ BTC đã bán. Không dùng giá hiện tại để lấp giá vốn thiếu.'
            : 'Cold wallet purchases include recorded buy fees. Sales reduce remaining basis proportionally. Missing basis stays blank.'}
        />

        <MetricKpiCard
          label={isVi ? 'Lãi / Lỗ Tạm Tính' : 'Unrealized PnL'}
          value={priced ? `${pnlUsd >= 0 ? '+' : ''}${fmtMoney(pnlUsd)}` : '—'}
          delta={priced ? `${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(2)}%` : '—'}
          tone={!priced ? 'neutral' : pnlUsd >= 0 ? 'positive' : 'negative'}
          badgeText={
            !priced ? (isVi ? "Chưa xác nhận" : "Unconfirmed") : totalBtc <= 0
              ? isVi
                ? 'Chưa có vị thế'
                : 'No Position'
              : pnlUsd >= 0
                ? isVi
                  ? 'Đang có lãi'
                  : 'Profit'
                : isVi
                  ? 'Tạm lỗ ngắn hạn'
                  : 'Drawdown'
          }
          plainExplanation={
            !priced ? (isVi ? "Chưa xác nhận" : "Unconfirmed") : totalBtc <= 0
              ? isVi
                ? 'Chưa ghi nhận giao dịch mua Spot nào. Hãy bấm "+ Thêm giao dịch" để theo dõi giá vốn và lãi/lỗ thực tế.'
                : 'No Spot purchases logged yet. Click "+ Add Transaction" to track your cost basis and live unrealized PnL.'
              : isVi
                ? `Tổng vốn đã giải ngân: ${fmtMoney(investedUsd)}. Mục tiêu nhân đôi (2× giá vốn): $${Math.round(avgCostUsd * 2).toLocaleString('en-US')}.`
                : `Total capital deployed: ${fmtMoney(investedUsd)}. 2× cost target: $${Math.round(avgCostUsd * 2).toLocaleString('en-US')}.`
          }
        />

        <MetricKpiCard
          label={isVi ? 'Tiền Mặt Dự Phòng (Dry Powder)' : 'Dry Powder USDT Reserve'}
          value={fmtMoney(combined.dryPowderUsd)}
          tone="positive"
          badgeText={isVi ? 'Sẵn sàng bắt đáy' : 'Ready Reserve'}
          plainExplanation={
            isVi
              ? `Khoản USDT dự trữ để giải ngân từng phần khi thị trường điều chỉnh về vùng Realized Price ($${Math.round(unified.realizedPrice).toLocaleString('en-US')}) hoặc đáy chu kỳ Power-Law ($${Math.round(unified.powerLawFloorSupport).toLocaleString('en-US')}).`
              : 'Liquid stablecoin reserve ready for high-confluence limit orders during market flushes.'
          }
        />
      </div>

      {/* Row 1.5: Personal Portfolio vs SJC Gold & VND Bank Savings + Vietnam Assets in BTC */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <SectionCard
          className="lg:col-span-6"
          title={
            <span data-testid="portfolio-vn-benchmark-card">
              {isVi
                ? 'Hiệu Suất Danh Mục Cá Nhân vs Vàng SJC & Gửi Tiết Kiệm VND'
                : 'Personal Portfolio vs SJC Gold & VND Bank Deposit'}
            </span>
          }
          subtitle={
            vnBenchmarkComparison.isSamplePreview
              ? isVi
                ? 'Đang minh họa theo 2 lệnh mẫu (thêm lệnh mua của bạn để đo hiệu suất thật).'
                : 'Sample preview shown until you log your own spot buy entries.'
              : isVi
              ? 'So sánh cùng dòng tiền giải ngân nếu đặt vào Vàng SJC hoặc gửi ngân hàng VND.'
              : 'Compares your exact cashflow timestamps if allocated into SJC Gold or VND bank deposits.'
          }
          action={
            <TrafficLightBadge tone={vnBenchmarkComparison.btcRoiPct >= 0 ? 'positive' : 'warning'}>
              BTC ROI: {vnBenchmarkComparison.btcRoiPct >= 0 ? '+' : ''}
              {vnBenchmarkComparison.btcRoiPct.toFixed(1)}%
            </TrafficLightBadge>
          }
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="rounded-xl border border-[#2563EB]/30 bg-[#2563EB]/[0.05] p-3 space-y-1">
              <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                {isVi ? 'Danh Mục Bitcoin Của Bạn' : 'Your BTC Portfolio'}
              </div>
              <div className="text-lg font-extrabold font-mono text-[var(--text-primary)] tabular-nums">
                {Math.round(vnBenchmarkComparison.currentBtcValueVnd / 1e6).toLocaleString('vi-VN')} tr ₫
              </div>
              <div className="font-mono text-[11px] text-[#2563EB] font-bold">
                {vnBenchmarkComparison.btcRoiPct >= 0 ? '+' : ''}
                {vnBenchmarkComparison.btcRoiPct.toFixed(1)}%
              </div>
            </div>

            <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.05] p-3 space-y-1">
              <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                {isVi ? 'Nếu Mua Vàng SJC Cùng Ngày' : 'If SJC Gold Same Dates'}
              </div>
              <div className="text-lg font-extrabold font-mono text-[var(--text-primary)] tabular-nums">
                {Math.round(vnBenchmarkComparison.simulatedGoldValueVnd / 1e6).toLocaleString('vi-VN')} tr ₫
              </div>
              <div className="font-mono text-[11px] font-bold">
                <span className="text-[#D97706]">+{vnBenchmarkComparison.goldRoiPct.toFixed(1)}%</span>{' '}
                <span
                  className={
                    vnBenchmarkComparison.alphaVsGoldPct >= 0
                      ? 'text-[#16865C] dark:text-emerald-400'
                      : 'text-[#DC5757] dark:text-rose-400'
                  }
                >
                  ({isVi ? 'Chênh' : 'Diff'}:{' '}
                  {vnBenchmarkComparison.alphaVsGoldPct >= 0 ? '+' : ''}
                  {vnBenchmarkComparison.alphaVsGoldPct.toFixed(1)}%)
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3 space-y-1">
              <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                {isVi ? 'Nếu Gửi Tiết Kiệm (6%/năm)' : 'If VND Bank Deposit (6%/y)'}
              </div>
              <div className="text-lg font-extrabold font-mono text-[var(--text-primary)] tabular-nums">
                {Math.round(vnBenchmarkComparison.simulatedBankValueVnd / 1e6).toLocaleString('vi-VN')} tr ₫
              </div>
              <div className="font-mono text-[11px] font-bold">
                <span className="text-[#16865C] dark:text-emerald-400">
                  +{vnBenchmarkComparison.bankRoiPct.toFixed(1)}%
                </span>{' '}
                <span
                  className={
                    vnBenchmarkComparison.alphaVsBankPct >= 0
                      ? 'text-[#16865C] dark:text-emerald-400'
                      : 'text-[#DC5757] dark:text-rose-400'
                  }
                >
                  ({isVi ? 'Chênh' : 'Diff'}:{' '}
                  {vnBenchmarkComparison.alphaVsBankPct >= 0 ? '+' : ''}
                  {vnBenchmarkComparison.alphaVsBankPct.toFixed(1)}%)
                </span>
              </div>
            </div>
          </div>
        </SectionCard>

        <SectionCard
          className="lg:col-span-6"
          title={
            <span data-testid="vietnam-assets-btc-card">
              {isVi ? 'Định Giá Tài Sản Việt Bằng Bitcoin (BTC & Sats)' : 'Vietnam Real Assets Priced in Bitcoin'}
            </span>
          }
          subtitle={
            isVi
              ? 'Quy đổi tức thời giá Vàng SJC, rổ VN-Index và bất động sản theo đơn vị BTC/Satoshis.'
              : 'Live purchasing power conversion of SJC gold, VN equities & city condos in BTC.'
          }
          action={
            <label className="inline-flex items-center gap-1.5 text-[11px] font-mono">
              <span className="text-[var(--text-muted)]">{isVi ? 'Thử (tr ₫):' : 'Custom (M):'}</span>
              <input
                type="number"
                min={1}
                max={1000000}
                value={customVnAssetTrieuVnd}
                onChange={(e) => setCustomVnAssetTrieuVnd(Math.max(1, Number(e.target.value) || 100))}
                className="w-20 px-2 py-0.5 rounded border border-[var(--border-card)] bg-[var(--bg-elevated)] text-right font-bold text-[var(--text-primary)]"
              />
            </label>
          }
        >
          <div className="divide-y divide-[var(--border-card)] text-xs">
            {vnAssetsInBtc.map((row) => (
              <div key={row.id} className="py-2 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-[var(--text-primary)]">
                    {isVi ? row.labelVi : row.labelEn}
                  </div>
                  <div className="text-[10.5px] text-[var(--text-muted)]">
                    {isVi ? row.provenanceNoteVi : row.provenanceNoteEn}
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className="font-extrabold text-[#2563EB] dark:text-blue-400">
                    {row.priceBtc.toFixed(4)} BTC
                  </div>
                  <div className="text-[10.5px] text-[var(--text-muted)]">
                    {(row.priceSats / 1e6).toFixed(2)}M sats
                  </div>
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      </div>

      {/* Row 2: 8-Col Left (Scale-Out Plan + Transaction Ledger) + 4-Col Sticky Right (Cold Wallet Guide) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-6">
          {/* 5-Tier Scale-Out Plan */}
          <SectionCard
            title={isVi ? 'Kế Hoạch Chốt Lời Chu Kỳ 5 Tầng (Giữ Lại 15% Ví Lạnh Dài Hạn)' : '5-Tier Cycle Scale-Out Plan (15% Permanent Cold Reserve)'}
            subtitle={
              isVi
                ? 'Không ai bán trúng đỉnh tuyệt đối. Chia 4 tầng bán dần khi định giá On-Chain (MVRV) nóng lên và giữ lại 15% cho chu kỳ sau.'
                : 'Sell incrementally across 4 MVRV valuation targets while retaining a 15% multi-cycle cold storage core.'
            }
            action={
              <div className="inline-flex rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-0.5 text-[11px]">
                <button
                  type="button"
                  aria-pressed={exitPreset === 'my_portfolio'}
                  onClick={() => setExitPreset('my_portfolio')}
                  className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                    exitPreset === 'my_portfolio'
                      ? 'bg-[#2563EB] text-white'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  {isVi ? 'Theo danh mục' : 'My Portfolio'}
                </button>
                <button
                  type="button"
                  aria-pressed={exitPreset === 'demo_100m'}
                  onClick={() => setExitPreset('demo_100m')}
                  className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                    exitPreset === 'demo_100m'
                      ? 'bg-[#2563EB] text-white'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  {isVi ? 'Mô phỏng 100tr ₫' : 'Demo 100M VND'}
                </button>
              </div>
            }
          >
            <div className="audit-note mb-3" data-testid="exit-assumptions" role="status">
              {exitPreset === 'demo_100m' ? 'Demo · 100.000.000 ₫ · 80.000 USD/BTC' :
                isVi ? 'Mô phỏng theo số dư trong sổ' : 'Simulated ledger balance'}
              {' · '}{p2pRate.toLocaleString('vi-VN')} ₫/USD · {isVi ? 'trước phí và trượt giá' : 'before fees and slippage'}
            </div>
            <div
              tabIndex={0}
              role="region"
              aria-label={isVi ? 'Bảng kế hoạch chốt lời 5 tầng' : '5-tier scale-out plan'}
              className="quant-table-wrapper"
            >
              <table className="text-xs text-left">
                <thead>
                  <tr className="border-b border-[var(--border-card)] text-[11px] font-bold text-[var(--text-muted)]">
                    <th className="py-2.5 px-3">{isVi ? 'Tầng chốt lời' : 'Tier'}</th>
                    <th className="py-2.5 px-3 text-right">{isVi ? 'Tỷ trọng' : 'Allocation'}</th>
                    <th className="py-2.5 px-3 text-right">{isVi ? 'Giá kích hoạt' : 'Target Price'}</th>
                    <th className="py-2.5 px-3 text-right">{isVi ? 'Lượng BTC' : 'BTC Amount'}</th>
                    <th className="py-2.5 px-3 text-right">{isVi ? 'Thu về dự kiến' : 'Est. Proceeds'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-card)]">
                  {!exitPlan.allRungs.length && <tr><td colSpan={5} className="p-3">
                    {isVi ? 'Chưa đủ số dư, giá vốn hoặc giá mới để mô phỏng theo sổ.' : 'Missing balance, cost basis or fresh price.'}
                  </td></tr>}
                  {exitPlan.allRungs.map((rung) => (
                    <tr key={rung.id} className="hover:bg-[var(--bg-elevated)]/60">
                      <th className="py-2.5 px-3 font-semibold text-[var(--text-primary)]">
                        <div>{isVi ? rung.titleVi : rung.titleEn}</div>
                        <div className="text-[10.5px] font-normal text-[var(--text-muted)]">
                          {isVi ? rung.triggerLabelVi : rung.triggerLabelEn}
                        </div>
                      </th>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-[#2563EB] tabular-nums">
                        {rung.allocationPct}%
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-[var(--text-primary)] tabular-nums">
                        {rung.targetPriceUsd
                          ? `$${Math.round(rung.targetPriceUsd).toLocaleString('en-US')}`
                          : isVi
                          ? 'Giữ dài hạn'
                          : 'Hold Forever'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-[var(--text-secondary)] tabular-nums">
                        {rung.btcAmount.toFixed(5)} BTC
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-[#16865C] tabular-nums">
                        {rung.kind === 'hold'
                          ? isVi
                            ? 'Ví lạnh (Cold)'
                            : 'Cold Reserve'
                          : fmtMoney(rung.cashOutUsd)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>

          {/* Multi-Asset Vietnam Portfolio Allocation & Counter-Cyclical Rebalancer */}
          <SectionCard
            title={
              isVi
                ? 'Phân Bổ Đa Tài Sản Việt Nam (BTC Spot · Vàng SJC · Tiết Kiệm VND · USD)'
                : 'Vietnam Multi-Asset Counter-Cyclical Rebalancer (BTC · SJC Gold · VND · USD)'
            }
            subtitle={
              isVi
                ? `Mô phỏng, không cộng ví theo dõi. ${vnMultiAssetPlan.regimeLabelVi} — ${vnMultiAssetPlan.rationaleVi}`
                : `Scenario excluding watch-only wallets. ${vnMultiAssetPlan.regimeLabelEn} — ${vnMultiAssetPlan.rationaleEn}`
            }
            action={
              <div className="inline-flex rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-0.5 text-[11px]">
                {(
                  [
                    { id: 'conservative', vi: 'Thận trọng', en: 'Conservative' },
                    { id: 'balanced', vi: 'Cân bằng', en: 'Balanced' },
                    { id: 'growth', vi: 'Tăng trưởng', en: 'Growth' },
                  ] as const
                ).map((prof) => (
                  <button
                    key={prof.id}
                    type="button"
                    onClick={() => setVnRiskProfile(prof.id)}
                    className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                      vnRiskProfile === prof.id
                        ? 'bg-[#2563EB] text-white'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {isVi ? prof.vi : prof.en}
                  </button>
                ))}
              </div>
            }
          >
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <label className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3 flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text-secondary)]">
                    {isVi ? 'Vàng SJC hiện có (quy đổi USD)' : 'Current SJC Gold (USD eq.)'}
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={250}
                    value={sjcGoldInputUsd}
                    onChange={(e) => setSjcGoldInputUsd(Math.max(0, Number(e.target.value) || 0))}
                    className="w-28 px-2 py-1 rounded bg-[var(--bg-surface)] border border-[var(--border-card)] font-mono font-bold text-right text-[var(--text-primary)]"
                  />
                </label>
                <label className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3 flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text-secondary)]">
                    {isVi ? 'Tiền gửi VND hiện có (quy đổi USD)' : 'Current VND Savings (USD eq.)'}
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={250}
                    value={vndSavingsInputUsd}
                    onChange={(e) => setVndSavingsInputUsd(Math.max(0, Number(e.target.value) || 0))}
                    className="w-28 px-2 py-1 rounded bg-[var(--bg-surface)] border border-[var(--border-card)] font-mono font-bold text-right text-[var(--text-primary)]"
                  />
                </label>
              </div>

              <div
                tabIndex={0}
                role="region"
                aria-label={isVi ? 'Bảng cân bằng đa tài sản Việt Nam' : 'Vietnam multi-asset rebalance table'}
                className="quant-table-wrapper"
              >
                <table className="text-xs text-left">
                  <thead>
                    <tr className="border-b border-[var(--border-card)] text-[11px] font-bold text-[var(--text-muted)]">
                      <th className="py-2 px-3">{isVi ? 'Lớp tài sản' : 'Asset Class'}</th>
                      <th className="py-2 px-3 text-right">{isVi ? 'Hiện tại' : 'Current'}</th>
                      <th className="py-2 px-3 text-right">{isVi ? 'Tỷ trọng thực' : 'Actual %'}</th>
                      <th className="py-2 px-3 text-right">{isVi ? 'Mục tiêu MVRV' : 'Target %'}</th>
                      <th className="py-2 px-3 text-right">{isVi ? 'Tái cân bằng' : 'Rebalance Δ'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-card)]">
                    {vnMultiAssetPlan.rows.map((row) => (
                      <tr key={row.key} className="hover:bg-[var(--bg-elevated)]/60">
                        <th className="py-2.5 px-3 font-semibold text-[var(--text-primary)]">
                          {isVi ? row.labelVi : row.labelEn}
                        </th>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                          {fmtMoney(row.currentUsd)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {row.currentPct.toFixed(1)}%
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-[#2563EB] tabular-nums">
                          {row.targetPct}%
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums">
                          {row.action === 'HOLD' ? (
                            <span className="text-[var(--text-muted)]">{isVi ? 'Giữ nguyên' : 'Hold'}</span>
                          ) : row.action === 'BUY' ? (
                            <span className="text-[#16865C]">
                              +{fmtMoney(row.deltaUsd)} ({isVi ? 'Mua thêm' : 'Add'})
                            </span>
                          ) : (
                            <span className="text-[#D97706]">
                              -{fmtMoney(Math.abs(row.deltaUsd))} ({isVi ? 'Hạ bớt' : 'Trim'})
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </SectionCard>

          {/* Watch-Only Cold Wallet Tracker (Zero-Knowledge Mempool.space) */}
          <SectionCard
            title={
              isVi
                ? 'Theo Dõi Ví Lạnh Watch-Only (Mempool.space · Không Cần API Sàn)'
                : 'Watch-Only Cold Wallet Tracker (Mempool.space · Zero Private Keys)'
            }
            subtitle={
              isVi
                ? 'Theo dõi số dư BTC xác nhận, UTXO và chi phí gộp UTXO trực tiếp từ blockchain Bitcoin bằng địa chỉ công khai (chỉ đọc 100%).'
                : 'Monitor confirmed BTC balances, UTXO counts, and live consolidation fees directly from Bitcoin mainnet using public addresses only.'
            }
            action={
              watchOnlyWallets.length > 0 ? (
                <button
                  type="button"
                  onClick={() => void refreshWatchOnlyWallets()}
                  disabled={isWatchWalletsRefreshing}
                  className="px-2.5 py-1 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] text-[11px] font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${isWatchWalletsRefreshing ? 'animate-spin' : ''}`} />
                  <span>{isVi ? 'Đồng bộ Mempool' : 'Sync Mempool'}</span>
                </button>
              ) : (
                <TrafficLightBadge tone="positive" showDot={false}>
                  <HardDrive className="w-3 h-3" /> Zero-Knowledge
                </TrafficLightBadge>
              )
            }
          >
            <div className="space-y-4">
              {/* Polite live announcer for post-interaction accessibility feedback */}
              <div aria-live="polite" className="visually-hidden">
                {liveAnnouncement}
              </div>

              <form onSubmit={handleAddWatchWallet} noValidate className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
                  <div className="sm:col-span-4 space-y-1">
                    <label
                      htmlFor={`${walletFormId}-label`}
                      className="block text-[11px] font-bold text-[var(--text-secondary)]"
                    >
                      {isVi ? 'Tên gợi nhớ ví lạnh' : 'Cold Vault Label'}
                    </label>
                    <span id={`${walletFormId}-label-hint`} className="block text-[10.5px] text-[var(--text-muted)]">
                      {isVi ? 'VD: Ledger Flex, Coldcard' : 'e.g. Ledger Flex, Coldcard'}
                    </span>
                    <input
                      id={`${walletFormId}-label`}
                      type="text"
                      maxLength={40}
                      value={walletLabelInput}
                      onChange={(e) => setWalletLabelInput(e.target.value)}
                      placeholder={isVi ? 'Ví lạnh dài hạn #1' : 'Long-term Vault #1'}
                      aria-describedby={`${walletFormId}-label-hint`}
                      className="w-full px-3 py-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] text-xs text-[var(--text-primary)] outline-none focus:border-[#2563EB]"
                    />
                  </div>

                  <div className="sm:col-span-8 space-y-1">
                    <label
                      htmlFor={`${walletFormId}-addr`}
                      className="block text-[11px] font-bold text-[var(--text-secondary)]"
                    >
                      {isVi ? 'Địa chỉ Bitcoin công khai (Mainnet)' : 'Public Bitcoin Mainnet Address'}
                    </label>
                    <span id={`${walletFormId}-addr-hint`} className="block text-[10.5px] text-[var(--text-muted)]">
                      {isVi
                        ? 'Hỗ trợ bc1q..., bc1p..., 1..., 3... (tra Mempool.space) hoặc xpub/ypub/zpub (chỉ đọc cục bộ 100%)'
                        : 'Supports bc1q..., bc1p..., 1..., 3... (Mempool lookup) or local-only xpub/ypub/zpub'}
                    </span>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        id={`${walletFormId}-addr`}
                        type="text"
                        required
                        pattern={BTC_MAINNET_PATTERN}
                        value={walletAddressInput}
                        onChange={(e) => {
                          setWalletAddressInput(e.target.value);
                          if (walletServerError) setWalletServerError(null);
                        }}
                        onBlur={() => {
                          if (walletAddressInput.trim().length > 0) {
                            setAddressTouched(true);
                          }
                        }}
                        aria-invalid={showAddressClientError || Boolean(walletServerError) ? 'true' : 'false'}
                        aria-describedby={
                          showAddressClientError || walletServerError
                            ? `${walletFormId}-addr-hint ${walletFormId}-addr-error`
                            : `${walletFormId}-addr-hint`
                        }
                        placeholder="bc1q... hoặc xpub..."
                        spellCheck={false}
                        autoComplete="off"
                        className={`validated-field flex-1 px-3 py-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] text-xs font-mono text-[var(--text-primary)] outline-none focus:border-[#2563EB] ${
                          showAddressClientError || walletServerError ? 'user-invalid-fallback' : ''
                        }`}
                      />
                      <button
                        type="submit"
                        disabled={walletSubmitting}
                        className="px-4 py-2 rounded-lg bg-[#172B45] dark:bg-[#2563EB] hover:opacity-95 text-white text-xs font-bold whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        {walletSubmitting
                          ? isVi
                            ? 'Đang tra cứu...'
                            : 'Checking...'
                          : isVi
                          ? 'Theo Dõi Ví'
                          : 'Track Address'}
                      </button>
                    </div>

                    {(showAddressClientError || walletServerError) && (
                      <div
                        id={`${walletFormId}-addr-error`}
                        className="text-[11px] font-medium text-[#DC5757] dark:text-rose-400 pt-0.5 flex items-start gap-1.5"
                      >
                        <span role="img" aria-label="Error">
                          ❌
                        </span>
                        <span>
                          {walletServerError ||
                            (isXpubAttempt
                              ? isVi
                                ? 'Không gửi xpub/ypub/zpub lên máy chủ công khai để bảo vệ quyền riêng tư. Hãy dùng địa chỉ nhận bc1q.../bc1p...'
                                : 'Do not send xpub/ypub/zpub to public servers for privacy. Track individual bc1q.../bc1p... addresses instead.'
                              : isVi
                              ? 'Địa chỉ Bitcoin không hợp lệ. Hãy nhập địa chỉ Mainnet bắt đầu bằng bc1q, bc1p, 1 hoặc 3.'
                              : 'Invalid Bitcoin address. Enter a mainnet address starting with bc1q, bc1p, 1, or 3.')}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </form>

              {xpubVaults.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-[var(--border-card)]" data-testid="xpub-local-vault-list">
                  <div className="text-[11px] font-bold text-[#16865C] dark:text-emerald-400">
                    {isVi
                      ? `Khóa Mở Rộng Read-Only Cục Bộ (${xpubVaults.length} · Không gửi ra ngoài):`
                      : `Local Read-Only Extended Public Keys (${xpubVaults.length} · Zero External Transmission):`}
                  </div>
                  <div className="divide-y divide-[var(--border-card)] rounded-xl border border-[var(--border-card)] overflow-hidden">
                    {xpubVaults.map((xv) => (
                      <div key={xv.id} className="p-2.5 bg-[var(--bg-surface)] flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                            <span>{xv.label}</span>
                            <span className="px-1.5 py-0.5 text-[9.5px] font-mono rounded bg-[#16865C]/12 text-[#16865C]">
                              {xv.kind} · Local Read-Only
                            </span>
                          </div>
                          <div className="font-mono text-[10.5px] text-[var(--text-muted)]">{xv.maskedKey}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const next = xpubVaults.filter((item) => item.id !== xv.id);
                            setXpubVaults(next);
                            try {
                              window.localStorage.setItem(XPUB_STORAGE_KEY, JSON.stringify(next));
                            } catch {}
                          }}
                          className="p-1.5 rounded-lg border border-[var(--border-card)] text-[var(--text-muted)] hover:text-[#DC5757] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {watchOnlyWallets.length > 0 && (
                <div className="space-y-3 pt-2 border-t border-[var(--border-card)]">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-[var(--bg-elevated)] rounded-xl border border-[var(--border-card)] px-3.5 py-2.5">
                    <div>
                      <span className="text-[var(--text-muted)]">
                        {isVi ? 'Tổng số dư Ví Lạnh On-Chain:' : 'Total Watch-Only On-Chain Balance:'}
                      </span>{' '}
                      <strong className="font-mono text-[var(--text-primary)] tabular-nums">
                        {watchOnlyTotalBtc.toFixed(6)} BTC
                      </strong>{' '}
                      <span className="font-mono text-[#16865C] font-bold">
                        ({fmtMoney(watchOnlyTotalBtc * livePrice)})
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-[var(--text-muted)]">
                      {watchOnlyTotalUtxos} UTXOs ·{' '}
                      {isVi ? 'Phí gộp ước tính:' : 'Est. consolidation:'} ~$
                      {(((Math.max(1, watchOnlyTotalUtxos) * 68 + 43) * feeSat) / 1e8 * livePrice).toFixed(2)}
                    </div>
                  </div>

                  <div className="divide-y divide-[var(--border-card)] rounded-xl border border-[var(--border-card)] overflow-hidden">
                    {watchOnlyWallets.map((w) => {
                      const btc = w.stats?.totalBtc ?? 0;
                      const utxos = w.stats?.utxoCount ?? 0;
                      return (
                        <div
                          key={w.id}
                          className="p-3 bg-[var(--bg-surface)] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-[var(--text-primary)]">{w.label}</span>
                              {w.stats?.addressKind && (
                                <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-muted)]">
                                  {w.stats.addressKind}
                                </span>
                              )}
                            </div>
                            <div className="font-mono text-[11px] text-[var(--text-muted)] truncate">
                              {w.address}
                            </div>
                            {w.lastError && (
                              <div className="text-[10.5px] text-[#DC5757]">{w.lastError}</div>
                            )}
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <div className="text-right font-mono tabular-nums">
                              <div className="font-extrabold text-[var(--text-primary)]">
                                {btc.toFixed(6)} BTC
                              </div>
                              <div className="text-[10.5px] text-[var(--text-muted)]">
                                {fmtMoney(btc * livePrice)} · {utxos} UTXO
                              </div>
                            </div>
                            <a
                              href={w.stats?.explorerUrl || `https://mempool.space/address/${w.address}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={`Open ${w.label} on Mempool.space`}
                              className="p-1.5 rounded-lg border border-[var(--border-card)] text-[var(--text-muted)] hover:text-[#2563EB]"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                            <button
                              type="button"
                              onClick={() => removeWatchOnlyWallet(w.id)}
                              aria-label={isVi ? `Xóa ví ${w.label}` : `Remove ${w.label}`}
                              className="p-1.5 rounded-lg border border-[var(--border-card)] text-[var(--text-muted)] hover:text-[#DC5757] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </SectionCard>

          {/* Transaction Ledger */}
          <SectionCard
            title={isVi ? 'Sổ Ghi Chép Lệnh Mua / Bán Spot' : 'Spot Accumulation Ledger'}
            subtitle={
              isVi
                ? 'Dữ liệu lưu cục bộ trên trình duyệt của bạn, có thể lọc theo nơi lưu trữ.'
                : 'Stored locally in your browser with custody location filtering.'
            }
            action={
              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    { id: 'all', vi: 'Tất cả', en: 'All' },
                    { id: 'cold_wallet', vi: 'Ví lạnh', en: 'Cold Wallet' },
                    { id: 'binance_spot', vi: 'Binance Spot', en: 'Binance Spot' },
                    { id: 'binance_earn', vi: 'Binance Earn', en: 'Binance Earn' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setCustodyFilter(f.id)}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold border cursor-pointer ${
                      custodyFilter === f.id
                        ? 'bg-[#2563EB] text-white border-[#2563EB]'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-card)]'
                    }`}
                  >
                    {isVi ? f.vi : f.en}
                  </button>
                ))}
              </div>
            }
          >
            {filteredTxs.length === 0 ? (
              <div className="py-8 text-center space-y-2">
                <div className="text-xs text-[var(--text-muted)]">
                  {isVi
                    ? 'Chưa có giao dịch nào trong danh mục này.'
                    : 'No transactions logged in this custody view yet.'}
                </div>
                <button
                  type="button"
                  onClick={() => setAddTransactionModalOpen(true)}
                  className="px-3.5 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <PlusCircle className="w-3.5 h-3.5" />
                  <span>{isVi ? 'Ghi nhận lệnh mua đầu tiên' : 'Log First Purchase'}</span>
                </button>
              </div>
            ) : (
              <div
                tabIndex={0}
                role="region"
                aria-label={isVi ? 'Danh sách giao dịch' : 'Transactions list'}
                className="quant-table-wrapper"
              >
                <table className="text-xs text-left">
                  <thead>
                    <tr className="border-b border-[var(--border-card)] text-[11px] font-bold text-[var(--text-muted)]">
                      <th className="py-2.5 px-3">{isVi ? 'Ngày' : 'Date'}</th>
                      <th className="py-2.5 px-3">{isVi ? 'Loại' : 'Side'}</th>
                      <th className="py-2.5 px-3 text-right">{isVi ? 'Số lượng BTC' : 'BTC'}</th>
                      <th className="py-2.5 px-3 text-right">{isVi ? 'Giá khớp' : 'Price'}</th>
                      <th className="py-2.5 px-3">{isVi ? 'Nơi lưu trữ' : 'Custody'}</th>
                      <th className="py-2.5 px-3 text-right">{isVi ? 'Xóa' : 'Remove'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-card)]">
                    {filteredTxs.map((tx) => (
                      <tr key={tx.id} className="hover:bg-[var(--bg-elevated)]/60">
                        <th className="py-2.5 px-3 font-mono text-[var(--text-primary)] whitespace-nowrap">
                          {tx.date}
                        </th>
                        <td className="py-2.5 px-3">
                          <TrafficLightBadge tone={tx.type === 'BUY' ? 'positive' : 'warning'} showDot={false}>
                            {tx.type}
                          </TrafficLightBadge>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-[var(--text-primary)] tabular-nums">
                          {tx.amountBtc.toFixed(5)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-[var(--text-secondary)] tabular-nums">
                          ${Math.round(tx.priceUsd).toLocaleString('en-US')}
                        </td>
                        <td className="py-2.5 px-3 text-[var(--text-secondary)]">
                          {tx.storageLocation || 'cold_wallet'}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => deleteTransaction(tx.id)}
                            aria-label={isVi ? 'Xóa giao dịch' : 'Delete transaction'}
                            className="p-1 rounded text-[var(--text-muted)] hover:text-[#DC5757] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>
        </div>

        {/* Right Sticky Column: Cold Wallet Fee Sniper & Security Checklist */}
        <div className="lg:col-span-4 lg:sticky lg:top-[calc(var(--terminal-header-h,96px)+12px)] self-start space-y-5">
          <SectionCard
            title={isVi ? 'Khi Nào Nên Rút Về Ví Lạnh?' : 'When to Withdraw to Cold Wallet?'}
            subtitle={
              isVi
                ? 'Ước tính chi phí chuyển BTC theo kích thước giao dịch.'
                : 'Estimate BTC transfer costs from transaction size.'
            }
            action={
              <TrafficLightBadge
                tone="info"
              >
                {isVi ? 'Ước tính' : 'Estimate'}
              </TrafficLightBadge>
            }
          >
            <div className="space-y-4">
              <div className="rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] p-3.5">
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {isVi ? 'Ước tính 140 vB × sat/vB. Gộp ví dùng 68 vB/UTXO + 43 vB. Mức phí có thể là giá trị dự phòng, chưa xác nhận thời điểm.' : '140 vB × sat/vB. Consolidation assumes 68 vB/input + 43 vB. Rate may be a fallback with unknown time.'}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg border border-[var(--border-card)] p-3">
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {isVi ? 'Phí giả định' : 'Assumed fee rate'}
                  </div>
                  <div className="text-lg font-extrabold font-mono text-[var(--text-primary)] tabular-nums mt-0.5">
                    {feeSat} sat/vB
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--border-card)] p-3">
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {isVi ? 'Chi phí ~1 lần chuyển' : 'Est. Transfer Cost'}
                  </div>
                  <div className="text-lg font-extrabold font-mono text-[#16865C] tabular-nums mt-0.5">
                    ~${estTxUsd.toFixed(2)}
                  </div>
                  <div className="text-[10px] font-mono text-[var(--text-muted)]">
                    ≈ {estTxVnd.toLocaleString('vi-VN')} ₫
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3 text-xs text-[var(--text-secondary)] space-y-1">
                <div className="font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#16865C]" />
                  <span>{isVi ? 'Quy tắc gom UTXO an toàn:' : 'Safe UTXO Rule:'}</span>
                </div>
                <p className="leading-relaxed">
                  {isVi
                    ? 'Nên gom trên sàn đến khi giá trị mỗi lần rút đạt tối thiểu $300 – $500 rồi rút 1 lần lúc phí < 10 sat/vB để không bị tốn phí gộp UTXO về sau.'
                    : 'Batch exchange purchases until at least $300–$500 before withdrawing at < 10 sat/vB to avoid future UTXO dust fees.'}
                </p>
              </div>

              <button
                type="button"
                onClick={() => setSelfCustodyModalOpen(true)}
                className="w-full py-2.5 px-3.5 rounded-lg bg-[#172B45] dark:bg-[#2563EB] hover:opacity-95 text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Shield className="w-4 h-4" />
                <span>{isVi ? 'Mở Checklist Bảo Mật Ví Lạnh (6 Bước)' : 'Open 6-Step Cold Wallet Checklist'}</span>
              </button>

              {binancePortfolio?.connected && (
                <button
                  type="button"
                  onClick={() => void fetchBinancePortfolio()}
                  className="w-full py-2 px-3 rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] text-xs font-semibold text-[var(--text-secondary)] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isBinanceSyncing ? 'animate-spin' : ''}`} />
                  <span>{isVi ? 'Làm mới số dư Binance' : 'Refresh Binance Balance'}</span>
                </button>
              )}

              {vaultMeta.hasVault && !isVaultLocked && (
                <button
                  type="button"
                  onClick={() => lockVaultNow()}
                  className="w-full py-2 px-3 rounded-lg border border-[#D97706]/35 bg-[#D97706]/10 text-xs font-semibold text-[#B45309] dark:text-amber-300 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>
                    {isVi
                      ? 'Khóa Két RAM Ngay (Tự khóa sau 15 phút)'
                      : 'Lock RAM Vault Now (15m Auto-Lock)'}
                  </span>
                </button>
              )}
            </div>
          </SectionCard>
        </div>
      </div>
    </div>
  );
};
