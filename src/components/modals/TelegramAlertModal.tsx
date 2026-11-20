import React, { useState, useEffect, useMemo } from 'react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { formatUSD } from '../../lib/formatters';
import { useUnifiedMetrics } from '../../lib/metricsSelector';
import {
  calculateInstitutionalCommandDesk,
} from '../../domain/quant/institutionalQuantEngine';
import { EDGE_WORKER_BASE } from '../../infrastructure/api/edgeQuantClient';
import { X, Send, Bell, CheckCircle2, MessageSquare, Terminal, ExternalLink } from 'lucide-react';

interface TelegramCommandSpec {
  cmd: string;
  labelVi: string;
  labelEn: string;
}

const BOT_COMMANDS: TelegramCommandSpec[] = [
  { cmd: '/kehoach', labelVi: 'Kế hoạch 3 tầng Limit T1–T3', labelEn: 'V3 3-Tier Limit Plan' },
  { cmd: '/vilanh', labelVi: 'Ví lạnh Watch-Only & UTXO', labelEn: 'Cold Vault & UTXO Fee' },
  { cmd: '/score', labelVi: 'Kelly Vol & Sàn 3 Lớp', labelEn: 'Kelly & 3-Floor Score' },
  { cmd: '/share', labelVi: 'Thẻ Proof & Bitcoin Block', labelEn: 'Bitcoin Proof OG Card' },
  { cmd: '/radar', labelVi: 'Radar 4 Pha & Nón OU 90D', labelEn: '4-State Markov & OU' },
  { cmd: '/stress -30', labelVi: 'Stress-Test sập -30%', labelEn: '-30% Tail Stress Test' },
  { cmd: '/exit', labelVi: 'Thang Chốt Lời Lai (STH)', labelEn: 'Hybrid Scale-Out Plan' },
  { cmd: '/macro', labelVi: 'Vĩ mô FRED M2 & Deribit', labelEn: 'FRED Macro & Options' },
  { cmd: '/vi', labelVi: 'Danh mục Spot & PnL', labelEn: 'Spot Wallet & PnL' },
  { cmd: '/ai', labelVi: 'Hỏi AI Copilot trực tiếp', labelEn: 'Ask AI Copilot' },
];

