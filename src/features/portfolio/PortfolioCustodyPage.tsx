import {useCanonicalSnapshot} from '../../lib/useCanonicalSnapshot';
import { useReferenceLabel } from '../../shared/ui/CanonicalLevels';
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
import { useSourceSummary } from '../../shared/ui/SourceSummary';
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
import {
  MetricKpiCard,
  SectionCard,
  TrafficLightBadge,
} from '../../shared/ui/InstitutionalPrimitives';

type PortfolioTab = 'ledger' | 'watchonly' | 'exit' | 'vietnam';

const XPUB_STORAGE_KEY = 'btc_terminal_xpub_vaults_v1';
const BTC_MAINNET_PATTERN =
  '^(bc1q[ac-hj-np-z02-9]{38,58}|bc1p[ac-hj-np-z02-9]{58}|1[1-9A-HJ-NP-Za-km-z]{25,34}|3[1-9A-HJ-NP-Za-km-z]{25,34}|(xpub|ypub|zpub|tpub)[1-9A-HJ-NP-Za-km-z]{90,120})$';

interface LocalXpubVaultEntry {
  id: string;
  label: string;
  kind: string;
  maskedKey: string;
  addedAt: number;
}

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
  const [activeTab, setActiveTab] = useState<PortfolioTab>('ledger');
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
    () => watchOnlyWallets.reduce((sum, w) => sum + (w.stats?.totalBtc || 0), 0),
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
      setLiveAnnouncement(
        isVi
          ? 'Vui lòng nhập địa chỉ Bitcoin Mainnet hợp lệ bắt đầu bằng bc1q, bc1p, 1 hoặc 3.'
          : 'Enter a valid Bitcoin mainnet address starting with bc1q, bc1p, 1, or 3.'
      );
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
      setLiveAnnouncement(isVi ? 'Đã thêm ví lạnh Watch-Only thành công.' : 'Watch-only cold wallet added.');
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
  const fx = useCanonicalSnapshot()?.lenses?.standalone.vietnamCrossAsset.observation;
  const p2pRate = resolveSsotVndRate(fx?.value);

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
  const rpLabel = useReferenceLabel('realized',isVi);
  const knownBasis =
    !combined.unpricedBtc && totalBtc > 0 && combined.avgBuyPriceUsd > 0 && combined.totalInvestedUsd > 0;
  const priced = knownBasis && sources.spot.price != null && sources.spot.price === livePrice;
  const hasPosition = totalBtc > 0;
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
      for (const r of rows) addTransaction(r);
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

  const tabs: Array<{ key: PortfolioTab; label: string; count?: string }> = [
    { key: 'ledger', label: isVi ? 'Sổ giao dịch' : 'Ledger', count: transactions.length ? String(transactions.length) : undefined },
    { key: 'watchonly', label: isVi ? 'Ví lạnh Watch-Only' : 'Watch-Only', count: watchOnlyWallets.length + xpubVaults.length ? String(watchOnlyWallets.length + xpubVaults.length) : undefined },
    { key: 'exit', label: isVi ? 'Chốt lời 5 tầng' : 'Exit Plan' },
    { key: 'vietnam', label: isVi ? 'Tài sản VN & SJC' : 'VN & SJC' },
  ];

  return (
    <div className="space-y-4" data-testid="portfolio-custody-page">
      {/* Row 1: Unified Header, Status Note & Action Toolbar */}
      <section
        data-testid="portfolio-basis"
        className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
      >
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <strong className="text-sm font-bold text-[var(--text-primary)]">
              {combined.hasBinanceData
                ? isVi ? 'Số dư sàn & sổ ví lạnh' : 'Exchange & cold wallet ledger'
                : isVi ? 'Sổ giao dịch nhập tay' : 'Manual transaction ledger'}
            </strong>
            {priced && !sources.spot.fresh && (
              <TrafficLightBadge tone="warning" showDot={false}>
                {isVi ? `Tạm tính theo ${sources.spot.source}` : `Using ${sources.spot.source}`}
              </TrafficLightBadge>
            )}
          </div>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            {isVi
              ? 'Ví theo dõi hiển thị riêng. Kế hoạch chỉ mô phỏng trước phí/thuế/trượt giá.'
              : 'Watch-only balances are separate. Scenarios exclude fees, taxes, and slippage.'}
            {combined.unpricedBtc > 0 && (
              <>
                {' · '}
                {isVi
                  ? `Thiếu giá vốn: ${combined.unpricedBtc.toFixed(6)} BTC`
                  : `Missing basis: ${combined.unpricedBtc.toFixed(6)} BTC`}
              </>
            )}
            {!priced && !hasPosition && (
              <> · {isVi ? 'Chưa có giao dịch để tính P/L.' : 'No transactions recorded yet for P/L.'}</>
            )}
            {!priced && hasPosition && (
              <> · {isVi ? 'Chưa đủ giá vốn hoặc báo giá hợp lệ.' : 'Missing cost basis or valid quote.'}</>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setAddTransactionModalOpen(true)}
            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            <span>{isVi ? 'Thêm giao dịch' : 'Add Trade'}</span>
          </button>
          <label className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] hover:border-[#2563EB]/40 text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer">
            <Upload className="w-3.5 h-3.5 text-[#16865C]" />
            <span>{isVi ? 'Nhập CSV' : 'Import'}</span>
            <input type="file" accept=".csv,text/csv" onChange={handleImportCsv} className="sr-only" />
          </label>
          <button
            type="button"
            onClick={handleExportUtf8Csv}
            className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] hover:border-[#2563EB]/40 text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>{isVi ? 'Tải CSV' : 'Export'}</span>
          </button>
          <button
            type="button"
            data-testid="portfolio-share-alpha-btn"
            onClick={() => setShareCardModalOpen(true)}
            className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#7C3AED]/10 border border-[#7C3AED]/30 hover:bg-[#7C3AED]/15 text-xs font-bold text-[#7C3AED] dark:text-[#C4B5FD] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>{isVi ? 'Thẻ Alpha' : 'Alpha PNG'}</span>
          </button>
          <button
            type="button"
            onClick={() => setBinanceModalOpen(true)}
            className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] hover:border-[#2563EB]/40 text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Key className="w-3.5 h-3.5 text-[#D97706]" />
            <span>{isVi ? 'Binance' : 'Binance'}</span>
          </button>
        </div>
      </section>

      {csvImportMsg && (
        <div className="rounded-lg border border-[#16865C]/30 bg-[#16865C]/10 px-4 py-2 text-xs font-semibold text-[#16865C] dark:text-emerald-300">
          {csvImportMsg}
        </div>
      )}

      {/* Row 2: 4 Clean Portfolio KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <MetricKpiCard
          label={isVi ? 'Tổng Bitcoin Đang Giữ' : 'Total BTC Holdings'}
          value={`${totalBtc.toFixed(5)} BTC`}
          delta={`${combined.totalSats.toLocaleString('en-US')} sats`}
          tone="info"
          badgeText={
            combined.hasBinanceData
              ? isVi ? 'Binance + Ví lạnh' : 'Binance + Cold'
              : isVi ? 'Sổ ghi chép' : 'Manual Ledger'
          }
          plainExplanation={
            isVi
              ? `Quy đổi: ${fmtMoney(currentValUsd)} (${fx?'P2P':'ước tính'} ${p2pRate.toLocaleString('vi-VN')} ₫).`
              : `Reference value: ${fmtMoney(currentValUsd)}.`
          }
        />

        <MetricKpiCard
          label={isVi ? 'Giá Vốn Trung Bình (WAC)' : 'Avg Cost Basis (WAC)'}
          value={knownBasis ? `$${Math.round(avgCostUsd).toLocaleString('en-US')}` : '—'}
          tone={priced && livePrice >= avgCostUsd ? 'positive' : 'neutral'}
          badgeText={
            !hasPosition
              ? isVi ? 'Chưa có lệnh' : 'No entries'
              : !priced
              ? isVi ? 'Chưa đủ dữ liệu' : 'Missing basis'
              : livePrice >= avgCostUsd
              ? isVi ? 'Có lãi' : 'In Profit'
              : isVi ? 'Đang gom' : 'Accumulating'
          }
          plainExplanation={
            isVi
              ? 'Cộng phí mua vào giá vốn, giảm theo tỷ lệ BTC bán ra. Không lấp giá thiếu bằng giá hiện tại.'
              : 'Includes recorded buy fees; sales reduce basis proportionally.'
          }
        />

        <MetricKpiCard
          label={isVi ? 'Lãi / Lỗ Tạm Tính' : 'Unrealized PnL'}
          value={priced ? `${pnlUsd >= 0 ? '+' : ''}${fmtMoney(pnlUsd)}` : '—'}
          delta={priced ? `${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(2)}%` : undefined}
          tone={!priced ? 'neutral' : pnlUsd >= 0 ? 'positive' : 'negative'}
          badgeText={
            !hasPosition
              ? isVi ? 'Chưa có vị thế' : 'No Position'
              : !priced
              ? isVi ? 'Chưa đủ dữ liệu' : 'Unavailable'
              : pnlUsd >= 0
              ? isVi ? 'Đang có lãi' : 'Profit'
              : isVi ? 'Tạm lỗ' : 'Drawdown'
          }
          plainExplanation={
            !hasPosition
              ? isVi
                ? 'Bấm "Thêm giao dịch" để theo dõi giá vốn và lãi/lỗ thực tế.'
                : 'Click "Add Trade" to track cost basis and unrealized PnL.'
              : !priced
              ? isVi
                ? 'Cần đầy đủ giá vốn và báo giá hợp lệ để tính lãi/lỗ.'
                : 'Requires complete cost basis and valid quote.'
              : isVi
              ? `Vốn giải ngân: ${fmtMoney(investedUsd)} · Mốc 2×: $${Math.round(avgCostUsd * 2).toLocaleString('en-US')}.`
              : `Invested: ${fmtMoney(investedUsd)} · 2× target: $${Math.round(avgCostUsd * 2).toLocaleString('en-US')}.`
          }
        />

        <MetricKpiCard
          label={isVi ? 'Tiền Mặt Dự Phòng' : 'Dry Powder Reserve'}
          value={fmtMoney(combined.dryPowderUsd)}
          tone="positive"
          badgeText={isVi ? 'Sẵn sàng' : 'Ready'}
          plainExplanation={
            (isVi ? 'Giá vốn toàn mạng tham khảo · ' : 'Reference realized price · ') + rpLabel + '.'
          }
        />
      </div>

      {/* Row 3: 8-Col Tabbed Workspace + 4-Col Sticky Cold Wallet Rail */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <section
          className="lg:col-span-8 rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] overflow-hidden min-w-0"
          aria-label={isVi ? 'Chi tiết danh mục và ví lạnh' : 'Portfolio and custody workspace'}
        >
          {/* Tab Bar */}
          <div
            role="tablist"
            aria-label={isVi ? 'Chuyên mục danh mục' : 'Portfolio tabs'}
            className="flex items-center gap-1 px-3 pt-2.5 pb-2 border-b border-[var(--border-card)] overflow-x-auto"
          >
            {tabs.map((t) => {
              const active = activeTab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(t.key)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#2563EB] text-white shadow-sm'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span>{t.label}</span>
                  {t.count && (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono tabular-nums ${
                        active ? 'bg-white/20 text-white' : 'bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                      }`}
                    >
                      {t.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div role="tabpanel" className="p-4">
            {/* TAB 1: Transaction Ledger */}
            {activeTab === 'ledger' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-[var(--text-primary)]">
                      {isVi ? 'Sổ Ghi Chép Lệnh Mua / Bán Spot' : 'Spot Accumulation Ledger'}
                    </h2>
                    <p className="text-xs text-[var(--text-secondary)]">
                      {isVi ? 'Lưu cục bộ trên trình duyệt của bạn.' : 'Stored locally in your browser.'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 flex-wrap">
                    {(
                      [
                        { id: 'all', vi: 'Tất cả', en: 'All' },
                        { id: 'cold_wallet', vi: 'Ví lạnh', en: 'Cold' },
                        { id: 'binance_spot', vi: 'Spot', en: 'Spot' },
                        { id: 'binance_earn', vi: 'Earn', en: 'Earn' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setCustodyFilter(f.id)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border cursor-pointer ${
                          custodyFilter === f.id
                            ? 'bg-[#2563EB] text-white border-[#2563EB]'
                            : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-card)]'
                        }`}
                      >
                        {isVi ? f.vi : f.en}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredTxs.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--border-card)] bg-[var(--bg-elevated)]/40 py-10 text-center space-y-2.5">
                    <p className="text-xs text-[var(--text-secondary)]">
                      {isVi
                        ? 'Chưa có giao dịch nào trong mục này.'
                        : 'No transactions logged in this custody view yet.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => setAddTransactionModalOpen(true)}
                      className="px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <PlusCircle className="w-3.5 h-3.5" />
                      <span>{isVi ? 'Ghi nhận lệnh mua đầu tiên' : 'Log First Purchase'}</span>
                    </button>
                  </div>
                ) : (
                  <div tabIndex={0} role="region" aria-label={isVi ? 'Danh sách giao dịch' : 'Transactions list'} className="quant-table-wrapper">
                    <table className="w-full text-xs text-left">
                      <thead>
                        <tr className="border-b border-[var(--border-card)] text-[11px] font-bold text-[var(--text-muted)]">
                          <th className="py-2 px-3">{isVi ? 'Ngày' : 'Date'}</th>
                          <th className="py-2 px-3">{isVi ? 'Loại' : 'Side'}</th>
                          <th className="py-2 px-3 text-right">BTC</th>
                          <th className="py-2 px-3 text-right">{isVi ? 'Giá khớp' : 'Price'}</th>
                          <th className="py-2 px-3">{isVi ? 'Nơi lưu trữ' : 'Custody'}</th>
                          <th className="py-2 px-3 text-right">{isVi ? 'Xóa' : 'Remove'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-card)]">
                        {filteredTxs.map((tx) => (
                          <tr key={tx.id} className="hover:bg-[var(--bg-elevated)]/60">
                            <th className="py-2.5 px-3 font-mono text-[var(--text-primary)] whitespace-nowrap">{tx.date}</th>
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
                            <td className="py-2.5 px-3 text-[var(--text-secondary)]">{tx.storageLocation || 'cold_wallet'}</td>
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
              </div>
            )}

            {/* TAB 2: Watch-Only Cold Wallet Tracker */}
            {activeTab === 'watchonly' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-[var(--text-primary)]">
                      {isVi ? 'Theo Dõi Ví Lạnh Watch-Only (Mempool.space)' : 'Watch-Only Cold Wallet Tracker'}
                    </h2>
                    <p className="text-xs text-[var(--text-secondary)]">
                      {isVi
                        ? 'Chỉ đọc bằng địa chỉ công khai; xpub/ypub/zpub chỉ lưu cục bộ trên trình duyệt.'
                        : 'Public addresses only; xpub/ypub/zpub stay strictly local in browser.'}
                    </p>
                  </div>
                  {watchOnlyWallets.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => void refreshWatchOnlyWallets()}
                      disabled={isWatchWalletsRefreshing}
                      className="px-2.5 py-1 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] text-[11px] font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${isWatchWalletsRefreshing ? 'animate-spin' : ''}`} />
                      <span>{isVi ? 'Đồng bộ' : 'Sync'}</span>
                    </button>
                  ) : (
                    <TrafficLightBadge tone="positive" showDot={false}>
                      <HardDrive className="w-3 h-3" /> Zero-Knowledge
                    </TrafficLightBadge>
                  )}
                </div>

                <div aria-live="polite" className="visually-hidden">{liveAnnouncement}</div>

                <form onSubmit={handleAddWatchWallet} noValidate className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
                  <div className="sm:col-span-4 space-y-1">
                    <label htmlFor={`${walletFormId}-label`} className="block text-[11px] font-bold text-[var(--text-secondary)]">
                      {isVi ? 'Tên gợi nhớ ví' : 'Vault Label'}
                    </label>
                    <input
                      id={`${walletFormId}-label`}
                      type="text"
                      maxLength={40}
                      value={walletLabelInput}
                      onChange={(e) => setWalletLabelInput(e.target.value)}
                      placeholder={isVi ? 'VD: Ledger Flex' : 'e.g. Ledger Flex'}
                      className="w-full px-3 py-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] text-xs text-[var(--text-primary)] outline-none focus:border-[#2563EB]"
                    />
                  </div>

                  <div className="sm:col-span-8 space-y-1">
                    <label htmlFor={`${walletFormId}-addr`} className="block text-[11px] font-bold text-[var(--text-secondary)]">
                      {isVi ? 'Địa chỉ Mainnet / xpub' : 'Mainnet Address / xpub'}
                    </label>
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
                          if (walletAddressInput.trim().length > 0) setAddressTouched(true);
                        }}
                        aria-invalid={showAddressClientError || Boolean(walletServerError) ? 'true' : 'false'}
                        aria-describedby={showAddressClientError || walletServerError ? `${walletFormId}-addr-error` : undefined}
                        placeholder="bc1q... / bc1p... / xpub..."
                        spellCheck={false}
                        autoComplete="off"
                        className="validated-field flex-1 px-3 py-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] text-xs font-mono text-[var(--text-primary)] outline-none focus:border-[#2563EB]"
                      />
                      <button
                        type="submit"
                        disabled={walletSubmitting}
                        className="px-4 py-2 rounded-lg bg-[#172B45] dark:bg-[#2563EB] hover:opacity-95 text-white text-xs font-bold whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        {walletSubmitting ? (isVi ? 'Đang tra...' : 'Checking...') : isVi ? 'Theo Dõi Ví' : 'Track'}
                      </button>
                    </div>
                    {(showAddressClientError || walletServerError) && (
                      <p id={`${walletFormId}-addr-error`} className="text-[11px] font-medium text-[#DC5757] dark:text-rose-400 pt-0.5">
                        {walletServerError ||
                          (isVi
                            ? 'Địa chỉ Bitcoin không hợp lệ (bc1q, bc1p, 1 hoặc 3).'
                            : 'Invalid Bitcoin mainnet address (bc1q, bc1p, 1, or 3).')}
                      </p>
                    )}
                  </div>
                </form>

                {xpubVaults.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-[var(--border-card)]" data-testid="xpub-local-vault-list">
                    <div className="text-[11px] font-bold text-[#16865C] dark:text-emerald-400">
                      {isVi ? `Khóa mở rộng cục bộ (${xpubVaults.length}):` : `Local Extended Keys (${xpubVaults.length}):`}
                    </div>
                    <div className="divide-y divide-[var(--border-card)] rounded-xl border border-[var(--border-card)] overflow-hidden">
                      {xpubVaults.map((xv) => (
                        <div key={xv.id} className="p-2.5 bg-[var(--bg-elevated)]/40 flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <div className="font-bold text-[var(--text-primary)]">{xv.label} <span className="text-[10px] font-mono text-[#16865C]">{xv.kind}</span></div>
                            <div className="font-mono text-[10.5px] text-[var(--text-muted)]">{xv.maskedKey}</div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const next = xpubVaults.filter((item) => item.id !== xv.id);
                              setXpubVaults(next);
                              try { window.localStorage.setItem(XPUB_STORAGE_KEY, JSON.stringify(next)); } catch {}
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
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-[var(--bg-elevated)] rounded-xl border border-[var(--border-card)] px-3.5 py-2">
                      <div>
                        <span className="text-[var(--text-muted)]">{isVi ? 'Tổng On-Chain:' : 'Total On-Chain:'}</span>{' '}
                        <strong className="font-mono text-[var(--text-primary)]">{watchOnlyTotalBtc.toFixed(6)} BTC</strong>{' '}
                        <span className="font-mono text-[#16865C] font-bold">({fmtMoney(watchOnlyTotalBtc * livePrice)})</span>
                      </div>
                      <div className="font-mono text-[11px] text-[var(--text-muted)]">
                        {watchOnlyTotalUtxos} UTXOs · ~${(((Math.max(1, watchOnlyTotalUtxos) * 68 + 43) * feeSat) / 1e8 * livePrice).toFixed(2)}
                      </div>
                    </div>
                    <div className="divide-y divide-[var(--border-card)] rounded-xl border border-[var(--border-card)] overflow-hidden">
                      {watchOnlyWallets.map((w) => {
                        const btc = w.stats?.totalBtc ?? 0;
                        const utxos = w.stats?.utxoCount ?? 0;
                        return (
                          <div key={w.id} className="p-3 bg-[var(--bg-elevated)]/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <div className="font-bold text-[var(--text-primary)]">{w.label}</div>
                              <div className="font-mono text-[11px] text-[var(--text-muted)] truncate">{w.address}</div>
                              {w.lastError && <div className="text-[10.5px] text-[#DC5757]">{w.lastError}</div>}
                            </div>
                            <div className="flex items-center gap-2.5 shrink-0">
                              <div className="text-right font-mono tabular-nums">
                                <div className="font-extrabold text-[var(--text-primary)]">{btc.toFixed(6)} BTC</div>
                                <div className="text-[10.5px] text-[var(--text-muted)]">{fmtMoney(btc * livePrice)} · {utxos} UTXO</div>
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
            )}

            {/* TAB 3: 5-Tier Scale-Out Plan */}
            {activeTab === 'exit' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-[var(--text-primary)]">
                      {isVi ? 'Kế Hoạch Chốt Lời 5 Tầng (Giữ 15% Ví Lạnh)' : '5-Tier Cycle Scale-Out Plan'}
                    </h2>
                    <p data-testid="exit-assumptions" role="status" className="text-xs text-[var(--text-secondary)]">
                      {exitPreset === 'demo_100m' ? 'Demo · 100.000.000 ₫ · $80,000/BTC' : isVi ? 'Theo số dư trong sổ' : 'Ledger balance'}
                      {' · '}{p2pRate.toLocaleString('vi-VN')} ₫/USD · {isVi ? 'trước phí/trượt giá' : 'before fees/slippage'}
                    </p>
                  </div>
                  <div className="inline-flex rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-0.5 text-[11px]">
                    <button
                      type="button"
                      aria-pressed={exitPreset === 'my_portfolio'}
                      onClick={() => setExitPreset('my_portfolio')}
                      className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                        exitPreset === 'my_portfolio' ? 'bg-[#2563EB] text-white' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {isVi ? 'Theo sổ' : 'My Ledger'}
                    </button>
                    <button
                      type="button"
                      aria-pressed={exitPreset === 'demo_100m'}
                      onClick={() => setExitPreset('demo_100m')}
                      className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                        exitPreset === 'demo_100m' ? 'bg-[#2563EB] text-white' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {isVi ? 'Demo 100tr ₫' : 'Demo 100M'}
                    </button>
                  </div>
                </div>

                <p className="text-xs text-[var(--text-secondary)]">
                  {isVi ? 'Bảng mô phỏng dùng giả định của mô hình thoát vị thế. Mốc tham khảo ngoài mô hình · '
                    : 'Simulated ladder using exit-model assumptions. External reference · '}{rpLabel}
                </p>
                <div tabIndex={0} role="region" aria-label={isVi ? 'Bảng chốt lời 5 tầng' : '5-tier scale-out plan'} className="quant-table-wrapper">
                  <table className="w-full text-xs text-left">
                    <thead>
                      <tr className="border-b border-[var(--border-card)] text-[11px] font-bold text-[var(--text-muted)]">
                        <th className="py-2 px-3">{isVi ? 'Tầng chốt lời' : 'Tier'}</th>
                        <th className="py-2 px-3 text-right">{isVi ? 'Tỷ trọng' : 'Alloc'}</th>
                        <th className="py-2 px-3 text-right">{isVi ? 'Giá mục tiêu' : 'Target'}</th>
                        <th className="py-2 px-3 text-right">BTC</th>
                        <th className="py-2 px-3 text-right">{isVi ? 'Thu về' : 'Proceeds'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-card)]">
                      {!exitPlan.allRungs.length && (
                        <tr>
                          <td colSpan={5} className="py-6 px-3 text-center text-[var(--text-secondary)]">
                            {isVi
                              ? 'Chưa có số dư/giá vốn trong sổ. Chuyển sang nút "Demo 100tr ₫" để xem thử bảng chia 5 tầng.'
                              : 'No ledger balance yet. Switch to "Demo 100M" to preview the 5-tier ladder.'}
                          </td>
                        </tr>
                      )}
                      {exitPlan.allRungs.map((rung) => (
                        <tr key={rung.id} className="hover:bg-[var(--bg-elevated)]/60">
                          <th className="py-2.5 px-3 font-semibold text-[var(--text-primary)]">
                            <div>{isVi ? rung.titleVi : rung.titleEn}</div>
                            <div className="text-[10.5px] font-normal text-[var(--text-muted)]">
                              {isVi ? rung.triggerLabelVi : rung.triggerLabelEn}
                            </div>
                          </th>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-[#2563EB] tabular-nums">{rung.allocationPct}%</td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-[var(--text-primary)] tabular-nums">
                            {rung.targetPriceUsd ? `$${Math.round(rung.targetPriceUsd).toLocaleString('en-US')}` : isVi ? 'Giữ dài hạn' : 'Hold'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-[var(--text-secondary)] tabular-nums">{rung.btcAmount.toFixed(5)}</td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-[#16865C] tabular-nums">
                            {rung.kind === 'hold' ? (isVi ? 'Ví lạnh' : 'Cold') : fmtMoney(rung.cashOutUsd)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* TAB 4: Vietnam Benchmarks, Assets in BTC & Multi-Asset Rebalancer */}
            {activeTab === 'vietnam' && (
              <div className="space-y-5">
                {/* Benchmark vs SJC Gold & Bank */}
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 data-testid="portfolio-vn-benchmark-card" className="text-sm font-bold text-[var(--text-primary)]">
                      {isVi ? 'So sánh vs Vàng SJC & Tiết kiệm VND' : 'vs SJC Gold & VND Deposit'}
                    </h2>
                    <div className="flex items-center gap-1.5">
                      {vnBenchmarkComparison.isSamplePreview && (
                        <TrafficLightBadge tone="warning" showDot={false}>
                          {isVi ? 'Minh họa 2 lệnh mẫu' : 'Sample preview'}
                        </TrafficLightBadge>
                      )}
                      <TrafficLightBadge tone={vnBenchmarkComparison.btcRoiPct >= 0 ? 'positive' : 'warning'} showDot={false}>
                        BTC: {vnBenchmarkComparison.btcRoiPct >= 0 ? '+' : ''}{vnBenchmarkComparison.btcRoiPct.toFixed(1)}%
                      </TrafficLightBadge>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                    <div className="rounded-xl border border-[#2563EB]/30 bg-[#2563EB]/[0.05] p-3 space-y-0.5">
                      <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                        {vnBenchmarkComparison.isSamplePreview
                          ? isVi ? 'Ví dụ mẫu BTC' : 'Sample BTC'
                          : isVi ? 'Danh mục BTC' : 'Your BTC'}
                      </div>
                      <div className="text-lg font-extrabold font-mono text-[var(--text-primary)] tabular-nums">
                        {Math.round(vnBenchmarkComparison.currentBtcValueVnd / 1e6).toLocaleString('vi-VN')} tr ₫
                      </div>
                      <div className="font-mono text-[11px] text-[#2563EB] font-bold">
                        {vnBenchmarkComparison.btcRoiPct >= 0 ? '+' : ''}{vnBenchmarkComparison.btcRoiPct.toFixed(1)}%
                      </div>
                    </div>
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.05] p-3 space-y-0.5">
                      <div className="text-[11px] font-semibold text-[var(--text-muted)]">{isVi ? 'Vàng SJC cùng ngày' : 'SJC Gold'}</div>
                      <div className="text-lg font-extrabold font-mono text-[var(--text-primary)] tabular-nums">
                        {Math.round(vnBenchmarkComparison.simulatedGoldValueVnd / 1e6).toLocaleString('vi-VN')} tr ₫
                      </div>
                      <div className="font-mono text-[11px] font-bold">
                        <span className="text-[#D97706]">+{vnBenchmarkComparison.goldRoiPct.toFixed(1)}%</span>{' '}
                        <span className={vnBenchmarkComparison.alphaVsGoldPct >= 0 ? 'text-[#16865C]' : 'text-[#DC5757]'}>
                          ({vnBenchmarkComparison.alphaVsGoldPct >= 0 ? '+' : ''}{vnBenchmarkComparison.alphaVsGoldPct.toFixed(1)}%)
                        </span>
                      </div>
                    </div>
                    <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3 space-y-0.5">
                      <div className="text-[11px] font-semibold text-[var(--text-muted)]">{isVi ? 'Tiết kiệm (6%/năm)' : 'Bank (6%/yr)'}</div>
                      <div className="text-lg font-extrabold font-mono text-[var(--text-primary)] tabular-nums">
                        {Math.round(vnBenchmarkComparison.simulatedBankValueVnd / 1e6).toLocaleString('vi-VN')} tr ₫
                      </div>
                      <div className="font-mono text-[11px] font-bold">
                        <span className="text-[#16865C]">+{vnBenchmarkComparison.bankRoiPct.toFixed(1)}%</span>{' '}
                        <span className={vnBenchmarkComparison.alphaVsBankPct >= 0 ? 'text-[#16865C]' : 'text-[#DC5757]'}>
                          ({vnBenchmarkComparison.alphaVsBankPct >= 0 ? '+' : ''}{vnBenchmarkComparison.alphaVsBankPct.toFixed(1)}%)
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* VN Assets in BTC */}
                <div className="space-y-2 pt-3 border-t border-[var(--border-card)]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 data-testid="vietnam-assets-btc-card" className="text-sm font-bold text-[var(--text-primary)]">
                      {isVi ? 'Định giá tài sản Việt bằng BTC' : 'Vietnam Assets in BTC'}
                    </h3>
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
                  </div>
                  <div className="divide-y divide-[var(--border-card)] text-xs">
                    {vnAssetsInBtc.map((row) => (
                      <div key={row.id} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-[var(--text-primary)]">{isVi ? row.labelVi : row.labelEn}</div>
                          <div className="text-[10.5px] text-[var(--text-muted)]">{isVi ? row.provenanceNoteVi : row.provenanceNoteEn}</div>
                        </div>
                        <div className="text-right font-mono tabular-nums">
                          <div className="font-extrabold text-[#2563EB] dark:text-blue-400">{row.priceBtc.toFixed(4)} BTC</div>
                          <div className="text-[10.5px] text-[var(--text-muted)]">{(row.priceSats / 1e6).toFixed(2)}M sats</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Counter-Cyclical Multi-Asset Rebalancer */}
                <div className="space-y-3 pt-3 border-t border-[var(--border-card)]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-[var(--text-primary)]">
                        {isVi ? 'Tái cân bằng đa tài sản (Mô phỏng)' : 'Multi-Asset Rebalancer (Sim)'}
                      </h3>
                      <p className="text-[11px] text-[var(--text-secondary)]">
                        {isVi ? vnMultiAssetPlan.regimeLabelVi : vnMultiAssetPlan.regimeLabelEn}
                      </p>
                    </div>
                    <div className="inline-flex rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-0.5 text-[11px]">
                      {([
                        { id: 'conservative', vi: 'Thận trọng', en: 'Safe' },
                        { id: 'balanced', vi: 'Cân bằng', en: 'Balanced' },
                        { id: 'growth', vi: 'Tăng trưởng', en: 'Growth' },
                      ] as const).map((prof) => (
                        <button
                          key={prof.id}
                          type="button"
                          onClick={() => setVnRiskProfile(prof.id)}
                          className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                            vnRiskProfile === prof.id ? 'bg-[#2563EB] text-white' : 'text-[var(--text-muted)]'
                          }`}
                        >
                          {isVi ? prof.vi : prof.en}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <label className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-2.5 flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--text-secondary)]">{isVi ? 'Vàng SJC (USD)' : 'SJC Gold (USD)'}</span>
                      <input
                        type="number"
                        min={0}
                        step={250}
                        value={sjcGoldInputUsd}
                        onChange={(e) => setSjcGoldInputUsd(Math.max(0, Number(e.target.value) || 0))}
                        className="w-24 px-2 py-1 rounded bg-[var(--bg-surface)] border border-[var(--border-card)] font-mono font-bold text-right text-[var(--text-primary)]"
                      />
                    </label>
                    <label className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-2.5 flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--text-secondary)]">{isVi ? 'Tiền gửi VND (USD)' : 'VND Savings (USD)'}</span>
                      <input
                        type="number"
                        min={0}
                        step={250}
                        value={vndSavingsInputUsd}
                        onChange={(e) => setVndSavingsInputUsd(Math.max(0, Number(e.target.value) || 0))}
                        className="w-24 px-2 py-1 rounded bg-[var(--bg-surface)] border border-[var(--border-card)] font-mono font-bold text-right text-[var(--text-primary)]"
                      />
                    </label>
                  </div>
                  <div tabIndex={0} role="region" aria-label={isVi ? 'Bảng cân bằng đa tài sản' : 'Multi-asset rebalance table'} className="quant-table-wrapper">
                    <table className="w-full text-xs text-left">
                      <thead>
                        <tr className="border-b border-[var(--border-card)] text-[11px] font-bold text-[var(--text-muted)]">
                          <th className="py-2 px-3">{isVi ? 'Tài sản' : 'Asset'}</th>
                          <th className="py-2 px-3 text-right">{isVi ? 'Hiện tại' : 'Current'}</th>
                          <th className="py-2 px-3 text-right">%</th>
                          <th className="py-2 px-3 text-right">{isVi ? 'Mục tiêu' : 'Target'}</th>
                          <th className="py-2 px-3 text-right">Δ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-card)]">
                        {vnMultiAssetPlan.rows.map((row) => (
                          <tr key={row.key}>
                            <th className="py-2 px-3 font-semibold text-[var(--text-primary)]">{isVi ? row.labelVi : row.labelEn}</th>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-[var(--text-secondary)]">{fmtMoney(row.currentUsd)}</td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">{row.currentPct.toFixed(1)}%</td>
                            <td className="py-2 px-3 text-right font-mono font-bold text-[#2563EB] tabular-nums">{row.targetPct}%</td>
                            <td className="py-2 px-3 text-right font-mono font-bold tabular-nums">
                              {row.action === 'HOLD' ? (
                                <span className="text-[var(--text-muted)]">{isVi ? 'Giữ' : 'Hold'}</span>
                              ) : row.action === 'BUY' ? (
                                <span className="text-[#16865C]">+{fmtMoney(row.deltaUsd)}</span>
                              ) : (
                                <span className="text-[#D97706]">-{fmtMoney(Math.abs(row.deltaUsd))}</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Right Sticky Column: Cold Wallet Fee & Security Checklist */}
        <div className="lg:col-span-4 lg:sticky lg:top-[calc(var(--terminal-header-h,96px)+12px)] self-start space-y-4">
          <SectionCard
            bodyClassName="p-4 space-y-3"
            title={isVi ? 'Khi Nào Nên Rút Ví Lạnh?' : 'Cold Wallet Withdrawal'}
            action={<TrafficLightBadge tone="info" showDot={false}>{isVi ? 'Ước tính' : 'Est.'}</TrafficLightBadge>}
          >
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3">
                <div className="text-[11px] text-[var(--text-muted)]">{isVi ? 'Phí mạng' : 'Fee rate'}</div>
                <div className="text-lg font-extrabold font-mono text-[var(--text-primary)] tabular-nums mt-0.5">
                  {feeSat} sat/vB
                </div>
              </div>
              <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3">
                <div className="text-[11px] text-[var(--text-muted)]">{isVi ? '~1 lần chuyển' : '~1 tx cost'}</div>
                <div className="text-lg font-extrabold font-mono text-[#16865C] tabular-nums mt-0.5">
                  ~${estTxUsd.toFixed(2)}
                </div>
                <div className="text-[10px] font-mono text-[var(--text-muted)]">≈ {estTxVnd.toLocaleString('vi-VN')} ₫</div>
              </div>
            </div>

            <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)]/60 p-3 text-xs text-[var(--text-secondary)] space-y-1">
              <div className="font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#16865C]" />
                <span>{isVi ? 'Quy tắc gom UTXO:' : 'UTXO rule:'}</span>
              </div>
              <p className="leading-relaxed">
                {isVi
                  ? 'Gom đến tối thiểu $300–$500 trên sàn rồi rút 1 lần khi phí < 10 sat/vB (140 vB ước tính).'
                  : 'Batch $300–$500 before withdrawing at < 10 sat/vB (140 vB est.).'}
              </p>
            </div>

            <button
              type="button"
              onClick={() => setSelfCustodyModalOpen(true)}
              className="w-full py-2.5 px-3 rounded-lg bg-[#172B45] dark:bg-[#2563EB] hover:opacity-95 text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Shield className="w-4 h-4" />
              <span>{isVi ? 'Checklist Bảo Mật Ví Lạnh (6 Bước)' : '6-Step Cold Wallet Checklist'}</span>
            </button>

            {binancePortfolio?.connected && (
              <button
                type="button"
                onClick={() => void fetchBinancePortfolio()}
                className="w-full py-2 px-3 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] text-xs font-semibold text-[var(--text-secondary)] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isBinanceSyncing ? 'animate-spin' : ''}`} />
                <span>{isVi ? 'Làm mới số dư Binance' : 'Refresh Binance'}</span>
              </button>
            )}

            {vaultMeta.hasVault && !isVaultLocked && (
              <button
                type="button"
                onClick={() => lockVaultNow()}
                className="w-full py-2 px-3 rounded-lg border border-[#D97706]/35 bg-[#D97706]/10 text-xs font-semibold text-[#B45309] dark:text-amber-300 inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>{isVi ? 'Khóa Két RAM Ngay' : 'Lock RAM Vault Now'}</span>
              </button>
            )}
          </SectionCard>
        </div>
      </div>
    </div>
  );
};
