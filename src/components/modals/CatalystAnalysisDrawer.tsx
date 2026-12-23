import { useReferenceLabel } from '../../shared/ui/CanonicalLevels';
import React, { useEffect, useMemo } from 'react';
import {
  Activity,
  ExternalLink,
  Layers,
  ShieldCheck,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Minus,
  X,
} from 'lucide-react';
import type { RealNewsItem } from '../../infrastructure/api/realDataService';
import { useTerminalStore } from '../../store/useTerminalStore';
import { useLiveV3Allocation } from '../../lib/useLiveV3Allocation';
import { describeCycleScore } from '../../lib/plainQuantCopy';
import { computeClientCatalystAxes } from '../../lib/catalystImpactEngine';
import { formatSignedPct, timeAgo } from '../../lib/formatters';

interface Props {
  item: RealNewsItem;
  onClose: () => void;
}

const ALLOWED_HOSTS = [
  'cointelegraph.com',
  'bitcoinmagazine.com',
  'coindesk.com',
  'theblock.co',
  'decrypt.co',
  'blockworks.co',
  'federalreserve.gov',
  'sec.gov',
  'thunderfeed.thunderkill016.workers.dev',
];

function sanitizeHref(raw?: string): string {
  if (!raw) return 'https://thunderfeed.thunderkill016.workers.dev';
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:') return 'https://thunderfeed.thunderkill016.workers.dev';
    const host = u.hostname.toLowerCase();
    return ALLOWED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))
      ? u.toString()
      : 'https://thunderfeed.thunderkill016.workers.dev';
  } catch {
    return 'https://thunderfeed.thunderkill016.workers.dev';
  }
}

function formatCategoryLabel(category: string | undefined, isVi: boolean): string {
  switch (category) {
    case 'FED_MACRO':
      return isVi ? 'VĨ MÔ & FED' : 'FED & MACRO';
    case 'ETF_INSTITUTIONAL':
      return isVi ? 'DÒNG TIỀN ETF' : 'ETF FLOWS';
    case 'REGULATION_SEC':
      return isVi ? 'PHÁP LÝ & SEC' : 'REGULATION';
    case 'ONCHAIN_MINING':
      return isVi ? 'ON-CHAIN & ĐÀO' : 'ON-CHAIN';
    default:
      return isVi ? 'THỊ TRƯỜNG BTC' : 'BTC MARKET';
  }
}

function BiasBadge({ bias, isVi }: { bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL'; isVi: boolean }) {
  if (bias === 'BULLISH') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold whitespace-nowrap shrink-0 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
        <TrendingUp className="w-3 h-3 shrink-0" aria-hidden="true" />
        {isVi ? 'HỖ TRỢ' : 'BULLISH'}
      </span>
    );
  }
  if (bias === 'BEARISH') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold whitespace-nowrap shrink-0 bg-rose-500/12 text-rose-700 dark:text-rose-300 border border-rose-500/25">
        <TrendingDown className="w-3 h-3 shrink-0" aria-hidden="true" />
        {isVi ? 'ÁP LỰC' : 'BEARISH'}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold whitespace-nowrap shrink-0 bg-[var(--bg-surface)] text-[var(--text-muted)] border border-[var(--border-card)]">
      <Minus className="w-3 h-3 shrink-0" aria-hidden="true" />
      {isVi ? 'TRUNG LẬP' : 'NEUTRAL'}
    </span>
  );
}

