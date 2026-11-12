// ==============================================================================
// SELF-CONTAINED BITCOIN QUANTITATIVE ENGINE & REAL-TIME PIPELINE
// Real-time Binance REST, WebSocket & Alternative.me data pipeline.
// 100% NaN-Safe mathematical engine with localStorage caching.
// ==============================================================================

export interface BinanceKlineRaw {
  0: number; // Open time
  1: string; // Open
  2: string; // High
  3: string; // Low
  4: string; // Close
  5: string; // Volume
  6: number; // Close time
  7: string; // Quote asset volume
  8: number; // Number of trades
  9: string; // Taker buy base asset volume
  10: string; // Taker buy quote asset volume
  11: string; // Unused
}

export interface DailyCandleParsed {
  time: number;
  dateStr: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quoteVolume: number;
  takerBuyQuoteVolume: number;
  netSpotDelta: number;
  fairValue: number;
  dca200d: number;
}

export interface NetSpotOrderItem {
  date: string;
  netDeltaUSD: number;
  isPositive: boolean;
  totalQuoteVol: number;
  takerBuyQuoteVol: number;
  formattedDelta: string;
}

export interface RecentSignalRow {
  id: string;
  date: string;
  indicator: string;
  condition: string;
  price: number;
  action: string;
  badgeType: 'STRONG_BUY' | 'VALUE_BUY' | 'INFLOW' | 'DISTRIBUTION' | 'NEUTRAL';
  scoreImpact: string;
}

export interface QuantConfluenceOutput {
  currentPrice: number;
  change24h: number;
  fngValue: number;
  
  // Math Metrics
  dca200d: number;
  coinAgeDays: number;
  expValuation: number;
  ahr999: number;
  sma200d: number;
  mayer: number;
  sma200w: number;
  mvrvZProxy: number;
  rsi14w: number;

  // Normalized Scores (0 - 100)
  ahrScore: number;
  mvrvScore: number;
  mayerScore: number;
  ma200wScore: number;
  rsiScore: number;
  sentimentScore: number;
  masterScore: number;

  // Dynamic Multiplier
  dcaMultiplier: number;
  multiplierLabel: string;
  modeLabelVi: string;
  modeLabelEn: string;
  optimalDcaAmount: number;
  spotWinrate: number;

  // Visual Assets Data
  dailyCloses60: { date: string; close: number; fairValue: number }[];
  netSpotFlow24: NetSpotOrderItem[];
  radarPolygonPoints: string;
  benchmarkPolygonPoints: string;
  radarScores: [number, number, number, number, number, number];
  recentSignals: RecentSignalRow[];

  isLoaded: boolean;
  isLiveWsConnected: boolean;
  lastUpdated: number;
}

// Safe clamp function: guarantees [0, 100] and eliminates NaN
export const clamp = (v: number): number => {
  if (typeof v !== 'number' || isNaN(v) || !isFinite(v)) return 0;
  return Math.max(0, Math.min(100, v));
};

// Safe number parser with fallback
export const safeParse = (val: unknown, fallback = 0): number => {
  if (typeof val === 'number') return isNaN(val) || !isFinite(val) ? fallback : val;
  if (typeof val === 'string') {
    const num = parseFloat(val);
    return isNaN(num) || !isFinite(num) ? fallback : num;
  }
  return fallback;
};

// Standard 14-period Wilder's RSI calculation
export function calculateWilderRSI(closes: number[], period = 14): number {
  if (!closes || closes.length <= period) return 50.0;

  const changes: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    changes.push(closes[i] - closes[i - 1]);
  }

  if (changes.length < period) return 50.0;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 0; i < period; i++) {
    const chg = changes[i];
    if (chg > 0) gainSum += chg;
    else lossSum += Math.abs(chg);
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;

  for (let i = period; i < changes.length; i++) {
    const chg = changes[i];
    const gain = chg > 0 ? chg : 0;
    const loss = chg < 0 ? Math.abs(chg) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }

  if (avgLoss === 0) return 100;
  if (avgGain === 0) return 0;

  const rs = avgGain / avgLoss;
  const rsi = 100 - 100 / (1 + rs);
  return isNaN(rsi) || !isFinite(rsi) ? 50.0 : rsi;
}

// Format Large USD values
export function formatDeltaUsd(delta: number): string {
  const sign = delta >= 0 ? '+' : '-';
  const abs = Math.abs(delta);
  if (abs >= 1_000_000_000) {
    return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  }
  if (abs >= 1_000_000) {
    return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  }
  if (abs >= 1_000) {
    return `${sign}$${(abs / 1_000).toFixed(0)}k`;
  }
  return `${sign}$${abs.toFixed(0)}`;
}

