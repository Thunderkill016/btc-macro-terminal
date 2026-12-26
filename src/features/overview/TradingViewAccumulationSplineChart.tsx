import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ColorType,
  CrosshairMode,
  IChartApi,
  ISeriesApi,
  LineStyle,
  MouseEventParams,
  PriceScaleMode,
  SeriesMarker,
  Time,
  createChart,
} from 'lightweight-charts';
import { Download, Layers } from 'lucide-react';
import { CanonicalLevels } from '../../shared/ui/CanonicalLevels';
import { estimateTmm } from '../../domain/quant/canonicalSnapshot';
import { useCanonicalSnapshot } from '../../lib/useCanonicalSnapshot';
import { fetchHybridOnchain, type HybridOnchainResponse } from '../../infrastructure/api/institutionalQuantClient';
import { get200WFloorAtDate } from '../../domain/quant/cycleModelMath';
import { useTerminalStore } from '../../store/useTerminalStore';
import { HISTORICAL_DAILY_CANDLES } from '../../data/historicalMultiCycleCandles';
import { candleSeries } from '../market/chart/marketBars';
import { ARCHIVE_CUTOFF, overviewDailyCloses, archiveExtension } from './overviewDailyCloses';
import { calculateDcaFairValueLine, candlesToRawKlines } from '../../domain/quant/engines/cycleSignalsAndScaleOut';
import { CoinMetricsItem } from '../../types';

export interface ChartPoint {
  date: string;
  isoDate?: string;
  time?: string;
  price: number;
  fairValue: number;
  isBuyZone: boolean;
}

export interface TradingViewAccumulationSplineChartProps {
  points?: ChartPoint[];
  livePrice?: number;
  isVi?: boolean;
  realizedPrice?: number;
  ma200wFloor?: number;
  trueMarketMean?: number;
}

const ranges = ['Full History','Cycle 4','Modern Era','1Y','6M','3M'] as const;
export type RangeMode = typeof ranges[number] | '90D' | '1000D';
const rangeStart = { 'Cycle 4':'2024-04-20', 'Modern Era':'2018-01-01' } as const;

function pointHistory(bars: typeof HISTORICAL_DAILY_CANDLES) {
  const points: ChartPoint[] = [];
  let start = 0;
  while (start < bars.length) {
    let end = start+1;
    const venue = candleSeries(bars[start]);
    while (end < bars.length && candleSeries(bars[end]) === venue &&
      Date.parse(bars[end].time) - Date.parse(bars[end-1].time) === 86400000) end++;
    const segment = bars.slice(start,end);
    const dca = calculateDcaFairValueLine(candlesToRawKlines(segment,segment.length));
    segment.forEach((bar,i)=>points.push({date:bar.time,price:bar.close,
      fairValue:dca[i].fairValue,isBuyZone:dca[i].isBuyZone}));
    start=end;
  }
  return points;
}

export interface ProcessedAccumulationPoint {
  time: string;
  label: string;
  price: number;
  dcaFairValue: number | null;
  trueMarketMean: number | null;
  realizedPrice: number | null;
  floor200w: number;
  isBuyZone: boolean;
}

function resolveIsoDate(value: string) {
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10) === value ? value : null;
}

/**
 * Pure builder mapping causal full-history daily points into deduplicated, sorted
 * curves (Spot, 200D DCA Fair Value, Historical Realized Price, 200W MA Floor)
 * before applying the selected history range.
 */
