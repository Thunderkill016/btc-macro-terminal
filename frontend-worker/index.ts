interface FrontendWorkerEnv {
  ASSETS: Fetcher;
  DB?: D1Database;
}

export interface EdgeSsrBootstrapSnapshot {
  price: number;
  change24h: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  p2pUsdtVndRate: number;
  officialUsdVndRate: number;
  lastUpdated: number;
  realizedPrice: number | null;
  trueMarketMean: number | null;
  sthCostBasis: number | null;
  mvrv: number | null;
  fngValue: number | null;
  fngLabel: string | null;
  usM2YoY: number | null;
  us10y: number | null;
  etf7dUsdM: number | null;
  sma200w: number | null;
  score: number | null;
  zoneVi: string | null;
  zoneEn: string | null;
  spotSources: string[];
  source: 'edge_ssr_d1' | 'edge_ssr_api';
}

const EDGE_TERMINAL_STATE_URL =
  'https://btc-macro-edge-worker.thunderkill016.workers.dev/api/terminal-state';

function safeJsonForHtmlScript(obj: unknown): string {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function buildSnapshotFromTerminalPayload(
  term: any,
  macro: any,
  cointime: any,
  etf: any,
  fallbackTs: number,
  source: 'edge_ssr_d1' | 'edge_ssr_api'
): EdgeSsrBootstrapSnapshot | null {
  const price = Number(term?.live?.price);
  if (!Number.isFinite(price) || price <= 1000) return null;

  const realizedPrice =
    Number(cointime?.realizedPriceUtxoUsd) > 1000
      ? Number(cointime.realizedPriceUtxoUsd)
      : Number(term?.quant?.realizedPrice) > 1000
      ? Number(term.quant.realizedPrice)
      : null;

  const trueMarketMean =
    Number(cointime?.trueMarketMeanUtxoUsd) > 1000
      ? Number(cointime.trueMarketMeanUtxoUsd)
      : Number(term?.quant?.trueMarketMean) > 1000
      ? Number(term.quant.trueMarketMean)
      : null;

  const sthCostBasis =
    Number(cointime?.sthRealizedPriceUtxoUsd) > 1000
      ? Number(cointime.sthRealizedPriceUtxoUsd)
      : Number(term?.quant?.sth155dVwap) > 1000
      ? Number(term.quant.sth155dVwap)
      : null;

  const etf7dRaw = etf?.flow7dMillionsUSD ?? etf?.rolling7dNetFlowMillionsUSD ?? null;

  return {
    price,
    change24h: Number.isFinite(Number(term?.live?.priceChange24h))
      ? Number(term.live.priceChange24h)
      : 0,
    high24h: Number(term?.live?.high24h) > 1000 ? Number(term.live.high24h) : price,
    low24h: Number(term?.live?.low24h) > 1000 ? Number(term.live.low24h) : price,
    volume24h: Number.isFinite(Number(term?.live?.volume24h)) ? Number(term.live.volume24h) : 0,
    p2pUsdtVndRate: Number(term?.live?.p2pUsdtVnd) > 20000 ? Number(term.live.p2pUsdtVnd) : 25603,
    officialUsdVndRate:
      Number(term?.live?.officialUsdVnd) > 20000 ? Number(term.live.officialUsdVnd) : 25450,
    lastUpdated: Number(term?.updatedAt) > 0 ? Number(term.updatedAt) : fallbackTs,
    realizedPrice,
    trueMarketMean,
    sthCostBasis,
    mvrv: Number.isFinite(Number(term?.quant?.mvrv)) ? Number(term.quant.mvrv) : null,
    fngValue: Number.isFinite(Number(term?.live?.fearGreed?.value))
      ? Number(term.live.fearGreed.value)
      : null,
    fngLabel:
      typeof term?.live?.fearGreed?.labelEn === 'string' ? term.live.fearGreed.labelEn : null,
    usM2YoY: Number.isFinite(Number(macro?.fred?.usM2YoYPct))
      ? Number(macro.fred.usM2YoYPct)
      : null,
    us10y: Number.isFinite(Number(macro?.fred?.us10yYieldPct))
      ? Number(macro.fred.us10yYieldPct)
      : null,
    etf7dUsdM: Number.isFinite(Number(etf7dRaw)) ? Number(etf7dRaw) : null,
    sma200w: Number.isFinite(Number(term?.quant?.sma200w)) ? Number(term.quant.sma200w) : null,
    score: Number.isFinite(Number(term?.quant?.confluenceScore))
      ? Math.round(Number(term.quant.confluenceScore))
      : null,
    zoneVi: typeof term?.quant?.zoneVi === 'string' ? term.quant.zoneVi : null,
    zoneEn: typeof term?.quant?.zone === 'string' ? term.quant.zone : null,
    spotSources: Array.isArray(term?.live?.spotSources) ? term.live.spotSources : [],
    source,
  };
}

async function readEdgeSsrSnapshot(env: FrontendWorkerEnv): Promise<EdgeSsrBootstrapSnapshot | null> {
  const now = Date.now();
  let term: any = null;
  let termUpdatedAt = 0;
  let macro: any = null;
  let cointime: any = null;
  let etf: any = null;

  if (env.DB) {
    try {
      const res = await env.DB.prepare(
        `SELECT cache_key, payload_json, updated_at FROM edge_json_cache WHERE cache_key IN ('terminal_state_v4', 'macro_live_v9', 'cointime_utxo_v3', 'etf_flows_live_v2')`
      ).all<{ cache_key: string; payload_json: string; updated_at: number }>();

      for (const row of res.results || []) {
        try {
          const parsed = JSON.parse(row.payload_json);
          if (row.cache_key === 'terminal_state_v4') {
            term = parsed;
            termUpdatedAt = Number(row.updated_at) || 0;
          } else if (row.cache_key === 'macro_live_v9') {
            macro = parsed;
          } else if (row.cache_key === 'cointime_utxo_v3') {
            cointime = parsed;
          } else if (row.cache_key === 'etf_flows_live_v2') {
            etf = parsed;
          }
        } catch {
          // Skip malformed cache JSON cleanly
        }
      }
    } catch {
      // D1 unavailable; fall through to API fallback
    }
  }

  const isTermFresh = Boolean(term?.live?.price > 1000 && now - termUpdatedAt <= 10 * 60_000);
  if (isTermFresh) {
    const snap = buildSnapshotFromTerminalPayload(
      term,
      macro,
      cointime,
      etf,
      termUpdatedAt || now,
      'edge_ssr_d1'
    );
    if (snap) return snap;
  }

  // Fallback fast fetch (<= 2.5s) if D1 terminal_state_v4 missing or stale > 10 minutes
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    try {
      const apiRes = await fetch(EDGE_TERMINAL_STATE_URL, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (apiRes.ok) {
        const apiJson = await apiRes.json();
        const snap = buildSnapshotFromTerminalPayload(
          apiJson,
          macro,
          cointime,
          etf,
          now,
          'edge_ssr_api'
        );
        if (snap) return snap;
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Serve stale D1 snapshot if present rather than dropping to empty client fallback
  }

  return buildSnapshotFromTerminalPayload(
    term,
    macro,
    cointime,
    etf,
    termUpdatedAt || now,
    'edge_ssr_d1'
  );
}

const ROUTE_OG_MAP: Record<string, { title: string; desc: string }> = {
  '/': {
    title: 'BTC Quant Analytics — Định Lượng & Tích Sản Bitcoin',
    desc: 'Phân tích chu kỳ, dòng tiền ETF, Hard Gate v6.1 & Sổ SHA-256 trên Bitcoin Block.',
  },
  '/onchain': {
    title: 'Chu Kỳ 4 Năm, MVRV & US Spot ETF Cost Basis | BTC Quant',
    desc: 'Đồng hồ chu kỳ Halving, Cointime UTXO và giá vốn trung bình 11 quỹ Spot ETF Mỹ.',
  },
  '/market': {
    title: 'Biểu Đồ Giá BTC & Thanh Khoản 60/40 | BTC Quant',
    desc: 'Thang log đối chiếu 200W MA, Realized Price và bộ dao động MVRV trực quan.',
  },
  '/derivatives': {
    title: 'Phái Sinh Đa Sàn, Hyperliquid/dYdX & Bản Đồ Thanh Lý | BTC Quant',
    desc: 'Bảng Open Interest chuẩn CoinGlass, cường độ thanh lý 0–100 và mô phỏng sốc.',
  },
  '/portfolio': {
    title: 'Danh Mục, Vàng SJC & Ví Lạnh Read-Only | BTC Quant',
    desc: 'Theo dõi giá vốn BTC so với Vàng SJC, tiết kiệm VND và ví lạnh Watch-Only.',
  },
  '/verify': {
    title: 'Xác Minh Công Khai SHA-256 & Bitcoin Block | BTC Quant',
    desc: 'Tự kiểm chứng chuỗi SHA-256, Merkle Root & Hard Gate v6.1 ngay trên trình duyệt.',
  },
};

export default {
  async fetch(request: Request, env: FrontendWorkerEnv): Promise<Response> {
    const assetResponse = await env.ASSETS.fetch(request);
    const contentType = assetResponse.headers.get('Content-Type') || '';
    if (!contentType.includes('text/html') || request.method !== 'GET') {
      return assetResponse;
    }

    const reqUrl = new URL(request.url);
    const ssrSnapshot = await readEdgeSsrSnapshot(env);
    if (!ssrSnapshot) {
      const headers = new Headers(assetResponse.headers);
      headers.set('Cache-Control', 'no-store, max-age=0');
      return new Response(assetResponse.body, {
        status: assetResponse.status,
        statusText: assetResponse.statusText,
        headers,
      });
    }

    const routeMeta = ROUTE_OG_MAP[reqUrl.pathname] ?? ROUTE_OG_MAP['/'];
    const liveSpotText = `$${Math.round(ssrSnapshot.price).toLocaleString('en-US')}`;
    const mvrvText = ssrSnapshot.mvrv != null ? ` · MVRV ${ssrSnapshot.mvrv.toFixed(2)}×` : '';
    const scoreText = ssrSnapshot.score != null ? ` · Điểm ${ssrSnapshot.score}/100` : '';
    const dynamicOgTitle = `BTC ${liveSpotText}${scoreText} | ${routeMeta.title}`;
    const dynamicOgDesc = `${routeMeta.desc} Spot ${liveSpotText}${mvrvText} (${ssrSnapshot.spotSources?.join(', ') || 'Composite'}).`;
    const canonicalUrl = `${reqUrl.origin}${reqUrl.pathname}`;

    const scriptTag = `<script type="application/json" id="btc-ssr-snapshot">${safeJsonForHtmlScript(ssrSnapshot)}</script>`;
    const transformed = new HTMLRewriter()
      .on('head', {
        element(el) {
          el.prepend(scriptTag, { html: true });
        },
      })
      .on('meta[property="og:title"]', {
        element(el) {
          el.setAttribute('content', dynamicOgTitle);
        },
      })
      .on('meta[property="og:description"]', {
        element(el) {
          el.setAttribute('content', dynamicOgDesc);
        },
      })
      .on('meta[property="og:url"]', {
        element(el) {
          el.setAttribute('content', canonicalUrl);
        },
      })
      .on('meta[name="twitter:title"]', {
        element(el) {
          el.setAttribute('content', dynamicOgTitle);
        },
      })
      .on('meta[name="twitter:description"]', {
        element(el) {
          el.setAttribute('content', dynamicOgDesc);
        },
      })
      .transform(assetResponse);

    const headers = new Headers(transformed.headers);
    headers.set('Cache-Control', 'no-store, max-age=0');
    headers.set('X-BTC-SSR', ssrSnapshot.source);
    return new Response(transformed.body, {
      status: transformed.status,
      statusText: transformed.statusText,
      headers,
    });
  },
};
