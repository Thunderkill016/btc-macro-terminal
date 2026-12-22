import { fetchJsonSafe } from './edgeHttpHelpers';

export interface LiveVietnamFxSnapshot {
  p2pUsdtVnd: number;
  officialUsdVnd: number;
  p2pSpreadPercent: number;
  source: 'okx_p2p_live' | 'binance_p2p_live' | 'coingecko_vnd_live' | 'coingecko_fallback' | 'thunderfeed' | 'fallback_model';
}

export interface LiveVietnamP2PQuote {
  rate: number;
  source: 'okx_p2p_live' | 'binance_p2p_live' | 'coingecko_vnd_live';
}

/** Keep the override and its source together. Cached quotes may predate source metadata. */
export function selectVietnamRate(
  thunderfeed: number | null | undefined,
  fallback: { rate: number; source?: LiveVietnamFxSnapshot['source'] }
) {
  return typeof thunderfeed === 'number' && Number.isFinite(thunderfeed) && thunderfeed > 20000
    ? { rate: Math.round(thunderfeed), source: 'thunderfeed' as const }
    : fallback;
}

/**
 * Fetches live Vietnam USDT/VND P2P market price with multi-provider failover:
 *  1. OKX P2P VND merchant orderbook (works from Cloudflare US Edge, zero API key)
 *  2. Binance P2P VND merchant orderbook
 *  3. CoinGecko Tether/VND live spot reference
 */
export async function fetchLiveVietnamP2PQuote(
  officialFallback = 25603
): Promise<LiveVietnamP2PQuote | null> {
  // Tier 1: OKX P2P VND sell book (median of top 5 merchants)
  try {
    const okxJson = await fetchJsonSafe<{
      data?: { sell?: Array<{ price?: string }> };
    }>(
      'https://www.okx.com/v3/c2c/tradingOrders/books?quoteCurrency=VND&baseCurrency=USDT&side=sell&paymentMethod=all&userType=all&showTrade=false&showFollow=false&showAlreadyTraded=false&isAbleFilter=false',
      3500
    );
    const okxPrices = (okxJson?.data?.sell || [])
      .slice(0, 7)
      .map((item) => Number(item?.price))
      .filter((p) => Number.isFinite(p) && p > 20000 && p < 35000);
    if (okxPrices.length >= 3) {
      okxPrices.sort((a, b) => a - b);
      return {
        rate: Math.round(okxPrices[Math.floor(okxPrices.length / 2)]),
        source: 'okx_p2p_live',
      };
    }
  } catch {
    // Fall through to Tier 2
  }

  // Tier 2: Binance P2P VND merchant orderbook (short timeout in case US edge is geo-blocked)
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2200);
  try {
    const res = await fetch('https://p2p.binance.com/bapi/c2c/v2/friendly/c2c/adv/search', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'BTCMacroTerminal/2.1',
      },
      body: JSON.stringify({
        asset: 'USDT',
        fiat: 'VND',
        tradeType: 'BUY',
        page: 1,
        rows: 5,
        payTypes: [],
      }),
    });
    if (res.ok) {
      const json = (await res.json()) as { data?: Array<{ adv?: { price?: string } }> };
      const prices = (json.data || [])
        .map((item) => Number(item?.adv?.price))
        .filter((p) => Number.isFinite(p) && p > 20000 && p < 35000);
      if (prices.length > 0) {
        prices.sort((a, b) => a - b);
        return {
          rate: Math.round(prices[Math.floor(prices.length / 2)]),
          source: 'binance_p2p_live',
        };
      }
    }
  } catch {
    // Fall through to Tier 3
  } finally {
    clearTimeout(timer);
  }

  // Tier 3: CoinGecko live Tether/VND market quote
  try {
    const cg = await fetchJsonSafe<{ tether?: { vnd?: number } }>(
      'https://api.coingecko.com/api/v3/simple/price?ids=tether&vs_currencies=vnd',
      3000
    );
    const cgVnd = Number(cg?.tether?.vnd);
    if (Number.isFinite(cgVnd) && cgVnd > 20000 && cgVnd < 35000) {
      return {
        rate: Math.round(cgVnd),
        source: 'coingecko_vnd_live',
      };
    }
  } catch {
    // Unreachable
  }

  return officialFallback > 0 ? null : null;
}

export async function fetchLiveVietnamP2PUsdtVnd(
  officialFallback = 25603
): Promise<number | null> {
  const quote = await fetchLiveVietnamP2PQuote(officialFallback);
  return quote ? quote.rate : null;
}

