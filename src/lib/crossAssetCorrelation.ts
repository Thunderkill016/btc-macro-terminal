/**
 * Pure deterministic Cross-Asset Pearson Correlation & Regime Matrix engine.
 * Zero fabricated numbers — computes strictly from aligned live series in store.
 */

import type {
  CandlestickData,
  LiveFredMacroSnapshot,
  LiveStablecoinLiquiditySnapshot,
  MacroData,
} from '../types';
import type { RealFxCryptoPrices } from '../infrastructure/api/realDataService';

export interface CorrelationMatrixRow {
  id: string;
  assetLabelVi: string;
  windowLabel: string;
  metricType: 'PEARSON_R' | 'DIRECTIONAL_30D';
  value: number | null;
  valueText: string;
  sampleCount: number;
  regimeLabelVi: string;
  tone: 'positive' | 'negative' | 'neutral';
  interpretationVi: string;
}

export function computePearsonCorrelation(xs: number[], ys: number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 5) return null;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(xs[i]) || !Number.isFinite(ys[i])) return null;
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const denom = Math.sqrt(denX * denY);
  if (denom <= 1e-12) return null;
  return Math.max(-1, Math.min(1, num / denom));
}

function nearestPriceOnOrBefore(
  candleMap: Array<{ time: string; close: number }>,
  targetDate: string
): number | null {
  for (let i = candleMap.length - 1; i >= 0; i--) {
    if (candleMap[i].time <= targetDate) return candleMap[i].close;
  }
  return null;
}

function classifyPearson(r: number, expectedSign: 'pos' | 'neg'): { label: string; tone: 'positive' | 'negative' | 'neutral' } {
  const abs = Math.abs(r);
  if (abs < 0.2) return { label: 'Tách pha độc lập', tone: 'neutral' };
  if (r > 0) {
    return {
      label: abs >= 0.55 ? 'Đồng pha mạnh' : 'Đồng pha vừa',
      tone: expectedSign === 'pos' ? 'positive' : 'negative',
    };
  }
  return {
    label: abs >= 0.55 ? 'Nghịch pha mạnh' : 'Nghịch pha vừa',
    tone: expectedSign === 'neg' ? 'positive' : 'negative',
  };
}

