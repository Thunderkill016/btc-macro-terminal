import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Bell, ChevronDown, Clock, Info, Sparkles } from 'lucide-react';
import { inferGlossaryIdFromLabel, openMetricGlossary } from '../../lib/glossaryEvents';
import { formatRelativeLatestTag } from '../../lib/formatters';
import type { TelegramAlertPreset } from '../../types';
import { useQuantTerminalStore } from '../../store/useQuantTerminalStore';

export type SignalTone = 'positive' | 'negative' | 'warning' | 'info' | 'neutral';

const TONE_BADGE_CLASSES: Record<SignalTone, string> = {
  positive:
    'bg-[#16865C]/10 text-[#16865C] dark:bg-emerald-500/15 dark:text-emerald-300 border-[#16865C]/25',
  negative:
    'bg-[#DC5757]/10 text-[#DC5757] dark:bg-rose-500/15 dark:text-rose-300 border-[#DC5757]/25',
  warning:
    'bg-[#D97706]/10 text-[#B45309] dark:bg-amber-500/15 dark:text-amber-300 border-[#D97706]/25',
  info:
    'bg-[#2563EB]/10 text-[#2563EB] dark:bg-blue-500/15 dark:text-blue-300 border-[#2563EB]/25',
  neutral:
    'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-card)]',
};

const TONE_DOT_CLASSES: Record<SignalTone, string> = {
  positive: 'bg-[#16865C] dark:bg-emerald-400',
  negative: 'bg-[#DC5757] dark:bg-rose-400',
  warning: 'bg-[#D97706] dark:bg-amber-400',
  info: 'bg-[#2563EB] dark:bg-blue-400',
  neutral: 'bg-[var(--text-muted)]',
};

export const TrafficLightBadge: React.FC<{
  tone: SignalTone;
  children: React.ReactNode;
  showDot?: boolean;
  wrap?: boolean;
  title?: string;
  className?: string;
}> = ({ tone, children, showDot = true, wrap = false, title, className = '' }) => (
  <span
    title={title}
    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${
      wrap ? 'whitespace-normal leading-snug text-left max-w-full' : 'whitespace-nowrap'
    } ${TONE_BADGE_CLASSES[tone]} ${className}`}
  >
    {showDot && <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${TONE_DOT_CLASSES[tone]}`} aria-hidden="true" />}
    <span
      className={
        wrap
          ? 'min-w-0 break-words inline-flex flex-wrap items-center gap-1.5'
          : 'inline-flex items-center gap-1.5 whitespace-nowrap'
      }
    >
      {children}
    </span>
  </span>
);

export const SectionCard: React.FC<{
  id?: string;
  'data-testid'?: string;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  action?: React.ReactNode;
  onAskAi?: () => void;
  askAiLabel?: string;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}> = ({ id, 'data-testid': dataTestId, title, subtitle, action, onAskAi, askAiLabel, children, className = '', bodyClassName = 'p-5' }) => (
  <section
    id={id}
    data-testid={dataTestId}
    className={`rounded-xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-[var(--shadow-card)] ${className}`}
  >
    {(title || action || onAskAi) && (
      <div className="px-5 py-3.5 border-b border-[var(--border-card)] flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          {title && (
            <h2 className="text-sm font-bold text-[var(--text-primary)] tracking-tight leading-snug">
              {title}
            </h2>
          )}
          {subtitle && (
            <p className="text-xs text-[var(--text-muted)] mt-0.5 leading-relaxed">{subtitle}</p>
          )}
        </div>
        {(action || onAskAi) && (
          <div className="min-w-0 max-w-full flex flex-wrap items-center gap-2">
            {action}
            {onAskAi && (
              <button
                type="button"
                onClick={onAskAi}
                data-testid="card-ask-ai-btn"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-500/12 hover:bg-violet-500/20 text-violet-700 dark:text-violet-300 border border-violet-500/25 text-[11px] font-bold whitespace-nowrap transition-colors cursor-pointer"
              >
                <Sparkles className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>{askAiLabel || 'Hỏi AI'}</span>
              </button>
            )}
          </div>
        )}
      </div>
    )}
    <div className={bodyClassName}>{children}</div>
  </section>
);

const TONE_HEX: Record<SignalTone, string> = {
  positive: '#16865C',
  negative: '#DC5757',
  warning: '#D97706',
  info: '#2563EB',
  neutral: '#64748B',
};

export const SemiCircleGauge: React.FC<{
  valuePct: number;
  tone?: SignalTone;
  size?: number;
}> = ({ valuePct, tone = 'info', size = 62 }) => {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(valuePct) ? valuePct : 50));
  const r = 24;
  const cx = 32;
  const cy = 30;
  const arcLen = Math.PI * r;
  const dashOffset = arcLen * (1 - clamped / 100);
  const strokeColor = TONE_HEX[tone];
  const height = Math.round(size * 0.56);

  return (
    <svg
      width={size}
      height={height}
      viewBox="0 0 64 36"
      aria-hidden="true"
      className="shrink-0 overflow-visible"
    >
      <path
        d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
        fill="none"
        stroke="currentColor"
        className="text-[var(--border-subtle)] opacity-60"
        strokeWidth="5.5"
        strokeLinecap="round"
      />
      <path
        d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
        fill="none"
        stroke={strokeColor}
        strokeWidth="5.5"
        strokeLinecap="round"
        strokeDasharray={`${arcLen.toFixed(2)} ${arcLen.toFixed(2)}`}
        strokeDashoffset={dashOffset.toFixed(2)}
      />
    </svg>
  );
};

