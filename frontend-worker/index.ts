import { buildEffectiveGate } from '../src/domain/quant/effectiveGateBuilder';
import { computeCanonicalForwardBand } from '../src/domain/quant/canonicalForwardBand';
import { DEFAULT_MAX_AGE_MS, normalizePublicFomcOdds } from '../src/domain/quant/dataContractGuards';

interface FrontendWorkerEnv {
  ASSETS: Fetcher;
  DB?: D1Database;
  EDGE_WORKER?: Fetcher;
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

const PUBLIC_ORIGIN = 'https://btc.thunderkill016.workers.dev';
const EDGE_WORKER_FALLBACK_ORIGIN = 'https://btc-macro-edge-worker.thunderkill016.workers.dev';
const EDGE_TERMINAL_STATE_URL = `${EDGE_WORKER_FALLBACK_ORIGIN}/api/terminal-state`;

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

export interface EdgeSsrExtendedContext {
  deriv?: any;
  onchain?: any;
  bottomExhaustion?: any;
  mempool?: any;
  walkForward?: any;
  bridge?: any;
  macro?: any;
  cointime?: any;
  etf?: any;
  term?: any;
  ledger?: {
    totalEntries: number;
    firstDate: string | null;
    lastDate: string | null;
    otsAnchors: number;
    matured30d?: number;
    weeklyMatured?: number;
    avgRet30dPct?: number | null;
    hit80Pct?: number | null;
    bullishWinPct?: number | null;
    dcaVerdictVi?: string | null;
    latestGateLabel?: string | null;
    latestGateMult?: number | null;
    latestGateUtc?: string | null;
  };
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtUsdInt(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  const n = Number(v);
  return Number.isFinite(n) ? `$${Math.round(n).toLocaleString('en-US')}` : '—';
}

function fmtUsdBillions(v: unknown, digits = 2): string {
  if (v === null || v === undefined || v === '') return '—';
  const n = Number(v);
  return Number.isFinite(n) ? `$${(n / 1e9).toFixed(digits)}B` : '—';
}

function fmtNum(v: unknown, digits = 2, suffix = ''): string {
  if (v === null || v === undefined || v === '') return '—';
  const n = Number(v);
  return Number.isFinite(n) ? `${n.toFixed(digits)}${suffix}` : '—';
}

export function buildBtcInvalidationRules(params: {
  spotPrice?: number | null;
  sma200w: number | null;
  realizedPrice: number | null;
  sthCostBasis: number | null;
  hyOasPct?: number | null;
  nfci?: number | null;
  fedNetLiquidityT: number | null;
}): Array<{ axis: string; ruleVi: string }> {
  const rules: Array<{ axis: string; ruleVi: string }> = [];
  const spot = params.spotPrice != null && Number.isFinite(params.spotPrice) ? params.spotPrice : null;
  if (params.sma200w != null) {
    const below200w = spot != null && spot < params.sma200w;
    rules.push({
      axis: 'Cấu trúc giá (Weekly Close)',
      ruleVi: below200w
        ? `Hiện giá (${fmtUsdInt(spot)}) đang nằm DƯỚI MA 200 tuần (${fmtUsdInt(params.sma200w)}) — tín hiệu đáy đang ở pha rũ bỏ sâu; cần đóng cửa tuần trở lại trên ${fmtUsdInt(params.sma200w)} để xác nhận kết thúc xu hướng giảm.`
        : `Vô hiệu hóa tín hiệu đáy nếu nến tuần đóng cửa bền vững dưới MA 200 tuần (${fmtUsdInt(params.sma200w)}) kèm khối lượng bán tăng mạnh 2 tuần liên tiếp.`,
    });
  }
  if (params.realizedPrice != null) {
    const belowRealized = spot != null && spot < params.realizedPrice;
    rules.push({
      axis: 'Giá vốn On-Chain',
      ruleVi: belowRealized
        ? `Giá (${fmtUsdInt(spot)}) đang dưới Realized Price (${fmtUsdInt(params.realizedPrice)}) — vùng đầu hàng lịch sử; mất cân bằng tiếp diễn nếu không giành lại ${fmtUsdInt(params.realizedPrice)} trong 4 tuần.`
        : `Nếu giá phá vỡ Realized Price (${fmtUsdInt(params.realizedPrice)}) và không giành lại được trong 4 tuần, thị trường chuyển từ tích lũy vùng rẻ sang đầu hàng sâu.`,
    });
  }
  if (params.sthCostBasis != null) {
    rules.push({
      axis: 'Xác nhận thoát đáy',
      ruleVi: `Mốc cần vượt để xác nhận lực cầu mới: giá vốn nhà đầu tư ngắn hạn STH Cost Basis (${fmtUsdInt(params.sthCostBasis)}).`,
    });
  }
  rules.push({
    axis: 'Thanh khoản & Điều kiện tài chính vĩ mô',
    ruleVi: `Cảnh báo rủi ro hệ thống nếu Chicago Fed NFCI vượt +0.50 (hiện ${params.nfci != null ? params.nfci.toFixed(2) : '—'}) hoặc Fed Net Liquidity (${params.fedNetLiquidityT != null ? `$${params.fedNetLiquidityT.toFixed(2)}T` : '—'}) suy giảm > 5% trong 4 tuần.`,
  });
  rules.push({
    axis: 'Kỷ luật thực thi',
    ruleVi: 'Không có chỉ báo nào dự báo đúng ngày đáy tuyệt đối; chia nhỏ lệnh theo vùng giá (tranche DCA) và tránh dùng đòn bẩy cao. Thông tin phục vụ nghiên cứu, không phải tư vấn đầu tư.',
  });
  return rules;
}

export function renderCrawlerDigestHtml(
  snap: EdgeSsrBootstrapSnapshot,
  ext: EdgeSsrExtendedContext
): string {
  const termQuant = ext.term?.quant ?? {};
  const termLive = ext.term?.live ?? {};
  const fred = ext.macro?.fred ?? {};
  const stable = ext.macro?.stablecoinLiquidity ?? {};
  const derivSum = ext.deriv?.summary ?? {};
  const liqClusters = ext.deriv?.key_liquidation_levels ?? ext.deriv?.liquidation_clusters ?? null;
  const levPct = ext.deriv?.leverage_percentile_1y?.current_pct ?? null;
  const cbPrem = ext.deriv?.coinbase_premium?.coinbasePremiumPct ?? null;
  const taker = ext.deriv?.taker_buy_ratios ?? ext.deriv?.taker_buy_ratio ?? ext.deriv?.flow_ratios ?? null;
  const bridge = ext.bridge ?? {};
  const wf = ext.walkForward ?? null;
  const be = ext.bottomExhaustion ?? {};
  const mp = ext.mempool ?? termLive?.mempool ?? {};
  const onchainMetrics: any[] = Array.isArray(ext.onchain?.metrics) ? ext.onchain.metrics : [];
  const nuplMetric = onchainMetrics.find((m) => m?.key === 'nupl');
  const nuplVal = nuplMetric?.value ?? null;

  const sthSopr = be?.sth_sopr?.value ?? ext.onchain?.bottom_exhaustion?.sth_sopr?.value ?? null;
  const ssrr = be?.sell_side_risk_ratio?.value ?? ext.onchain?.bottom_exhaustion?.sell_side_risk_ratio?.value ?? null;

  const totalOiUsd = derivSum?.aggregated_oi_usd ?? derivSum?.total_oi_usd ?? null;
  const fundingPct = derivSum?.avg_funding_8h_pct ?? derivSum?.weighted_funding_rate_pct ?? (typeof termLive?.fundingRate === 'number' ? termLive.fundingRate * 100 : null);
  const trackedVenues = derivSum?.tracked_venues_count ?? null;
  const totalVenues = derivSum?.total_venues_count ?? null;

  const etfDay = ext.etf?.dayNetInflowMillionsUSD ?? ext.etf?.latestNetFlowMillionsUSD ?? null;
  const etf7d = snap.etf7dUsdM ?? ext.etf?.flow7dMillionsUSD ?? null;
  const etf30d = ext.etf?.flow30dMillionsUSD ?? null;

  const fomcRaw = fred?.fomcOdds ?? bridge?.fomc_odds ?? {};
  const fomcMeetingsCount = Array.isArray(fomcRaw?.meetings)
    ? fomcRaw.meetings.filter((m: any) => m && typeof m.futuresPrice === 'number' && Number.isFinite(m.futuresPrice)).length
    : null;
  const fomc = normalizePublicFomcOdds({
    nextMeeting: fomcRaw?.nextMeeting ?? fomcRaw?.next_meeting ?? null,
    hike25bpPct: fomcRaw?.hike25bpPct ?? fomcRaw?.hike_25bp_pct ?? null,
    holdPct: fomcRaw?.holdPct ?? fomcRaw?.hold_pct ?? null,
    cut25bpPct: fomcRaw?.cut25bpPct ?? fomcRaw?.cut_25bp_pct ?? null,
    terminalRatePct: fomcRaw?.terminalRatePct ?? fomcRaw?.terminal_rate ?? null,
    effectiveRatePct:
      fomcRaw?.effectiveRatePct ??
      fomcRaw?.currentEffectivePct ??
      fred?.fedEffectivePct ??
      fomcRaw?.effective_rate_pct ??
      fomcRaw?.effective_rate ??
      null,
    targetLowPct:
      fomcRaw?.targetLowPct ??
      fomcRaw?.currentTargetLowerPct ??
      fred?.fedTargetLowerPct ??
      fomcRaw?.target_low_pct ??
      null,
    targetHighPct:
      fomcRaw?.targetHighPct ??
      fomcRaw?.currentTargetUpperPct ??
      fred?.fedTargetUpperPct ??
      fomcRaw?.target_high_pct ??
      null,
    contractsCount:
      fomcRaw?.contractsCount ??
      fomcMeetingsCount ??
      (Array.isArray(fomcRaw?.meetings) ? fomcRaw.meetings.length : null) ??
      fomcRaw?.contracts_used ??
      fomcRaw?.contracts_count ??
      null,
    contractsExpected:
      fomcRaw?.contractsExpected ??
      (Array.isArray(fomcRaw?.meetings) && fomcRaw.meetings.length > 0 ? fomcRaw.meetings.length : null) ??
      fomcRaw?.contracts_expected ??
      6,
    asOf: fomcRaw?.asOf ?? fomcRaw?.updatedAtUtc ?? fomcRaw?.as_of ?? null,
    source: fomcRaw?.source ?? 'yahoo_zq_unofficial',
  });
  const nfciVal = fred?.nfci ?? bridge?.credit_stress?.nfci ?? null;
  const hyOas = fred?.hyCreditSpreadPct ?? bridge?.credit_stress?.hy_oas_pct ?? null;
  const real10y = fred?.us10yRealYieldPct ?? bridge?.credit_stress?.real_yield_10y ?? null;
  const iceDxy = fred?.iceDxyIndex ?? fred?.iceDxy ?? null;
  const broadDxy = fred?.dxyBroadIndex ?? null;
  const vixVal = fred?.vixIndex ?? fred?.vix ?? null;
  const brentVal = fred?.brentUsd ?? fred?.brentOilUsd ?? null;
  const fedFunds = fred?.fedTargetRangeLabel ?? fred?.fedFundsTargetLabel ?? (fred?.fedFundsRatePct != null ? `${Number(fred.fedFundsRatePct).toFixed(2)}%` : '—');
  const fedNetLiqT = Number.isFinite(Number(fred?.fedNetLiquidityTrillions))
    ? Number(fred.fedNetLiquidityTrillions)
    : null;

  const scoreMeaning =
    snap.score == null
      ? 'Chờ đồng bộ điểm chu kỳ.'
      : snap.score >= 80
      ? '80–100: Vùng định giá rẻ lịch sử / tích sản dài hạn (tín hiệu vùng, không phải ngày đáy tuyệt đối).'
      : snap.score >= 60
      ? '60–79: Vùng hấp dẫn tích lũy từng phần.'
      : snap.score >= 40
      ? '40–59: Vùng trung tính.'
      : '0–39: Vùng nóng / thận trọng bảo toàn vốn.';

  const invalidationRules = buildBtcInvalidationRules({
    spotPrice: snap.price,
    sma200w: snap.sma200w,
    realizedPrice: snap.realizedPrice,
    sthCostBasis: snap.sthCostBasis,
    hyOasPct: hyOas != null && Number.isFinite(Number(hyOas)) ? Number(hyOas) : null,
    nfci: nfciVal != null && Number.isFinite(Number(nfciVal)) ? Number(nfciVal) : null,
    fedNetLiquidityT: fedNetLiqT,
  });

  const ledgerInfo = ext.ledger ?? { totalEntries: 0, firstDate: null, lastDate: null, otsAnchors: 0 };
  const cone90 = termQuant?.institutional?.cone90d ?? null;
  const canonicalBand90 = computeCanonicalForwardBand({
    spotUsd: snap.price,
    annualVolPct:
      typeof cone90?.effectiveVol === 'number' && Number.isFinite(cone90.effectiveVol)
        ? cone90.effectiveVol
        : typeof termQuant?.realizedVolPct === 'number' && Number.isFinite(termQuant.realizedVolPct)
        ? termQuant.realizedVolPct
        : 55,
    horizonDays: 90,
  });
  const oiIngestedMs = ext.deriv?.ingested_at ? Date.parse(ext.deriv.ingested_at) : NaN;
  const oiStale = !Number.isFinite(oiIngestedMs) || Date.now() - oiIngestedMs > DEFAULT_MAX_AGE_MS.oi_aggregated;
  const sthStale = Boolean(ext.cointime?.sthStale);
  const unifiedGate = buildEffectiveGate({
    spotPrice: snap.price,
    mvrv: snap.mvrv,
    realizedPrice: snap.realizedPrice,
    trueMarketMean: snap.trueMarketMean,
    sthCostBasis: snap.sthCostBasis,
    sthStale,
    oiStale,
    sma200w: snap.sma200w,
    etfNetFlow7dUsdM: snap.etf7dUsdM,
    coinbasePremiumPct: !oiStale ? ext.deriv?.coinbase_premium?.coinbasePremiumPct ?? null : null,
    fedNetLiquidity4wRocPct: ext.macro?.fred?.fedNetLiquidity4wRocPct ?? null,
    vixIndex: ext.macro?.fred?.vixIndex ?? ext.macro?.fred?.vix ?? null,
    rawPillarMultiplier: termQuant?.raw_recommended_multiplier ?? termQuant?.recommendedMultiplier ?? null,
    rawKellyMultiplier: termQuant?.raw_kelly_multiplier ?? termQuant?.institutional?.kellyMultiplier ?? null,
    rawCapitulationUnlocked: termQuant?.raw_capitulation_unlocked ?? termQuant?.capitulationUnlocked ?? false,
    rawZoneVi: snap.zoneVi,
    rawZoneEn: snap.zoneEn,
    persistedGate:
      ledgerInfo.latestGateMult != null
        ? {
            appliedMultiplier: Number(ledgerInfo.latestGateMult),
            labelVi: ledgerInfo.latestGateLabel ?? undefined,
            decisionDateUtc: ledgerInfo.latestGateUtc ?? null,
          }
        : termQuant?.effectiveGate ?? null,
  });
  const hardGateText = `${unifiedGate.labelVi} (${unifiedGate.appliedMultiplier.toFixed(2)}×)`;

  const liqSummary = (() => {
    const shorts: any[] = Array.isArray(liqClusters?.shortsAbove)
      ? liqClusters.shortsAbove
      : Array.isArray(liqClusters?.short_clusters)
      ? liqClusters.short_clusters
      : Array.isArray(liqClusters?.shorts)
      ? liqClusters.shorts
      : [];
    const longs: any[] = Array.isArray(liqClusters?.longsBelow)
      ? liqClusters.longsBelow
      : Array.isArray(liqClusters?.long_clusters)
      ? liqClusters.long_clusters
      : Array.isArray(liqClusters?.longs)
      ? liqClusters.longs
      : [];
    if (shorts.length === 0 && longs.length === 0) return 'Chưa có cụm thanh lý nổi bật trong cache.';
    const fmtCluster = (c: any) => {
      const p = c?.midPrice ?? c?.price_usd ?? c?.price ?? c?.level;
      const usdM = Number.isFinite(Number(c?.estLiqUsd)) ? ` ~$${(Number(c.estLiqUsd) / 1e6).toFixed(0)}M` : '';
      const dist = Number.isFinite(Number(c?.distancePct)) ? ` (${Number(c.distancePct) > 0 ? '+' : ''}${Number(c.distancePct).toFixed(1)}%)` : '';
      return `${fmtUsdInt(p)}${usdM}${dist}`.trim();
    };
    return `Short above: ${shorts.slice(0, 3).map(fmtCluster).join(', ') || '—'} | Long below: ${longs.slice(0, 3).map(fmtCluster).join(', ') || '—'}`;
  })();

  const takerSummary = taker
    ? `1H: ${fmtNum(taker?.pct1h ?? taker?.ratio_1h_pct ?? taker?.h1Pct, 1, '%')} · 4H: ${fmtNum(taker?.pct4h ?? taker?.ratio_4h_pct ?? taker?.h4Pct, 1, '%')} · 24H: ${fmtNum(taker?.pct24h ?? taker?.ratio_24h_pct ?? taker?.h24Pct, 1, '%')}`
    : '—';

  const updatedUtc = new Date(snap.lastUpdated || Date.now()).toISOString();

  return [
    '<noscript id="btc-ssr-digest">',
    '<main style="max-width:960px;margin:0 auto;padding:24px;font-family:Inter,system-ui,sans-serif;line-height:1.55;">',
    `<h1>BTC Quant Analytics — Tóm tắt dữ liệu thời gian thực (${escapeHtml(updatedUtc)})</h1>`,
    '<p>Bản kết xuất HTML không cần JavaScript từ Cloudflare D1 (<code>btc-macro-db</code>) đồng bộ với hệ sinh thái ThunderFeed SSOT.</p>',
    '<section><h2>1. Giá Spot &amp; Định giá Chu kỳ (Valuation)</h2><ul>',
    `<li><strong>BTC Spot:</strong> ${escapeHtml(fmtUsdInt(snap.price))} (24h: ${escapeHtml(fmtNum(snap.change24h, 2, '%'))}) · Quy đổi VND (USDT P2P ${escapeHtml(Math.round(snap.p2pUsdtVndRate).toLocaleString('vi-VN'))} ₫): ${escapeHtml(Math.round(snap.price * snap.p2pUsdtVndRate).toLocaleString('vi-VN'))} ₫</li>`,
    `<li><strong>MVRV:</strong> ${escapeHtml(fmtNum(snap.mvrv, 2, '×'))} · <strong>Realized Price:</strong> ${escapeHtml(fmtUsdInt(snap.realizedPrice))} · <strong>True Market Mean:</strong> ${escapeHtml(fmtUsdInt(snap.trueMarketMean))}</li>`,
    `<li><strong>STH Cost Basis (155D):</strong> ${escapeHtml(fmtUsdInt(snap.sthCostBasis))} · <strong>200W MA:</strong> ${escapeHtml(fmtUsdInt(snap.sma200w))} · <strong>Mayer Multiple:</strong> ${escapeHtml(fmtNum(termQuant?.mayerMultiple, 2, '×'))} · <strong>Ahr999:</strong> ${escapeHtml(fmtNum(termQuant?.ahr999, 2))}</li>`,
    `<li><strong>Fear &amp; Greed:</strong> ${escapeHtml(snap.fngValue ?? '—')}/100 (${escapeHtml(snap.fngLabel ?? '—')})</li>`,
    '</ul></section>',
    '<section><h2>2. Điểm Tích sản, Kiểm định Out-of-Sample &amp; Sổ SHA-256</h2><ul>',
    `<li><strong>Điểm hội tụ 6 trụ cột:</strong> ${escapeHtml(snap.score ?? '—')}/100 (${escapeHtml(snap.zoneVi || snap.zoneEn || '—')}) — ${escapeHtml(scoreMeaning)}</li>`,
    `<li><strong>Hard Gate v6.1 hiệu lực:</strong> ${escapeHtml(hardGateText)} · Hệ số thô (raw_pillar_multiplier, chỉ tham chiếu): ${escapeHtml(fmtNum(unifiedGate.rawPillarMultiplier, 2, '×'))}</li>`,
    `<li><strong>Dải giá chuẩn 90D (Random Walk không xu hướng, Student-t):</strong> P10 ${escapeHtml(fmtUsdInt(canonicalBand90.p10))} · P50 ${escapeHtml(fmtUsdInt(canonicalBand90.p50))} · P90 ${escapeHtml(fmtUsdInt(canonicalBand90.p90))} (vol ${escapeHtml(fmtNum(canonicalBand90.annualVolPct, 1, '%'))}, 80% coverage ~80.6% trong goi2_calibration.json). <em>Lưu ý: nón OU equilibrium chỉ là kịch bản chưa backtest.</em></li>`,
    wf
      ? `<li><strong>Kiểm định Walk-Forward (Zero-Lookahead 30D):</strong> ${escapeHtml(wf.evaluatedWindows)} cửa sổ chồng lấn (~${escapeHtml(wf.effectiveIndependentSamples ?? Math.max(1, Math.floor((wf.evaluatedWindows || 0) / 30)))} mẫu độc lập, ${escapeHtml(wf.dateRangeStart)} → ${escapeHtml(wf.dateRangeEnd)}) · Brier Mô hình ${escapeHtml(fmtNum(wf.modelBrierScore, 4))} vs Climatology ${escapeHtml(fmtNum(wf.climatologyBrierScore, 4))} (BSS ${escapeHtml(fmtNum(wf.brierSkillScore, 3))}${wf.bssCi95Low != null ? `, 95% Block-Bootstrap CI [${escapeHtml(fmtNum(wf.bssCi95Low, 3))}, ${escapeHtml(fmtNum(wf.bssCi95High, 3))}]` : ''}) · Độ phủ 80%: ${escapeHtml(fmtNum(wf.empiricalCoverage80Pct, 1, '%'))}.</li>`
      : '<li><strong>Kiểm định Walk-Forward:</strong> Đang đồng bộ từ D1.</li>',
    `<li><strong>Sổ dự báo bất biến SHA-256 &amp; OpenTimestamps:</strong> ${escapeHtml(ledgerInfo.totalEntries)} bản ghi đã băm chuỗi (${escapeHtml(ledgerInfo.firstDate || '—')} → ${escapeHtml(ledgerInfo.lastDate || '—')}) · ${escapeHtml(ledgerInfo.otsAnchors)} mốc neo Bitcoin Mainnet${ledgerInfo.matured30d ? ` · Đã chấm ${escapeHtml(ledgerInfo.matured30d)} ca ngày (~${escapeHtml(ledgerInfo.weeklyMatured ?? 1)} tuần độc lập, lợi suất TB ${escapeHtml(fmtNum(ledgerInfo.avgRet30dPct, 2, '%'))}${ledgerInfo.bullishWinPct != null ? `, win-rate chiều mua ${escapeHtml(fmtNum(ledgerInfo.bullishWinPct, 1, '%'))}` : ''}${ledgerInfo.hit80Pct != null ? `, hit biên 80% ${escapeHtml(fmtNum(ledgerInfo.hit80Pct, 1, '%'))}` : ''})` : ''}. Xác minh độc lập tại <a href="https://btc.thunderkill016.workers.dev/verify">/verify</a>.</li>`,
    ledgerInfo.dcaVerdictVi ? `<li><strong>So sánh Equal-DCA vs Score-DCA:</strong> ${escapeHtml(ledgerInfo.dcaVerdictVi)}</li>` : '',
    '</ul></section>',
    '<section><h2>3. Điều kiện vô hiệu hóa tín hiệu đáy (Invalidation Rules)</h2><ul>',
    ...invalidationRules.map((r) => `<li><strong>${escapeHtml(r.axis)}:</strong> ${escapeHtml(r.ruleVi)}</li>`),
    '</ul></section>',
    '<section><h2>4. Phái sinh Đa sàn (Derivatives)</h2><ul>',
    `<li><strong>Tổng Open Interest:</strong> ${escapeHtml(fmtUsdBillions(totalOiUsd, 2))}${trackedVenues && totalVenues ? ` (${escapeHtml(trackedVenues)}/${escapeHtml(totalVenues)} sàn Live)` : ''} · <strong>OI 1Y Percentile:</strong> ${escapeHtml(levPct != null ? `P${Math.round(Number(levPct))}/100` : '—')}</li>`,
    `<li><strong>Funding 8H trung bình:</strong> ${escapeHtml(fmtNum(fundingPct, 4, '%'))} · <strong>Coinbase Premium:</strong> ${escapeHtml(fmtNum(cbPrem, 4, '%'))}</li>`,
    `<li><strong>Taker Buy %:</strong> ${escapeHtml(takerSummary)}</li>`,
    `<li><strong>Cụm thanh lý trọng yếu:</strong> ${escapeHtml(liqSummary)}</li>`,
    '</ul></section>',
    '<section><h2>5. On-Chain, Khai thác &amp; Dòng tiền Tổ chức</h2><ul>',
    `<li><strong>STH-SOPR:</strong> ${escapeHtml(fmtNum(sthSopr, 4))} · <strong>NUPL:</strong> ${escapeHtml(fmtNum(nuplVal, 4))} · <strong>Sell-Side Risk Ratio:</strong> ${escapeHtml(ssrr != null ? Number(ssrr).toFixed(6) : '—')}</li>`,
    `<li><strong>Hashrate:</strong> ${escapeHtml(mp?.hashrateEh != null ? `${Math.round(Number(mp.hashrateEh))} EH/s` : '—')} · <strong>Difficulty Change:</strong> ${escapeHtml(fmtNum(mp?.difficultyChange, 2, '%'))} · <strong>Hash Ribbons:</strong> ${escapeHtml(mp?.hashRibbonsStatusVi || mp?.hashRibbonsStatus || '—')}</li>`,
    `<li><strong>US Spot BTC ETF:</strong> 1D ${escapeHtml(fmtNum(etfDay, 1, 'M USD'))} · 7D ${escapeHtml(fmtNum(etf7d, 1, 'M USD'))} · 30D ${escapeHtml(fmtNum(etf30d, 1, 'M USD'))}</li>`,
    `<li><strong>Stablecoins:</strong> ${escapeHtml(stable?.totalSupplyBillionsUsd != null ? `$${Number(stable.totalSupplyBillionsUsd).toFixed(1)}B` : '—')} (7D: ${escapeHtml(fmtNum(stable?.change7dPct, 2, '%'))})</li>`,
    '</ul></section>',
    '<section><h2>6. Bối cảnh Vĩ mô Đồng bộ (ThunderFeed SSOT)</h2><ul>',
    `<li><strong>Fed Net Liquidity:</strong> ${escapeHtml(fedNetLiqT != null ? `$${fedNetLiqT.toFixed(2)}T` : '—')} (WALCL ${escapeHtml(fmtNum(fred?.fedWalclTrillions, 2, 'T'))} · TGA ${escapeHtml(fmtNum(fred?.fedTgaBillions, 1, 'B'))} · ON RRP ${escapeHtml(fmtNum(fred?.fedRrpBillions, 2, 'B'))})</li>`,
    `<li><strong>Lãi suất Fed:</strong> ${escapeHtml(fedFunds)}${fomc.effective_rate_valid ? '' : ` · <em>Cảnh báo EFFR: ${escapeHtml(fomc.effective_rate_warning || 'ngoài dải mục tiêu')}</em>`} · <strong>FOMC kế tiếp (${escapeHtml(fomc.next_meeting ?? '—')}):</strong> +25bp ${escapeHtml(fmtNum(fomc.hike_25bp_pct, 1, '%'))} · Giữ nguyên ${escapeHtml(fmtNum(fomc.hold_pct, 1, '%'))} · Cắt 25bp ${escapeHtml(fmtNum(fomc.cut_25bp_pct, 1, '%'))} · Đỉnh ${escapeHtml(fomc.terminal_rate != null ? `${fomc.terminal_rate.toFixed(2)}%` : `ẩn (thiếu hợp đồng ${fomc.contracts_used ?? '?'}/${fomc.contracts_expected})`)} (${escapeHtml(fomc.contracts_used ?? '?')}/${escapeHtml(fomc.contracts_expected)} hợp đồng) [${escapeHtml(fomc.source)}]</li>`,
    `<li><strong>TPCP Mỹ 10Y:</strong> ${escapeHtml(fmtNum(snap.us10y, 2, '%'))} · <strong>Real Yield 10Y:</strong> ${escapeHtml(fmtNum(real10y, 2, '%'))} · <strong>Chicago Fed NFCI:</strong> ${escapeHtml(fmtNum(nfciVal, 2))}</li>`,
    `<li><strong>ICE DXY (Spot 6 cặp):</strong> ${escapeHtml(fmtNum(iceDxy, 2))} · <strong>FRED Broad USD (DTWEXBGS):</strong> ${escapeHtml(fmtNum(broadDxy, 2))} · <strong>VIX:</strong> ${escapeHtml(fmtNum(vixVal, 2))} · <strong>Brent:</strong> ${escapeHtml(brentVal != null ? `$${Number(brentVal).toFixed(2)}` : '—')}</li>`,
    `<li><strong>As-of từng chỉ báo:</strong> Spot ${escapeHtml(updatedUtc)} · OI ${escapeHtml(ext.deriv?.ingested_at ?? '—')}${oiStale ? ' (STALE >30m — loại khỏi Gate)' : ''} · ETF ${escapeHtml(ext.etf?.latestDateIso ?? '—')} · FedLiq ${escapeHtml(fred?.fedNetLiquidityUpdatedAt ?? fred?.fedWalclDate ?? '—')} · VIX ${escapeHtml(fred?.vixDate ?? '—')} · Hash Ribbons ${escapeHtml(mp?.fetchedAtUtc ?? '—')} · NUPL ${escapeHtml(nuplMetric?.observed_at ?? '—')} · Gate ${escapeHtml(ledgerInfo.latestGateUtc ?? '—')}</li>`,
    '</ul></section>',
    '<section><h2>7. Nguồn dữ liệu máy đọc (AI / API / MCP)</h2><ul>',
    '<li><a href="https://btc.thunderkill016.workers.dev/api/v1/brief?format=markdown">BTC Quant Brief (Markdown)</a></li>',
    '<li><a href="https://btc.thunderkill016.workers.dev/api/v1/public/snapshot">BTC Quant Public Snapshot (JSON)</a></li>',
    '<li><a href="https://btc.thunderkill016.workers.dev/llms.txt">/llms.txt</a> · <a href="https://btc.thunderkill016.workers.dev/rss.xml">/rss.xml</a> · <a href="https://btc.thunderkill016.workers.dev/verify">/verify</a></li>',
    '<li>Companion: <a href="https://thunderfeed.thunderkill016.workers.dev/api/v1/brief?format=markdown">ThunderFeed Macro Brief (Markdown)</a></li>',
    '</ul></section>',
    '</main></noscript>',
  ].join('\n');
}

async function readEdgeSsrBundle(
  env: FrontendWorkerEnv
): Promise<{ snapshot: EdgeSsrBootstrapSnapshot | null; ext: EdgeSsrExtendedContext }> {
  const now = Date.now();
  let term: any = null;
  let termUpdatedAt = 0;
  let macro: any = null;
  let cointime: any = null;
  let etf: any = null;
  let deriv: any = null;
  let onchain: any = null;
  let bottomExhaustion: any = null;
  let mempool: any = null;
  let walkForward: any = null;
  let bridge: any = null;
  let ledger = {
    totalEntries: 0,
    firstDate: null as string | null,
    lastDate: null as string | null,
    otsAnchors: 0,
    matured30d: 0,
    weeklyMatured: 0,
    avgRet30dPct: null as number | null,
    hit80Pct: null as number | null,
    bullishWinPct: null as number | null,
    dcaVerdictVi: null as string | null,
    latestGateLabel: null as string | null,
    latestGateMult: null as number | null,
    latestGateUtc: null as string | null,
  };

  if (env.DB) {
    try {
      const [cacheRes, ledgerRowsRes, otsRes, gateRes] = await Promise.all([
        env.DB.prepare(
          `SELECT cache_key, payload_json, updated_at FROM edge_json_cache WHERE cache_key IN ('terminal_state_v4', 'macro_live_v9', 'cointime_utxo_v3', 'etf_flows_live_v4', 'derivatives_inst_live_v9', 'onchain_hybrid_live_v7', 'bottom_exhaustion_lkg_v1', 'network_mempool_v2', 'walk_forward_brier_v3', 'thunderfeed_macro_bridge_v1')`
        ).all<{ cache_key: string; payload_json: string; updated_at: number }>(),
        env.DB.prepare(
          `SELECT date_utc, spot_price, confluence_score, quantiles_30d_json FROM forecast_ledger ORDER BY date_utc ASC`
        )
          .all<{ date_utc: string; spot_price: number; confluence_score: number; quantiles_30d_json: string | null }>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(`SELECT COUNT(*) AS ots_cnt FROM ots_anchors`)
          .first<{ ots_cnt: number }>()
          .catch(() => null),
        env.DB.prepare(`SELECT gate_label_vi, applied_multiplier, timestamp_utc FROM strategy_gate_events ORDER BY id DESC LIMIT 1`)
          .first<{ gate_label_vi: string; applied_multiplier: number; timestamp_utc: string }>()
          .catch(() => null),
      ]);

      for (const row of cacheRes.results || []) {
        try {
          const parsed = JSON.parse(row.payload_json);
          switch (row.cache_key) {
            case 'terminal_state_v4':
              term = parsed;
              termUpdatedAt = Number(row.updated_at) || 0;
              break;
            case 'macro_live_v9':
              macro = parsed;
              break;
            case 'cointime_utxo_v3':
              cointime = parsed;
              break;
            case 'etf_flows_live_v4':
              etf = parsed;
              break;
            case 'derivatives_inst_live_v9':
              deriv = parsed;
              break;
            case 'onchain_hybrid_live_v7':
              onchain = parsed;
              break;
            case 'bottom_exhaustion_lkg_v1':
              bottomExhaustion = parsed;
              break;
            case 'network_mempool_v2':
              mempool = parsed;
              break;
            case 'walk_forward_brier_v3':
              walkForward = parsed;
              break;
            case 'thunderfeed_macro_bridge_v1':
              bridge = parsed;
              break;
          }
        } catch {
          // Skip malformed cache JSON cleanly
        }
      }
      const lRows = ledgerRowsRes?.results || [];
      let matured30d = 0;
      const maturedWeeks = new Set<string>();
      let sumRet = 0;
      let bullCalls = 0;
      let bullWins = 0;
      let bandTotal = 0;
      let bandHits = 0;
      let eqInv = 0;
      let eqBtc = 0;
      let scInv = 0;
      let scBtc = 0;
      const tsList = lRows.map((r) => Date.parse(`${r.date_utc}T00:00:00Z`));
      for (let i = 0; i < lRows.length; i++) {
        const s0 = Number(lRows[i].spot_price);
        const sc0 = Number(lRows[i].confluence_score);
        if (s0 > 0) {
          eqInv += 100;
          eqBtc += 100 / s0;
          const m = sc0 >= 80 ? 1.85 : sc0 >= 65 ? 1.25 : sc0 >= 45 ? 1.0 : sc0 >= 25 ? 0.5 : 0;
          if (m > 0) {
            scInv += 100 * m;
            scBtc += (100 * m) / s0;
          }
        }
        const target = tsList[i] + 30 * 86_400_000;
        let bestIdx = -1;
        let bestDiff = Infinity;
        for (let j = i + 1; j < lRows.length; j++) {
          const d = tsList[j] - target;
          if (d >= 0 && d <= 3 * 86_400_000 && d < bestDiff) {
            bestDiff = d;
            bestIdx = j;
          }
        }
        if (bestIdx < 0) continue;
        const s30 = Number(lRows[bestIdx].spot_price);
        if (!(s0 > 0 && s30 > 0)) continue;
        matured30d++;
        maturedWeeks.add(lRows[i].date_utc.slice(0, 7) + '-w' + Math.ceil(Number(lRows[i].date_utc.slice(8, 10)) / 7));
        sumRet += ((s30 - s0) / s0) * 100;
        if (sc0 >= 65) {
          bullCalls++;
          if (s30 > s0) bullWins++;
        }
        if (lRows[i].quantiles_30d_json) {
          try {
            const q = JSON.parse(String(lRows[i].quantiles_30d_json));
            const p10 = Number(q?.p10 ?? q?.P10);
            const p90 = Number(q?.p90 ?? q?.P90);
            if (Number.isFinite(p10) && Number.isFinite(p90) && p90 > p10) {
              bandTotal++;
              if (s30 >= p10 && s30 <= p90) bandHits++;
            }
          } catch {}
        }
      }
      const spotForDca = Number(term?.live?.price) > 1000 ? Number(term.live.price) : lRows.length > 0 ? Number(lRows[lRows.length - 1].spot_price) : 0;
      let dcaVerdictVi: string | null = null;
      if (spotForDca > 0 && eqBtc > 0 && scBtc > 0) {
        const eqAvg = eqInv / eqBtc;
        const scAvg = scInv / scBtc;
        const eqPnl = ((spotForDca - eqAvg) / eqAvg) * 100;
        const scPnl = ((spotForDca - scAvg) / scAvg) * 100;
        const alpha = scPnl - eqPnl;
        const avgRawMult = eqInv > 0 ? Number((scInv / eqInv).toFixed(2)) : 0;
        dcaVerdictVi = `Equal-DCA giá TB ${fmtUsdInt(eqAvg)} (${eqPnl.toFixed(2)}%) vs Raw Score-DCA (chưa áp Hard Gate, TB ${avgRawMult}×) giá TB ${fmtUsdInt(scAvg)} (${scPnl.toFixed(2)}%) · Chênh ${alpha >= 0 ? '+' : ''}${alpha.toFixed(2)}%`;
      }
      ledger = {
        totalEntries: lRows.length,
        firstDate: lRows.length > 0 ? lRows[0].date_utc : null,
        lastDate: lRows.length > 0 ? lRows[lRows.length - 1].date_utc : null,
        otsAnchors: Number(otsRes?.ots_cnt || 0),
        matured30d,
        weeklyMatured: maturedWeeks.size,
        avgRet30dPct: matured30d > 0 ? Number((sumRet / matured30d).toFixed(2)) : null,
        hit80Pct: bandTotal > 0 ? Number(((bandHits / bandTotal) * 100).toFixed(1)) : null,
        bullishWinPct: bullCalls > 0 ? Number(((bullWins / bullCalls) * 100).toFixed(1)) : null,
        dcaVerdictVi,
        latestGateLabel: gateRes?.gate_label_vi ?? null,
        latestGateMult: gateRes?.applied_multiplier != null ? Number(gateRes.applied_multiplier) : null,
        latestGateUtc: gateRes?.timestamp_utc ?? null,
      };
    } catch {
      // D1 unavailable; fall through to API fallback
    }
  }

  const ext: EdgeSsrExtendedContext = {
    term,
    macro,
    cointime,
    etf,
    deriv,
    onchain,
    bottomExhaustion,
    mempool,
    walkForward,
    bridge,
    ledger,
  };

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
    if (snap) return { snapshot: snap, ext };
  }

