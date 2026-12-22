import { EXPLORE21_CHART, readSthReference } from '../src/features/overview/sthReference';

const LATEST = 'https://data.explore21.com/v1/metrics/bitcoin-realized-price/latest';

// Method v2 uses the daily close of each unspent coin's last move, age <155 days.
// Only the explicit STH column qualifies. The same row also has spot and network cost.
export function parseExplore21(payload: unknown, now: number) {
  if (!payload || typeof payload !== 'object') return null;
  const src = payload as {
    metric?: { id?: string; method_version?: number };
    data?: unknown[];
    as_of_block?: unknown;
    license?: string;
    chart_url?: string;
  };
  if (src.metric?.id !== 'bitcoin-realized-price' || src.metric.method_version !== 2 ||
      src.chart_url !== EXPLORE21_CHART || !Array.isArray(src.data) || src.data.length !== 1) return null;
  const row = src.data[0] as { date?: unknown; sth_realized_price_usd?: unknown } | null;
  return readSthReference({
    source: 'Explore21', methodVersion: src.metric.method_version, cohortDays: 155,
    date: row?.date, usdPerBtc: row?.sth_realized_price_usd,
    asOfBlock: src.as_of_block, license: src.license,
  }, now);
}

export async function sthReferenceResponse(request: Request): Promise<Response> {
  if (request.method !== 'GET') return new Response(null, { status: 405, headers: { Allow: 'GET' } });
  // Keep diagnostics bounded. Never forward provider content, headers or exception text.
  const unavailable = (reason: string) => Response.json({ status: 'unavailable' }, {
    status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '600', 'X-STH-Status': reason },
  });
  try {
    // One public cache key per edge location. No visitor headers or credentials.
    const options = {
      headers: { Accept: 'application/json', 'User-Agent': 'BTC-QUANT/1.0 (+https://btc.thunderkill016.workers.dev/)' },
      // With our 2024-11-01 Workers compatibility date 'error' rejects before fetching.
      // Never follow redirects. The non-2xx check below rejects them.
      redirect: 'manual' as const,
      signal: AbortSignal.timeout(8_000),
      cf: { cacheEverything: true, cacheTtlByStatus: { '200': 3600, '400-599': 60 } },
    };
    const result = await fetch(LATEST, options);
    if (!result.ok) return unavailable('upstream-' + result.status);
    const payload = await result.json() as { data?: { date?: unknown }[] };
    const now = Date.now();
    const ref = parseExplore21(payload, now);
    if (ref) return Response.json(ref, { headers: { 'Cache-Control': 'public, max-age=600' } });
    const day = payload?.data?.[0]?.date;
    return unavailable(typeof day === 'string' && Date.parse(day) + 86400_000 > now
      ? 'unclosed-day' : 'invalid-or-stale');
  } catch (error) {
    if (error instanceof SyntaxError) return unavailable('invalid-json');
    return unavailable(error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network');
  }
}
