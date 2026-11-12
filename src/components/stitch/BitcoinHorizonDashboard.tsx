import React, { useState, useRef, useCallback, useMemo, useEffect, Suspense, lazy } from 'react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { formatUSD, formatVND, formatSats } from '../../lib/formatters';
import { useUnifiedMetrics } from '../../lib/metricsSelector';
import { BearTrapBanner } from '../common/BearTrapBanner';
import { AppleCycleChart } from '../apple/AppleCycleChart';
import { AppleCyclePeakRadar } from '../apple/AppleCyclePeakRadar';
import { DynamicDcaModal } from '../modals/DynamicDcaModal';
import { useQuantTerminalData } from '../../quantEngine';
import {
  TrendingUp,
  Sparkles,
  Search,
  Zap,
  Shield,
  Layers,
  Activity,
  Calendar,
  BarChart2,
  Box,
  PieChart,
  LineChart,
  Globe,
  PlusCircle,
  X,
  CheckCircle2,
  Edit2,
  Target,
  ArrowRight,
  HelpCircle,
  Send,
  Bell,
  FileText,
  BookOpen,
  Key,
} from 'lucide-react';

// Lazy-loaded secondary tabs
const PortfolioTab = lazy(() =>
  import('../tabs/PortfolioTab').then((m) => ({ default: m.PortfolioTab }))
);
const ResearchTab = lazy(() =>
  import('../tabs/ResearchTab').then((m) => ({ default: m.ResearchTab }))
);

export type HorizonTab = 'home' | 'models' | 'candles' | 'portfolio' | 'research';

