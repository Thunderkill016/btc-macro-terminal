import React, { useEffect, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  ExternalLink,
  MessageSquare,
  Send,
  ShieldAlert,
  Terminal,
  X,
} from 'lucide-react';
import { EDGE_WORKER_BASE } from '../../infrastructure/api/edgeQuantClient';
import { useLiveV3Allocation } from '../../lib/useLiveV3Allocation';
import { useTerminalStore } from '../../store/useTerminalStore';

interface TelegramCommandSpec {
  cmd: string;
  labelVi: string;
  labelEn: string;
}

const BOT_V9_COMMANDS: TelegramCommandSpec[] = [
  { cmd: '/start', labelVi: 'Bảng điều khiển nhanh', labelEn: 'Quick Home Panel' },
  { cmd: '/kehoach', labelVi: 'Kế hoạch 3 tầng Kernel v3', labelEn: 'Kernel v3 3-Step Plan' },
  { cmd: '/vi', labelVi: 'Sổ lệnh Spot & Ví lạnh', labelEn: 'Spot Ledger & Cold Vault' },
  { cmd: '/mua 200', labelVi: 'Ghi lệnh mua $200', labelEn: 'Log $200 Spot Buy' },
  { cmd: '/ban 200', labelVi: 'Ghi chốt lời $200', labelEn: 'Log $200 Partial Sell' },
  { cmd: '/xoa', labelVi: 'Xóa lệnh ghi nhầm cuối', labelEn: 'Undo Latest Ledger Entry' },
  { cmd: '/vilanh', labelVi: 'Ví lạnh Watch-Only', labelEn: 'Watch-Only Cold Vault' },
  { cmd: '/von 500 weekly', labelVi: 'Ngân sách & Chu kỳ DCA', labelEn: 'Budget & DCA Cadence' },
  { cmd: '/caidat', labelVi: 'Chế độ & 5 kênh thông báo', labelEn: 'Mode & 5 Alert Toggles' },
  { cmd: '/radar', labelVi: 'Radar chu kỳ 6 trụ cột', labelEn: '6-Pillar Cycle Radar' },
  { cmd: '/ai', labelVi: 'Hỏi đáp AI trợ lý định lượng', labelEn: 'Ask Quant AI Assistant' },
  { cmd: '/chatid', labelVi: 'Lấy Chat ID số kết nối Web', labelEn: 'Get Numeric Chat ID' },
];

const CHAT_ID_STORAGE_KEY = 'btc_telegram_chat_id_v9';
const CHANNELS_STORAGE_KEY = 'btc_telegram_channels_v9';

interface ChannelPrefs {
  alertLimitTier: boolean;
  alertBearTrap: boolean;
  alertDailyBriefing: boolean;
  alertFeeSniper: boolean;
  alertCycleExit: boolean;
  minConfluenceScore: number;
  maxMempoolFee: number;
}

const DEFAULT_CHANNELS: ChannelPrefs = {
  alertLimitTier: true,
  alertBearTrap: true,
  alertDailyBriefing: false,
  alertFeeSniper: false,
  alertCycleExit: false,
  minConfluenceScore: 75,
  maxMempoolFee: 10,
};

function isNumericChatId(raw: string): boolean {
  return /^-?\d{5,20}$/.test(raw.trim());
}

