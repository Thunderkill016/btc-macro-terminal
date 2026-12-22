/**
 * ==============================================================================
 * v4.3 — Edge-Proxied Mempool Network & Derivatives Microstructure Service
 * ==============================================================================
 * Eliminates browser-side CORS/451/403 & ERR_CONNECTION_RESET console errors in
 * geo-restricted regions (e.g. US) by serving Mempool mining/fee telemetry and
 * Whale-vs-Retail derivatives positioning via 60s SWR-cached Edge endpoints.
 * Strictly obeys Cloudflare Workers <= 4 concurrent outbound sockets per batch.
 */

export interface EdgeMempoolNetworkPayload {
  fastestFee: number;
  halfHourFee: number;
  economyFee: number;
  minimumFee: number;
  difficultyChange: number;
  estimatedRetargetDate: number;
  hashrateEh: number;
  hashSma30D: number;
  hashSma60D: number;
  hashRibbonsStatus: 'CAPITULATION' | 'RECOVERY' | 'EXPANSION';
  hashRibbonsStatusVi: string;
  hashRibbonsDiffPct: number;
  hasDifficultyLive?: boolean;
  hashrateSource?: 'mempool_3d_live' | 'd1_lkg' | 'fallback_model';
  is_fallback?: boolean;
  source: 'mempool_edge_live' | 'fallback_model';
  fetchedAtUtc: string;
}

export interface EdgeDerivativesMicrostructurePayload {
  topPositionLongPct: number;
  retailAccountLongPct: number;
  perpTakerBuyPct7D: number;
  source: 'okx_edge_live' | 'binance_edge_live' | 'fallback_model';
  fetchedAtUtc: string;
}

async function fetchJsonSafe(url: string, timeoutMs = 4500): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'BTCQuantAnalytics/4.3',
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function resolveHashRibbonsWithHysteresis(params: {
  hrVals: number[];
  fallbackHashrateEh: number;
  previous?: Pick<
    EdgeMempoolNetworkPayload,
    'hashSma30D' | 'hashSma60D' | 'hashRibbonsStatus' | 'hashRibbonsStatusVi' | 'hashRibbonsDiffPct'
  > | null;
}): {
  hashSma30D: number;
  hashSma60D: number;
  hashRibbonsStatus: EdgeMempoolNetworkPayload['hashRibbonsStatus'];
  hashRibbonsStatusVi: string;
  hashRibbonsDiffPct: number;
} {
  const { hrVals, fallbackHashrateEh, previous } = params;
  // Missing-Data Freeze: if mempool 1y history transiently fails, keep previous valid regime
  if (hrVals.length < 60) {
    if (previous && previous.hashSma30D > 0 && previous.hashSma60D > 0) {
      return {
        hashSma30D: previous.hashSma30D,
        hashSma60D: previous.hashSma60D,
        hashRibbonsStatus: previous.hashRibbonsStatus,
        hashRibbonsStatusVi: previous.hashRibbonsStatusVi,
        hashRibbonsDiffPct: previous.hashRibbonsDiffPct,
      };
    }
    return {
      hashSma30D: fallbackHashrateEh,
      hashSma60D: fallbackHashrateEh,
      hashRibbonsStatus: 'EXPANSION',
      hashRibbonsStatusVi: 'Mạng Lưới Mở Rộng Ổn Định',
      hashRibbonsDiffPct: 0,
    };
  }

  const avg30 = hrVals.slice(-30).reduce((a, b) => a + b, 0) / 30;
  const avg60 = hrVals.slice(-60).reduce((a, b) => a + b, 0) / 60;
  const hashSma30D = Number((avg30 / 1e18).toFixed(1));
  const hashSma60D = Number((avg60 / 1e18).toFixed(1));
  const hashRibbonsDiffPct = Number((((avg30 - avg60) / Math.max(1, avg60)) * 100).toFixed(2));

  // Hysteresis deadband ±0.5% prevents rapid oscillation between CAPITULATION and RECOVERY/EXPANSION
  const prevStatus = previous?.hashRibbonsStatus;
  let hashRibbonsStatus: EdgeMempoolNetworkPayload['hashRibbonsStatus'];
  if (hashRibbonsDiffPct <= -0.5) {
    hashRibbonsStatus = 'CAPITULATION';
  } else if (hashRibbonsDiffPct >= 0.5) {
    hashRibbonsStatus = hashRibbonsDiffPct <= 2.0 ? 'RECOVERY' : 'EXPANSION';
  } else if (prevStatus) {
    hashRibbonsStatus = prevStatus;
  } else {
    hashRibbonsStatus = hashRibbonsDiffPct < 0 ? 'CAPITULATION' : 'RECOVERY';
  }

  const hashRibbonsStatusVi =
    hashRibbonsStatus === 'CAPITULATION'
      ? 'Thợ Đào Đầu Hàng (Vùng Gom Sâu)'
      : hashRibbonsStatus === 'RECOVERY'
      ? 'Tín Hiệu Mua Hash Ribbons (Recovery Cross)'
      : 'Mạng Lưới Mở Rộng Ổn Định';

  return {
    hashSma30D,
    hashSma60D,
    hashRibbonsStatus,
    hashRibbonsStatusVi,
    hashRibbonsDiffPct,
  };
}

