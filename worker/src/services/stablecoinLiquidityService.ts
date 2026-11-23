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
  observedDateUtc: string;
  regime: 'EXPANSION' | 'NEUTRAL' | 'CONTRACTION';
  source: 'defillama_live' | 'unavailable';
  fetchedAtUtc: string;
  history180d?: Array<{ date: string; billionsUsd: number }>;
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
    const res = await fetch('https://stablecoins.llama.fi/stablecoincharts/all', {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'BTCQuantAnalytics/4.2',
      },
    });
    if (!res.ok) return unavailable;
    const raw = (await res.json()) as Array<{
      date?: string | number;
      totalCirculatingUSD?: { peggedUSD?: number };
    }>;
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
