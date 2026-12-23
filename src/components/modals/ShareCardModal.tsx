import React, { useEffect, useRef, useState } from 'react';
import { toPng } from 'html-to-image';
import { useTerminalStore } from '../../store/useTerminalStore';
import { useLiveV3Allocation } from '../../lib/useLiveV3Allocation';
import { EDGE_WORKER_BASE } from '../../infrastructure/api/edgeQuantClient';
import {
  formatUSD,
  formatPercent,
  formatSats,
} from '../../lib/formatters';
import { t } from '../../lib/i18n';
import {
  X,
  Download,
  Share2,
  Sparkles,
  Check,
  Copy,
  Zap,
  ShieldCheck,
  ExternalLink,
} from 'lucide-react';

interface LiveProofStamp {
  bitcoinBlockHeight: number | null;
  otsStatus: string | null;
  ledgerCount: number;
  merkleRoot: string | null;
}

export const ShareCardModal: React.FC = () => {
  const isOpen = useTerminalStore((s) => s.shareCardModalOpen);
  const setIsOpen = useTerminalStore((s) => s.setShareCardModalOpen);
  const result = useTerminalStore((s) => s.backtestResult);
  const ticker = useTerminalStore((s) => s.ticker);
  const confluence = useTerminalStore((s) => s.confluenceResult);
  const quantMaster = useTerminalStore((s) => s.quantMaster);
  const params = useTerminalStore((s) => s.backtestParams);
  const locale = useTerminalStore((s) => s.locale);
  const resolvedTheme = useTerminalStore((s) => s.resolvedTheme);
  const { v3Allocation, isAllocationHydrated } = useLiveV3Allocation();

  const cardRef = useRef<HTMLDivElement>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedOg, setCopiedOg] = useState(false);
  const [proofStamp, setProofStamp] = useState<LiveProofStamp | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    void fetch(`${EDGE_WORKER_BASE}/api/v1/og-card?format=json`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: LiveProofStamp | null) => {
        if (!cancelled && data) setProofStamp(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  React.useEffect(() => {
    if (!isOpen) return;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = 'unset';
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, setIsOpen]);

  if (!isOpen) return null;

  const btc = result.btcPortfolio;
  const gold = result.goldPortfolio;
  const bank = result.bankPortfolio;

  const handleDownloadPng = async () => {
    if (!cardRef.current) return;
    try {
      setIsExporting(true);
      const dataUrl = await toPng(cardRef.current, {
        cacheBust: true,
        pixelRatio: 2,
        style: {
          fontFamily: '"Inter", "Be Vietnam Pro", system-ui, -apple-system, sans-serif',
        },
      });
      const link = document.createElement('a');
      link.download = `BTC_Macro_Alpha_Card_${Date.now()}.png`;
      link.href = dataUrl;
      link.click();
    } catch (err) {
      console.error('Failed to export PNG', err);
    } finally {
      setIsExporting(false);
    }
  };

  const ogCardUrl = `${EDGE_WORKER_BASE}/api/v1/og-card?lang=${locale}&theme=${resolvedTheme}`;

  const handleCopyLink = () => {
    navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleCopyOgCard = () => {
    const absUrl =
      ogCardUrl.startsWith('/') && typeof window !== 'undefined'
        ? `${window.location.origin}${ogCardUrl}`
        : ogCardUrl;
    navigator.clipboard.writeText(absUrl);
    setCopiedOg(true);
    setTimeout(() => setCopiedOg(false), 2000);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) setIsOpen(false);
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fadeIn"
    >
      <div className="bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-card)] rounded-3xl max-w-xl w-full p-6 sm:p-7 shadow-2xl relative font-sans">
        <button
          type="button"
          aria-label={locale === 'vi' ? 'Đóng' : 'Close'}
          onClick={() => setIsOpen(false)}
          className="absolute top-5 right-5 text-[var(--text-muted)] hover:text-[var(--text-primary)] p-2 rounded-xl hover:bg-[var(--bg-elevated)] transition-colors focus-visible:ring-2 focus-visible:ring-[#7C3AED] focus-visible:outline-none cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        <h3 id="share-modal-title" className="text-sm font-extrabold text-[var(--text-primary)] uppercase tracking-wider mb-1 flex items-center gap-2">
          <Share2 className="w-4 h-4 text-[#7C3AED]" />
          <span>{t('modalShareTitle', locale)}</span>
        </h3>
        <p className="text-xs text-[var(--text-muted)] mb-4">
          {t('modalShareDesc', locale)}
        </p>

        {/* The Viral Card Container (Rendered to PNG) */}
        <div
          ref={cardRef}
          className="w-full bg-white border-2 border-[#EEF0F5] rounded-2xl p-6 text-[#111827] font-mono shadow-xl relative overflow-hidden"
        >
          {/* Subtle Horizon Pattern */}
          <div className="absolute inset-0 bg-radial-[at_top_right] from-purple-50/40 via-transparent to-transparent opacity-80 pointer-events-none" />

          {/* Header of Card */}
          <div className="flex items-center justify-between border-b border-gray-100 pb-3 mb-4 relative z-10">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-purple-50 border border-purple-200 text-[#7C3AED] flex items-center justify-center font-black text-lg">
                ₿
              </div>
              <div>
                <div className="font-black text-sm tracking-wider text-[#111827]">
                  {t('appTitle', locale)}
                </div>
                <div className="text-[10px] text-gray-500 font-sans">
                  btc.thunderkill016.workers.dev
                </div>
              </div>
            </div>

            <div className="text-right">
              <div className="text-[10px] text-gray-500 uppercase">{t('spotPriceUsd', locale)}</div>
              <div className="text-base font-black text-emerald-700 tabular-nums">
                {formatUSD(ticker.price, 0)}
              </div>
            </div>
          </div>

          {/* Main Hero Metric: ROI Comparison */}
          <div className="bg-[#F8FAFC] border border-[#EEF0F5] rounded-xl p-4 mb-4 relative z-10">
            <div className="text-[11px] text-gray-500 uppercase tracking-wider mb-1 flex items-center justify-between">
              <span>{locale === 'vi' ? 'KẾT QUẢ KIỂM CHỨNG LỢI NHUẬN THỰC' : 'REAL-RETURN BACKTEST OUTCOME'}</span>
              <span className="text-[#7C3AED] font-bold">
                {params.strategy === 'DYNAMIC_CONFLUENCE_DCA'
                  ? t('strategySmartDca', locale)
                  : params.strategy === 'STANDARD_DAILY_DCA'
                  ? t('strategyStandardDca', locale)
                  : t('strategyLumpSum', locale)}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-3 text-center my-3">
              <div
                className={`p-2.5 rounded-xl border ${
                  btc.roiPercent >= 0
                    ? 'bg-emerald-50 border-emerald-200'
                    : 'bg-rose-50 border-rose-200'
                }`}
              >
                <div
                  className={`text-[10px] uppercase font-bold ${
                    btc.roiPercent >= 0 ? 'text-emerald-800' : 'text-rose-800'
                  }`}
                >
                  {t('btcCardTitle', locale)}
                </div>
                <div
                  className={`text-xl font-black mt-1 ${
                    btc.roiPercent >= 0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {formatPercent(btc.roiPercent)}
                </div>
                <div className="text-[10px] text-gray-700 mt-0.5 font-bold">
                  {formatUSD(btc.currentValueUsd)}
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200">
                <div className="text-[10px] text-amber-800 uppercase font-bold">{t('sjcCardTitle', locale)}</div>
                <div className="text-xl font-black text-amber-700 mt-1">
                  {formatPercent(gold.roiPercent)}
                </div>
                <div className="text-[10px] text-gray-700 mt-0.5">
                  {formatUSD(gold.currentValueUsd)}
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-gray-100 border border-gray-200">
                <div className="text-[10px] text-gray-600 uppercase font-bold">{t('bankCardTitle', locale)}</div>
                <div className="text-xl font-black text-gray-800 mt-1">
                  {formatPercent(bank.roiPercent)}
                </div>
                <div className="text-[10px] text-gray-600 mt-0.5">
                  {formatUSD(bank.currentValueUsd)}
                </div>
              </div>
            </div>

            {btc.extraSatsFromSmartDca > 0 && (
              <div className="mb-2 p-1.5 rounded-lg bg-purple-50 border border-purple-200 text-[10px] text-[#7C3AED] flex items-center justify-between">
                <span className="flex items-center gap-1 font-semibold">
                  <Zap className="w-3 h-3 text-[#7C3AED]" />
                  <span>{t('smartDcaAlphaNote', locale)}:</span>
                </span>
                <strong className="text-purple-800 font-bold">
                  +{btc.extraSatsFromSmartDca.toLocaleString()} sats (+{btc.alphaPercentOverStandard}%)
                </strong>
              </div>
            )}

            <div className="flex justify-between items-center text-[11px] text-gray-600 border-t border-gray-200 pt-2 mt-1">
              <span>{locale === 'vi' ? 'Đã tích lũy:' : 'Accumulated:'} <strong className="text-[#7C3AED] font-bold">{formatSats(btc.totalBtcAccumulated)}</strong></span>
              <span>{locale === 'vi' ? 'Tổng vốn:' : 'Total Invested:'} <strong className="text-[#111827] font-bold">{formatUSD(btc.totalInvestedUsd)}</strong></span>
            </div>
          </div>

          {/* Quant Accumulation Matrix Badge */}
          <div className="flex items-center justify-between p-3 rounded-xl bg-[#F8FAFC] border border-[#EEF0F5] relative z-10 text-xs">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#7C3AED]" />
              <div>
                <div className="font-bold text-[#111827]">
                  {locale === 'vi' ? 'ĐIỂM HỢP LƯU CHU KỲ 6 TRỤ CỘT (SSOT)' : '6-PILLAR CYCLE CONFLUENCE (SSOT)'}
                </div>
                <div className="text-[10px] text-gray-500 font-sans">
                  Mod-AHR999 (25%) • 4-Level Floor (20%) • Cointime (15%) • Miner/ARK (15%) • 380D Window (15%) • F&amp;G/M2 (10%)
                </div>
              </div>
            </div>
            <div className="text-right">
              <span
                className="text-lg font-black"
                style={{ color: confluence.zoneColor }}
              >
                {Math.round(quantMaster?.masterScore ?? confluence.totalScore)}/100
              </span>
              <div className="text-[10px] font-mono font-bold text-[#2563EB]">
                Kernel v3.0: {v3Allocation.valuationMultiplier.toFixed(2)}×
              </div>
              <div
                className="text-[10px] font-bold"
                style={{ color: confluence.zoneColor }}
              >
                {confluence.zone === 'GENERATIONAL_BUY'
                  ? t('zoneGenerationalBuy', locale)
                  : confluence.zone === 'STRONG_ACCUMULATION'
                  ? t('zoneStrongAccumulation', locale)
                  : confluence.zone === 'REGULAR_DCA'
                  ? t('zoneRegularDca', locale)
                  : confluence.zone === 'HOLD_REDUCE'
                  ? t('zoneDefensive', locale)
                  : t('zoneEuphoria', locale)}
              </div>
            </div>
          </div>

          {/* Bitcoin Block OpenTimestamps Proof Stamp */}
          <div className="mt-3 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2 relative z-10 text-[10px]">
            <div className="flex items-center gap-1.5 text-emerald-800 font-bold">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>
                {proofStamp?.otsStatus === 'BITCOIN_BLOCK_CONFIRMED' && proofStamp.bitcoinBlockHeight
                  ? locale === 'vi'
                    ? `ĐÃ KHẮC BITCOIN BLOCK #${proofStamp.bitcoinBlockHeight.toLocaleString('en-US')} (OpenTimestamps)`
                    : `BITCOIN BLOCK #${proofStamp.bitcoinBlockHeight.toLocaleString('en-US')} CONFIRMED (OTS)`
                  : locale === 'vi'
                    ? 'SỔ DỰ BÁO SHA-256 & OPENTIMESTAMPS (/verify)'
                    : 'SHA-256 FORECAST LEDGER & OPENTIMESTAMPS (/verify)'}
              </span>
            </div>
            <span className="text-emerald-700 font-mono font-semibold shrink-0">
              {proofStamp?.merkleRoot
                ? `Merkle ${proofStamp.merkleRoot.slice(0, 10)}…`
                : 'WebCrypto SSOT'}
            </span>
          </div>

          {/* Footer Watermark */}
          <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between text-[10px] text-gray-500 relative z-10 font-sans">
            <span>
              btc.thunderkill016.workers.dev · Hard Gate {isAllocationHydrated ? v3Allocation.valuationMultiplier.toFixed(2)+'×' : '—'}
            </span>
            <span>@AtorynBot • /verify</span>
          </div>
        </div>

        {/* Modal Buttons */}
        <div className="flex flex-wrap items-center justify-end gap-2.5 mt-5 font-sans text-xs">
          <a
            href={ogCardUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="px-3.5 py-2.5 min-h-[40px] rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5 transition-colors font-semibold focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:outline-none"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>{locale === 'vi' ? 'OG Card Live' : 'Live OG Card'}</span>
          </a>

          <button
            type="button"
            onClick={handleCopyOgCard}
            className="px-3.5 py-2.5 min-h-[40px] rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] border border-[var(--border-card)] text-[var(--text-primary)] flex items-center gap-1.5 transition-colors font-semibold focus-visible:ring-2 focus-visible:ring-[#7C3AED] focus-visible:outline-none"
          >
            {copiedOg ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedOg ? (locale === 'vi' ? 'Đã copy OG!' : 'OG Copied!') : (locale === 'vi' ? 'Copy Link OG' : 'Copy OG URL')}</span>
          </button>

          <button
            type="button"
            onClick={handleCopyLink}
            className="px-3.5 py-2.5 min-h-[40px] rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] border border-[var(--border-card)] text-[var(--text-primary)] flex items-center gap-1.5 transition-colors font-semibold focus-visible:ring-2 focus-visible:ring-[#7C3AED] focus-visible:outline-none"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? (locale === 'vi' ? 'Đã sao chép!' : 'Copied!') : (locale === 'vi' ? 'Copy Link Web' : 'Copy Web Link')}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadPng}
            disabled={isExporting}
            className="px-5 py-2.5 min-h-[40px] rounded-xl bg-[#7C3AED] hover:bg-purple-700 text-white font-bold flex items-center gap-2 shadow-lg shadow-purple-500/20 transition-all focus-visible:ring-2 focus-visible:ring-[#7C3AED] focus-visible:outline-none disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            <span>{isExporting ? (locale === 'vi' ? 'Đang tạo PNG...' : 'Generating PNG...') : (locale === 'vi' ? 'Tải Ảnh PNG' : 'Download PNG')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
