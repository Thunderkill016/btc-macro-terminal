import { useEffect, useState } from 'react';
import { ageAt, describeAge, spotStatus } from '../../lib/spotStatus';
import { DEFAULT_MAX_AGE_MS as maxAge } from '../../domain/quant/dataContractGuards';
import { useTerminalStore } from '../../store/useTerminalStore';

export function useObservationClock() {
  const [tick, setTick] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setTick(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, []);
  return Math.max(tick, Date.now());
}

export function useSourceSummary(vi: boolean) {
  const now = useObservationClock();
  const ticker = useTerminalStore(s => s.ticker);
  const fred = useTerminalStore(s => s.fredMacro);
  const candles = useTerminalStore(s => s.candles);
  const spot = spotStatus(ticker, now, vi);
  const fedAge = ageAt(Date.parse(fred?.fedNetLiquidityUpdatedAt ?? ''), now, maxAge.fed_net_liquidity);
  const fedOk = !!fedAge && !fedAge.stale && !fred?.fedNetLiquidityIsStale &&
    !!fred?.fedNetLiquiditySource && fred.fedNetLiquiditySource !== 'unavailable' &&
    Number.isFinite(fred.fedNetLiquidityTrillions);
  const last = candles[candles.length - 1];
  const rows = [
    ['Spot · ' + spot.source, describeAge(spot.event, vi), spot.fresh],
    [last?.receivedAt ? (vi ? 'Nến ngày · lúc nhận' : 'Daily bars · receipt')
      : (vi ? 'Nến ngày · lưu trữ' : 'Daily bars · archive'),
      last?.receivedAt ? describeAge(ageAt(last.receivedAt, now, 900000), vi)
        : last?.time ? ((vi ? 'Ngày cuối kho: ' : 'Last archive date: ') + last.time)
          : (vi ? 'Chưa có nến' : 'No bars available'),
      !!last?.receivedAt && ageAt(last.receivedAt, now, 900000)?.stale === false],
    ['Fed · ' + (fred?.fedNetLiquiditySource ?? '—'), describeAge(fedAge, vi), fedOk],
    ['ETF 7D', vi ? 'Chưa có giờ quan sát riêng' : 'Observation time unavailable', false],
  ] as const;
  return { rows, spot, ready: rows.every(row => row[2]) };
}

export function SourceSummary({ data, vi }: {data: ReturnType<typeof useSourceSummary>; vi: boolean}) {
  return <div className="source-grid" data-testid="source-summary">
    {data.rows.map(([label, detail, ok]) => <div key={label}>
      <strong>{label}</strong>
      <span>{ok ? '' : vi ? 'Chưa xác nhận · ' : 'Unconfirmed · '}{detail}</span>
    </div>)}
  </div>;
}
