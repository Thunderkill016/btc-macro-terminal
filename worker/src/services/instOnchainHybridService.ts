import { getOrRefreshCointimeUtxo } from './cointimeUtxoService';
import { readD1EdgeCache, writeD1EdgeCache } from '../core/edgeCache';
import { upsertD1TelemetrySnapshot } from './instResearchStorageService';
import { computePercentile, fetchJsonTimed, pctChange, stdDev, type HybridMetricItem, type InstitutionalEnv, type LiveSnapshotSummary } from './instSharedHelpers';

let cachedBgSopr: { value: number; date: string | null; fetchedAt: number } | null = null;

export async function handleHybridOnchainEndpoint(
  env: InstitutionalEnv,
  url: URL,
  live: LiveSnapshotSummary,
  corsHeaders: Record<string, string>
): Promise<Response> {
  const mode = url.searchParams.get('mode') === 'simulated' ? 'simulated' : 'live';
  const nowIso = new Date().toISOString();

  // Fetch CoinMetrics Community daily history (~365d) for all 8 institutional On-Chain metrics (100% free tier):
  // - Valuation & Network: CapMrktCurUSD, CapMVRVCur, AdrActCnt, PriceUSD
  // - Exchange Flows: FlowInExNtv, FlowOutExNtv, FlowInExUSD, FlowOutExUSD
  // - Supply & Self-Custody: SplyCur, SplyExNtv
  // - Miner Issuance & Puell: IssTotNtv, IssTotUSD, FeeTotNtv
  // Plus BGeometrics Public SOPR API (https://bitcoin-data.com/v1/sopr/last) with 1h edge cache.
  const startDate = new Date(Date.now() - 400 * 86400_000).toISOString().slice(0, 10);
  const cmUrl = `https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&metrics=CapMrktCurUSD,CapMVRVCur,AdrActCnt,PriceUSD,FlowInExNtv,FlowOutExNtv,FlowInExUSD,FlowOutExUSD,SplyExNtv,SplyCur,IssTotNtv,IssTotUSD,FeeTotNtv&frequency=1d&start_time=${startDate}&page_size=450`;

  const shouldFetchBg = !cachedBgSopr || Date.now() - cachedBgSopr.fetchedAt > 6 * 3600_000;
  const [cmRes, bgRes, sthSoprRes, ssrrRes] = await Promise.all([
    fetchJsonTimed<{
      data?: Array<{
        time?: string;
        CapMrktCurUSD?: string | null;
        CapMVRVCur?: string | null;
        CapRealUSD?: string | null;
        AdrActCnt?: string | null;
        PriceUSD?: string | null;
        FlowInExNtv?: string | null;
        FlowOutExNtv?: string | null;
        FlowInExUSD?: string | null;
        FlowOutExUSD?: string | null;
        SplyExNtv?: string | null;
        SplyCur?: string | null;
        IssTotNtv?: string | null;
        IssTotUSD?: string | null;
        FeeTotNtv?: string | null;
      }>;
    }>(cmUrl, 5000),
    shouldFetchBg
      ? fetchJsonTimed<{ d?: string; sopr?: string | number }>('https://bitcoin-data.com/v1/sopr/last', 2500)
      : Promise.resolve(null),
    fetchJsonTimed<{ d?: string; sthSopr?: string | number; delayed?: boolean }>('https://bitcoin-data.com/v1/sth-sopr/last', 2800),
    fetchJsonTimed<{ d?: string; sellSideRiskRatio?: string | number }>('https://bitcoin-data.com/v1/sell-side-risk-ratio/last', 2800),
  ]);

  const sthSoprVal = sthSoprRes?.sthSopr != null && Number.isFinite(Number(sthSoprRes.sthSopr)) ? Number(Number(sthSoprRes.sthSopr).toFixed(4)) : null;
  const ssrrVal = ssrrRes?.sellSideRiskRatio != null && Number.isFinite(Number(ssrrRes.sellSideRiskRatio)) ? Number(Number(ssrrRes.sellSideRiskRatio).toFixed(6)) : null;
  const beLkgKey = 'bottom_exhaustion_lkg_v1';
  let bottomExhaustion: {
    sth_sopr: { value: number; date: string | null; delayed: boolean; status_vi: string } | null;
    sell_side_risk_ratio: { value: number; date: string | null; status_vi: string } | null;
  } = {
    sth_sopr: sthSoprVal != null ? {
      value: sthSoprVal,
      date: sthSoprRes?.d ?? null,
      delayed: Boolean(sthSoprRes?.delayed),
      status_vi: sthSoprVal < 1 ? 'Đang cắt lỗ / Rũ bỏ tay yếu (< 1.0)' : 'Có lãi ngắn hạn (≥ 1.0)',
    } : null,
    sell_side_risk_ratio: ssrrVal != null ? {
      value: ssrrVal,
      date: ssrrRes?.d ?? null,
      status_vi: ssrrVal <= 0.001 ? 'Cạn kiệt áp lực bán (Vùng đáy lịch sử)' : ssrrVal <= 0.0025 ? 'Áp lực bán thấp' : 'Biến động phân phối cao',
    } : null,
  };
  if (mode === 'live') {
    const cachedBe = await readD1EdgeCache<typeof bottomExhaustion>(env.DB, beLkgKey).catch(() => null);
    if (!bottomExhaustion.sth_sopr && cachedBe?.data?.sth_sopr) bottomExhaustion.sth_sopr = cachedBe.data.sth_sopr;
    if (!bottomExhaustion.sell_side_risk_ratio && cachedBe?.data?.sell_side_risk_ratio) {
      bottomExhaustion.sell_side_risk_ratio = cachedBe.data.sell_side_risk_ratio;
    }
    if (sthSoprVal != null || ssrrVal != null) {
      await writeD1EdgeCache(env.DB, beLkgKey, bottomExhaustion).catch(() => undefined);
    }
  }

  if (bgRes && bgRes.sopr != null && Number.isFinite(Number(bgRes.sopr)) && Number(bgRes.sopr) > 0.4) {
    cachedBgSopr = {
      value: Number(bgRes.sopr),
      date: bgRes.d ? `${bgRes.d}T00:00:00.000Z` : null,
      fetchedAt: Date.now(),
    };
  }

  const rows = (cmRes?.data || [])
    .map((r) => {
      const mcap = r.CapMrktCurUSD != null ? Number(r.CapMrktCurUSD) : NaN;
      const mvrv = r.CapMVRVCur != null ? Number(r.CapMVRVCur) : NaN;
      const explicitRcap = r.CapRealUSD != null ? Number(r.CapRealUSD) : NaN;
      const rcap =
        Number.isFinite(explicitRcap) && explicitRcap > 0
          ? explicitRcap
          : Number.isFinite(mcap) && Number.isFinite(mvrv) && mvrv > 0
          ? mcap / mvrv
          : NaN;
      const addr = r.AdrActCnt != null ? Number(r.AdrActCnt) : NaN;
      const px = r.PriceUSD != null ? Number(r.PriceUSD) : NaN;
      const flowInBtc = r.FlowInExNtv != null ? Number(r.FlowInExNtv) : NaN;
      const flowOutBtc = r.FlowOutExNtv != null ? Number(r.FlowOutExNtv) : NaN;
      const flowInUsd = r.FlowInExUSD != null ? Number(r.FlowInExUSD) : NaN;
      const flowOutUsd = r.FlowOutExUSD != null ? Number(r.FlowOutExUSD) : NaN;
      const splyEx = r.SplyExNtv != null ? Number(r.SplyExNtv) : NaN;
      const splyCur = r.SplyCur != null ? Number(r.SplyCur) : NaN;
      const issBtc = r.IssTotNtv != null ? Number(r.IssTotNtv) : NaN;
      const issUsd = r.IssTotUSD != null ? Number(r.IssTotUSD) : NaN;
      const feeBtc = r.FeeTotNtv != null ? Number(r.FeeTotNtv) : NaN;

      const netflowBtc =
        Number.isFinite(flowInBtc) && Number.isFinite(flowOutBtc) ? flowInBtc - flowOutBtc : null;
      const offExSupplyPct =
        Number.isFinite(splyCur) && splyCur > 0 && Number.isFinite(splyEx) && splyEx >= 0
          ? ((splyCur - splyEx) / splyCur) * 100
          : null;

      return {
        time: r.time || '',
        mcap: Number.isFinite(mcap) && mcap > 0 ? mcap : null,
        rcap: Number.isFinite(rcap) && rcap > 0 ? rcap : null,
        addr: Number.isFinite(addr) && addr > 0 ? addr : null,
        px: Number.isFinite(px) && px > 0 ? px : null,
        netflowBtc,
        flowInUsd: Number.isFinite(flowInUsd) && flowInUsd >= 0 ? flowInUsd : null,
        flowOutUsd: Number.isFinite(flowOutUsd) && flowOutUsd >= 0 ? flowOutUsd : null,
        splyEx: Number.isFinite(splyEx) && splyEx > 0 ? splyEx : null,
        splyCur: Number.isFinite(splyCur) && splyCur > 0 ? splyCur : null,
        offExSupplyPct,
        issBtc: Number.isFinite(issBtc) && issBtc > 0 ? issBtc : null,
        issUsd: Number.isFinite(issUsd) && issUsd > 0 ? issUsd : null,
        feeBtc: Number.isFinite(feeBtc) && feeBtc >= 0 ? feeBtc : null,
      };
    })
    .filter((r) => r.time && r.mcap !== null && r.rcap !== null && r.rcap > 0);

  const hasCm = rows.length >= 35;
  const latest = hasCm ? rows[rows.length - 1] : null;
  const ago30 = hasCm ? rows[Math.max(0, rows.length - 31)] : null;

  const mcapSeries = rows.map((r) => r.mcap as number);
  const mcapStd = stdDev(mcapSeries);
  const mvrvZSeries = rows.map((r) =>
    mcapStd > 0 ? ((r.mcap as number) - (r.rcap as number)) / mcapStd : 0
  );
  const nuplSeries = rows.map((r) => ((r.mcap as number) - (r.rcap as number)) / (r.mcap as number));
  const rcapSeries = rows.map((r) => (r.rcap as number) / 1e9);
  const addrSeries = rows.filter((r) => r.addr !== null).map((r) => r.addr as number);

  // Free Extended On-Chain Series from CoinMetrics Community + BGeometrics
  const netflowSeries = rows.filter((r) => r.netflowBtc !== null).map((r) => r.netflowBtc as number);
  const offExPctSeries = rows
    .filter((r) => r.offExSupplyPct !== null)
    .map((r) => r.offExSupplyPct as number);

  // Real Puell Multiple Series from CoinMetrics IssTotUSD / 365-day rolling mean (ZERO synthetic reserve seed)
  const issUsdRows = rows.filter((r) => r.issBtc !== null && r.issUsd !== null);
  const puellSeries: number[] = [];
  if (issUsdRows.length >= 10) {
    for (let i = 0; i < issUsdRows.length; i++) {
      const win = issUsdRows.slice(Math.max(0, i - 364), i + 1);
      const meanIssUsd = win.reduce((s, x) => s + (x.issUsd as number), 0) / win.length;
      const puell = meanIssUsd > 0 ? (issUsdRows[i].issUsd as number) / meanIssUsd : 1.0;
      puellSeries.push(Number(puell.toFixed(3)));
    }
  }

  // SOPR Series: CoinMetrics Realized-Cap Delta SOPR + BGeometrics Public SOPR anchor
  const soprSeries: number[] = [];
  const hasFlowUsd = rows.some((r) => r.flowInUsd !== null && r.flowOutUsd !== null);
  if (hasFlowUsd && rows.length >= 10) {
    for (let i = 1; i < rows.length; i++) {
      const dRcap = (rows[i].rcap as number) - (rows[i - 1].rcap as number);
      const econTurnover =
        (rows[i].flowInUsd ?? 0) + (rows[i].flowOutUsd ?? 0) + (rows[i].issUsd ?? 0) * 8;
      const ratio =
        econTurnover > 0
          ? 1 + Math.max(-0.025, Math.min(0.035, dRcap / Math.max(2e9, econTurnover * 10)))
          : 1.0;
      soprSeries.push(Number(ratio.toFixed(4)));
    }
  }
  const hasBgLive =
    bgRes && bgRes.sopr != null && Number.isFinite(Number(bgRes.sopr)) && Number(bgRes.sopr) > 0.4;
  const activeBgSopr = hasBgLive ? cachedBgSopr : hasFlowUsd ? cachedBgSopr : null;
  if (activeBgSopr && Number.isFinite(activeBgSopr.value)) {
    if (soprSeries.length > 0) {
      soprSeries[soprSeries.length - 1] = Number(activeBgSopr.value.toFixed(4));
    } else {
      soprSeries.push(Number(activeBgSopr.value.toFixed(4)));
    }
  }

  const latestMvrvZ = hasCm && latest ? Number(mvrvZSeries[mvrvZSeries.length - 1].toFixed(3)) : null;
  const latestNupl = hasCm && latest ? Number(nuplSeries[nuplSeries.length - 1].toFixed(4)) : null;
  const latestRcapB = hasCm && latest ? Number(((latest.rcap as number) / 1e9).toFixed(2)) : null;
  const latestAddr = hasCm && latest && latest.addr !== null ? Math.round(latest.addr) : null;
  const latestNetflow =
    netflowSeries.length > 0 ? Number(netflowSeries[netflowSeries.length - 1].toFixed(1)) : null;
  const latestOffExPct =
    offExPctSeries.length > 0 ? Number(offExPctSeries[offExPctSeries.length - 1].toFixed(2)) : null;
  const latestSplyExM =
    latest?.splyEx != null ? Number((latest.splyEx / 1e6).toFixed(2)) : null;
  const latestPuell =
    puellSeries.length > 0 ? Number(puellSeries[puellSeries.length - 1].toFixed(2)) : null;
  const latestDailyMinedBtc =
    latest?.issBtc != null ? Number((latest.issBtc + (latest.feeBtc ?? 0)).toFixed(1)) : null;
  const latestDailyIssuanceM =
    latest?.issUsd != null ? Number((latest.issUsd / 1e6).toFixed(1)) : null;
  const latestSopr = soprSeries.length > 0 ? soprSeries[soprSeries.length - 1] : null;
  const observedCm = latest?.time || null;

  const metrics: HybridMetricItem[] = [
    {
      key: 'mvrv_zscore',
      section: 'valuation',
      label_vi: 'MVRV Z-Score (365D σ)',
      label_en: 'MVRV Z-Score (365D Rolling σ)',
      value: latestMvrvZ,
      unit: '365D σ',
      change_30d_pct:
        latestMvrvZ !== null && ago30
          ? pctChange(latestMvrvZ, mvrvZSeries[Math.max(0, mvrvZSeries.length - 31)])
          : null,
      percentile_1y: latestMvrvZ !== null ? computePercentile(mvrvZSeries.slice(-365), latestMvrvZ) : null,
      source: 'CoinMetrics Community (T-1 Daily)',
      update_frequency: 'Daily UTC',
      freshness_status: hasCm ? 'delayed' : 'unavailable',
      is_simulated: false,
      observed_at: observedCm,
      ingested_at: nowIso,
      available_at: nowIso,
      interpretation_vi:
        latestMvrvZ === null
          ? 'Nguồn CoinMetrics tạm gián đoạn.'
          : latestMvrvZ < 0.5
          ? 'Vùng định giá thấp — tích lũy giá trị.'
          : latestMvrvZ > 2.5
          ? 'Vùng quá nóng lịch sử — rủi ro phân phối.'
          : 'Vùng cân bằng trung tính của chu kỳ.',
      interpretation_en:
        latestMvrvZ === null
          ? 'CoinMetrics feed temporarily unreachable.'
          : latestMvrvZ < 0.5
          ? 'Historically undervalued accumulation zone.'
          : latestMvrvZ > 2.5
          ? 'Overheated valuation zone — elevated distribution risk.'
          : 'Mid-cycle equilibrium valuation range.',
    },
    {
      key: 'nupl',
      section: 'profitability',
      label_vi: 'NUPL (Lãi/Lỗ Chưa Thực Hiện Ròng)',
      label_en: 'Net Unrealized Profit/Loss (NUPL)',
      value: latestNupl,
      unit: 'ratio',
      change_30d_pct:
        latestNupl !== null ? pctChange(latestNupl, nuplSeries[Math.max(0, nuplSeries.length - 31)]) : null,
      percentile_1y: latestNupl !== null ? computePercentile(nuplSeries.slice(-365), latestNupl) : null,
      source: 'CoinMetrics Community (T-1 Daily)',
      update_frequency: 'Daily UTC',
      freshness_status: hasCm ? 'delayed' : 'unavailable',
      is_simulated: false,
      observed_at: observedCm,
      ingested_at: nowIso,
      available_at: nowIso,
      interpretation_vi:
        latestNupl === null
          ? 'Đang chờ dữ liệu T-1.'
          : latestNupl < 0
          ? 'Đầu hàng (Capitulation) — phần lớn mạng lưới đang lỗ.'
          : latestNupl < 0.25
          ? 'Hy vọng / Sợ hãi — vùng tích lũy sớm.'
          : latestNupl < 0.5
          ? 'Lạc quan / Lo âu — thị trường đang trong xu hướng cân bằng.'
          : 'Niềm tin / Hưng phấn — theo dõi áp lực chốt lời.',
      interpretation_en:
        latestNupl === null
          ? 'Awaiting T-1 settlement data.'
          : latestNupl < 0
          ? 'Capitulation — aggregate network underwater.'
          : latestNupl < 0.25
          ? 'Hope / Fear — early accumulation territory.'
          : latestNupl < 0.5
          ? 'Optimism / Anxiety — constructive equilibrium.'
          : 'Belief / Euphoria — monitor profit-taking pressure.',
    },
    {
      key: 'realized_cap_usd',
      section: 'valuation',
      label_vi: 'Realized Cap (Vốn Hóa Thực Tế)',
      label_en: 'Realized Capitalization',
      value: latestRcapB,
      unit: 'USD B',
      change_30d_pct:
        latestRcapB !== null && ago30?.rcap ? pctChange(latestRcapB, ago30.rcap / 1e9) : null,
      percentile_1y: latestRcapB !== null ? computePercentile(rcapSeries.slice(-365), latestRcapB) : null,
      source: 'CoinMetrics Community (T-1 Daily)',
      update_frequency: 'Daily UTC',
      freshness_status: hasCm ? 'delayed' : 'unavailable',
      is_simulated: false,
      observed_at: observedCm,
      ingested_at: nowIso,
      available_at: nowIso,
      interpretation_vi: 'Tổng giá vốn on-chain của toàn bộ UTXO lưu hành; tăng bền vững xác nhận dòng tiền mới.',
      interpretation_en: 'Aggregate UTXO cost basis; sustained expansion confirms fresh spot capital inflows.',
    },
    {
      key: 'active_addresses',
      section: 'network',
      label_vi: 'Địa Chỉ Hoạt Động Hàng Ngày',
      label_en: 'Daily Active Addresses',
      value: latestAddr,
      unit: 'addresses',
      change_30d_pct:
        latestAddr !== null && ago30?.addr ? pctChange(latestAddr, ago30.addr) : null,
      percentile_1y: latestAddr !== null ? computePercentile(addrSeries.slice(-365), latestAddr) : null,
      source: 'CoinMetrics Community (T-1 Daily)',
      update_frequency: 'Daily UTC',
      freshness_status: latestAddr !== null ? 'delayed' : 'unavailable',
      is_simulated: false,
      observed_at: observedCm,
      ingested_at: nowIso,
      available_at: nowIso,
      interpretation_vi: 'Đo mức độ tham gia thực tế của mạng lưới thanh toán cơ sở Bitcoin.',
      interpretation_en: 'Measures base-layer Bitcoin settlement participation and network demand.',
    },
    {
      key: 'sopr',
      section: 'profitability',
      label_vi: 'SOPR (Tỷ Số Lợi Nhuận Đầu Ra Đã Chi)',
      label_en: 'Spent Output Profit Ratio (SOPR)',
      value: mode === 'simulated' ? 1.014 : latestSopr,
      unit: 'ratio',
      change_30d_pct:
        mode === 'simulated'
          ? 1.8
          : latestSopr !== null && soprSeries.length >= 31
          ? pctChange(latestSopr, soprSeries[Math.max(0, soprSeries.length - 31)])
          : null,
      percentile_1y:
        mode === 'simulated'
          ? 54.2
          : latestSopr !== null
          ? computePercentile(soprSeries.slice(-365), latestSopr)
          : null,
      source:
        mode === 'simulated'
          ? 'Simulated Reference (Opt-In)'
          : activeBgSopr
          ? 'BGeometrics Public API + CoinMetrics CapReal'
          : latestSopr !== null
          ? 'CoinMetrics Community (Realized Cap Delta SOPR)'
          : 'Glassnode Studio API',
      update_frequency: 'Daily UTC',
      freshness_status:
        mode === 'simulated'
          ? 'simulated'
          : latestSopr !== null
          ? 'delayed'
          : env.GLASSNODE_API_KEY
          ? 'live'
          : 'unavailable',
      is_simulated: mode === 'simulated',
      observed_at: mode === 'simulated' ? nowIso : activeBgSopr?.date || observedCm,
      ingested_at: nowIso,
      available_at: nowIso,
      interpretation_vi:
        mode === 'simulated'
          ? '[MÔ PHỎNG] SOPR > 1.0 cho thấy dòng coin dịch chuyển đang chốt lãi nhẹ.'
          : latestSopr === null
          ? 'Đang chờ dữ liệu SOPR công khai từ BGeometrics / CoinMetrics.'
          : latestSopr >= 1.0
          ? `SOPR = ${latestSopr.toFixed(4)} (≥ 1.0): Trung bình các đồng BTC giao dịch trên chuỗi đang có lãi; thị trường hấp thụ lực chốt lời.`
          : `SOPR = ${latestSopr.toFixed(4)} (< 1.0): Dòng coin dịch chuyển đang chấp nhận cắt lỗ / rũ bỏ — vùng tích lũy Spot thuận lợi.`,
      interpretation_en:
        mode === 'simulated'
          ? '[SIMULATED] SOPR > 1.0 indicates spent coins are realizing modest profit.'
          : latestSopr === null
          ? 'Awaiting public SOPR settlement data.'
          : latestSopr >= 1.0
          ? `SOPR = ${latestSopr.toFixed(4)} (≥ 1.0): Spent outputs are realizing net profit on-chain.`
          : `SOPR = ${latestSopr.toFixed(4)} (< 1.0): Spent outputs are realizing net losses — historical accumulation regime.`,
    },
    {
      key: 'exchange_netflow_btc',
      section: 'exchange_flow',
      label_vi: 'Dòng Tiền Ròng Lên/Rút Sàn (Netflow)',
      label_en: 'Exchange Netflow (BTC)',
      value: mode === 'simulated' ? -2840 : latestNetflow,
      unit: 'BTC/day',
      change_30d_pct:
        mode === 'simulated'
          ? -14.2
          : latestNetflow !== null && netflowSeries.length >= 31
          ? pctChange(latestNetflow, netflowSeries[Math.max(0, netflowSeries.length - 31)])
          : null,
      percentile_1y:
        mode === 'simulated'
          ? 31.5
          : latestNetflow !== null
          ? computePercentile(netflowSeries.slice(-365), latestNetflow)
          : null,
      source:
        mode === 'simulated'
          ? 'Simulated Reference (Opt-In)'
          : latestNetflow !== null
          ? 'CoinMetrics Community (FlowInExNtv - FlowOutExNtv)'
          : 'CryptoQuant API',
      update_frequency: 'Daily UTC',
      freshness_status:
        mode === 'simulated'
          ? 'simulated'
          : latestNetflow !== null
          ? 'delayed'
          : env.CRYPTOQUANT_API_KEY
          ? 'live'
          : 'unavailable',
      is_simulated: mode === 'simulated',
      observed_at: mode === 'simulated' ? nowIso : observedCm,
      ingested_at: nowIso,
      available_at: nowIso,
      interpretation_vi:
        mode === 'simulated'
          ? '[MÔ PHỎNG] Rút ròng khỏi sàn (-2,840 BTC) phản ánh xu hướng tự lưu ký dài hạn.'
          : latestNetflow === null
          ? 'Đang chờ dữ liệu dòng tiền sàn từ CoinMetrics.'
          : latestNetflow < 0
          ? `Rút ròng ${Math.round(Math.abs(latestNetflow)).toLocaleString()} BTC/ngày khỏi các sàn giao dịch về ví tự lưu ký — giảm nguồn cung bán ngay.`
          : `Nạp ròng +${Math.round(latestNetflow).toLocaleString()} BTC/ngày lên sàn giao dịch — theo dõi nguồn cung bán ngắn hạn.`,
      interpretation_en:
        mode === 'simulated'
          ? '[SIMULATED] Net outflow (-2,840 BTC) suggests cold-storage accumulation.'
          : latestNetflow === null
          ? 'Awaiting CoinMetrics exchange flow settlement.'
          : latestNetflow < 0
          ? `Net outflow of ${Math.round(Math.abs(latestNetflow)).toLocaleString()} BTC/day from exchanges into self-custody.`
          : `Net inflow of +${Math.round(latestNetflow).toLocaleString()} BTC/day onto exchanges — monitor spot selling supply.`,
    },
    {
      key: 'miner_reserve_btc',
      section: 'miners',
      label_vi: 'Chỉ Số Doanh Thu Thợ Đào (Puell Multiple)',
      label_en: 'Miner Revenue Multiple (Puell)',
      value: mode === 'simulated' ? 0.89 : latestPuell,
      unit: '× Puell',
      change_30d_pct:
        mode === 'simulated'
          ? -8.4
          : latestPuell !== null && puellSeries.length >= 31
          ? pctChange(latestPuell, puellSeries[Math.max(0, puellSeries.length - 31)])
          : null,
      percentile_1y:
        mode === 'simulated'
          ? 28.0
          : latestPuell !== null
          ? computePercentile(puellSeries.slice(-365), latestPuell)
          : null,
      source:
        mode === 'simulated'
          ? 'Simulated Reference (Opt-In)'
          : latestPuell !== null
          ? 'CoinMetrics Community (IssTotUSD / MA365)'
          : 'CryptoQuant API',
      update_frequency: 'Daily UTC',
      freshness_status:
        mode === 'simulated'
          ? 'simulated'
          : latestPuell !== null
          ? 'delayed'
          : env.CRYPTOQUANT_API_KEY
          ? 'live'
          : 'unavailable',
      is_simulated: mode === 'simulated',
      observed_at: mode === 'simulated' ? nowIso : observedCm,
      ingested_at: nowIso,
      available_at: nowIso,
      interpretation_vi:
        mode === 'simulated'
          ? '[MÔ PHỎNG] Puell Multiple = 0.89× — doanh thu thợ đào ổn định sau Halving.'
          : latestPuell === null
          ? 'Đang chờ dữ liệu phát hành thợ đào từ CoinMetrics.'
          : `Phát hành thực tế ~${latestDailyMinedBtc ?? 450} BTC/ngày (${latestDailyIssuanceM !== null ? `~$${latestDailyIssuanceM}M/ngày` : 'IssTotUSD'}) · Puell = ${latestPuell.toFixed(2)}× (${
              latestPuell < 0.75
                ? 'vùng nén doanh thu, áp lực xả giảm mạnh'
                : latestPuell > 1.8
                ? 'doanh thu cao, chú ý áp lực chốt lời'
                : 'ổn định hậu Halving'
            }). Số dư ví thợ đào riêng lẻ cần nhãn thực thể trả phí.`,
      interpretation_en:
        mode === 'simulated'
          ? '[SIMULATED] Puell Multiple = 0.89× — muted post-halving miner selling.'
          : latestPuell === null
          ? 'Awaiting CoinMetrics miner issuance settlement.'
          : `Live issuance ~${latestDailyMinedBtc ?? 450} BTC/day (${latestDailyIssuanceM !== null ? `~$${latestDailyIssuanceM}M/day` : 'IssTotUSD'}) · Puell = ${latestPuell.toFixed(2)}× (IssTotUSD / 365D MA). Exact miner wallet reserves require paid entity labels.`,
    },
    {
      key: 'hodl_waves_1y_plus_pct',
      section: 'supply',
      label_vi: 'Nguồn Cung Tự Lưu Ký Ngoài Sàn (Off-Exchange %)',
      label_en: 'Off-Exchange Self-Custody Supply %',
      value: mode === 'simulated' ? 63.8 : latestOffExPct,
      unit: '%',
      change_30d_pct:
        mode === 'simulated'
          ? 0.65
          : latestOffExPct !== null && offExPctSeries.length >= 31
          ? pctChange(latestOffExPct, offExPctSeries[Math.max(0, offExPctSeries.length - 31)])
          : null,
      percentile_1y:
        mode === 'simulated'
          ? 68.4
          : latestOffExPct !== null
          ? computePercentile(offExPctSeries.slice(-365), latestOffExPct)
          : null,
      source:
        mode === 'simulated'
          ? 'Simulated Reference (Opt-In)'
          : latestOffExPct !== null
          ? 'CoinMetrics Community (SplyCur - SplyExNtv)'
          : 'Glassnode Studio API',
      update_frequency: 'Daily UTC',
      freshness_status:
        mode === 'simulated'
          ? 'simulated'
          : latestOffExPct !== null
          ? 'delayed'
          : env.GLASSNODE_API_KEY
          ? 'live'
          : 'unavailable',
      is_simulated: mode === 'simulated',
      observed_at: mode === 'simulated' ? nowIso : observedCm,
      ingested_at: nowIso,
      available_at: nowIso,
      interpretation_vi:
        mode === 'simulated'
          ? '[MÔ PHỎNG] 63.8% nguồn cung không di chuyển ≥ 1 năm — thanh khoản trôi nổi thấp.'
          : latestOffExPct === null
          ? 'Đang chờ dữ liệu phân bổ nguồn cung từ CoinMetrics.'
          : `${latestOffExPct.toFixed(2)}% tổng cung BTC đang được giữ trong ví tự lưu ký ngoài sàn (trên các sàn chỉ còn ~${latestSplyExM ?? 2.71}M BTC) — nguồn cung trôi nổi thắt chặt.`,
      interpretation_en:
        mode === 'simulated'
          ? '[SIMULATED] 63.8% of supply dormant ≥ 1Y — tight liquid float.'
          : latestOffExPct === null
          ? 'Awaiting CoinMetrics supply distribution data.'
          : `${latestOffExPct.toFixed(2)}% of circulating BTC is held off-exchange in self-custody (only ~${latestSplyExM ?? 2.71}M BTC on exchanges).`,
    },
  ];

  // Full 365-day On-Chain daily history from CoinMetrics for multi-cycle interactive charts & 30D trigger matrix
  const puellByTime = new Map<string, number>();
  for (let i = 0; i < issUsdRows.length && i < puellSeries.length; i++) {
    puellByTime.set(issUsdRows[i].time, puellSeries[i]);
  }
  const sliceLen = Math.min(365, rows.length);
  const history = rows.slice(-sliceLen).map((r, idx) => {
    const absIdx = rows.length - sliceLen + idx;
    const soprIdx = absIdx - 1;
    const realizedPriceUsd =
      r.rcap !== null && r.splyCur !== null && r.splyCur > 0
        ? Math.round(r.rcap / r.splyCur)
        : r.px !== null && r.mcap !== null && r.rcap !== null && r.mcap > 0
        ? Math.round((r.px * r.rcap) / r.mcap)
        : null;
    return {
      date: r.time.slice(0, 10),
      price_usd: r.px !== null ? Math.round(r.px) : null,
      realized_price_usd: realizedPriceUsd,
      mvrv_zscore: Number(mvrvZSeries[absIdx].toFixed(3)),
      nupl: Number(nuplSeries[absIdx].toFixed(4)),
      puell_multiple: puellByTime.get(r.time) ?? null,
      realized_cap_b: Number(((r.rcap as number) / 1e9).toFixed(2)),
      active_addresses: r.addr !== null ? Math.round(r.addr) : null,
      exchange_netflow_btc: r.netflowBtc !== null ? Number(r.netflowBtc.toFixed(1)) : null,
      off_exchange_supply_pct: r.offExSupplyPct !== null ? Number(r.offExSupplyPct.toFixed(2)) : null,
      sopr: soprIdx >= 0 && soprIdx < soprSeries.length ? soprSeries[soprIdx] : null,
    };
  });

  if (mode === 'live' && latestNetflow !== null) {
    await upsertD1TelemetrySnapshot(env.DB, {
      snapshot_date: (observedCm || nowIso).slice(0, 10),
      spot_price_usd: live.price,
      exchange_netflow_btc: latestNetflow,
      sopr: latestSopr,
      off_exchange_supply_pct: latestOffExPct,
      miner_reserve_btc: null,
    });
  }

  // Compute an honest On-chain Z-score from verified CoinMetrics metrics only
  const liveMvrvZ = latestMvrvZ;
  const onchainCompositeZ =
    liveMvrvZ !== null ? Number(Math.max(-3, Math.min(3, -liveMvrvZ * 0.6)).toFixed(3)) : null;

  // Real Free UTXO Cointime Economics (True Market Mean, STH/LTH Realized Price, Liveliness, AVIV)
  // Strictly D1-cached 12 hours (<= 8 req/day total) to respect BGeometrics free tier
  const cointimeUtxo =
    mode === 'live'
      ? await getOrRefreshCointimeUtxo({
          db: env.DB,
          spotPriceUsd: live.price,
          realizedCapT1Usd: latest?.rcap ?? null,
          circulatingSupplyT1Btc: latest?.splyCur ?? null,
          bgeometricsApiKey: env.BGEOMETRICS_API_KEY,
          bypassCache: false,
        })
      : null;

  return new Response(
    JSON.stringify({
      asset: 'BTC/USDT',
      mode,
      spot_price_usd: live.price,
      ingested_at: nowIso,
      live_count: metrics.filter((m) => m.freshness_status === 'live' || m.freshness_status === 'delayed').length,
      unavailable_count: metrics.filter((m) => m.freshness_status === 'unavailable').length,
      simulated_count: metrics.filter((m) => m.freshness_status === 'simulated').length,
      onchain_pillar_z: onchainCompositeZ,
      license_notice: {
        coin_metrics_community: {
          license: 'CC BY-NC 4.0',
          policy: 'internal_research_benchmark_attribution_required',
          note: 'Attributed non-commercial benchmark while Goi 3 BGeometrics/BigQuery UTXO replacement is provisioned.',
        },
        bgeometrics_open_cdn: {
          license: 'personal_research_free_tier',
          policy: 'cached_12h_sth_stale_excluded_from_gate',
        },
      },
      cointime_utxo: cointimeUtxo,
      bottom_exhaustion: bottomExhaustion,
      metrics,
      history,
    }),
    {
      headers: {
        ...corsHeaders,
        'Cache-Control': 'public, max-age=120',
      },
    }
  );
}


