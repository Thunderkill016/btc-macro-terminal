import { CanonicalLevels } from '../../shared/ui/CanonicalLevels';
import { useObservationClock } from '../../shared/ui/SourceSummary';
import React from 'react';
import './market.css';
import { Layers, RefreshCw, Sparkles } from 'lucide-react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { ForecastAudit } from './ForecastAudit';
import { ageAt, describeAge, quoteText, spotStatus } from '../../lib/spotStatus';
import { venueSnapshot } from './freshness';
import { calculateWilderAtr14 } from '../../domain/quant/sharedCoreMath';
import { useExchangeSnapshot } from './useExchangeSnapshot';
import { AppleCycleChart as InteractiveCycleChart } from './InteractiveCycleChart';
import {
  SectionCard,
  TrafficLightBadge,
} from '../../shared/ui/InstitutionalPrimitives';

export const MarketAnalyticsPage: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const currency = useTerminalStore((s) => s.currency);
  const ticker = useTerminalStore((s) => s.ticker);
  const candles = useTerminalStore((s) => s.candles);
  const orderbookDepth = useTerminalStore((s) => s.orderbookDepth);
  const openAiWithContext = useTerminalStore((s) => s.openAiWithContext);

  const isVi = locale === 'vi';
  const at = useObservationClock();
  const missing = isVi ? 'Thiếu dữ liệu' : 'Missing data';
  const stale = isVi ? 'Dữ liệu cũ' : 'Stale';
  const unknown = isVi ? 'Chưa rõ' : 'Unknown';

  const fmtVenuePrice = (px: number | null | undefined) =>
    typeof px === 'number' && Number.isFinite(px) && px > 1000
      ? `${px.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : '--';

  const { crossEx, loadingHealth, refreshCrossExchange } = useExchangeSnapshot();
  const spot = spotStatus(ticker, at, isVi);
  const fmtSpot = (price: number | null | undefined) => {
    if (!price || !Number.isFinite(price) || price <= 0) return '—';
    if (currency === 'VND' && spot.unit && Number.isFinite(ticker.p2pUsdtVndRate) && ticker.p2pUsdtVndRate > 0)
      return `≈ ${((price * ticker.p2pUsdtVndRate) / 1e9).toFixed(2)} tỷ ₫`;
    return quoteText(spot);
  };
  const change = spot.feed && Number.isFinite(ticker.change24h) ? ticker.change24h : null;
  const { crossTime, coinbaseTime, cx, spread, crossLabel } = venueSnapshot(crossEx, at, isVi);
  const depth = orderbookDepth?.source === 'binance_live' &&
    orderbookDepth.bidVolume3PctBtc > 0 && orderbookDepth.askVolume3PctBtc > 0 &&
    Number.isFinite(orderbookDepth.bidAskImbalancePct) ? orderbookDepth : null;
  const depthTime = ageAt(depth?.updatedAt, at, 60_000);
  const recentDepth = depth && depthTime && !depthTime.stale ? depth : null;
  const last = candles[candles.length - 1];
  const candleTime = ageAt(last?.receivedAt, at, 900_000);
  const today = new Date(at).toISOString().slice(0, 10);
  const dailySource = !last ? missing : !last.receivedAt
    ? (isVi ? 'Lưu trữ Bitstamp / Binance' : 'Bitstamp / Binance archive')
    : `Binance BTC/USDT${last.fromCache ? ' · cache' : ''}`;
  const atr = React.useMemo(() => calculateWilderAtr14(candles, 0, 14), [candles]);
  const spotLabel = spot.price === null ? missing : spot.fresh ? (isVi ? 'Mới' : 'Recent') :
    spot.received?.stale || spot.event?.stale ? stale : spot.feed ? unknown : 'Snapshot';
  const candleLabel = !last ? missing : !candleTime || candleTime.stale || last.time !== today
    ? stale : (isVi ? 'Nến tạm' : 'Provisional');
  const latest = `${isVi ? 'Ngày cuối' : 'Latest day'} · ${last?.time ?? '—'} UTC · ${dailySource} · ${candleLabel}`;
  const spotContext = `${fmtSpot(spot.price)} · ${spot.source} · ${describeAge(spot.received, isVi)}`;

  return (
    <div className="btc-market space-y-4" data-testid="market-analytics-page">
      <section className="btc-overview" aria-label={isVi ? 'Tổng quan thị trường' : 'Market overview'}>
        <div className="btc-summary">
          <div className="btc-spot">
            <h1>BTC · {isVi ? 'Giao ngay' : 'Spot'} <span className={spot.fresh ? 'btc-recent' : ''}>{spotLabel}</span></h1>
            <div className="flex flex-wrap items-baseline gap-x-3">
              <strong>{fmtSpot(spot.price)}</strong>
              {change !== null && <span>24h {change >= 0 ? '+' : ''}{change.toFixed(2)}%</span>}
            </div>
            <div>{spot.price ? `${spot.source} · ${describeAge(spot.received, isVi)}` :
              isVi ? 'Chưa có báo giá' : 'No quote available'}</div>
          </div>
          <div>
            <h2>{isVi ? 'Liên sàn' : 'Spread'}</h2>
            <strong>{spread}</strong>
            <div>{crossLabel}</div>
          </div>
          <div>
            <h2>{isVi ? 'Sổ lệnh ±3%' : 'Depth ±3%'}</h2>
            <strong>{depth ? `${depth.bidAskImbalancePct.toFixed(1)}%` : '—'}</strong>
            <div>{!depth ? missing : depthTime?.stale ? stale : depthTime ? 'Binance' : unknown}</div>
          </div>
          <div>
            <h2>ATR 14 · 1D</h2>
            <strong>{atr.isWilder ? `${atr.atrPct.toFixed(2)}%` : '—'}</strong>
            <div>{atr.isWilder ? candleLabel : missing}</div>
          </div>
        </div>
        <details className="btc-sources">
          <summary>{isVi ? 'Nguồn, độ trễ và dữ liệu dự phòng' : 'Sources, delays and fallbacks'}</summary>
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <b>{spot.source}</b>
              <div>{isVi ? 'Thời điểm sàn' : 'Venue time'} · {describeAge(spot.event, isVi)}</div>
              <div>{spot.feed ? (isVi ? 'Nhận' : 'Receipt') : 'Snapshot'} · {describeAge(spot.received, isVi)}</div>
              <div>{isVi ? 'Trễ đến thiết bị' : 'Receipt lag'} · {spot.delay === null || !spot.feed ? unknown : `${spot.delay} ms`}</div>
              {spot.feed && <div>24h · {fmtVenuePrice(ticker.low24h)} – {fmtVenuePrice(ticker.high24h)} USDT</div>}
              {currency === 'VND' && <div>{isVi ? 'Tỷ giá tham chiếu có thể dùng mặc định.' : 'Indicative FX may use defaults.'}</div>}
              <p>{isVi ? 'Quá 30 giây được đánh dấu cũ. Độ trễ phụ thuộc đồng hồ thiết bị.' : 'Stale after 30s. Lag depends on the device clock.'}</p>
            </div>
            <div>
              <b>{dailySource} · 1D</b>
              <div>{isVi ? 'Nhận' : 'Received'} · {describeAge(candleTime, isVi)}</div>
              {atr.isWilder && <div>Wilder ATR · {atr.atrUsd.toLocaleString('en-US')} · N = {atr.samplesUsed}</div>}
              <p>{isVi ? 'Ngày nến là đầu kỳ UTC, không phải giờ nhận. Quá 15 phút hoặc khác ngày là cũ. Nến hôm nay chưa đóng. Nhãn ví sàn có thể thay đổi hồi tố.'
                : 'Bars use period start UTC, separate from receipt. Stale after 15 min or a date change. Today is provisional. Exchange wallet labels may change retrospectively.'}</p>
            </div>
            <div>
              <b>{isVi ? 'Đối chiếu sàn' : 'Venue comparison'} · {crossLabel}</b>
              <div>{isVi ? 'Kiểm tra' : 'Probe'} · {describeAge(crossTime, isVi)} · {Number.isFinite(crossEx?.probe_latency_ms) ? crossEx?.probe_latency_ms + ' ms' : '—'}</div>
              <div>Coinbase USD · {fmtVenuePrice(cx?.coinbase_spot_usd)} · {describeAge(coinbaseTime, isVi)}</div>
              <div>OKX USDT · {fmtVenuePrice(cx?.okx_spot_usd)}</div>
              <div>Kraken USD · {fmtVenuePrice(cx?.kraken_spot_usd)}</div>
              <div>Deribit Index USD · {fmtVenuePrice(cx?.deribit_index_usd)}</div>
              {crossEx?.is_lkg && <div>LKG · {crossEx.cached_venues?.join(', ') || unknown} · {describeAge(ageAt(Date.parse(crossEx.fallback_checked_at ?? ''), at, 60_000), isVi)}</div>}
              <p>{isVi
                ? 'Ưu tiên Coinbase rồi Kraken làm gốc. So với OKX, Kraken hoặc Deribit khác gốc. Loại giá thiếu, không hữu hạn hoặc ≤ 1.000. Ẩn chênh lệch khi dùng bản lưu hoặc quá 60 giây. Giờ kiểm tra không phải giờ giao dịch. USDT có thể lệch USD.'
                : 'Base Coinbase then Kraken. Compare with a distinct OKX, Kraken or Deribit quote. Exclude missing, nonfinite or ≤1,000. Hide spread on fallback or after 60s. Probe time is not trade time. USDT can differ from USD.'}</p>
            </div>
            <div>
              <b>Binance BTC/USDT · REST</b>
              <div>{isVi ? 'Sổ lệnh tính lúc' : 'Depth computed'} · {describeAge(depthTime, isVi)}</div>
              {depth ? <div>Bid / Ask · {depth.bidVolume3PctBtc} / {depth.askVolume3PctBtc} BTC</div>
                : <div>{isVi ? 'Chưa có độ sâu hợp lệ. Ẩn số liệu mô phỏng.' : 'No usable depth. Model fallback hidden.'}</div>}
              <p>{isVi ? 'Giá trị dương khi khối lượng mua lớn hơn bán. Quá 60 giây được đánh dấu cũ.' : 'Positive when bids outweigh asks. Stale after 60s.'}</p>
            </div>
          </div>
        </details>
      </section>
      <InteractiveCycleChart now={at} latest={latest} />
      <CanonicalLevels vi={isVi} />
      <div className="btc-tool-actions justify-end">
        <button type="button" disabled={loadingHealth} onClick={() => void refreshCrossExchange(true)}>
          <RefreshCw className={loadingHealth ? 'animate-spin' : ''} size={15} />
          {isVi ? 'Làm mới đối chiếu sàn' : 'Refresh venues'}
        </button>
        <button type="button" onClick={() =>
          openAiWithContext(
            isVi ? 'Biểu Đồ Chu Kỳ & Định Giá BTC (/market)' : 'Market & Cycle Chart Studio (/market)',
            isVi
              ? `Phân tích vị thế BTC Spot (${spotContext}) so với 200W MA, Realized Price, STH Cost Basis và độ lệch liên sàn (${spread}) trên trang /market.`
              : `Analyze BTC Spot (${spotContext}) relative to 200W MA, Realized Price, STH Cost Basis, and cross-exchange spread (${spread}).`,
            isVi
              ? [
                  'Giá hiện tại so với 200W MA & Realized Price đang nói gì?',
                  'Độ lệch Coinbase / OKX / Kraken / Deribit có dấu hiệu áp lực bán Mỹ không?',
                  'Mở biểu đồ /market tuần 1W kèm MVRV & OU 90D',
                ]
              : [
                  'How is BTC positioned vs 200W MA and Realized Price?',
                  'What does current cross-exchange spread indicate about US demand?',
                  'Analyze 90D OU scenario vs nearest bid walls',
                ],
            {
              route: '/market',
              chartTitle: isVi ? 'Biểu Đồ Giá & Chu Kỳ BTC (/market)' : 'Market & Cycle Chart Studio (/market)',
              metricName: isVi ? 'Giá Spot vs 200W MA & Liên Sàn' : 'Spot vs 200W MA & Venue Spread',
              metricValue: `${spotContext} (${spread})`,
              timeframe: 'BTC',
            }
          )
        }>
          <Sparkles size={15} />{isVi ? 'Hỏi AI' : 'Ask AI'}
        </button>
      </div>

      <ForecastAudit isVi={isVi} />
      <SectionCard
        title={isVi ? 'Vùng giá tham khảo' : 'Indicative price levels'}
        subtitle={isVi
          ? 'Ước tính từ phân bố khối lượng và ATR, có thể dùng nến dự phòng. Đây không phải lệnh chờ đã xác nhận.'
          : 'Volume profile and ATR estimates may use fallback candles. These are not confirmed resting orders.'}
        action={<TrafficLightBadge tone="neutral" showDot={false}><Layers className="w-3 h-3" /> VPVR</TrafficLightBadge>}
      >
        <div className="grid grid-cols-2 gap-4">
          {[recentDepth?.snappedLimit1Price, recentDepth?.snappedLimit2Price].map((level, i) => (
            <div key={i} className="rounded-lg border border-[var(--border-card)] p-4">
              <div className="text-xs text-[var(--text-muted)]">{isVi ? 'Vùng' : 'Level'} {i + 1}</div>
              <div className="font-bold tabular-nums">{level && level > 0 ? fmtVenuePrice(level) + ' USDT' : '—'}</div>
            </div>
          ))}
        </div>
      </SectionCard>
    </div>
  );
};