/**
 * Fetches live Mempool fees, difficulty retarget & Hash Ribbons (30D vs 60D SMA)
 * in a single 4-socket batch from Cloudflare Edge.
 */
export async function fetchLiveMempoolNetworkSnapshot(
  previous?: EdgeMempoolNetworkPayload | null
): Promise<EdgeMempoolNetworkPayload> {
  const nowIso = new Date().toISOString();
  // Stagger into two <= 2-socket batches to avoid mempool.space per-IP burst throttling on Edge
  let [fees, diff] = await Promise.all([
    fetchJsonSafe('https://mempool.space/api/v1/fees/recommended', 5500),
    fetchJsonSafe('https://mempool.space/api/v1/difficulty-adjustment', 5500),
  ]);
  if (typeof diff?.difficultyChange !== 'number' || !Number.isFinite(diff.difficultyChange)) {
    diff = await fetchJsonSafe('https://mempool.space/api/v1/difficulty-adjustment', 5000);
  }
  const [hr3d, hr1y] = await Promise.all([
    fetchJsonSafe('https://mempool.space/api/v1/mining/hashrate/3d', 5000),
    fetchJsonSafe('https://mempool.space/api/v1/mining/hashrate/1y', 5500),
  ]);

  const hasDifficultyLive =
    typeof diff?.difficultyChange === 'number' && Number.isFinite(diff.difficultyChange);
  const hasLiveHashrate = Number.isFinite(Number(hr3d?.currentHashrate)) && Number(hr3d?.currentHashrate) > 0;
  const anyLive = Boolean(fees?.fastestFee || hasDifficultyLive || hasLiveHashrate);
  const prevHashrateEh = previous?.hashrateEh && previous.hashrateEh > 0 ? previous.hashrateEh : null;
  const hashrateEh = hasLiveHashrate
    ? Number((Number(hr3d.currentHashrate) / 1e18).toFixed(1))
    : prevHashrateEh ?? 0;
  const hashrateSource: EdgeMempoolNetworkPayload['hashrateSource'] = hasLiveHashrate
    ? 'mempool_3d_live'
    : prevHashrateEh != null
    ? 'd1_lkg'
    : 'fallback_model';
  const isFallback = !anyLive || !hasLiveHashrate || !hasDifficultyLive;

  const hashrates = Array.isArray(hr1y?.hashrates) ? hr1y.hashrates : [];
  const hrVals: number[] = hashrates
    .map((h: any) => Number(h?.avgHashrate) || 0)
    .filter((v: number) => v > 0);
  const { hashSma30D, hashSma60D, hashRibbonsStatus, hashRibbonsStatusVi, hashRibbonsDiffPct } =
    resolveHashRibbonsWithHysteresis({ hrVals, fallbackHashrateEh: hashrateEh, previous });

  return {
    fastestFee: Number(fees?.fastestFee) || previous?.fastestFee || 3,
    halfHourFee: Number(fees?.halfHourFee) || previous?.halfHourFee || 2,
    economyFee: Number(fees?.economyFee) || previous?.economyFee || 1.5,
    minimumFee: Number(fees?.minimumFee) || previous?.minimumFee || 1,
    difficultyChange: hasDifficultyLive
      ? Number(diff.difficultyChange.toFixed(2))
      : previous?.difficultyChange ?? 0,
    estimatedRetargetDate:
      Number(diff?.estimatedRetargetDate) || previous?.estimatedRetargetDate || Date.now() + 5 * 86400_000,
    hashrateEh,
    hashSma30D,
    hashSma60D,
    hashRibbonsStatus,
    hashRibbonsStatusVi,
    hashRibbonsDiffPct,
    hasDifficultyLive,
    hashrateSource,
    is_fallback: isFallback,
    source: anyLive ? 'mempool_edge_live' : 'fallback_model',
    fetchedAtUtc: nowIso,
  };
}

/**
 * Fetches live Whale-vs-Retail Positioning & Perp Taker Flow server-side (<= 3 sockets).
 * Uses globally reachable OKX Rubik public institutional endpoints first, with Binance fallback.
 */