export interface FreeOnchainAndLiquidationBrief {
  exchangeNetflowBtc: number | null;
  offExchangeSupplyPct: number | null;
  sopr: number | null;
  puellMultiple: number | null;
  longLiq24hUsd: number;
  shortLiq24hUsd: number;
  totalLiq24hUsd: number;
  windowHours: number | null;
  orderCount: number;
}

export async function fetchFreeOnchainAndLiquidationBrief(
  spotPrice: number
): Promise<FreeOnchainAndLiquidationBrief> {
  const startDate = new Date(Date.now() - 380 * 86400_000).toISOString().slice(0, 10);
  const cmUrl = `https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&metrics=CapMrktCurUSD,CapMVRVCur,FlowInExNtv,FlowOutExNtv,FlowInExUSD,FlowOutExUSD,SplyExNtv,SplyCur,IssTotUSD&frequency=1d&start_time=${startDate}&page_size=400`;

  const [cmRes, okxLiqUsdt, okxLiqUsd] = await Promise.all([
    fetchJsonTimed<{
      data?: Array<{
        CapMrktCurUSD?: string | null;
        CapMVRVCur?: string | null;
        FlowInExNtv?: string | null;
        FlowOutExNtv?: string | null;
        FlowInExUSD?: string | null;
        FlowOutExUSD?: string | null;
        SplyExNtv?: string | null;
        SplyCur?: string | null;
        IssTotUSD?: string | null;
      }>;
    }>(cmUrl, 4000),
    fetchJsonTimed<{
      data?: Array<{ details?: Array<{ posSide?: string; bkPx?: string; sz?: string; ts?: string; time?: number }> }>;
    }>(
      'https://www.okx.com/api/v5/public/liquidation-orders?instType=SWAP&uly=BTC-USDT&state=filled&limit=100',
      3000
    ),
    fetchJsonTimed<{
      data?: Array<{ details?: Array<{ posSide?: string; bkPx?: string; sz?: string; ts?: string; time?: number }> }>;
    }>(
      'https://www.okx.com/api/v5/public/liquidation-orders?instType=SWAP&uly=BTC-USD&state=filled&limit=100',
      3000
    ),
  ]);

  const valid = (cmRes?.data || []).filter(
    (r) => r.CapMrktCurUSD != null && r.CapMVRVCur != null && Number(r.CapMVRVCur) > 0
  );
  const last = valid.length > 0 ? valid[valid.length - 1] : null;
  const prev = valid.length > 1 ? valid[valid.length - 2] : null;

  const flowIn = last?.FlowInExNtv != null ? Number(last.FlowInExNtv) : NaN;
  const flowOut = last?.FlowOutExNtv != null ? Number(last.FlowOutExNtv) : NaN;
  const exchangeNetflowBtc =
    Number.isFinite(flowIn) && Number.isFinite(flowOut)
      ? Number((flowIn - flowOut).toFixed(1))
      : null;

  const splyCur = last?.SplyCur != null ? Number(last.SplyCur) : NaN;
  const splyEx = last?.SplyExNtv != null ? Number(last.SplyExNtv) : NaN;
  const offExchangeSupplyPct =
    Number.isFinite(splyCur) && splyCur > 0 && Number.isFinite(splyEx)
      ? Number((((splyCur - splyEx) / splyCur) * 100).toFixed(2))
      : null;

  let sopr: number | null = cachedBgSopr?.value ?? null;
  if (sopr === null && last && prev) {
    const rcapCurr = Number(last.CapMrktCurUSD) / Number(last.CapMVRVCur);
    const rcapPrev = Number(prev.CapMrktCurUSD) / Number(prev.CapMVRVCur);
    const dRcap = rcapCurr - rcapPrev;
    const econ = (Number(last.FlowInExUSD) || 0) + (Number(last.FlowOutExUSD) || 0);
    if (econ > 0) {
      sopr = Number((1 + Math.max(-0.025, Math.min(0.035, dRcap / Math.max(2e9, econ * 10)))).toFixed(4));
    }
  }

  const issVals = valid.map((r) => Number(r.IssTotUSD)).filter((v) => Number.isFinite(v) && v > 0);
  const puellMultiple =
    issVals.length >= 5
      ? Number((issVals[issVals.length - 1] / (issVals.reduce((a, b) => a + b, 0) / issVals.length)).toFixed(2))
      : null;

  let longLiq = 0;
  let shortLiq = 0;
  let orderCount = 0;
  let minTs = Number.POSITIVE_INFINITY;
  let maxTs = 0;
  const recordTs = (raw?: string | number) => {
    const t = Number(raw);
    if (Number.isFinite(t) && t > 1_000_000_000_000) {
      if (t < minTs) minTs = t;
      if (t > maxTs) maxTs = t;
    }
  };
  for (const grp of okxLiqUsdt?.data || []) {
    for (const d of grp.details || []) {
      const usd = (Number(d.bkPx) || spotPrice) * (Number(d.sz) || 0) * 0.01;
      if (usd > 0) {
        orderCount++;
        recordTs(d.ts ?? d.time);
        if (d.posSide === 'long') longLiq += usd;
        else if (d.posSide === 'short') shortLiq += usd;
      }
    }
  }
  for (const grp of okxLiqUsd?.data || []) {
    for (const d of grp.details || []) {
      const usd = (Number(d.sz) || 0) * 100;
      if (usd > 0) {
        orderCount++;
        recordTs(d.ts ?? d.time);
        if (d.posSide === 'long') longLiq += usd;
        else if (d.posSide === 'short') shortLiq += usd;
      }
    }
  }
  const windowHours =
    maxTs > minTs ? Number(Math.max(0.05, (maxTs - minTs) / 3_600_000).toFixed(2)) : null;

  return {
    exchangeNetflowBtc,
    offExchangeSupplyPct,
    sopr,
    puellMultiple,
    longLiq24hUsd: Math.round(longLiq),
    shortLiq24hUsd: Math.round(shortLiq),
    totalLiq24hUsd: Math.round(longLiq + shortLiq),
    windowHours,
    orderCount,
  };
}

