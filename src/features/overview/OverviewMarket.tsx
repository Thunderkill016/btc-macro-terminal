import { useEffect, useMemo, useRef } from 'react';
import { ColorType, createChart } from 'lightweight-charts';
import { ArrowRight } from 'lucide-react';
import { describeAge } from '../../lib/spotStatus';
import { getPathForTab, navigateToTab } from '../../lib/router';
import { SourceSummary, type useSourceSummary } from '../../shared/ui/SourceSummary';
import { useTerminalStore } from '../../store/useTerminalStore';
import type { ActiveTab } from '../../types';
import { overviewDailyCloses } from './overviewDailyCloses';
import './overview.css';

function OverviewLink({ tab, children }: { tab: ActiveTab; children: string }) {
  return <a href={getPathForTab(tab)} onClick={event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigateToTab(tab);
  }}>{children}<ArrowRight size={15} aria-hidden="true" /></a>;
}

export function OverviewMarket({ vi, sources }: { vi: boolean; sources: ReturnType<typeof useSourceSummary> }) {
  const candles = useTerminalStore(state => state.candles);
  const today = new Date().toISOString().slice(0, 10);
  const history = useMemo(() => overviewDailyCloses(candles, Date.now()), [candles, today]);
  const chartHost = useRef<HTMLDivElement>(null);
  const hasChart = history.points.length >= 2;
  const format = new Intl.NumberFormat(vi ? 'vi-VN' : 'en-US', { maximumFractionDigits: 2 });
  const { spot } = sources;
  const quote = spot.feed ? 'USDT' : spot.sourceCode === 'ssr' ? 'USD' : '';
  const status = spot.price === null ? (vi ? 'Chưa có giá' : 'Price unavailable')
    : spot.fresh ? (vi ? 'Giá mới' : 'Recent quote')
    : spot.feed ? (vi ? 'Chưa xác nhận độ tươi' : 'Freshness unconfirmed')
    : (vi ? 'Giá tham khảo' : 'Reference quote');

  useEffect(() => {
    if (!hasChart || !chartHost.current) return;
    const chart = createChart(chartHost.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: '#10213a' }, textColor: '#b9c9de' },
      grid: { vertLines: { color: '#223752' }, horzLines: { color: '#223752' } },
      timeScale: { borderColor: '#334861' },
      handleScale: false, handleScroll: false,
    });
    const series = chart.addAreaSeries({
      lineColor: '#72d9cf', topColor: 'rgba(86, 206, 185, 0.28)',
      bottomColor: 'rgba(86, 206, 185, 0.02)', priceLineVisible: false, lastValueVisible: false,
    });
    series.setData(history.points.map(bar => ({ time: bar.time, value: bar.close })));
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [hasChart, history]);

  const first = history.points[0];
  const last = history.points[history.points.length - 1];

  return <>
    <section className="overview-market" aria-labelledby="overview-market-title">
      <div className="overview-quote">
        <h1 id="overview-market-title">Bitcoin</h1>
        <p className="overview-quote-value" data-testid="overview-spot">
          {spot.price === null ? '—' : format.format(spot.price)}
          {spot.price !== null && quote && <span>{quote}</span>}
        </p>
        <p className="overview-quote-status" data-fresh={spot.fresh}>{status}</p>
        {spot.price !== null && <dl className="overview-quote-meta">
          <div><dt>{vi ? 'Nguồn' : 'Source'}</dt><dd>{spot.source}</dd></div>
          <div><dt>{vi ? 'Mốc giá' : 'Quote time'}</dt><dd>{describeAge(spot.event, vi)}</dd></div>
          {spot.received && <div><dt>{vi ? 'Lúc nhận' : 'Received'}</dt><dd>{spot.received.utc}</dd></div>}
        </dl>}
        <div className="overview-market-action"><OverviewLink tab="candles">{vi ? 'Mở biểu đồ thị trường' : 'Open market chart'}</OverviewLink></div>
      </div>
      <figure className="overview-history">
        <figcaption>
          <strong>{vi ? 'Giá đóng cửa theo ngày' : 'Daily closing price'}</strong>
          {hasChart && <span>{history.source} · {first.time} → {last.time} UTC</span>}
        </figcaption>
        {hasChart ? <>
          <div ref={chartHost} className="overview-chart" aria-hidden="true" data-testid="overview-daily-chart" />
          <p className="overview-history-close">{vi ? 'Đóng cửa cuối chuỗi' : 'Last close in series'} · {format.format(last.close)}</p>
        </> : <p>{vi ? 'Chưa đủ nến đóng liên tiếp từ cùng nguồn.' : 'Too few consecutive closed bars from one source.'}</p>}
      </figure>
    </section>
    <section className="overview-evidence" aria-labelledby="overview-evidence-title">
      <h2 id="overview-evidence-title">{vi ? 'Trạng thái nguồn dữ liệu' : 'Data source status'}</h2>
      <SourceSummary data={sources} vi={vi} />
      <nav className="overview-links" aria-label={vi ? 'Phân tích chuyên sâu' : 'Analysis pages'}>
        <OverviewLink tab="models">{vi ? 'Chu kỳ và on-chain' : 'Cycles and on-chain'}</OverviewLink>
        <OverviewLink tab="derivatives">{vi ? 'Phái sinh' : 'Derivatives'}</OverviewLink>
        <OverviewLink tab="verify">{vi ? 'Sổ dự báo' : 'Forecast ledger'}</OverviewLink>
      </nav>
    </section>
  </>;
}
