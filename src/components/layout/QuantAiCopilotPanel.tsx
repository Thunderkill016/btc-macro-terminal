import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Cpu,
  KeyRound,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  TrendingUp,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { useUnifiedMetrics } from '../../lib/metricsSelector';
import { calculateInstitutionalCommandDesk } from '../../domain/quant/institutionalQuantEngine';
import type { ActiveTab } from '../../types';
import {
  type AiChatMessage,
  type AiModelTier,
  type AiToolTraceItem,
  type ByokProvider,
  clearSessionByokConfig,
  getSessionByokConfig,
  registerWebMcpTools,
  runQuantAiAgentTurn,
  setSessionByokConfig,
} from '../../infrastructure/ai/quantAiAgent';
import { formatTargetCloseLabel, type StagedDcaUiWidget } from '../../ai/tools';
import { SafeQuantMarkdown } from '../common/SafeQuantMarkdown';

const FLOOR_ZONE_LABELS_VI: Record<string, string> = {
  ABOVE_200D_DCA: 'Trên DCA 200D (Vùng Tăng Trưởng)',
  BETWEEN_200D_AND_200W_MA: 'Chiết Khấu (DCA 200D ↔ 200W MA)',
  LAYER1_200W_MA: 'Lớp 1 · Sàn 200W MA',
  LAYER2_TRUE_MARKET_MEAN: 'Lớp 2 · True Market Mean (Cointime)',
  LAYER3_REALIZED_CAPITULATION: 'Lớp 3 · Realized Price (Hoảng Loạn Đáy)',
};

const FLOOR_ZONE_LABELS_EN: Record<string, string> = {
  ABOVE_200D_DCA: 'Above 200D DCA (Growth Zone)',
  BETWEEN_200D_AND_200W_MA: 'Discount (200D DCA ↔ 200W MA)',
  LAYER1_200W_MA: 'Layer 1 · 200W MA Floor',
  LAYER2_TRUE_MARKET_MEAN: 'Layer 2 · True Market Mean',
  LAYER3_REALIZED_CAPITULATION: 'Layer 3 · Realized Capitulation',
};

