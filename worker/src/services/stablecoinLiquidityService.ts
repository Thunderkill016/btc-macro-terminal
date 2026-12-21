/**
 * ==============================================================================
 * v4.2 — Global Stablecoin Liquidity & Crypto Dry-Powder Service ($0/month)
 * ==============================================================================
 * Fetches authentic daily global stablecoin circulating supply (2017-present)
 * from DefiLlama's keyless public API (`stablecoins.llama.fi/stablecoincharts/all`)
 * using 1 single outbound socket.
 * Computes 7D / 30D / 90D liquidity RoC % and classifies Stablecoin Liquidity Regime.
 */

export interface LiveStablecoinLiquiditySnapshot {
  totalSupplyBillionsUsd: number;
  change7dPct: number;
  change30dPct: number;
  change90dPct: number;
  usdtBillionsUsd?: number | null;
  usdtDominancePct?: number | null;
  usdtChange7dBillions?: number | null;
  usdcBillionsUsd?: number | null;
  usdcDominancePct?: number | null;
  usdcChange7dBillions?: number | null;
  observedDateUtc: string;
  regime: 'EXPANSION' | 'NEUTRAL' | 'CONTRACTION';
  source: 'defillama_live' | 'unavailable';
  fetchedAtUtc: string;
  history180d?: Array<{ date: string; billionsUsd: number }>;
}

export function parseDefiLlamaStablecoinBreakdown(payload: unknown): {
  usdtBillionsUsd: number | null;
  usdtDominancePct: number | null;
  usdtChange7dBillions: number | null;
  usdcBillionsUsd: number | null;
  usdcDominancePct: number | null;
  usdcChange7dBillions: number | null;
} {
  const empty = {
    usdtBillionsUsd: null,
    usdtDominancePct: null,
    usdtChange7dBillions: null,
    usdcBillionsUsd: null,
    usdcDominancePct: null,
    usdcChange7dBillions: null,
  };
  const assets = (payload as { peggedAssets?: Array<{ symbol?: string; circulating?: { peggedUSD?: number }; circulatingPrevWeek?: { peggedUSD?: number } }> })?.peggedAssets;
  if (!Array.isArray(assets) || assets.length === 0) return empty;
  const totalUsd = assets.reduce((s, a) => s + Math.max(0, Number(a?.circulating?.peggedUSD) || 0), 0);
  if (totalUsd <= 1e9) return empty;
  const extract = (sym: string) => {
    const hit = assets.find((a) => String(a?.symbol || '').toUpperCase() === sym);
    const cur = Number(hit?.circulating?.peggedUSD);
    const prev = Number(hit?.circulatingPrevWeek?.peggedUSD);
    if (!Number.isFinite(cur) || cur <= 0) return { b: null, dom: null, d7b: null };
    return {
      b: Number((cur / 1e9).toFixed(2)),
      dom: Number(((cur / totalUsd) * 100).toFixed(1)),
      d7b: Number.isFinite(prev) && prev > 0 ? Number(((cur - prev) / 1e9).toFixed(2)) : null,
    };
  };
  const usdt = extract('USDT');
  const usdc = extract('USDC');
  return {
    usdtBillionsUsd: usdt.b,
    usdtDominancePct: usdt.dom,
    usdtChange7dBillions: usdt.d7b,
    usdcBillionsUsd: usdc.b,
    usdcDominancePct: usdc.dom,
    usdcChange7dBillions: usdc.d7b,
  };
}

export async function fetchLiveStablecoinLiquidity(
  timeoutMs = 5500
): Promise<LiveStablecoinLiquiditySnapshot> {
  const nowIso = new Date().toISOString();
  const unavailable: LiveStablecoinLiquiditySnapshot = {
    totalSupplyBillionsUsd: 0,
    change7dPct: 0,
    change30dPct: 0,
    change90dPct: 0,
    observedDateUtc: nowIso.slice(0, 10),
    regime: 'NEUTRAL',
    source: 'unavailable',
    fetchedAtUtc: nowIso,
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const [res, breakRes] = await Promise.all([
      fetch('https://stablecoins.llama.fi/stablecoincharts/all', {
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'BTCQuantAnalytics/4.2',
        },
      }),
      fetch('https://stablecoins.llama.fi/stablecoins?includePrices=true', {
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'BTCQuantAnalytics/4.2',
        },
      }).catch(() => null),
    ]);
    if (!res.ok) return unavailable;
    const raw = (await res.json()) as Array<{
      date?: string | number;
      totalCirculatingUSD?: { peggedUSD?: number };
    }>;
    const breakJson = breakRes && breakRes.ok ? await breakRes.json().catch(() => null) : null;
    const breakdown = parseDefiLlamaStablecoinBreakdown(breakJson);
    if (!Array.isArray(raw) || raw.length < 35) return unavailable;

    const clean: Array<{ date: string; billions: number }> = [];
    for (const row of raw) {
      const tsSec = Number(row?.date);
      const usd = Number(row?.totalCirculatingUSD?.peggedUSD);
      if (Number.isFinite(tsSec) && Number.isFinite(usd) && usd > 1e9) {
        clean.push({
          date: new Date(tsSec * 1000).toISOString().slice(0, 10),
          billions: usd / 1e9,
        });
      }
    }
    if (clean.length < 35) return unavailable;
    clean.sort((a, b) => a.date.localeCompare(b.date));

    const latest = clean[clean.length - 1];
    const atOffset = (daysBack: number) =>
      clean[Math.max(0, clean.length - 1 - daysBack)]?.billions ?? latest.billions;

    const b7 = atOffset(7);
    const b30 = atOffset(30);
    const b90 = atOffset(90);

    const pct = (now: number, prev: number) =>
      prev > 1 ? Number((((now - prev) / prev) * 100).toFixed(2)) : 0;

    const change7dPct = pct(latest.billions, b7);
    const change30dPct = pct(latest.billions, b30);
    const change90dPct = pct(latest.billions, b90);

    const regime: LiveStablecoinLiquiditySnapshot['regime'] =
      change30dPct >= 2.0 ? 'EXPANSION' : change30dPct <= -1.0 ? 'CONTRACTION' : 'NEUTRAL';

    return {
      totalSupplyBillionsUsd: Number(latest.billions.toFixed(2)),
      change7dPct,
      change30dPct,
      change90dPct,
      ...breakdown,
      observedDateUtc: latest.date,
      regime,
      source: 'defillama_live',
      fetchedAtUtc: nowIso,
      history180d: clean.slice(-180).map((pt) => ({
        date: pt.date,
        billionsUsd: Number(pt.billions.toFixed(2)),
      })),
    };
  } catch {
    return unavailable;
  } finally {
    clearTimeout(timer);
  }
}
