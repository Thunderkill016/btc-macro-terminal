import { cleanCoinDays, closedPrices, rollingMetrics, type CmDay } from '../../../src/domain/quant/onchainDaily';
import { bgObservation, capDeltaProxy, type BgObservation } from './soprObservation';
import { COINTIME_BQ_T0_KEY, getOrRefreshCointimeUtxo, validateBigQueryT0Payload, type BigQueryT0OnchainRecord } from './cointimeUtxoService';
import { readD1EdgeCache, writeD1EdgeCache } from '../core/edgeCache';
import { upsertD1TelemetrySnapshot } from './instResearchStorageService';
import { computePercentile, fetchJsonTimed, pctChange, type HybridMetricItem, type InstitutionalEnv, type LiveSnapshotSummary } from './instSharedHelpers';

let cachedBgSopr: (NonNullable<ReturnType<typeof bgObservation>> & { fetchedAt: number }) | null = null;
const BG_FREE_API_GATE_KEY = 'bg_free_api_gate_v1';
const BG_SOPR_LKG_KEY = 'bg_sopr_lkg_v1';
const BG_FREE_API_TTL_MS = 6 * 3600_000;
const BQ_T0_MAX_AGE_MS = 72 * 3600_000;

export async function handleHybridOnchainEndpoint(
  env: InstitutionalEnv,
  url: URL,
  live: LiveSnapshotSummary,
  corsHeaders: Record<string, string>
): Promise<Response> {
  const mode = url.searchParams.get('mode') === 'simulated' ? 'simulated' : 'live';
  const nowIso = new Date().toISOString();

  // Fetch CoinMetrics Community daily history (365 days plus rolling warm-up) for all 8 institutional On-Chain metrics (100% free tier):
  // - Valuation & Network: CapMrktCurUSD, CapMVRVCur, AdrActCnt, PriceUSD
  // - Exchange Flows: FlowInExNtv, FlowOutExNtv, FlowInExUSD, FlowOutExUSD
  // - Supply & Self-Custody: SplyCur, SplyExNtv
  // - Miner Issuance & Puell: IssTotNtv, IssTotUSD, FeeTotNtv
  // Plus BGeometrics Public SOPR API (https://bitcoin-data.com/v1/sopr/last) with 6h isolate cache.
  const startDate = new Date(Date.now() - 760 * 86400_000).toISOString().slice(0, 10);
  const cmUrl = `https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&metrics=CapMrktCurUSD,CapMVRVCur,AdrActCnt,PriceUSD,FlowInExNtv,FlowOutExNtv,FlowInExUSD,FlowOutExUSD,SplyExNtv,SplyCur,IssTotNtv,IssTotUSD,FeeTotNtv&frequency=1d&start_time=${startDate}&page_size=1000`;

  const beLkgKey = 'bottom_exhaustion_lkg_v2';
  const [cachedBe, cachedBgSoprRow, bgGate, bqRow] =
    mode === 'live'
      ? await Promise.all([
          readD1EdgeCache<{
            sth_sopr: ReturnType<typeof bgObservation>;
            sell_side_risk_ratio: { value: number; date: string | null; status_vi: string; delayed?: boolean | null; is_lkg: boolean } | null;
          }>(env.DB, beLkgKey).catch(() => null),
          readD1EdgeCache<NonNullable<ReturnType<typeof bgObservation>>>(env.DB, BG_SOPR_LKG_KEY).catch(() => null),
          readD1EdgeCache<{ ts: number }>(env.DB, BG_FREE_API_GATE_KEY).catch(() => null),
          readD1EdgeCache<BigQueryT0OnchainRecord>(env.DB, COINTIME_BQ_T0_KEY).catch(() => null),
        ])
      : [null, null, null, null];

  const nowMs = Date.now();
  const bgGateFresh = Boolean(bgGate && nowMs - bgGate.updatedAt < BG_FREE_API_TTL_MS);
  const validBq = bqRow?.data ? validateBigQueryT0Payload(bqRow.data) : null;
  const bqComputedMs = validBq ? Date.parse(validBq.computedAtUtc) : NaN;
  const hasFreshBqSthSopr = Boolean(
    validBq &&
      validBq.sthSopr !== null &&
      Number.isFinite(bqComputedMs) &&
      nowMs - bqComputedMs <= BQ_T0_MAX_AGE_MS &&
      bqComputedMs <= nowMs + 300_000
  );
  const shouldFetchBg = mode === 'live' && !bgGateFresh;
  const shouldFetchBgSthSopr = shouldFetchBg && !hasFreshBqSthSopr;

  if (shouldFetchBg && env.DB) {
    await writeD1EdgeCache(env.DB, BG_FREE_API_GATE_KEY, { ts: nowMs }).catch(() => {});
  }

  const [cmRes, bgRes, sthSoprRes, ssrrRes] = await Promise.all([
    fetchJsonTimed<{ data?: CmDay[] }>(cmUrl, 8000),
    shouldFetchBg
      ? fetchJsonTimed<BgObservation>('https://bitcoin-data.com/v1/sopr/last', 2500)
      : Promise.resolve(null),
    shouldFetchBgSthSopr
      ? fetchJsonTimed<BgObservation>('https://bitcoin-data.com/v1/sth-sopr/last', 2800)
      : Promise.resolve(null),
    shouldFetchBg
      ? fetchJsonTimed<{ d?: string; sellSideRiskRatio?: string | number; delayed?: boolean }>('https://bitcoin-data.com/v1/sell-side-risk-ratio/last', 2800)
      : Promise.resolve(null),
  ]);

  const sthPoint = bgObservation(sthSoprRes, 'sth');
  const risk = ssrrRes?.sellSideRiskRatio;
  const ssrrVal = (typeof risk === 'number' || (typeof risk === 'string' && risk.trim())) &&
    Number.isFinite(Number(risk)) && Number(risk) >= 0 ? Number(Number(risk).toFixed(6)) : null;
  let bottomExhaustion: {
    sth_sopr: ReturnType<typeof bgObservation>;
    sell_side_risk_ratio: { value: number; date: string | null; status_vi: string; delayed?: boolean | null; is_lkg: boolean } | null;
  } = {
    sth_sopr: sthPoint,
    sell_side_risk_ratio: ssrrVal != null ? {
      value: ssrrVal,
      date: ssrrRes?.d ?? null,
      delayed: typeof ssrrRes?.delayed === 'boolean' ? ssrrRes.delayed : null,
      is_lkg: false,
      status_vi: 'Chỉ tham khảo',
    } : null,
  };
  if (mode === 'live') {
    if (!bottomExhaustion.sth_sopr && cachedBe?.data?.sth_sopr) bottomExhaustion.sth_sopr = {
      ...cachedBe.data.sth_sopr, is_lkg: true, status_vi: 'Bản lưu · chỉ tham khảo',
    };
    if (!bottomExhaustion.sell_side_risk_ratio && cachedBe?.data?.sell_side_risk_ratio) {
      bottomExhaustion.sell_side_risk_ratio = {
        ...cachedBe.data.sell_side_risk_ratio, is_lkg: true, status_vi: 'Bản lưu · chỉ tham khảo',
      };
    }
    if (sthPoint != null || ssrrVal != null) {
      await writeD1EdgeCache(env.DB, beLkgKey, bottomExhaustion).catch(() => undefined);
    }
  }

  const bgPoint = bgObservation(bgRes, 'all');
  if (bgPoint) {
    cachedBgSopr = { ...bgPoint, fetchedAt: Date.now() };
    if (mode === 'live' && env.DB) {
      await writeD1EdgeCache(env.DB, BG_SOPR_LKG_KEY, bgPoint).catch(() => undefined);
    }
  }

  const input = Array.isArray(cmRes?.data) ? cmRes.data : [];
  const rows = cleanCoinDays(input, Date.parse(nowIso));
  const prices = closedPrices(input, Date.parse(nowIso)).slice(-365);
  const hasCm = rows.length > 0;
  const latest = rows.at(-1);
  const ago30 = latest && rows.at(-31)?.ms === latest.ms - 30 * 86400_000 ? rows.at(-31) : null;
  const windows = rollingMetrics(rows);
  const mvrvZSeries = windows.map(w => w.z);
  // Preserve missing dates and fields. A partial or shifted series is not a 1Y rank.
  function annualRank(values: (number | null)[]) {
    const window = values.slice(-365);
    if (!latest || window.length !== 365 || latest.ms - rows[rows.length-365].ms !== 364 * 86400000 ||
        !window.every((x): x is number => x !== null && Number.isFinite(x))) return null;
    return computePercentile(window, window[364]);
  }
  const nuplSeries = rows.map(r => 1 - r.rcap / r.mcap);
  const rcapSeries = rows.map(r => r.rcap / 1e9);
  const addrSeries = rows.map(r => r.addr);
  const netflowSeries = rows.map(r => r.netflowBtc);
  const offExPctSeries = rows.map(r => r.offExSupplyPct);

  const puellSeries = windows.map(w => w.puell);

  // Never splice a cohort, a delayed anchor or a proxy into another series.
  const soprSeries = rows.length >= 10 ? rows.slice(1).map((row, i) => capDeltaProxy(rows[i], row)) : [];
  const activeBgSopr = bgPoint ?? cachedBgSopr ?? cachedBgSoprRow?.data ?? null;

  const round = (x: number | null | undefined, places: number) => x == null ? null : Number(x.toFixed(places));
  const latestMvrvZ = round(windows.at(-1)?.z, 3);
  const latestNupl = hasCm && latest ? Number(nuplSeries[nuplSeries.length - 1].toFixed(4)) : null;
  const latestRcapB = hasCm && latest ? Number(((latest.rcap as number) / 1e9).toFixed(2)) : null;
  const latestAddr = hasCm && latest && latest.addr !== null ? Math.round(latest.addr) : null;
  const latestNetflow = round(latest?.netflowBtc, 1);
  const latestOffExPct = round(latest?.offExSupplyPct, 2);
  const latestSplyExM =
    latest?.splyEx != null ? Number((latest.splyEx / 1e6).toFixed(2)) : null;
  const latestPuell = round(windows.at(-1)?.puell, 2);
  const latestDailyMinedBtc = round(latest?.issBtc, 1);
  const latestDailyIssuanceM =
    latest?.issUsd != null ? Number((latest.issUsd / 1e6).toFixed(1)) : null;
  const latestSopr = activeBgSopr?.value ?? soprSeries.at(-1) ?? null;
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
        latestMvrvZ !== null && mvrvZSeries.at(-31) != null && ago30 && latest && latest.ms - ago30.ms === 30 * 86400000
          ? pctChange(latestMvrvZ, mvrvZSeries.at(-31)!) : null,
      percentile_1y: latestMvrvZ !== null ? annualRank(mvrvZSeries) : null,
      source: 'Coin Metrics Community (daily UTC)',
      update_frequency: 'Daily UTC',
      freshness_status: latestMvrvZ != null ? 'delayed' : 'unavailable',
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
        latestNupl !== null && ago30 ? pctChange(latestNupl, nuplSeries[nuplSeries.length - 31]) : null,
      percentile_1y: latestNupl !== null ? annualRank(nuplSeries) : null,
      source: 'Coin Metrics Community (daily UTC)',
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
      percentile_1y: latestRcapB !== null ? annualRank(rcapSeries) : null,
      source: 'Coin Metrics Community (daily UTC)',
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
      percentile_1y: latestAddr !== null ? annualRank(addrSeries) : null,
      source: 'Coin Metrics Community (daily UTC)',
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
      label_vi: activeBgSopr ? 'SOPR toàn mạng' : 'Proxy biến động vốn thực hiện',
      label_en: activeBgSopr ? 'Network SOPR' : 'Realized cap delta proxy',
      value: mode === 'simulated' ? 1.014 : latestSopr,
      unit: 'ratio',
      change_30d_pct: null,
      percentile_1y: null,
      source: mode === 'simulated' ? 'Simulation' : activeBgSopr?.source ?? 'Coin Metrics Community · Realized Cap Delta proxy',
      sopr_kind: activeBgSopr ? 'direct' : 'proxy',
      delayed: activeBgSopr?.delayed ?? null,
      update_frequency: 'Daily UTC',
      freshness_status: mode === 'simulated' ? 'simulated' : latestSopr === null ? 'unavailable'
        : activeBgSopr?.delayed === false && activeBgSopr.date === nowIso.slice(0, 10) ? 'live' : 'delayed',
      is_simulated: mode === 'simulated',
      observed_at: mode === 'simulated' ? nowIso : activeBgSopr ? activeBgSopr.date : observedCm,
      ingested_at: nowIso,
      available_at: nowIso,
      interpretation_vi: activeBgSopr ? 'SOPR toàn mạng theo ngày quan sát.' : 'Proxy nội bộ, không đo trực tiếp UTXO.',
      interpretation_en: activeBgSopr ? 'Daily network SOPR.' : 'Internal proxy, not a spent-output measurement.',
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
          : latestNetflow !== null && ago30?.netflowBtc != null
          ? pctChange(latestNetflow, ago30.netflowBtc)
          : null,
      percentile_1y:
        mode === 'simulated'
          ? 31.5
          : latestNetflow !== null
          ? annualRank(netflowSeries)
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
          : latestPuell !== null && puellSeries.at(-31) != null && latest && ago30 && latest.ms - ago30.ms === 30 * 86400000
          ? pctChange(latestPuell, puellSeries.at(-31)!)
          : null,
      percentile_1y:
        mode === 'simulated'
          ? 28.0
          : latestPuell !== null
          ? annualRank(puellSeries)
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
          : `Phát hành thực tế ~${latestDailyMinedBtc ?? '—'} BTC/ngày (${latestDailyIssuanceM !== null ? `~$${latestDailyIssuanceM}M/ngày` : 'IssTotUSD'}) · Puell = ${latestPuell.toFixed(2)}× (${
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
          : `Live issuance ~${latestDailyMinedBtc ?? '—'} BTC/day (${latestDailyIssuanceM !== null ? `~$${latestDailyIssuanceM}M/day` : 'IssTotUSD'}) · Puell = ${latestPuell.toFixed(2)}× (IssTotUSD / 365D MA). Exact miner wallet reserves require paid entity labels.`,
    },
    {
      key: 'hodl_waves_1y_plus_pct',
      section: 'supply',
      label_vi: 'Cung ngoài địa chỉ sàn được gắn nhãn',
      label_en: 'Supply outside labeled exchange addresses',
      value: mode === 'simulated' ? 63.8 : latestOffExPct,
      unit: '%',
      change_30d_pct:
        mode === 'simulated'
          ? 0.65
          : latestOffExPct !== null && ago30?.offExSupplyPct != null
          ? pctChange(latestOffExPct, ago30.offExSupplyPct)
          : null,
      percentile_1y:
        mode === 'simulated'
          ? 68.4
          : latestOffExPct !== null
          ? annualRank(offExPctSeries)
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
          : `${latestOffExPct.toFixed(2)}% tổng cung BTC đang được giữ trong ví tự lưu ký ngoài sàn (trên các sàn chỉ còn ~${latestSplyExM ?? '—'}M BTC) — nguồn cung trôi nổi thắt chặt.`,
      interpretation_en:
        mode === 'simulated'
          ? '[SIMULATED] 63.8% of supply dormant ≥ 1Y — tight liquid float.'
          : latestOffExPct === null
          ? 'Awaiting CoinMetrics supply distribution data.'
          : `${latestOffExPct.toFixed(2)}% of circulating BTC is held off-exchange in self-custody (only ~${latestSplyExM ?? '—'}M BTC on exchanges).`,
    },
  ];

  // Full 365-day On-Chain daily history from CoinMetrics for multi-cycle interactive charts & 30D trigger matrix
  // Preserve missing values instead of shortening the lookback.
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
      price_usd: r.px,
      market_cap_usd: r.mcap,
      realized_price_usd: realizedPriceUsd,
      mvrv_zscore: round(mvrvZSeries[absIdx], 3),
      nupl: Number(nuplSeries[absIdx].toFixed(4)),
      puell_multiple: round(puellSeries[absIdx], 3),
      realized_cap_b: r.rcap / 1e9,
      active_addresses: r.addr !== null ? Math.round(r.addr) : null,
      exchange_netflow_btc: r.netflowBtc,
      off_exchange_supply_pct: r.offExSupplyPct !== null ? Number(r.offExSupplyPct.toFixed(2)) : null,
      sopr: null,
      sopr_proxy: soprIdx >= 0 && soprIdx < soprSeries.length ? soprSeries[soprIdx] : null,
    };
  });

  if (mode === 'live' && latestNetflow !== null) {
    await upsertD1TelemetrySnapshot(env.DB, {
      snapshot_date: (observedCm || nowIso).slice(0, 10),
      spot_price_usd: live.price,
      exchange_netflow_btc: latestNetflow,
      sopr: activeBgSopr?.date && activeBgSopr.date === observedCm?.slice(0, 10) ? activeBgSopr.value : null,
      off_exchange_supply_pct: latestOffExPct,
      miner_reserve_btc: null,
    });
  }

  for (const metric of metrics) {
    if (mode === 'simulated') {
      metric.is_simulated = true;
      metric.freshness_status = 'simulated';
    } else if (metric.value == null || !Number.isFinite(metric.value)) {
      metric.freshness_status = 'unavailable';
      metric.source = 'Unavailable';
      metric.interpretation_vi = 'Chưa có quan sát hợp lệ.';
      metric.interpretation_en = 'No valid observation.';
    } else if (metric.key === 'hodl_waves_1y_plus_pct' || metric.key === 'exchange_netflow_btc') {
      metric.interpretation_vi = 'Nhãn địa chỉ sàn có thể thay đổi. Chưa xác định chủ ví.';
      metric.interpretation_en = 'Exchange address labels can be revised. Wallet ownership is unknown.';
    }
  }

  // Compute an honest On-chain Z-score from verified CoinMetrics metrics only
  const liveMvrvZ = latestMvrvZ;
  const onchainCompositeZ =
    liveMvrvZ !== null ? Number(Math.max(-3, Math.min(3, -liveMvrvZ * 0.6)).toFixed(3)) : null;

  // Real Free UTXO Cointime Economics (True Market Mean, STH/LTH Realized Price, Liveliness, AVIV)
  // Cohort cache lifetime is managed by cointimeUtxoService.
  const cointimeUtxo =
    mode === 'live'
      ? await getOrRefreshCointimeUtxo({
          db: env.DB,
          spotPriceUsd: live.price,
          realizedCapT1Usd: latest?.rcap ?? null,
          circulatingSupplyT1Btc: latest?.splyCur ?? null,
          supplyDate: latest?.day,
          bgeometricsApiKey: env.BGEOMETRICS_API_KEY,
          bypassCache: false,
        })
      : null;

  return new Response(
    JSON.stringify({
      asset: 'BTC/USDT',
      history_asset: 'BTC/USD',
      history_source: 'Coin Metrics Community',
      mode,
      spot_price_usd: live.price,
      ingested_at: nowIso,
      research: mode === 'live' && latest ? {
        at:observedCm, mvrv:latest.rcap > 0 ? latest.mcap / latest.rcap : null,
        nupl:latestNupl, activity:latestAddr,
      } : null,
      history_version: 2,
      price_history: prices,
      observed_count: metrics.filter(m => !m.is_simulated && Number.isFinite(m.value) && m.observed_at &&
        Date.parse(m.observed_at) <= Date.parse(nowIso)).length,
      live_count: metrics.filter((m) => m.freshness_status === 'live').length,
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

  // This response has no observation date or cohort metadata for a SOPR value.
  const sopr = null;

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