export const TelegramAlertModal: React.FC = () => {
  const isOpen = useTerminalStore((s) => s.telegramModalOpen);
  const setIsOpen = useTerminalStore((s) => s.setTelegramModalOpen);
  const locale = useTerminalStore((s) => s.locale);
  const ticker = useTerminalStore((s) => s.ticker);
  const confluence = useTerminalStore((s) => s.confluenceResult);
  const derivatives = useTerminalStore((s) => s.derivatives);
  const macro = useTerminalStore((s) => s.macro);
  const realCyclePoints = useTerminalStore((s) => s.realCyclePoints);
  const unified = useUnifiedMetrics();

  const institutional = useMemo(
    () => calculateInstitutionalCommandDesk(unified.institutionalInput),
    [unified.institutionalInput]
  );

  const [telegramHandle, setTelegramHandle] = useState('');
  const [alertBearTrap, setAlertBearTrap] = useState(true);
  const [alertMempoolFee, setAlertMempoolFee] = useState(true);
  const [alertDcaSignal, setAlertDcaSignal] = useState(true);
  const [markovFloorAlert, setMarkovFloorAlert] = useState(true);
  const [hybridScaleOutAlert, setHybridScaleOutAlert] = useState(true);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [backendSynced, setBackendSynced] = useState<'idle' | 'synced' | 'offline'>('idle');
  const [cooldownRemainingHours, setCooldownRemainingHours] = useState<number>(0);

  // 6-hour rate limiting & deduplication key (anti-duplicate)
  const todayUtc = new Date().toISOString().slice(0, 10);
  const dedupKey = `alert_${todayUtc}_${institutional.regimeResult.regime}_${Math.floor(unified.confluenceScore / 5) * 5}`;

  useEffect(() => {
    if (!isOpen) return;
    const savedHandle = localStorage.getItem('btc_telegram_handle');
    if (savedHandle) setTelegramHandle(savedHandle);

    const lastSentStr = localStorage.getItem('btc_telegram_last_sent');
    if (lastSentStr) {
      const lastSentTime = parseInt(lastSentStr, 10);
      const elapsedHours = (Date.now() - lastSentTime) / (1000 * 60 * 60);
      if (elapsedHours < 6) {
        setCooldownRemainingHours(Math.max(0, 6 - elapsedHours));
      } else {
        setCooldownRemainingHours(0);
      }
    }
  }, [isOpen]);

  useEffect(() => {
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

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedHandle = telegramHandle.trim();
    if (!cleanedHandle) return;
    localStorage.setItem('btc_telegram_handle', cleanedHandle);
    localStorage.setItem('btc_telegram_last_sent', Date.now().toString());
    localStorage.setItem('btc_telegram_last_dedup_key', dedupKey);
    localStorage.setItem(
      'btc_telegram_channels',
      JSON.stringify({
        alertBearTrap,
        alertMempoolFee,
        alertDcaSignal,
        markovFloorAlert,
        hybridScaleOutAlert,
      })
    );
    setBackendSynced('idle');
    setIsSubmitted(true);

    // Non-blocking registration with Cloudflare Worker D1 alert_subscribers
    void (async () => {
      try {
        const res = await fetch(`${EDGE_WORKER_BASE}/api/alerts/subscribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chatId: cleanedHandle,
            minConfluenceScore: alertDcaSignal || markovFloorAlert ? 65 : 75,
            maxMempoolFee: alertMempoolFee ? 15 : 5,
          }),
        });
        setBackendSynced(res.ok ? 'synced' : 'offline');
      } catch {
        setBackendSynced('offline');
      }
    })();

    setTimeout(() => {
      setIsSubmitted(false);
      setIsOpen(false);
    }, 2400);
  };

  const isVi = locale === 'vi';
  const sthTrailingStopPrice = Math.round((unified.sthCostBasis || 74500) * 1.12);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="telegram-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) setIsOpen(false);
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--backdrop)] backdrop-blur-sm animate-fadeIn"
    >
      <div className="bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-card)] rounded-3xl max-w-xl w-full p-6 sm:p-7 shadow-2xl relative font-sans text-xs max-h-[92vh] overflow-y-auto custom-scrollbar">
        {/* Close button */}
        <button
          type="button"
          aria-label={isVi ? 'Đóng cửa sổ' : 'Close modal'}
          onClick={() => setIsOpen(false)}
          className="absolute top-5 right-5 text-[var(--text-muted)] hover:text-[var(--text-primary)] p-2 rounded-xl hover:bg-[var(--bg-subtle)] transition-colors focus-visible:ring-2 focus-visible:ring-[#7C3AED] focus-visible:outline-none"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Header */}
        <div className="flex items-center gap-3 mb-2 pr-8">
          <div className="w-10 h-10 rounded-2xl bg-purple-500/10 border border-purple-500/25 text-[#7C3AED] dark:text-[#A78BFA] flex items-center justify-center shadow-xs shrink-0">
            <Send className="w-5 h-5" />
          </div>
          <div>
            <h3 id="telegram-modal-title" className="text-base font-extrabold text-[var(--text-primary)] tracking-tight">
              {isVi ? 'Báo Động Thực Thi & Bot @AtorynBot v8.0' : 'Execution Telegram Bot & Alerts v8.0'}
            </h3>
            <span className="text-xs text-[var(--text-muted)] font-medium">
              {isVi
                ? 'Cảnh báo chạm Limit Tier 2/3, Ví lạnh /vilanh, Proof Card & đồng bộ 1:1 từ Edge Worker'
                : 'Limit Tier 2/3 Touch Alerts, Watch-Only Cold Vault (/vilanh), Proof Card & 1:1 Edge SSOT'}
            </span>
          </div>
        </div>

        {isSubmitted ? (
          <div className="py-8 text-center space-y-3 bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-5 mt-3">
            <CheckCircle2 className="w-12 h-12 text-emerald-500 mx-auto animate-bounce" />
            <h4 className="text-sm font-bold text-[var(--text-primary)]">
              {isVi ? 'Đăng Ký Nhận Báo Động v7.0 Thành Công!' : 'v7.0 Institutional Alert Subscription Confirmed!'}
            </h4>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed font-mono">
              {isVi
                ? `Bot @AtorynBot đã liên kết với ${telegramHandle}${backendSynced === 'synced' ? ' (đã lưu vào Cloudflare D1 Edge)' : ''}. Bạn có thể chat trực tiếp câu hỏi bất kỳ với AI Copilot trên Telegram.`
                : `@AtorynBot linked to ${telegramHandle}${backendSynced === 'synced' ? ' (synced to Cloudflare D1 Edge)' : ''}. Chat any natural-language question directly with the Telegram AI Copilot.`}
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4 mt-3">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="telegram-handle" className="text-xs font-semibold text-[var(--text-secondary)] uppercase">
                  {isVi ? 'TÀI KHOẢN HOẶC CHAT ID TELEGRAM CỦA BẠN' : 'YOUR TELEGRAM USERNAME OR CHAT ID'}
                </label>
                <a
                  href="https://t.me/AtorynBot"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#7C3AED] dark:text-[#A78BFA] hover:underline"
                >
                  <span>@AtorynBot</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              <input
                id="telegram-handle"
                type="text"
                placeholder={isVi ? 'VD: 123456789 hoặc @username' : 'e.g. 123456789 or @username'}
                required
                value={telegramHandle}
                onChange={(e) => setTelegramHandle(e.target.value)}
                className="w-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-xl p-3 text-[var(--text-primary)] focus:outline-none focus:border-[#7C3AED] text-xs font-mono font-bold"
              />
              <span className="text-[11px] text-[var(--text-muted)] mt-1 block">
                {isVi
                  ? 'Lưu trực tiếp xuống Cloudflare D1 (Read-Only Push). Nhắn /start tới @AtorynBot để lấy Chat ID tức thì.'
                  : 'Persisted to Cloudflare D1 Edge Worker (Zero-custody). Send /start to @AtorynBot first to activate DM push.'}
              </span>
            </div>

            {/* Alert Channel Toggles (5 Institutional Channels — Compact 2-Column Grid) */}
            <div className="space-y-2 pt-1 font-sans">
              <span className="text-xs font-semibold text-[var(--text-secondary)] uppercase block mb-1">
                {isVi ? '5 KÊNH BÁO ĐỘNG ĐỊNH LƯỢNG INSTITUTIONAL:' : '5 INSTITUTIONAL QUANT ALERT CHANNELS:'}
              </span>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] cursor-pointer hover:border-[#7C3AED]/40 transition-colors">
                  <input
                    type="checkbox"
                    checked={markovFloorAlert}
                    onChange={(e) => setMarkovFloorAlert(e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-[#7C3AED] rounded cursor-pointer shrink-0"
                  />
                  <div className="text-xs min-w-0">
                    <div className="font-bold text-[var(--text-primary)] leading-snug">
                      🔮 {isVi ? 'Chuyển Pha Markov & Sàn 3 Lớp' : 'Markov Shift & 3-Layer Floors'}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] font-normal leading-snug mt-0.5">
                      {isVi
                        ? `200W MA ${formatUSD(unified.floorSma200w, 0)} • TMM ${formatUSD(unified.trueMarketMeanPrice, 0)} • RP ${formatUSD(unified.realizedPrice, 0)}`
                        : `Triggers on 200W MA, TMM (${formatUSD(unified.trueMarketMeanPrice, 0)}) or RP touch`}
                    </div>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] cursor-pointer hover:border-[#7C3AED]/40 transition-colors">
                  <input
                    type="checkbox"
                    checked={hybridScaleOutAlert}
                    onChange={(e) => setHybridScaleOutAlert(e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-[#7C3AED] rounded cursor-pointer shrink-0"
                  />
                  <div className="text-xs min-w-0">
                    <div className="font-bold text-[var(--text-primary)] leading-snug">
                      🎯 {isVi ? 'Chốt Lời Lai & Chặn STH 155D' : 'Hybrid Scale-Out & STH 155D Stop'}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] font-normal leading-snug mt-0.5">
                      {isVi
                        ? `MVRV 1.85x/2.15x & Trailing Stop Tầng 3–4 (Chặn ${formatUSD(sthTrailingStopPrice, 0)})`
                        : `MVRV Tier 1–2 lock + STH Trailing Floor (${formatUSD(sthTrailingStopPrice, 0)})`}
                    </div>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] cursor-pointer hover:border-[#7C3AED]/40 transition-colors">
                  <input
                    type="checkbox"
                    checked={alertBearTrap}
                    onChange={(e) => setAlertBearTrap(e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-[#7C3AED] rounded cursor-pointer shrink-0"
                  />
                  <div className="text-xs min-w-0">
                    <div className="font-bold text-[var(--text-primary)] leading-snug">
                      🛡️ {isVi ? 'Bẫy Giá Gấu (Bear-Trap)' : 'Geopolitical Bear-Trap Alert'}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] font-normal leading-snug mt-0.5">
                      {isVi ? 'Báo động khi tin xấu tạo cú rũ đòn bẩy quá bán' : 'Instant alert on high-leverage panic flush'}
                    </div>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] cursor-pointer hover:border-[#7C3AED]/40 transition-colors">
                  <input
                    type="checkbox"
                    checked={alertMempoolFee}
                    onChange={(e) => setAlertMempoolFee(e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-[#7C3AED] rounded cursor-pointer shrink-0"
                  />
                  <div className="text-xs min-w-0">
                    <div className="font-bold text-[var(--text-primary)] leading-snug">
                      ⛏️ {isVi ? 'Canh Phí Ví Lạnh (Mempool)' : 'Mempool Fee Sniper (<10 sat)'}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] font-normal leading-snug mt-0.5">
                      {isVi ? 'Báo ngay khi phí mạng rơi dưới 10 sat/vB để gộp UTXO' : 'Notify when on-chain fee drops under 10 sat/vB'}
                    </div>
                  </div>
                </label>

                <label className="sm:col-span-2 flex items-start gap-2.5 p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] cursor-pointer hover:border-[#7C3AED]/40 transition-colors">
                  <input
                    type="checkbox"
                    checked={alertDcaSignal}
                    onChange={(e) => setAlertDcaSignal(e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-[#7C3AED] rounded cursor-pointer shrink-0"
                  />
                  <div className="text-xs min-w-0">
                    <div className="font-bold text-[var(--text-primary)] leading-snug">
                      ⚡ {isVi ? 'Chạm Limit Tier 2/3 & Tín Hiệu DCA 3 Tầng (15 phút)' : 'Limit Tier 2/3 Touch Sniper & 3-Tier V3 DCA'}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] font-normal leading-snug mt-0.5">
                      {isVi
                        ? 'Báo ngay khi BTC chạm vùng khớp Limit Tier 2 (Nam châm thanh lý / -4%) hoặc Limit Tier 3 (Sàn On-Chain)'
                        : 'Instant push when Spot enters Tier 2 (Liquidation Magnet / -4%) or Tier 3 (On-Chain Floor) fill zones'}
                    </div>
                  </div>
                </label>
              </div>
            </div>

            {/* Anti-Duplicate & Cooldown Protection Chip */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 p-3 rounded-2xl bg-purple-500/10 border border-purple-500/25 text-[11px] font-mono">
              <span className="text-[var(--text-secondary)]">
                {isVi ? 'Khóa chống lặp (Dedup Key):' : 'Anti-Duplicate Key:'}{' '}
                <strong className="text-[#7C3AED] dark:text-[#A78BFA]">{dedupKey}</strong>
              </span>
              <span className="text-[var(--text-muted)]">
                {cooldownRemainingHours > 0 ? (
                  <span className="text-amber-600 dark:text-amber-400 font-bold">
                    ⏳ Cooldown: {cooldownRemainingHours.toFixed(1)}h
                  </span>
                ) : (
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                    ✓ {isVi ? 'Sẵn sàng gửi (6h/lần)' : 'Ready (6h limit)'}
                  </span>
                )}
              </span>
            </div>

            <button
              type="submit"
              data-testid="telegram-submit-btn"
              className="w-full py-3.5 px-4 rounded-xl bg-[#7C3AED] hover:bg-purple-700 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-purple-500/20 transition-all active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-[#7C3AED] focus-visible:outline-none"
            >
              <Bell className="w-4 h-4" />
              <span>{isVi ? 'Kích Hoạt Bot @AtorynBot & Đồng Bộ D1' : 'Activate @AtorynBot & Sync to D1'}</span>
            </button>

            {/* Quick @AtorynBot v7.0 Slash Command Matrix */}
            <div className="p-3.5 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-card)] space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-[#7C3AED] dark:text-[#A78BFA] font-bold uppercase tracking-wider text-[11px]">
                  <Terminal className="w-3.5 h-3.5" />
                  <span>{isVi ? 'Bảng Lệnh & Chat AI @AtorynBot v8.0' : '@AtorynBot v8.0 Command & AI Copilot Matrix'}</span>
                </div>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-semibold">
                  {isVi ? 'Chat trực tiếp không cần /ai' : 'Direct NL Chat Enabled'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                {BOT_COMMANDS.map((item) => (
                  <div
                    key={item.cmd}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-card)]"
                  >
                    <code className="font-mono font-bold text-[#7C3AED] dark:text-[#A78BFA] shrink-0">
                      {item.cmd}
                    </code>
                    <span className="text-[var(--text-secondary)] truncate">
                      {isVi ? item.labelVi : item.labelEn}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Live Institutional Alert Preview Box (v7.0) */}
            <div className="p-3.5 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-card)] space-y-2 text-xs font-mono">
              <div className="flex items-center gap-2 text-[#7C3AED] dark:text-[#A78BFA] font-bold uppercase tracking-wider">
                <MessageSquare className="w-4 h-4" />
                <span>{isVi ? 'Mẫu Báo Động Institutional v7.0 (Live Preview)' : 'Institutional Alert Format Preview v7.0'}</span>
              </div>
              <div
                data-testid="telegram-v7-preview"
                className="text-[var(--text-primary)] leading-relaxed bg-[var(--bg-surface)] p-3 rounded-xl border border-[var(--border-card)] whitespace-pre-line text-[11px] custom-scrollbar overflow-x-auto"
              >
                {`🚨 [BTC MACRO TERMINAL @AtorynBot] INSTITUTIONAL v7.0
━━━━━━━━━━━━━━━━━━━━━━━━━━━
🔮 MARKOV 4-STATE: ${institutional.regimeResult.labelVi} (${institutional.regimeResult.probabilityPct.toFixed(1)}% • Transition ${institutional.regimeResult.transitionRiskPct.toFixed(1)}%)
🎯 ĐIỂM HỢP LƯU: ${unified.confluenceScore}/100 (${unified.confluenceScoreExact.toFixed(1)}/100) → DCA ${unified.confluenceMultiplier.toFixed(2)}x • ${confluence.zoneLabel}
📐 VOL-TARGETED KELLY: Hệ số ${institutional.kellyMultiplier.toFixed(2)}x (Payoff b=${institutional.payoffRatio.toFixed(2)}x, p=${institutional.winProbPct.toFixed(1)}%, f*_half=${institutional.fractionalKellyPct.toFixed(1)}%, σ_eff=${institutional.effectiveVolPct.toFixed(1)}%)
🏛️ SÀN GIÁ VỐN 3 LỚP: Lớp 1 (200W MA) ${formatUSD(unified.floorSma200w, 0)} | Lớp 2 (TMM) ${formatUSD(unified.trueMarketMeanPrice, 0)} | Lớp 3 (RP) ${formatUSD(unified.realizedPrice, 0)}
📈 NÓN ORNSTEIN-UHLENBECK 90D (μ* ${formatUSD(institutional.cone90d.equilibriumPrice, 0)}, κ=${institutional.cone90d.kappa}):
• P10: ${formatUSD(institutional.cone90d.p10, 0)} (${institutional.cone90d.downsideP10Pct}%) | P50: ${formatUSD(institutional.cone90d.p50, 0)} | P90: ${formatUSD(institutional.cone90d.p90, 0)} (+${institutional.cone90d.upsideP90Pct}%)
🎯 HYBRID SCALE-OUT (STH Stop +12%: ${formatUSD(sthTrailingStopPrice, 0)}): MVRV ${unified.mvrv.toFixed(2)}x • AVIV ${unified.avivRatio.toFixed(2)}x
🔐 DEDUP: ${dedupKey} • ${derivatives.isWhaleAbsorption ? '🐋 Whale Spot Absorption' : `Funding ${(derivatives.fundingRate * 100).toFixed(4)}%`}`}
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
