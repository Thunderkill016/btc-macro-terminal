import { ChevronDown, CircleAlert, Database } from 'lucide-react';
import { SourceSummary, type useSourceSummary } from '../../shared/ui/SourceSummary';
import { ageAt, describeAge } from '../../lib/spotStatus';
import { EXPLORE21_CHART } from './sthReference';
import { useSthReference } from './useSthReference';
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
  const { spot, sthExpired, sthDate, now } = sources;
  const { ref, loading } = useSthReference(sthExpired, sthDate, now);
  const pending = sources.pendingCount;
  const pendingNames = sources.rows
    .filter((row) => !row[2])
    .map((row) => row[0].split(' · ')[0]);

  return (
    <details
      id="overview-sources"
      className="group rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] scroll-mt-[calc(var(--terminal-header-h,100px)+10px)]"
    >
      <summary className="list-none flex flex-wrap items-center gap-x-2 gap-y-1.5 min-h-[42px] px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]/60 rounded-xl cursor-pointer select-none transition-colors">
        <Database className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{vi ? 'Chi tiết nguồn dữ liệu' : 'Data sources'}</span>
        <span className="order-1 basis-full sm:order-none sm:basis-auto sm:ml-auto font-normal text-[var(--text-secondary)]">
          {refreshing
            ? vi ? 'Đang cập nhật…' : 'Refreshing…'
            : pending
            ? <>
                {pending}/{sources.rows.length} {vi ? 'chưa xác nhận' : 'unconfirmed'}
                <span className="hidden lg:inline"> · {pendingNames.join(', ')}</span>
              </>
            : vi
            ? 'Đủ 6/6 nguồn mới'
            : 'All 6/6 sources fresh'}
        </span>
        <ChevronDown
          className="ml-auto sm:ml-0 h-4 w-4 shrink-0 transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
        {sthExpired && (
          <span
            data-testid="sth-reference"
            className="order-2 basis-full flex flex-wrap gap-x-2.5 gap-y-1 items-baseline border-t border-[var(--border-card)] pt-2 pb-0.5 font-normal"
          >
            <span className="font-semibold text-[var(--text-primary)]">
              {vi ? 'Giá vốn STH tham khảo' : 'STH cost reference'}
            </span>
            {ref ? (
              <>
                <strong data-testid="sth-reference-value" className="text-sm tabular-nums text-[var(--text-primary)]">
                  {ref.usdPerBtc.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD/BTC
                </strong>
                <span>Explore21 · <time dateTime={ref.date}>{ref.date} UTC</time></span>
                <span className="sm:ml-auto text-[var(--text-secondary)]">
                  {vi ? 'Không dùng để phân bổ' : 'Excluded from allocation'}
                </span>
              </>
            ) : (
              <span data-testid="sth-reference-state">
                {loading
                  ? vi ? 'Đang kiểm tra Explore21…' : 'Checking Explore21…'
                  : vi ? 'Chưa lấy được bản mới hợp lệ từ Explore21' : 'No valid newer Explore21 reading'}
              </span>
            )}
          </span>
        )}
      </summary>
      <div className="px-4 pb-4 pt-2.5 space-y-2.5 text-xs text-[var(--text-secondary)] border-t border-[var(--border-card)]/60">
        <SourceSummary data={sources} vi={vi} />
        {sthExpired && (
          <div className="space-y-1 leading-relaxed" data-testid="sth-method">
            <p>
              {vi
                ? 'Explore21 dùng giá đóng cửa vào ngày mỗi BTC di chuyển lần cuối. Chỉ tính BTC có tuổi dưới 155 ngày. Kết quả có thể khác nguồn chính.'
                : 'Explore21 values coins last moved less than 155 days ago at the close of that day. Results may differ from the primary feed.'}
            </p>
            <p className="flex flex-wrap gap-x-1">
              <a href={EXPLORE21_CHART} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">Explore21</a>
              {ref && (
                <>
                  {' · '}<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">CC BY 4.0</a>
                  <span>· v{ref.methodVersion} · {vi ? 'Khối' : 'Block'} {ref.asOfBlock}</span>
                  <span>· {vi ? 'Làm tròn đến 0,01 USD' : 'Rounded to USD 0.01'}</span>
                </>
              )}
            </p>
          </div>
        )}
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
          {vi ? 'Xem chi tiết từng nguồn ↓' : 'Inspect sources ↓'}
        </button>
      </div>
    </div>
  );
}