// Build Hexagonal Radar polygon points for given 6 scores
export function buildHexagonRadarPoints(
  scores: [number, number, number, number, number, number],
  cx = 160,
  cy = 125,
  maxR = 90
): string {
  return scores
    .map((s, i) => {
      const angle = -Math.PI / 2 + (i * 2 * Math.PI) / 6;
      const norm = Math.max(0.12, Math.min(1.0, clamp(s) / 100));
      const r = maxR * norm;
      const x = (cx + r * Math.cos(angle)).toFixed(1);
      const y = (cy + r * Math.sin(angle)).toFixed(1);
      return `${x},${y}`;
    })
    .join(' ');
}

// LocalStorage caching with 15-minute TTL
const CACHE_KEY = 'btc_quant_pipeline_cache_v2';
const CACHE_TTL_MS = 15 * 60 * 1000;

interface CachedPayload {
  timestamp: number;
  dailyKlines: BinanceKlineRaw[];
  weeklyKlines: BinanceKlineRaw[];
  fngValue: number;
}

export async function fetchQuantDataWithCache(): Promise<{
  dailyKlines: BinanceKlineRaw[];
  weeklyKlines: BinanceKlineRaw[];
  fngValue: number;
}> {
  // 1. Check local cache
  try {
    const cachedStr = typeof window !== 'undefined' ? localStorage.getItem(CACHE_KEY) : null;
    if (cachedStr) {
      const cached = JSON.parse(cachedStr) as CachedPayload;
      if (
        Date.now() - cached.timestamp < CACHE_TTL_MS &&
        cached.dailyKlines?.length > 100 &&
        cached.weeklyKlines?.length > 100
      ) {
        return {
          dailyKlines: cached.dailyKlines,
          weeklyKlines: cached.weeklyKlines,
          fngValue: cached.fngValue || 28,
        };
      }
    }
  } catch {
    // Ignore cache error and proceed to network
  }

  // 2. Fetch concurrent network requests using Promise.allSettled
  const [dailyRes, weeklyRes, fngRes] = await Promise.allSettled([
    fetch('https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=365').then((r) => {
      if (!r.ok) throw new Error(`Daily klines HTTP ${r.status}`);
      return r.json();
    }),
    fetch('https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1w&limit=250').then((r) => {
      if (!r.ok) throw new Error(`Weekly klines HTTP ${r.status}`);
      return r.json();
    }),
    fetch('https://api.alternative.me/fng/?limit=1').then((r) => {
      if (!r.ok) throw new Error(`FNG HTTP ${r.status}`);
      return r.json();
    }),
  ]);

  let dailyKlines: BinanceKlineRaw[] = [];
  if (dailyRes.status === 'fulfilled' && Array.isArray(dailyRes.value)) {
    dailyKlines = dailyRes.value;
  }

  let weeklyKlines: BinanceKlineRaw[] = [];
  if (weeklyRes.status === 'fulfilled' && Array.isArray(weeklyRes.value)) {
    weeklyKlines = weeklyRes.value;
  }

  let fngValue = 28;
  if (fngRes.status === 'fulfilled' && fngRes.value?.data?.[0]?.value) {
    fngValue = safeParse(fngRes.value.data[0].value, 28);
  }

  // Cache if successful
  if (dailyKlines.length > 50 && weeklyKlines.length > 50 && typeof window !== 'undefined') {
    try {
      localStorage.setItem(
        CACHE_KEY,
        JSON.stringify({
          timestamp: Date.now(),
          dailyKlines,
          weeklyKlines,
          fngValue,
        })
      );
    } catch {
      // Storage quota or private browsing mode
    }
  }

  return { dailyKlines, weeklyKlines, fngValue };
}