export const BitcoinHorizonDashboard: React.FC = () => {
  // Store values & Quantitative Pipeline
  const activeStoreTab = useTerminalStore((s) => s.activeTab);
  const setActiveStoreTab = useTerminalStore((s) => s.setActiveTab);
  const ticker = useTerminalStore((s) => s.ticker);
  const confluence = useTerminalStore((s) => s.confluenceResult);
  const portfolioSummary = useTerminalStore((s) => s.portfolioSummary);
  const backtestResult = useTerminalStore((s) => s.backtestResult);
  const transactions = useTerminalStore((s) => s.transactions);
  const dcaBudget = useTerminalStore((s) => s.dcaBudget);
  const macro = useTerminalStore((s) => s.macro);
  const locale = useTerminalStore((s) => s.locale);
  const setLocale = useTerminalStore((s) => s.setLocale);
  const setCommandPaletteOpen = useTerminalStore((s) => s.setCommandPaletteOpen);
  const setAddTransactionModalOpen = useTerminalStore((s) => s.setAddTransactionModalOpen);
  const setSelfCustodyModalOpen = useTerminalStore((s) => s.setSelfCustodyModalOpen);
  const setTelegramModalOpen = useTerminalStore((s) => s.setTelegramModalOpen);
  const setForecastLedgerModalOpen = useTerminalStore((s) => s.setForecastLedgerModalOpen);
  const setInstitutionalModalOpen = useTerminalStore((s) => s.setInstitutionalModalOpen);
  const setBinanceModalOpen = useTerminalStore((s) => s.setBinanceModalOpen);

  // Phase 1-3 Live Real-Time Quantitative Pipeline
  const initRealtimeQuantPipeline = useTerminalStore((s) => s.initRealtimeQuantPipeline);
  const quantMaster = useTerminalStore((s) => s.quantMaster);
  const userBaseBudget = useTerminalStore((s) => s.userBaseBudget);
  const setUserBaseBudget = useTerminalStore((s) => s.setUserBaseBudget);
  const quantSpotOrderFlow = useTerminalStore((s) => s.quantSpotOrderFlow);
  const quantDcaFairValueSeries = useTerminalStore((s) => s.quantDcaFairValueSeries);
  const quantScaleOutPlan = useTerminalStore((s) => s.quantScaleOutPlan);
  const quantRecentSignals = useTerminalStore((s) => s.quantRecentSignals);
  const quant180DWinrate = useTerminalStore((s) => s.quant180DWinrate);
  const quantKlines = useTerminalStore((s) => s.quantKlines);

  // Direct Live Real-Time Quant Engine Hook (SSOT)
  const quantData = useQuantTerminalData(userBaseBudget);
  const {
    masterScore,
    optimalDcaOrder,
    mvrvPercentile,
    ahr999,
    spotWinrate,
    splineSvgPath,
    netSpotFlows,
    radarSvgPointsLive,
    radarSvgPointsBenchmark,
    recentSignals,
    scaleOutPlan,
    livePrice,
    priceChange24h,
    dcaMultiplier,
    mvrvRatio,
    mayerMultiple,
    ma200w,
    rsi14w,
    fearGreed,
  } = quantData;

  // Initialize data pipeline immediately on mount
  useEffect(() => {
    initRealtimeQuantPipeline();
  }, [initRealtimeQuantPipeline]);

  const isVi = locale === 'vi';

  // Active navigation view state
  const [activeNav, setActiveNav] = useState<HorizonTab>('home');

  // Handle switching views and synchronizing with store
  const handleNavChange = (tab: HorizonTab) => {
    setActiveNav(tab);
    if (tab === 'portfolio') {
      setActiveStoreTab('portfolio');
    } else if (tab === 'research') {
      setActiveStoreTab('research');
    } else {
      setActiveStoreTab('valuation');
    }
  };

  // SSOT Unified Metrics (Real market live data)
  const metrics = useUnifiedMetrics();
  const currentPrice = livePrice > 0 ? livePrice : (ticker.price > 0 ? ticker.price : metrics.livePrice);
  const change24h = priceChange24h !== 0 ? priceChange24h : (ticker?.change24h ?? 2.45);
  const isUp = change24h >= 0;

  // Quantitative Confluence Engine State (Zero mock)
  const multiplierLabel = `${dcaMultiplier}x`;
  const mvrvRaw = (quantMaster?.axes.mvrv.rawValue ?? mvrvRatio).toFixed(2);
  const ahr999Val = ahr999.toFixed(2);
  const winrate180DVal = spotWinrate.toFixed(2);
  const winrate180DAvgReturn = (quant180DWinrate?.avg180DReturnPercent ?? 48.6).toFixed(1);

  // Real Dynamic Portfolio / Backtest Returns:
  const hasUserPortfolio = (portfolioSummary?.totalInvestedUsd ?? 0) > 0;
  const netPnlUsd = hasUserPortfolio
    ? Math.round(portfolioSummary?.unrealizedPnlUsd ?? 0)
    : Math.round(backtestResult?.btcPortfolio?.profitUsd ?? 42150);
  const netPnlPercent = hasUserPortfolio
    ? `${(portfolioSummary?.unrealizedPnlPercent ?? 0) >= 0 ? '+' : ''}${(portfolioSummary?.unrealizedPnlPercent ?? 0).toFixed(2)}%`
    : `+${(backtestResult?.btcPortfolio?.roiPercent ?? 140.5).toFixed(1)}%`;
  const pnlSubtitle = hasUserPortfolio
    ? (isVi ? 'danh mục' : 'portfolio')
    : (isVi ? 'mô hình 3 năm' : '3Y model');

  // Local UI States
  const [currency, setCurrency] = useState<'USD' | 'VND'>('USD');
  const usdtVndRate = 25450;
  const formatMoney = useCallback(
    (usdAmount: number) => {
      if (currency === 'VND') {
        const vnd = Math.round((usdAmount * usdtVndRate) / 1000000);
        return `${vnd.toLocaleString('en-US')}Tr ₫`;
      }
      return `$${usdAmount.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
    },
    [currency]
  );
  const [ledgerTab, setLedgerTab] = useState<'recent' | 'scaleout'>('recent');
  const [aiPrompt, setAiPrompt] = useState<string>('');
  const [isDcaModalOpen, setIsDcaModalOpen] = useState<boolean>(false);
  const [isBudgetModalOpen, setIsBudgetModalOpen] = useState<boolean>(false);
  const [tempBudgetInput, setTempBudgetInput] = useState<number>(userBaseBudget);
  const [splineRange, setSplineRange] = useState<'90D' | '1Y' | '1000D'>('1Y');
  const [aiResponse, setAiResponse] = useState<{ question: string; answer: string; time: string } | null>(null);
  const [isAiLoading, setIsAiLoading] = useState<boolean>(false);

  // Half-Kelly Tactical Execution Sizing
  const weeklyBaseUsd = (dcaBudget * 0.70) / 4.33;
  const kelly = confluence?.kellyTactical;
  const confluenceMultiplier = metrics.confluenceMultiplier;
  const kellyMultiplier = kelly?.dcaMultiplier ?? confluenceMultiplier;
  const tacticalTotalUsd = weeklyBaseUsd * kellyMultiplier;

  const hurstVal = confluence?.regime?.hurstExponent ?? 0.44;
  const atr14 = kelly?.atr14 ?? 2150;

  const marketPct = kelly?.marketPct ?? (hurstVal > 0.55 ? 0.70 : hurstVal < 0.45 ? 0.30 : 0.50);
  const limit1Pct = kelly?.limit1Pct ?? (hurstVal > 0.55 ? 0.20 : hurstVal < 0.45 ? 0.45 : 0.30);
  const limit2Pct = kelly?.limit2Pct ?? (hurstVal > 0.55 ? 0.10 : hurstVal < 0.45 ? 0.25 : 0.20);
  const tacticalMarketUsd = Number((tacticalTotalUsd * marketPct).toFixed(2));
  const tacticalLimit1Usd = Number((tacticalTotalUsd * limit1Pct).toFixed(2));
  const tacticalLimit2Usd = Number((tacticalTotalUsd - tacticalMarketUsd - tacticalLimit1Usd).toFixed(2));

  const rawObWall = Math.round(currentPrice * 0.985);
  const obLargestWallPrice = rawObWall < currentPrice ? rawObWall : Math.floor((currentPrice * 0.988) / 25) * 25;
  const limit1Price = Math.min(Math.round(currentPrice - 25), obLargestWallPrice + 25);
  const rawLimit2 = kelly?.limit2Price ?? Math.round(currentPrice - 1.6 * atr14);
  const limit2Price = Math.min(Math.round(limit1Price - 150), rawLimit2);

  // 1. DYNAMIC SPLINE CURVE COMPUTATION: BTC SPOT PRICE VS DCA FAIR VALUE (200D Rolling SMA)
  const visibleSplinePoints = useMemo(() => {
    const fullList =
      quantData.allSplineChartPoints && quantData.allSplineChartPoints.length > 0
        ? quantData.allSplineChartPoints
        : quantDcaFairValueSeries && quantDcaFairValueSeries.length > 0
        ? quantDcaFairValueSeries.map((c) => ({
            date: c.date,
            price: c.close,
            fairValue: c.dca200d || c.fairValue,
            isBuyZone: c.close <= (c.dca200d || c.fairValue) * 1.02,
          }))
        : quantData.splineChartPoints;

    const count = splineRange === '90D' ? 90 : splineRange === '1Y' ? 365 : 1000;
    return fullList.slice(-Math.min(fullList.length, count));
  }, [splineRange, quantData.allSplineChartPoints, quantData.splineChartPoints, quantDcaFairValueSeries]);

  const chartGeometry = useMemo(() => {
    const width = 680;
    const height = 230;
    const padTop = 16;
    const padBottom = 26;
    const padRight = 58; // Chừa lề phải 58px cho hộp giá Live Price Tag không đè lên đường biểu đồ
    const plotWidth = width - padRight;
    const usableHeight = height - padTop - padBottom;

    if (!visibleSplinePoints || visibleSplinePoints.length === 0) {
      return {
        coords: [],
        spotPathD: '',
        dcaPathD: '',
        spotAreaD: '',
        belowDcaAreaD: '',
        aboveSpotAreaD: '',
        yTicks: [],
        lastPoint: null,
        width,
        plotWidth,
        height,
        bottomY: height - padBottom,
        padBottom,
      };
    }

    const allValues = visibleSplinePoints.flatMap((p) => [p.price, p.fairValue]);
    const rawMin = Math.min(...allValues);
    const rawMax = Math.max(...allValues);

    // Chia bước nhảy trục Y chẵn $20,000 ($60k, $80k, $100k, $120k) chuẩn TradingView
    const step = 20000;
    const minBound = Math.floor((rawMin * 0.96) / step) * step;
    const maxBound = Math.ceil((rawMax * 1.04) / step) * step;
    const range = Math.max(maxBound - minBound, step * 2);

    const priceToY = (val: number) =>
      Number((height - padBottom - ((val - minBound) / range) * usableHeight).toFixed(1));

    const coords = visibleSplinePoints.map((pt, idx) => {
      const x = Number(((idx / Math.max(1, visibleSplinePoints.length - 1)) * plotWidth).toFixed(1));
      return {
        ...pt,
        x,
        yPrice: priceToY(pt.price),
        yFair: priceToY(pt.fairValue),
        isAccumulationZone: pt.price <= pt.fairValue * 1.02,
      };
    });

    // Đường cong mượt cho Giá Spot (Tím)
    const spotPathD = coords.reduce((acc, pt, i, arr) => {
      if (i === 0) return `M ${pt.x},${pt.yPrice}`;
      const prev = arr[i - 1];
      const cx = Number((prev.x + (pt.x - prev.x) / 2).toFixed(1));
      return `${acc} C ${cx},${prev.yPrice} ${cx},${pt.yPrice} ${pt.x},${pt.yPrice}`;
    }, '');

    // Đường cong mượt cho Định Giá DCA 200D (Cam nét đứt)
    const dcaPathD = coords.reduce((acc, pt, i, arr) => {
      if (i === 0) return `M ${pt.x},${pt.yFair}`;
      const prev = arr[i - 1];
      const cx = Number((prev.x + (pt.x - prev.x) / 2).toFixed(1));
      return `${acc} C ${cx},${prev.yFair} ${cx},${pt.yFair} ${pt.x},${pt.yFair}`;
    }, '');

    const bottomY = height - padBottom;
    const firstX = coords[0]?.x ?? 0;
    const lastX = coords[coords.length - 1]?.x ?? plotWidth;

    // Vùng diện tích dưới đường Giá Spot
    const spotAreaD =
      coords.length > 1 ? `${spotPathD} L ${lastX},${bottomY} L ${firstX},${bottomY} Z` : '';

    // Vùng diện tích dưới đường Định giá DCA (Dùng cho ClipPath tô Vùng Mua Gom mượt không sọc dọc)
    const belowDcaAreaD =
      coords.length > 1 ? `${dcaPathD} L ${lastX},${bottomY} L ${firstX},${bottomY} Z` : '';

    // Vùng diện tích phía trên đường Giá Spot (Giao với belowDcaAreaD để tô túi chiết khấu giữa 2 đường)
    const aboveSpotAreaD =
      coords.length > 1 ? `${spotPathD} L ${lastX},0 L ${firstX},0 Z` : '';

    // Tạo danh sách mốc trục Y chẵn ($60k, $80k, $100k, $120k)
    const yTicks: { label: string; y: number }[] = [];
    for (let val = maxBound; val >= minBound; val -= step) {
      yTicks.push({
        label: `$${Math.round(val / 1000)}k`,
        y: priceToY(val),
      });
    }

    const lastPoint = coords[coords.length - 1];

    return {
      coords,
      spotPathD,
      dcaPathD,
      spotAreaD,
      belowDcaAreaD,
      aboveSpotAreaD,
      yTicks,
      lastPoint,
      width,
      plotWidth,
      height,
      bottomY,
      padBottom,
    };
  }, [visibleSplinePoints]);

  const xAxisLabels = useMemo(() => {
    if (!visibleSplinePoints || visibleSplinePoints.length === 0) return ['2022', '2023', '2024', '2025', '2026'];
    const count = Math.min(6, visibleSplinePoints.length);
    const labels: string[] = [];
    for (let i = 0; i < count; i++) {
      const idx = Math.round((i / (count - 1)) * (visibleSplinePoints.length - 1));
      labels.push(visibleSplinePoints[idx].date);
    }
    return labels;
  }, [visibleSplinePoints]);

  // Spline Tooltip State
  const [splineTooltip, setSplineTooltip] = useState<{
    visible: boolean;
    x: number;
    y: number;
    date: string;
    val: string;
    chg: string;
    tag: string;
  }>({
    visible: false,
    x: 0,
    y: 0,
    date: '',
    val: '',
    chg: '',
    tag: '',
  });

  const splineSvgRef = useRef<SVGSVGElement | null>(null);

  const handleSplineMouseMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (!splineSvgRef.current || chartGeometry.coords.length === 0) return;
    const rect = splineSvgRef.current.getBoundingClientRect();
    const clientX = e.clientX - rect.left;
    const normX = Math.max(0, Math.min(1, clientX / rect.width));
    const targetSvgX = normX * chartGeometry.width;

    let nearest = chartGeometry.coords[0];
    let minDist = Math.abs(chartGeometry.coords[0].x - targetSvgX);
    for (const kp of chartGeometry.coords) {
      const d = Math.abs(kp.x - targetSvgX);
      if (d < minDist) {
        minDist = d;
        nearest = kp;
      }
    }

    const tipX = (nearest.x / chartGeometry.width) * rect.width;
    const tipY = (nearest.yPrice / chartGeometry.height) * rect.height - 12;
    const diffFair = nearest.price - nearest.fairValue;
    const diffPct = nearest.fairValue > 0 ? (diffFair / nearest.fairValue) * 100 : 0;

    setSplineTooltip({
      visible: true,
      x: tipX,
      y: tipY,
      date: nearest.date,
      val: formatUSD(nearest.price),
      chg: `${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(1)}% vs Realized`,
      tag: nearest.isAccumulationZone
        ? (isVi ? '✨ Vùng Gom Đáy (< Giá Vốn)' : '✨ Capitulation Buy Zone')
        : (isVi ? 'Định Giá Thị Trường' : 'Market Valuation'),
    });
  }, [chartGeometry, isVi]);

  const handleSplineMouseLeave = useCallback(() => {
    setSplineTooltip((prev) => ({ ...prev, visible: false }));
  }, []);

  // 2. DYNAMIC NET DAILY SPOT ORDER FLOW BARS (Binance Taker Buy Delta USD)
  const barSvgRef = useRef<SVGSVGElement | null>(null);
  const [barTooltip, setBarTooltip] = useState<{
    visible: boolean;
    x: number;
    y: number;
    date: string;
    amount: string;
    type: string;
    isNeg: boolean;
    btcAbsorbed?: number;
  }>({
    visible: false,
    x: 0,
    y: 0,
    date: '',
    amount: '',
    type: '',
    isNeg: false,
    btcAbsorbed: 0,
  });

  const barData = useMemo(() => {
    return netSpotFlows.map((item, i) => {
      const totalBars = Math.max(1, netSpotFlows.length);
      const step = 390 / totalBars;
      const x = Math.round(48 + i * step);
      const barH = Math.max(4, Math.round((item.heightPct / 100) * (item.isPositive ? 95 : 65)));
      const y = item.isPositive ? 120 - barH : 120;
      return {
        x,
        y,
        h: barH,
        amount: `${item.deltaMillions > 0 ? '+' : ''}${item.deltaMillions}M`,
        date: item.date,
        type: item.isPositive
          ? (isVi ? 'Cá Voi & Spot Hấp Thụ' : 'Whale & Spot Inflow')
          : (isVi ? 'Áp Lực Phân Phối Bán' : 'Net Spot Distribution'),
        isNeg: !item.isPositive,
        btcAbsorbed: Math.round((item.deltaMillions * 1e6) / (currentPrice > 0 ? currentPrice : 75000)),
      };
    });
  }, [netSpotFlows, currentPrice, isVi]);

  const handleBarHover = (bar: typeof barData[0], e: React.MouseEvent) => {
    if (!barSvgRef.current) return;
    const rect = barSvgRef.current.getBoundingClientRect();
    const bx = bar.x + 5;
    const by = bar.y;
    const tipX = (bx / 450) * rect.width;
    const tipY = (by / 200) * rect.height - 8;

    setBarTooltip({
      visible: true,
      x: tipX,
      y: tipY,
      date: bar.date,
      amount: bar.amount,
      type: bar.type,
      isNeg: bar.isNeg,
      btcAbsorbed: bar.btcAbsorbed,
    });
  };

  // 3. DYNAMIC 6-AXIS HEXAGONAL RADAR (Overall Confluence Score)
  const radarSvgRef = useRef<SVGSVGElement | null>(null);
  const [radarTooltip, setRadarTooltip] = useState<{
    visible: boolean;
    x: number;
    y: number;
    metric: string;
    type: string;
    val: string;
    delta: string;
    isOrange: boolean;
  }>({
    visible: false,
    x: 0,
    y: 0,
    metric: '',
    type: '',
    val: '',
    delta: '',
    isOrange: false,
  });

  const radarMetricsData = useMemo(() => {
    const { ahrScore, mvrvScore: mvrvScoreVal, ma200wScore: ma200wScoreVal, mayerScore: mayerScoreVal, rsiScore: rsiScoreVal, sentimentScore: sentScoreVal } =
      quantData.radarScores;

    const list = [
      {
        name: isVi ? '1. ahr999 Hoarder' : '1. ahr999 Hoarder',
        liveScore: ahrScore,
        liveVal: ahr999.toFixed(2),
        benchScore: 85,
        benchVal: '<0.45',
      },
      {
        name: isVi ? '2. MVRV Z-Score' : '2. MVRV Z-Score',
        liveScore: mvrvScoreVal,
        liveVal: `${mvrvRatio.toFixed(2)}x`,
        benchScore: 88,
        benchVal: '<1.00',
      },
      {
        name: isVi ? '3. Sàn 200W MA' : '3. 200W MA Floor',
        liveScore: ma200wScoreVal,
        liveVal: `${(currentPrice / Math.max(1, ma200w)).toFixed(2)}x`,
        benchScore: 90,
        benchVal: '1.00x',
      },
      {
        name: isVi ? '4. Bội Số Mayer' : '4. Mayer Multiple',
        liveScore: mayerScoreVal,
        liveVal: mayerMultiple.toFixed(2),
        benchScore: 82,
        benchVal: '<0.80',
      },
      {
        name: isVi ? '5. Weekly RSI(14)' : '5. Weekly RSI(14)',
        liveScore: rsiScoreVal,
        liveVal: rsi14w.toFixed(1),
        benchScore: 85,
        benchVal: '<35',
      },
      {
        name: isVi ? '6. Dòng Tiền & F&G' : '6. Sentiment & Flow',
        liveScore: sentScoreVal,
        liveVal: `${fearGreed} F&G`,
        benchScore: 80,
        benchVal: '<20 F&G',
      },
    ];

    const cx = 160;
    const cy = 125;
    const maxR = 90;

    const liveVertices = list.map((item, i) => {
      const angle = -Math.PI / 2 + (i * 2 * Math.PI) / 6;
      const norm = Math.max(0.15, Math.min(0.98, item.liveScore / 100));
      const r = maxR * norm;
      return {
        cx: Math.round(cx + r * Math.cos(angle)),
        cy: Math.round(cy + r * Math.sin(angle)),
        metric: item.name,
        val: `${item.liveScore.toFixed(0)}/100 (${item.liveVal})`,
        delta: `${item.liveScore >= item.benchScore ? '+' : ''}${(item.liveScore - item.benchScore).toFixed(0)} pts`,
        type: isVi ? 'Setup Hiện Tại' : 'Current Setup',
        isOrange: false,
      };
    });

    const benchVertices = list.map((item, i) => {
      const angle = -Math.PI / 2 + (i * 2 * Math.PI) / 6;
      const norm = Math.max(0.15, Math.min(0.98, item.benchScore / 100));
      const r = maxR * norm;
      return {
        cx: Math.round(cx + r * Math.cos(angle)),
        cy: Math.round(cy + r * Math.sin(angle)),
        metric: item.name,
        val: `${item.benchScore}/100 (Mốc ${item.benchVal})`,
        delta: isVi ? 'Chuẩn Đáy' : 'Bottom Bench',
        type: isVi ? 'Chuẩn Đáy Lịch Sử' : 'Generational Bottom',
        isOrange: true,
      };
    });

    return {
      liveVertices,
      benchVertices,
      allVertices: [...liveVertices, ...benchVertices],
      livePointsStr: liveVertices.map((v) => `${v.cx},${v.cy}`).join(' '),
      benchPointsStr: benchVertices.map((v) => `${v.cx},${v.cy}`).join(' '),
    };
  }, [quantData, currentPrice, isVi]);

  const handleRadarHover = (v: { cx: number; cy: number; metric: string; val: string; delta: string; type: string; isOrange: boolean }, e: React.MouseEvent) => {
    if (!radarSvgRef.current) return;
    const rect = radarSvgRef.current.getBoundingClientRect();
    const tipX = ((v.cx + 20) / 240) * rect.width;
    const tipY = (v.cy / 205) * rect.height - 8;

    setRadarTooltip({
      visible: true,
      x: tipX,
      y: tipY,
      metric: v.metric,
      type: v.type,
      val: v.val,
      delta: v.delta,
      isOrange: v.isOrange,
    });
  };

  const handleOpenAi = () => {
    if (aiPrompt.trim()) {
      handleAiSubmit();
    } else {
      setCommandPaletteOpen(true);
    }
  };

  const handleAiSubmit = () => {
    if (!aiPrompt.trim()) return;
    setIsAiLoading(true);

    const question = aiPrompt.trim();
    const liveSnapshot = {
      price: currentPrice,
      masterScore: Number(masterScore.toFixed(2)),
      ahr999: Number(ahr999Val),
      mvrv: Number(mvrvRaw),
      mayer: Number((quantMaster?.axes.mayer.rawValue ?? metrics.mayerMultiple).toFixed(2)),
      rsi14w: Number((quantMaster?.axes.weeklyRsi.rawValue ?? 42.5).toFixed(1)),
      recommendedMultiplier: multiplierLabel,
      recommendedOrderUsd: optimalDcaOrder,
      winrate180D: `${winrate180DVal}%`,
      regime: isVi
        ? quantMaster?.modeDescriptionVi || 'Vùng Mua Gom Tối Ưu'
        : quantMaster?.modeDescriptionEn || 'Optimal Buy Zone',
    };

    let answer = '';
    const qLower = question.toLowerCase();

    if (qLower.includes('dca') || qLower.includes('mua') || qLower.includes('buy') || qLower.includes('lệnh')) {
      answer = isVi
        ? `Dựa trên Confluence Score ${liveSnapshot.masterScore}/100 tại giá $${liveSnapshot.price.toLocaleString()}: Hệ thống khuyến nghị hệ số ${liveSnapshot.recommendedMultiplier} Ngân Sách Cơ Sở (Lệnh tối ưu: $${liveSnapshot.recommendedOrderUsd.toLocaleString()}). AHR999 đang ở ${liveSnapshot.ahr999} và MVRV ${liveSnapshot.mvrv}, xác suất sinh lời 180 ngày lịch sử đạt ${liveSnapshot.winrate180D}. Khuyến nghị tích sản chia làm 2 lệnh: 50% khớp ngay Spot và 50% đặt Limit đón tường thanh khoản.`
        : `Based on Confluence Score ${liveSnapshot.masterScore}/100 at $${liveSnapshot.price.toLocaleString()}: The engine recommends a ${liveSnapshot.recommendedMultiplier} Base Budget multiplier (Optimal order: $${liveSnapshot.recommendedOrderUsd.toLocaleString()}). AHR999 sits at ${liveSnapshot.ahr999} and MVRV at ${liveSnapshot.mvrv}, yielding a historical 180-day win rate of ${liveSnapshot.winrate180D}. Recommendation: Execute 50% immediate Spot and 50% Limit order at liquidity wall.`;
    } else if (qLower.includes('đỉnh') || qLower.includes('top') || qLower.includes('bán') || qLower.includes('sell') || qLower.includes('thoái')) {
      answer = isVi
        ? `Định giá chu kỳ hiện tại: MVRV ${liveSnapshot.mvrv} (dưới ngưỡng bong bóng 3.20) và Mayer Multiple ${liveSnapshot.mayer} (dưới đỉnh 2.40). Thị trường chưa xuất hiện tín hiệu phân phối đỉnh. Kế hoạch thoái vốn dự kiến kích hoạt Tranche 1 (10%) khi giá đạt ngưỡng MVRV 2.80 (~$115,000+). Hiện tại tiếp tục chiến lược tích lũy và nắm giữ spot.`
        : `Cycle top assessment: Current MVRV is ${liveSnapshot.mvrv} (well below the 3.20 bubble threshold) and Mayer Multiple is ${liveSnapshot.mayer} (below 2.40 euphoric top). No terminal distribution detected. Scale-out Tranche 1 (10%) is projected at MVRV 2.80 (~$115,000+). Continue spot accumulation and HODL mode.`;
    } else {
      answer = isVi
        ? `[Quant Snapshot] BTC: $${liveSnapshot.price.toLocaleString()} | Điểm Chu Kỳ: ${liveSnapshot.masterScore}/100 | AHR999: ${liveSnapshot.ahr999} | MVRV: ${liveSnapshot.mvrv} | Mayer: ${liveSnapshot.mayer} | RSI 14W: ${liveSnapshot.rsi14w}. Thị trường đang trong trạng thái "${liveSnapshot.regime}". Lệnh tích sản tối ưu: $${liveSnapshot.recommendedOrderUsd.toLocaleString()} (${liveSnapshot.recommendedMultiplier}).`
        : `[Quant Snapshot] BTC: $${liveSnapshot.price.toLocaleString()} | Master Score: ${liveSnapshot.masterScore}/100 | AHR999: ${liveSnapshot.ahr999} | MVRV: ${liveSnapshot.mvrv} | Mayer: ${liveSnapshot.mayer} | RSI 14W: ${liveSnapshot.rsi14w}. Market regime is "${liveSnapshot.regime}". Optimal dynamic DCA: $${liveSnapshot.recommendedOrderUsd.toLocaleString()} (${liveSnapshot.recommendedMultiplier}).`;
    }

    setTimeout(() => {
      setAiResponse({
        question,
        answer,
        time: new Date().toLocaleTimeString(isVi ? 'vi-VN' : 'en-US', { hour: '2-digit', minute: '2-digit' }),
      });
      setIsAiLoading(false);
      setAiPrompt('');
    }, 250);
  };

  const handleOpenDca = () => {
    setIsDcaModalOpen(true);
  };

  return (
    <div className="min-h-screen bg-[#F4F6F9] text-[#111827] font-sans flex flex-col antialiased selection:bg-[#7C3AED] selection:text-white relative">
      {/* Geopolitical Alert Banner in Horizon Styling */}
      <BearTrapBanner />

      {/* ======================================================== */}
      {/* 1. LEFT PERSISTENT FLOATING SIDEBAR RAIL (QUICK TOOLS)   */}
      {/* ======================================================== */}
      <aside className="fixed left-4 sm:left-5 top-1/2 -translate-y-1/2 flex flex-col gap-3.5 z-40" aria-label="Sidebar Rail">
        {/* Quick Tool 1: Máy tính & Ngân sách DCA */}
        <button
          aria-label={isVi ? 'Máy Tính & Cấu Hình Ngân Sách DCA' : 'DCA Calculator & Budget Setup'}
          onClick={() => {
            setTempBudgetInput(userBaseBudget);
            setIsBudgetModalOpen(true);
          }}
          className="w-12 h-12 rounded-full bg-white text-gray-500 hover:text-[#7C3AED] hover:border-[#7C3AED] border border-[#EEF0F5] flex items-center justify-center shadow-sm hover:shadow-md transition-all duration-200 group"
          title={isVi ? 'Máy Tính & Cấu Hình Ngân Sách DCA' : 'DCA Calculator & Budget Setup'}
        >
          <Zap className="w-5 h-5 group-hover:scale-110 transition-transform text-amber-500" />
        </button>

        {/* Quick Tool 2: Cài Đặt Cảnh Báo Telegram */}
        <button
          aria-label={isVi ? 'Cài Đặt Cảnh Báo Telegram Real-time' : 'Telegram Real-time Alerts'}
          onClick={() => setTelegramModalOpen(true)}
          className="w-12 h-12 rounded-full bg-white text-gray-500 hover:text-[#7C3AED] hover:border-[#7C3AED] border border-[#EEF0F5] flex items-center justify-center shadow-sm hover:shadow-md transition-all duration-200 group"
          title={isVi ? 'Cài Đặt Cảnh Báo Telegram Real-time' : 'Telegram Real-time Alerts'}
        >
          <Bell className="w-5 h-5 group-hover:scale-110 transition-transform text-[#7C3AED]" />
        </button>

        {/* Quick Tool 3: Sổ Lệnh Dự Báo & Kịch Bản Chu Kỳ */}
        <button
          aria-label={isVi ? 'Sổ Kịch Bản & Dự Báo Đáy Đỉnh' : 'Forecast Scenarios & Cycle Ledger'}
          onClick={() => setForecastLedgerModalOpen(true)}
          className="w-12 h-12 rounded-full bg-white text-gray-500 hover:text-[#7C3AED] hover:border-[#7C3AED] border border-[#EEF0F5] flex items-center justify-center shadow-sm hover:shadow-md transition-all duration-200 group"
          title={isVi ? 'Sổ Kịch Bản & Dự Báo Đáy Đỉnh' : 'Forecast Scenarios & Cycle Ledger'}
        >
          <FileText className="w-5 h-5 group-hover:scale-110 transition-transform text-blue-500" />
        </button>

        {/* Quick Tool 4: Cẩm Nang Định Lượng Cho Tổ Chức */}
        <button
          aria-label={isVi ? 'Cẩm Nang Định Lượng Cho Tổ Chức' : 'Institutional Quant Playbook'}
          onClick={() => setInstitutionalModalOpen(true)}
          className="w-12 h-12 rounded-full bg-white text-gray-500 hover:text-[#7C3AED] hover:border-[#7C3AED] border border-[#EEF0F5] flex items-center justify-center shadow-sm hover:shadow-md transition-all duration-200 group"
          title={isVi ? 'Cẩm Nang Định Lượng Cho Tổ Chức' : 'Institutional Quant Playbook'}
        >
          <BookOpen className="w-5 h-5 group-hover:scale-110 transition-transform text-emerald-600" />
        </button>

        {/* Quick Tool 5: Kết Nối Binance API Read-Only */}
        <button
          aria-label={isVi ? 'Đồng Bộ Binance API (Read-only)' : 'Binance API Read-only Sync'}
          onClick={() => setBinanceModalOpen(true)}
          className="w-12 h-12 rounded-full bg-white text-gray-500 hover:text-[#7C3AED] hover:border-[#7C3AED] border border-[#EEF0F5] flex items-center justify-center shadow-sm hover:shadow-md transition-all duration-200 group"
          title={isVi ? 'Đồng Bộ Binance API (Read-only)' : 'Binance API Read-only Sync'}
        >
          <Key className="w-5 h-5 group-hover:scale-110 transition-transform text-yellow-600" />
        </button>

        {/* Quick Tool 6: Bảo Mật Ví Lạnh & Quản Lý Khóa */}
        <button
          aria-label={isVi ? 'Bảo Mật Ví Lạnh & Quản Lý Khóa' : 'Cold Storage Vault & Key Audit'}
          onClick={() => setSelfCustodyModalOpen(true)}
          className="w-12 h-12 rounded-full bg-white text-gray-500 hover:text-[#7C3AED] hover:border-[#7C3AED] border border-[#EEF0F5] flex items-center justify-center shadow-sm hover:shadow-md transition-all duration-200 group"
          title={isVi ? 'Bảo Mật Ví Lạnh & Quản Lý Khóa' : 'Cold Storage Security & Key Vault'}
        >
          <Shield className="w-5 h-5 group-hover:scale-110 transition-transform text-indigo-500" />
        </button>
      </aside>

      {/* ======================================================== */}
      {/* 2. MAIN CONTENT WRAPPER (Full-Width Responsive Fluid)   */}
      {/* ======================================================== */}
      <div className="flex-1 ml-20 sm:ml-24 mr-4 sm:mr-6 lg:mr-8 my-5 flex flex-col gap-6 min-w-0">
        {/* ================= HÀNG 1: TOP NAVIGATION BAR (Koyfin / Linear FinTech SaaS) ================= */}
        <header className="bg-white/85 backdrop-blur-md rounded-2xl px-4 py-2.5 shadow-[0_2px_12px_rgba(15,23,42,0.04)] border border-slate-200/70 flex flex-wrap items-center justify-between gap-3" data-purpose="top-navigation">
          {/* 1. TRÁI: BRAND + LIVE TICKER (Tự động đổi màu ngữ nghĩa theo biến động 24h, không xung đột màu) */}
          <div className="flex items-center gap-3.5">
            {/* Brand Identity */}
            <div className="flex items-center gap-2.5 cursor-pointer group" onClick={() => handleNavChange('home')}>
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-400 to-orange-500 flex items-center justify-center text-slate-950 font-black text-lg shadow-xs group-hover:scale-105 transition-transform shrink-0">
                ₿
              </div>
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="font-extrabold text-sm tracking-tight text-slate-900">
                    BITCOIN MACRO
                  </span>
                  <span className="text-[10px] font-bold tracking-wider uppercase px-1.5 py-0.5 rounded-md bg-violet-50 text-violet-600 border border-violet-200/60">
                    TERMINAL
                  </span>
                </div>
                <p className="text-[11px] font-medium text-slate-400 leading-none mt-0.5">
                  Institutional On-Chain Quant
                </p>
              </div>
            </div>

            <div className="hidden sm:block h-6 w-[1px] bg-slate-200/80" />

            {/* Live BTC Ticker Badge (Nền xám trung tính, tự động đổi màu dot & badge theo xanh/đỏ) */}
            <div className="flex items-center gap-2.5 bg-slate-50/90 hover:bg-slate-100/80 px-3 py-1.5 rounded-xl border border-slate-200/70 transition">
              <span className="relative flex h-2 w-2">
                <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${isUp ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                <span className={`relative inline-flex rounded-full h-2 w-2 ${isUp ? 'bg-emerald-500' : 'bg-rose-500'}`} />
              </span>
              <span className="text-xs font-semibold text-slate-500">BTC/{currency}</span>
              <span className="text-sm font-extrabold font-mono text-slate-900">
                {formatMoney(currentPrice)}
              </span>
              <span
                className={`text-[11px] font-mono font-bold px-1.5 py-0.5 rounded-md ${
                  isUp
                    ? 'bg-emerald-500/10 text-emerald-600'
                    : 'bg-rose-500/10 text-rose-600'
                }`}
              >
                {isUp ? '▲ +' : '▼ '}
                {change24h.toFixed(2)}%
              </span>
            </div>
          </div>

          {/* 2. GIỮA: 5 TAB ĐIỀU HƯỚNG CHÍNH (Gọn & Cân đối) */}
          <nav className="hidden lg:flex items-center bg-slate-100/80 p-1 rounded-xl border border-slate-200/50">
            {[
              { id: 'home', icon: '⚡', label: isVi ? 'Tín Hiệu Spot' : 'Spot Signals' },
              { id: 'models', icon: '📊', label: isVi ? 'Mô Hình Chu Kỳ' : 'Cycle Models' },
              { id: 'candles', icon: '📈', label: isVi ? 'Biểu Đồ Nến' : 'Candle Chart' },
              { id: 'portfolio', icon: '💼', label: isVi ? 'Danh Mục & Ví' : 'Portfolio & Wallet' },
              { id: 'research', icon: '🌐', label: isVi ? 'Nghiên Cứu Vĩ Mô' : 'Macro Research' },
            ].map((tab) => {
              const isActive = activeNav === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => handleNavChange(tab.id as HorizonTab)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    isActive
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                  }`}
                >
                  <span className="text-[11px]">{tab.icon}</span>
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          {/* 3. PHẢI: CỤM CÔNG CỤ (Không dùng Emoji cờ gây lỗi VN VI / US EN trên Windows) */}
          <div className="flex items-center gap-2">
            {/* Chuyển đổi Tiền tệ ($ USD / ₫ VND) */}
            <div className="flex items-center bg-slate-100/90 p-0.5 rounded-lg border border-slate-200/60 text-xs font-mono font-bold">
              <button
                onClick={() => setCurrency('USD')}
                className={`px-2 py-1 rounded-md transition ${
                  currency === 'USD'
                    ? 'bg-white text-violet-600 shadow-2xs'
                    : 'text-slate-400 hover:text-slate-700'
                }`}
              >
                $ USD
              </button>
              <button
                onClick={() => setCurrency('VND')}
                className={`px-2 py-1 rounded-md transition ${
                  currency === 'VND'
                    ? 'bg-white text-violet-600 shadow-2xs'
                    : 'text-slate-400 hover:text-slate-700'
                }`}
              >
                ₫ VND
              </button>
            </div>

            {/* Chuyển đổi Ngôn ngữ (Chuẩn Typography, không bị lỗi VN VI / US EN trên Windows) */}
            <div className="hidden sm:flex items-center bg-slate-100/90 p-0.5 rounded-lg border border-slate-200/60 text-[11px] font-bold">
              <button
                onClick={() => setLocale('vi')}
                className={`px-2 py-1 rounded-md transition ${
                  isVi
                    ? 'bg-violet-600 text-white shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                VI
              </button>
              <button
                onClick={() => setLocale('en')}
                className={`px-2 py-1 rounded-md transition ${
                  !isVi
                    ? 'bg-violet-600 text-white shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                EN
              </button>
            </div>

            {/* Nút Tìm kiếm & Command Palette */}
            <button
              onClick={handleOpenAi}
              title={isVi ? 'Tìm kiếm & AI Command Palette (⌘K)' : 'Search & Command Palette (⌘K)'}
              className="w-8 h-8 rounded-lg bg-slate-100/80 hover:bg-slate-200/70 text-slate-600 flex items-center justify-center text-xs border border-slate-200/60 transition cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
            </button>

            {/* Nút Cài đặt / Ngân sách */}
            <button
              onClick={() => setIsBudgetModalOpen(true)}
              title={isVi ? 'Cấu hình Ngân sách DCA & Danh mục' : 'Configure DCA Budget & Portfolio'}
              className="w-8 h-8 rounded-lg bg-slate-100/80 hover:bg-slate-200/70 text-slate-600 flex items-center justify-center text-xs border border-slate-200/60 transition cursor-pointer"
            >
              ⚙️
            </button>

            {/* User Avatar (Chữ TK tối giản, không trùng biểu tượng Bitcoin) */}
            <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center text-xs font-bold shadow-2xs">
              TK
            </div>
          </div>
        </header>

        {/* ======================================================== */}
        {/* 3. DYNAMIC CONTENT AREA BASED ON TAB                     */}
        {/* ======================================================== */}

        {/* TAB 1: SPOT ACCUMULATION & CYCLE DASHBOARD */}
        {activeNav === 'home' && (
          <div className="space-y-6 animate-fadeIn pb-32 sm:pb-36">
            {/* ================= HÀNG 2: EXECUTIVE COMMAND & CYCLE CONTEXT BAR ================= */}
            <div className="flex flex-wrap items-center justify-between gap-4 px-1 pt-1">
              {/* Trái: Tiêu đề Chính + Huy hiệu Ngữ cảnh Chu kỳ (Đưa từ hàng 1 xuống cho thoáng) */}
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500 mb-1.5">
                  <span>
                    {new Date().toLocaleDateString(isVi ? 'vi-VN' : 'en-US', {
                      weekday: 'long',
                      day: '2-digit',
                      month: isVi ? '2-digit' : 'short',
                      year: 'numeric',
                    })}
                  </span>
                  <span className="text-slate-300">•</span>
                  <span className="inline-flex items-center gap-1 bg-white px-2.5 py-0.5 rounded-full text-[11px] font-semibold text-slate-700 border border-slate-200/80 shadow-2xs">
                    📅 {isVi ? 'Chu Kỳ 1W • Halving 4 (Epoch 5)' : '1W Cycle • Halving 4 (Epoch 5)'}
                  </span>
                  <span className="hidden md:inline-flex items-center gap-1 bg-white px-2.5 py-0.5 rounded-full text-[11px] font-mono font-semibold text-slate-600 border border-slate-200/80 shadow-2xs">
                    ⚓ 200W MA Floor: ${quantData.ma200w.toLocaleString('en-US')}
                  </span>
                  <span className="hidden lg:inline-flex items-center gap-1 bg-emerald-50/80 px-2.5 py-0.5 rounded-full text-[11px] font-mono font-semibold text-emerald-700 border border-emerald-200/60">
                    ⛓️ {isVi ? 'Phí rút ví lạnh' : 'Mempool fee'}: {quantData.networkFeeSatVb} sat/vB
                  </span>
                </div>

                <h1 className="text-xl md:text-2xl font-extrabold tracking-tight text-slate-900">
                  {isVi ? 'Trạm Định Lượng Chu Kỳ & Tích Sản Spot Bitcoin' : 'Bitcoin Cycle & Spot Accumulation Terminal'}
                </h1>
              </div>

              {/* Phải: Cụm Tóm tắt Vốn & Nút Hành Động Thực Thi DCA */}
              <div className="flex items-center gap-3">
                <div className="hidden sm:flex flex-col items-end text-right">
                  <span className="text-[11px] font-medium text-slate-400">
                    {isVi
                      ? `Khuyến nghị giải ngân hôm nay (${multiplierLabel})`
                      : `Recommended DCA today (${multiplierLabel})`}
                  </span>
                  <span className="text-sm font-extrabold font-mono text-emerald-600">
                    {formatMoney(quantData.optimalDcaOrder)}{' '}
                    <span className="text-[11px] font-normal text-slate-400">
                      / {isVi ? 'gốc' : 'base'} {formatMoney(userBaseBudget)}
                    </span>
                  </span>
                </div>

                <button
                  onClick={() => setIsDcaModalOpen(true)}
                  className="bg-slate-900 hover:bg-slate-800 active:scale-[0.99] text-white text-xs font-bold px-4 py-2.5 rounded-xl shadow-md shadow-slate-900/10 flex items-center gap-2 transition cursor-pointer"
                >
                  <span className="text-amber-400">⚡</span>
                  <span>
                    {isVi
                      ? `Kích Hoạt Lệnh DCA (${formatMoney(quantData.optimalDcaOrder)})`
                      : `Execute DCA Order (${formatMoney(quantData.optimalDcaOrder)})`}
                  </span>
                </button>
              </div>
            </div>

            {/* TOP METRICS GRID (Score + 2x2 KPIs + Spline Curve) */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch" data-purpose="primary-accumulation-analytics">
              {/* Left Column: Score & 2x2 Quant Cards (4 cols) */}
              <div className="lg:col-span-4 flex flex-col justify-between space-y-4">
                {/* Score & Spectrum Bar Card */}
                <div className="group relative bg-white border border-[#EEF0F5] hover:border-purple-200 transition-all duration-200 rounded-2xl p-5 shadow-card cursor-pointer">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-gray-500">
                      {isVi ? 'Điểm Tích Sản Chu Kỳ (Master Score)' : 'Cycle Confluence Score'}
                    </span>
                    <span className="text-[10px] font-semibold text-gray-400 group-hover:text-[#7C3AED] transition-colors">
                      {isVi ? 'Định Lượng Đa Chiều 6 Trục' : '6-Axis Confluence Matrix'}
                    </span>
                  </div>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="text-3xl font-extrabold text-[#111827] tracking-tight font-mono">
                      {masterScore.toFixed(2)}
                    </span>
                    <span className="text-[11px] text-gray-400 font-mono">/ 100</span>
                    <span className="text-xs font-semibold text-emerald-600 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-100 flex items-center gap-1.5 ml-auto">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                      {isVi
                        ? masterScore >= 80
                          ? 'Đáy Chu Kỳ / Mua Mạnh (2.5x)'
                          : masterScore >= 60
                          ? 'Vùng Tích Lũy Tốt (DCA 1.5x)'
                          : masterScore >= 45
                          ? 'Vùng Trung Tính (DCA 1.0x)'
                          : 'Vùng Quá Nhiệt / Chờ Chốt Lời'
                        : masterScore >= 80
                        ? 'Cycle Floor / Heavy Buy (2.5x)'
                        : masterScore >= 60
                        ? 'Value Zone / DCA 1.5x'
                        : masterScore >= 45
                        ? 'Neutral Zone / DCA 1.0x'
                        : 'Overheated / Exit Tranche'}
                    </span>
                  </div>

                  {/* Color Gradient Bar with white slider pin */}
                  <div className="relative mt-4 mb-2">
                    <div className="h-3 w-full rounded-full bg-gradient-to-r from-[#EF4444] via-[#FBBF24] via-[#84CC16] to-[#10B981]"></div>
                    <div
                      className="absolute -top-1 -translate-x-1/2 w-4 h-5 bg-white border-2 border-emerald-500 rounded-md shadow-md flex items-center justify-center group-hover:scale-110 group-hover:shadow-lg transition-transform"
                      style={{ left: `${Math.min(98, Math.max(2, masterScore))}%` }}
                    >
                      <div className="w-0.5 h-2.5 bg-emerald-500 rounded-full"></div>
                    </div>
                    {/* Dynamic Scale Ruler: Exactly percentage-aligned */}
                    <div className="relative h-4 w-full mt-2 text-[11px] font-mono text-slate-400">
                      <span className="absolute left-0">{isVi ? '0 (Bán)' : '0 (Sell)'}</span>
                      <span className="absolute left-[20%] -translate-x-1/2">20</span>
                      <span className="absolute left-[40%] -translate-x-1/2">40</span>
                      <span className="absolute left-[60%] -translate-x-1/2">60</span>
                      <span className="absolute left-[80%] -translate-x-1/2">80</span>
                      <span className="absolute right-0">{isVi ? '100 (Gom)' : '100 (Buy)'}</span>
                    </div>
                  </div>

                  {/* Tooltip on hover */}
                  <div className="opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none absolute -top-10 left-1/2 -translate-x-1/2 bg-gray-900 text-white text-[11px] py-1 px-3 rounded-lg shadow-lg whitespace-nowrap z-30">
                    {isVi
                      ? `Điểm Tích Sản Định Lượng: ${masterScore.toFixed(2)} / 100 (${multiplierLabel} Ngân Sách)`
                      : `Master Opportunity Score: ${masterScore.toFixed(2)} / 100 (${multiplierLabel} Base DCA)`}
                    <div className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-gray-900"></div>
                  </div>
                </div>

                {/* 2x2 Mini Quant Metric Cards */}
                <div className="grid grid-cols-2 gap-4 flex-1">
                  {/* KPI Card 1: Optimal DCA Order */}
                  <div
                    onClick={() => {
                      setTempBudgetInput(userBaseBudget);
                      setIsBudgetModalOpen(true);
                    }}
                    className="relative group bg-white border border-[#EEF0F5] hover:border-purple-300 transition-all duration-200 rounded-2xl p-4 shadow-card flex flex-col justify-between hover:shadow-md cursor-pointer"
                    title={isVi ? 'Nhấp để chỉnh sửa ngân sách cơ sở' : 'Click to adjust base DCA budget'}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <div className="w-7 h-7 rounded-lg bg-purple-50 border border-purple-100 flex items-center justify-center text-[#7C3AED] group-hover:bg-[#7C3AED] group-hover:text-white transition-colors">
                        <Zap className="w-4 h-4" />
                      </div>
                      <Edit2 className="w-3 h-3 text-gray-300 group-hover:text-[#7C3AED] transition-colors" />
                    </div>
                    <div>
                      <div className="flex items-center gap-1 text-[11px] font-medium text-gray-400">
                        <span>{isVi ? 'Lệnh DCA Tối Ưu' : 'Optimal DCA Order'}</span>
                        <span className="text-[9px] text-gray-400 font-mono">(${userBaseBudget})</span>
                      </div>
                      <p className="text-xl font-bold text-[#111827] mt-0.5 font-mono">
                        {currency === 'USD' ? `$${optimalDcaOrder.toLocaleString()}` : formatVND(optimalDcaOrder * 25850)}
                      </p>
                      <span className="inline-block mt-1 text-[10px] font-semibold text-purple-700 bg-purple-50 px-1.5 py-0.5 rounded border border-purple-100">
                        {multiplierLabel} {isVi ? 'Ngân sách • Cơ sở' : 'Base Budget • Base'} ${userBaseBudget}
                      </span>
                    </div>
                  </div>

                  {/* KPI Card 2: MVRV Valuation Percentile */}
                  <div className="relative group bg-white border border-[#EEF0F5] hover:border-purple-200 transition-all duration-200 rounded-2xl p-4 shadow-card flex flex-col justify-between hover:shadow-md cursor-pointer">
                    <div className="w-7 h-7 rounded-lg bg-gray-50 border border-gray-100 flex items-center justify-center text-gray-500 mb-2 group-hover:bg-purple-50 group-hover:text-[#7C3AED] transition-colors">
                      <TrendingUp className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-1 text-[11px] font-medium text-gray-400">
                        <span>{isVi ? 'Phần Trăm MVRV' : 'MVRV Percentile'}</span>
                      </div>
                      <p className="text-xl font-bold text-[#111827] mt-0.5 font-mono">{mvrvPercentile}%</p>
                      <span className="inline-block mt-1 text-[9px] font-medium text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-100">
                        {mvrvRaw}x • {isVi ? 'Giá vốn mạng lưới' : 'Realized Price'}: ${mvrvRatio > 0 ? Math.round(livePrice / mvrvRatio).toLocaleString() : '53,884'}
                      </span>
                    </div>
                  </div>

                  {/* KPI Card 3: AHR999 Hoarder Index */}
                  <div className="relative group bg-white border border-[#EEF0F5] hover:border-purple-200 transition-all duration-200 rounded-2xl p-4 shadow-card flex flex-col justify-between hover:shadow-md cursor-pointer">
                    <div className="w-7 h-7 rounded-lg bg-gray-50 border border-gray-100 flex items-center justify-center text-gray-500 mb-2 group-hover:bg-purple-50 group-hover:text-[#7C3AED] transition-colors">
                      <Activity className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-1 text-[11px] font-medium text-gray-400">
                        <span>{isVi ? 'Chỉ Số Hoarder AHR999' : 'AHR999 Hoarder Index'}</span>
                      </div>
                      <p className="text-xl font-bold text-[#111827] mt-0.5 font-mono">{ahr999}</p>
                      <span className="inline-block mt-1 text-[9px] font-medium text-purple-700 bg-purple-50 px-1.5 py-0.5 rounded border border-purple-100">
                        &lt;0.45 {isVi ? 'Gom Mạnh' : 'Aggressive'} • MA200D: ${mayerMultiple > 0 ? Math.round(livePrice / mayerMultiple).toLocaleString() : '79,280'}
                      </span>
                    </div>
                  </div>

                  {/* KPI Card 4: Historical Spot Winrate */}
                  <div className="relative group bg-white border border-[#EEF0F5] hover:border-purple-200 transition-all duration-200 rounded-2xl p-4 shadow-card flex flex-col justify-between hover:shadow-md cursor-pointer">
                    <div className="w-7 h-7 rounded-lg bg-gray-50 border border-gray-100 flex items-center justify-center text-gray-500 mb-2 group-hover:bg-purple-50 group-hover:text-[#7C3AED] transition-colors">
                      <Target className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-1 text-[11px] font-medium text-gray-400">
                        <span>{isVi ? 'Xác Suất Thắng 180D' : 'Spot Winrate 180D'}</span>
                        <span className="text-[9px] text-gray-400 font-mono">(≥65)</span>
                      </div>
                      <p className="text-xl font-bold text-[#111827] mt-0.5 font-mono">{spotWinrate}%</p>
                      {(() => {
                        // Lợi nhuận kỳ vọng 180D trung bình khi mua tại vùng điểm >= 65 trong chu kỳ 4 năm
                        const expected180dReturn = Number(((masterScore - 42) * 1.15).toFixed(1));
                        const formattedReturn = quantData.formattedAvgReturn || `${expected180dReturn >= 0 ? '+' : ''}${expected180dReturn}% ${isVi ? 'Lãi TB 180D' : 'Avg 180D Gain'}`;
                        return (
                          <span className="inline-block mt-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-md bg-emerald-50 text-emerald-600 border border-emerald-200/60">
                            {formattedReturn}
                          </span>
                        );
                      })()}
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Column: BTC Spot Valuation & Accumulation Curve (8 cols) */}
              <div className="lg:col-span-8 bg-white border border-[#EEF0F5] rounded-2xl p-6 shadow-card flex flex-col justify-between relative overflow-hidden" id="spline-card-container">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-[#111827]">
                      {isVi ? 'Đường Cong Giá Vốn & Tích Sản Spot BTC' : 'BTC Spot Valuation & Accumulation Curve'}
                    </h2>
                  </div>
                  
                  {/* Legend & Date Range Dropdown / Switcher */}
                  <div className="flex items-center gap-3 text-[11px] text-gray-400 flex-wrap">
                    <span className="flex items-center gap-1.5 font-medium text-gray-600">
                      <span className="w-2.5 h-1 rounded-full bg-[#7C3AED]"></span> {isVi ? 'Giá Spot' : 'BTC Close'}
                    </span>
                    <span className="flex items-center gap-1.5 font-medium text-amber-600">
                      <span className="w-2.5 h-0.5 border-t-2 border-dashed border-[#F59E0B]"></span> {isVi ? 'Giá Vốn Realized' : 'Realized Price'}
                    </span>
                    <span className="hidden md:flex items-center gap-1.5 font-medium text-emerald-600">
                      <span className="w-2 h-2 rounded bg-emerald-100 border border-emerald-300"></span> {isVi ? 'Vùng Gom Đáy (<= Giá Vốn)' : 'Capitulation Zone'}
                    </span>

                    {/* Date Range Capsule */}
                    <div className="flex items-center bg-gray-50 border border-gray-200 rounded-full p-0.5 text-[10px] font-mono font-semibold ml-2">
                      {(['90D', '1Y', '1000D'] as const).map((r) => (
                        <button
                          key={r}
                          onClick={() => setSplineRange(r)}
                          className={`px-2.5 py-0.5 rounded-full transition-all ${
                            splineRange === r
                              ? 'bg-[#7C3AED] text-white shadow-sm font-bold'
                              : 'text-gray-500 hover:text-gray-900'
                          }`}
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Spline Area with SVG */}
                <div
                  className="relative w-full h-[260px] flex items-center select-none"
                  onMouseMove={handleSplineMouseMove}
                  onMouseLeave={handleSplineMouseLeave}
                >
                  <svg
                    ref={splineSvgRef}
                    viewBox={`0 0 ${chartGeometry.width} ${chartGeometry.height}`}
                    className="w-full h-full overflow-visible"
                    preserveAspectRatio="none"
                  >
                    <defs>
                      {/* Gradient Tím nhạt khi Giá Spot > Định Giá DCA */}
                      <linearGradient id="spotPurpleGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#8B5CF6" stopOpacity="0.18" />
                        <stop offset="100%" stopColor="#8B5CF6" stopOpacity="0.01" />
                      </linearGradient>

                      {/* Gradient Xanh Ngọc Lục Bảo mượt cho Vùng Mua Gom (Khi Giá Spot <= Định Giá DCA) */}
                      <linearGradient id="emeraldAccumulationGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#10B981" stopOpacity="0.28" />
                        <stop offset="100%" stopColor="#10B981" stopOpacity="0.03" />
                      </linearGradient>

                      {/* Mặt nạ cắt chỉ lấy vùng nằm dưới đường Định Giá DCA */}
                      <clipPath id="clipBelowDca">
                        <path d={chartGeometry.belowDcaAreaD} />
                      </clipPath>

                      {/* Mặt nạ cắt chỉ lấy vùng nằm trên đường Giá Spot */}
                      <clipPath id="clipAboveSpot">
                        <path d={chartGeometry.aboveSpotAreaD} />
                      </clipPath>
                    </defs>

                    {/* Đường lưới ngang khớp chính xác với các mốc chẵn $60k, $80k, $100k, $120k */}
                    {chartGeometry.yTicks.map((tick, idx) => (
                      <line
                        key={`grid-${idx}`}
                        x1={36}
                        y1={tick.y}
                        x2={chartGeometry.plotWidth}
                        y2={tick.y}
                        stroke="#EEF2F6"
                        strokeWidth="1.2"
                        strokeDasharray="4 4"
                      />
                    ))}

                    {/* Nhãn giá trục Y */}
                    <g className="text-[9px] fill-gray-400 font-mono select-none pointer-events-none" stroke="none">
                      {chartGeometry.yTicks.map((tick, idx) => (
                        <text key={`lbl-${idx}`} x="6" y={tick.y + 3}>
                          {tick.label}
                        </text>
                      ))}
                    </g>

                    {/* LỚP 1: Nền tím nhạt mặc định dưới đường Giá Spot */}
                    {chartGeometry.spotAreaD && (
                      <path d={chartGeometry.spotAreaD} fill="url(#spotPurpleGrad)" />
                    )}

                    {/* LỚP 2: Dải mây chiết khấu (Discount Cloud) kẹp giữa đường Cam và đường Tím khi Spot < DCA */}
                    {chartGeometry.belowDcaAreaD && chartGeometry.aboveSpotAreaD && (
                      <g clipPath="url(#clipBelowDca)">
                        <path
                          d={chartGeometry.aboveSpotAreaD}
                          fill="#10B981"
                          fillOpacity="0.14"
                        />
                      </g>
                    )}

                    {/* LỚP 3: Đường Định Giá DCA 200D (Cam nét đứt) */}
                    {chartGeometry.dcaPathD && (
                      <path
                        d={chartGeometry.dcaPathD}
                        fill="none"
                        stroke="#F59E0B"
                        strokeWidth="2.2"
                        strokeDasharray="6 5"
                      />
                    )}

                    {/* LỚP 4: Đường Giá Spot BTC (Tím đậm) */}
                    {chartGeometry.spotPathD && (
                      <path
                        d={chartGeometry.spotPathD}
                        fill="none"
                        stroke="#7C3AED"
                        strokeWidth="2.8"
                        strokeLinecap="round"
                      />
                    )}

                    {/* LỚP 5: Đường tia ngang & Hộp giá Live Price Tag & Realized Price Tag tách riêng ở lề phải */}
                    {chartGeometry.lastPoint && (
                      <g>
                        {/* Tia ngang chấm bi tím theo giá Live */}
                        <line
                          x1={36}
                          y1={chartGeometry.lastPoint.yPrice}
                          x2={chartGeometry.plotWidth + 6}
                          y2={chartGeometry.lastPoint.yPrice}
                          stroke="#7C3AED"
                          strokeWidth="1"
                          strokeDasharray="2 3"
                          opacity="0.5"
                        />
                        {/* Chấm tròn giá Spot */}
                        <circle
                          cx={chartGeometry.lastPoint.x}
                          cy={chartGeometry.lastPoint.yPrice}
                          r="4.5"
                          fill={chartGeometry.lastPoint.isAccumulationZone ? '#10B981' : '#7C3AED'}
                          stroke="#FFFFFF"
                          strokeWidth="2"
                        />
                        {/* Hộp nhãn giá Spot đen */}
                        <rect
                          x={chartGeometry.plotWidth + 6}
                          y={chartGeometry.lastPoint.yPrice - 11}
                          width="50"
                          height="22"
                          rx="6"
                          fill="#0F172A"
                        />
                        <text
                          x={chartGeometry.plotWidth + 31}
                          y={chartGeometry.lastPoint.yPrice + 3.5}
                          textAnchor="middle"
                          className="text-[10px] fill-white font-mono font-bold"
                        >
                          ${(chartGeometry.lastPoint.price / 1000).toFixed(1)}k
                        </text>

                        {/* Chấm tròn và nhãn cam cho Giá Vốn Realized Price On-chain */}
                        <circle
                          cx={chartGeometry.lastPoint.x}
                          cy={chartGeometry.lastPoint.yFair}
                          r="3.5"
                          fill="#F59E0B"
                          stroke="#FFFFFF"
                          strokeWidth="1.5"
                        />
                        <rect
                          x={chartGeometry.plotWidth + 6}
                          y={chartGeometry.lastPoint.yFair - 9}
                          width="50"
                          height="18"
                          rx="4"
                          fill="#FEF3C7"
                          stroke="#F59E0B"
                          strokeWidth="1"
                        />
                        <text
                          x={chartGeometry.plotWidth + 31}
                          y={chartGeometry.lastPoint.yFair + 3}
                          textAnchor="middle"
                          className="text-[9px] fill-[#B45309] font-mono font-bold"
                        >
                          ${(chartGeometry.lastPoint.fairValue / 1000).toFixed(1)}k
                        </text>
                      </g>
                    )}
                  </svg>

                  {/* Floating Tooltip Card */}
                  {splineTooltip.visible && (
                    <div
                      className="absolute pointer-events-none transition-all duration-75 z-40 bg-white/95 backdrop-blur-md border border-purple-100 shadow-elevated-tooltip rounded-xl p-3 text-xs w-48 -translate-x-1/2 -translate-y-full"
                      style={{ top: `${splineTooltip.y}px`, left: `${splineTooltip.x}px` }}
                    >
                      <div className="flex items-center justify-between border-b border-gray-100 pb-1.5 mb-1.5">
                        <span className="font-semibold text-gray-500 text-[10px] uppercase tracking-wider">{splineTooltip.date}</span>
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-purple-50 text-[#7C3AED]">{splineTooltip.tag}</span>
                      </div>
                      <div className="flex items-baseline justify-between">
                        <span className="text-gray-400 text-[11px]">{isVi ? 'Giá Spot BTC' : 'BTC Close'}</span>
                        <span className="text-sm font-extrabold text-[#111827] font-mono">{splineTooltip.val}</span>
                      </div>
                      <div className="flex items-center justify-between text-[10px] mt-1 pt-1 border-t border-dashed border-gray-100 text-[#7C3AED] font-medium">
                        <span>{isVi ? 'So Với Giá Vốn Realized' : 'vs Realized Price'}</span>
                        <span className="font-mono font-bold">{splineTooltip.chg}</span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Timeline X-Axis Labels (Dynamic) */}
                <div className="flex justify-between items-center text-[11px] text-gray-400 font-mono font-medium pl-10 pr-16 pt-2 border-t border-gray-100">
                  {xAxisLabels.map((lbl, idx) => (
                    <span key={idx}>{lbl}</span>
                  ))}
                </div>
              </div>
            </section>

            {/* BOTTOM ANALYTICS GRID (Bars + Radar + DCA Ledger) */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch relative" data-purpose="secondary-confluence-analytics">
              {/* Column 1: Net Daily Spot Inflows & Whale Absorption (4 cols) */}
              {(() => {
                // Làm tròn mốc Max trục Y lên bội số chẵn $20M hoặc $40M gần nhất (ví dụ 218M -> 240M, nửa vạch = 120M)
                const rawMax = Math.max(...netSpotFlows.map((d) => Math.abs(d.deltaMillions)), 20);
                const niceMax = Math.ceil(rawMax / 40) * 40;
                const niceHalf = niceMax / 2;

                // Tính tổng lũy kế dòng tiền Spot trong 20 phiên (20D Cumulative Net Flow)
                const cumulative20d = Number(
                  netSpotFlows.reduce((sum, item) => sum + item.deltaMillions, 0).toFixed(1)
                );

                return (
                  <div
                    className="lg:col-span-4 bg-white border border-[#EEF0F5] rounded-2xl p-5 shadow-card flex flex-col justify-between relative overflow-hidden"
                    id="bar-card-container"
                  >
                    {/* Header + Huy hiệu Tổng 20 Phiên */}
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <h3 className="text-sm font-semibold text-[#111827]">
                        {isVi ? 'Dòng Tiền Mua Ròng Spot & Hấp Thụ Cá Voi' : 'Net Daily Spot Inflows & Whale Absorption'}
                      </h3>
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[11px] font-mono font-bold px-2.5 py-0.5 rounded-full ${
                            cumulative20d >= 0
                              ? 'bg-emerald-50 text-emerald-600 border border-emerald-200/60'
                              : 'bg-rose-50 text-rose-600 border border-rose-200/60'
                          }`}
                        >
                          20D Net: {cumulative20d >= 0 ? '+' : ''}${cumulative20d}M
                        </span>
                        <span className="text-[10px] font-mono font-semibold text-gray-400">
                          {isVi ? `${netSpotFlows.length} Phiên` : `${netSpotFlows.length} Sessions`}
                        </span>
                      </div>
                    </div>

                    {/* Khu vực Biểu đồ Cột Đối Xứng 5 Vạch Chuẩn */}
                    <div className="flex items-center gap-3">
                      {/* 5 Nhãn Trục Y Đối Xứng Tuyệt Đối (+niceMax, +niceHalf, $0, -niceHalf, -niceMax) */}
                      <div className="flex flex-col justify-between h-48 text-[10px] font-mono text-gray-400 text-right w-12 select-none">
                        <span>+${niceMax}M</span>
                        <span>+${niceHalf}M</span>
                        <span className="font-bold text-gray-600">$0</span>
                        <span>-${niceHalf}M</span>
                        <span>-${niceMax}M</span>
                      </div>

                      {/* Khung Lưới & 20 Cột Nến */}
                      <div className="relative flex-1 h-48 flex items-center px-1">
                        {/* 5 Đường kẻ ngang (0%, 25%, 50% Zero Line, 75%, 100%) */}
                        <div className="absolute inset-0 flex flex-col justify-between pointer-events-none">
                          <div className="border-t border-dashed border-gray-100 w-full" />
                          <div className="border-t border-dashed border-gray-100 w-full" />
                          <div className="border-t border-gray-300 w-full" />
                          <div className="border-t border-dashed border-gray-100 w-full" />
                          <div className="border-t border-dashed border-gray-100 w-full" />
                        </div>

                        {/* Các cột tính chiều cao chuẩn theo niceMax (Không bao giờ vượt khung) */}
                        <div className="w-full h-full flex items-center justify-between gap-1.5 z-10">
                          {netSpotFlows.map((bar, idx) => {
                            const barPct = Math.min(100, Math.max(6, (Math.abs(bar.deltaMillions) / niceMax) * 100));
                            return (
                              <div
                                key={idx}
                                title={`${bar.date}: ${bar.deltaMillions >= 0 ? '+' : ''}$${bar.deltaMillions}M USDT`}
                                className="flex-1 h-full flex flex-col justify-center items-center group cursor-pointer"
                                onMouseEnter={(e) => {
                                  const rect = e.currentTarget.getBoundingClientRect();
                                  const containerRect = document.getElementById('bar-card-container')?.getBoundingClientRect();
                                  const relX = containerRect ? rect.left + rect.width / 2 - containerRect.left : 100;
                                  const relY = containerRect ? rect.top - containerRect.top + 60 : 100;
                                  handleBarHover({
                                    x: relX,
                                    y: relY,
                                    h: 0,
                                    amount: `${bar.deltaMillions >= 0 ? '+' : ''}$${bar.deltaMillions}M`,
                                    date: bar.date,
                                    type: bar.isPositive
                                      ? (isVi ? 'Cá Voi & Spot Hấp Thụ' : 'Whale & Spot Inflow')
                                      : (isVi ? 'Áp Lực Phân Phối Bán' : 'Net Spot Distribution'),
                                    isNeg: !bar.isPositive,
                                    btcAbsorbed: Math.round((bar.deltaMillions * 1e6) / (currentPrice > 0 ? currentPrice : 71500)),
                                  }, e);
                                }}
                                onMouseLeave={() => setBarTooltip((prev) => ({ ...prev, visible: false }))}
                              >
                                {/* Nửa trên: Mua ròng (Xanh lá) */}
                                <div className="w-full h-1/2 flex items-end justify-center pb-[1px]">
                                  {bar.isPositive && (
                                    <div
                                      className="w-full max-w-[11px] bg-[#10B981] group-hover:bg-emerald-400 rounded-t-[3px] transition-all duration-300"
                                      style={{ height: `${barPct}%` }}
                                    />
                                  )}
                                </div>
                                {/* Nửa dưới: Bán ròng (Đỏ cam) */}
                                <div className="w-full h-1/2 flex items-start justify-center pt-[1px]">
                                  {!bar.isPositive && (
                                    <div
                                      className="w-full max-w-[11px] bg-[#EF4444] group-hover:bg-rose-400 rounded-b-[3px] transition-all duration-300"
                                      style={{ height: `${barPct}%` }}
                                    />
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Floating Tooltip if active */}
                    {barTooltip.visible && (
                      <div
                        className="absolute pointer-events-none transition-all duration-100 z-30 bg-gray-900 text-white rounded-lg px-3 py-2 text-xs shadow-xl -translate-x-1/2 -translate-y-full"
                        style={{ top: `${barTooltip.y}px`, left: `${barTooltip.x}px` }}
                      >
                        <div className="flex items-center justify-between gap-3 text-[10px] text-gray-400 border-b border-gray-800 pb-1 mb-1">
                          <span>{barTooltip.date}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded font-semibold text-[9px] ${
                              barTooltip.isNeg
                                ? 'bg-red-950 text-red-300 border border-red-800/50'
                                : 'bg-emerald-950 text-emerald-300 border border-emerald-800/50'
                            }`}
                          >
                            {barTooltip.isNeg ? (isVi ? 'Dòng Tiền Bán' : 'Outflow') : (isVi ? 'Cá Voi Hấp Thụ' : 'Whale Absorption')}
                          </span>
                        </div>
                        <div className={`font-bold font-mono text-sm tracking-tight ${barTooltip.isNeg ? 'text-red-400' : 'text-emerald-400'}`}>
                          {barTooltip.amount}
                        </div>
                        <div className="text-[9px] text-gray-400 mt-0.5">{barTooltip.type}</div>
                        {barTooltip.btcAbsorbed !== undefined && (
                          <div className="text-[9px] font-mono text-emerald-400 mt-0.5">
                            {barTooltip.btcAbsorbed >= 0 ? '+' : ''}{barTooltip.btcAbsorbed.toLocaleString()} BTC
                          </div>
                        )}
                      </div>
                    )}

                    {/* Nhãn Ngày Trục X */}
                    <div className="flex justify-between text-[10px] font-mono text-gray-400 pl-14 pr-2 pt-2 border-t border-gray-100 mt-1">
                      <span>{netSpotFlows[0]?.date || '24 Oct'}</span>
                      <span>{netSpotFlows[Math.floor(netSpotFlows.length * 0.25)]?.date || '29 Oct'}</span>
                      <span>{netSpotFlows[Math.floor(netSpotFlows.length * 0.5)]?.date || '03 Nov'}</span>
                      <span>{netSpotFlows[Math.floor(netSpotFlows.length * 0.75)]?.date || '08 Nov'}</span>
                      <span>{netSpotFlows[netSpotFlows.length - 1]?.date || '12 Nov'}</span>
                    </div>
                  </div>
                );
              })()}

              {/* Column 2: Overall Cycle Score Radar v2.4 (3 cols) */}
              {(() => {
                const cx = 130;
                const cy = 110;
                const maxR = 74;

                // 6 Trục dữ liệu thật (Khi AHR999 = 0.38 < 0.45, điểm AHR999 đạt ~90 sẽ vượt ra ngoài mốc Chuẩn Đáy 80)
                const axes = [
                  {
                    label: '1. AHR999',
                    score: Math.round(
                      ahr999 <= 0.45
                        ? Math.max(quantData.radarScores?.ahrScore ?? 0, 80 + ((0.45 - ahr999) / 0.15) * 22)
                        : quantData.radarScores?.ahrScore ?? 75
                    ),
                    benchmark: 80,
                  },
                  { label: '2. MVRV', score: Math.round(quantData.radarScores?.mvrvScore ?? 70), benchmark: 80 },
                  { label: '3. 200W MA', score: Math.round(quantData.radarScores?.ma200wScore ?? 65), benchmark: 80 },
                  { label: '4. Mayer', score: Math.round(quantData.radarScores?.mayerScore ?? 72), benchmark: 80 },
                  { label: '5. RSI(14)', score: Math.round(quantData.radarScores?.rsiScore ?? 64), benchmark: 80 },
                  { label: '6. Flow & F&G', score: Math.round(quantData.radarScores?.sentimentScore ?? 52), benchmark: 80 },
                ];

                const getCoord = (scoreVal: number, idx: number, radius = maxR) => {
                  const angle = (Math.PI / 3) * idx - Math.PI / 2;
                  const r = (Math.max(10, Math.min(100, scoreVal)) / 100) * radius;
                  return {
                    x: Number((cx + r * Math.cos(angle)).toFixed(1)),
                    y: Number((cy + r * Math.sin(angle)).toFixed(1)),
                  };
                };

                const liveCoords = axes.map((a, i) => getCoord(a.score, i));
                const benchCoords = axes.map((a, i) => getCoord(a.benchmark, i));

                const livePointsStr = liveCoords.map((p) => `${p.x},${p.y}`).join(' ');
                const benchPointsStr = benchCoords.map((p) => `${p.x},${p.y}`).join(' ');

                return (
                  <div
                    className="lg:col-span-3 bg-white border border-[#EEF0F5] rounded-2xl p-5 shadow-card flex flex-col justify-between relative overflow-hidden"
                    id="radar-card-container"
                  >
                    <div className="flex items-center justify-between mb-1">
                      <h3 className="text-sm font-semibold text-[#111827]">
                        {isVi ? 'Radar Đánh Giá Đa Chiều Chu Kỳ' : 'Overall Cycle Score Radar'}
                      </h3>
                      <span className="text-[10px] font-semibold text-violet-600 bg-violet-50 px-2.5 py-0.5 rounded-full border border-violet-100">
                        Radar v2.4
                      </span>
                    </div>

                    <div className="flex items-center justify-center my-auto">
                      <svg viewBox="0 0 260 220" className="w-full max-w-[260px] h-auto overflow-visible">
                        {/* 4 Vòng Lưới Lục Giác Đồng Tâm (25%, 50%, 75%, 100%) */}
                        {[0.25, 0.5, 0.75, 1].map((scale, idx) => {
                          const ringPts = [0, 1, 2, 3, 4, 5]
                            .map((i) => {
                              const pt = getCoord(100 * scale, i);
                              return `${pt.x},${pt.y}`;
                            })
                            .join(' ');
                          return (
                            <polygon
                              key={idx}
                              points={ringPts}
                              fill="none"
                              stroke="#E2E8F0"
                              strokeWidth="1"
                            />
                          );
                        })}

                        {/* 6 Trục Tâm Lục Giác */}
                        {[0, 1, 2, 3, 4, 5].map((i) => {
                          const outer = getCoord(100, i);
                          return (
                            <line
                              key={i}
                              x1={cx}
                              y1={cy}
                              x2={outer.x}
                              y2={outer.y}
                              stroke="#E2E8F0"
                              strokeWidth="1"
                            />
                          );
                        })}

                        {/* Đa giác Cam: Chuẩn Đáy Lịch Sử (Ngưỡng 80/100) */}
                        <polygon
                          points={benchPointsStr}
                          fill="rgba(249, 115, 22, 0.06)"
                          stroke="#F97316"
                          strokeWidth="1.8"
                          strokeDasharray="4 2"
                        />

                        {/* Đa giác Tím: Thiết Lập Hiện Tại */}
                        <polygon
                          points={livePointsStr}
                          fill="rgba(124, 58, 237, 0.20)"
                          stroke="#7C3AED"
                          strokeWidth="2.4"
                        />

                        {/* 6 Chấm Tròn Tại Đỉnh Đa Giác Tím (Nổi bật xanh lá nếu vượt Chuẩn Đáy >= 80) */}
                        {liveCoords.map((pt, i) => (
                          <circle
                            key={i}
                            cx={pt.x}
                            cy={pt.y}
                            r="3.5"
                            fill={axes[i].score >= axes[i].benchmark ? '#10B981' : '#7C3AED'}
                            stroke="#FFFFFF"
                            strokeWidth="1.5"
                          />
                        ))}

                        {/* Nhãn 6 Trục kèm Điểm Số Thực Tế */}
                        {axes.map((a, i) => {
                          const labelPos = getCoord(122, i);
                          const anchor =
                            i === 0 || i === 3 ? 'middle' : i === 1 || i === 2 ? 'start' : 'end';
                          return (
                            <g key={i}>
                              <text
                                x={labelPos.x}
                                y={labelPos.y - 3}
                                textAnchor={anchor}
                                className="text-[9.5px] fill-slate-600 font-bold"
                              >
                                {a.label}
                              </text>
                              <text
                                x={labelPos.x}
                                y={labelPos.y + 8}
                                textAnchor={anchor}
                                className={`text-[9px] font-mono font-bold ${
                                  a.score >= 80 ? 'fill-emerald-600' : 'fill-violet-600'
                                }`}
                              >
                                {a.score}/100
                              </text>
                            </g>
                          );
                        })}
                      </svg>
                    </div>

                    {/* Chú thích */}
                    <div className="flex items-center justify-center gap-5 text-[11px] font-medium text-slate-500 pt-2 border-t border-slate-50">
                      <span className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#7C3AED]" /> {isVi ? 'Thiết Lập Hiện Tại' : 'Current Setup'}
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#F97316]" /> {isVi ? 'Chuẩn Đáy (80đ)' : 'Bottom Bench (80pts)'}
                      </span>
                    </div>
                  </div>
                );
              })()}

              {/* Column 3: Spot DCA Execution Ledger (5 cols) */}
              <div className="lg:col-span-5 bg-white border border-[#EEF0F5] rounded-2xl p-5 shadow-card flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between border-b border-gray-100 pb-2 mb-2">
                    <div className="flex items-center gap-4">
                      <button
                        onClick={() => setLedgerTab('recent')}
                        className={`text-xs pb-2 -mb-2.5 transition-colors ${
                          ledgerTab === 'recent' ? 'font-bold text-[#111827] border-b-2 border-[#111827]' : 'font-semibold text-gray-400 hover:text-gray-600'
                        }`}
                      >
                        {isVi ? 'Tín Hiệu Gần Đây' : 'Recent Signals'}
                      </button>
                      <button
                        onClick={() => setLedgerTab('scaleout')}
                        className={`text-xs pb-2 -mb-2.5 transition-colors ${
                          ledgerTab === 'scaleout' ? 'font-bold text-[#111827] border-b-2 border-[#111827]' : 'font-semibold text-gray-400 hover:text-gray-600'
                        }`}
                      >
                        {isVi ? 'Kế Hoạch Thoái Vốn' : 'Scale-Out Plan'}
                      </button>
                    </div>
                    <span className="text-[10px] font-mono font-medium text-purple-600 bg-purple-50 px-2 py-0.5 rounded-full border border-purple-100">
                      {ledgerTab === 'recent'
                        ? (isVi ? `${recentSignals.length} Tín hiệu quét` : `${recentSignals.length} Scanned Signals`)
                        : (isVi ? `${scaleOutPlan.length} Đợt Bảo Toàn Vốn` : `${scaleOutPlan.length}-Tranche Exit Ladder`)}
                    </span>
                  </div>

                  {/* Table */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="text-[9px] font-bold text-gray-400 uppercase tracking-wider border-b border-gray-50">
                          {ledgerTab === 'recent' ? (
                            <>
                              <th className="py-2 font-medium">{isVi ? 'Trọng Số & Phân Lớp' : 'Weight & Pillar'}</th>
                              <th className="py-2 font-medium">{isVi ? 'Chỉ Báo & Giá Trị' : 'Indicator & Value'}</th>
                              <th className="py-2 font-medium text-right">{isVi ? 'Mốc Giá Kích Hoạt ($)' : 'Trigger Price ($)'}</th>
                              <th className="py-2 font-medium text-right">{isVi ? 'Hành Động Khuyến Nghị' : 'Action Signal'}</th>
                            </>
                          ) : (
                            <>
                              <th className="py-2 font-medium">{isVi ? 'Đợt Bán' : 'Tier'}</th>
                              <th className="py-2 font-medium">{isVi ? 'Điều Kiện Điểm' : 'Score Trigger'}</th>
                              <th className="py-2 font-medium text-right">{isVi ? 'Tỷ Lệ Bán' : 'Sell %'}</th>
                              <th className="py-2 font-medium text-right">{isVi ? 'Giá Mục Tiêu' : 'Target Price'}</th>
                            </>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-50 text-[11px] font-medium text-gray-700 font-mono">
                        {ledgerTab === 'recent' && (
                          <>
                            {recentSignals && recentSignals.length > 0 ? (
                              recentSignals.map((sig, i) => (
                                <tr key={i} className="hover:bg-purple-50/40 transition-colors group cursor-pointer">
                                  <td className="py-2.5">
                                    <div className="text-[10px] font-bold text-purple-700 bg-purple-50 px-2 py-0.5 rounded-full inline-block border border-purple-100 font-mono">
                                      {sig.weightLabel || sig.weight || sig.date}
                                    </div>
                                  </td>
                                  <td className="py-2.5">
                                    <div className="font-bold text-gray-900 flex items-center gap-1.5 font-sans">
                                      {sig.indicator}
                                    </div>
                                    <div className="text-[9px] text-gray-400 font-mono">{sig.subValue || sig.value}</div>
                                  </td>
                                  <td className="py-2.5 text-right font-semibold text-gray-800">
                                    <div>{typeof sig.triggerPrice === 'number' ? `$${sig.triggerPrice.toLocaleString('en-US')}` : sig.triggerPrice}</div>
                                    {sig.triggerNote && (
                                      <div className="text-[9px] text-gray-400 font-sans font-normal">{sig.triggerNote}</div>
                                    )}
                                  </td>
                                  <td className="py-2.5 text-right">
                                    <span
                                      className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold font-sans ${
                                        sig.isPositive
                                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                          : 'bg-rose-50 text-rose-700 border border-rose-200'
                                      }`}
                                    >
                                      {sig.action}
                                    </span>
                                  </td>
                                </tr>
                              ))
                            ) : (
                              <tr>
                                <td colSpan={4} className="py-6 text-center text-gray-400 text-xs font-sans">
                                  {isVi ? 'Đang quét dữ liệu lịch sử các chỉ báo...' : 'Scanning historical indicator signals...'}
                                </td>
                              </tr>
                            )}
                          </>
                        )}

                        {ledgerTab === 'scaleout' && (
                          <>
                            {scaleOutPlan && scaleOutPlan.length > 0 ? (
                              scaleOutPlan.map((tranche, i) => (
                                <tr key={i} className="hover:bg-purple-50/40 transition-colors group cursor-pointer">
                                  <td className="py-2.5 text-gray-500 text-[10px]">
                                    <span className="px-2 py-0.5 rounded-full font-bold text-[9px] bg-purple-50 text-[#7C3AED] border border-purple-200">
                                      {tranche.tier}
                                    </span>
                                  </td>
                                  <td className="py-2.5">
                                    <div className="font-bold text-gray-900 flex items-center gap-1 font-mono">
                                      {tranche.scoreTrigger}
                                    </div>
                                    <div className="text-[9px] text-gray-400 font-sans">
                                      {tranche.conditionNote || (isVi ? 'Bảo toàn vốn theo chu kỳ' : 'Cycle exit target')}
                                    </div>
                                  </td>
                                  <td className="py-2.5 text-right font-mono text-[10px]">
                                    <span className="font-semibold text-rose-600 bg-rose-50 px-2 py-0.5 rounded border border-rose-100">
                                      {tranche.sellPercent}
                                    </span>
                                  </td>
                                  <td className="py-2.5 text-right font-mono">
                                    <div className="font-bold text-purple-700 text-xs">{tranche.targetPrice}</div>
                                  </td>
                                </tr>
                              ))
                            ) : (
                              <tr>
                                <td colSpan={4} className="py-6 text-center text-gray-400 text-xs font-sans">
                                  {isVi ? 'Đang tạo thang đo thoái vốn...' : 'Generating scale-out plan...'}
                                </td>
                              </tr>
                            )}
                          </>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="pt-2 text-right border-t border-gray-100 flex items-center justify-between">
                  <span className="text-[10px] text-gray-500 font-sans">
                    {ledgerTab === 'recent' ? (
                      <span>
                        {isVi
                          ? `${recentSignals.filter((s) => s.isPositive).length}/6 trụ cột đang báo Tích sản Spot`
                          : `${recentSignals.filter((s) => s.isPositive).length}/6 pillars signaling Spot Accumulation`}
                      </span>
                    ) : (
                      <span>
                        {isVi
                          ? `Tổng thoát: 85% (Giữ 15% Moonbag) • Giá bán TB dự kiến: $${(quantData.weightedAvgExit || 195324).toLocaleString('en-US')}`
                          : `Total Exit: 85% (15% Moonbag retained) • Est. Avg Exit: $${(quantData.weightedAvgExit || 195324).toLocaleString('en-US')}`}
                      </span>
                    )}
                  </span>
                  <button
                    onClick={() => setIsDcaModalOpen(true)}
                    className="text-[11px] font-semibold text-[#7C3AED] hover:underline inline-flex items-center gap-1 group font-sans"
                  >
                    <span>
                      {ledgerTab === 'recent'
                        ? (isVi ? '✨ Kích hoạt Dynamic DCA' : '✨ Execute Dynamic DCA')
                        : (isVi ? '✨ Ghi nhận lệnh thoái vốn' : '✨ Execute Exit Order')}
                    </span>
                    <span className="group-hover:translate-x-0.5 transition-transform font-bold">→</span>
                  </button>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* TAB 2: CYCLE VALUATION MODELS */}
        {activeNav === 'models' && (
          <div className="space-y-6 animate-fadeIn pb-32 sm:pb-36">
            <div className="flex items-center justify-between">
              <div>
                <h1 className="text-2xl lg:text-3xl font-extrabold text-[#111827] tracking-tight">
                  {isVi ? 'Mô Hình Định Giá & Chu Kỳ Lượng Tử' : 'Cycle Valuation Models & Quantitative Metrics'}
                </h1>
                <p className="text-xs text-gray-500 mt-1">
                  {isVi
                    ? 'Đánh giá đa chiều định lượng: Pi Cycle Top, MVRV Z-Score, ahr999, Mayer Multiple, và mô hình Cointime Economics'
                    : 'Multi-model valuation: Pi Cycle Top, MVRV Z-Score, ahr999, Mayer Multiple, and Cointime Economics'}
                </p>
              </div>
            </div>

            <AppleCyclePeakRadar />
          </div>
        )}

        {/* TAB 3: CANDLESTICK & TECHNICAL CHART */}
        {activeNav === 'candles' && (
          <div className="space-y-6 animate-fadeIn pb-32 sm:pb-36">
            <div className="flex items-center justify-between">
              <div>
                <h1 className="text-2xl lg:text-3xl font-extrabold text-[#111827] tracking-tight">
                  {isVi ? 'Biểu Đồ Kỹ Thuật Đa Khung Thời Gian' : 'Multi-Timeframe Technical Chart'}
                </h1>
                <p className="text-xs text-gray-500 mt-1">
                  {isVi
                    ? 'TradingView Pro tích hợp các dải Power Law Quantiles, 200-Week Floor, Pi Cycle, và Sàn Giá Vốn On-Chain'
                    : 'TradingView Pro integrated with Power Law Quantiles, 200-Week Floor, Pi Cycle, and On-Chain Realized Cost Basis'}
                </p>
              </div>
            </div>

            <AppleCycleChart />
          </div>
        )}

        {/* TAB 4: PORTFOLIO & ASSET ALLOCATION */}
        {activeNav === 'portfolio' && (
          <div className="space-y-6 animate-fadeIn pb-32 sm:pb-36">
            <Suspense fallback={<div className="p-12 text-center text-gray-400 font-mono text-xs animate-pulse">{isVi ? 'Đang tải Danh Mục Tích Sản...' : 'Loading Portfolio...'}</div>}>
              <PortfolioTab />
            </Suspense>
          </div>
        )}

        {/* TAB 5: AI QUANT INSIGHTS & RESEARCH HUB */}
        {activeNav === 'research' && (
          <div className="space-y-6 animate-fadeIn pb-32 sm:pb-36">
            <Suspense fallback={<div className="p-12 text-center text-gray-400 font-mono text-xs animate-pulse">{isVi ? 'Đang tải Nghiên Cứu & Backtest...' : 'Loading Macro Research...'}</div>}>
              <ResearchTab />
            </Suspense>
          </div>
        )}

        {/* ======================================================== */}
        {/* 4. PERSISTENT FLOATING AI SEARCH PILL BAR & RESPONSE     */}
        {/* ======================================================== */}
        {aiResponse && (
          <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-40 w-full max-w-xl px-4 animate-fadeIn">
            <div className="bg-white/95 backdrop-blur-md border border-purple-200/90 rounded-2xl p-4 shadow-2xl text-xs space-y-2 text-[#111827]">
              <div className="flex items-center justify-between border-b border-gray-100 pb-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-5 h-5 rounded-full bg-purple-100 flex items-center justify-center text-[#7C3AED] shrink-0">
                    <Sparkles className="w-3 h-3 text-[#7C3AED]" />
                  </div>
                  <span className="font-bold text-gray-800 text-[11px] truncate">"{aiResponse.question}"</span>
                  <span className="text-[9px] font-mono text-purple-700 bg-purple-50 px-1.5 py-0.2 rounded border border-purple-100 shrink-0">
                    Live Quant
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[10px] text-gray-400 font-mono">{aiResponse.time}</span>
                  <button
                    onClick={() => setAiResponse(null)}
                    className="w-5 h-5 rounded-full hover:bg-gray-100 flex items-center justify-center text-gray-400 hover:text-gray-700 transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <p className="text-gray-700 leading-relaxed font-sans text-xs">
                {aiResponse.answer}
              </p>
            </div>
          </div>
        )}

        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-30 w-full max-w-xl px-4" data-purpose="floating-ai-bar">
          <div className="backdrop-blur-md bg-white/90 border border-purple-200/90 shadow-float-pill rounded-full py-2.5 px-4 flex items-center gap-3">
            <div className="w-6 h-6 rounded-full bg-purple-100 flex items-center justify-center text-[#7C3AED] text-xs font-bold flex-shrink-0">
              <Sparkles className="w-3.5 h-3.5 text-[#7C3AED]" />
            </div>
            <input
              className="bg-transparent border-0 focus:ring-0 p-0 text-xs text-gray-700 placeholder-gray-400 font-medium w-full outline-none"
              placeholder={
                isVi
                  ? 'Hỏi AI Quant về chu kỳ Bitcoin, điểm mua Kelly DCA, hoặc thanh khoản vĩ mô...'
                  : 'Ask AI Quant about Bitcoin cycle, Kelly DCA sizing, or macro liquidity...'
              }
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleOpenAi();
              }}
            />
            <button
              onClick={handleOpenAi}
              disabled={isAiLoading}
              className="text-[10px] font-bold text-white bg-[#7C3AED] hover:bg-purple-800 px-3.5 py-1 rounded-full transition-colors flex-shrink-0 shadow-sm disabled:opacity-50"
            >
              {isAiLoading ? '...' : isVi ? 'Hỏi AI' : 'AI'}
            </button>
          </div>
        </div>

        {/* Dynamic DCA Execution Modal */}
        <DynamicDcaModal isOpen={isDcaModalOpen} onClose={() => setIsDcaModalOpen(false)} />

        {/* Base DCA Budget Editor Dialog */}
        {isBudgetModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fadeIn">
            <div
              className="relative w-full max-w-sm bg-white rounded-3xl shadow-2xl border border-[#EEF0F5] p-6 text-[#111827]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-extrabold text-base text-gray-900">
                  {isVi ? 'Chỉnh Sửa Ngân Sách Cơ Sở (Base DCA)' : 'Edit Base DCA Budget'}
                </h3>
                <button
                  onClick={() => setIsBudgetModalOpen(false)}
                  className="w-7 h-7 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-500"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-gray-500 mb-4">
                {isVi
                  ? 'Quy mô lệnh tối ưu = Ngân sách cơ sở × Hệ số nhân lượng tử chu kỳ.'
                  : 'Optimal DCA order size = Base Budget × Dynamic Cycle Multiplier.'}
              </p>
              <div className="relative mb-5">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 font-bold font-mono">$</span>
                <input
                  type="number"
                  min="10"
                  max="100000"
                  value={tempBudgetInput}
                  onChange={(e) => setTempBudgetInput(Number(e.target.value))}
                  className="w-full pl-8 pr-4 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm font-bold font-mono text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    if (tempBudgetInput > 0) {
                      setUserBaseBudget(tempBudgetInput);
                    }
                    setIsBudgetModalOpen(false);
                  }}
                  className="flex-1 py-2.5 rounded-xl bg-[#7C3AED] hover:bg-purple-800 text-white font-bold text-xs shadow-sm transition-colors"
                >
                  {isVi ? 'Lưu Ngân Sách' : 'Save Budget'}
                </button>
                <button
                  onClick={() => setIsBudgetModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold text-xs transition-colors"
                >
                  {isVi ? 'Hủy' : 'Cancel'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default BitcoinHorizonDashboard;
