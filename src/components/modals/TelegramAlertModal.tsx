import { useReferenceLabel } from '../../shared/ui/CanonicalLevels';
import React, { useEffect, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  ExternalLink,
  MessageSquare,
  Plus,
  Send,
  ShieldAlert,
  Terminal,
  Trash2,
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
const LINK_TOKEN_STORAGE_KEY = 'btc_telegram_link_token_v1';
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

type CustomMetricKey =
  | 'confluence_score'
  | 'mvrv_zscore'
  | 'funding_8h_pct'
  | 'etf_net_flow_m'
  | 'mempool_fee_sat'
  | 'btc_price_usd';

type CustomOp = 'lt' | 'lte' | 'gt' | 'gte';

interface CustomAlertRuleItem {
  id: string;
  chat_id: string;
  metric_key: CustomMetricKey;
  operator: CustomOp;
  threshold: number;
  cooldown_hours: number;
  last_triggered_at: string | null;
  enabled: number;
  created_at: string;
}

const CUSTOM_METRIC_OPTIONS: Array<{
  key: CustomMetricKey;
  labelVi: string;
  labelEn: string;
  defaultThreshold: string;
  defaultOp: CustomOp;
}> = [
  { key: 'confluence_score', labelVi: 'Điểm Hợp Lưu (0–100)', labelEn: 'Confluence Score', defaultThreshold: '80', defaultOp: 'gte' },
  { key: 'mvrv_zscore', labelVi: 'MVRV Z-Score (σ)', labelEn: 'MVRV Z-Score (σ)', defaultThreshold: '0.5', defaultOp: 'lte' },
  { key: 'funding_8h_pct', labelVi: 'Funding Rate 8h (%)', labelEn: 'Funding 8h (%)', defaultThreshold: '-0.005', defaultOp: 'lte' },
  { key: 'etf_net_flow_m', labelVi: 'Dòng tiền ETF ($M)', labelEn: 'ETF Net Flow ($M)', defaultThreshold: '200', defaultOp: 'gte' },
  { key: 'mempool_fee_sat', labelVi: 'Phí Mempool (sat/vB)', labelEn: 'Mempool Fee (sat/vB)', defaultThreshold: '5', defaultOp: 'lte' },
  { key: 'btc_price_usd', labelVi: 'Giá BTC Spot ($)', labelEn: 'BTC Spot Price ($)', defaultThreshold: '60000', defaultOp: 'lte' },
];

function formatOpLabel(op: CustomOp): string {
  switch (op) {
    case 'lt':
      return '<';
    case 'lte':
      return '≤';
    case 'gt':
      return '>';
    case 'gte':
      return '≥';
  }
}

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
    v3Allocation,
  } = useLiveV3Allocation();

  const isVi = locale === 'vi';
  const weeklyLabel = useReferenceLabel('ma200w',isVi);
  const isPro = experienceMode === 'pro';

  const [chatIdInput, setChatIdInput] = useState('');
  const [linkTokenInput, setLinkTokenInput] = useState('');
  const [channels, setChannels] = useState<ChannelPrefs>(DEFAULT_CHANNELS);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [syncStatus, setSyncStatus] = useState<'idle' | 'synced' | 'error'>('idle');
  const [serverError, setServerError] = useState<string | null>(null);

  // Sprint 4: Custom Alerts State
  const [customRules, setCustomRules] = useState<CustomAlertRuleItem[]>([]);
  const [customMetric, setCustomMetric] = useState<CustomMetricKey>('btc_price_usd');
  const [customOp, setCustomOp] = useState<CustomOp>('lte');
  const [customThreshold, setCustomThreshold] = useState<string>('60000');
  const [customCooldown, setCustomCooldown] = useState<number>(12);
  const [customBusy, setCustomBusy] = useState(false);
  const [customFeedback, setCustomFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setValidationError(null);
    setServerError(null);
    try {
      const params = new URLSearchParams(window.location.search);
      const urlChat = params.get('tg_chat')?.trim() || '';
      const urlToken = params.get('tg_token')?.trim() || '';
      if (urlToken && urlToken.length >= 16) {
        window.localStorage.setItem(LINK_TOKEN_STORAGE_KEY, urlToken);
        setLinkTokenInput(urlToken);
      } else {
        setLinkTokenInput(window.localStorage.getItem(LINK_TOKEN_STORAGE_KEY) || '');
      }
      if (urlChat && isNumericChatId(urlChat)) {
        window.localStorage.setItem(CHAT_ID_STORAGE_KEY, urlChat);
        setChatIdInput(urlChat);
      } else {
        const savedId =
          window.localStorage.getItem(CHAT_ID_STORAGE_KEY) ||
          window.localStorage.getItem('btc_telegram_handle') ||
          '';
        if (savedId && isNumericChatId(savedId)) {
          setChatIdInput(savedId.trim());
        } else {
          setChatIdInput('');
        }
      }
      if (urlChat || urlToken) {
        params.delete('tg_chat');
        params.delete('tg_token');
        const nextQuery = params.toString();
        window.history.replaceState({}, '', `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`);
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

  const trimmedChatId = chatIdInput.trim();
  const trimmedLinkToken = linkTokenInput.trim();
  const buildAlertHeaders = (includeJson = false): Record<string, string> => ({
    ...(includeJson ? { 'Content-Type': 'application/json' } : {}),
    ...(trimmedLinkToken ? { 'X-Telegram-Link-Token': trimmedLinkToken } : {}),
  });
  const isHandleUsername = trimmedChatId.startsWith('@');
  const feeSat = mempool?.halfHourFee ?? 2;
  const scoreExact = quantData.masterScore;
  const [t1, t2, t3] = v3Allocation.tranches;

  const loadCustomRules = async (cid: string) => {
    if (!isNumericChatId(cid) || !trimmedLinkToken) {
      setCustomRules([]);
      return;
    }
    try {
      const resp = await fetch(
        `${EDGE_WORKER_BASE}/api/alerts/custom?chatId=${encodeURIComponent(cid)}`,
        { headers: buildAlertHeaders(false) }
      );
      if (!resp.ok) return;
      const json = (await resp.json()) as { rules?: CustomAlertRuleItem[] };
      if (Array.isArray(json.rules)) {
        setCustomRules(json.rules);
      }
    } catch {
      // Non-fatal
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setCustomFeedback(null);
    if (isNumericChatId(trimmedChatId) && trimmedLinkToken) {
      void loadCustomRules(trimmedChatId);
    } else {
      setCustomRules([]);
    }
  }, [isOpen, trimmedChatId, trimmedLinkToken]);

  if (!isOpen) return null;

  const handleAddCustomRule = async () => {
    setCustomFeedback(null);
    if (!isNumericChatId(trimmedChatId)) {
      setCustomFeedback({
        type: 'err',
        text: isVi
          ? 'Nhập Chat ID số hợp lệ ở mục 1 trước khi thêm ngưỡng.'
          : 'Enter a valid numeric Chat ID in Step 1 first.',
      });
      return;
    }
    const thresholdNum = Number(customThreshold);
    if (!Number.isFinite(thresholdNum)) {
      setCustomFeedback({
        type: 'err',
        text: isVi ? 'Giá trị ngưỡng phải là số hợp lệ.' : 'Threshold must be a valid number.',
      });
      return;
    }
    setCustomBusy(true);
    try {
      const resp = await fetch(`${EDGE_WORKER_BASE}/api/alerts/custom`, {
        method: 'POST',
        headers: buildAlertHeaders(true),
        body: JSON.stringify({
          chatId: trimmedChatId,
          metricKey: customMetric,
          operator: customOp,
          threshold: thresholdNum,
          cooldownHours: customCooldown,
        }),
      });
      const json = await resp.json().catch(() => null);
      if (!resp.ok) {
        setCustomFeedback({ type: 'err', text: json?.error || `HTTP ${resp.status}` });
        return;
      }
      if (json?.rule) {
        setCustomRules((prev) => [json.rule as CustomAlertRuleItem, ...prev]);
      } else {
        await loadCustomRules(trimmedChatId);
      }
      setCustomFeedback({
        type: 'ok',
        text: isVi ? 'Đã thêm ngưỡng cảnh báo tùy biến vào D1!' : 'Custom alert rule saved to D1!',
      });
    } catch {
      setCustomFeedback({
        type: 'err',
        text: isVi ? 'Lỗi kết nối Edge Worker.' : 'Failed to connect to Edge Worker.',
      });
    } finally {
      setCustomBusy(false);
    }
  };

  const handleToggleCustomRule = async (rule: CustomAlertRuleItem) => {
    if (!isNumericChatId(trimmedChatId)) return;
    const nextEnabled = rule.enabled !== 1;
    setCustomRules((prev) =>
      prev.map((r) => (r.id === rule.id ? { ...r, enabled: nextEnabled ? 1 : 0 } : r))
    );
    try {
      await fetch(`${EDGE_WORKER_BASE}/api/alerts/custom`, {
        method: 'PATCH',
        headers: buildAlertHeaders(true),
        body: JSON.stringify({ id: rule.id, chatId: trimmedChatId, enabled: nextEnabled }),
      });
    } catch {}
  };

  const handleDeleteCustomRule = async (ruleId: string) => {
    if (!isNumericChatId(trimmedChatId)) return;
    setCustomRules((prev) => prev.filter((r) => r.id !== ruleId));
    try {
      await fetch(`${EDGE_WORKER_BASE}/api/alerts/custom`, {
        method: 'DELETE',
        headers: buildAlertHeaders(true),
        body: JSON.stringify({ id: ruleId, chatId: trimmedChatId }),
      });
      setCustomFeedback({
        type: 'ok',
        text: isVi ? 'Đã xóa ngưỡng cảnh báo khỏi D1.' : 'Removed custom rule from D1.',
      });
    } catch {}
  };

  const handleTestCustomRule = async (ruleId?: string) => {
    if (!isNumericChatId(trimmedChatId)) return;
    setCustomBusy(true);
    setCustomFeedback(null);
    try {
      const resp = await fetch(`${EDGE_WORKER_BASE}/api/alerts/custom/test`, {
        method: 'POST',
        headers: buildAlertHeaders(true),
        body: JSON.stringify({ chatId: trimmedChatId, ruleId, lang: locale }),
      });
      const json = await resp.json().catch(() => null);
      if (!resp.ok) {
        setCustomFeedback({ type: 'err', text: json?.error || `HTTP ${resp.status}` });
        return;
      }
      setCustomFeedback({
        type: 'ok',
        text: json?.delivered
          ? isVi
            ? 'Đã bắn tin test cảnh báo tùy biến qua @AtorynBot!'
            : 'Test custom alert sent via @AtorynBot!'
          : isVi
            ? 'Đã tạo preview cảnh báo thành công trên Worker.'
            : 'Custom alert preview verified cleanly.',
      });
    } catch {
      setCustomFeedback({
        type: 'err',
        text: isVi ? 'Không thể gửi tin test lúc này.' : 'Unable to send test alert.',
      });
    } finally {
      setCustomBusy(false);
    }
  };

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
      if (trimmedLinkToken) {
        window.localStorage.setItem(LINK_TOKEN_STORAGE_KEY, trimmedLinkToken);
      }
      window.localStorage.setItem(CHANNELS_STORAGE_KEY, JSON.stringify(channels));
    } catch {}

    setIsSaving(true);
    try {
      const resp = await fetch(`${EDGE_WORKER_BASE}/api/alerts/subscribe`, {
        method: 'POST',
        headers: buildAlertHeaders(true),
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
      descVi: Number.isFinite(t2.limitPriceUsd) ? `Nhắc khi Spot chạm $${t2.limitPriceUsd.toLocaleString('en-US')} hoặc $${t3.limitPriceUsd.toLocaleString('en-US')}.` : 'Chờ nến đóng ngày UTC.',
      descEn: Number.isFinite(t2.limitPriceUsd) ? `Alert at $${t2.limitPriceUsd.toLocaleString('en-US')} or $${t3.limitPriceUsd.toLocaleString('en-US')}.` : 'Awaiting UTC close.',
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

            <div className="mt-2">
              <label
                htmlFor="telegram-link-token-input"
                className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1"
              >
                {isVi
                  ? 'Mã xác thực chủ chat (gõ /xacthuc trên @AtorynBot, hạn 24h)'
                  : 'Chat-owner token (run /xacthuc on @AtorynBot, 24h TTL)'}
              </label>
              <input
                id="telegram-link-token-input"
                type="password"
                value={linkTokenInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setLinkTokenInput(val);
                  try {
                    window.localStorage.setItem(LINK_TOKEN_STORAGE_KEY, val.trim());
                  } catch {}
                }}
                placeholder={isVi ? 'Dán mã 48 ký tự từ @AtorynBot' : 'Paste 48-char token from @AtorynBot'}
                className="w-full bg-[var(--bg-elevated)] border border-[var(--border-card)] focus:border-sky-500 rounded-xl px-3 py-2 text-xs font-mono text-[var(--text-primary)] focus:outline-none"
              />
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

          {/* 2.5. Custom Threshold Alerts (D1 + Worker Cron) */}
          <div data-testid="custom-alerts-section" className="space-y-3 rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)]/60 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
                  {isVi ? 'Cảnh Báo Ngưỡng Tùy Biến (Tối đa 5 rule · D1)' : 'Custom Threshold Alerts (Max 5 · D1)'}
                </div>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  {isVi
                    ? 'Đặt ngưỡng riêng cho Confluence, MVRV Z, Funding, ETF, Phí Mempool hoặc Giá BTC kèm cooldown chống spam.'
                    : 'Trigger @AtorynBot when any chosen metric crosses your custom threshold with cooldown protection.'}
                </p>
              </div>
              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/25">
                {customRules.length}/5 Rules
              </span>
            </div>

            {/* 1-Row Builder Form */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center text-xs">
              <select
                aria-label={isVi ? 'Chỉ số cảnh báo' : 'Alert metric'}
                data-testid="custom-alert-metric-select"
                value={customMetric}
                onChange={(e) => {
                  const key = e.target.value as CustomMetricKey;
                  setCustomMetric(key);
                  const meta = CUSTOM_METRIC_OPTIONS.find((m) => m.key === key);
                  if (meta) {
                    setCustomThreshold(meta.defaultThreshold);
                    setCustomOp(meta.defaultOp);
                  }
                }}
                className="sm:col-span-4 min-h-9 rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)] font-semibold focus:outline-none focus:border-[#2563EB]"
              >
                {CUSTOM_METRIC_OPTIONS.map((m) => (
                  <option key={m.key} value={m.key}>
                    {isVi ? m.labelVi : m.labelEn}
                  </option>
                ))}
              </select>

              <select
                aria-label={isVi ? 'Toán tử so sánh' : 'Comparison operator'}
                data-testid="custom-alert-op-select"
                value={customOp}
                onChange={(e) => setCustomOp(e.target.value as CustomOp)}
                className="sm:col-span-1 min-h-9 rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] px-1.5 py-1.5 font-mono font-bold text-center text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
              >
                <option value="lte">&lt;=</option>
                <option value="lt">&lt;</option>
                <option value="gte">&gt;=</option>
                <option value="gt">&gt;</option>
              </select>

              <input
                type="number"
                step="any"
                aria-label={isVi ? 'Số ngưỡng' : 'Threshold value'}
                data-testid="custom-alert-threshold-input"
                value={customThreshold}
                onChange={(e) => setCustomThreshold(e.target.value)}
                placeholder="60000"
                className="sm:col-span-2 min-h-9 rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
              />

              <select
                aria-label={isVi ? 'Thời gian lặp lại' : 'Cooldown hours'}
                data-testid="custom-alert-cooldown-select"
                value={customCooldown}
                onChange={(e) => setCustomCooldown(Number(e.target.value))}
                className="sm:col-span-3 min-h-9 rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
              >
                <option value={4}>{isVi ? 'Lặp: 4h' : 'CD: 4h'}</option>
                <option value={12}>{isVi ? 'Lặp: 12h' : 'CD: 12h'}</option>
                <option value={24}>{isVi ? 'Lặp: 24h' : 'CD: 24h'}</option>
                <option value={48}>{isVi ? 'Lặp: 48h' : 'CD: 48h'}</option>
              </select>

              <button
                type="button"
                data-testid="custom-alert-add-btn"
                disabled={customBusy || customRules.length >= 5}
                onClick={() => void handleAddCustomRule()}
                className="sm:col-span-2 min-h-9 px-3 py-1.5 rounded-lg bg-[#16865C] hover:bg-[#15744F] disabled:opacity-50 text-white font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isVi ? 'Thêm' : 'Add'}</span>
              </button>
            </div>

            <div className="mt-2">
              <label
                htmlFor="telegram-link-token-input"
                className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1"
              >
                {isVi
                  ? 'Mã xác thực chủ chat (gõ /xacthuc trên @AtorynBot, hạn 24h)'
                  : 'Chat-owner token (run /xacthuc on @AtorynBot, 24h TTL)'}
              </label>
              <input
                id="telegram-link-token-input"
                type="password"
                value={linkTokenInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setLinkTokenInput(val);
                  try {
                    window.localStorage.setItem(LINK_TOKEN_STORAGE_KEY, val.trim());
                  } catch {}
                }}
                placeholder={isVi ? 'Dán mã 48 ký tự từ @AtorynBot' : 'Paste 48-char token from @AtorynBot'}
                className="w-full bg-[var(--bg-elevated)] border border-[var(--border-card)] focus:border-sky-500 rounded-xl px-3 py-2 text-xs font-mono text-[var(--text-primary)] focus:outline-none"
              />
            </div>

            {customFeedback && (
              <div
                className={`px-3 py-2 rounded-lg text-[11px] font-medium ${
                  customFeedback.type === 'ok'
                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25'
                    : 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border border-rose-500/25'
                }`}
              >
                {customFeedback.text}
              </div>
            )}

            {/* Saved Custom Rules List */}
            {customRules.length > 0 ? (
              <div className="space-y-1.5">
                {customRules.map((rule) => {
                  const meta = CUSTOM_METRIC_OPTIONS.find((m) => m.key === rule.metric_key);
                  const isOn = rule.enabled === 1;
                  return (
                    <div
                      key={rule.id}
                      data-testid="custom-alert-rule-item"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex flex-wrap items-center gap-2">
                        <span className="font-bold text-[var(--text-primary)]">
                          {isVi ? meta?.labelVi || rule.metric_key : meta?.labelEn || rule.metric_key}
                        </span>
                        <code className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] font-mono font-bold text-[#2563EB] dark:text-blue-300">
                          {formatOpLabel(rule.operator)}{' '}
                          {rule.metric_key === 'btc_price_usd'
                            ? `$${Math.round(Number(rule.threshold)).toLocaleString('en-US')}`
                            : rule.threshold}
                        </code>
                        <span className="text-[10px] font-mono text-[var(--text-muted)]">
                          Cooldown {rule.cooldown_hours}h
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleTestCustomRule(rule.id)}
                          disabled={customBusy}
                          className="px-2 py-1 rounded border border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300 text-[10px] font-bold hover:bg-sky-500/20 cursor-pointer"
                        >
                          {isVi ? 'Tin test' : 'Test'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleCustomRule(rule)}
                          className={`px-2 py-1 rounded border text-[10px] font-bold cursor-pointer ${
                            isOn
                              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                              : 'bg-[var(--bg-elevated)] border-[var(--border-card)] text-[var(--text-muted)]'
                          }`}
                        >
                          {isOn ? 'ON' : 'OFF'}
                        </button>
                        <button
                          type="button"
                          data-testid="custom-alert-delete-btn"
                          onClick={() => void handleDeleteCustomRule(rule.id)}
                          aria-label={isVi ? 'Xóa ngưỡng' : 'Delete rule'}
                          className="p-1 rounded border border-rose-500/25 bg-rose-500/10 text-rose-600 dark:text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="text-[11px] text-[var(--text-muted)] font-mono">
                {isNumericChatId(trimmedChatId)
                  ? isVi
                    ? 'Chưa có ngưỡng tùy biến nào. Chọn chỉ số + toán tử + số ngưỡng rồi bấm + Thêm.'
                    : 'No custom rules yet. Choose a metric, operator, and threshold then tap + Add.'
                  : isVi
                    ? 'Nhập Chat ID số ở trên để xem và tạo ngưỡng cảnh báo tùy biến.'
                    : 'Enter numeric Chat ID above to load & add custom alerts.'}
              </div>
            )}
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
                • BTC: <strong>${Math.round(livePrice).toLocaleString('en-US')}</strong> ·{' '}
                {isVi ? 'Điểm chu kỳ' : 'Cycle Score'}:{' '}
                <strong>{scoreExact.toFixed(1)}/100</strong>
              </div>
              <div>
                • Kernel v3.0: ${periodBaseBudget.toLocaleString('en-US')} ({dcaFrequency}) ×{' '}
                <strong className="text-emerald-400">
                  {v3Allocation.valuationMultiplier.toFixed(2)}x
                </strong>{' '}
                = <strong>${Math.round(v3Allocation.totalBudgetUsd).toLocaleString('en-US')}</strong> (~
                {p2pRate ? Math.round(v3Allocation.totalBudgetUsd * p2pRate).toLocaleString('vi-VN')+' ₫' : '—'})
              </div>
              <div>
                • T1 ${t1.limitPriceUsd.toLocaleString('en-US')} (${Math.round(t1.amountUsd).toLocaleString('en-US')}) | T2 $
                {Number.isFinite(t2.limitPriceUsd) ? t2.limitPriceUsd.toLocaleString('en-US') : '—'} (${Math.round(t2.amountUsd).toLocaleString('en-US')}) | T3 $
                {Number.isFinite(t3.limitPriceUsd) ? t3.limitPriceUsd.toLocaleString('en-US') : '—'} (${Math.round(t3.amountUsd).toLocaleString('en-US')})
              </div>
              <div className="text-slate-400">
                • MA 200W · {weeklyLabel} · Fee:{' '}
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