export function buildAccumulationSeriesData(params: {
  points?: ChartPoint[];
  coinMetrics?: CoinMetricsItem[];
  daily?: HybridOnchainResponse['history'];
  quoteUnit?: 'USD' | 'USDT';
  livePrice?: number;
  realizedPrice?: number;
  ma200wFloor?: number;
  trueMarketMean?: number;
  range: RangeMode;
}): ProcessedAccumulationPoint[] {
  const {
    points = [],
    coinMetrics = [],
    range,
  } = params;

  const realizedByDate = new Map<string, number | null>();
  const metricFallback = new Map<string, number | null>();
  const dollarCloses = new Map<string,number|null>();
  function observe(map:Map<string,number|null>, date:string, rp:number) {
    if (resolveIsoDate(date) && Number.isFinite(rp) && rp > 0)
      map.set(date,map.has(date) ? null : rp);
  }
  for (const row of params.daily ?? []) {
    if (row.realized_price_usd != null) observe(realizedByDate,row.date,row.realized_price_usd);
    if (row.price_usd != null) observe(dollarCloses,row.date,row.price_usd);
  }
  for (const item of coinMetrics) {
    if (item.time && item.PriceUSD > 0 && item.CapMVRVCur > 0.05) {
      const rp = Math.round(item.PriceUSD / item.CapMVRVCur);
      if (Number.isFinite(rp) && rp > 0) {
        observe(metricFallback,item.time.slice(0, 10),rp);
      }
    }
  }

  for (const [date,value] of metricFallback) {
    if (!realizedByDate.has(date)) realizedByDate.set(date,value);
  }

  // Independently derive the USD component of TMM on USDT spot views.
  const usdDca = new Map<string,number>();
  let previous = 0;
  const logs: number[] = [];
  let sum = 0;
  for(const [date,price] of [...dollarCloses].sort(([a],[b])=>a.localeCompare(b))) {
    const time = Date.parse(date);
    if(time-previous!==86400000 || price==null) {logs.length=0;sum=0;}
    previous=time;
    if(price==null) continue;
    const log = Math.log(price);
    logs.push(log); sum+=log;
    if(logs.length>200) sum-=logs.shift()!;
    if(logs.length===200) usdDca.set(date,Math.exp(sum/200));
  }

  // A trade tick is not a daily close. Omit ambiguous dates and duplicate observations.
  const byDay = new Map<string, ChartPoint | null>();
  for (const point of points) {
    const date = resolveIsoDate(point.isoDate || point.time || point.date);
    if (date) byDay.set(date, byDay.has(date) ? null : point);
  }
  const byIso = new Map<string, ProcessedAccumulationPoint>();
  for (const [iso, p] of byDay) {
    if (!p || !Number.isFinite(p.price) || p.price <= 0) continue;
    const spotVal = p.price;
    const dcaVal = Number.isFinite(p.fairValue) && p.fairValue > 0 ? p.fairValue : null;
    const floorVal = Math.round(get200WFloorAtDate(iso));
    // No forward/backfill from another date. Use whitespace in missing overlays.
    const rpVal = realizedByDate.get(iso) ?? null;
    const tmmBasis = params.quoteUnit === 'USDT' ? usdDca.get(iso) : dcaVal;
    const tmmVal = rpVal && tmmBasis ? estimateTmm(rpVal,tmmBasis) : null;

    byIso.set(iso, {
      time: iso,
      label: p.date || iso,
      price: spotVal,
      dcaFairValue: dcaVal,
      trueMarketMean: tmmVal,
      realizedPrice: rpVal,
      floor200w: floorVal,
      isBuyZone: spotVal <= floorVal * 1.02,
    });
  }

  const fullSorted = Array.from(byIso.values()).sort((a, b) => a.time.localeCompare(b.time));
  if (range==='Full History') return fullSorted;
  if (range==='Cycle 4' || range==='Modern Era') return fullSorted.filter(row=>row.time>=rangeStart[range]);
  const sliceLen = range==='3M' || range==='90D' ? 90 : range==='6M' ? 180 : range==='1Y' ? 365 : 1000;
  const last = fullSorted[fullSorted.length-1];
  const cutoff = last ? Date.parse(last.time)-(sliceLen-1)*86400000 : 0;
  return fullSorted.filter(row=>Date.parse(row.time)>=cutoff);
}

export const TradingViewAccumulationSplineChart: React.FC<
  TradingViewAccumulationSplineChartProps
