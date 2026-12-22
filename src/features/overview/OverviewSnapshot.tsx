import { Bitcoin, ChevronDown, CircleAlert, Clock3, Database, Layers3 } from 'lucide-react';
import { SourceSummary, type useSourceSummary } from '../../shared/ui/SourceSummary';
import { TrafficLightBadge } from '../../shared/ui/InstitutionalPrimitives';
import { ageAt, describeAge, quoteText } from '../../lib/spotStatus';
import { valuationStatus, type EdgeValuation } from './edgeValuation';

type Sources = ReturnType<typeof useSourceSummary>;

// A refreshed snapshot can supply a display price, but never mark a feed live.
export function withOverviewQuote(input: Sources, data: EdgeValuation | null, vi: boolean): Sources {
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

interface Props {
  vi: boolean;
  sources: Sources;
  valuation: EdgeValuation | null;
  displayScore: number | null;
  scoreSourceLabel: string;
  fxLabel: string;
  refreshing: boolean;
}

export function openOverviewSourcesPanel() {
  const panel = document.querySelector<HTMLDetailsElement>('#overview-sources');
  if (!panel) return;
  panel.open = true;
  panel.querySelector('summary')?.focus({ preventScroll: true });
  panel.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

export function OverviewSnapshot({
  vi,
  sources,
  valuation,
  displayScore,
  scoreSourceLabel,
  fxLabel,
  refreshing,
}: Props) {
  const { spot, etf, etfLabel, now } = sources;
  const time = spot.event ?? spot.received;
  const missingPrice = spot.price == null;
  const statusLabel = missingPrice
    ? vi ? 'Thiếu giá' : 'No quote'
    : spot.fresh
    ? vi ? 'Trực tiếp' : 'Live'
    : !time
    ? vi ? 'Thiếu giờ' : 'Undated'
    : time.stale
    ? vi ? 'Giá cũ' : 'Stale'
    : spot.feed
    ? vi ? 'Chưa rõ giờ' : 'Unconfirmed'
    : vi ? 'Snapshot' : 'Snapshot';
  const statusTone = spot.fresh ? 'positive' : missingPrice || time?.stale ? 'warning' : 'neutral';
  const snapshotStatus = valuation && valuationStatus(valuation, now);
  const pending = sources.rows.filter((row) => !row[2]).length;
  const stamp = valuation && new Date(valuation.at).toISOString().slice(0, 19).replace('T', ' ');
  const flow = etf.flow7d;

  return (
    <section
      aria-label={vi ? 'Dữ liệu Bitcoin' : 'Bitcoin data'}
      className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] text-[var(--text-primary)] tabular-nums overflow-hidden"
    >
      <div className="grid grid-cols-2 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-[var(--border-card)]">
        {/* Bitcoin Spot */}
        <div className="col-span-2 md:col-span-5 px-4 py-3.5 sm:px-5 sm:py-4 min-w-0">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-secondary)]">
            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500 text-white">
              <Bitcoin className="h-3.5 w-3.5 rotate-12" aria-hidden="true" />
            </span>
            <span>Bitcoin</span>
            <TrafficLightBadge tone={statusTone} showDot={spot.fresh}>
              {statusLabel}
            </TrafficLightBadge>
          </div>
          <strong
            data-testid="overview-quote"
            className="mt-1.5 block text-2xl sm:text-[28px] font-extrabold tracking-tight leading-tight break-words"
          >
            {missingPrice ? (vi ? 'Chưa có giá' : 'Unavailable') : quoteText(spot)}
          </strong>
          <div className="mt-1 text-xs text-[var(--text-secondary)] leading-snug break-words">
            {missingPrice
              ? vi ? 'Chưa nhận báo giá' : 'No quote received'
              : spot.source.replace('Edge SSR · snapshot · ', '')}
            {time && (
              <>
                {' '}· {time.utc.slice(11)} · {time.seconds}s {vi ? 'trước' : 'ago'}
              </>
            )}
          </div>
        </div>

        {/* Cycle Score */}
        <div className="col-span-1 md:col-span-3 px-4 py-3 sm:px-5 sm:py-4 min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
            <Layers3 className="hidden sm:block h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{vi ? 'Điểm chu kỳ' : 'Cycle score'}</span>
          </div>
          {displayScore != null ? (
            <strong
              data-testid="overview-valuation-score-badge"
              className="mt-1.5 block text-xl sm:text-2xl font-extrabold tracking-tight leading-tight"
            >
              {displayScore}
              <small className="ml-0.5 text-sm font-medium text-[var(--text-secondary)]">/100</small>
            </strong>
          ) : (
            <strong className="mt-1.5 block text-base font-bold text-[var(--text-secondary)] leading-7">
              {vi ? 'Chưa có điểm' : 'Unavailable'}
            </strong>
          )}
          <div className="mt-1 text-xs text-[var(--text-secondary)] leading-snug break-words">
            {scoreSourceLabel}
            {stamp && (
              <>
                {' '}· <span className="whitespace-nowrap">{stamp.slice(11)} UTC</span>
              </>
            )}
            {snapshotStatus === 'stale' && (
              <span className="text-[#B45309] dark:text-amber-300 font-semibold">
                {' '}· {vi ? 'Bản lưu cũ' : 'Stale'}
              </span>
            )}
            {snapshotStatus === 'unknown' && (
              <span className="text-[#B45309] dark:text-amber-300 font-semibold">
                {' '}· {vi ? 'Thiếu nguồn' : 'Source unknown'}
              </span>
            )}
          </div>
        </div>

        {/* ETF 7D Net Flow */}
        <div className="col-span-1 md:col-span-4 px-4 py-3 sm:px-5 sm:py-4 min-w-0 border-l border-[var(--border-card)] md:border-l-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
            <Clock3 className="hidden sm:block h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{vi ? 'ETF ròng · 7 ngày' : 'ETF net · 7 days'}</span>
          </div>
          {flow == null ? (
            <strong className="mt-1.5 block text-base font-bold text-[var(--text-secondary)] leading-7">
              {etf.freshness.age_ms != null && etf.freshness.stale
                ? vi ? 'Dữ liệu cũ' : 'Stale'
                : vi ? 'Chưa xác nhận' : 'Unconfirmed'}
            </strong>
          ) : (
            <strong
              data-testid="overview-etf"
              className={`mt-1.5 block text-xl sm:text-2xl font-extrabold tracking-tight leading-tight ${
                flow < 0
                  ? 'text-[#DC5757] dark:text-rose-400'
                  : flow > 0
                  ? 'text-[#16865C] dark:text-emerald-400'
                  : ''
              }`}
            >
              {flow > 0 ? '+' : ''}
              {flow.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 2 })}
              <small className="ml-1 text-xs sm:text-sm font-medium text-[var(--text-secondary)]">
                {vi ? 'triệu USD' : 'M USD'}
              </small>
            </strong>
          )}
          <div className="mt-1 text-xs text-[var(--text-secondary)] leading-snug break-words">
            {etfLabel === 'unknown' ? (vi ? 'Chưa rõ nguồn' : 'Unknown source') : etfLabel}
            {etf.freshness.as_of && ' · ' + etf.freshness.as_of}
          </div>
        </div>
      </div>

      {/* Collapsible Source Details */}
      <details
        id="overview-sources"
        className="group border-t border-[var(--border-card)] scroll-mt-[calc(var(--terminal-header-h,100px)+10px)]"
      >
        <summary className="list-none flex flex-wrap items-center gap-2 min-h-[40px] px-4 sm:px-5 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]/60 cursor-pointer select-none transition-colors">
          <Database className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{vi ? 'Chi tiết nguồn dữ liệu' : 'Data sources'}</span>
          <span className="ml-auto font-normal text-[var(--text-secondary)]">
            {refreshing
              ? vi ? 'Đang cập nhật…' : 'Refreshing…'
              : pending
              ? vi
                ? `${pending}/${sources.rows.length} nguồn trễ/chưa có`
                : `${pending}/${sources.rows.length} inputs delayed`
              : vi
              ? 'Đủ 6/6 nguồn mới'
              : 'All 6/6 sources fresh'}
          </span>
          <ChevronDown
            className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <div className="px-4 sm:px-5 pb-4 pt-2 space-y-2.5 text-xs text-[var(--text-secondary)] border-t border-[var(--border-card)]/60">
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
    </section>
  );
}

export function PendingAction({ vi, sources }: Pick<Props, 'vi' | 'sources'>) {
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