export async function fetchLiveDerivativesMicrostructureSnapshot(): Promise<EdgeDerivativesMicrostructurePayload> {
  const nowIso = new Date().toISOString();
  let topPositionLongPct = 58.6;
  let retailAccountLongPct = 52.1;
  let perpTakerBuyPct7D = 49.4;
  let source: EdgeDerivativesMicrostructurePayload['source'] = 'fallback_model';

  // Batch 1 (3 sockets): OKX Rubik Institutional Positioning & Taker Volume (works from all CF colos)
  const [okxTopPos, okxGlobalAcc, okxTaker] = await Promise.all([
    fetchJsonSafe(
      'https://www.okx.com/api/v5/rubik/stat/contracts/long-short-account-ratio-contract-top-trader?instId=BTC-USDT-SWAP&period=1D',
      4500
    ),
    fetchJsonSafe(
      'https://www.okx.com/api/v5/rubik/stat/contracts/long-short-account-ratio?ccy=BTC&period=1D',
      4500
    ),
    fetchJsonSafe(
      'https://www.okx.com/api/v5/rubik/stat/taker-volume-contract?instId=BTC-USDT-SWAP&period=1D&unit=2',
      4500
    ),
  ]);

  // OKX returns ratio = Long / Short -> Long % = ratio / (1 + ratio) * 100
  const topRow = Array.isArray(okxTopPos?.data) ? okxTopPos.data[0] : null;
  if (topRow && topRow.length >= 2) {
    const ratio = parseFloat(String(topRow[1]));
    if (Number.isFinite(ratio) && ratio > 0.1 && ratio < 20) {
      topPositionLongPct = Number(((ratio / (1 + ratio)) * 100).toFixed(2));
      source = 'okx_edge_live';
    }
  }

  const accRow = Array.isArray(okxGlobalAcc?.data) ? okxGlobalAcc.data[0] : null;
  if (accRow && accRow.length >= 2) {
    const ratio = parseFloat(String(accRow[1]));
    if (Number.isFinite(ratio) && ratio > 0.1 && ratio < 20) {
      retailAccountLongPct = Number(((ratio / (1 + ratio)) * 100).toFixed(2));
      source = 'okx_edge_live';
    }
  }

  const takerRows = Array.isArray(okxTaker?.data) ? okxTaker.data.slice(0, 7) : [];
  if (takerRows.length > 0) {
    let buySum = 0;
    let sellSum = 0;
    for (const r of takerRows) {
      // OKX taker-volume-contract row: [ts, sellVol, buyVol]
      const sellV = parseFloat(String(r?.[1] ?? '0'));
      const buyV = parseFloat(String(r?.[2] ?? '0'));
      if (Number.isFinite(sellV) && Number.isFinite(buyV)) {
        sellSum += sellV;
        buySum += buyV;
      }
    }
    if (buySum + sellSum > 0) {
      perpTakerBuyPct7D = Number(((buySum / (buySum + sellSum)) * 100).toFixed(2));
      source = 'okx_edge_live';
    }
  }

  // Fallback Batch (only if OKX returned nothing)
  if (source === 'fallback_model') {
    const [bTop, bAcc, bTaker] = await Promise.all([
      fetchJsonSafe(
        'https://fapi.binance.com/futures/data/topLongShortPositionRatio?symbol=BTCUSDT&period=1d&limit=5',
        3500
      ),
      fetchJsonSafe(
        'https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol=BTCUSDT&period=1d&limit=5',
        3500
      ),
      fetchJsonSafe(
        'https://fapi.binance.com/futures/data/takerlongshortRatio?symbol=BTCUSDT&period=1d&limit=7',
        3500
      ),
    ]);
    if (Array.isArray(bTop) && bTop.length > 0) {
      const pct = parseFloat(bTop[bTop.length - 1]?.longAccount) * 100;
      if (Number.isFinite(pct) && pct > 5 && pct < 95) {
        topPositionLongPct = Number(pct.toFixed(2));
        source = 'binance_edge_live';
      }
    }
    if (Array.isArray(bAcc) && bAcc.length > 0) {
      const pct = parseFloat(bAcc[bAcc.length - 1]?.longAccount) * 100;
      if (Number.isFinite(pct) && pct > 5 && pct < 95) {
        retailAccountLongPct = Number(pct.toFixed(2));
        source = 'binance_edge_live';
      }
    }
    if (Array.isArray(bTaker) && bTaker.length > 0) {
      let buySum = 0;
      let sellSum = 0;
      for (const r of bTaker) {
        buySum += parseFloat(r?.buyVol || '0');
        sellSum += parseFloat(r?.sellVol || '0');
      }
      if (buySum + sellSum > 0) {
        perpTakerBuyPct7D = Number(((buySum / (buySum + sellSum)) * 100).toFixed(2));
        source = 'binance_edge_live';
      }
    }
  }

  return {
    topPositionLongPct,
    retailAccountLongPct,
    perpTakerBuyPct7D,
    source,
    fetchedAtUtc: nowIso,
  };
}