export const MetricKpiCard: React.FC<{
  label: string;
  value: React.ReactNode;
  delta?: string;
  tone?: SignalTone;
  badgeText?: string;
  badgeTooltip?: string;
  secondaryBadge?: { text: string; tone: SignalTone; tooltip?: string } | null;
  warningNote?: React.ReactNode;
  observedAtUtc?: string | number | null;
  onAskAi?: () => void;
  plainExplanation: string;
  technicalDetails?: React.ReactNode;
  defaultOpenTechnical?: boolean;
  technicalLabel?: string;
  glossaryId?: string;
  gaugePct?: number;
  chartCta?: { label: string; onClick: () => void };
  alertPreset?: TelegramAlertPreset;
}> = ({
  label,
  value,
  delta,
  tone = 'neutral',
  badgeText,
  badgeTooltip,
  secondaryBadge,
  warningNote,
  observedAtUtc,
  onAskAi,
  plainExplanation,
  technicalDetails,
  defaultOpenTechnical = false,
  technicalLabel = 'Chi tiết kỹ thuật',
  glossaryId,
  gaugePct,
  chartCta,
  alertPreset,
}) => {
  const locale = useQuantTerminalStore((s) => s.locale);
  const isVi = locale === 'vi';
  const latestTag = formatRelativeLatestTag(observedAtUtc, isVi);
  const resolvedGlossaryId = glossaryId ?? inferGlossaryIdFromLabel(label);
  return (
  <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-[var(--shadow-card)] p-4 flex flex-col justify-between gap-2.5">
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1.5 min-h-[2.25rem]">
        <span className="text-xs font-semibold text-[var(--text-muted)] leading-snug flex-1 min-w-[120px] inline-flex items-center gap-1">
          <span>{label}</span>
          {resolvedGlossaryId && (
            <button
              type="button"
              onClick={() => openMetricGlossary(resolvedGlossaryId)}
              aria-label={`Giải thích chỉ số ${label}`}
              title={`Xem giải thích đơn giản cho "${label}"`}
              data-testid={`kpi-help-${resolvedGlossaryId}`}
              className="inline-flex items-center justify-center w-4 h-4 rounded-full text-[var(--text-muted)] hover:text-[#2563EB] hover:bg-[#2563EB]/10 transition-colors cursor-pointer shrink-0"
            >
              <Info className="w-3 h-3" aria-hidden="true" />
            </button>
          )}
          {alertPreset && (
            <button
              type="button"
              onClick={() => useQuantTerminalStore.getState().openTelegramAlertWithPreset(alertPreset)}
              aria-label={`Đặt cảnh báo Telegram @AtorynBot cho ${label}`}
              title={`Đặt cảnh báo 1 chạm: ${alertPreset.conditionVi}`}
              data-testid={`kpi-bell-${alertPreset.id}`}
              className="inline-flex items-center justify-center w-4 h-4 rounded-full text-[var(--text-muted)] hover:text-[#D97706] hover:bg-amber-500/12 transition-colors cursor-pointer shrink-0"
            >
              <Bell className="w-3 h-3" aria-hidden="true" />
            </button>
          )}
        </span>
        {(badgeText || secondaryBadge) && (
          <div className="max-w-full min-w-0 flex flex-wrap items-center gap-1">
            {badgeText && (
              <TrafficLightBadge
                tone={tone}
                title={badgeTooltip}
                className={badgeTooltip ? 'cursor-help' : undefined}
              >
                {badgeText}
              </TrafficLightBadge>
            )}
            {secondaryBadge && (
              <TrafficLightBadge
                tone={secondaryBadge.tone}
                title={secondaryBadge.tooltip}
                className={secondaryBadge.tooltip ? 'cursor-help' : undefined}
              >
                {secondaryBadge.text}
              </TrafficLightBadge>
            )}
          </div>
        )}
      </div>
      <div className="flex items-end justify-between gap-2">
        <div className="flex items-baseline gap-2 flex-wrap">
          <span className="text-2xl font-extrabold text-[var(--text-primary)] tabular-nums tracking-tight">
            {value}
          </span>
          {delta && (
            <span
              className={`text-xs font-semibold tabular-nums ${
                tone === 'positive'
                  ? 'text-[#16865C] dark:text-emerald-400'
                  : tone === 'negative'
                  ? 'text-[#DC5757] dark:text-rose-400'
                  : tone === 'warning'
                  ? 'text-[#D97706] dark:text-amber-400'
                  : 'text-[var(--text-muted)]'
              }`}
            >
              {delta}
            </span>
          )}
        </div>
        {gaugePct !== undefined && <SemiCircleGauge valuePct={gaugePct} tone={tone} />}
      </div>
      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{plainExplanation}</p>
      {warningNote && (
        <div
          data-testid="kpi-warning-note"
          className="text-[11px] leading-snug rounded-lg border border-amber-500/30 bg-amber-500/10 text-[#B45309] dark:text-amber-300 px-2.5 py-1.5 font-medium"
        >
          {warningNote}
        </div>
      )}
      {(latestTag || onAskAi) && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[10.5px] font-mono tabular-nums text-[var(--text-muted)]">
          {latestTag ? (
            <span
              title={
                latestTag.ageMinutes > 24 * 60
                  ? `${latestTag.utcTooltip} · ${isVi ? 'Dữ liệu trễ hơn 24 giờ' : 'Data older than 24h'}`
                  : latestTag.utcTooltip
              }
              data-testid="kpi-latest-tag"
              data-stale={latestTag.ageMinutes > 24 * 60 ? 'true' : undefined}
              className={`inline-flex items-center gap-1 cursor-help whitespace-nowrap ${
                latestTag.ageMinutes > 24 * 60
                  ? 'rounded px-1.5 py-0.5 -ml-1.5 bg-amber-100/80 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 font-semibold'
                  : ''
              }`}
            >
              <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span>{latestTag.label}</span>
              {latestTag.ageMinutes > 24 * 60 && (
                <span className="font-sans text-[10px]">{isVi ? '· Trễ >24h' : '· Delayed >24h'}</span>
              )}
            </span>
          ) : (
            <span />
          )}
          {onAskAi && (
            <button
              type="button"
              onClick={onAskAi}
              className="inline-flex items-center gap-1 text-[10.5px] font-sans font-bold text-violet-600 dark:text-violet-400 hover:underline whitespace-nowrap cursor-pointer"
            >
              <Sparkles className="w-3 h-3" aria-hidden="true" />
              <span>{isVi ? 'Hỏi AI' : 'Ask AI'}</span>
            </button>
          )}
        </div>
      )}
    </div>

    {(technicalDetails || chartCta) && (
      <div className="pt-2 border-t border-[var(--border-card)] space-y-2">
        {technicalDetails && (
          <details
            open={defaultOpenTechnical}
            className="group text-[11px] text-[var(--text-muted)]"
          >
            <summary className="list-none cursor-pointer flex items-center justify-between font-semibold text-[var(--brand-accent)] select-none">
              <span>{technicalLabel}</span>
              <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
            </summary>
            <div className="mt-2 space-y-1 text-[11px] font-mono text-[var(--text-secondary)] leading-relaxed">
              {technicalDetails}
            </div>
          </details>
        )}
        {chartCta && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={chartCta.onClick}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-[#2563EB] dark:text-blue-400 hover:underline cursor-pointer"
            >
              <span>{chartCta.label}</span>
              <ArrowRight className="w-3 h-3" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    )}
  </div>
  );
};

export const PlainGuideBanner: React.FC<{
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ title, description, action }) => (
  <div className="rounded-xl bg-[#2563EB]/[0.06] dark:bg-blue-500/10 border border-[#2563EB]/20 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
    <div className="flex items-start gap-2.5 min-w-0">
      <Info className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0 mt-0.5" aria-hidden="true" />
      <div className="min-w-0">
        <div className="text-xs font-bold text-[var(--text-primary)]">{title}</div>
        <p className="text-xs text-[var(--text-secondary)] leading-relaxed mt-0.5">{description}</p>
      </div>
    </div>
    {action && <div className="shrink-0">{action}</div>}
  </div>
);