export const CatalystAnalysisDrawer: React.FC<Props> = ({ item, onClose }) => {
  const locale = useTerminalStore((s) => s.locale);
  const experienceMode = useTerminalStore((s) => s.experienceMode);
  const ticker = useTerminalStore((s) => s.ticker);
  const macro = useTerminalStore((s) => s.macro);
  const derivatives = useTerminalStore((s) => s.derivatives);
  const instDerivatives = useTerminalStore((s) => s.institutionalDerivatives);
  const openAiWithPrompt = useTerminalStore((s) => s.openAiWithPrompt);
  const { quantData, unified, v3Allocation } = useLiveV3Allocation();

  const isVi = locale === 'vi';
  const isPro = experienceMode === 'pro';
  const axes = useMemo(() => computeClientCatalystAxes(item), [item]);
  const canonicalScore = Math.round(quantData.masterScore);
  const canonicalMult = v3Allocation.valuationMultiplier;
  const canonicalZoneLabel = describeCycleScore(canonicalScore, isVi).badge;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const mvrv = unified.mvrv;
  const sthCostBasis = useReferenceLabel('sth',isVi);
  const etf7d = macro.etfNetInflow7dUsd;
  const oiUsd = instDerivatives?.summary?.aggregated_oi_usd ?? derivatives.openInterestUsd;
  const funding8hPct =
    instDerivatives?.summary?.avg_funding_8h_pct ??
    (Number.isFinite(derivatives.fundingRate) ? derivatives.fundingRate * 100 : null);

  // Narrative vs Reality Check
  const priceUp = ticker.change24h > 0.4;
  const priceDown = ticker.change24h < -0.4;
  let realityVerdictVi = 'Dữ liệu thực tế đang trung lập so với sắc thái tin tức.';
  if (item.sentiment === 'BULLISH') {
    realityVerdictVi = priceUp
      ? 'Xác nhận thuận chiều: Giá Spot BTC và tâm lý tin tức cùng tích cực.'
      : priceDown
      ? 'Phân kỳ cần thận trọng: Tin tích cực nhưng giá đang điều chỉnh — kiểm tra áp lực bán ETF hoặc đòn bẩy.'
      : isPro
      ? 'Thị trường chưa phản ứng mạnh với tin tích cực này — giữ kỷ luật theo Hard Gate.'
      : 'Thị trường chưa phản ứng mạnh với tin tích cực này — giữ kỷ luật theo bộ phanh an toàn.';
  } else if (item.sentiment === 'BEARISH') {
    realityVerdictVi = priceDown
      ? 'Xác nhận áp lực: Tin rủi ro đi cùng biến động giảm giá — ưu tiên quan sát cụm thanh lý.'
      : priceUp
      ? 'Lực đỡ nội tại mạnh: Bất chấp tin rủi ro, giá BTC vẫn giữ vững hoặc tăng.'
      : 'Thị trường đang hấp thụ thông tin trong biên độ hẹp.';
  }

  const displayTitle = isVi && item.titleVi ? item.titleVi : item.title;
  const displayDesc = isVi && item.descriptionVi ? item.descriptionVi : item.description;
  const sourcesList = item.sources && item.sources.length > 0 ? item.sources : [item.source];

  const handleAskCopilot = () => {
    const prompt = [
      `Phân tích sâu tác động của tin sau tới Bitcoin và chiến lược giải ngân hiện tại:`,
      `Tiêu đề: "${displayTitle}"`,
      `Nguồn: ${sourcesList.join(', ')} (${item.category || 'BITCOIN_MARKET'} · ${item.sentiment || 'NEUTRAL'})`,
      `Dữ liệu thực Terminal: Spot $${Math.round(ticker.price).toLocaleString('en-US')} (${formatSignedPct(ticker.change24h)}), Score ${canonicalScore}/100, MVRV ${mvrv?.toFixed(2) ?? 'N/A'}, ETF 7N ${etf7d == null ? 'N/A' : etf7d.toFixed(1) + 'M USD'}, OI $${(oiUsd / 1e9).toFixed(2)}B, Funding 8h ${funding8hPct?.toFixed(4) ?? 'N/A'}%.`,
    ].join('\n');
    onClose();
    openAiWithPrompt(prompt);
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-end bg-black/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={displayTitle}
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl h-full max-h-screen bg-[var(--bg-surface)] border-l border-[var(--border-card)] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 p-4 sm:p-5 border-b border-[var(--border-card)] bg-[var(--bg-elevated)]">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
              <span className="px-2 py-0.5 rounded bg-[#2563EB]/12 text-[#2563EB] dark:text-blue-300 font-bold whitespace-nowrap">
                {formatCategoryLabel(item.category, isVi)}
              </span>
              {item.impactLevel === 'HIGH' && (
                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 font-bold whitespace-nowrap">
                  {isVi ? 'TÁC ĐỘNG CAO' : 'HIGH IMPACT'}
                </span>
              )}
              <BiasBadge bias={item.sentiment || 'NEUTRAL'} isVi={isVi} />
              <span className="text-[var(--text-muted)]">
                {item.timeMs ? timeAgo(item.timeMs, locale) : item.pubDate?.slice(0, 16)}
              </span>
            </div>
            <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)] leading-snug">
              {displayTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isVi ? 'Đóng hồ sơ phân tích' : 'Close analysis drawer'}
            className="p-1.5 rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5 text-xs">
          {/* Summary & Multi-Source Confirmation */}
          <div className="space-y-2">
            {displayDesc && (
              <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{displayDesc}</p>
            )}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[var(--text-muted)] uppercase">
                <Layers className="w-3 h-3" aria-hidden="true" />
                {isVi ? 'Nguồn xác nhận:' : 'Confirmed by:'}
              </span>
              {sourcesList.map((src) => (
                <span
                  key={src}
                  className="px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[10px] font-semibold text-[var(--text-primary)]"
                >
                  {src}
                </span>
              ))}
            </div>
            {item.titleVi && item.titleVi !== item.title && (
              <details className="pt-1 text-[11px] text-[var(--text-muted)]">
                <summary className="cursor-pointer hover:text-[var(--text-primary)]">
                  {isVi ? 'Xem tiêu đề gốc tiếng Anh' : 'Show original English title'}
                </summary>
                <p className="mt-1 italic">{item.title}</p>
              </details>
            )}
          </div>

          {/* 4-Axis Quant Impact Matrix */}
          <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-4 space-y-3">
            <div className="flex items-center gap-1.5 font-bold text-[var(--text-primary)] text-xs">
              <Activity className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
              <span>
                {isVi
                  ? 'Ma Trận Truyền Dẫn 4 Trụ Cột Định Lượng BTC'
                  : '4-Axis BTC Quantitative Impact Matrix'}
              </span>
            </div>
            <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
              {axes.transmissionSummaryVi}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {[
                { label: isVi ? '1. Thanh khoản Vĩ mô & Fed' : '1. Macro Liquidity', data: axes.macroLiquidity },
                { label: isVi ? '2. Dòng tiền Spot ETF' : '2. Spot ETF Flows', data: axes.etfInstitutional },
                { label: isVi ? '3. Đòn bẩy Phái sinh' : '3. Derivatives Leverage', data: axes.derivativesLeverage },
                { label: isVi ? '4. Cung–Cầu On-Chain' : '4. On-Chain Supply', data: axes.onchainSupply },
              ].map((row) => (
                <div
                  key={row.label}
                  className="p-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-card)] space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[11px] text-[var(--text-primary)]">{row.label}</span>
                    <BiasBadge bias={row.data.bias} isVi={isVi} />
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)] leading-snug">
                    {row.data.noteVi}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Live Terminal Reality Check */}
          <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-bold text-[var(--text-primary)]">
                <ShieldCheck className="w-4 h-4 text-[#16865C]" aria-hidden="true" />
                <span>
                  {isVi
                    ? 'Đối Chiếu Dữ Liệu Thực Trên Terminal'
                    : 'Live Terminal Reality Check'}
                </span>
              </div>
              <span className="text-[10px] font-mono text-[var(--text-muted)]">SSOT LIVE</span>
            </div>
            <p className="text-[11px] font-semibold text-[var(--text-primary)] bg-[#2563EB]/8 border border-[#2563EB]/20 rounded-lg px-3 py-2">
              {realityVerdictVi}
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono">
              <div className="p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)]">
                <div className="text-[10px] text-[var(--text-muted)]">
                  {isVi && !isPro ? 'Giá Bitcoin' : 'Spot BTC'}
                </div>
                <div className="font-bold text-[var(--text-primary)]">
                  ${Math.round(ticker.price).toLocaleString('en-US')}
                </div>
                <div className={`text-[10px] ${ticker.change24h >= 0 ? 'text-[#16865C]' : 'text-[#DC5757]'}`}>
                  {formatSignedPct(ticker.change24h)} (24h)
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)]">
                <div className="text-[10px] text-[var(--text-muted)]">
                  {isVi && !isPro ? 'Điểm Cơ hội Mua' : '6-Pillar Score'}
                </div>
                <div className="font-bold text-[var(--text-primary)]">{canonicalScore}/100</div>
                <div className="text-[10px] text-[var(--text-muted)] leading-tight line-clamp-2 break-words mt-0.5">
                  {canonicalZoneLabel}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)]">
                <div className="text-[10px] text-[var(--text-muted)]">
                  {isVi && !isPro ? 'Lời/Lỗ TB & Giá vốn NH' : 'MVRV / STH'}
                </div>
                <div className="font-bold text-[var(--text-primary)]">
                  {mvrv != null ? `${mvrv.toFixed(2)}×` : '—'}
                </div>
                <div className="text-[10px] text-[var(--text-muted)]">
                  {isVi && !isPro ? 'Giá vốn: ' : 'STH: '}
                  {sthCostBasis}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)]">
                <div className="text-[10px] text-[var(--text-muted)]">
                  {isVi && !isPro ? 'Quỹ ETF Mỹ (7 ngày)' : 'US Spot ETF 7N'}
                </div>
                <div className={`font-bold ${etf7d == null ? 'text-[var(--text-muted)]' : etf7d >= 0 ? 'text-[#16865C]' : 'text-[#DC5757]'}`}>
                  {etf7d == null ? '—' : etf7d >= 0 ? `+$${etf7d.toFixed(1)}M` : `-$${Math.abs(etf7d).toFixed(1)}M`}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)]">
                <div className="text-[10px] text-[var(--text-muted)]">
                  {isVi && !isPro ? 'Đòn bẩy & Phí giữ lệnh' : 'OI / Funding 8h'}
                </div>
                <div className="font-bold text-[var(--text-primary)]">
                  ${(oiUsd / 1e9).toFixed(2)}B
                </div>
                <div className="text-[10px] text-[var(--text-muted)]">
                  {funding8hPct != null ? `${funding8hPct >= 0 ? '+' : ''}${funding8hPct.toFixed(4)}%` : '—'}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)]">
                <div className="text-[10px] text-[var(--text-muted)]">
                  {isVi && !isPro ? 'Hệ số Mua Gợi ý' : 'Hard Gate v6.1'}
                </div>
                <div className="font-bold text-[#2563EB]">
                  {canonicalMult.toFixed(2)}× DCA
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="p-4 border-t border-[var(--border-card)] bg-[var(--bg-elevated)] flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleAskCopilot}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white font-bold text-xs cursor-pointer transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isVi ? 'Hỏi AI Copilot phân tích sâu tin này' : 'Ask AI Copilot about this'}</span>
          </button>
          <a
            href={sanitizeHref(item.link)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-semibold text-xs"
          >
            <span>{isVi ? 'Đọc nguồn gốc' : 'Open source'}</span>
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
          </a>
        </div>
      </div>
    </div>
  );
};