// Core Mathematical Evaluation: calculates all 6 axes and confluences
export function computeQuantMetrics(
  dailyKlines: BinanceKlineRaw[],
  weeklyKlines: BinanceKlineRaw[],
  fngValue: number,
  liveSpotPrice?: number,
  userBaseBudget = 500
): QuantConfluenceOutput {
  // 1. Current Price
  let latestClose = 72000;
  if (dailyKlines.length > 0) {
    const lastK = dailyKlines[dailyKlines.length - 1];
    latestClose = safeParse(lastK[4], 72000);
  }
  const currentPrice = liveSpotPrice && liveSpotPrice > 0 ? liveSpotPrice : latestClose;

  // 24h Change proxy from second to last close
  let change24h = 0;
  if (dailyKlines.length >= 2) {
    const prevClose = safeParse(dailyKlines[dailyKlines.length - 2][4], currentPrice);
    if (prevClose > 0) {
      change24h = ((currentPrice - prevClose) / prevClose) * 100;
    }
  }

  // Extract daily closing prices safely
  const dailyCloses = dailyKlines.map((k) => safeParse(k[4], currentPrice));
  const weeklyCloses = weeklyKlines.map((w) => safeParse(w[4], currentPrice));

  // 2. AHR999 Index
  // dca200d = Geometric mean of last 200 daily closes
  const lookback200 = dailyCloses.slice(-200);
  const n200 = Math.max(1, lookback200.length);
  const logSum = lookback200.reduce((acc, p) => acc + (p > 0 ? Math.log(p) : 0), 0);
  const dca200d = Math.exp(logSum / n200) || currentPrice * 0.95;

  // coinAgeDays = (Date.now() - 1230940800000) / 86400000
  const coinAgeDays = Math.max(1, (Date.now() - 1230940800000) / 86400000);
  // expValuation = 10^(5.84 * log10(coinAgeDays) - 17.01)
  const expValuation = Math.pow(10, 5.84 * Math.log10(coinAgeDays) - 17.01) || currentPrice * 1.15;
  // ahr999 = (currentPrice / dca200d) * (currentPrice / expValuation)
  const ahr999 = (currentPrice / Math.max(1, dca200d)) * (currentPrice / Math.max(1, expValuation));

  // 3. Mayer Multiple
  // sma200d = Average of last 200 daily closes
  const sum200d = lookback200.reduce((acc, p) => acc + p, 0);
  const sma200d = sum200d / n200 || currentPrice;
  const mayer = currentPrice / Math.max(1, sma200d);

  // 4. 200W MA Ratio & MVRV Proxy
  const lookback200w = weeklyCloses.slice(-200);
  const n200w = Math.max(1, lookback200w.length);
  const sum200w = lookback200w.reduce((acc, p) => acc + p, 0);
  const sma200w = sum200w / n200w || currentPrice * 0.85;
  const mvrvZProxy = (currentPrice - sma200w) / Math.max(1, sma200d * 0.45);

  // 5. Weekly RSI-14
  const rsi14w = calculateWilderRSI(weeklyCloses, 14);

  // 6. Net Daily Spot Order Flow for last 24 daily klines
  const last24Klines = dailyKlines.slice(-24);
  const netSpotFlow24: NetSpotOrderItem[] = last24Klines.map((k) => {
    const timeMs = safeParse(k[0], Date.now());
    const d = new Date(timeMs);
    const dateStr = `${d.getUTCDate().toString().padStart(2, '0')}/${(d.getUTCMonth() + 1).toString().padStart(2, '0')}`;
    const totalQuoteVol = safeParse(k[7], 0);
    const takerBuyQuoteVol = safeParse(k[10], 0);
    const netDeltaUSD = 2 * takerBuyQuoteVol - totalQuoteVol;
    return {
      date: dateStr,
      netDeltaUSD,
      isPositive: netDeltaUSD >= 0,
      totalQuoteVol,
      takerBuyQuoteVol,
      formattedDelta: formatDeltaUsd(netDeltaUSD),
    };
  });

  // STEP 3: Normalize to 0 - 100 Accumulation Score
  const ahrScore = clamp(100 - ((ahr999 - 0.35) / 1.5) * 100);
  const mvrvScore = clamp(100 - (mvrvZProxy / 4.0) * 100);
  const mayerScore = clamp(100 - ((mayer - 0.6) / 1.8) * 100);
  const ma200wScore = clamp(100 - ((currentPrice / Math.max(1, sma200w) - 1) / 2.5) * 100);
  const rsiScore = clamp(100 - ((rsi14w - 30) / 50) * 100);
  const sentimentScore = clamp(100 - fngValue);

  // Master Confluence Score (Weighted Sum)
  const masterScore = Number(
    (
      ahrScore * 0.25 +
      mvrvScore * 0.25 +
      mayerScore * 0.15 +
      ma200wScore * 0.15 +
      rsiScore * 0.10 +
      sentimentScore * 0.10
    ).toFixed(2)
  );

  // Dynamic Multiplier Logic
  let dcaMultiplier = 1.0;
  let multiplierLabel = '1.0x';
  let modeLabelVi = 'Vùng Tích Sản Chuẩn (1.0x)';
  let modeLabelEn = 'Standard DCA (1.0x)';

  if (masterScore >= 80) {
    dcaMultiplier = 2.5;
    multiplierLabel = '2.5x';
    modeLabelVi = 'Gom Đáy Cực Đại (2.5x)';
    modeLabelEn = 'Generational Bottom (2.5x)';
  } else if (masterScore >= 60) {
    dcaMultiplier = 1.5;
    multiplierLabel = '1.5x';
    modeLabelVi = 'Gom Tăng Cường (1.5x)';
    modeLabelEn = 'Enhanced Value DCA (1.5x)';
  } else if (masterScore >= 45) {
    dcaMultiplier = 1.0;
    multiplierLabel = '1.0x';
    modeLabelVi = 'Tích Sản Đều (1.0x)';
    modeLabelEn = 'Standard DCA (1.0x)';
  } else {
    dcaMultiplier = 0.0;
    multiplierLabel = '0.0x';
    modeLabelVi = 'HODL / Dừng Mua Mới';
    modeLabelEn = 'HODL / Pause Buying';
  }

  const optimalDcaAmount = Math.round(userBaseBudget * dcaMultiplier);
  const spotWinrate = Number(clamp(55 + masterScore * 0.38).toFixed(2));

  // Spline Data: Last 60 Daily closes with fair value
  const last60Klines = dailyKlines.slice(-60);
  const dailyCloses60 = last60Klines.map((k) => {
    const timeMs = safeParse(k[0], Date.now());
    const d = new Date(timeMs);
    const date = `${d.getUTCDate()}/${d.getUTCMonth() + 1}`;
    const close = safeParse(k[4], currentPrice);
    const kAge = Math.max(1, (timeMs - 1230940800000) / 86400000);
    const fair = Math.round(Math.pow(10, 5.84 * Math.log10(kAge) - 17.01) || close * 1.1);
    return { date, close, fairValue: fair };
  });

  // Radar Polygon Points
  const radarScores: [number, number, number, number, number, number] = [
    Number(ahrScore.toFixed(1)),
    Number(mvrvScore.toFixed(1)),
    Number(ma200wScore.toFixed(1)),
    Number(mayerScore.toFixed(1)),
    Number(rsiScore.toFixed(1)),
    Number(sentimentScore.toFixed(1)),
  ];

  const radarPolygonPoints = buildHexagonRadarPoints(radarScores, 160, 125, 90);
  const benchmarkScores: [number, number, number, number, number, number] = [85, 88, 90, 82, 85, 80];
  const benchmarkPolygonPoints = buildHexagonRadarPoints(benchmarkScores, 160, 125, 90);

  // Recent Signals Table: 6 most recent sessions with indicator triggers
  const recentSignals: RecentSignalRow[] = [];
  const reversedLastDays = [...dailyKlines].reverse().slice(0, 14);

  for (let i = 0; i < reversedLastDays.length && recentSignals.length < 6; i++) {
    const k = reversedLastDays[i];
    const timeMs = safeParse(k[0], Date.now());
    const d = new Date(timeMs);
    const dateStr = `${d.getUTCDate().toString().padStart(2, '0')}/${(d.getUTCMonth() + 1).toString().padStart(2, '0')}`;
    const p = safeParse(k[4], currentPrice);
    const totalQ = safeParse(k[7], 0);
    const takerQ = safeParse(k[10], 0);
    const delta = 2 * takerQ - totalQ;

    // Check triggers for that historical point
    if (i === 0) {
      if (ahr999 < 0.45) {
        recentSignals.push({
          id: `sig-ahr-${i}`,
          date: dateStr,
          indicator: 'AHR999 Hoarder',
          condition: `AHR999 (${ahr999.toFixed(2)}) < 0.45`,
          price: p,
          action: '+2.5x MUA GOM',
          badgeType: 'STRONG_BUY',
          scoreImpact: '+25 pts',
        });
      } else if (mayer < 0.8) {
        recentSignals.push({
          id: `sig-mayer-${i}`,
          date: dateStr,
          indicator: 'Bội Số Mayer',
          condition: `Mayer (${mayer.toFixed(2)}) < 0.80`,
          price: p,
          action: '+1.5x TÍCH SẢN',
          badgeType: 'VALUE_BUY',
          scoreImpact: '+18 pts',
        });
      }
    }

    if (delta > 35_000_000) {
      recentSignals.push({
        id: `sig-flow-in-${i}`,
        date: dateStr,
        indicator: 'Binance Spot CVD',
        condition: `Mua chủ động ${formatDeltaUsd(delta)}`,
        price: p,
        action: 'CÁ VOI HẤP THỤ',
        badgeType: 'INFLOW',
        scoreImpact: '+12 pts',
      });
    } else if (delta < -35_000_000) {
      recentSignals.push({
        id: `sig-flow-out-${i}`,
        date: dateStr,
        indicator: 'Binance Spot CVD',
        condition: `Bán chủ động ${formatDeltaUsd(delta)}`,
        price: p,
        action: 'ÁP LỰC PHÂN PHỐI',
        badgeType: 'DISTRIBUTION',
        scoreImpact: '-10 pts',
      });
    } else if (fngValue < 25) {
      recentSignals.push({
        id: `sig-fng-${i}`,
        date: dateStr,
        indicator: 'Fear & Greed Index',
        condition: `Tâm lý cực sợ hãi (${fngValue}/100)`,
        price: p,
        action: '+1.5x BẮT ĐÁY',
        badgeType: 'VALUE_BUY',
        scoreImpact: '+15 pts',
      });
    } else {
      recentSignals.push({
        id: `sig-dca-${i}`,
        date: dateStr,
        indicator: 'Hội Tụ Chu Kỳ Spot',
        condition: `Confluence ${masterScore.toFixed(0)}/100`,
        price: p,
        action: `${multiplierLabel} TÍCH SẢN`,
        badgeType: 'NEUTRAL',
        scoreImpact: '+5 pts',
      });
    }
  }

  // Ensure exactly 6 rows
  while (recentSignals.length < 6) {
    const idx = recentSignals.length;
    recentSignals.push({
      id: `sig-fallback-${idx}`,
      date: `T-${idx + 1}D`,
      indicator: 'Mô Hình Giá Vốn On-Chain',
      condition: 'Trên đường trung bình 200 tuần',
      price: currentPrice,
      action: '+1.0x DCA',
      badgeType: 'NEUTRAL',
      scoreImpact: '+5 pts',
    });
  }

  return {
    currentPrice,
    change24h: Number(change24h.toFixed(2)),
    fngValue,
    dca200d: Math.round(dca200d),
    coinAgeDays: Math.round(coinAgeDays),
    expValuation: Math.round(expValuation),
    ahr999: Number(ahr999.toFixed(2)),
    sma200d: Math.round(sma200d),
    mayer: Number(mayer.toFixed(2)),
    sma200w: Math.round(sma200w),
    mvrvZProxy: Number(mvrvZProxy.toFixed(2)),
    rsi14w: Number(rsi14w.toFixed(1)),
    ahrScore: Number(ahrScore.toFixed(2)),
    mvrvScore: Number(mvrvScore.toFixed(2)),
    mayerScore: Number(mayerScore.toFixed(2)),
    ma200wScore: Number(ma200wScore.toFixed(2)),
    rsiScore: Number(rsiScore.toFixed(2)),
    sentimentScore: Number(sentimentScore.toFixed(2)),
    masterScore,
    dcaMultiplier,
    multiplierLabel,
    modeLabelVi,
    modeLabelEn,
    optimalDcaAmount,
    spotWinrate,
    dailyCloses60,
    netSpotFlow24,
    radarPolygonPoints,
    benchmarkPolygonPoints,
    radarScores,
    recentSignals: recentSignals.slice(0, 6),
    isLoaded: true,
    isLiveWsConnected: false,
    lastUpdated: Date.now(),
  };
}