> = ({
  points,
  isVi = true,
}) => {
  const resolvedTheme = useTerminalStore((s) => s.resolvedTheme);
  const candles = useTerminalStore(s => s.candles);
  const day = new Date().toISOString().slice(0, 10);
  const [activeRange, setActiveRange] = useState<RangeMode>('1Y');
  const [exportError, setExportError] = useState(false);
  const archive = activeRange==='Full History' || activeRange==='Cycle 4' || activeRange==='Modern Era';
  const history = useMemo(() => {
    // Keep 199 warm-up days for the daily ranges. Limit to one contiguous feed.
    const bars = overviewDailyCloses(candles, Date.now(), 1199);
    const dca = calculateDcaFairValueLine(candlesToRawKlines(bars.points, 1199));
    return {
      source: bars.source,
      points: bars.points.map((bar, i) => ({
        date: bar.time, price: bar.close, fairValue: dca[i].fairValue, isBuyZone: dca[i].isBuyZone,
      })),
    };
  }, [candles, day]);
  const archivePoints = useMemo(() => {
    if (!archive || points) return [];
    const seed = HISTORICAL_DAILY_CANDLES.filter(bar=>bar.time<=ARCHIVE_CUTOFF && bar.time<day);
    const extension = archiveExtension(candles,Date.now());
    // Preserve the live series' own DCA warm-up history at the seam.
    const live = new Map(history.points.map(p=>[p.date,p]));
    return [...pointHistory(seed), ...pointHistory(extension).map(p=>live.get(p.date) ?? p)];
  },[archive,day,points,candles,history]);
  const historySource = archive && !points
    ? (activeRange==='Full History' ? 'Bitstamp / 2017 archive / Binance' : 'Binance archive') +
      (archivePoints.some(p=>p.date > ARCHIVE_CUTOFF) ? ' + Binance BTC/USDT' : '')
    : history.source;
  const quoteUnit = !points && (archive || history.source?.includes('BTC/USDT')) ? ' USDT' : '';
  const closeLabel = (isVi ? 'Đóng 1D' : '1D close')+(quoteUnit || ' USD');
  const canonical = useCanonicalSnapshot();
  const [daily,setDaily] = useState<HybridOnchainResponse['history']>([]);
  const quantCoinMetrics = useTerminalStore((s) => s.quantCoinMetrics);
  useEffect(() => {
    if (points) return;
    let disposed = false;
    void fetchHybridOnchain('live').then(res => {
      if (!disposed && res?.mode === 'live' && res.history_version === 2 && Array.isArray(res.history)) setDaily(res.history);
    }).catch(() => { /* Other overlays remain independent. */ });
    return () => { disposed = true; };
  },[!!points,day]);
  const isDark = resolvedTheme === 'dark';

  const [showDcaLayer, setShowDcaLayer] = useState<boolean>(true);
  const [showTmmLayer, setShowTmmLayer] = useState<boolean>(true);
  const [showRealizedLayer, setShowRealizedLayer] = useState<boolean>(true);
  const [show200wLayer, setShow200wLayer] = useState<boolean>(true);

  const [hoverHud, setHoverHud] = useState<{
    date: string;
    price: number;
    dcaFairValue: number | null;
    trueMarketMean: number | null;
    realizedPrice: number | null;
    floor200w: number;
    dcaDiscountPct: number | null;
    isBuyZone: boolean;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const spotSeriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const dcaSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const tmmSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const realizedSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ma200wSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);

  const lastFittedRangeKeyRef = useRef<string>('');

  // Build historical dataset WITHOUT depending on 1Hz livePrice ticks so charts never rebuild or reset user zoom!
  const processedData = useMemo(
    () =>
      buildAccumulationSeriesData({
        points: points ?? (archive ? archivePoints : history.points),
        coinMetrics: quantCoinMetrics,
        daily: points ? [] : daily,
        quoteUnit: quoteUnit ? 'USDT' : 'USD',
        range: activeRange,
      }),
    [points, history, archive, archivePoints, quantCoinMetrics, activeRange, daily, quoteUnit]
  );

  const lookupMap = useMemo(() => {
    const m = new Map<string, ProcessedAccumulationPoint>();
    for (const d of processedData) {
      m.set(d.time, d);
    }
    return m;
  }, [processedData]);

  // Initialize lightweight-charts instance once
  useEffect(() => {
    if (!containerRef.current) return;

    const chart = createChart(containerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: isDark ? '#94A3B8' : '#64748B',
        fontFamily: "'Plus Jakarta Sans', 'Inter', ui-monospace, monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: isDark ? 'rgba(148, 163, 184, 0.08)' : '#F1F5F9', style: LineStyle.Dotted },
        horzLines: { color: isDark ? 'rgba(148, 163, 184, 0.14)' : '#E2E8F0', style: LineStyle.Dotted },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: isDark ? 'rgba(167, 139, 250, 0.48)' : 'rgba(124, 58, 237, 0.4)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#1E293B',
        },
        horzLine: {
          color: isDark ? 'rgba(167, 139, 250, 0.48)' : 'rgba(124, 58, 237, 0.4)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#1E293B',
        },
      },
      rightPriceScale: {
        borderColor: isDark ? '#232C40' : '#E2E8F0',
        scaleMargins: { top: 0.14, bottom: 0.12 },
        entireTextOnly: true,
      },
      timeScale: {
        borderColor: isDark ? '#232C40' : '#E2E8F0',
        timeVisible: false,
        fixLeftEdge: true,
        rightOffset: 8,
        minBarSpacing: 0.04,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        mouseWheel: true,
        pinch: true,
        axisPressedMouseMove: true,
      },
      localization: {
        priceFormatter: (price: number) => price.toLocaleString('en-US',{maximumFractionDigits:2}),
      },
    });

    const spotSeries = chart.addAreaSeries({
      lineColor: '#8B5CF6',
      topColor: isDark ? 'rgba(139, 92, 246, 0.28)' : 'rgba(139, 92, 246, 0.22)',
      bottomColor: 'rgba(139, 92, 246, 0.01)',
      lineWidth: 2,
      priceLineVisible: true,
      priceLineColor: '#8B5CF6',
      priceLineStyle: LineStyle.Dotted,
      lastValueVisible: true,
      title: closeLabel,
      crosshairMarkerVisible: true,
      crosshairMarkerRadius: 5,
    });

    // Reference overlays intentionally clear title (''), horizontal ray, and lastValueVisible
    // so only the last daily close renders on the right Y-axis without pill collisions over $70.0k.
    const dcaSeries = chart.addLineSeries({
      color: '#F59E0B',
      lineWidth: 2,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
      title: '',
    });

    const tmmSeries = chart.addLineSeries({
      color: '#EC4899',
      lineWidth: 2,
      lineStyle: LineStyle.LargeDashed,
      priceLineVisible: false,
      lastValueVisible: false,
      title: '',
    });

    const realizedSeries = chart.addLineSeries({
      color: isDark ? '#67E8F9' : '#0E7490',
      lineWidth: 3,
      lineStyle: LineStyle.Solid,
      pointMarkersVisible: true,
      pointMarkersRadius: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      title: '',
    });

    const ma200wSeries = chart.addLineSeries({
      color: '#10B981',
      lineWidth: 2,
      lineStyle: LineStyle.Solid,
      priceLineVisible: false,
      lastValueVisible: false,
      title: '',
    });

    chartRef.current = chart;
    spotSeriesRef.current = spotSeries;
    dcaSeriesRef.current = dcaSeries;
    tmmSeriesRef.current = tmmSeries;
    realizedSeriesRef.current = realizedSeries;
    ma200wSeriesRef.current = ma200wSeries;

    const resizeObserver = new ResizeObserver((entries) => {
      if (entries.length === 0) return;
      const { width, height } = entries[0].contentRect;
      if (width > 0 && height > 0) {
        chart.applyOptions({ width, height });
      }
    });
    resizeObserver.observe(containerRef.current);

    return () => {
      resizeObserver.disconnect();
      chart.remove();
      chartRef.current = null;
      spotSeriesRef.current = null;
      dcaSeriesRef.current = null;
      tmmSeriesRef.current = null;
      realizedSeriesRef.current = null;
      ma200wSeriesRef.current = null;
    };
  }, []);

  // Theme updates
  useEffect(() => {
    if (!chartRef.current || !spotSeriesRef.current) return;
    chartRef.current.applyOptions({
      layout: {
        textColor: isDark ? '#94A3B8' : '#64748B',
      },
      grid: {
        vertLines: {
          color: isDark ? 'rgba(148, 163, 184, 0.08)' : '#F1F5F9',
          style: LineStyle.Dotted,
        },
        horzLines: {
          color: isDark ? 'rgba(148, 163, 184, 0.14)' : '#E2E8F0',
          style: LineStyle.Dotted,
        },
      },
      rightPriceScale: {
        borderColor: isDark ? '#232C40' : '#E2E8F0',
      },
      timeScale: {
        borderColor: isDark ? '#232C40' : '#E2E8F0',
      },
    });
    realizedSeriesRef.current?.applyOptions({color:isDark?'#67E8F9':'#0E7490'});
    spotSeriesRef.current.applyOptions({
      title: closeLabel,
      topColor: isDark ? 'rgba(139, 92, 246, 0.28)' : 'rgba(139, 92, 246, 0.22)',
    });
  }, [isDark, closeLabel]);

  // Crosshair sync
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const handleCrosshair = (param: MouseEventParams<Time>) => {
      if (!param.time || !param.point || param.point.x < 0) {
        setHoverHud(null);
        return;
      }
      const timeStr = typeof param.time === 'string' ? param.time : '';
      const row = lookupMap.get(timeStr);
      if (row) {
        const discountPct = row.dcaFairValue == null ? null : Number(
          (((row.price - row.dcaFairValue) / Math.max(1, row.dcaFairValue)) * 100).toFixed(1)
        );
        setHoverHud({
          date: row.time,
          price: row.price,
          dcaFairValue: row.dcaFairValue,
          trueMarketMean: row.trueMarketMean,
          realizedPrice: row.realizedPrice,
          floor200w: row.floor200w,
          dcaDiscountPct: discountPct,
          isBuyZone: row.isBuyZone,
        });
      }
    };

    chart.subscribeCrosshairMove(handleCrosshair);
    return () => {
      chart.unsubscribeCrosshairMove(handleCrosshair);
    };
  }, [lookupMap]);

  // Push series data & toggle visible valuation layers
  useEffect(() => {
    const spotSeries = spotSeriesRef.current;
    const dcaSeries = dcaSeriesRef.current;
    const tmmSeries = tmmSeriesRef.current;
    const realizedSeries = realizedSeriesRef.current;
    const ma200wSeries = ma200wSeriesRef.current;
    const chart = chartRef.current;

    if (!spotSeries || !dcaSeries || !tmmSeries || !realizedSeries || !ma200wSeries || !chart) return;
    if (!processedData.length) {
      for (const series of [spotSeries, dcaSeries, tmmSeries, realizedSeries, ma200wSeries]) series.setData([]);
      spotSeries.setMarkers([]);
      setHoverHud(null);
      lastFittedRangeKeyRef.current = '';
      return;
    }

    spotSeries.setData(
      processedData.map((d) => ({
        time: d.time as Time,
        value: d.price,
      }))
    );

    if (showDcaLayer) {
      dcaSeries.setData(
        processedData.map((d) => ({
          time: d.time as Time,
          ...(d.dcaFairValue == null ? {} : { value:d.dcaFairValue }),
        }))
      );
      dcaSeries.applyOptions({ visible: true });
    } else {
      dcaSeries.setData([]);
      dcaSeries.applyOptions({ visible: false });
    }

    if (showTmmLayer) {
      tmmSeries.setData(
        processedData.map((d) => ({
          time: d.time as Time,
          ...(d.trueMarketMean == null ? {} : { value: d.trueMarketMean }),
        }))
      );
      tmmSeries.applyOptions({ visible: true });
    } else {
      tmmSeries.setData([]);
      tmmSeries.applyOptions({ visible: false });
    }

    if (showRealizedLayer) {
      realizedSeries.setData(
        processedData.map((d) => ({
          time: d.time as Time,
          ...(d.realizedPrice == null ? {} : { value: d.realizedPrice }),
        }))
      );
      realizedSeries.applyOptions({ visible: true });
    } else {
      realizedSeries.setData([]);
      realizedSeries.applyOptions({ visible: false });
    }

    if (show200wLayer) {
      ma200wSeries.setData(
        processedData.map((d) => ({
          time: d.time as Time,
          value: d.floor200w,
        }))
      );
      ma200wSeries.applyOptions({ visible: true });
    } else {
      ma200wSeries.setData([]);
      ma200wSeries.applyOptions({ visible: false });
    }

    // True structural trough detector: keep strictly 1 deepest non-colliding marker to prevent overlap
    const markers: SeriesMarker<Time>[] = [];
    const winRadius = 10;
    let deepestTrough: { time: string; ratio: number; idx: number } | null = null;
    for (let i = winRadius; i < processedData.length - winRadius; i++) {
      const curr = processedData[i];
      if (curr.price > curr.floor200w * 1.02) continue;

      let isLocalTrough = true;
      for (let j = i - winRadius; j <= i + winRadius; j++) {
        if (processedData[j].price < curr.price) {
          isLocalTrough = false;
          break;
        }
      }
      if (isLocalTrough) {
        const ratio = curr.price / Math.max(1, curr.floor200w);
        if (!deepestTrough || ratio <= deepestTrough.ratio) {
          deepestTrough = { time: curr.time, ratio, idx: i };
        }
      }
    }
    if (deepestTrough) {
      const nearRightEdge = deepestTrough.idx >= processedData.length - 45;
      markers.push({
        time: deepestTrough.time as Time,
        position: 'belowBar',
        color: '#10B981',
        shape: 'arrowUp',
        text: nearRightEdge ? '' : isVi ? 'Chiết khấu sâu' : 'Deep Discount',
      });
    }
    spotSeries.setMarkers(markers);

    const rangeKey = activeRange;
    if (lastFittedRangeKeyRef.current !== rangeKey) {
      chart.priceScale('right').applyOptions({mode:archive ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal});
      chart.timeScale().fitContent();
      lastFittedRangeKeyRef.current = rangeKey;
    }
  }, [processedData, showDcaLayer, showTmmLayer, showRealizedLayer, show200wLayer, isVi, activeRange, archive]);

  const latest = processedData[processedData.length - 1];
  const exportPng = () => {
    setExportError(false);
    try {
      const shot = chartRef.current?.takeScreenshot();
      if (!shot || !shot.width || !shot.height || !latest) throw new Error('No chart');
      const canvas = document.createElement('canvas');
      canvas.width=shot.width;
      canvas.height=shot.height+84;
      const ctx=canvas.getContext('2d');
      if(!ctx) throw new Error('Canvas unavailable');
      ctx.fillStyle=isDark?'#0f172a':'#fff';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(shot,0,79);
      ctx.fillStyle=isDark?'#f8fafc':'#0f172a';
      ctx.font='bold 15px system-ui';
      ctx.fillText('BTC QUANT · '+activeRange+' · '+latest.time+' UTC',12,21,canvas.width-24);
      ctx.font='12px system-ui';
      ctx.fillText(historySource ?? 'BTC daily closes',12,42,canvas.width-24);
      const layers = [
        [true,'Spot'], [showDcaLayer,'DCA'], [showRealizedLayer,'RP (USD)'],
        [showTmmLayer,'TMM (est.)'],[show200wLayer,'MA 200W (est.)'],
      ].filter(([visible])=>visible).map(([,name])=>name).join(' · ');
      ctx.fillText(layers,12,63,canvas.width-24);
      const download=document.createElement('a');
      download.href=canvas.toDataURL('image/png');
      download.download='btc-quant-'+latest.time+'-'+activeRange.toLowerCase().replace(/ /g,'-')+'.png';
      download.click();
    } catch {
      setExportError(true);
    }
  };
  const displayHud = (latest && hoverHud) ?? (latest
    ? {
        date: latest.time,
        price: latest.price,
        dcaFairValue: latest.dcaFairValue,
        trueMarketMean: latest.trueMarketMean,
        realizedPrice: latest.realizedPrice,
        floor200w: latest.floor200w,
        dcaDiscountPct: latest.dcaFairValue == null ? null : Number(
          (((latest.price - latest.dcaFairValue) / Math.max(1, latest.dcaFairValue)) * 100).toFixed(1)
        ),
        isBuyZone: latest.isBuyZone,
      }
    : null);

  return (
    <section
      aria-label={isVi ? 'Biểu đồ Định giá & Vùng Tích Sản' : 'Valuation & Accumulation Chart'}
      className="w-full h-full flex flex-col gap-3 min-inline-0"
    >
      <p className="text-xs text-[var(--text-secondary)]">
        {!points && <strong>{historySource ?? '—'} · {processedData.length} {isVi ? 'nến đến' : 'bars through'} {latest?.time ?? '—'}. </strong>}
        {isVi ? 'Giá đóng cửa ngày UTC, tách khỏi giá tức thời. DCA dùng tối đa 200 nến. 200W và TMM là ước tính. Realized Price chỉ hiện ngày có dữ liệu Coin Metrics.' :
          'Daily UTC closes, separate from the ticker. DCA uses up to 200 bars. Estimated 200W and TMM. Realized price requires same-day Coin Metrics data.'}
      </p>
      {/* Toolbar: Valuation Layers + Timeframe Range */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-1">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={isVi ? 'Lớp định giá' : 'Valuation layers'}>
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--text-muted)] mr-1">
            <Layers className="w-3.5 h-3.5 text-[var(--brand-accent)]" aria-hidden="true" />
            <span>{isVi ? 'Đường Định Giá:' : 'Layers:'}</span>
          </span>

          <button
            type="button"
            aria-pressed={showDcaLayer}
            onClick={() => setShowDcaLayer((v) => !v)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors inline-flex items-center gap-1.5 ${
              showDcaLayer
                ? 'bg-amber-500/12 border-amber-500/40 text-amber-600 dark:text-amber-300'
                : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-muted)] opacity-75 hover:opacity-100'
            }`}
          >
            <span className="w-2.5 border-t-2 border-dashed border-amber-500" aria-hidden="true" />
            <span>{isVi ? 'DCA Fair Value (200D)' : 'DCA Fair Value'}</span>
          </button>

          <button
            type="button"
            aria-pressed={showRealizedLayer}
            onClick={() => setShowRealizedLayer((v) => !v)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors inline-flex items-center gap-1.5 ${
              showRealizedLayer
                ? 'bg-cyan-500/12 border-cyan-500/40 text-cyan-600 dark:text-cyan-300'
                : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-muted)] opacity-75 hover:opacity-100'
            }`}
          >
            <span className="w-2.5 border-t-2 border-dotted border-cyan-500" aria-hidden="true" />
            <span>Realized Price</span>
          </button>

          <button
            type="button"
            aria-pressed={show200wLayer}
            onClick={() => setShow200wLayer((v) => !v)}
            className={`min-h-[28px] px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors inline-flex items-center gap-1.5 ${
              show200wLayer
                ? 'bg-emerald-500/12 border-emerald-500/40 text-emerald-600 dark:text-emerald-300'
                : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-muted)] opacity-75 hover:opacity-100'
            }`}
          >
            <span className="w-2.5 border-t-2 border-emerald-500" aria-hidden="true" />
            <span>{isVi ? 'Hỗ trợ 200W MA' : '200W MA Support'}</span>
          </button>

          <button
            type="button"
            aria-pressed={showTmmLayer}
            onClick={() => setShowTmmLayer((v) => !v)}
            className={`min-h-[28px] px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors inline-flex items-center gap-1.5 ${
              showTmmLayer
                ? 'bg-pink-500/12 border-pink-500/40 text-pink-600 dark:text-pink-300'
                : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-muted)] opacity-75 hover:opacity-100'
            }`}
          >
            <span className="w-2.5 border-t-2 border-dashed border-pink-500" aria-hidden="true" />
            <span>{isVi ? 'TMM (ước tính)' : 'Est. TMM'}</span>
          </button>
        </div>

        <div
          className="inline-flex flex-wrap items-center gap-1 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-0.5 rounded-xl"
          role="group"
          aria-label={isVi ? 'Khung thời gian' : 'Time range'}
        >
          {ranges.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={activeRange === r}
              onClick={() => setActiveRange(r)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold font-mono transition-colors ${
                activeRange === r
                  ? 'bg-[var(--brand-accent)] text-white shadow-sm'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {r}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
        <button type="button" disabled={!latest} onClick={exportPng}
          className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-card)] px-3 py-2 font-semibold text-[var(--text-primary)] disabled:opacity-50">
          <Download className="h-4 w-4" aria-hidden="true" /> {isVi?'Xuất PNG':'Export PNG'}
        </button>
        {exportError && <span role="status">{isVi?'Không xuất được ảnh.':'Could not export image.'}</span>}
        {archive && <span>{isVi?'Kho lịch sử · Log · Modern Era từ 01/01/2018':'Archive · Log · Modern Era from 2018-01-01'}</span>}
        {latest && showRealizedLayer && <span data-testid="realized-series-coverage">
          RP · {processedData.filter(row=>row.realizedPrice!=null).length}/{processedData.length} {isVi?'ngày có dữ liệu':'days observed'}
        </span>}
        {quoteUnit && <span>{isVi?'Giá và DCA bằng USDT · RP và TMM bằng USD':'Spot and DCA in USDT · RP and TMM in USD'}</span>}
      </div>
      {/* Last closed day or historical crosshair selection. */}
      {displayHud && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] min-inline-0">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="font-mono font-semibold text-[var(--text-muted)]">{displayHud.date}</span>
            <span className="font-bold text-[var(--text-primary)]">
              <span data-testid="overview-daily-close-label">{isVi ? "Đóng 1D" : "1D close"} UTC</span>{' '}
              <span className="font-mono text-[var(--brand-accent)]">
                {displayHud.price.toLocaleString('en-US')}{archive && displayHud.date < '2018' ? (displayHud.date < '2017' ? ' USD' : '') : quoteUnit}
              </span>
            </span>
            {(!canonical || hoverHud) && showDcaLayer && (
              <span className="font-semibold text-[var(--text-secondary)]">
                DCA 200D:{' '}
                <span className="font-mono text-amber-500">
                  {displayHud.dcaFairValue == null ? '—' : displayHud.dcaFairValue.toLocaleString('en-US') + (archive && displayHud.date < '2018' ? (displayHud.date < '2017' ? ' USD' : '') : quoteUnit)}
                </span>
              </span>
            )}
            {(!canonical || hoverHud) && showRealizedLayer && (
              <span className="font-semibold text-[var(--text-secondary)]">
                Realized:{' '}
                <span className="font-mono text-cyan-500">
                  {displayHud.realizedPrice != null ? "$" + displayHud.realizedPrice.toLocaleString("en-US") : "—"}
                </span>
              </span>
            )}
            {(!canonical || hoverHud) && show200wLayer && (
              <span className="font-semibold text-[var(--text-secondary)]">
                200W MA:{' '}
                <span className="font-mono text-emerald-500 tabular-nums">
                  ${displayHud.floor200w.toLocaleString('en-US')}
                </span>
              </span>
            )}
            {(!canonical || hoverHud) && showTmmLayer && (
              <span className="font-semibold text-[var(--text-secondary)]">
                {isVi ? 'TMM (ước tính):' : 'Est. TMM:'}{' '}
                <span className="font-mono text-pink-500 tabular-nums">
                  {displayHud.trueMarketMean != null ? "$" + displayHud.trueMarketMean.toLocaleString("en-US") : "—"}
                </span>
              </span>
            )}
          </div>

          <span
            className={`px-2 py-0.5 rounded-md font-bold font-mono ${
              displayHud.isBuyZone
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/30'
                : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)]'
            }`}
          >
            {displayHud.dcaDiscountPct == null ? '—' : displayHud.dcaDiscountPct <= 0
              ? `${displayHud.dcaDiscountPct}% vs DCA`
              : `+${displayHud.dcaDiscountPct}% vs DCA`}
          </span>
        </div>
      )}

      {/* Main TradingView Canvas */}
      <div className="relative flex-1 min-h-[280px] sm:min-h-[320px] w-full rounded-xl overflow-hidden bg-[var(--bg-surface)] border border-[var(--border-subtle)]/70">
        <div
          ref={containerRef}
          className="w-full h-full min-h-[280px] sm:min-h-[320px]"
          data-testid="tv-accumulation-canvas"
        />
      </div>

      {canonical ? <CanonicalLevels vi={isVi} /> : (
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-[var(--text-muted)]">
        <span>
          {(() => {
            if (!latest) {
              return isVi ? 'Chưa có chuỗi giá ngày hợp lệ.' : 'No usable daily history.';
            }
            const levels = [
              { label: '200D DCA', val: latest.dcaFairValue },
              { label: '200W MA', val: latest.floor200w },
              {
                label: isVi ? 'TMM ước tính' : 'Est. TMM',
                val: latest.trueMarketMean,
              },
              { label: 'Realized Price', val: latest.realizedPrice },
            ].filter((l): l is {label: string; val:number} => l.val !== null).sort((a, b) => b.val - a.val);
            const chain = levels
              .map((l) => `${l.label} (${(l.val / 1000).toFixed(1)}k)`)
              .join(' → ');
            return isVi
              ? `Mốc tham khảo: ${chain}.`
              : `Indicative levels: ${chain}.`;
          })()}
        </span>
        <span className="font-mono tabular-nums">
          {processedData.length} {isVi ? 'phiên ngày' : 'daily sessions'}
        </span>
      </div>)}
    </section>
  );
};
