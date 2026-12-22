import React from 'react';
import { CalendarClock } from 'lucide-react';
import {
  getCatalystCountdownDays,
  getUpcomingMacroCatalysts,
  MACRO_CATALYSTS,
  type MacroCatalyst,
} from '../../lib/macroCatalysts';

export { MACRO_CATALYSTS, getCatalystCountdownDays, type MacroCatalyst };

export interface MacroCatalystStripProps {
  isVi: boolean;
  className?: string;
}

function formatDayMonth(dateIso: string): string {
  const parts = dateIso.split('-');
  if (parts.length !== 3) return dateIso;
  return `${parts[2]}/${parts[1]}`;
}

export const MacroCatalystStrip: React.FC<MacroCatalystStripProps> = ({
  isVi,
  className = '',
}) => {
  const items = getUpcomingMacroCatalysts();

  return (
    <section
      data-testid="macro-catalyst-strip"
      aria-label={isVi ? 'Lịch sự kiện vĩ mô sắp tới' : 'Upcoming Macro Catalysts'}
      className={`rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] px-3.5 py-2 shadow-card flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2 ${className}`}
    >
      <div className="flex items-center gap-1.5 text-[11px] font-bold text-[var(--text-primary)] shrink-0">
        <CalendarClock className="w-3.5 h-3.5 text-amber-500 shrink-0" aria-hidden="true" />
        <span>{isVi ? 'Lịch Sự Kiện Vĩ Mô:' : 'Macro Catalysts:'}</span>
      </div>

      <div tabIndex={0} role="group" aria-label={isVi ? 'Cuộn ngang để xem các sự kiện' : 'Scroll for upcoming events'}
        className="flex overflow-x-auto sm:overflow-visible sm:flex-wrap items-center gap-2 min-w-0 sm:flex-1 pb-1 sm:pb-0">
        {items.map((cat) => {
          const daysLeft = getCatalystCountdownDays(cat.dateIso);
          const countdownText =
            daysLeft === 0
              ? isVi
                ? 'Hôm nay'
                : 'Today'
              : daysLeft > 0
                ? isVi
                  ? `Còn ${daysLeft} ngày`
                  : `${daysLeft}D`
                : isVi
                  ? `Đã qua ${Math.abs(daysLeft)}N`
                  : `${Math.abs(daysLeft)}D ago`;

          return (
            <div
              key={cat.id}
              data-testid={`macro-catalyst-item-${cat.id}`}
              title={`${cat.dateIso}: ${isVi ? cat.btcImplicationVi : cat.btcImplicationEn}`}
              className="inline-flex shrink-0 max-w-full items-center gap-1.5 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] cursor-help"
            >
              <span className="font-mono font-bold text-[var(--text-secondary)] tabular-nums">
                {formatDayMonth(cat.dateIso)}
              </span>
              <span className="font-semibold text-[var(--text-primary)]">
                {isVi ? cat.titleVi : cat.titleEn}
              </span>
              <span
                className={`px-1.5 py-0.2 rounded text-[9.5px] font-mono font-bold uppercase ${
                  cat.impact === 'HIGH'
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30'
                    : 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30'
                }`}
              >
                {cat.impact}
              </span>
              <span
                className={`font-mono text-[10px] shrink-0 font-semibold tabular-nums ${
                  daysLeft <= 2 && daysLeft >= 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                · {countdownText}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
};