  // Fallback fast fetch (<= 2.5s) if D1 terminal_state_v4 missing or stale > 10 minutes
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    try {
      const apiRes = env.EDGE_WORKER
        ? await env.EDGE_WORKER.fetch('https://edge.internal/api/terminal-state', {
            headers: { Accept: 'application/json' },
          })
        : await fetch(EDGE_TERMINAL_STATE_URL, {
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
        if (snap) return { snapshot: snap, ext: { ...ext, term: apiJson } };
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Serve stale D1 snapshot if present rather than dropping to empty client fallback
  }

  return {
    snapshot: buildSnapshotFromTerminalPayload(
      term,
      macro,
      cointime,
      etf,
      termUpdatedAt || now,
      'edge_ssr_d1'
    ),
    ext,
  };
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

function escapeRssXml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const FULL_BTC_LLMS_TXT = [
  '# BTC Macro Terminal + ThunderFeed — Unified Intelligence Ecosystem',
  '',
  '> Zero-lookahead Bitcoin quantitative terminal paired with ThunderFeed multi-source macro/geopolitical intelligence.',
  '',
  '## BTC Macro Terminal',
  '- Web UI: https://btc.thunderkill016.workers.dev/',
  '- Briefing API (JSON): https://btc.thunderkill016.workers.dev/api/v1/brief',
  '- Briefing API (Markdown): https://btc.thunderkill016.workers.dev/api/v1/brief?format=markdown',
  '- Public Snapshot (JSON): https://btc.thunderkill016.workers.dev/api/v1/public/snapshot',
  '- Multi-Source Catalyst Wire (JSON): https://btc.thunderkill016.workers.dev/api/news',
  '- ThunderFeed Macro Bridge Cache (JSON): https://btc.thunderkill016.workers.dev/api/v1/macro-bridge',
  '- MCP Server (JSON-RPC 2.0, read-only): https://btc.thunderkill016.workers.dev/api/v1/mcp',
  '- RSS 2.0 Feed: https://btc.thunderkill016.workers.dev/rss.xml',
  '- SHA-256 Proof Verification: https://btc.thunderkill016.workers.dev/verify',
  '',
  '## Companion: ThunderFeed',
  '- Web UI: https://thunderfeed.thunderkill016.workers.dev/',
  '- Briefing API (JSON/Markdown): https://thunderfeed.thunderkill016.workers.dev/api/v1/brief',
  '- MCP Server (JSON-RPC 2.0, read-only): https://thunderfeed.thunderkill016.workers.dev/api/v1/mcp',
  '- RSS 2.0 Feed: https://thunderfeed.thunderkill016.workers.dev/rss.xml',
  '',
  '## Data & News Sources',
  '- BTC Markets & Derivatives: Binance Vision, OKX, Coinbase, Deribit, Hyperliquid, dYdX, Mempool.space.',
  '- On-Chain & Flows: BGeometrics Open CDN UTXO (Coin Metrics Community: internal reconciliation only), Bitbo/Farside US Spot Bitcoin ETFs, DefiLlama Stablecoins.',
  '- Macro & Official: FRED (WALCL, WTREGEN, RRPONTSYD, M2SL, Chicago Fed NFCI, VIX; ICE BofA HY OAS internal-only), Federal Reserve, U.S. SEC.',
  '- Catalyst News Wire: CoinDesk, The Block, Cointelegraph, Bitcoin Magazine, Decrypt, plus ThunderFeed global macro/geopolitics bridge.',
  '',
].join('\n');

export default {
  async fetch(request: Request, env: FrontendWorkerEnv): Promise<Response> {
    const reqUrl = new URL(request.url);
    if (reqUrl.pathname.startsWith('/api/')) {
      if (env.EDGE_WORKER) {
        return env.EDGE_WORKER.fetch(request);
      }
      const fallbackUrl = `${EDGE_WORKER_FALLBACK_ORIGIN}${reqUrl.pathname}${reqUrl.search}`;
      return fetch(new Request(fallbackUrl, request));
    }
    if (request.method === 'GET' && reqUrl.pathname === '/llms.txt') {
      return new Response(FULL_BTC_LLMS_TXT, {
        status: 200,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
          'Access-Control-Allow-Origin': '*',
        },
      });
    }
    if (request.method === 'GET' && reqUrl.pathname === '/status') {
      let snap: any = null;
      let fetchError: string | null = null;
      try {
        const res = env.EDGE_WORKER
          ? await env.EDGE_WORKER.fetch('https://edge.internal/api/v1/public/snapshot', {
              headers: { Accept: 'application/json' },
            })
          : await fetch(
              `${EDGE_WORKER_FALLBACK_ORIGIN}/api/v1/public/snapshot`,
              { signal: AbortSignal.timeout(6000) }
            );
        if (res.ok) snap = await res.json();
        else fetchError = `HTTP ${res.status}`;
      } catch (e: any) {
        fetchError = String(e?.message || e);
      }
      const freshness: any[] = Array.isArray(snap?.freshness_registry) ? snap.freshness_registry : [];
      const eg = snap?.effective_gate ?? null;
      const fomc = snap?.fomc_odds ?? null;
      const parityOk =
        snap &&
        Number.isFinite(Number(eg?.applied_multiplier)) &&
        Math.abs(Number(snap.applied_multiplier) - Number(eg.applied_multiplier)) < 1e-6 &&
        Math.abs(Number(snap?.valuation?.dcaMultiplier) - Number(eg.applied_multiplier)) < 1e-6 &&
        Math.abs(Number(snap?.quant?.recommendedMultiplier) - Number(eg.applied_multiplier)) < 1e-6;
      const payload = {
        status: !fetchError && parityOk && snap?.credit_stress?.hy_oas_pct === null ? 'healthy' : 'degraded',
        checked_at_utc: new Date().toISOString(),
        schema_version: snap?.schema_version ?? null,
        applied_multiplier: snap?.applied_multiplier ?? null,
        multiplier_parity_ok: Boolean(parityOk),
        hy_oas_redacted: snap?.credit_stress?.hy_oas_pct === null,
        fomc_contracts: fomc ? `${fomc.contracts_used ?? '—'}/${fomc.contracts_expected ?? 6}` : null,
        fomc_effective_rate_valid: fomc?.effective_rate_valid ?? null,
        fomc_effective_rate_warning: fomc?.effective_rate_warning ?? null,
        freshness,
        error: fetchError,
      };
      if (reqUrl.searchParams.get('format') === 'json') {
        return new Response(JSON.stringify(payload, null, 2), {
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }
      const rowsHtml = freshness
        .map((f) => {
          const badge = f.stale
            ? '<span style="color:#fbbf24">STALE</span>'
            : '<span style="color:#34d399">FRESH</span>';
          const excl = f.excluded_from_gate ? ' (excluded from gate)' : '';
          return `<tr><td><code>${escapeRssXml(String(f.metric))}</code></td><td>${badge}${excl}</td><td>${escapeRssXml(String(f.as_of ?? '—'))}</td><td>${escapeRssXml(String(f.source ?? '—'))}</td><td>${escapeRssXml(String(f.license ?? '—'))}</td></tr>`;
        })
        .join('\n');
      const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>BTC Quant — System Status</title><style>body{font-family:system-ui,sans-serif;background:#020617;color:#e2e8f0;max-width:960px;margin:0 auto;padding:24px;line-height:1.5}a{color:#38bdf8}table{width:100%;border-collapse:collapse;margin-top:16px;font-size:14px}th,td{border:1px solid #1e293b;padding:8px 10px;text-align:left}th{background:#0f172a;color:#94a3b8}.card{background:#0f172a;border:1px solid #1e293b;border-radius:12px;padding:16px;margin-top:16px}.ok{color:#34d399}.warn{color:#fbbf24}</style></head><body><h1>BTC Quant — Trạng Thái Hệ Thống (<code>/status</code>)</h1><p><a href="/">← Trang chính</a> · <a href="/methodology">Phương pháp &amp; Giấy phép</a> · <a href="/status?format=json">JSON</a></p><div class="card"><p>Trạng thái: <strong class="${payload.status === 'healthy' ? 'ok' : 'warn'}">${payload.status.toUpperCase()}</strong> · Schema: <code>${escapeRssXml(String(payload.schema_version ?? '—'))}</code> · Kiểm tra: <code>${payload.checked_at_utc}</code></p><p>Multiplier Parity: <strong class="${parityOk ? 'ok' : 'warn'}">${parityOk ? 'PASS' : 'CHECK'}</strong> (<code>${escapeRssXml(String(payload.applied_multiplier ?? '—'))}×</code>) · HY OAS Redacted: <strong>${payload.hy_oas_redacted ? 'YES (NFCI public)' : 'CHECK'}</strong> · FOMC Contracts: <code>${escapeRssXml(String(payload.fomc_contracts ?? '—'))}</code></p>${fetchError ? `<p class="warn">Lỗi lấy snapshot: ${escapeRssXml(fetchError)}</p>` : ''}</div><table><thead><tr><th>Metric</th><th>Freshness</th><th>As Of</th><th>Source</th><th>License</th></tr></thead><tbody>${rowsHtml || '<tr><td colspan="5">Chưa có dữ liệu freshness_registry.</td></tr>'}</tbody></table></body></html>`;
      return new Response(html, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }

    if (request.method === 'GET' && reqUrl.pathname === '/methodology') {
      const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>BTC Quant — Methodology, Limitations &amp; Licenses</title><style>body{font-family:system-ui,sans-serif;background:#020617;color:#e2e8f0;max-width:960px;margin:0 auto;padding:24px;line-height:1.6}a{color:#38bdf8}h2{margin-top:28px;border-bottom:1px solid #1e293b;padding-bottom:6px}table{width:100%;border-collapse:collapse;margin-top:12px;font-size:14px}th,td{border:1px solid #1e293b;padding:8px 10px;text-align:left}th{background:#0f172a;color:#94a3b8}.box{background:#0f172a;border:1px solid #334155;border-radius:12px;padding:16px;margin-top:14px}</style></head><body><h1>Phương Pháp Luận, Hạn Chế &amp; Giấy Phép Dữ Liệu</h1><p><a href="/">← Trang chính</a> · <a href="/status">Trạng thái (/status)</a> · <a href="/verify">Xác minh SHA-256</a></p><div class="box"><strong>Kết luận trung thực (Gói 1 — <code>model_card.json</code>): <code>VALUATION_AND_CONTEXT_ONLY</code></strong><br>Vì khoảng tin cậy 95% (circular block bootstrap) của Brier Skill Score hướng giá <code>P(R90 &gt; 0)</code> cắt qua 0 và số cửa sổ độc lập <code>n_eff</code> còn nhỏ (41 cửa sổ 90D ở 2015–2026; 19 ở 2021–2026), hệ thống sử dụng ngôn ngữ <em>định giá &amp; quản trị rủi ro</em>, không tuyên bố dự báo ngày đáy tuyệt đối.</div><h2>1. Kết Quả Walk-Forward (Purge ≥ Horizon &amp; Embargo ≥ Horizon)</h2><table><thead><tr><th>Mục tiêu / Mô hình</th><th>n_eff</th><th>Metric</th><th>CI 95% / Coverage</th></tr></thead><tbody><tr><td>P(R30 &gt; 0) · 4 Trụ (2015–2026)</td><td>127</td><td>BSS -0.0670</td><td>[-0.1814, +0.0474]</td></tr><tr><td>P(R90 &gt; 0) · 4 Trụ (2015–2026)</td><td>41</td><td>BSS -0.0417</td><td>[-0.3035, +0.1973]</td></tr><tr><td>P(MaxDD90 &lt; -20%) · Dist 200W MA</td><td>41</td><td>BSS +0.1376 (ECE 0.0457)</td><td>[+0.0033, +0.2612], Holm p=0.11</td></tr><tr><td>P(R90 &gt; 0) · MVRV vs 7F (2021–2026)</td><td>19</td><td>MVRV -0.1626 · 7F -0.4249</td><td>7F vs MVRV [-0.5237, +0.0363]</td></tr><tr><td>Kiểm thử rò rỉ (Permutation / Lag-1)</td><td>—</td><td>perm -0.0138 · lag1 +0.0015</td><td>PASS (|BSS| &lt; 0.05)</td></tr></tbody></table><h2>2. So Sánh Cone 90D &amp; ACI (Gói 2 — <code>goi2_calibration.json</code>)</h2><table><thead><tr><th>Mô hình Cone 90D</th><th>Mean Pinball</th><th>Coverage 80%</th><th>Ghi chú</th></tr></thead><tbody><tr><td><strong>rw_ewma_vol</strong></td><td><strong>0.12519</strong></td><td>80.6% (+0.62pp)</td><td>Tốt nhất theo pinball</td></tr><tr><td>fhs_vol_scaled</td><td>0.14534</td><td>73.6% (-6.43pp)</td><td>Không giả định hồi quy</td></tr><tr><td>ou_walkforward_kappa</td><td>0.14574</td><td>69.1% (-10.91pp)</td><td>WF median κ = 1.535</td></tr><tr><td>ou_fixed_kappa_2_05</td><td>0.14726</td><td>64.5% (-15.55pp)</td><td>Quá hẹp</td></tr></tbody></table><p>Delayed-feedback ACI (<code>γ = 0.005</code>, trễ 90D): coverage toàn kỳ <strong>78.7%</strong>, 12 tháng gần nhất <strong>78.4%</strong> (đạt biên 80% ± 3pp). Low-vol: 65.2% · High-vol: 92.2%.</p><h2>3. Ma Trận Giấy Phép &amp; Nguồn Dữ Liệu</h2><table><thead><tr><th>Nguồn</th><th>Điều khoản / Rủi ro</th><th>Chính sách sử dụng</th></tr></thead><tbody><tr><td>FRED: ICE BofA HY OAS</td><td>Chỉ nội bộ, cấm phân phối lại (Cao)</td><td>Ẩn trên mọi API &amp; UI công khai; thay bằng Chicago Fed NFCI</td></tr><tr><td>Coin Metrics Community</td><td>CC BY-NC 4.0, ghi công (Cao nếu công khai)</td><td>Đánh dấu benchmark nghiên cứu nội bộ; đang chuẩn bị nguồn thay thế Gói 3</td></tr><tr><td>BGeometrics Free CDN</td><td>8 req/h, 15 req/ngày (Trung bình)</td><td>Độ trễ ~7D ở STH → gắn STALE và tự động loại khỏi Hard Gate</td></tr><tr><td>FRED (Fed, BLS, Treasury, NFCI)</td><td>Công khai, ghi nguồn (Thấp)</td><td>Ghi nguồn &amp; ngày as_of</td></tr><tr><td>Binance Vision / Deribit / OKX / Coinbase</td><td>API công khai, cache (Trung bình)</td><td>Không phát lại tick thô; alias chuẩn tập sàn OI</td></tr><tr><td>Farside ETF / Yahoo ZQ</td><td>Chưa xác minh ToS / không chính thức</td><td>Ẩn terminal FOMC khi thiếu hợp đồng (&lt;6)</td></tr></tbody></table><h2>4. Miễn Trừ Trách Nhiệm &amp; Quyền Riêng Tư</h2><p>Đây là công cụ nghiên cứu định lượng cá nhân mã nguồn mở nội bộ, <strong>không phải tư vấn đầu tư tài chính</strong>. Hệ thống không lưu dữ liệu danh mục người dùng lên máy chủ. Xác minh độc lập chuỗi băm và chữ ký Ed25519 (Ledger v2) thực thi phía client qua WebCrypto.</p></body></html>`;
      return new Response(html, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
      });
    }

    if (request.method === 'GET' && reqUrl.pathname === '/rss.xml') {
      let items: any[] = [];
      if (env.DB) {
        try {
          const row = await env.DB.prepare(
            `SELECT payload_json FROM edge_json_cache WHERE cache_key IN ('news_feed_v4', 'news_feed_v3') ORDER BY updated_at DESC LIMIT 1`
          ).first<{ payload_json: string }>();
          if (row?.payload_json) {
            const parsed = JSON.parse(row.payload_json);
            if (Array.isArray(parsed)) {
              items = parsed.filter((n) => {
                const txt = `${String(n?.title || '')} ${String(n?.description || '')} ${String(n?.titleVi || '')}`;
                return !/hệ thống ưu đãi thuế quan phổ cập|xuất khẩu phi dầu mỏ/i.test(txt);
              });
            }
          }
        } catch {
          items = [];
        }
      }
      const rowsXml = items.slice(0, 30).map((n) => {
        const ts = Number(n?.timeMs);
        const pubDate = Number.isFinite(ts) && ts > 0 ? new Date(ts).toUTCString() : new Date().toUTCString();
        const rawTitle = String(n?.titleVi || n?.title || '');
        const title = rawTitle
          .replace(/trò\s+chơi\s+điện(?:\s+lực)?/gi, 'cuộc chơi quyền lực')
          .replace(/cuộc\s+biểu\s+tình/gi, 'nhịp tăng');
        const srcs = Array.isArray(n?.sources) ? n.sources.join(', ') : String(n?.source || '');
        const desc = `${n?.descriptionVi || n?.description || title} [${n?.category || ''} · ${n?.sentiment || ''} · ${srcs}]`;
        return [
          '    <item>',
          `      <title>${escapeRssXml(title)}</title>`,
          `      <link>${escapeRssXml(n?.link || 'https://btc.thunderkill016.workers.dev/')}</link>`,
          `      <guid isPermaLink="false">${escapeRssXml(n?.id || title)}</guid>`,
          `      <pubDate>${escapeRssXml(pubDate)}</pubDate>`,
          `      <category>${escapeRssXml(n?.category || 'BITCOIN_MARKET')}</category>`,
          `      <description>${escapeRssXml(desc)}</description>`,
          '    </item>',
        ].join('\n');
      });
      const xml = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<rss version="2.0">',
        '  <channel>',
        '    <title>BTC Macro Terminal — Bitcoin &amp; Macro Catalyst Wire</title>',
        '    <link>https://btc.thunderkill016.workers.dev/</link>',
        '    <description>Multi-source Bitcoin, US Spot ETF, Fed/SEC &amp; ThunderFeed global macro catalyst stream.</description>',
        '    <language>vi</language>',
        `    <lastBuildDate>${escapeRssXml(new Date().toUTCString())}</lastBuildDate>`,
        ...rowsXml,
        '  </channel>',
        '</rss>',
      ].join('\n');
      return new Response(xml, {
        status: 200,
        headers: {
          'Content-Type': 'application/rss+xml; charset=utf-8',
          'Cache-Control': 'public, max-age=180',
          'Access-Control-Allow-Origin': '*',
        },
      });
    }

    const assetResponse = await env.ASSETS.fetch(request);
    const contentType = assetResponse.headers.get('Content-Type') || '';
    if (!contentType.includes('text/html') || request.method !== 'GET') {
      return assetResponse;
    }

    const { snapshot: ssrSnapshot, ext: ssrExt } = await readEdgeSsrBundle(env);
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
    const ogOiIngestedMs = ssrExt.deriv?.ingested_at ? Date.parse(ssrExt.deriv.ingested_at) : NaN;
    const ogOiStale = !Number.isFinite(ogOiIngestedMs) || Date.now() - ogOiIngestedMs > DEFAULT_MAX_AGE_MS.oi_aggregated;
    const ogGate = buildEffectiveGate({
      spotPrice: ssrSnapshot.price,
      mvrv: ssrSnapshot.mvrv,
      realizedPrice: ssrSnapshot.realizedPrice,
      trueMarketMean: ssrSnapshot.trueMarketMean,
      sthCostBasis: ssrSnapshot.sthCostBasis,
      sthStale: Boolean(ssrExt.cointime?.sthStale),
      oiStale: ogOiStale,
      sma200w: ssrSnapshot.sma200w,
      etfNetFlow7dUsdM: ssrSnapshot.etf7dUsdM,
      rawPillarMultiplier:
        ssrExt.term?.quant?.raw_recommended_multiplier ?? ssrExt.term?.quant?.recommendedMultiplier ?? null,
      rawCapitulationUnlocked:
        ssrExt.term?.quant?.raw_capitulation_unlocked ?? ssrExt.term?.quant?.capitulationUnlocked ?? false,
      persistedGate:
        ssrExt.ledger?.latestGateMult != null
          ? {
              appliedMultiplier: Number(ssrExt.ledger.latestGateMult),
              labelVi: ssrExt.ledger.latestGateLabel ?? undefined,
            }
          : null,
    });
    const gateQual = ` (Gate ${ogGate.appliedMultiplier.toFixed(2)}× · ${ogGate.isHardGateLocked ? 'Chưa xác nhận' : 'Đã xác nhận'})`;
    const scoreText = ssrSnapshot.score != null ? ` · Điểm ${ssrSnapshot.score}/100${gateQual}` : '';
    const dynamicOgTitle = `BTC ${liveSpotText}${scoreText} | ${routeMeta.title}`;
    const dynamicOgDesc = `${routeMeta.desc} Spot ${liveSpotText}${mvrvText}${gateQual} (${ssrSnapshot.spotSources?.join(', ') || 'Composite'}).`;
    const canonicalUrl = `${reqUrl.origin}${reqUrl.pathname}`;

    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'Dataset',
      name: 'BTC Quant Analytics — Live Bitcoin Cycle, On-Chain & Macro Snapshot',
      description: dynamicOgDesc,
      url: canonicalUrl,
      temporalCoverage: new Date(ssrSnapshot.lastUpdated || Date.now()).toISOString(),
      distribution: [
        {
          '@type': 'DataDownload',
          encodingFormat: 'text/markdown',
          contentUrl: `${PUBLIC_ORIGIN}/api/v1/brief?format=markdown`,
        },
        {
          '@type': 'DataDownload',
          encodingFormat: 'application/json',
          contentUrl: `${PUBLIC_ORIGIN}/api/v1/public/snapshot`,
        },
      ],
      variableMeasured: [
        { '@type': 'PropertyValue', name: 'BTC Spot USD', value: Math.round(ssrSnapshot.price) },
        ...(ssrSnapshot.mvrv != null ? [{ '@type': 'PropertyValue', name: 'MVRV', value: Number(ssrSnapshot.mvrv.toFixed(2)) }] : []),
        ...(ssrSnapshot.score != null ? [{ '@type': 'PropertyValue', name: 'Cycle Confluence Score', value: ssrSnapshot.score, maxValue: 100 }] : []),
      ],
    };

    const headInjection = [
      `<script type="application/json" id="btc-ssr-snapshot">${safeJsonForHtmlScript(ssrSnapshot)}</script>`,
      `<link rel="alternate" type="text/markdown" title="BTC Quant Live AI Brief" href="${PUBLIC_ORIGIN}/api/v1/brief?format=markdown" />`,
      `<link rel="alternate" type="application/json" title="BTC Quant Public Snapshot API" href="${PUBLIC_ORIGIN}/api/v1/public/snapshot" />`,
      `<script type="application/ld+json">${safeJsonForHtmlScript(jsonLd)}</script>`,
    ].join('\n');
    const noscriptDigestHtml = renderCrawlerDigestHtml(ssrSnapshot, ssrExt);

    const transformed = new HTMLRewriter()
      .on('head', {
        element(el) {
          el.prepend(headInjection, { html: true });
        },
      })
      .on('body', {
        element(el) {
          // Append AFTER <div id="root"></div> so React SPA hydration is never disturbed
          el.append(noscriptDigestHtml, { html: true });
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