export const FormulaDisclosure: React.FC<{
  summary: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
}> = ({ summary, children, defaultOpen = false }) => (
  <details
    open={defaultOpen}
    className="group rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] px-4 py-3 text-xs"
  >
    <summary className="list-none cursor-pointer flex items-center justify-between gap-2 font-semibold text-[var(--text-primary)] select-none">
      <span>{summary}</span>
      <ChevronDown className="w-4 h-4 text-[var(--text-muted)] transition-transform group-open:rotate-180" aria-hidden="true" />
    </summary>
    <div className="mt-3 pt-3 border-t border-[var(--border-card)] text-[var(--text-secondary)] leading-relaxed">
      {children}
    </div>
  </details>
);

export const LazyViewportChart: React.FC<{
  children: React.ReactNode;
  minHeight?: number;
  testId?: string;
}> = ({ children, minHeight = 280, testId }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState<boolean>(
    () => typeof IntersectionObserver === 'undefined'
  );

  useEffect(() => {
    if (visible) return;
    const node = hostRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '180px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [visible]);

  return (
    <div ref={hostRef} data-testid={testId}>
      {visible ? (
        children
      ) : (
        <div
          className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] animate-pulse"
          style={{ minHeight }}
          aria-busy="true"
        />
      )}
    </div>
  );
};
