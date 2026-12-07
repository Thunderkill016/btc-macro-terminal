export const URPD_MIN_USD = 0;
export const URPD_MAX_USD = 130_000;
export const URPD_BIN_SIZE_USD = 2_000;
export const URPD_BIN_COUNT = 65; // $0 to $130K in $2,000 steps
const CIRCULATING_BTC_EST = 19_820_000;

export interface UrpdObservationPoint {
  date?: string;
  priceUsd: number;
  volumeQuoteUsd?: number | null;
  realizedCapUsd?: number | null;
}

export interface UrpdLiteBin {
  index: number;
  binLow: number;
  binHigh: number;
  binMid: number;
  label: string;
  supplyPct: number;
  btcEstimate: number;
  isSupport: boolean;
}

export interface UrpdLiteWallSummary {
  index: number;
  binLow: number;
  binHigh: number;
  label: string;
  supplyPct: number;
  btcEstimate: number;
}

export interface UrpdLiteResult {
  spotPriceUsd: number;
  bins: UrpdLiteBin[];
  strongestSupportWall: UrpdLiteWallSummary | null;
  strongestResistanceWall: UrpdLiteWallSummary | null;
  supplyInProfitPct: number;
  sampleDays: number;
  methodologyTag: string;
}

function formatBinLabel(binLow: number, binHigh: number): string {
  return `$${Math.round(binLow / 1000)}k–$${Math.round(binHigh / 1000)}k`;
}

/**
 * Computes a zero-cost URPD Lite (65 bins, $2,000 width, $0–$130K) cost-basis
 * supply distribution using spot price, spot quote volume, Realized Cap changes,
 * and exponential UTXO age-decay weighting.
 */
export function computeUrpdLiteDistribution(
  spotPriceUsd: number,
  points: UrpdObservationPoint[]
): UrpdLiteResult {
  const safeSpot = Number.isFinite(spotPriceUsd) && spotPriceUsd > 1000 ? spotPriceUsd : 68000;
  const valid = points.filter((p) => Number.isFinite(p.priceUsd) && p.priceUsd > 500);
  const rawWeights = new Float64Array(URPD_BIN_COUNT);

  const vols = valid
    .map((p) => (p.volumeQuoteUsd != null && Number.isFinite(p.volumeQuoteUsd) && p.volumeQuoteUsd > 0 ? p.volumeQuoteUsd : null))
    .filter((v): v is number => v !== null);
  const meanVol =
    vols.length > 0 ? vols.reduce((a, b) => a + b, 0) / vols.length : 1;

  const totalN = valid.length;
  const halfLifeDays = 420;
  let prevRealizedCap: number | null = null;

  for (let i = 0; i < totalN; i++) {
    const pt = valid[i];
    const ageDays = Math.max(0, totalN - 1 - i);
    const decay = Math.exp((-Math.LN2 * ageDays) / halfLifeDays);

    const volRatio =
      pt.volumeQuoteUsd != null && Number.isFinite(pt.volumeQuoteUsd) && pt.volumeQuoteUsd > 0 && meanVol > 0
        ? Math.min(3.0, Math.max(0.25, pt.volumeQuoteUsd / meanVol))
        : 1.0;

    let realizedImpulse = 0.25;
    if (pt.realizedCapUsd != null && Number.isFinite(pt.realizedCapUsd) && pt.realizedCapUsd > 0) {
      if (prevRealizedCap !== null && prevRealizedCap > 0) {
        const relDelta = Math.abs(pt.realizedCapUsd - prevRealizedCap) / prevRealizedCap;
        realizedImpulse = Math.min(2.5, 0.25 + relDelta * 120);
      }
      prevRealizedCap = pt.realizedCapUsd;
    }

    const impulse = decay * (0.45 + 0.55 * volRatio) * (0.75 + realizedImpulse);
    const clampedPx = Math.max(URPD_MIN_USD, Math.min(URPD_MAX_USD - 1, pt.priceUsd));
    const idx = Math.max(0, Math.min(URPD_BIN_COUNT - 1, Math.floor(clampedPx / URPD_BIN_SIZE_USD)));

    // Smooth intra-day trading spread across primary bin + immediate neighbors
    rawWeights[idx] += impulse * 0.68;
    if (idx > 0) rawWeights[idx - 1] += impulse * 0.16;
    if (idx < URPD_BIN_COUNT - 1) rawWeights[idx + 1] += impulse * 0.16;
  }

  let totalWeight = 0;
  for (let b = 0; b < URPD_BIN_COUNT; b++) {
    totalWeight += rawWeights[b];
  }

  if (totalWeight <= 0) {
    const fallbackIdx = Math.max(0, Math.min(URPD_BIN_COUNT - 1, Math.floor(safeSpot / URPD_BIN_SIZE_USD)));
    rawWeights[fallbackIdx] = 1;
    totalWeight = 1;
  }

  const bins: UrpdLiteBin[] = [];
  let strongestSupportWall: UrpdLiteWallSummary | null = null;
  let strongestResistanceWall: UrpdLiteWallSummary | null = null;
  let supplyInProfitPct = 0;

  for (let b = 0; b < URPD_BIN_COUNT; b++) {
    const binLow = b * URPD_BIN_SIZE_USD;
    const binHigh = binLow + URPD_BIN_SIZE_USD;
    const binMid = binLow + URPD_BIN_SIZE_USD / 2;
    const supplyPct = Number(((rawWeights[b] / totalWeight) * 100).toFixed(2));
    const btcEstimate = Math.round((rawWeights[b] / totalWeight) * CIRCULATING_BTC_EST);
    const isSupport = binMid <= safeSpot;

    if (isSupport) {
      supplyInProfitPct += (rawWeights[b] / totalWeight) * 100;
      if (!strongestSupportWall || supplyPct > strongestSupportWall.supplyPct) {
        strongestSupportWall = {
          index: b,
          binLow,
          binHigh,
          label: formatBinLabel(binLow, binHigh),
          supplyPct,
          btcEstimate,
        };
      }
    } else {
      if (!strongestResistanceWall || supplyPct > strongestResistanceWall.supplyPct) {
        strongestResistanceWall = {
          index: b,
          binLow,
          binHigh,
          label: formatBinLabel(binLow, binHigh),
          supplyPct,
          btcEstimate,
        };
      }
    }

    bins.push({
      index: b,
      binLow,
      binHigh,
      binMid,
      label: formatBinLabel(binLow, binHigh),
      supplyPct,
      btcEstimate,
      isSupport,
    });
  }

  return {
    spotPriceUsd: Math.round(safeSpot),
    bins,
    strongestSupportWall,
    strongestResistanceWall,
    supplyInProfitPct: Number(Math.max(0, Math.min(100, supplyInProfitPct)).toFixed(1)),
    sampleDays: totalN,
    methodologyTag: 'URPD Lite (Ước lượng Volume × Realized Cap)',
  };
}