const GenerativeToolQuantCard: React.FC<{
  trace: AiToolTraceItem;
  isVi: boolean;
  onNavigateTab: (tab: ActiveTab) => void;
  onExecuteSpotDca: (amountUsd: number, priceUsd: number) => void;
}> = ({ trace, isVi, onNavigateTab, onExecuteSpotDca }) => {
  const [recordedTiers, setRecordedTiers] = useState<Record<string, boolean>>({});
  if (trace.status !== 'completed' || !trace.data) return null;
  const d = trace.data;

  if (trace.name === 'get_v3_execution_plan' && d.uiWidget) {
    const widget = d.uiWidget as StagedDcaUiWidget;
    return (
      <div
        data-testid="ai-v3-staged-dca-card"
        className="rounded-xl border border-indigo-500/35 bg-indigo-500/5 p-3 space-y-2.5 text-[11px]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-bold text-indigo-700 dark:text-indigo-300">
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {isVi
                ? 'Kế Hoạch Chia Lệnh 3 Tầng (SSOT Hard Gate)'
                : '3-Tier Staged DCA Plan (SSOT Hard Gate)'}
            </span>
          </div>
          <span className="font-mono font-bold tabular-nums px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-200">
            ${widget.weeklyTotalUsd.toLocaleString('en-US')} ({widget.effectiveMultiplier.toFixed(2)}×)
          </span>
        </div>

        <div className="space-y-1.5">
          {widget.orders.map((ord) => {
            const isRecorded = Boolean(recordedTiers[ord.tier]);
            return (
              <div
                key={ord.tier}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2"
              >
                <div className="min-w-0">
                  <div className="font-bold text-[var(--text-primary)]">
                    {isVi ? ord.labelVi : ord.labelEn}{' '}
                    <span className="font-mono text-[10px] text-indigo-600 dark:text-indigo-300">
                      ({ord.pct}%)
                    </span>
                  </div>
                  <div className="font-mono text-[10.5px] tabular-nums text-[var(--text-secondary)]">
                    ${ord.amountUsd.toLocaleString('en-US')} @ ${ord.priceUsd.toLocaleString('en-US')} ·{' '}
                    {ord.btcEstimated.toFixed(5)} BTC
                  </div>
                </div>

                {isRecorded ? (
                  <span className="text-[10.5px] font-bold text-emerald-700 dark:text-emerald-300">
                    ✓ {isVi ? 'Đã ghi sổ' : 'Logged'}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onExecuteSpotDca(ord.amountUsd, ord.priceUsd);
                      setRecordedTiers((prev) => ({ ...prev, [ord.tier]: true }));
                    }}
                    className="min-h-[30px] rounded-lg bg-emerald-600 hover:bg-emerald-500 px-2.5 py-1 text-[10.5px] font-bold text-white transition-colors cursor-pointer shrink-0"
                  >
                    {isVi ? 'Ghi nhận lệnh' : 'Stage Order'}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (trace.name === 'compute_price_target_odds') {
    const pTouch = Number(d.pTouchWithinHorizonPct || 0);
    const pFinish = Number(d.pFinishBeyondTargetPct || 0);
    const targetUsd = Number(d.targetPriceUsd || 0);
    const horizonDays = Number(d.horizonDays || 90);
    const pctMove = Number(d.pctMoveFromSpot || 0);
    const sigmaZ = Number(d.sigmaMoveZ || 0);
    const proj = (d.projectedMetricsAtTarget || {}) as Record<string, unknown>;

    return (
      <div
        data-testid="ai-generative-tool-card"
        className="rounded-xl border border-indigo-500/30 bg-indigo-500/5 p-3 space-y-2.5 text-[11px]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-bold text-indigo-700 dark:text-indigo-300">
            <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {isVi
                ? `Xác Suất Mục Tiêu $${targetUsd.toLocaleString('en-US')} (${horizonDays}D)`
                : `Target Probability $${targetUsd.toLocaleString('en-US')} (${horizonDays}D)`}
            </span>
          </div>
          <span className="font-mono font-bold tabular-nums px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-200">
            {pctMove >= 0 ? `+${pctMove}` : pctMove}% · Z={sigmaZ}σ
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10.5px]">
              <span className="text-[var(--text-secondary)]">
                {isVi ? 'Chạm trong kỳ' : 'P(Touch)'}
              </span>
              <span className="font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                {pTouch}%
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden">
              <div
                className="h-full rounded-full bg-emerald-500"
                style={{ width: `${Math.min(100, Math.max(2, pTouch))}%` }}
              />
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10.5px]">
              <span className="text-[var(--text-secondary)]">
                {formatTargetCloseLabel(targetUsd, Number(d.spotPriceUsd || targetUsd), isVi)}
              </span>
              <span className="font-mono font-bold tabular-nums text-indigo-700 dark:text-indigo-300">
                {pFinish}%
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden">
              <div
                className="h-full rounded-full bg-indigo-500"
                style={{ width: `${Math.min(100, Math.max(2, pFinish))}%` }}
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)] text-[10.5px] font-mono tabular-nums text-[var(--text-secondary)]">
          <span>Implied MVRV: {String(proj.impliedMvrv ?? '--')}x</span>
          <span>Mayer: {String(proj.impliedMayerMultiple ?? '--')}x</span>
          <span>
            {isVi ? 'Cách Sàn 200W' : 'vs 200W'}: {String(proj.distanceTo200wFloorPct ?? '--')}%
          </span>
        </div>
      </div>
    );
  }

  if (trace.name === 'run_custom_backtest') {
    const btcRoi = Number(d.roiPercent || 0);
    const goldRoi = Number(d.goldSjcRoiPercent || 0);
    const bankRoi = Number(d.bankRealRoiPercent || 0);
    const maxRoi = Math.max(10, btcRoi, goldRoi, bankRoi);

    return (
      <div
        data-testid="ai-generative-tool-card"
        className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-2.5 text-[11px]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-bold text-emerald-700 dark:text-emerald-300">
            <Activity className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {isVi
                ? `Backtest ${String(d.strategy || 'DCA')} (${String(d.startDate || '')})`
                : `Backtest ${String(d.strategy || 'DCA')} (${String(d.startDate || '')})`}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('portfolio')}
            className="inline-flex items-center gap-1 text-[10.5px] font-bold text-indigo-600 dark:text-indigo-300 hover:underline cursor-pointer"
          >
            <span>{isVi ? 'Mở Danh Mục' : 'Open Portfolio'}</span>
            <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-4 gap-1.5 text-center">
          <div className="rounded-lg bg-[var(--bg-surface)] p-1.5 border border-[var(--border-subtle)]">
            <div className="text-[9.5px] text-[var(--text-muted)]">{isVi ? 'Giá Trị' : 'Value'}</div>
            <div className="font-mono font-bold tabular-nums text-[var(--text-primary)]">
              ${Number(d.currentValueUsd || 0).toLocaleString('en-US')}
            </div>
          </div>
          <div className="rounded-lg bg-[var(--bg-surface)] p-1.5 border border-[var(--border-subtle)]">
            <div className="text-[9.5px] text-[var(--text-muted)]">ROI</div>
            <div className="font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              {btcRoi >= 0 ? `+${btcRoi}` : btcRoi}%
            </div>
          </div>
          <div className="rounded-lg bg-[var(--bg-surface)] p-1.5 border border-[var(--border-subtle)]">
            <div className="text-[9.5px] text-[var(--text-muted)]">Sharpe</div>
            <div className="font-mono font-bold tabular-nums text-[var(--text-primary)]">
              {d.sharpeRatio != null ? String(d.sharpeRatio) : '--'}
            </div>
          </div>
          <div className="rounded-lg bg-[var(--bg-surface)] p-1.5 border border-[var(--border-subtle)]">
            <div className="text-[9.5px] text-[var(--text-muted)]">MaxDD</div>
            <div className="font-mono font-bold tabular-nums text-rose-600 dark:text-rose-400">
              {String(d.maxDrawdownPercent ?? '--')}%
            </div>
          </div>
        </div>

        <div className="space-y-1 pt-0.5 text-[10px]">
          {[
            { label: 'BTC Strategy', val: btcRoi, color: 'bg-emerald-500' },
            { label: isVi ? 'Vàng (PAXG/SJC)' : 'Gold Benchmark', val: goldRoi, color: 'bg-amber-500' },
            { label: isVi ? 'Tiết Kiệm 6%' : 'Bank 6%/yr', val: bankRoi, color: 'bg-slate-400' },
          ].map((row) => (
            <div key={row.label} className="flex items-center gap-2">
              <span className="w-24 shrink-0 text-[var(--text-secondary)]">{row.label}</span>
              <div className="flex-1 h-1.5 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                <div
                  className={`h-full rounded-full ${row.color}`}
                  style={{ width: `${Math.min(100, Math.max(4, (Math.max(0, row.val) / maxRoi) * 100))}%` }}
                />
              </div>
              <span className="w-14 text-right font-mono font-semibold tabular-nums text-[var(--text-primary)]">
                {row.val >= 0 ? `+${row.val}` : row.val}%
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (trace.name === 'run_institutional_stress_test') {
    const shockPct = Number(d.priceShockPct || 0);
    const spotBefore = Number(d.spotBeforeUsd || 0);
    const shockedSpot = Number(d.shockedSpotUsd || 0);
    const shockedMarkov = (d.shockedMarkovRegime || {}) as Record<string, unknown>;
    const zoneKey = String(d.activeFloorZone || 'ABOVE_200D_DCA');
    const zoneLabel = (isVi ? FLOOR_ZONE_LABELS_VI[zoneKey] : FLOOR_ZONE_LABELS_EN[zoneKey]) || zoneKey;

    return (
      <div
        data-testid="ai-generative-tool-card"
        className="rounded-xl border border-amber-500/35 bg-amber-500/5 p-3 space-y-2.5 text-[11px]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-bold text-amber-700 dark:text-amber-300">
            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {isVi ? 'Stress-Test Sốc Giá & Sàn Vốn 3 Lớp' : 'Tail-Risk Shock & 3-Floor Stress Test'}
            </span>
          </div>
          <span className="font-mono font-bold tabular-nums px-2 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-200">
            ${spotBefore.toLocaleString('en-US')} → ${shockedSpot.toLocaleString('en-US')} (
            {shockPct >= 0 ? `+${shockPct}` : shockPct}%)
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          <div className="rounded-lg bg-[var(--bg-surface)] p-2 border border-[var(--border-subtle)]">
            <div className="text-[9.5px] text-[var(--text-muted)]">
              {isVi ? 'Sàn Giá Vốn Đỡ Giá' : 'Active Floor Zone'}
            </div>
            <div className="font-semibold text-[var(--text-primary)] leading-tight mt-0.5">
              {zoneLabel}
            </div>
          </div>
          <div className="rounded-lg bg-[var(--bg-surface)] p-2 border border-[var(--border-subtle)]">
            <div className="text-[9.5px] text-[var(--text-muted)]">
              {isVi ? 'Markov Sau Sốc' : 'Post-Shock Markov'}
            </div>
            <div className="font-semibold text-[var(--text-primary)] leading-tight mt-0.5">
              {String(isVi ? shockedMarkov.labelVi : shockedMarkov.labelEn) || '--'} (
              {String(shockedMarkov.probabilityPct ?? '--')}%)
            </div>
          </div>
          <div className="rounded-lg bg-[var(--bg-surface)] p-2 border border-[var(--border-subtle)] col-span-2 sm:col-span-1">
            <div className="text-[9.5px] text-[var(--text-muted)]">
              {isVi ? 'Kelly & Tranche Mới' : 'Shocked Kelly'}
            </div>
            <div className="font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-300 mt-0.5">
              {String(d.shockedKellyMultiplier ?? '--')}x · $
              {Number(d.shockedRecommendedBuyUsd || 0).toLocaleString('en-US')}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)] text-[10.5px]">
          <span className="font-mono tabular-nums text-[var(--text-secondary)]">
            OU P50: ${Number(d.shockedOuConeP50Usd || 0).toLocaleString('en-US')} · STH 155D Stop: $
            {Number(d.sth155dTrailingStopUsd || 0).toLocaleString('en-US')}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigateTab('valuation')}
              className="font-bold text-indigo-600 dark:text-indigo-300 hover:underline cursor-pointer"
            >
              {isVi ? 'Bàn Chỉ Huy ↗' : 'Command Desk ↗'}
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('models')}
              className="font-bold text-indigo-600 dark:text-indigo-300 hover:underline cursor-pointer"
            >
              {isVi ? 'Radar Chu Kỳ ↗' : 'Cycle Radar ↗'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (trace.name === 'simulate_dca_scenario') {
    return (
      <div
        data-testid="ai-generative-tool-card"
        className="rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-3 space-y-2 text-[11px]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-bold text-cyan-700 dark:text-cyan-300">
            {isVi
              ? `Kịch Bản ${String(d.activeScenario || 'LIVE')}`
              : `Scenario ${String(d.activeScenario || 'LIVE')}`}
          </span>
          <span className="font-mono font-bold tabular-nums text-[var(--text-primary)]">
            Confluence {String(d.confluenceScore ?? '--')}/100 · {String(d.recommendedMultiplier ?? '--')}x
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono tabular-nums text-[var(--text-secondary)]">
          <span>
            {isVi ? 'Ngân sách' : 'Budget'}: ${Number(d.monthlyBudgetUsd || 0).toLocaleString('en-US')}/mo
          </span>
          <span>Limit 1: ${Number(d.limit1PriceUsd || 0).toLocaleString('en-US')}</span>
          <span>Limit 2: ${Number(d.limit2PriceUsd || 0).toLocaleString('en-US')}</span>
        </div>
      </div>
    );
  }

  return null;
};

export interface QuantAiCopilotPanelProps {
  externalPromptRequest: { id: number; text: string } | null;
  onPromptConsumed: () => void;
  onGeneratingChange?: (generating: boolean) => void;
}

export const QuantAiCopilotPanel: React.FC<QuantAiCopilotPanelProps> = ({
  externalPromptRequest,
  onPromptConsumed,
  onGeneratingChange,
}) => {
  const locale = useTerminalStore((s) => s.locale);
  const activeTab = useTerminalStore((s) => s.activeTab);
  const experienceMode = useTerminalStore((s) => s.experienceMode);
  const isPro = experienceMode === 'pro';
  const aiContextMetric = useTerminalStore((s) => s.aiContextMetric);
  const activeChartContext = useTerminalStore((s) => s.activeChartContext);
  const clearAiContextMetric = useTerminalStore((s) => s.clearAiContextMetric);
  const setActiveTab = useTerminalStore((s) => s.setActiveTab);
  const executeSpotDca = useTerminalStore((s) => s.executeSpotDca);
  const isVi = locale === 'vi';

  const unified = useUnifiedMetrics();
  const instDesk = useMemo(
    () => calculateInstitutionalCommandDesk(unified.institutionalInput),
    [unified.institutionalInput]
  );

  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [modelTier, setModelTier] = useState<AiModelTier>('auto');
  const [isGenerating, setIsGenerating] = useState(false);
  const [liveStatusAnnouncement, setLiveStatusAnnouncement] = useState('');
  const [byokState, setByokState] = useState(() => getSessionByokConfig());
  const [byokProviderInput, setByokProviderInput] = useState<ByokProvider>(
    () => getSessionByokConfig()?.provider || 'gemini'
  );
  const [byokKeyInput, setByokKeyInput] = useState(() => getSessionByokConfig()?.apiKey || '');
  const [byokModelInput, setByokModelInput] = useState(() => getSessionByokConfig()?.model || '');
  const [byokSavedToast, setByokSavedToast] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const lastConsumedReqIdRef = useRef<number>(0);

  const byokPopoverId = useId();
  const providerSelectId = useId();
  const keyInputId = useId();
  const modelInputId = useId();

  useEffect(() => {
    onGeneratingChange?.(isGenerating);
  }, [isGenerating, onGeneratingChange]);

  useEffect(() => {
    registerWebMcpTools();
  }, []);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, isGenerating]);

  const routeAwarePrompts = useMemo(() => {
    if (!isPro) {
      if (isVi) {
        return [
          'Hôm nay có nên mua Bitcoin không? Giải thích đơn giản cho người mới',
          'Với ngân sách 5 triệu/tháng, tôi nên chia tiền mua Bitcoin thế nào cho an toàn?',
          'Giá Bitcoin hiện tại đang đắt hay rẻ so với lịch sử? Có rủi ro gì lớn không?',
          'So sánh mua Bitcoin định kỳ $1,000/tháng với Vàng SJC từ 2023 đến nay',
        ];
      }
      return [
        'Is today a good time to buy Bitcoin? Explain simply for a beginner',
        'How should I split a $500/month budget safely when buying Bitcoin?',
        'Is Bitcoin cheap or expensive compared to history right now?',
        'Compare buying $1,000/mo of Bitcoin vs Gold from 2023 to today',
      ];
    }

    if (isVi) {
      const common = [
        'Stress-Test danh mục nếu BTC sập -30% & DVOL tăng +20 điểm: Sàn giá vốn nào đỡ giá và Kelly khuyến nghị mua bao nhiêu?',
        'Phân tích Chuyển đổi 4 Trạng thái Markov, Nón Ornstein-Uhlenbeck 90D (P10-P90) và Tỷ lệ Kelly hiện tại',
        'Kiểm tra xác suất BTC chạm $85,000 trong 90 ngày tới',
        'Mở biểu đồ /market tuần 1W kèm MVRV & Conformal Cone 90D',
      ];
      if (activeTab === 'research') {
        return [
          'Chạy backtest DCA $1,000/tháng từ 2023-01-01 đến nay so với Vàng SJC',
          'Phân tích thanh khoản FRED US M2, WALCL & DXY hiện tại tác động tới BTC',
          common[0],
        ];
      }
      if (activeTab === 'portfolio') {
        return [
          common[0],
          'Đánh giá giá vốn danh mục & đề xuất lệnh Spot DCA 20% tối ưu hôm nay',
          common[1],
        ];
      }
      if (activeTab === 'models') {
        return [
          common[1],
          'Mô phỏng kịch bản BEAR_TRAP để xem điểm Confluence & Limit 1/2',
          common[2],
        ];
      }
      return [
        common[0],
        common[1],
        'Chạy backtest DCA $1,000/tháng từ 2024-01-01 đến nay',
        common[3],
      ];
    }

    return [
      'Run a -30% BTC crash & +20 DVOL shock Stress Test across 3 cost-basis floors and Kelly sizing',
      'Analyze 4-State Markov Regime transitions, 90D Ornstein-Uhlenbeck Cone (P10-P90) & Kelly sizing',
      'Compute odds of BTC reaching $85,000 within 90 days',
      'Run a custom DCA backtest at $1,000/mo from 2024-01-01 to today',
    ];
  }, [isVi, activeTab, isPro]);

  const submitPrompt = useCallback(
    async (rawText: string) => {
      const trimmed = rawText.trim();
      if (!trimmed || isGenerating) return;

      const userMsgId = `u_${Date.now()}`;
      const assistantMsgId = `a_${Date.now() + 1}`;
      const historySnapshot = [...messages];

      const userMsg: AiChatMessage = {
        id: userMsgId,
        role: 'user',
        content: trimmed,
        timestamp: Date.now(),
      };

      const placeholderAssistant: AiChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        reasoning: null,
        isStreaming: true,
        toolTraces: [],
        timestamp: Date.now(),
      };

      setMessages((prev) => [...prev, userMsg, placeholderAssistant]);
      setIsGenerating(true);
      setLiveStatusAnnouncement(
        isVi ? 'Atoryn AI đang phân tích dữ liệu và công cụ...' : 'Atoryn AI analyzing metrics & running tools...'
      );

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const result = await runQuantAiAgentTurn({
          history: historySnapshot,
          userPrompt: trimmed,
          locale,
          modelTier,
          abortSignal: controller.signal,
          onMeta: (meta) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, modelUsed: meta.model, provider: meta.provider }
                  : m
              )
            );
          },
          onReasoning: (chunk) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, reasoning: m.reasoning ? `${m.reasoning}${chunk}` : chunk }
                  : m
              )
            );
          },
          onToolTrace: (trace) => {
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== assistantMsgId) return m;
                const existing = m.toolTraces || [];
                const idx = existing.findIndex((t) => t.id === trace.id);
                const updatedTraces =
                  idx >= 0
                    ? existing.map((t, i) => (i === idx ? { ...trace } : t))
                    : [...existing, { ...trace }];
                return { ...m, toolTraces: updatedTraces };
              })
            );
          },
          onStagedOrder: (order) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantMsgId ? { ...m, stagedOrder: order } : m))
            );
          },
          onDelta: (chunk) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId ? { ...m, content: `${m.content}${chunk}` } : m
              )
            );
          },
        });

        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  content: result.content || m.content,
                  reasoning: result.reasoning || m.reasoning,
                  modelUsed: result.modelUsed,
                  provider: result.provider,
                  latencyMs: result.latencyMs,
                  isOfflineFallback: result.isOfflineFallback,
                  toolTraces: result.toolTraces.length > 0 ? result.toolTraces : m.toolTraces,
                  stagedOrder: result.stagedOrder || m.stagedOrder,
                  isStreaming: false,
                }
              : m
          )
        );
        setLiveStatusAnnouncement(
          isVi ? 'Atoryn AI đã hoàn tất phản hồi.' : 'Atoryn AI response complete.'
        );
      } catch (err: any) {
        const aborted = err?.name === 'AbortError';
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  content:
                    m.content ||
                    (aborted
                      ? isVi
                        ? '⏹️ Đã dừng tạo phản hồi theo yêu cầu.'
                        : '⏹️ Generation stopped by user.'
                      : isVi
                        ? '⚠️ Không thể hoàn tất yêu cầu.'
                        : '⚠️ Could not complete request.'),
                  isStreaming: false,
                }
              : m
          )
        );
        setLiveStatusAnnouncement(aborted ? 'Generation cancelled' : 'Response finished');
      } finally {
        abortRef.current = null;
        setIsGenerating(false);
      }
    },
    [isGenerating, isVi, locale, messages, modelTier]
  );

  // Trigger whenever drawer header search input or page "✨ Hỏi AI" button fires an external prompt
  useEffect(() => {
    if (
      externalPromptRequest &&
      externalPromptRequest.id !== lastConsumedReqIdRef.current &&
      externalPromptRequest.text.trim()
    ) {
      lastConsumedReqIdRef.current = externalPromptRequest.id;
      void submitPrompt(externalPromptRequest.text);
      onPromptConsumed();
    }
  }, [externalPromptRequest, onPromptConsumed, submitPrompt]);

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleClearChat = () => {
    abortRef.current?.abort();
    setMessages([]);
    setIsGenerating(false);
  };

  const handleSaveByok = (e: React.FormEvent) => {
    e.preventDefault();
    if (!byokKeyInput.trim()) {
      clearSessionByokConfig();
      setByokState(null);
    } else {
      const next = {
        provider: byokProviderInput,
        apiKey: byokKeyInput.trim(),
        model: byokModelInput.trim() || undefined,
      };
      setSessionByokConfig(next);
      setByokState(next);
    }
    setByokSavedToast(true);
    setTimeout(() => setByokSavedToast(false), 1800);
  };

  const handleConfirmOrder = (msgId: string, amountUsd: number, limitPriceUsd: number) => {
    executeSpotDca(amountUsd, limitPriceUsd);
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId && m.stagedOrder
          ? {
              ...m,
              stagedOrder: {
                ...m.stagedOrder,
                status: 'executed',
                executedAt: Date.now(),
              },
            }
          : m
      )
    );
  };

  const handleDismissOrder = (msgId: string) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId && m.stagedOrder
          ? {
              ...m,
              stagedOrder: { ...m.stagedOrder, status: 'dismissed' },
            }
          : m
      )
    );
  };

  return (
    <div className="space-y-3" data-testid="quant-ai-copilot-panel">
      {/* Screen reader polite status region — announces only start & end, never noisy character deltas */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveStatusAnnouncement}
      </div>

      {/* Model Tier + Connection Status + BYOK Popover Strip (Simplified in Simple Mode) */}
      {isPro ? (
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border-subtle)]">
          <div
            className="inline-flex items-center gap-1 rounded-xl bg-[var(--bg-subtle)] p-1 border border-[var(--border-subtle)]"
            role="group"
            aria-label={isVi ? 'Chế độ suy luận AI' : 'AI Model Tier'}
          >
            {(
              [
                { id: 'auto', labelVi: 'Auto · Gemma 4', labelEn: 'Auto · Gemma 4' },
                { id: 'reasoning', labelVi: 'Sâu · Qwen 3.8', labelEn: 'Deep · Qwen 3.8' },
                { id: 'fast', labelVi: 'Nhanh · Edge', labelEn: 'Fast · Edge' },
              ] as const
            ).map((tier) => (
              <button
                key={tier.id}
                type="button"
                aria-pressed={modelTier === tier.id}
                onClick={() => setModelTier(tier.id)}
                className={`min-h-[30px] px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                  modelTier === tier.id
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]'
                }`}
              >
                {isVi ? tier.labelVi : tier.labelEn}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 relative">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10.5px] font-semibold border ${
                byokState
                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                  : 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/30'
              }`}
            >
              <Cpu className="w-3 h-3" />
              {byokState ? `BYOK · ${byokState.provider.toUpperCase()}` : 'Workers AI · Zero-Config'}
            </span>

            <button
              type="button"
              {...({ popoverTarget: byokPopoverId } as Record<string, string>)}
              data-testid="ai-byok-trigger-btn"
              className="min-h-[32px] min-w-[32px] inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--bg-subtle)] hover:bg-[var(--bg-surface)] border border-[var(--border-subtle)] transition-colors cursor-pointer"
              title={isVi ? 'Cấu hình API Key riêng (Zero-Knowledge)' : 'Optional BYOK API Key (Session-only)'}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{isVi ? 'BYOK Key' : 'BYOK Key'}</span>
            </button>

            {messages.length > 0 && (
              <button
                type="button"
                onClick={handleClearChat}
                className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg px-2 py-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 border border-[var(--border-subtle)] transition-colors cursor-pointer"
                title={isVi ? 'Xóa hội thoại' : 'Clear chat'}
                aria-label={isVi ? 'Xóa hội thoại' : 'Clear chat'}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}

          {/* Native Top-Layer Zero-Knowledge BYOK Popover */}
          <div
            id={byokPopoverId}
            {...({ popover: 'auto' } as Record<string, string>)}
            className="m-auto w-[min(92vw,360px)] rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 text-[var(--text-primary)] shadow-2xl"
          >
            <form onSubmit={handleSaveByok} className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold">
                  <ShieldCheck className="w-4 h-4 text-emerald-500" />
                  <span>{isVi ? 'BYOK Zero-Knowledge (Tùy chọn)' : 'Zero-Knowledge BYOK (Optional)'}</span>
                </div>
                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-muted)]">
                  sessionStorage
                </span>
              </div>
              <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                {isVi
                  ? 'Mặc định terminal chạy miễn phí trên Cloudflare Workers AI. Nhập key Gemini/OpenAI/OpenRouter nếu muốn chạy model riêng — khóa chỉ lưu trong tab hiện tại, tự xóa khi đóng.'
                  : 'Default runs free on Cloudflare Workers AI. Optionally provide your own Gemini/OpenAI/OpenRouter key — kept in tab memory/sessionStorage only.'}
              </p>

              <div className="space-y-1">
                <label htmlFor={providerSelectId} className="block text-[11px] font-semibold">
                  {isVi ? 'Nhà cung cấp (Provider)' : 'Provider'}
                </label>
                <select
                  id={providerSelectId}
                  value={byokProviderInput}
                  onChange={(e) => setByokProviderInput(e.target.value as ByokProvider)}
                  className="w-full min-h-[36px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                >
                  <option value="gemini">Google Gemini (gemini-2.5-flash)</option>
                  <option value="openai">OpenAI (gpt-4.1-mini)</option>
                  <option value="openrouter">OpenRouter</option>
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor={keyInputId} className="block text-[11px] font-semibold">
                  API Key
                </label>
                <input
                  id={keyInputId}
                  type="password"
                  value={byokKeyInput}
                  onChange={(e) => setByokKeyInput(e.target.value)}
                  placeholder="AIza... / sk-..."
                  autoComplete="off"
                  className="w-full min-h-[36px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor={modelInputId} className="block text-[11px] font-semibold">
                  {isVi ? 'Model tùy chỉnh (để trống = mặc định)' : 'Custom Model (optional)'}
                </label>
                <input
                  id={modelInputId}
                  type="text"
                  value={byokModelInput}
                  onChange={(e) => setByokModelInput(e.target.value)}
                  placeholder="gemini-2.5-flash"
                  className="w-full min-h-[36px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setByokKeyInput('');
                    setByokModelInput('');
                    clearSessionByokConfig();
                    setByokState(null);
                  }}
                  className="min-h-[34px] rounded-lg px-2.5 py-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                >
                  {isVi ? 'Gỡ Key' : 'Clear Key'}
                </button>
                <button
                  type="submit"
                  className="min-h-[34px] rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1 text-[11px] font-bold text-white cursor-pointer"
                >
                  {byokSavedToast
                    ? isVi
                      ? '✓ Đã lưu phiên'
                      : '✓ Saved'
                    : isVi
                      ? 'Áp Dụng Phiên Này'
                      : 'Apply to Session'}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
      ) : (
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border-subtle)]">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
            <Sparkles className="w-3.5 h-3.5 text-indigo-500" aria-hidden="true" />
            <span>{isVi ? 'Trợ Lý Bitcoin AI — Giải Đáp Dễ Hiểu' : 'Bitcoin AI Assistant — Plain Answers'}</span>
          </div>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClearChat}
              className="min-h-[30px] px-2 py-1 rounded-lg text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 border border-[var(--border-subtle)] cursor-pointer"
            >
              {isVi ? 'Hội thoại mới' : 'New chat'}
            </button>
          )}
        </div>
      )}

      {/* Live Institutional Regime & Provenance Bar (Pro Mode only; Simple Mode keeps chat calm) */}
      {isPro && (
        <div
          data-testid="ai-institutional-telemetry-strip"
          className="flex flex-wrap items-center justify-between gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/70 px-2.5 py-1.5 text-[10.5px]"
        >
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-bold ${unified.markovRegime.toneClass}`}
            >
              Markov: {isVi ? unified.markovRegime.labelVi : unified.markovRegime.labelEn} (
              {unified.markovRegime.probabilityPct.toFixed(0)}%)
            </span>
            <span className="font-mono tabular-nums text-[var(--text-secondary)]">
              OU P50: ${Math.round(unified.ouCone90d.p50).toLocaleString('en-US')} • μ*: $
              {Math.round(unified.ouCone90d.equilibriumPrice).toLocaleString('en-US')}
            </span>
            <span className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
              Kelly: {instDesk.kellyMultiplier.toFixed(2)}x (Payoff {instDesk.payoffRatio.toFixed(2)}x)
            </span>
          </div>
          <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[var(--text-muted)] shrink-0">
            <ShieldCheck className="w-3 h-3 text-emerald-500" aria-hidden="true" />
            SSOT: Binance · CoinMetrics · Deribit v2 · FRED
          </span>
        </div>
      )}

      {/* Active Contextual Chart/Metric Pill + 3 Guided Prompts */}
      {aiContextMetric && (
        <div
          data-testid="ai-context-pill"
          className="rounded-xl border border-indigo-500/30 bg-indigo-500/8 p-2.5 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-600 text-white px-2.5 py-0.5 text-[10.5px] font-bold font-mono">
              <span>[BTC]</span>
              <span>
                {activeChartContext
                  ? `${activeChartContext.metricName} (${activeChartContext.metricValue} · ${activeChartContext.timeframe})`
                  : aiContextMetric.metricName}
              </span>
            </span>
            <button
              type="button"
              onClick={clearAiContextMetric}
              aria-label={isVi ? 'Bỏ ngữ cảnh chỉ số' : 'Clear metric context'}
              className="text-xs font-bold text-[var(--text-muted)] hover:text-[var(--text-primary)] px-1.5 py-0.5 rounded cursor-pointer"
            >
              ×
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {aiContextMetric.suggestions.slice(0, 3).map((sug, idx) => (
              <button
                key={idx}
                type="button"
                data-testid="ai-context-suggestion"
                onClick={() => void submitPrompt(sug)}
                className="px-2.5 py-1 rounded-lg border border-indigo-500/25 bg-[var(--bg-surface)] hover:bg-indigo-500/15 text-[10.5px] font-semibold text-left text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                {sug}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Conversation Timeline or Empty Prompt Starters */}
      {messages.length === 0 ? (
        <div className="space-y-2.5">
          <div className="rounded-xl border border-indigo-500/20 bg-indigo-500/5 p-3">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-indigo-600 dark:text-indigo-300 uppercase tracking-wider mb-1">
              <Sparkles className="w-3.5 h-3.5" />
              <span>
                {isVi
                  ? 'Agentic Quant Copilot · Đọc Live SSOT & Chạy Công Cụ Thực Tế'
                  : 'Agentic Quant Copilot · Live SSOT & Real Tool Execution'}
              </span>
            </div>
            <p className="text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
              {isVi
                ? 'Hỏi bất kỳ câu hỏi vĩ mô/on-chain nào hoặc ra lệnh cho AI chạy backtest lịch sử, tính xác suất chạm giá Student-t, chuyển biểu đồ (/market 1W MVRV), mô phỏng Bear Trap hoặc chuẩn bị lệnh Spot DCA 1 chạm.'
                : 'Ask macro/on-chain questions or command the AI to run historical backtests, compute Student-t price target odds, switch chart modes (/market 1W MVRV), simulate scenarios, or stage 1-click Spot DCA orders.'}
            </p>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {routeAwarePrompts.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => void submitPrompt(chip)}
                className="min-h-[34px] px-3 py-1.5 rounded-xl bg-[var(--bg-subtle)] hover:bg-indigo-500/15 border border-[var(--border-subtle)] hover:border-indigo-500/40 text-[11px] font-semibold text-left text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div
          ref={scrollContainerRef}
          className="max-h-[58vh] sm:max-h-[calc(100dvh-250px)] overflow-y-auto space-y-3 pr-1"
        >
          <ol
            data-testid="ai-message-list"
            className="space-y-3 list-none p-0 m-0"
            aria-label={isVi ? 'Lịch sử hội thoại AI' : 'AI Conversation History'}
          >
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <li
                  key={msg.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                >
                  {isUser ? (
                    <div className="max-w-[88%] rounded-2xl rounded-tr-sm bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white shadow-sm">
                      {msg.content}
                    </div>
                  ) : (
                    <div className="w-full rounded-2xl rounded-tl-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 space-y-2 shadow-sm">
                      {/* Header meta strip */}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
                        <div className="flex items-center gap-1.5 font-bold text-indigo-600 dark:text-indigo-300">
                          <Bot className="w-3.5 h-3.5" />
                          <span>Atoryn Quant Agent</span>
                          {msg.modelUsed && (
                            <span className="font-mono font-normal text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-muted)]">
                              {msg.modelUsed.replace('@cf/', '')}
                            </span>
                          )}
                          {msg.isOfflineFallback && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold">
                              Offline SSOT
                            </span>
                          )}
                        </div>
                        {msg.latencyMs != null && (
                          <span className="text-[10px] font-mono text-[var(--text-muted)]">
                            {(msg.latencyMs / 1000).toFixed(1)}s
                          </span>
                        )}
                      </div>

                      {/* Real Client Tool Execution Badges & Inline Generative Quant Cards */}
                      {msg.toolTraces && msg.toolTraces.length > 0 && (
                        <div className="space-y-2">
                          {msg.toolTraces.map((trace) => (
                            <div key={trace.id} className="space-y-1.5">
                              <GenerativeToolQuantCard
                                trace={trace}
                                isVi={isVi}
                                onNavigateTab={setActiveTab}
                                onExecuteSpotDca={executeSpotDca}
                              />
                              <details className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-2.5 py-1.5 text-[11px]">
                                <summary className="flex items-center justify-between gap-2 cursor-pointer font-semibold text-emerald-700 dark:text-emerald-300 select-none">
                                  <span className="flex items-center gap-1.5 min-w-0 truncate">
                                    <Wrench className="w-3 h-3 shrink-0" aria-hidden="true" />
                                    <span className="font-mono">{trace.name}</span>
                                    <span className="text-[var(--text-secondary)] font-normal truncate">
                                      — {trace.summary}
                                    </span>
                                  </span>
                                  <span className="text-[10px] opacity-75 shrink-0">
                                    {trace.status === 'completed' ? '✓' : '…'}
                                  </span>
                                </summary>
                                <pre className="mt-1.5 overflow-x-auto rounded bg-[var(--bg-canvas)] p-2 font-mono text-[10px] text-[var(--text-secondary)] border border-[var(--border-subtle)]">
                                  {JSON.stringify({ input: trace.args, output: trace.data }, null, 2)}
                                </pre>
                              </details>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Collapsible Model Reasoning Trace */}
                      {msg.reasoning && (
                        <details className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 px-2.5 py-1.5 text-[11px]">
                          <summary className="cursor-pointer font-semibold text-[var(--text-muted)] select-none">
                            {isVi ? 'Quá trình suy luận định lượng (Reasoning Trace)' : 'Quantitative Reasoning Trace'}
                          </summary>
                          <div className="mt-1.5 text-[11px] leading-relaxed text-[var(--text-secondary)] whitespace-pre-wrap">
                            {msg.reasoning}
                          </div>
                        </details>
                      )}

                      {/* Markdown Answer Body */}
                      {msg.content ? (
                        <SafeQuantMarkdown content={msg.content} />
                      ) : msg.isStreaming ? (
                        <div className="flex items-center gap-2 py-1 text-xs text-[var(--text-muted)]">
                          <span className="inline-block w-2 h-2 rounded-full bg-indigo-500 animate-pulse" />
                          <span>
                            {isVi
                              ? 'Đang tổng hợp tín hiệu on-chain & thực thi công cụ...'
                              : 'Synthesizing telemetry & executing tools...'}
                          </span>
                        </div>
                      ) : null}

                      {/* Confirmation-Gated 1-Click Spot DCA Staging Card */}
                      {msg.stagedOrder && (
                        <div
                          data-testid="ai-staged-order-card"
                          className="mt-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs font-bold text-amber-800 dark:text-amber-200">
                            <span>
                              {isVi
                                ? 'Đề Xuất Lệnh Spot DCA (Chờ Xác Nhận)'
                                : 'Proposed Spot DCA Order (Confirmation Required)'}
                            </span>
                            <span className="font-mono tabular-nums">
                              ${msg.stagedOrder.amountUsd.toLocaleString('en-US')} @ $
                              {msg.stagedOrder.limitPriceUsd.toLocaleString('en-US')}
                            </span>
                          </div>
                          <p className="text-[11px] text-[var(--text-secondary)]">
                            {msg.stagedOrder.rationale} (~{msg.stagedOrder.btcEstimated} BTC)
                          </p>
                          {msg.stagedOrder.status === 'pending' ? (
                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              <button
                                type="button"
                                onClick={() =>
                                  handleConfirmOrder(
                                    msg.id,
                                    msg.stagedOrder!.amountUsd,
                                    msg.stagedOrder!.limitPriceUsd
                                  )
                                }
                                className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-[11px] font-bold text-white transition-colors cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                {isVi ? 'Xác Nhận & Ghi Sổ Lệnh DCA' : 'Confirm & Record Spot Order'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDismissOrder(msg.id)}
                                className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                {isVi ? 'Bỏ qua' : 'Dismiss'}
                              </button>
                            </div>
                          ) : msg.stagedOrder.status === 'executed' ? (
                            <div className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                              ✓ {isVi ? 'Đã ghi nhận lệnh vào Sổ Danh Mục (/portfolio).' : 'Recorded in Portfolio Ledger (/portfolio).'}
                            </div>
                          ) : (
                            <div className="text-[11px] text-[var(--text-muted)]">
                              {isVi ? 'Đã hủy đề xuất lệnh.' : 'Order proposal dismissed.'}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {/* Compact Stop Control + Quick Route Follow-up Chips */}
      {messages.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
          <div className="flex flex-wrap items-center gap-1.5">
            {routeAwarePrompts.slice(0, 2).map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={isGenerating}
                onClick={() => void submitPrompt(chip)}
                className="min-h-[30px] px-2.5 py-1 rounded-lg bg-[var(--bg-subtle)] hover:bg-indigo-500/15 disabled:opacity-50 border border-[var(--border-subtle)] text-[10.5px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                {chip}
              </button>
            ))}
          </div>
          {isGenerating && (
            <button
              type="button"
              onClick={handleStop}
              className="min-h-[32px] inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 px-3 py-1 text-[11px] font-bold text-white cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>{isVi ? 'Dừng AI' : 'Stop'}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