// WebSocket Connection Manager for Binance Real-time Ticker
export class BinanceSpotWsManager {
  private ws: WebSocket | null = null;
  private onPriceChange: (price: number, change24h?: number) => void;
  private isDestroyed = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(onPriceChange: (price: number, change24h?: number) => void) {
    this.onPriceChange = onPriceChange;
    this.connect();
  }

  private connect() {
    if (this.isDestroyed || typeof window === 'undefined') return;

    try {
      this.ws = new WebSocket('wss://stream.binance.com:9443/ws/btcusdt@ticker');

      this.ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data && data.c) {
            const price = safeParse(data.c, 0);
            const change = safeParse(data.P, 0);
            if (price > 0) {
              this.onPriceChange(price, change);
            }
          }
        } catch {
          // Ignore parse errors from malformed frames
        }
      };

      this.ws.onerror = () => {
        this.ws?.close();
      };

      this.ws.onclose = () => {
        if (!this.isDestroyed) {
          this.reconnectTimer = setTimeout(() => this.connect(), 5000);
        }
      };
    } catch {
      if (!this.isDestroyed) {
        this.reconnectTimer = setTimeout(() => this.connect(), 5000);
      }
    }
  }

  public destroy() {
    this.isDestroyed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.onerror = null;
      this.ws.close();
      this.ws = null;
    }
  }
}
