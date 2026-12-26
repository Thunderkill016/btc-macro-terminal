import {useCanonicalSnapshot} from '../../lib/useCanonicalSnapshot';
import { useSyncExternalStore } from 'react';
import { ageAt, describeAge, spotStatus } from '../../lib/spotStatus';
import { etfGateObservation, staleSthBasis, DEFAULT_MAX_AGE_MS as maxAge } from '../../domain/quant/dataContractGuards';
import { useTerminalStore } from '../../store/useTerminalStore';

// Single shared observation clock so all mounted views share one interval and consistent timestamps.
const FINE_CLOCK_MS = 5_000;
const COARSE_CLOCK_MS = 60_000;
let sharedClockMs = Date.now();
let sharedClockTimer: number | null = null;
const clockListeners = new Set<() => void>();

function emitClockTick() {
  sharedClockMs = Date.now();
  clockListeners.forEach((listener) => listener());
}

function handleVisibilityChange() {
  if (typeof document !== 'undefined' && !document.hidden) {
    emitClockTick();
  }
}

function onIntervalTick() {
  if (typeof document !== 'undefined' && document.hidden) return;
  emitClockTick();
}

function subscribeClock(listener: () => void) {
  if (typeof window === 'undefined') return () => undefined;
  clockListeners.add(listener);
  if (sharedClockTimer === null) {
    sharedClockMs = Date.now();
    sharedClockTimer = window.setInterval(onIntervalTick, FINE_CLOCK_MS);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
  }
  return () => {
    clockListeners.delete(listener);
    if (clockListeners.size === 0 && sharedClockTimer !== null) {
      window.clearInterval(sharedClockTimer);
      sharedClockTimer = null;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    }
  };
}

const getFineClockSnapshot = () => sharedClockMs;
// Coarse bucket triggers once per minute; consumers needing exact age should compare with Date.now().
const getCoarseClockBucket = () => Math.floor(sharedClockMs / COARSE_CLOCK_MS);
const getServerClockSnapshot = () => Date.now();

export function useObservationClock(intervalMs: 5_000 | 60_000 = FINE_CLOCK_MS) {
  return useSyncExternalStore(
    subscribeClock,
    intervalMs === COARSE_CLOCK_MS ? getCoarseClockBucket : getFineClockSnapshot,
    getServerClockSnapshot
  );
}

export function useSourceSummary(vi: boolean, reference?: { sthDate: string | null; sthStale: boolean; sthSource?: string | null } | null) {
  const now = useObservationClock();
  const ticker = useTerminalStore(s => s.ticker);
  const fred = useTerminalStore(s => s.fredMacro);
  const candles = useTerminalStore(s => s.candles);
  const observation = useTerminalStore(s => s.macro?.etfObservation);
  const etf = etfGateObservation(observation, now);
  const etfLabel = etf.freshness.source === 'bgeometrics_btc_live'
    ? (vi ? 'BGeometrics · USD ước tính' : 'BGeometrics · USD estimate')
    : etf.freshness.source === 'farside_etf_live' ? 'Farside'
    : etf.freshness.source === 'bitbo_etf_live' ? 'Bitbo' : etf.freshness.source;
  const metrics = useTerminalStore(s => s.liveCoinMetrics);
  const oi = useCanonicalSnapshot()?.market;
  const oiAge = ageAt(Date.parse(oi?.oiAt ?? ''), now, maxAge.oi_aggregated);
  const spot = spotStatus(ticker, now, vi);
  const fedAge = ageAt(Date.parse(fred?.fedNetLiquidityUpdatedAt ?? ''), now, maxAge.fed_net_liquidity);
  const fedOk = !!fedAge && !fedAge.stale && !fred?.fedNetLiquidityIsStale &&
    !!fred?.fedNetLiquiditySource && fred.fedNetLiquiditySource !== 'unavailable' &&
    Number.isFinite(fred.fedNetLiquidityTrillions);
  // A reference date can explain a missing feed. It never qualifies the live input.
  const sthOk = !staleSthBasis(metrics, now);
  const sthDate = metrics?.sthRealizedPriceDate || reference?.sthDate;
  const sthFromSnapshot = !metrics?.sthRealizedPriceDate && !!reference?.sthDate;
  const sthExpired = sthFromSnapshot
    ? staleSthBasis({ sthRealizedPriceDate: sthDate, sthStale: reference?.sthStale }, now)
    : !sthOk;
  const sthSource = sthFromSnapshot ? reference?.sthSource : metrics?.sthSource;
  const sthLabel = sthSource === 'bgeometrics_cointime_cdn' || sthSource === 'bgeometrics_cointime_hybrid'
    ? 'BGeometrics' : sthSource === 'd1_cached_cointime' ? 'D1' : sthFromSnapshot ? 'Edge' : '';
  const sthDetail = !sthDate ? '—' : [
    sthLabel, sthDate, sthExpired ? (vi ? 'Cũ' : 'Stale') : '',
  ].filter(Boolean).join(' · ');
  const last = candles[candles.length - 1];
  const rows = [
    ['Spot · ' + spot.source, describeAge(spot.event ?? spot.received, vi), spot.fresh],
    [last?.receivedAt ? (vi ? 'Nến ngày · lúc nhận' : 'Daily bars · receipt')
      : (vi ? 'Nến ngày · lưu trữ' : 'Daily bars · archive'),
      last?.receivedAt ? describeAge(ageAt(last.receivedAt, now, 900000), vi)
        : last?.time ? ((vi ? 'Ngày cuối kho: ' : 'Last archive date: ') + last.time)
          : (vi ? 'Chưa có nến' : 'No bars available'),
      last?.time === new Date(now).toISOString().slice(0,10) && !!last.receivedAt && ageAt(last.receivedAt, now, 900000)?.stale === false],
    ['Fed · ' + (fred?.fedNetLiquiditySource ?? '—'), describeAge(fedAge, vi), fedOk],
    ['ETF 7D · ' + etfLabel + (observation?.fromSnapshot ? ' · snapshot' : ''), etf.freshness.as_of ?? '—', etf.flow7d != null],
    [vi ? 'Giá vốn STH' : 'STH basis', sthDetail, sthOk],
    [vi ? 'OI · lúc nhận' : 'OI · receipt', describeAge(oiAge, vi),
      !!oiAge && !oiAge.stale && (oi?.oiUsd ?? 0) > 0],
  ] as const;
  const pendingCount = rows.filter(row => !row[2]).length;
  return {
    rows,
    spot,
    etf,
    etfLabel,
    now,
    sthDate,
    sthOk,
    sthExpired,
    pendingCount,
    ready: pendingCount === 0,
  };
}

export function SourceSummary({ data, vi }: { data: ReturnType<typeof useSourceSummary>; vi: boolean }) {
  return (
    <div
      className="grid grid-cols-1 min-[540px]:grid-cols-2 md:grid-cols-3 gap-2 text-xs"
      data-testid="source-summary"
    >
      {data.rows.map(([label, detail, ok]) => (
        <div
          key={label}
          className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] px-3 py-2 space-y-0.5 min-w-0"
        >
          <strong className="block font-semibold text-[var(--text-primary)] break-words" title={label}>
            {label}
          </strong>
          <span className={`block font-mono text-[11px] tabular-nums break-words ${
            ok ? 'text-[#16865C] dark:text-emerald-400' : 'text-[#B45309] dark:text-amber-300'
          }`}>
            {ok ? '' : vi ? 'Chưa xác nhận · ' : 'Unconfirmed · '}{detail}
          </span>
        </div>
      ))}
    </div>
  );
}