export function buildCrossAssetCorrelationMatrix(params: {
  candles: CandlestickData[];
  fredMacro: LiveFredMacroSnapshot | null;
  stablecoinLiquidity: LiveStablecoinLiquiditySnapshot | null;
  macro: MacroData;
  realPrices: RealFxCryptoPrices | null;
}): CorrelationMatrixRow[] {
  const { candles, fredMacro, stablecoinLiquidity, macro, realPrices } = params;
  const sortedCandles = [...candles]
    .filter((c) => c.time && Number.isFinite(c.close) && c.close > 0)
    .sort((a, b) => a.time.localeCompare(b.time));

  const rows: CorrelationMatrixRow[] = [];

  // 1. BTC vs Fed Net Liquidity (WALCL - TGA - RRP) over aligned 52W series
  const netLiqHist = fredMacro?.netLiquidityHistory52W || [];
  if (netLiqHist.length >= 6 && sortedCandles.length >= 10) {
    const btcVals: number[] = [];
    const liqVals: number[] = [];
    for (const pt of netLiqHist) {
      const p = nearestPriceOnOrBefore(sortedCandles, pt.date);
      if (p != null && Number.isFinite(pt.netLiqTrillions)) {
        btcVals.push(p);
        liqVals.push(pt.netLiqTrillions);
      }
    }
    const r = computePearsonCorrelation(btcVals, liqVals);
    if (r != null) {
      const cls = classifyPearson(r, 'pos');
      rows.push({
        id: 'fed_net_liq',
        assetLabelVi: 'Fed Net Liquidity (WALCL−TGA−RRP)',
        windowLabel: `${btcVals.length} tuần`,
        metricType: 'PEARSON_R',
        value: r,
        valueText: `${r >= 0 ? '+' : ''}${r.toFixed(2)}`,
        sampleCount: btcVals.length,
        regimeLabelVi: cls.label,
        tone: cls.tone,
        interpretationVi:
          r >= 0.25
            ? 'BTC bám theo chu kỳ bơm/rút thanh khoản ròng của Fed.'
            : r <= -0.25
            ? 'BTC đang vận động ngược thanh khoản Fed ngắn hạn (do yếu tố nội tại ETF/halving).'
            : 'Tương quan thanh khoản ngắn hạn trung tính.',
      });
    }
  }

  // 2. BTC vs CBOE VIX (90D daily aligned)
  const vixHist = fredMacro?.vixHistory90D || [];
  if (vixHist.length >= 10 && sortedCandles.length >= 10) {
    const btcVals: number[] = [];
    const vixVals: number[] = [];
    for (const pt of vixHist) {
      const p = nearestPriceOnOrBefore(sortedCandles, pt.date);
      if (p != null && Number.isFinite(pt.value)) {
        btcVals.push(p);
        vixVals.push(pt.value);
      }
    }
    const r = computePearsonCorrelation(btcVals, vixVals);
    if (r != null) {
      const cls = classifyPearson(r, 'neg');
      rows.push({
        id: 'cboe_vix',
        assetLabelVi: 'CBOE VIX (Tâm lý sợ hãi Mỹ)',
        windowLabel: `${btcVals.length} ngày`,
        metricType: 'PEARSON_R',
        value: r,
        valueText: `${r >= 0 ? '+' : ''}${r.toFixed(2)}`,
        sampleCount: btcVals.length,
        regimeLabelVi: cls.label,
        tone: cls.tone,
        interpretationVi:
          r <= -0.25
            ? 'BTC phản ứng như tài sản risk-on: VIX tăng vọt gây sức ép bán chéo.'
            : 'BTC tương đối bền bỉ trước dao động biến động chứng khoán Mỹ.',
      });
    }
  }

  // 3. BTC vs Stablecoin Total Supply (180D DeFiLlama)
  const stableHist = stablecoinLiquidity?.history180d || [];
  if (stableHist.length >= 10 && sortedCandles.length >= 10) {
    const btcVals: number[] = [];
    const stbVals: number[] = [];
    for (const pt of stableHist) {
      const p = nearestPriceOnOrBefore(sortedCandles, pt.date);
      if (p != null && Number.isFinite(pt.billionsUsd)) {
        btcVals.push(p);
        stbVals.push(pt.billionsUsd);
      }
    }
    const r = computePearsonCorrelation(btcVals, stbVals);
    if (r != null) {
      const cls = classifyPearson(r, 'pos');
      rows.push({
        id: 'stablecoin_supply',
        assetLabelVi: 'Tổng cung Stablecoin (DeFiLlama)',
        windowLabel: `${btcVals.length} ngày`,
        metricType: 'PEARSON_R',
        value: r,
        valueText: `${r >= 0 ? '+' : ''}${r.toFixed(2)}`,
        sampleCount: btcVals.length,
        regimeLabelVi: cls.label,
        tone: cls.tone,
        interpretationVi:
          r >= 0.35
            ? 'Nguồn tiền chờ mua (dry powder) trên chuỗi đồng pha mạnh với giá BTC.'
            : 'Tốc độ đúc Stablecoin và giá BTC chưa đồng pha tuyến tính trong cửa sổ này.',
      });
    }
  }

  // 4. 30D Directional Snapshots for DXY, US 10Y, Gold Ratio (explicitly tagged, never fabricated Pearson r)
  const dxy30d = fredMacro?.dxy30dChangePct ?? macro.dxyChange30d;
  if (Number.isFinite(dxy30d)) {
    rows.push({
      id: 'dxy_30d',
      assetLabelVi: 'Chỉ số USD Broad (DXY · Δ30N)',
      windowLabel: '30 ngày',
      metricType: 'DIRECTIONAL_30D',
      value: dxy30d,
      valueText: `${dxy30d >= 0 ? '+' : ''}${dxy30d.toFixed(2)}%`,
      sampleCount: 1,
      regimeLabelVi: dxy30d > 1 ? 'Áp lực USD mạnh' : dxy30d < -1 ? 'Hỗ trợ USD yếu' : 'Đi ngang',
      tone: dxy30d > 1 ? 'negative' : dxy30d < -1 ? 'positive' : 'neutral',
      interpretationVi:
        dxy30d > 1
          ? 'Đồng USD mạnh lên trong 30 ngày tạo lực cản định giá BTC & Vàng.'
          : dxy30d < -1
          ? 'Đồng USD suy yếu là gió thuận cho BTC và hàng hóa quốc tế.'
          : 'Biến động tỷ giá USD chưa tạo cú sốc định giá.',
    });
  }

  const us10y = fredMacro?.us10yYieldPct ?? macro.us10y;
  if (Number.isFinite(us10y)) {
    rows.push({
      id: 'us10y_level',
      assetLabelVi: 'Lợi suất Trái phiếu Mỹ 10Y',
      windowLabel: 'Hiện tại',
      metricType: 'DIRECTIONAL_30D',
      value: us10y,
      valueText: `${us10y.toFixed(2)}%`,
      sampleCount: 1,
      regimeLabelVi: us10y >= 4.5 ? 'Chiết khấu cao' : us10y <= 3.7 ? 'Dễ thở' : 'Trung tính',
      tone: us10y >= 4.5 ? 'negative' : us10y <= 3.7 ? 'positive' : 'neutral',
      interpretationVi: 'Lợi suất phi rủi ro dài hạn quyết định chi phí cơ hội nắm giữ tài sản không trả cổ tức.',
    });
  }

  if (realPrices?.btcGoldRatio != null && realPrices?.btcGoldSma200D != null && realPrices.btcGoldSma200D > 0) {
    const mayer = realPrices.btcGoldRatio / realPrices.btcGoldSma200D;
    rows.push({
      id: 'btc_gold_ratio',
      assetLabelVi: 'Tỷ lệ BTC / Vàng (PAXG) vs SMA200',
      windowLabel: '200 ngày',
      metricType: 'DIRECTIONAL_30D',
      value: mayer,
      valueText: `${realPrices.btcGoldRatio.toFixed(1)} oz (${mayer.toFixed(2)}×)`,
      sampleCount: 200,
      regimeLabelVi: mayer < 0.85 ? 'Chiết khấu vs Vàng' : mayer > 1.25 ? 'Vượt trội mạnh' : 'Cân bằng',
      tone: mayer < 0.85 ? 'positive' : 'neutral',
      interpretationVi:
        mayer < 0.85
          ? 'Bitcoin đang định giá thấp tương đối so với Vàng theo trung bình 200 ngày.'
          : 'Tỷ lệ sức mạnh tương đối BTC/Vàng vận động quanh vùng cân bằng chu kỳ.',
    });
  }

  return rows;
}