export const TelegramAlertModal: React.FC = () => {
  const isOpen = useTerminalStore((s) => s.telegramModalOpen);
  const setIsOpen = useTerminalStore((s) => s.setTelegramModalOpen);
  const activeAlertPreset = useTerminalStore((s) => s.activeAlertPreset);
  const locale = useTerminalStore((s) => s.locale);
  const experienceMode = useTerminalStore((s) => s.experienceMode);
  const mempool = useTerminalStore((s) => s.mempool);

  const {
    userBaseBudget,
    dcaFrequency,
    periodBaseBudget,
    livePrice,
    p2pRate,
    quantData,
    unified,
    v3Allocation,
  } = useLiveV3Allocation();

  const isVi = locale === 'vi';
  const isPro = experienceMode === 'pro';

  const [chatIdInput, setChatIdInput] = useState('');
  const [channels, setChannels] = useState<ChannelPrefs>(DEFAULT_CHANNELS);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [syncStatus, setSyncStatus] = useState<'idle' | 'synced' | 'error'>('idle');
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setValidationError(null);
    setServerError(null);
    try {
      const savedId =
        window.localStorage.getItem(CHAT_ID_STORAGE_KEY) ||
        window.localStorage.getItem('btc_telegram_handle') ||
        '';
      if (savedId && isNumericChatId(savedId)) {
        setChatIdInput(savedId.trim());
      } else {
        setChatIdInput('');
      }
      const rawPrefs = window.localStorage.getItem(CHANNELS_STORAGE_KEY);
      let baseChannels = DEFAULT_CHANNELS;
      if (rawPrefs) {
        const parsed = JSON.parse(rawPrefs);
        if (parsed && typeof parsed === 'object') {
          baseChannels = { ...DEFAULT_CHANNELS, ...parsed };
        }
      }
      if (activeAlertPreset) {
        if (activeAlertPreset.metricKey === 'mempool_fee') {
          baseChannels = { ...baseChannels, alertFeeSniper: true, maxMempoolFee: 3 };
        } else if (
          activeAlertPreset.metricKey === 'mvrv' ||
          activeAlertPreset.metricKey === 'valuation_discount'
        ) {
          baseChannels = { ...baseChannels, alertLimitTier: true, minConfluenceScore: 75 };
        } else if (
          activeAlertPreset.metricKey === 'coinbase_premium' ||
          activeAlertPreset.metricKey === 'usdt_p2p'
        ) {
          baseChannels = { ...baseChannels, alertDailyBriefing: true };
        }
      }
      setChannels(baseChannels);
    } catch {}
  }, [isOpen, activeAlertPreset]);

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

  const trimmedChatId = chatIdInput.trim();
  const isHandleUsername = trimmedChatId.startsWith('@');
  const feeSat = mempool?.halfHourFee ?? 2;
  const scoreExact = quantData.masterScore;
  const [t1, t2, t3] = v3Allocation.tranches;

  const toggleChannel = (
    key: 'alertLimitTier' | 'alertBearTrap' | 'alertDailyBriefing' | 'alertFeeSniper' | 'alertCycleExit'
  ) => {
    setChannels((prev) => ({ ...prev, [key]: !prev[key] }));
    setSyncStatus('idle');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);
    setServerError(null);

    if (!isNumericChatId(trimmedChatId)) {
      setValidationError(
        isVi
          ? isHandleUsername
            ? 'Telegram Bot không gửi được tới @username. Hãy bấm "Lấy Chat ID tự động" trên @AtorynBot để lấy dãy số (ví dụ 1962417775).'
            : 'Vui lòng nhập Chat ID dạng số hợp lệ (5–20 chữ số). Bấm "Lấy Chat ID tự động" ở bên dưới nếu bạn chưa có.'
          : isHandleUsername
            ? 'Telegram Bots cannot DM @username handles. Tap "Get Numeric Chat ID" to copy your numeric ID from @AtorynBot.'
            : 'Please enter a valid numeric Chat ID (5–20 digits).'
      );
      return;
    }

    try {
      window.localStorage.setItem(CHAT_ID_STORAGE_KEY, trimmedChatId);
      window.localStorage.setItem(CHANNELS_STORAGE_KEY, JSON.stringify(channels));
    } catch {}

    setIsSaving(true);
    try {
      const resp = await fetch(`${EDGE_WORKER_BASE}/api/alerts/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatId: trimmedChatId,
          minConfluenceScore: channels.minConfluenceScore,
          maxMempoolFee: channels.maxMempoolFee,
          alertLimitTier: channels.alertLimitTier,
          alertBearTrap: channels.alertBearTrap,
          alertDailyBriefing: channels.alertDailyBriefing,
          alertFeeSniper: channels.alertFeeSniper,
          alertCycleExit: channels.alertCycleExit,
          lang: locale,
          mode: experienceMode,
          dcaFrequency,
          monthlyBudget: userBaseBudget,
        }),
      });
      if (!resp.ok) {
        const errJson = await resp.json().catch(() => null);
        setSyncStatus('error');
        setServerError(errJson?.error || `HTTP ${resp.status}`);
        return;
      }
      setSyncStatus('synced');
    } catch {
      setSyncStatus('error');
      setServerError(
        isVi
          ? 'Không kết nối được Edge Worker. Vui lòng thử lại sau giây lát.'
          : 'Unable to reach Edge Worker. Please try again.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const toggleRows: Array<{
    key: 'alertLimitTier' | 'alertBearTrap' | 'alertDailyBriefing' | 'alertFeeSniper' | 'alertCycleExit';
    titleVi: string;
    titleEn: string;
    descVi: string;
    descEn: string;
    defaultBadge?: boolean;
  }> = [
    {
      key: 'alertLimitTier',
      titleVi: 'Chạm vùng Limit T2 / T3 (Mặc định BẬT)',
      titleEn: 'Limit Tier 2 / Tier 3 Fill Zone (Default ON)',
      descVi: `Nhắc ngay khi Spot chạm mốc chờ $${t2.limitPriceUsd.toLocaleString()} hoặc $${t3.limitPriceUsd.toLocaleString()}.`,
      descEn: `Triggers when live Spot reaches anchored limit levels $${t2.limitPriceUsd.toLocaleString()} or $${t3.limitPriceUsd.toLocaleString()}.`,
      defaultBadge: true,
    },
    {
      key: 'alertBearTrap',
      titleVi: 'Bẫy Giảm Giá Bear-Trap Flush (Mặc định BẬT)',
      titleEn: 'Bear-Trap Negative Funding Flush (Default ON)',
      descVi: 'Nhắc khi giá rũ mạnh kèm Funding phái sinh âm (tối đa 1 lần / 12 giờ).',
      descEn: 'Alerts during sharp drawdowns with negative funding flushes (12h cooldown).',
      defaultBadge: true,
    },
    {
      key: 'alertDailyBriefing',
      titleVi: `Bản tin định lượng sáng 07:05 VN (Điểm ≥ ${channels.minConfluenceScore})`,
      titleEn: `Daily Morning Briefing 00:05 UTC (Score ≥ ${channels.minConfluenceScore})`,
      descVi: 'Tóm tắt Spot, điểm hợp lưu, mức mua gợi ý và dòng tiền ETF mỗi sáng.',
      descEn: 'Daily Spot, cycle confluence score, allocation sizing & ETF flow summary.',
    },
    {
      key: 'alertFeeSniper',
      titleVi: `Canh phí mạng thấp để rút ví lạnh (≤ ${channels.maxMempoolFee} sat/vB)`,
      titleEn: `Low Mempool Fee Sniper (≤ ${channels.maxMempoolFee} sat/vB)`,
      descVi: 'Chỉ báo đúng 1 lần khi phí vừa rớt xuống vùng rẻ (có ngưỡng chống spam +3 sat).',
      descEn: 'Edge-triggered once on downward threshold crossings (anti-spam +3 sat hysteresis).',
    },
    {
      key: 'alertCycleExit',
      titleVi: 'Quá nhiệt chốt lời (<30 điểm) & Cổng Capitulation',
      titleEn: 'Cycle Overheat Exit (<30 Score) & Capitulation Gate',
      descVi: 'Cảnh báo hạ tỷ trọng khi chu kỳ hưng phấn cực độ hoặc cổng mở/khóa trần.',
      descEn: 'Notifies when euphoria overheats (<30) or when the Capitulation Gate flips.',
    },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="telegram-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) setIsOpen(false);
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm"
    >
      <div className="bg-[var(--bg-surface)] border border-[var(--border-card)] rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-[var(--border-card)] flex items-center justify-between bg-[var(--bg-elevated)]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-xl bg-sky-500/15 border border-sky-500/25 text-sky-600 dark:text-sky-400 shrink-0">
              <Send className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h3
                id="telegram-modal-title"
                className="text-base font-extrabold text-[var(--text-primary)] truncate"
              >
                {isVi ? 'Trợ Lý @AtorynBot v9.0 & Cảnh Báo D1' : '@AtorynBot v9.0 Sync & D1 Alerts'}
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                {isVi
                  ? 'Đồng bộ 1:1 chế độ Dễ hiểu/Chuyên sâu, ngân sách DCA & 5 kênh thông báo thực.'
                  : '1:1 sync with Simple/Pro mode, DCA sizing & 5 real D1 push notification toggles.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            aria-label={isVi ? 'Đóng' : 'Close'}
            className="min-w-10 min-h-10 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-card)] text-[var(--text-muted)] hover:text-[var(--text-primary)] flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-4 sm:p-5 overflow-y-auto space-y-5">
          {activeAlertPreset && (
            <div
              data-testid="telegram-preset-banner"
              className="rounded-xl border border-[#2563EB]/30 bg-[#2563EB]/8 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
            >
              <div className="space-y-1">
                <div className="font-extrabold text-[#2563EB] dark:text-blue-300 flex items-center gap-1.5">
                  <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {isVi ? 'Đăng Ký Nhanh 1 Chạm (< 30s): ' : '1-Tap Quick Rule (< 30s): '}
                    {isVi ? activeAlertPreset.labelVi : activeAlertPreset.labelEn}
                  </span>
                </div>
                <div className="text-[var(--text-secondary)] font-mono text-[11px]">
                  {isVi ? activeAlertPreset.conditionVi : activeAlertPreset.conditionEn} ·{' '}
                  <code>{activeAlertPreset.botCommand}</code>
                </div>
              </div>
              <a
                href={`https://t.me/AtorynBot?start=${encodeURIComponent(activeAlertPreset.id)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-[11px] inline-flex items-center gap-1.5 shrink-0"
              >
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
                <span>{isVi ? 'Mở @AtorynBot Ngay' : 'Open @AtorynBot'}</span>
              </a>
            </div>
          )}

          {/* Numeric Chat ID Connect Step */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="telegram-chat-id-input"
                className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)] flex items-center gap-1.5"
              >
                <MessageSquare className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                <span>{isVi ? '1. Nhập Chat ID Số Của Bạn' : '1. Enter Your Numeric Chat ID'}</span>
              </label>
              <a
                href="https://t.me/AtorynBot?start=connect"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-[11px] font-bold text-sky-700 dark:text-sky-300 transition-colors"
              >
                <ExternalLink className="w-3 h-3" />
                <span>{isVi ? 'Lấy Chat ID tự động trên @AtorynBot' : 'Get Numeric ID on @AtorynBot'}</span>
              </a>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="telegram-chat-id-input"
                type="text"
                inputMode="numeric"
                value={chatIdInput}
                onChange={(e) => {
                  setChatIdInput(e.target.value);
                  setValidationError(null);
                  setSyncStatus('idle');
                }}
                placeholder={isVi ? 'Ví dụ: 1962417775 (không nhập @username)' : 'e.g. 1962417775 (numeric ID only)'}
                className="flex-1 bg-[var(--bg-elevated)] border border-[var(--border-card)] focus:border-sky-500 rounded-xl px-3.5 py-2.5 text-sm font-mono text-[var(--text-primary)] focus:outline-none"
              />
              <button
                type="submit"
                disabled={isSaving}
                className="min-h-10 px-5 py-2.5 bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white font-bold text-xs rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer shrink-0"
              >
                <Bell className="w-4 h-4" />
                <span>
                  {isSaving
                    ? isVi
                      ? 'Đang đồng bộ...'
                      : 'Syncing...'
                    : isVi
                      ? 'Lưu & Gửi Tin Thử'
                      : 'Save & Send Test'}
                </span>
              </button>
            </div>

            {validationError && (
              <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{validationError}</span>
              </div>
            )}

            {serverError && (
              <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{serverError}</span>
              </div>
            )}

            {syncStatus === 'synced' && (
              <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {isVi
                    ? `Đã lưu lên Cloudflare D1 & gửi tin xác nhận tới Chat ID ${trimmedChatId}!`
                    : `Saved to Cloudflare D1 & dispatched confirmation to Chat ID ${trimmedChatId}!`}
                </span>
              </div>
            )}
          </div>

          {/* 5 Real D1 Push Alert Toggles */}
          <div className="space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
              {isVi ? '2. Chọn Kênh Thông Báo Tự Động' : '2. Automated Alert Channels'}
            </div>
            <div className="space-y-2">
              {toggleRows.map((row) => {
                const checked = channels[row.key];
                return (
                  <label
                    key={row.key}
                    className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                      checked
                        ? 'bg-[#2563EB]/8 border-[#2563EB]/30'
                        : 'bg-[var(--bg-elevated)] border-[var(--border-card)]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleChannel(row.key)}
                      className="mt-0.5 h-4 w-4 rounded accent-[#2563EB]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-[var(--text-primary)]">
                        {isVi ? row.titleVi : row.titleEn}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug">
                        {isVi ? row.descVi : row.descEn}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Live 1:1 Message Preview matching Overview */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold uppercase tracking-wider text-[var(--text-primary)]">
                {isVi
                  ? `3. Bản Xem Trước Tin Nhắn (${isPro ? 'Chuyên sâu' : 'Dễ hiểu'})`
                  : `3. Live Message Preview (${isPro ? 'Pro Mode' : 'Simple Mode'})`}
              </span>
              <span className="font-mono text-[11px] text-[#2563EB] dark:text-blue-300 font-bold">
                1:1 Web SSOT
              </span>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-950 text-slate-100 border border-slate-800 text-xs font-mono leading-relaxed space-y-1">
              <div className="text-sky-400 font-bold">
                ₿ @AtorynBot · {isPro ? (isVi ? 'Chuyên sâu' : 'Pro') : isVi ? 'Dễ hiểu' : 'Simple'}
              </div>
              <div>
                • BTC: <strong>${Math.round(livePrice).toLocaleString()}</strong> ·{' '}
                {isVi ? 'Điểm chu kỳ' : 'Cycle Score'}:{' '}
                <strong>{scoreExact.toFixed(1)}/100</strong>
              </div>
              <div>
                • Kernel v3.0: ${periodBaseBudget} ({dcaFrequency}) ×{' '}
                <strong className="text-emerald-400">
                  {v3Allocation.valuationMultiplier.toFixed(2)}x
                </strong>{' '}
                = <strong>${Math.round(v3Allocation.totalBudgetUsd).toLocaleString()}</strong> (~
                {Math.round(v3Allocation.totalBudgetUsd * p2pRate).toLocaleString('vi-VN')} ₫)
              </div>
              <div>
                • T1 ${t1.limitPriceUsd.toLocaleString()} (${Math.round(t1.amountUsd)}) | T2 $
                {t2.limitPriceUsd.toLocaleString()} (${Math.round(t2.amountUsd)}) | T3 $
                {t3.limitPriceUsd.toLocaleString()} (${Math.round(t3.amountUsd)})
              </div>
              <div className="text-slate-400">
                • 200W Floor: ${Math.round(unified.floorSma200w).toLocaleString()} · Fee:{' '}
                {feeSat} sat/vB
              </div>
            </div>
          </div>

          {/* 12 Compact Bot Commands */}
          <div className="space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)] flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5 text-[#2563EB]" />
              <span>{isVi ? '12 Lệnh Gọn Trên Telegram' : '12 Concise Telegram Commands'}</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {BOT_V9_COMMANDS.map((item) => (
                <div
                  key={item.cmd}
                  className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] flex items-center justify-between gap-2 text-[11px]"
                >
                  <code className="font-mono font-bold text-[#2563EB] dark:text-blue-300 shrink-0">
                    {item.cmd}
                  </code>
                  <span className="text-[var(--text-muted)] truncate text-right">
                    {isVi ? item.labelVi : item.labelEn}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
