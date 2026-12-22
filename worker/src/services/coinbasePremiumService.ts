/**
 * worker/src/services/coinbasePremiumService.ts — DUAL-SSOT V3 (Sprint 1.3 & 3.1)
 * Keyless live market microstructure helpers:
 *   1. Coinbase Premium Index: (Coinbase BTC-USD - Binance BTCUSDT) / Binance * 100
 *   2. Taker Buy % (1H / 4H / 24H) from Binance public 1H klines (volume / takerBuyBase)
 *   3. Key Liquidation Levels extractor (Top 3 Short clusters above + Top 3 Long clusters below)
 */

export interface CoinbasePremiumSnapshot {
  coinbaseUsd: number | null;
  referenceUsd: number | null;
  referenceVenue: 'binance' | 'okx' | 'composite' | 'none';
  coinbasePremiumPct: number | null;
  regime: 'US_BID' | 'NEUTRAL' | 'US_SELL' | 'UNAVAILABLE';
  labelVi: string;
  updatedAtUtc: string;
  coinbaseSource?: 'coinbase_exchange_ticker' | 'coinbase_v2_spot' | 'd1_lkg' | 'unavailable';
  isFallback?: boolean;
}

export interface TakerBuyRatiosSnapshot {
  pct1h: number | null;
  pct4h: number | null;
  pct24h: number | null;
  source: 'binance_klines_1h' | 'okx_taker_1h' | 'unavailable';
}

export function computeCoinbasePremium(
  coinbaseUsd: number | null,
  referenceUsd: number | null,
  referenceVenue: CoinbasePremiumSnapshot['referenceVenue'] = 'binance',
): CoinbasePremiumSnapshot {
  const nowIso = new Date().toISOString();
  if (
    coinbaseUsd == null ||
    !Number.isFinite(coinbaseUsd) ||
    coinbaseUsd <= 1000 ||
    referenceUsd == null ||
    !Number.isFinite(referenceUsd) ||
    referenceUsd <= 1000
  ) {
    return {
      coinbaseUsd: coinbaseUsd ?? null,
      referenceUsd: referenceUsd ?? null,
      referenceVenue: 'none',
      coinbasePremiumPct: null,
      regime: 'UNAVAILABLE',
      labelVi: 'Chờ đồng bộ Coinbase/Binance',
      updatedAtUtc: nowIso,
    };
  }
  const pct = Number((((coinbaseUsd - referenceUsd) / referenceUsd) * 100).toFixed(4));
  const regime: CoinbasePremiumSnapshot['regime'] =
    pct >= 0.05 ? 'US_BID' : pct <= -0.05 ? 'US_SELL' : 'NEUTRAL';
  const labelVi =
    regime === 'US_BID'
      ? 'Tổ chức Mỹ mua mạnh (+)'
      : regime === 'US_SELL'
      ? 'Áp lực bán từ Mỹ (−)'
      : 'Trung tính';
  return {
    coinbaseUsd: Number(coinbaseUsd.toFixed(2)),
    referenceUsd: Number(referenceUsd.toFixed(2)),
    referenceVenue,
    coinbasePremiumPct: pct,
    regime,
    labelVi,
    updatedAtUtc: nowIso,
  };
}

export async function fetchCoinbasePremiumIndex(
  timeoutMs = 4500,
  fallbackReferenceUsd?: number | null,
): Promise<CoinbasePremiumSnapshot> {
  const fetchJson = async (url: string): Promise<any | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json', 'User-Agent': 'BTCQuantAnalytics/3.0' },
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  // Primary: api.exchange.coinbase.com/products/BTC-USD/ticker (reliable on CF Workers egress)
  // Reference: data-api.binance.vision to avoid HTTP 451 geo-blocks on US egress
  const [cbExJson, bnJson] = await Promise.all([
    fetchJson('https://api.exchange.coinbase.com/products/BTC-USD/ticker'),
    fetchJson('https://data-api.binance.vision/api/v3/ticker/price?symbol=BTCUSDT'),
  ]);

  let cbPx = Number(cbExJson?.price);
  let coinbaseSource: CoinbasePremiumSnapshot['coinbaseSource'] =
    Number.isFinite(cbPx) && cbPx > 1000 ? 'coinbase_exchange_ticker' : 'unavailable';

  // Fallback: Coinbase v2 spot endpoint
  if (!Number.isFinite(cbPx) || cbPx <= 1000) {
    const cbV2Json = await fetchJson('https://api.coinbase.com/v2/prices/BTC-USD/spot');
    cbPx = Number(cbV2Json?.data?.amount);
    if (Number.isFinite(cbPx) && cbPx > 1000) {
      coinbaseSource = 'coinbase_v2_spot';
    }
  }

  let refPx = Number(bnJson?.price);
  let refVenue: CoinbasePremiumSnapshot['referenceVenue'] = 'binance';

  if (!Number.isFinite(refPx) || refPx <= 1000) {
    const okxJson = await fetchJson('https://www.okx.com/api/v5/market/ticker?instId=BTC-USDT');
    refPx = Number(okxJson?.data?.[0]?.last);
    refVenue = 'okx';
  }
  if ((!Number.isFinite(refPx) || refPx <= 1000) && fallbackReferenceUsd != null && fallbackReferenceUsd > 1000) {
    refPx = fallbackReferenceUsd;
    refVenue = 'composite';
  }

  const snap = computeCoinbasePremium(
    Number.isFinite(cbPx) && cbPx > 1000 ? cbPx : null,
    Number.isFinite(refPx) && refPx > 1000 ? refPx : null,
    refVenue,
  );
  return {
    ...snap,
    coinbaseSource: snap.coinbasePremiumPct != null ? coinbaseSource : 'unavailable',
    isFallback: coinbaseSource === 'coinbase_v2_spot' || refVenue === 'composite',
  };
}

