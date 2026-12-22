import { ChevronDown, CircleAlert, Database } from 'lucide-react';
import { SourceSummary, type useSourceSummary } from '../../shared/ui/SourceSummary';
import { ageAt, describeAge } from '../../lib/spotStatus';
import type { EdgeValuation } from './edgeValuation';

export type OverviewSources = ReturnType<typeof useSourceSummary>;

// A refreshed snapshot can supply a display price, but never mark a feed live.
export function withOverviewQuote(
  input: OverviewSources,
  data: EdgeValuation | null,
  vi: boolean
): OverviewSources {
  const original = input.spot;
  if (
    !data ||
    original.feed ||
    original.sourceCode === 'scenario' ||
    (original.price != null &&
      original.received &&
      original.received.seconds <= Math.floor(Math.max(0, input.now - data.at) / 1000))
  ) {
    return input;
  }
  const received = ageAt(data.at, input.now, 30_000);
  if (!received) return input;
  const spot = {
    ...original,
    fresh: false,
    price: data.price,
    unit: 'USD' as const,
    source: ['Edge', ...data.venues].join(' · '),
    sourceCode: 'ssr' as const,
    event: null,
    received,
    delay: null,
  };
  const [, ...others] = input.rows;
  return {
    ...input,
    spot,
    rows: [['Spot · ' + spot.source, describeAge(received, vi), false], ...others],
  };
}

export function openOverviewSourcesPanel() {
  const panel = document.querySelector<HTMLDetailsElement>('#overview-sources');
  if (!panel) return;
  panel.open = true;
  panel.querySelector('summary')?.focus({ preventScroll: true });
  panel.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

export function SourcesAccordion({
  vi,
  sources,
  fxLabel,
  refreshing,
}: {
  vi: boolean;
  sources: OverviewSources;
  fxLabel: string;
  refreshing: boolean;
}) {
  const { spot } = sources;
  const pending = sources.rows.filter((row) => !row[2]).length;
  const pendingNames = sources.rows
    .filter((row) => !row[2])
    .map((row) => row[0].split(' · ')[0]);

  return (
    <details
      id="overview-sources"
      className="group rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] scroll-mt-[calc(var(--terminal-header-h,100px)+10px)]"
    >
      <summary className="list-none flex flex-wrap items-center gap-2 min-h-[42px] px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]/60 rounded-xl cursor-pointer select-none transition-colors">
        <Database className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{vi ? 'Chi tiết nguồn dữ liệu' : 'Data sources'}</span>
        <span className="ml-auto font-normal text-[var(--text-secondary)]">
          {refreshing
            ? vi ? 'Đang cập nhật…' : 'Refreshing…'
            : pending
            ? vi
              ? `${pending}/${sources.rows.length} nguồn trễ: ${pendingNames.join(', ')}`
              : `${pending}/${sources.rows.length} delayed: ${pendingNames.join(', ')}`
            : vi
            ? 'Đủ 6/6 nguồn mới'
            : 'All 6/6 sources fresh'}
        </span>
        <ChevronDown
          className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <div className="px-4 pb-4 pt-2.5 space-y-2.5 text-xs text-[var(--text-secondary)] border-t border-[var(--border-card)]/60">
        <SourceSummary data={sources} vi={vi} />
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] leading-relaxed">
          <span>
            {spot.feed ? (vi ? 'Nhận' : 'Receipt') : 'Snapshot'}: {spot.received?.utc ?? '—'}
            {spot.feed && spot.delay != null ? ` (lag ~${spot.delay} ms)` : ''}
          </span>
          <span>USDT/VND: {fxLabel}</span>
        </div>
      </div>
    </details>
  );
}

export function PendingAction({ vi, sources }: { vi: boolean; sources: OverviewSources }) {
  const { sthDate, sthExpired } = sources;
  const missing = sources.rows.filter((row) => !row[2]).map((row) => row[0].split(' · ')[0]);
  return (
    <div
      data-testid="overview-hold"
      className="flex items-start gap-2.5 rounded-xl border border-[#D97706]/35 bg-[#D97706]/[0.06] dark:bg-amber-500/10 px-3.5 py-3 text-xs sm:text-[13px] text-[#92400E] dark:text-amber-200 leading-relaxed"
    >
      <CircleAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
      <div className="space-y-1 min-w-0">
        <strong className="font-bold text-[var(--text-primary)]">
          {sources.spot.price != null
            ? vi ? 'Đang đồng bộ dữ liệu mô hình' : 'Synchronizing model inputs'
            : vi ? 'Cần bổ sung dữ liệu trực tiếp' : 'Waiting for live quote'}
        </strong>
        <p>
          {sthDate && sthExpired && (
            <>{vi ? `STH cũ (${sthDate}). ` : `STH stale (${sthDate}). `}</>
          )}
          {missing.length
            ? vi
              ? `Đang chờ: ${missing.join(', ')}.`
              : `Pending: ${missing.join(', ')}.`
            : vi
            ? 'Đang đồng bộ mô hình phân bổ.'
            : 'Synchronizing allocation model.'}
        </p>
        <button
          type="button"
          onClick={openOverviewSourcesPanel}
          className="font-semibold underline underline-offset-4 hover:opacity-80 cursor-pointer"
        >
          {vi ? 'Xem chi tiết từng nguồn ↑' : 'Inspect sources ↑'}
        </button>
      </div>
    </div>
  );
}
