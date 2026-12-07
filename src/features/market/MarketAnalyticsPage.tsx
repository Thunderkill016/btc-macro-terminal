import React, { useEffect, useState } from 'react';
import { Layers, RefreshCw } from 'lucide-react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { calculateWilderAtr14 } from '../../domain/quant/sharedCoreMath';
import {
  fetchExchangeSpread,
  readCachedExchangeSpread,
  type MarketCrossExchangeResponse,
} from '../../infrastructure/api/institutionalQuantClient';
import { evaluateCrossExchangeStatus } from './crossExchangeStatus';
import { AppleCycleChart as InteractiveCycleChart } from './InteractiveCycleChart';
import {
  MetricKpiCard,
  PlainGuideBanner,
  SectionCard,
  TrafficLightBadge,
} from '../../shared/ui/InstitutionalPrimitives';

export const MarketAnalyticsPage: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const currency = useTerminalStore((s) => s.currency);
  const experienceMode = useTerminalStore((s) => s.experienceMode);
  const ticker = useTerminalStore((s) => s.ticker);
  const candles = useTerminalStore((s) => s.candles);
  const orderbookDepth = useTerminalStore((s) => s.orderbookDepth);
  const confluenceResult = useTerminalStore((s) => s.confluenceResult);
  const quantMaster = useTerminalStore((s) => s.quantMaster);

  const isVi = locale === 'vi';
  const isPro = experienceMode === 'pro';

  const [crossEx, setCrossEx] = useState<MarketCrossExchangeResponse | null>(() =>
    readCachedExchangeSpread()
  );
  const [loadingHealth, setLoadingHealth] = useState(false);

  const refreshCrossExchange = async (force = false) => {
    setLoadingHealth(true);
    const data = await fetchExchangeSpread(force);
    if (data) setCrossEx(data);
    setLoadingHealth(false);
  };

  useEffect(() => {
    void refreshCrossExchange(false);
  }, []);

  const livePrice = ticker.price > 0 ? ticker.price : 68500;
  const p2pRate = ticker.p2pUsdtVndRate || 25850;
  const fmtSpot = (usd: number) =>
    currency === 'VND'
      ? `${((usd * p2pRate) / 1e9).toFixed(2)} tỷ ₫`
      : `$${Math.round(usd).toLocaleString('en-US')}`;
  const change24h = Number.isFinite(ticker.change24h) ? ticker.change24h : 0;
  const crossExchangeEval = evaluateCrossExchangeStatus(crossEx?.cross_exchange_consistency, isVi);
  const crossExCheckedTime = crossEx?.checked_at
    ? new Date(crossEx.checked_at).toLocaleTimeString(isVi ? 'vi-VN' : 'en-US', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;
  const imbPct = orderbookDepth?.bidAskImbalancePct ?? 0;
  const highLowRangeUsd = Math.max(
    livePrice * 0.01,
    (ticker.high24h || livePrice * 1.015) - (ticker.low24h || livePrice * 0.985)
  );
  const wilderAtr = React.useMemo(
    () => calculateWilderAtr14(candles, livePrice, 14),
    [candles, livePrice]
  );
  const atrPct = wilderAtr.atrPct;

  return (
    <div className="space-y-6" data-testid="market-analytics-page">
      <PlainGuideBanner
        title={isVi ? 'Cách đọc trang Thị Trường & Biểu Đồ' : 'How to read Market & Chart'}
        description={
          isVi
            ? 'Trang này cho thấy diễn biến giá thực theo thời gian, đối chiếu chênh lệch giá giữa các sàn lớn (Binance, OKX, Coinbase) và xem bên mua hay bên bán đang đặt tường lệnh dày hơn quanh giá hiện tại.'
            : 'Inspect interactive multi-cycle price action, cross-exchange spot consistency (Binance, OKX, Coinbase), and real 3% orderbook liquidity walls.'
        }
      />

      {/* Row 1: 4 Market Microstructure KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricKpiCard
          label={isVi ? 'Giá Giao Ngay (Spot 24h)' : 'Spot Price (24H)'}
          value={fmtSpot(livePrice)}
          delta={`${change24h >= 0 ? '+' : ''}${change24h.toFixed(2)}%`}
          tone={change24h >= 0 ? 'positive' : 'negative'}
          observedAtUtc={ticker.lastUpdated || null}
          badgeText={change24h >= 0 ? (isVi ? 'Tăng 24h' : '24H Up') : isVi ? 'Giảm 24h' : '24H Down'}
          plainExplanation={
            isVi
              ? `Biên độ 24 giờ qua dao động từ $${Math.round(ticker.low24h || livePrice * 0.97).toLocaleString()} đến $${Math.round(ticker.high24h || livePrice * 1.03).toLocaleString()}.`
              : `24H range traded between $${Math.round(ticker.low24h || livePrice * 0.97).toLocaleString()} and $${Math.round(ticker.high24h || livePrice * 1.03).toLocaleString()}.`
          }
          defaultOpenTechnical={isPro}
          technicalDetails={
            <>
              <div>24H Vol: {Math.round(ticker.volume24h || 0).toLocaleString()} BTC</div>
              <div>High / Low: ${Math.round(ticker.high24h || 0).toLocaleString()} / ${Math.round(ticker.low24h || 0).toLocaleString()}</div>
            </>
          }
        />

        <MetricKpiCard
          label={
            isVi
              ? 'Chênh Lệch Liên Sàn (Coinbase / OKX / Deribit)'
              : 'Cross-Exchange Spread (Coinbase / OKX / Deribit)'
          }
          value={crossExchangeEval.valueText}
          delta={
            crossEx?.is_lkg && crossExCheckedTime
              ? `${isVi ? 'Dữ liệu gần nhất' : 'Last-Known-Good'} · ${crossExCheckedTime}`
              : crossExCheckedTime
              ? `${crossExchangeEval.validCount} ${isVi ? 'sàn' : 'venues'} · ${crossExCheckedTime}`
              : undefined
          }
          tone={crossExchangeEval.tone}
          badgeText={crossExchangeEval.badgeText}
          observedAtUtc={crossEx?.checked_at ?? null}
          plainExplanation={
            crossEx?.is_lkg && crossExCheckedTime
              ? isVi
                ? `Hiển thị bản ghi đối chiếu hợp lệ gần nhất lúc ${crossExCheckedTime} (Last-Known-Good) trong lúc API nguồn đang gián đoạn.`
                : `Serving Last-Known-Good multi-exchange snapshot (${crossExCheckedTime}) while upstream feed recovers.`
              : isVi
              ? 'Kiểm tra độ khớp giá giữa sàn Mỹ (Coinbase) và sàn quốc tế. Chênh lệch nhỏ chứng tỏ thanh khoản thị trường bình thường.'
              : 'Compares US spot (Coinbase) against global spot venues to confirm clean price discovery.'
          }
          defaultOpenTechnical={isPro}
          technicalDetails={
            <>
              <div>Coinbase: {crossEx?.cross_exchange_consistency?.coinbase_spot_usd ? `$${crossEx.cross_exchange_consistency.coinbase_spot_usd.toLocaleString()}` : '--'}</div>
              <div>OKX: {crossEx?.cross_exchange_consistency?.okx_spot_usd ? `$${crossEx.cross_exchange_consistency.okx_spot_usd.toLocaleString()}` : '--'}</div>
              <div>Deribit Index: {crossEx?.cross_exchange_consistency?.deribit_index_usd ? `$${crossEx.cross_exchange_consistency.deribit_index_usd.toLocaleString()}` : '--'}</div>
              {crossEx?.cross_exchange_consistency?.kraken_spot_usd && (
                <div>Kraken: ${crossEx.cross_exchange_consistency.kraken_spot_usd.toLocaleString()}</div>
              )}
              {crossExCheckedTime && (
                <div>
                  {isVi ? 'Cập nhật:' : 'Checked:'} {crossExCheckedTime}
                  {crossEx?.is_lkg ? ' (LKG)' : ''}
                </div>
              )}
            </>
          }
        />

        <MetricKpiCard
          label={isVi ? 'Cán Cân Sổ Lệnh (±3% Quanh Giá)' : 'Orderbook Imbalance (±3%)'}
          value={`${imbPct >= 0 ? '+' : ''}${imbPct.toFixed(1)}%`}
          tone={imbPct >= 5 ? 'positive' : imbPct <= -5 ? 'negative' : 'neutral'}
          observedAtUtc={orderbookDepth?.updatedAt || null}
          badgeText={
            imbPct >= 5
              ? isVi
                ? 'Bên mua dày hơn'
                : 'Bid Heavy'
              : imbPct <= -5
              ? isVi
                ? 'Bên bán dày hơn'
                : 'Ask Heavy'
              : isVi
              ? 'Cân bằng'
              : 'Balanced'
          }
          plainExplanation={
            imbPct >= 5
              ? isVi
                ? 'Lượng lệnh chờ mua dưới giá hiện tại đang lớn hơn lệnh chờ bán — tạo lực đỡ ngắn hạn.'
                : 'Resting buy orders within 3% outweigh asks, providing short-term depth support.'
              : imbPct <= -5
              ? isVi
                ? 'Lượng lệnh chờ bán phía trên đang dày hơn — giá có thể cần thời gian hấp thụ lực cản.'
                : 'Overhead ask walls outweigh nearby bids, indicating short-term supply resistance.'
              : isVi
              ? 'Lực mua và lực bán quanh vùng giá hiện tại khá cân bằng.'
              : 'Orderbook liquidity within ±3% is evenly balanced between buyers and sellers.'
          }
          defaultOpenTechnical={isPro}
          technicalDetails={
            <>
              <div>Bid 3% Vol: {(orderbookDepth?.bidVolume3PctBtc ?? 0).toFixed(1)} BTC</div>
              <div>Ask 3% Vol: {(orderbookDepth?.askVolume3PctBtc ?? 0).toFixed(1)} BTC</div>
              <div>Largest Bid Wall: ${Math.round(orderbookDepth?.largestBidWallPrice ?? livePrice * 0.96).toLocaleString()}</div>
            </>
          }
        />

        <MetricKpiCard
          label={isVi ? 'Độ Biến Động Trung Bình Ngày (ATR 14)' : 'Daily Volatility Range (ATR 14)'}
          value={`±${atrPct.toFixed(1)}%`}
          tone={atrPct <= 3.5 ? 'positive' : atrPct <= 5.5 ? 'warning' : 'negative'}
          observedAtUtc={candles[candles.length - 1]?.time ?? null}
          badgeText={atrPct <= 3.5 ? (isVi ? 'Êm ả' : 'Calm') : isVi ? 'Biến động mạnh' : 'Volatile'}
          plainExplanation={
            isVi
              ? `Wilder ATR(14) thực từ 14 nến ngày là ±${atrPct.toFixed(1)}% (~$${wilderAtr.atrUsd.toLocaleString()}/ngày) — chuẩn đo độ rung lắc bình thường của BTC.`
              : `True 14-day Wilder ATR is ±${atrPct.toFixed(1)}% (~$${wilderAtr.atrUsd.toLocaleString()}/day), capturing BTC's normal daily swing.`
          }
          defaultOpenTechnical={isPro}
          technicalDetails={
            <>
              <div>Wilder ATR(14): ${wilderAtr.atrUsd.toLocaleString()} ({wilderAtr.isWilder ? `Wilder 14D · N=${wilderAtr.samplesUsed}` : '24H Est.'})</div>
              <div>24H High−Low Range: ${Math.round(highLowRangeUsd).toLocaleString()}</div>
              <div>Confluence Score: {Math.round(quantMaster?.masterScore ?? confluenceResult?.totalScore ?? 70)}/100</div>
              <div>200W MA ({isVi ? 'Tham chiếu dài hạn' : 'Long-term Ref'}): ${Math.round(quantMaster?.axes?.ma200w?.sma200w ?? 68033).toLocaleString()}</div>
            </>
          }
        />
      </div>

      {/* Row 2: Full Interactive Multi-Cycle Chart Studio */}
      <SectionCard
        title={isVi ? 'Biểu Đồ Giá Bitcoin Tương Tác (TradingView)' : 'Interactive Bitcoin Price & Cycle Chart'}
        subtitle={
          isVi
            ? 'Phóng to/thu nhỏ, chuyển khung Ngày (1D) hoặc Tuần (1W), và bật tắt các mốc giá dài hạn.'
            : 'Zoom/pan across multi-year history, switch 1D/1W timeframes, and toggle on-chain valuation bands.'
        }
        action={
          <button
            type="button"
            onClick={() => void refreshCrossExchange(true)}
            className="px-2.5 py-1.5 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] text-[11px] font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${loadingHealth ? 'animate-spin' : ''}`} />
            <span>{isVi ? 'Làm mới đối chiếu sàn' : 'Refresh Venues'}</span>
          </button>
        }
        bodyClassName="p-3 sm:p-5"
      >
        <InteractiveCycleChart />
      </SectionCard>

      {/* Row 3: Snapped Limit Buy Walls */}
      <SectionCard
        title={isVi ? 'Vùng Tường Lệnh Chờ Mua Tự Động (Orderbook Snapping)' : 'Smart Limit Bid Liquidity Zones'}
        subtitle={
          isVi
            ? 'Thay vì mua đuổi giá xanh, hệ thống phát hiện sẵn 2 vùng giá có nhiều lệnh chờ mua lớn để bạn đặt Limit tốt hơn.'
            : 'Detected high-liquidity resting bid levels below spot for patient limit orders.'
        }
        action={
          <TrafficLightBadge tone="info" showDot={false}>
            <Layers className="w-3 h-3" /> Binance Depth
          </TrafficLightBadge>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-4">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              {isVi ? 'Vùng Đón Lệnh 1 (Gần Giá Nhất)' : 'Primary Liquidity Limit 1'}
            </div>
            <div className="text-xl font-extrabold text-[#16865C] dark:text-emerald-400 tabular-nums mt-1">
              {fmtSpot(orderbookDepth?.snappedLimit1Price || livePrice * 0.97)}
            </div>
            <p className="text-xs text-[var(--text-secondary)] mt-1">
              {isVi
                ? 'Vùng hỗ trợ gần nơi lực mua ngắn hạn tập trung dày nhất — thích hợp chia 50% lệnh mua kỳ này.'
                : 'Nearest dense bid cluster below current spot — suitable for the first half of a periodic buy.'}
            </p>
          </div>
          <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-4">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              {isVi ? 'Vùng Đón Lệnh 2 (Phòng Rung Lắc Sâu)' : 'Secondary Dip Limit 2'}
            </div>
            <div className="text-xl font-extrabold text-[#2563EB] dark:text-blue-400 tabular-nums mt-1">
              {fmtSpot(orderbookDepth?.snappedLimit2Price || livePrice * 0.94)}
            </div>
            <p className="text-xs text-[var(--text-secondary)] mt-1">
              {isVi
                ? 'Vùng đệm phòng trường hợp thị trường quét râu nến giảm nhanh — giúp hạ giá vốn tốt hơn.'
                : 'Deeper liquidity cushion for flash wicks, helping reduce average acquisition cost.'}
            </p>
          </div>
        </div>
      </SectionCard>
    </div>
  );
};