export function computeTakerBuyRatiosFromKlines(klines: unknown[]): TakerBuyRatiosSnapshot {
  if (!Array.isArray(klines) || klines.length === 0) {
    return { pct1h: null, pct4h: null, pct24h: null, source: 'unavailable' };
  }
  const parsed = klines
    .map((k) => {
      const row = Array.isArray(k) ? k : [];
      const totalVol = Number(row[5]);
      const takerBuyVol = Number(row[9]);
      return { totalVol, takerBuyVol };
    })
    .filter((r) => Number.isFinite(r.totalVol) && r.totalVol > 0 && Number.isFinite(r.takerBuyVol) && r.takerBuyVol >= 0);

  if (parsed.length === 0) {
    return { pct1h: null, pct4h: null, pct24h: null, source: 'unavailable' };
  }

  const ratioOf = (slice: typeof parsed): number | null => {
    const tot = slice.reduce((s, r) => s + r.totalVol, 0);
    const buy = slice.reduce((s, r) => s + r.takerBuyVol, 0);
    if (tot <= 0) return null;
    return Number(((buy / tot) * 100).toFixed(1));
  };

  return {
    pct1h: ratioOf(parsed.slice(-1)),
    pct4h: ratioOf(parsed.slice(-4)),
    pct24h: ratioOf(parsed.slice(-24)),
    source: 'binance_klines_1h',
  };
}

/**
 * OKX `/api/v5/rubik/stat/taker-volume` returns rows newest-first: `[tsMs, sellVol, buyVol]`.
 */
export function computeTakerBuyRatiosFromOkx(rows: unknown[]): TakerBuyRatiosSnapshot {
  if (!Array.isArray(rows) || rows.length === 0) {
    return { pct1h: null, pct4h: null, pct24h: null, source: 'unavailable' };
  }
  const parsed = rows
    .map((r) => {
      const arr = Array.isArray(r) ? r : [];
      const sellVol = Number(arr[1]);
      const buyVol = Number(arr[2]);
      return { sellVol, buyVol, totalVol: sellVol + buyVol };
    })
    .filter((x) => Number.isFinite(x.totalVol) && x.totalVol > 0 && Number.isFinite(x.buyVol) && x.buyVol >= 0);
  if (parsed.length === 0) {
    return { pct1h: null, pct4h: null, pct24h: null, source: 'unavailable' };
  }
  const ratioOf = (slice: typeof parsed): number | null => {
    const tot = slice.reduce((s, r) => s + r.totalVol, 0);
    const buy = slice.reduce((s, r) => s + r.buyVol, 0);
    return tot > 0 ? Number(((buy / tot) * 100).toFixed(1)) : null;
  };
  return {
    pct1h: ratioOf(parsed.slice(0, 1)),
    pct4h: ratioOf(parsed.slice(0, 4)),
    pct24h: ratioOf(parsed.slice(0, 24)),
    source: 'okx_taker_1h',
  };
}

export async function fetchTakerBuyRatios(timeoutMs = 4500): Promise<TakerBuyRatiosSnapshot> {
  const fetchJson = async (url: string): Promise<any | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json', 'User-Agent': 'BTCQuantAnalytics/3.0' },
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  // Primary: OKX public taker-volume (1 single subrequest, reliable globally from Cloudflare Workers)
  const okxJson = await fetchJson('https://www.okx.com/api/v5/rubik/stat/taker-volume?ccy=BTC&instType=CONTRACTS&period=1H');
  if (Array.isArray(okxJson?.data) && okxJson.data.length > 0) {
    const okxParsed = computeTakerBuyRatiosFromOkx(okxJson.data);
    if (okxParsed.source !== 'unavailable') return okxParsed;
  }

  // Fallback: Binance public vision mirror
  const bnData = await fetchJson('https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1h&limit=24');
  if (Array.isArray(bnData) && bnData.length > 0) {
    const bnParsed = computeTakerBuyRatiosFromKlines(bnData);
    if (bnParsed.source !== 'unavailable') return bnParsed;
  }
  return { pct1h: null, pct4h: null, pct24h: null, source: 'unavailable' };
}

export function extractKeyLiquidationLevels(
  bins: Array<{ midPrice: number; longLiqEstUsd: number; shortLiqEstUsd: number; distancePct: number }>,
  spotPrice: number,
): {
  shortsAbove: Array<{ midPrice: number; estLiqUsd: number; distancePct: number }>;
  longsBelow: Array<{ midPrice: number; estLiqUsd: number; distancePct: number }>;
} {
  const shortsAbove = bins
    .filter((b) => b.midPrice > spotPrice && b.shortLiqEstUsd > 0)
    .sort((a, b) => b.shortLiqEstUsd - a.shortLiqEstUsd)
    .slice(0, 3)
    .map((b) => ({
      midPrice: Math.round(b.midPrice),
      estLiqUsd: Math.round(b.shortLiqEstUsd),
      distancePct: Number(b.distancePct.toFixed(1)),
    }));
  const longsBelow = bins
    .filter((b) => b.midPrice < spotPrice && b.longLiqEstUsd > 0)
    .sort((a, b) => b.longLiqEstUsd - a.longLiqEstUsd)
    .slice(0, 3)
    .map((b) => ({
      midPrice: Math.round(b.midPrice),
      estLiqUsd: Math.round(b.longLiqEstUsd),
      distancePct: Number(b.distancePct.toFixed(1)),
    }));
  return { shortsAbove, longsBelow };
}
