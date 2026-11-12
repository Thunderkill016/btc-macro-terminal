import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import {
  createChart,
  IChartApi,
  ISeriesApi,
  LineStyle,
  ColorType,
  CrosshairMode,
  SeriesMarker,
  Time,
} from 'lightweight-charts';
import { get200WFloorAtDate } from '../../lib/cycleModelMath';
import { useTerminalStore } from '../../store/useTerminalStore';

interface ChartPoint {
  date: string;
  isoDate?: string;
  time?: string;
  price: number;
  fairValue: number;
  isBuyZone: boolean;
}

interface TradingViewAccumulationSplineChartProps {
  points?: ChartPoint[];
  livePrice?: number;
  isVi?: boolean;
  realizedPrice?: number;
}

type ValuationMode = 'dca' | 'realized' | 'both';
type RangeMode = '90D' | '1Y' | '1000D';

export const TradingViewAccumulationSplineChart: React.FC<TradingViewAccumulationSplineChartProps> = ({
  points = [],
  livePrice,
  isVi = true,
  realizedPrice = 53950,
}) => {
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const areaSeriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const dcaSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const realizedSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);

  const [valuationMode, setValuationMode] = useState<ValuationMode>('dca');
  const [activeRange, setActiveRange] = useState<RangeMode>('1Y');

  // Hover Crosshair HUD state (0ms latency)
  const [hoverData, setHoverData] = useState<{
    time: string;
    spot: number;
    dca: number;
    realized: number;
  } | null>(null);

  // Chuẩn hóa và làm giàu dữ liệu cho TradingView Lightweight Charts
  const validData = useMemo(() => {
    if (!points || points.length === 0) return [];

    const seenTimes = new Set<string>();
    const res: Array<{
      time: string;
      spot: number;
      dca: number;
      realized: number;
      displayDate: string;
    }> = [];

    for (let i = 0; i < points.length; i++) {
      const pt = points[i];
      const timeStr = pt.isoDate || pt.time || pt.date;
      // Đảm bảo định dạng YYYY-MM-DD
      const formattedTime =
        timeStr.length === 10 && timeStr.includes('-')
          ? timeStr
          : new Date(pt.date).toISOString().slice(0, 10);

      if (!seenTimes.has(formattedTime) && pt.price > 0) {
        seenTimes.add(formattedTime);

        // Tính toán Realized Price lịch sử theo ngày
        let historicalRealized = realizedPrice;
        try {
          const floor = get200WFloorAtDate(formattedTime);
          if (floor > 0) {
            historicalRealized = Math.round(floor * 0.82);
          }
        } catch {
          historicalRealized = realizedPrice || 53950;
        }

        res.push({
          time: formattedTime,
          spot: pt.price,
          dca: pt.fairValue || pt.price,
          realized: historicalRealized,
          displayDate: pt.date,
        });
      }
    }

    // Sắp xếp tăng dần theo thời gian chuẩn TradingView (Ascending)
    return res.sort((a, b) => a.time.localeCompare(b.time));
  }, [points, realizedPrice]);

  // Khởi tạo TradingView Lightweight Chart
  useEffect(() => {
    if (!chartContainerRef.current || validData.length === 0) return;

    // Dọn dẹp chart cũ nếu đã tồn tại
    if (chartRef.current) {
      chartRef.current.remove();
      chartRef.current = null;
    }

    const container = chartContainerRef.current;
    const chart = createChart(container, {
      width: container.clientWidth,
      height: 260,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: '#94A3B8',
        fontSize: 11,
        fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      },
      grid: {
        vertLines: { color: 'rgba(241, 245, 249, 0.6)' },
        horzLines: { color: 'rgba(241, 245, 249, 0.8)', style: LineStyle.Dotted },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: '#94A3B8',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#0F172A',
        },
        horzLine: {
          color: '#7C3AED',
          width: 1,
          style: LineStyle.Dotted,
          labelBackgroundColor: '#7C3AED',
        },
      },
      rightPriceScale: {
        borderColor: '#E2E8F0',
        autoScale: true,
        alignLabels: true,
        scaleMargins: {
          top: 0.08,
          bottom: 0.1,
        },
      },
      timeScale: {
        borderColor: '#E2E8F0',
        timeVisible: true,
        secondsVisible: false,
        fixLeftEdge: true,
        fixRightEdge: true,
      },
      localization: {
        priceFormatter: (p: number) => `$${Math.round(p).toLocaleString('en-US')}`,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        axisPressedMouseMove: true,
        mouseWheel: true,
        pinch: true,
      },
    });

    chartRef.current = chart;

    // 1. Area Series: Giá Spot Bitcoin (Tím ánh quang thanh lịch chuẩn Glassnode/Koyfin)
    const areaSeries = chart.addAreaSeries({
      lineColor: '#7C3AED',
      lineWidth: 2,
      topColor: 'rgba(124, 58, 237, 0.22)',
      bottomColor: 'rgba(124, 58, 237, 0.01)',
      priceLineVisible: true,
      priceLineColor: '#7C3AED',
      priceLineStyle: LineStyle.Dotted,
      lastValueVisible: true,
      title: '',
    });
    areaSeriesRef.current = areaSeries;

    // 2. Line Series: Định Giá DCA 200D (Cam nét đứt)
    const dcaSeries = chart.addLineSeries({
      color: '#F59E0B',
      lineWidth: 2,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: true,
      title: '',
    });
    dcaSeriesRef.current = dcaSeries;

    // 3. Line Series: Giá Vốn Realized On-Chain (Xanh ngọc / Cyan nét chấm)
    const realizedSeries = chart.addLineSeries({
      color: '#06B6D4',
      lineWidth: 2,
      lineStyle: LineStyle.Dotted,
      priceLineVisible: false,
      lastValueVisible: true,
      title: '',
    });
    realizedSeriesRef.current = realizedSeries;

    // Nạp dữ liệu vào Series
    const spotData = validData.map((d) => ({
      time: d.time as Time,
      value: d.spot,
    }));
    areaSeries.setData(spotData);

    const dcaData = validData.map((d) => ({
      time: d.time as Time,
      value: d.dca,
    }));

    const realizedData = validData.map((d) => ({
      time: d.time as Time,
      value: d.realized,
    }));

    // Cập nhật hiển thị theo Valuation Mode
    if (valuationMode === 'dca') {
      dcaSeries.setData(dcaData);
      realizedSeries.setData([]);
    } else if (valuationMode === 'realized') {
      dcaSeries.setData([]);
      realizedSeries.setData(realizedData);
    } else {
      dcaSeries.setData(dcaData);
      realizedSeries.setData(realizedData);
    }

    // Đánh dấu các điểm Mua Gom Đáy (Accumulation Markers)
    const activeValuationTarget = (item: (typeof validData)[0]) => {
      if (valuationMode === 'dca') return item.dca;
      if (valuationMode === 'realized') return item.realized;
      return Math.max(item.dca, item.realized);
    };

    const markers: SeriesMarker<Time>[] = [];
    for (let i = 1; i < validData.length; i++) {
      const prev = validData[i - 1];
      const curr = validData[i];
      const prevTarget = activeValuationTarget(prev);
      const currTarget = activeValuationTarget(curr);

      // Điểm giao cắt Spot vừa cắt xuống dưới vùng định giá
      if (prev.spot > prevTarget && curr.spot <= currTarget) {
        markers.push({
          time: curr.time as Time,
          position: 'belowBar',
          color: '#10B981',
          shape: 'arrowUp',
        });
      }
    }

    // Điểm ngày hôm nay nếu đang trong vùng gom
    const latest = validData[validData.length - 1];
    if (latest && latest.spot <= activeValuationTarget(latest) * 1.02) {
      markers.push({
        time: latest.time as Time,
        position: 'belowBar',
        color: '#10B981',
        shape: 'circle',
      });
    }

    if (markers.length > 0) {
      areaSeries.setMarkers(markers);
    }

    // Thiết lập khung nhìn ban đầu theo activeRange
    const totalBars = validData.length;
    const barsCount = activeRange === '90D' ? 90 : activeRange === '1Y' ? 365 : totalBars;
    chart.timeScale().setVisibleLogicalRange({
      from: Math.max(0, totalBars - barsCount),
      to: totalBars - 1,
    });

    // Lắng nghe Crosshair để cập nhật dynamic HUD 0ms
    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.seriesData) {
        setHoverData(null);
        return;
      }

      const spotVal = param.seriesData.get(areaSeries) as { value?: number } | undefined;
      const dcaVal = param.seriesData.get(dcaSeries) as { value?: number } | undefined;
      const realizedVal = param.seriesData.get(realizedSeries) as { value?: number } | undefined;

      const dateStr = String(param.time);
      const matched = validData.find((d) => d.time === dateStr);

      if (spotVal?.value !== undefined || matched) {
        const spot = spotVal?.value ?? matched?.spot ?? 0;
        const dca = dcaVal?.value ?? matched?.dca ?? 0;
        const realized = realizedVal?.value ?? matched?.realized ?? 0;

        setHoverData({
          time: dateStr,
          spot,
          dca,
          realized,
        });
      } else {
        setHoverData(null);
      }
    });

    // Responsive Auto Resize với ResizeObserver
    const resizeObserver = new ResizeObserver((entries) => {
      if (!entries || entries.length === 0 || !chartRef.current) return;
      const { width } = entries[0].contentRect;
      if (width > 0) {
        chartRef.current.applyOptions({ width });
      }
    });

    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      if (chartRef.current) {
        chartRef.current.remove();
        chartRef.current = null;
      }
    };
  }, [validData, valuationMode, activeRange, isVi]);

  // Điều khiển đổi khung thời gian mượt mà
  const handleRangeChange = useCallback(
    (range: RangeMode) => {
      setActiveRange(range);
      if (!chartRef.current || validData.length === 0) return;
      const totalBars = validData.length;
      if (range === '1000D') {
        chartRef.current.timeScale().fitContent();
      } else {
        const count = range === '90D' ? 90 : 365;
        chartRef.current.timeScale().setVisibleLogicalRange({
          from: Math.max(0, totalBars - count),
          to: totalBars - 1,
        });
      }
    },
    [validData]
  );

  const lastPoint = validData[validData.length - 1];
  const currentSpot = hoverData ? hoverData.spot : (livePrice || lastPoint?.spot || 0);
  const currentDca = hoverData ? hoverData.dca : (lastPoint?.dca || 0);
  const currentRealized = hoverData ? hoverData.realized : (lastPoint?.realized || realizedPrice || 53950);

  // Chọn mốc định giá đang active để tính toán % chiết khấu / thặng dư
  const activeBenchmark =
    valuationMode === 'dca'
      ? currentDca
      : valuationMode === 'realized'
      ? currentRealized
      : currentDca;

  const currentDiff = activeBenchmark > 0 ? ((currentSpot - activeBenchmark) / activeBenchmark) * 100 : 0;
  const isAccumulationNow = currentSpot <= activeBenchmark * 1.02;

  return (
    <div className="w-full flex flex-col justify-between" id="tradingview-accumulation-chart">
      {/* Header Điều Khiển & Dynamic Legend HUD */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-[#111827]">
            {isVi ? 'Đường Cong Giá Vốn & Tích Sản Spot BTC' : 'BTC Spot Valuation & Accumulation Curve'}
          </h2>
          <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-200/80">
            TradingView Canvas
          </span>
          {hoverData && (
            <span className="text-[11px] font-mono text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
              {hoverData.time}
            </span>
          )}
        </div>

        {/* Cụm Điều Khiển Mô Hình & Khung Thời Gian */}
        <div className="flex items-center gap-3 text-[11px] flex-wrap">
          {/* Chuyển đổi Mô hình Định giá: DCA 200D vs Realized Price */}
          <div className="flex items-center bg-slate-100 border border-slate-200/90 rounded-lg p-0.5 text-[10px] font-medium">
            <button
              type="button"
              onClick={() => setValuationMode('dca')}
              className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                valuationMode === 'dca'
                  ? 'bg-amber-500 text-white shadow-xs font-bold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {isVi ? 'Định Giá DCA (200D)' : '200D DCA'}
            </button>
            <button
              type="button"
              onClick={() => setValuationMode('realized')}
              className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                valuationMode === 'realized'
                  ? 'bg-cyan-600 text-white shadow-xs font-bold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {isVi ? 'Giá Vốn Realized' : 'Realized Price'}
            </button>
            <button
              type="button"
              onClick={() => setValuationMode('both')}
              className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                valuationMode === 'both'
                  ? 'bg-violet-600 text-white shadow-xs font-bold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {isVi ? 'Cả Hai' : 'Both'}
            </button>
          </div>

          {/* Timeframe Capsule */}
          <div className="flex items-center bg-slate-100 border border-slate-200/90 rounded-lg p-0.5 text-[10px] font-mono font-semibold">
            {(['90D', '1Y', '1000D'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => handleRangeChange(r)}
                className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                  activeRange === r
                    ? 'bg-[#7C3AED] text-white shadow-xs font-bold'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Dynamic Metric Bar (HUD) */}
      <div className="flex items-center justify-between gap-3 text-[11px] bg-slate-50/70 border border-slate-200/60 rounded-xl px-3 py-2 mb-2 flex-wrap">
        <div className="flex items-center gap-4 flex-wrap">
          {/* Dynamic Giá Spot */}
          <span className="flex items-center gap-1.5 font-medium text-slate-700">
            <span className="w-2.5 h-1.5 rounded-full bg-[#7C3AED]"></span>
            <span>{isVi ? 'Giá Spot' : 'Spot'}:</span>
            <span className="font-mono font-bold text-slate-900">
              ${Math.round(currentSpot).toLocaleString('en-US')}
            </span>
          </span>

          {/* Dynamic Định Giá DCA (Nếu hiển thị) */}
          {(valuationMode === 'dca' || valuationMode === 'both') && (
            <span className="flex items-center gap-1.5 font-medium text-amber-700">
              <span className="w-2.5 h-0.5 border-t-2 border-dashed border-[#F59E0B]"></span>
              <span>{isVi ? 'Định Giá DCA (200D)' : 'DCA Fair Value'}:</span>
              <span className="font-mono font-bold text-amber-900">
                ${Math.round(currentDca).toLocaleString('en-US')}
              </span>
            </span>
          )}

          {/* Dynamic Giá Vốn Realized (Nếu hiển thị) */}
          {(valuationMode === 'realized' || valuationMode === 'both') && (
            <span className="flex items-center gap-1.5 font-medium text-cyan-700">
              <span className="w-2.5 h-0.5 border-t-2 border-dotted border-[#06B6D4]"></span>
              <span>{isVi ? 'Giá Vốn Realized' : 'Realized Price'}:</span>
              <span className="font-mono font-bold text-cyan-900">
                ${Math.round(currentRealized).toLocaleString('en-US')}
              </span>
            </span>
          )}
        </div>

        {/* Vùng Mua Gom Badge */}
        <span
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-all ${
            isAccumulationNow
              ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
              : 'bg-white text-slate-600 border-slate-200 shadow-2xs'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${
              isAccumulationNow ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
            }`}
          />
          <span>
            {isAccumulationNow
              ? (isVi
                  ? `Vùng Gom Đáy (${currentDiff.toFixed(1)}% so với định giá)`
                  : `Accumulation Zone (${currentDiff.toFixed(1)}%)`)
              : (isVi
                  ? `Đang cao hơn định giá (+${currentDiff.toFixed(1)}%)`
                  : `Premium (+${currentDiff.toFixed(1)}%)`)}
          </span>
        </span>
      </div>

      {/* TradingView Lightweight Charts Canvas Container */}
      <div
        ref={chartContainerRef}
        className="w-full h-[260px] relative select-none rounded-xl overflow-hidden bg-white/40"
      />
    </div>
  );
};
