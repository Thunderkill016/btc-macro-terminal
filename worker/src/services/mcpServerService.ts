import {publicLabel,publicUsage} from '../../../src/domain/quant/publicLabels';
import { etfMonth } from '../../../src/domain/quant/dataContractGuards';
import { pricePairs30d } from '../../../src/domain/quant/ledgerMaturity';
import { readD1EdgeCache } from '../core/edgeCache';
import type { Env } from '../core/types';
import {

  PUBLIC_SNAPSHOT_SCHEMA_VERSION,
  type EffectiveGateSnapshot,
} from '../../../src/domain/quant/effectiveGateBuilder';
import { CANONICAL_KEY, referenceHealth, parseCanonical, currentStrategy, gateFields } from '../../../src/domain/quant/canonicalSnapshot';
import { computeCanonicalForwardBand } from '../../../src/domain/quant/canonicalForwardBand';
import {
  DEFAULT_MAX_AGE_MS,
  evaluateFreshnessRecord,
  etfGateObservation,
  staleSthBasis,
  normalizePublicFomcOdds,
} from '../../../src/domain/quant/dataContractGuards';
import {
  classifyNewsSentiment,
  filterNewsItems,
  NEWS_CACHE_KEY,
  normalizeInstitutionalNewsList,
  passesStrictCatalystFilter,
  sanitizeTranslatedHeadlineVi,
  THUNDERFEED_BRIDGE_CACHE_KEY,
  type InstitutionalNewsItem,
} from './newsFeed';
import { readStrategyGateEvents } from './strategyGateLedgerService';
import { CALIBRATION_MODEL_CARD, buildCalibratedRwAciCone90d } from './calibrationService';
import { applyBigQueryT0Overlay, COINTIME_BQ_T0_KEY } from './cointimeUtxoService';

export const COMPANION_THUNDERFEED_URL = 'https://thunderfeed.thunderkill016.workers.dev';
export const BTC_FRONTEND_URL = 'https://btc.thunderkill016.workers.dev';
export const BTC_WORKER_URL = BTC_FRONTEND_URL;

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
  };
}

export const MCP_READONLY_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'get_btc_live_snapshot',
    description: 'Read latest Composite BTC Spot, MVRV, 200W MA, Hard Gate v6.1 sizing & Fear/Greed from D1 cache.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_derivatives_risk',
    description: 'Read multi-exchange Futures OI, Funding 8H, Hyperliquid/dYdX on-chain share, Deribit Options & Liquidation magnets.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_onchain_etf_flows',
    description: 'Read US Spot ETF 7D/30D flows, Cointime UTXO True Market Mean, STH Cost Basis & FRED Macro liquidity.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_sha256_proof_bundle',
    description: 'Read SHA-256 Forecast Ledger chain summary & Hard Gate v6.1 Strategy Transition events.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_btc_news_catalysts',
    description: 'Read multi-source Bitcoin, ETF, Fed/SEC & ThunderFeed macro catalyst wire (filtered optionally by category or limit).',
    inputSchema: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          description: 'Optional category: FED_MACRO, ETF_INSTITUTIONAL, ONCHAIN_MINING, REGULATION_SEC, BITCOIN_MARKET.',
        },
        limit: { type: 'number', description: 'Optional max items (1-40).' },
      },
    },
  },
  {
    name: 'get_macro_news_bridge',
    description: 'Read cached ThunderFeed global macro, geopolitics, economic calendar, and Vietnam asset intelligence bridge.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_full_ecosystem_brief',
    description:
      'Read the unified BTC Macro Terminal snapshot in one call: plain-Vietnamese summary, Spot/Valuation/MVRV/Hard Gate, ETF flows, derivatives OI/Funding, FRED macro, up to 25 4-axis news catalysts, and ThunderFeed macro bridge.',
    inputSchema: { type: 'object', properties: {} },
  },
];

function buildPlainSummaryVi(params: {
  spotPrice: number | null;
  confluenceScore: number | null;
  mvrv: number | null;
  etf7dMillions: number | null;
  weightedFundingPct: number | null;
}): {
  valuationVerdictVi: string;
  flowAndLeverageVi: string;
  actionGuidanceVi: string;
} {
  const { spotPrice, confluenceScore, mvrv, etf7dMillions, weightedFundingPct } = params;
  const priceTxt = spotPrice != null ? `$${Math.round(spotPrice).toLocaleString('en-US')}` : '—';
  let valuationVerdictVi = `Giá BTC hiện ở ${priceTxt}. Chờ đồng bộ đầy đủ điểm định giá.`;
  if (confluenceScore != null) {
    if (confluenceScore >= 70) {
      valuationVerdictVi = `Giá BTC ở ${priceTxt}, điểm định giá ${confluenceScore}/100 (vùng định giá dài hạn hấp dẫn${mvrv != null ? `, MVRV ${mvrv.toFixed(2)}×` : ''}).`;
    } else if (confluenceScore >= 45) {
      valuationVerdictVi = `Giá BTC ở ${priceTxt}, điểm định giá ${confluenceScore}/100 (vùng trung tính${mvrv != null ? `, MVRV ${mvrv.toFixed(2)}×` : ''}).`;
    } else {
      valuationVerdictVi = `Giá BTC ở ${priceTxt}, điểm định giá ${confluenceScore}/100 (vùng định giá nóng/thận trọng${mvrv != null ? `, MVRV ${mvrv.toFixed(2)}×` : ''}).`;
    }
  }

  const flowParts: string[] = [];
  if (etf7dMillions != null) {
    const etfStr = etf7dMillions >= 0 ? `hút ròng $${etf7dMillions.toFixed(1)}M` : `rút ròng $${Math.abs(etf7dMillions).toFixed(1)}M`;
    flowParts.push(`Quỹ ETF Mỹ 7 ngày gần nhất ${etfStr}`);
  }
  if (weightedFundingPct != null) {
    flowParts.push('Funding 8h ' + weightedFundingPct.toFixed(4) + '%');
  }
  const flowAndLeverageVi = flowParts.length > 0 ? `${flowParts.join('; ')}.` : 'Chờ đồng bộ dòng tiền ETF và phái sinh.';

  const actionGuidanceVi = etf7dMillions == null || weightedFundingPct == null || confluenceScore == null
    ? 'Chưa đủ dữ liệu để xác nhận hành động.'
    : 'Hệ số phân bổ chỉ dùng để mô phỏng ngân sách.';

  return { valuationVerdictVi, flowAndLeverageVi, actionGuidanceVi };
}

export interface CanonicalValuation {
  spotPriceUsd: number | null;
  mvrv: number | null;
  sthCostBasisUsd: number | null;
  sma200wUsd: number | null;
  cycleScore: number | null;
  applied_multiplier: number | null;
  dcaMultiplier: number | null;
  hardGateLocked: boolean;
  raw_dca_multiplier: number | null;
  raw_kelly_multiplier: number | null;
  raw_capitulation_unlocked: boolean;
  zoneLabelVi: string | null;
  updatedAtUtc: string;
}

export function buildCanonicalValuation(params: {
  spot?: any;
  quant?: any;
  cointime?: any;
  effectiveGate?: EffectiveGateSnapshot | null;
}): CanonicalValuation {
  const spotPriceUsd =
    typeof params.spot?.price === 'number' && Number.isFinite(params.spot.price)
      ? params.spot.price
      : null;
  const mvrv =
    typeof params.quant?.mvrv === 'number' && Number.isFinite(params.quant.mvrv)
      ? params.quant.mvrv
      : null;
  const sthCostBasisUsd =
    typeof params.cointime?.sthRealizedPriceUtxoUsd === 'number' && Number.isFinite(params.cointime.sthRealizedPriceUtxoUsd)
      ? params.cointime.sthRealizedPriceUtxoUsd
      : typeof params.quant?.sthRealizedPrice === 'number' && Number.isFinite(params.quant.sthRealizedPrice)
      ? params.quant.sthRealizedPrice
      : null;
  const sma200wUsd =
    typeof params.quant?.sma200w === 'number' && Number.isFinite(params.quant.sma200w)
      ? params.quant.sma200w
      : null;
  const cycleScore =
    typeof params.quant?.confluenceScore === 'number' && Number.isFinite(params.quant.confluenceScore)
      ? Math.round(params.quant.confluenceScore)
      : null;
  const rawDcaMultiplier =
    typeof params.quant?.raw_recommended_multiplier === 'number' &&
    Number.isFinite(params.quant.raw_recommended_multiplier)
      ? Number(params.quant.raw_recommended_multiplier.toFixed(2))
      : typeof params.quant?.recommendedMultiplier === 'number' &&
          Number.isFinite(params.quant.recommendedMultiplier)
        ? Number(params.quant.recommendedMultiplier.toFixed(2))
        : null;
  const rawKellyMultiplier =
    typeof params.quant?.raw_kelly_multiplier === 'number' &&
    Number.isFinite(params.quant.raw_kelly_multiplier)
      ? Number(params.quant.raw_kelly_multiplier.toFixed(2))
      : typeof params.quant?.institutional?.kellyMultiplier === 'number' &&
          Number.isFinite(params.quant.institutional.kellyMultiplier)
        ? Number(params.quant.institutional.kellyMultiplier.toFixed(2))
        : null;
  const rawCapitulationUnlocked = Boolean(
    params.quant?.raw_capitulation_unlocked ?? params.quant?.capitulationUnlocked ?? false
  );

  const gate = params.effectiveGate;

  return {
    spotPriceUsd,
    mvrv,
    sthCostBasisUsd,
    sma200wUsd,
    cycleScore,
    applied_multiplier: gate?.appliedMultiplier ?? null,
    dcaMultiplier: gate?.appliedMultiplier ?? null,
    hardGateLocked: gate?.isHardGateLocked ?? true,
    raw_dca_multiplier: gate?.rawPillarMultiplier ?? rawDcaMultiplier,
    raw_kelly_multiplier: gate?.rawKellyMultiplier ?? (params.effectiveGate === null ? null : rawKellyMultiplier),
    raw_capitulation_unlocked: gate?.rawCapitulationUnlocked ?? rawCapitulationUnlocked,
    zoneLabelVi: gate?.zoneVi ?? null,
    updatedAtUtc: new Date().toISOString(),
  };
}

export interface DcaBenchmarkResult {
  sample_days: number;
  current_spot_usd: number;
  sizing_basis: 'raw_score_tier_not_hard_gate';
  avg_multiplier: number;
  equal_dca_total_invested_usd: number;
  equal_dca_avg_entry_usd: number;
  equal_dca_pnl_pct: number;
  score_dca_total_invested_usd: number;
  score_dca_avg_entry_usd: number;
  score_dca_pnl_pct: number;
  alpha_vs_equal_dca_pct: number;
  gate_covered_days?: number;
  gate_avg_multiplier?: number | null;
  gate_window_equal_dca_avg_entry_usd?: number | null;
  gate_window_equal_dca_pnl_pct?: number | null;
  gate_dca_total_invested_usd?: number | null;
  gate_dca_avg_entry_usd?: number | null;
  gate_dca_pnl_pct?: number | null;
  gate_alpha_vs_equal_dca_pct?: number | null;
  verdict_vi: string;
}

export interface RealizedLedger30dOutcomes {
  matured_30d_count: number;
  weekly_matured_count: number;
  hit_80_band_count: number;
  hit_80_band_pct: number | null;
  bullish_calls_count: number;
  bullish_positive_30d_pct: number | null;
  avg_return_30d_pct: number | null;
  oldest_matured_date: string | null;
  newest_matured_date: string | null;
  dca_benchmark: DcaBenchmarkResult | null;
}

export function scoreMaturedForecastLedger30d(
  rows: ReadonlyArray<{
    date_utc: string;
    spot_price: number;
    confluence_score: number;
    timestamp_utc?: string;
    created_at?: number;
    quantiles_30d_json?: string | null;
  }>,
  currentSpotUsd?: number | null,
  gateEvents?: ReadonlyArray<{ date_utc?: string; timestamp_utc?: string; applied_multiplier: number }>
): RealizedLedger30dOutcomes {
  if (!rows || rows.length < 2) {
    return {
      matured_30d_count: 0,
      weekly_matured_count: 0,
      hit_80_band_count: 0,
      hit_80_band_pct: null,
      bullish_calls_count: 0,
      bullish_positive_30d_pct: null,
      avg_return_30d_pct: null,
      oldest_matured_date: null,
      newest_matured_date: null,
      dca_benchmark: null,
    };
  }
  const sorted = [...rows]
    .filter((r) => typeof r.date_utc === 'string' && Number.isFinite(Number(r.spot_price)) && Number(r.spot_price) > 0)
    .sort((a, b) => a.date_utc.localeCompare(b.date_utc));

  if (sorted.length < 2) return scoreMaturedForecastLedger30d([]);
  const pairs = pricePairs30d(rows);

  // Equal-DCA ($100/day) vs Score-DCA ($100 * score-tiered multiplier) benchmark
  const refSpot =
    currentSpotUsd != null && Number.isFinite(currentSpotUsd) && currentSpotUsd > 1000
      ? currentSpotUsd
      : Number(sorted[sorted.length - 1].spot_price);
  let eqInvested = 0;
  let eqBtc = 0;
  let scInvested = 0;
  let scBtc = 0;
  let gateInvested = 0;
  let gateBtc = 0;
  let gateEqInvested = 0;
  let gateEqBtc = 0;
  let gateCoveredDays = 0;
  const sortedGates = Array.isArray(gateEvents)
    ? [...gateEvents]
        .filter((g) => Number.isFinite(Number(g?.applied_multiplier)))
        .map((g) => ({
          date: String(g.date_utc || g.timestamp_utc || '').slice(0, 10),
          ts: String(g.timestamp_utc || g.date_utc || ''),
          mult: Number(g.applied_multiplier),
        }))
        .filter((g) => /^\d{4}-\d{2}-\d{2}$/.test(g.date))
        // Sort strictly by full ISO timestamp ascending so latest end-of-day settled state wins!
        .sort((a, b) => a.ts.localeCompare(b.ts))
    : [];
  const resolveGateMultForDate = (dateIso: string): number | null => {
    let matched: number | null = null;
    for (const g of sortedGates) {
      if (g.date <= dateIso) matched = g.mult;
      else break;
    }
    return matched;
  };

  for (let i = 0; i < sorted.length; i++) {
    const spot0 = Number(sorted[i].spot_price);
    const score0 = Number(sorted[i].confluence_score);
    const mult0 =
      score0 >= 80 ? 1.85 : score0 >= 65 ? 1.25 : score0 >= 45 ? 1.0 : score0 >= 25 ? 0.5 : 0.0;
    eqInvested += 100;
    eqBtc += 100 / spot0;
    if (mult0 > 0) {
      const alloc = 100 * mult0;
      scInvested += alloc;
      scBtc += alloc / spot0;
    }
    const gMult = resolveGateMultForDate(sorted[i].date_utc);
    if (gMult != null && gMult > 0) {
      gateCoveredDays++;
      gateEqInvested += 100;
      gateEqBtc += 100 / spot0;
      const gAlloc = 100 * gMult;
      gateInvested += gAlloc;
      gateBtc += gAlloc / spot0;
    }

  }

  let dcaBenchmark: DcaBenchmarkResult | null = null;
  if (eqInvested > 0 && eqBtc > 0 && scInvested > 0 && scBtc > 0) {
    const eqAvg = eqInvested / eqBtc;
    const eqPnl = ((refSpot - eqAvg) / eqAvg) * 100;
    const scAvg = scInvested / scBtc;
    const scPnl = ((refSpot - scAvg) / scAvg) * 100;
    const alpha = scPnl - eqPnl;
    const avgMult = eqInvested > 0 ? Number((scInvested / eqInvested).toFixed(2)) : 0;
    const hasGateDca = gateCoveredDays > 0 && gateBtc > 0 && gateEqBtc > 0;
    const gateEqAvgEntry = hasGateDca ? gateEqInvested / gateEqBtc : null;
    const gateEqPnl = gateEqAvgEntry != null ? ((refSpot - gateEqAvgEntry) / gateEqAvgEntry) * 100 : null;
    const gateAvgEntry = hasGateDca ? gateInvested / gateBtc : null;
    const gatePnl = gateAvgEntry != null ? ((refSpot - gateAvgEntry) / gateAvgEntry) * 100 : null;
    // Strictly apples-to-apples alpha over the exact same gate_covered_days window!
    const gateAlpha = gatePnl != null && gateEqPnl != null ? gatePnl - gateEqPnl : null;
    const gateAvgMult = hasGateDca && gateEqInvested > 0 ? Number((gateInvested / gateEqInvested).toFixed(2)) : null;
    const gateAlphaRounded = gateAlpha != null ? Number(gateAlpha.toFixed(2)) || 0 : null;
    dcaBenchmark = {
      sample_days: sorted.length,
      current_spot_usd: Math.round(refSpot),
      sizing_basis: 'raw_score_tier_not_hard_gate',
      avg_multiplier: avgMult,
      equal_dca_total_invested_usd: Math.round(eqInvested),
      equal_dca_avg_entry_usd: Math.round(eqAvg),
      equal_dca_pnl_pct: Number(eqPnl.toFixed(2)),
      score_dca_total_invested_usd: Math.round(scInvested),
      score_dca_avg_entry_usd: Math.round(scAvg),
      score_dca_pnl_pct: Number(scPnl.toFixed(2)),
      alpha_vs_equal_dca_pct: Number(alpha.toFixed(2)),
      gate_covered_days: gateCoveredDays,
      gate_avg_multiplier: gateAvgMult,
      gate_window_equal_dca_avg_entry_usd: gateEqAvgEntry != null ? Math.round(gateEqAvgEntry) : null,
      gate_window_equal_dca_pnl_pct: gateEqPnl != null ? Number(gateEqPnl.toFixed(2)) : null,
      gate_dca_total_invested_usd: hasGateDca ? Math.round(gateInvested) : null,
      gate_dca_avg_entry_usd: gateAvgEntry != null ? Math.round(gateAvgEntry) : null,
      gate_dca_pnl_pct: gatePnl != null ? Number(gatePnl.toFixed(2)) : null,
      gate_alpha_vs_equal_dca_pct: gateAlphaRounded,
      verdict_vi:
        hasGateDca && gateAlphaRounded != null
          ? `Hard Gate DCA (cùng ${gateCoveredDays} ngày có log, TB ${gateAvgMult}×): ${gatePnl!.toFixed(2)}% vs Equal-DCA cùng cửa sổ ${gateEqPnl!.toFixed(2)}% (chênh ${gateAlphaRounded >= 0 ? '+' : ''}${gateAlphaRounded.toFixed(2)}%).`
          : alpha >= 0
          ? `Raw Score-DCA (chưa áp Hard Gate, TB ${avgMult}× so với DCA đều 1×) tạm chênh +${alpha.toFixed(2)}% trên ${sorted.length} phiên — không đo trực tiếp quy tắc Hard Gate hiện tại (0.8×–1.25×).`
          : `Raw Score-DCA (chưa áp Hard Gate, TB ${avgMult}×) đang KÉM Equal-DCA ${alpha.toFixed(2)}% trên ${sorted.length} phiên ledger thật.`,
    };
  }

  return {
    matured_30d_count: pairs.dates.length,
    weekly_matured_count: pairs.weeks,
    hit_80_band_count: 0,
    hit_80_band_pct: null,
    bullish_calls_count: 0,
    bullish_positive_30d_pct: null,
    avg_return_30d_pct: pairs.averageReturn,
    oldest_matured_date: pairs.dates[0] ?? null,
    newest_matured_date: pairs.dates.at(-1) ?? null,
    dca_benchmark: dcaBenchmark,
  };
}

export function deduplicateEconomicCalendar<T extends Record<string, any>>(items: T[]): T[] {
  if (!Array.isArray(items) || items.length === 0) return [];

  const detectCountry = (c: Record<string, any>): string => {
    const id = String(c?.id || '').toLowerCase();
    const title = String(c?.title || '').toLowerCase();
    const reg = String(c?.region || '').toUpperCase();
    if (id.startsWith('ff_usd_') || id.startsWith('sched-us-') || /\(usd\)|\bmỹ\b|\bu\.s\./i.test(title) || reg === 'US') return 'US';
    if (id.startsWith('ff_cad_') || id.startsWith('sched-ca-') || /\(cad\)|\bcanada\b/i.test(title) || reg === 'CA') return 'CA';
    if (id.startsWith('ff_gbp_') || id.startsWith('sched-uk-') || /\(gbp\)|\banh\b|\buk\b|\bbritish\b/i.test(title) || reg === 'UK' || reg === 'GB') return 'UK';
    if (id.startsWith('ff_eur_') || id.startsWith('sched-eu-') || /\(eur\)|\becb\b|\beurozone\b/i.test(title) || reg === 'EU' || reg === 'EZ') return 'EU';
    if (id.startsWith('ff_jpy_') || id.startsWith('sched-jp-') || id.startsWith('sched-boj-') || /\(jpy\)|\bboj\b|\bnhật\b/i.test(title) || reg === 'JP') return 'JP';
    if (id.startsWith('ff_cny_') || /\(cny\)|\bpboc\b|trung quốc/i.test(title) || reg === 'CN') return 'CN';
    if (id.startsWith('ff_aud_') || /\(aud\)|\búc\b/i.test(title) || reg === 'AU') return 'AU';
    if (id.startsWith('ff_chf_') || /\(chf\)|thụy sĩ/i.test(title) || reg === 'CH') return 'CH';
    if (id.startsWith('ff_nzd_') || /\(nzd\)|new zealand/i.test(title) || reg === 'NZ') return 'NZ';
    if (id.startsWith('sched-vn-') || /việt nam|\bvn\b/i.test(title) || reg === 'VN') return 'VN';
    // Never merge unrecognized countries into a shared GLB bucket
    return `ID:${id || title}`;
  };

  const detectMetricFamily = (c: Record<string, any>): string => {
    const text = `${String(c?.id || '')} ${String(c?.title || '')}`.toLowerCase();
    if (/(?:core\s*pce|us-pce|\bpce\b)/i.test(text)) return 'core_pce';
    if (/(?:\bcpi\b|giá tiêu dùng)/i.test(text)) return 'cpi';
    if (/(?:\bppi\b|giá sản xuất)/i.test(text)) return 'ppi';
    if (/(?:\bnfp\b|non-?farm|việc làm|payroll)/i.test(text)) return 'nfp';
    if (/(?:unemployment\s*rate|tỷ lệ thất nghiệp)/i.test(text)) return 'unemployment';
    if (/(?:\bgdp\b|tăng trưởng)/i.test(text)) return 'gdp';
    if (/(?:\bfomc\b|lãi suất.*fed)/i.test(text)) return 'fomc';
    return String(c?.title || c?.id || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '_')
      .replace(/^_|_$/g, '');
  };

  const detectCadence = (c: Record<string, any>): string => {
    const text = `${String(c?.id || '')} ${String(c?.title || '')}`.toLowerCase();
    if (/(?:m_m|m\/m|\bmom\b|hàng tháng)/i.test(text)) return 'mom';
    if (/(?:q_q|q\/q|\bqoq\b|theo quý)/i.test(text)) return 'qoq';
    if (/(?:y_y|y\/y|\byoy\b|cùng kỳ)/i.test(text)) return 'yoy';
    if (Number.isFinite(Number(c?.prior)) && Number(c.prior) > 1.5 && /pce|cpi/i.test(text)) return 'yoy';
    return 'headline';
  };

  const isLiveFeed = (c: Record<string, any>): boolean =>
    String(c?.id || '').startsWith('ff_') || /^FF\s*·/i.test(String(c?.source || ''));
  const isStaticSched = (c: Record<string, any>): boolean =>
    String(c?.id || '').startsWith('sched-');

  // Collect months where a live official calendar feed already reports US Core PCE (overrides static placeholder dates like Dec 28)
  const liveMonthsByCountryFamily = new Set<string>();
  for (const raw of items) {
    if (!raw || typeof raw !== 'object' || !isLiveFeed(raw)) continue;
    const relMonth = String(raw.releaseAt || '').slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(relMonth)) {
      const country = detectCountry(raw);
      const fam = detectMetricFamily(raw);
      if (country === 'US' && (fam === 'core_pce' || fam === 'cpi' || fam === 'nfp')) {
        liveMonthsByCountryFamily.add(`${country}:${fam}:${relMonth}`);
      }
    }
  }

  const kept: T[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const country = detectCountry(raw);
    const fam = detectMetricFamily(raw);
    const cadence = detectCadence(raw);
    const relMonth = String(raw.releaseAt || '').slice(0, 7);
    const periodKey = String(raw.period || relMonth || '');

    // Let live official calendar release date override stale static placeholder (e.g. BEA Core PCE Dec 23 overrides static Dec 28)
    if (
      isStaticSched(raw) &&
      /^\d{4}-\d{2}$/.test(relMonth) &&
      liveMonthsByCountryFamily.has(`${country}:${fam}:${relMonth}`)
    ) {
      continue;
    }

    // Only merge events when country, metric name/family, cadence/measure (MoM vs YoY vs QoQ), AND period match!
    const exactKey = `${country}|${fam}|${cadence}|${periodKey}`;
    const existingIdx = kept.findIndex((k) => {
      const kCountry = detectCountry(k);
      const kFam = detectMetricFamily(k);
      const kCadence = detectCadence(k);
      const kPeriod = String(k.period || String(k.releaseAt || '').slice(0, 7) || '');
      return `${kCountry}|${kFam}|${kCadence}|${kPeriod}` === exactKey;
    });

    if (existingIdx < 0) {
      kept.push({ ...raw });
      continue;
    }

    const cur = kept[existingIdx] as Record<string, any>;
    const preferIncoming = isLiveFeed(raw) && !isLiveFeed(cur);
    const primary = preferIncoming ? { ...raw } : { ...cur };
    const secondary = preferIncoming ? cur : raw;
    if (primary.expected == null && secondary.expected != null) primary.expected = secondary.expected;
    if (primary.prior == null && secondary.prior != null) primary.prior = secondary.prior;
    if (!primary.unit && secondary.unit) primary.unit = secondary.unit;
    if (primary.source && secondary.source && primary.source !== secondary.source) {
      primary.source = `${primary.source} / ${secondary.source}`;
    }
    kept[existingIdx] = primary as T;
  }

  return kept.sort((a, b) =>
    String(a?.releaseAt || '').localeCompare(String(b?.releaseAt || ''))
  );
}

export async function buildPublicSnapshotData(env: Env): Promise<Record<string, unknown>> {
  const [term, deriv, macro, etf, cointimeRaw, bqT0Cached, gateEvents, newsCached, bridgeCached, wfCached, ledgerRowsRes, otsRow, mempoolCached, onchainCached, snapshotRow, usageRow] = await Promise.all([
    readD1EdgeCache<any>(env.DB, 'terminal_state_v4').catch(() => null),
    readD1EdgeCache<any>(env.DB, 'derivatives_inst_live_v9').catch(() => null),
    readD1EdgeCache<any>(env.DB, 'macro_live_v9').catch(() => null),
    readD1EdgeCache<any>(env.DB, 'etf_flows_live_v4').catch(() => null),
    readD1EdgeCache<any>(env.DB, 'cointime_utxo_v3').catch(() => null),
    readD1EdgeCache<any>(env.DB, COINTIME_BQ_T0_KEY).catch(() => null),
    readStrategyGateEvents(env.DB, 10).catch(() => []),
    readD1EdgeCache<InstitutionalNewsItem[]>(env.DB, NEWS_CACHE_KEY).catch(() => null),
    readD1EdgeCache<any>(env.DB, THUNDERFEED_BRIDGE_CACHE_KEY).catch(() => null),
    readD1EdgeCache<any>(env.DB, 'walk_forward_brier_v3').catch(() => null),
    env.DB
      ? env.DB.prepare('SELECT date_utc, timestamp_utc, created_at, spot_price, confluence_score FROM forecast_ledger ORDER BY date_utc ASC')
          .all<{ date_utc: string; timestamp_utc: string; created_at: number; spot_price: number; confluence_score: number }>()
          .catch(() => ({ results: [] }))
      : Promise.resolve({ results: [] }),
    env.DB
      ? env.DB.prepare('SELECT COUNT(*) AS ots_cnt FROM ots_anchors')
          .first<{ ots_cnt: number }>()
          .catch(() => null)
      : Promise.resolve(null),
    readD1EdgeCache<any>(env.DB, 'network_mempool_v2').catch(() => null),
    readD1EdgeCache<any>(env.DB, 'onchain_hybrid_live_v8').catch(() => null),
    readD1EdgeCache(env.DB, CANONICAL_KEY),
    readD1EdgeCache(env.DB, 'cron_usage_v1'),
  ]);
  const cointime = cointimeRaw?.data
    ? { ...cointimeRaw, data: applyBigQueryT0Overlay(cointimeRaw.data, bqT0Cached?.data) }
    : cointimeRaw;
  const ledgerRows = ledgerRowsRes?.results || [];
  const realized30d = scoreMaturedForecastLedger30d(
    ledgerRows,
    typeof term?.data?.live?.price === 'number' ? term.data.live.price : null,
    gateEvents
  );
  const ledgerRow = ledgerRows.length > 0
    ? {
        cnt: ledgerRows.length,
        first_date: ledgerRows[0].date_utc,
        last_date: ledgerRows[ledgerRows.length - 1].date_utc,
      }
    : null;

  const allNews = normalizeInstitutionalNewsList(Array.isArray(newsCached?.data) ? newsCached.data : []);
  const newsTop5 = allNews.slice(0, 5);
  const newsFull = allNews.slice(0, 25);
  const rawDerivSummary = deriv?.data?.summary ?? null;
  const canonical = parseCanonical(snapshotRow?.data);
  const market = canonical?.market;
  const investor = canonical?.lenses?.leading.investorBehaviour;
  const isCoinMetricsSource = (src: unknown) =>
    typeof src === 'string' && /coin\s*metrics/i.test(src);
  const displayMvrv =
    investor?.primary.observation && !isCoinMetricsSource(investor.primary.observation.source)
      ? investor.primary.observation.value ?? null
      : null;
  const totalOiUsd = market ? market.oiUsd : rawDerivSummary?.aggregated_oi_usd ?? rawDerivSummary?.total_oi_usd ?? null;
  const weightedFundingPct =
    rawDerivSummary?.avg_funding_8h_pct ??
    rawDerivSummary?.weighted_funding_rate_pct ??
    (typeof term?.data?.live?.fundingRate === 'number' ? term.data.live.fundingRate * 100 : null);

  const bridgeRaw = bridgeCached?.data ?? null;
  const macroBridge = bridgeRaw
    ? {
        generatedAtUtc: bridgeRaw.generatedAtUtc ?? null,
        hero: bridgeRaw.hero ?? null,
        eventsTop8: Array.isArray(bridgeRaw.events)
          ? bridgeRaw.events
              .filter((ev: any) =>
                passesStrictCatalystFilter(
                  String(ev?.title ?? ''),
                  String(ev?.summary ?? ev?.description ?? '')
                )
              )
              .map((ev: any) => {
                const title =
                  sanitizeTranslatedHeadlineVi(String(ev?.title ?? ''), String(ev?.title ?? '')) ||
                  String(ev?.title ?? '');
                const summary =
                  sanitizeTranslatedHeadlineVi(String(ev?.summary ?? ''), String(ev?.summary ?? '')) ||
                  ev?.summary;
                return {
                  ...ev,
                  title,
                  summary,
                  sentiment: classifyNewsSentiment(`${title} ${summary || ''}`),
                };
              })
              .slice(0, 8)
          : [],
        upcomingCalendar: Array.isArray(bridgeRaw.economicCalendar)
          ? (() => {
              const deduped = deduplicateEconomicCalendar(
                bridgeRaw.economicCalendar.filter((c: any) => c.status === 'upcoming' || c.actual === null)
              );
              const highImpact = deduped.filter(
                (c: any) => Number(c?.impact ?? 0) >= 3 || String(c?.id || '').startsWith('sched-')
              );
              const chosen = highImpact.length >= 5 ? highImpact : deduped;
              return chosen
                .sort((a: any, b: any) => String(a?.releaseAt || '').localeCompare(String(b?.releaseAt || '')))
                .slice(0, 15);
            })()
          : [],
      }
    : null;

  const latestGate = gateEvents[0] ?? null;
  const termQuant = term?.data?.quant ?? null;
  const oiAsOf = market ? market.oiAt : deriv?.data?.ingested_at ?? null;
  const oiFreshness = evaluateFreshnessRecord({
    metric: 'oi_aggregated',
    asOf: oiAsOf,
    maxAgeMs: DEFAULT_MAX_AGE_MS.oi_aggregated,
    source: 'multi_venue_canonical_set',
    license: 'public_api_cached',
    excludedWhenStale: true,
  });
  const etfObservation = etfGateObservation(etf?.data);
  const etfFreshness = etfObservation.freshness;
  const month = etfMonth(etf?.data?.dailyHistory,etf?.data?.latestDateIso);
  const sthStale = staleSthBasis(cointime?.data) || !(cointime?.data?.sthRealizedPriceUtxoUsd > 0);
  const spotMs = term?.data?.live?.timestamp;
  const spotAsOf = Number.isFinite(spotMs) && spotMs > 0 && spotMs <= Date.now()
    ? new Date(spotMs).toISOString() : null;
  const venues = Array.isArray(term?.data?.live?.spotSources)
    ? term.data.live.spotSources.filter((name: unknown) => typeof name === 'string' && name) : [];
  const spotStale = !spotAsOf || !venues.length || Date.now() - spotMs > DEFAULT_MAX_AGE_MS.spot;
  const plainSummaryVi = buildPlainSummaryVi({
    spotPrice: typeof term?.data?.live?.price === 'number' ? term.data.live.price : null,
    confluenceScore: !spotStale && typeof term?.data?.quant?.confluenceScore === 'number' ? term.data.quant.confluenceScore : null,
    mvrv: canonical ? displayMvrv : term?.data?.quant?.mvrv ?? null,
    etf7dMillions: etfObservation.flow7d,
    weightedFundingPct: !oiFreshness.stale && Number.isFinite(rawDerivSummary?.avg_funding_8h_pct ?? rawDerivSummary?.weighted_funding_rate_pct) ? weightedFundingPct : null,
  });

  if (spotStale || sthStale || etfObservation.flow7d == null || oiFreshness.stale) {
    plainSummaryVi.actionGuidanceVi = 'Chưa đủ dữ liệu để xác nhận hành động.';
  }
  const strategy = currentStrategy(canonical);
  const unifiedGate = strategy?.effective ?? null;
  if (!unifiedGate) plainSummaryVi.actionGuidanceVi = 'Chưa đủ dữ liệu để xác nhận Hard Gate.';

  const valuation = buildCanonicalValuation({
    spot: term?.data?.live,
    quant: termQuant,
    cointime: cointime?.data,
    effectiveGate: unifiedGate,
  });
  if (canonical) valuation.mvrv = displayMvrv;
  if (
    valuation.mvrv == null &&
    valuation.spotPriceUsd != null &&
    valuation.spotPriceUsd > 1000 &&
    typeof cointime?.data?.realizedPriceUtxoUsd === 'number' &&
    cointime.data.realizedPriceUtxoUsd > 1000
  ) {
    valuation.mvrv = Number((valuation.spotPriceUsd / cointime.data.realizedPriceUtxoUsd).toFixed(3));
  }
  const macroFred = macro?.data?.fred ?? null;
  const stable = macro?.data?.stablecoinLiquidity ?? null;
  const liveZqMeetingsCount = Array.isArray(macroFred?.fomcOdds?.meetings)
    ? macroFred.fomcOdds.meetings.filter((m: any) => m && typeof m.futuresPrice === 'number' && Number.isFinite(m.futuresPrice)).length
    : null;
  const fomcOdds = normalizePublicFomcOdds({
    nextMeeting: macroFred?.fomcOdds?.nextMeeting ?? bridgeRaw?.fomc_odds?.next_meeting ?? null,
    hike25bpPct: macroFred?.fomcOdds?.hike25bpPct ?? bridgeRaw?.fomc_odds?.hike_25bp_pct ?? null,
    holdPct: macroFred?.fomcOdds?.holdPct ?? bridgeRaw?.fomc_odds?.hold_pct ?? null,
    cut25bpPct: macroFred?.fomcOdds?.cut25bpPct ?? bridgeRaw?.fomc_odds?.cut_25bp_pct ?? null,
    terminalRatePct: macroFred?.fomcOdds?.terminalRatePct ?? bridgeRaw?.fomc_odds?.terminal_rate ?? null,
    effectiveRatePct:
      macroFred?.fomcOdds?.effectiveRatePct ??
      macroFred?.fomcOdds?.currentEffectivePct ??
      macroFred?.fedEffectivePct ??
      bridgeRaw?.fomc_odds?.effective_rate_pct ??
      bridgeRaw?.fomc_odds?.effective_rate ??
      null,
    targetLowPct:
      macroFred?.fomcOdds?.targetLowPct ??
      macroFred?.fomcOdds?.currentTargetLowerPct ??
      macroFred?.fedTargetLowerPct ??
      bridgeRaw?.fomc_odds?.target_low_pct ??
      null,
    targetHighPct:
      macroFred?.fomcOdds?.targetHighPct ??
      macroFred?.fomcOdds?.currentTargetUpperPct ??
      macroFred?.fedTargetUpperPct ??
      bridgeRaw?.fomc_odds?.target_high_pct ??
      null,
    contractsCount:
      macroFred?.fomcOdds?.contractsCount ??
      liveZqMeetingsCount ??
      (Array.isArray(macroFred?.fomcOdds?.meetings) ? macroFred.fomcOdds.meetings.length : null) ??
      bridgeRaw?.fomc_odds?.contracts_used ??
      bridgeRaw?.fomc_odds?.contracts_count ??
      null,
    contractsExpected:
      macroFred?.fomcOdds?.contractsExpected ??
      Math.max(
        6,
        Array.isArray(macroFred?.fomcOdds?.meetings) ? macroFred.fomcOdds.meetings.length : 0
      ),
    asOf:
      macroFred?.fomcOdds?.asOf ??
      macroFred?.fomcOdds?.updatedAtUtc ??
      bridgeRaw?.fomc_odds?.as_of ??
      null,
    source: macroFred?.fomcOdds?.source ?? bridgeRaw?.fomc_odds?.source ?? 'yahoo_zq_unofficial',
  });
  const creditStress = {
    // ICE BofA HY OAS is restricted to internal-only checks per FRED license terms.
    // Public API serves Chicago Fed NFCI / Breakeven 10Y instead.
    hy_oas_pct: null,
    hy_oas_policy: 'internal_only_ice_bofa',
    breakeven_10y: macroFred?.breakeven10yPct ?? macroFred?.us10yBreakevenPct ?? bridgeRaw?.credit_stress?.breakeven_10y ?? null,
    nfci: macroFred?.nfci ?? bridgeRaw?.credit_stress?.nfci ?? null,
    nfci_date: macroFred?.nfciDate ?? bridgeRaw?.credit_stress?.nfci_date ?? null,
  };
  const publicMacroFred = macroFred
    ? (() => {
        const copy: Record<string, unknown> = { ...macroFred };
        delete copy.hyCreditSpreadPct;
        delete copy.hyCreditSpread30dDeltaBps;
        delete copy.hyCreditSpreadDate;
        // Never leak terminalRatePct (e.g. 4.69%) inside nested macro_fred.fomcOdds when hidden by insufficient contracts
        if (copy.fomcOdds && typeof copy.fomcOdds === 'object') {
          copy.fomcOdds = {
            ...(copy.fomcOdds as Record<string, unknown>),
            terminalRatePct: fomcOdds.terminal_rate,
            contractsUsed: fomcOdds.contracts_used,
            contractsExpected: fomcOdds.contracts_expected,
            terminalHiddenReason: fomcOdds.terminal_hidden_reason,
          };
        }
        // Keep USDT P2P synchronized with terminal-state live spot FX inside one snapshot response
        const liveP2p = canonical ? canonical.lenses?.standalone.vietnamCrossAsset.observation?.value :
          term?.data?.live?.p2pUsdtVnd;
        if (typeof liveP2p === 'number' && Number.isFinite(liveP2p) && liveP2p > 20000) copy.usdtP2pVnd = Math.round(liveP2p);
        else if (canonical) copy.usdtP2pVnd = null;
        return copy;
      })()
    : null;
  const rawForeignDate = String(macroFred?.vietnamLiquidity?.foreignFlow?.latestDate ?? '').trim();
  const foreignDateMatch = rawForeignDate.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  const hoseForeignIsoDate = foreignDateMatch
    ? `${foreignDateMatch[3]}-${foreignDateMatch[2]}-${foreignDateMatch[1]}`
    : /^\d{4}-\d{2}-\d{2}/.test(rawForeignDate)
    ? rawForeignDate.slice(0, 10)
    : null;
  const hoseForeignFreshness = evaluateFreshnessRecord({
    metric: 'hose_foreign_flow',
    asOf: hoseForeignIsoDate,
    maxAgeMs: 4 * 86_400_000,
    source: macroFred?.vietnamLiquidity?.foreignFlow?.source ?? 'cafef_live',
    license: 'public_news_attribution',
  });
  const vietnamLiquidity = {
    omo_net_weekly_vnd_b: macroFred?.vietnamLiquidity?.omoNetWeeklyVndB ?? bridgeRaw?.vietnam_liquidity?.omo_net_weekly_vnd_b ?? null,
    interbank_on_pct: macroFred?.vietnamLiquidity?.interbankOnPct ?? bridgeRaw?.vietnam_liquidity?.interbank_on_pct ?? null,
    hose_foreign_net_vnd_b: macroFred?.vietnamLiquidity?.foreignFlow?.net1dVndB ?? bridgeRaw?.vietnam_liquidity?.hose_foreign_net_vnd_b ?? null,
    hose_foreign_date: hoseForeignIsoDate,
    hose_foreign_stale: hoseForeignFreshness.stale,
    sjc_premium_pct: macroFred?.vietnamLiquidity?.sjcPremiumPct ?? bridgeRaw?.vietnam_liquidity?.sjc_premium_pct ?? null,
    gold_ring_9999_vnd: macroFred?.vietnamLiquidity?.goldRing9999SellVnd ?? bridgeRaw?.vietnam_liquidity?.gold_ring_9999_vnd ?? null,
  };
  const cryptoLiquidity = {
    stablecoin_mcap_b: stable?.totalSupplyBillionsUsd ?? null,
    stablecoin_7d_pct: stable?.change7dPct ?? null,
    usdt_7d_b: stable?.usdtChange7dBillions ?? null,
    coinbase_premium_pct: market ? market.premiumPct : deriv?.data?.coinbase_premium?.coinbasePremiumPct ?? null,
    coinbase_premium_as_of: market?.premiumAt ?? null,
    coinbase_reference: market?.reference ?? null,
    coinbase_cached: market?.cached ?? null,
    etf_total_cum_b: 49.14,
    oi_btc_1y_percentile: deriv?.data?.leverage_percentile_1y?.current_pct ?? null,
  };

  const spotNum = typeof term?.data?.live?.price === 'number' && Number.isFinite(term.data.live.price) ? term.data.live.price : null;
  const sma200wNum = canonical ? canonical.levels.ma200w?.value ?? null :
    typeof term?.data?.quant?.sma200w === 'number' && Number.isFinite(term.data.quant.sma200w) ? term.data.quant.sma200w : null;
  const realizedNum = canonical ? canonical.levels.realized?.value ?? null :
    typeof cointime?.data?.realizedPriceUtxoUsd === 'number' && Number.isFinite(cointime.data.realizedPriceUtxoUsd)
    ? cointime.data.realizedPriceUtxoUsd
    : typeof term?.data?.quant?.realizedPrice === 'number' && Number.isFinite(term.data.quant.realizedPrice)
    ? term.data.quant.realizedPrice
    : null;
  const sthNum = valuation.sthCostBasisUsd;
  const nfciNum = typeof creditStress.nfci === 'number' && Number.isFinite(creditStress.nfci) ? creditStress.nfci : null;
  const fedNetLiqNum = typeof macroFred?.fedNetLiquidityTrillions === 'number' && Number.isFinite(macroFred.fedNetLiquidityTrillions) ? macroFred.fedNetLiquidityTrillions : null;
  const effectiveGate = !unifiedGate ? {
    applied_multiplier: null, source: 'pending_snapshot',
    excluded_stale_metrics: [...(oiFreshness.stale ? ['oi_aggregated'] : []),
      ...(sthStale ? ['sth_realized_price'] : []), ...(etfObservation.flow7d == null ? ['etf_flows_7d'] : [])],
  } : {
    schema_version: PUBLIC_SNAPSHOT_SCHEMA_VERSION,
    gate_state: unifiedGate.gateState,
    label_vi: unifiedGate.labelVi,
    label_en: unifiedGate.labelEn,
    applied_multiplier: unifiedGate.appliedMultiplier,
    raw_pillar_multiplier: unifiedGate.rawPillarMultiplier,
    raw_kelly_multiplier: unifiedGate.rawKellyMultiplier,
    raw_capitulation_unlocked: unifiedGate.rawCapitulationUnlocked,
    effective_capitulation_unlocked: unifiedGate.effectiveCapitulationUnlocked,
    is_hard_gate_locked: unifiedGate.isHardGateLocked,
    frozenByMissingData: unifiedGate.frozenByMissingData,
    excluded_stale_metrics: unifiedGate.excludedStaleMetrics,
    decision_date_utc: unifiedGate.decisionDateUtc,
    source: unifiedGate.source,
    note_vi: 'Mọi quyết định quy mô lệnh đều bị khóa bởi Hard Gate v6.1 (applied_multiplier); hệ số thô & raw Kelly chỉ mang tính tham chiếu chưa hiệu chuẩn.',
  };
  const scoreCalibrationNote =
    '80-100 = Vùng chiết khấu sâu lịch sử (chờ xác nhận dòng tiền trước khi tăng tỷ trọng); 60-79 = Hấp dẫn; 40-59 = Trung tính; 0-39 = Nóng/Phân phối. Tín hiệu vùng, không phải ngày đáy tuyệt đối.';
  const confirmationRules = [
    ...(sma200wNum != null ? ['Weekly close back above 200W MA ($'+Math.round(sma200wNum).toLocaleString('en-US')+').'] : []),
    ...(!sthStale && sthNum != null ? ['Reclaim STH cost basis ($'+Math.round(sthNum).toLocaleString('en-US')+').'] : []),
  ];
  const invalidationRules = [
    ...(sma200wNum != null && realizedNum != null ? ['Spot below deep support ($'+
      Math.round(0.85*Math.min(sma200wNum,realizedNum)).toLocaleString('en-US')+
      ', 85% of the lower of Realized Price and 200W MA) invalidates the quick recovery thesis.'] : []),
    'ETF net outflows of at least $750M over 7 days invalidate a demand-led bottom.',
    `Macro liquidity invalidation if Chicago Fed NFCI > +0.50 (current: ${nfciNum != null ? nfciNum.toFixed(2) : '—'}) or Fed Net Liquidity (${fedNetLiqNum != null ? `$${fedNetLiqNum.toFixed(2)}T` : '—'}) drops >5% in 4W.`,
  ];
  const distributionAndExitRules = {
    scale_out_ladder_mvrv: [
      { tier: 1, trigger: 'MVRV >= 2.0x or Score < 40', action: 'Trim 15% of position into spot strength' },
      { tier: 2, trigger: 'MVRV >= 2.4x', action: 'Trim 20% of position' },
      { tier: 3, trigger: 'MVRV >= 2.8x', action: 'Trim 25% of position' },
      { tier: 4, trigger: 'MVRV >= 3.2x or Markov Distribution > 40%', action: 'Trim 25% of position' },
      { tier: 5, trigger: 'MVRV >= 3.6x or Score < 25', action: 'Keep <= 15% core moonbag / move to cash/T-bills' },
    ],
    shorting_risk_guard_vi:
      'Không khuyến nghị short đỉnh một lệnh đơn: BTC có rủi ro short squeeze & phí funding âm/dương thất thường. Chiến lược chưa có backtest phí/funding/drawdown đầy đủ — chỉ dùng cho mục đích nghiên cứu.',
  };
  const sha256LedgerSummary = {
    total_entries: Number(ledgerRow?.cnt ?? 0),
    first_date_utc: ledgerRow?.first_date ?? null,
    last_date_utc: ledgerRow?.last_date ?? null,
    ots_bitcoin_anchors: Number(otsRow?.ots_cnt ?? 0),
    verify_url: `${BTC_FRONTEND_URL}/verify`,
    realized_30d_outcomes: { ...realized30d, policy: 'exact_day_after_30d_price_only', forecast_score_verified: false },
    walk_forward_brier: wfCached?.data
      ? {
          evaluated_windows: wfCached.data.evaluatedWindows ?? null,
          effective_independent_samples: wfCached.data.effectiveIndependentSamples ?? Math.max(1, Math.floor((wfCached.data.evaluatedWindows ?? 0) / 30)),
          date_range: `${wfCached.data.dateRangeStart ?? ''} -> ${wfCached.data.dateRangeEnd ?? ''}`,
          model_brier: wfCached.data.modelBrierScore ?? null,
          climatology_brier: wfCached.data.climatologyBrierScore ?? null,
          brier_skill_score: wfCached.data.brierSkillScore ?? null,
          bss_ci_95_low: wfCached.data.bssCi95Low ?? null,
          bss_ci_95_high: wfCached.data.bssCi95High ?? null,
          is_bss_statistically_significant: Boolean(wfCached.data.isBssStatisticallySignificant),
          empirical_coverage_80_pct: wfCached.data.empiricalCoverage80Pct ?? null,
        }
      : null,
  };
  const dxyDisambiguation = {
    ice_dxy_spot: macroFred?.iceDxyIndex ?? null,
    fred_trade_weighted_broad_usd: macroFred?.dxyBroadIndex ?? null,
    note: 'ICE DXY (~106) tracks 6 major FX futures; FRED DTWEXBGS (~125) is trade-weighted across 26 currencies.',
  };

  const nuplMetric = Array.isArray(onchainCached?.data?.metrics)
    ? onchainCached.data.metrics.find((m: any) => m?.key === 'nupl')
    : null;
  const fedLiqAsOf = macroFred?.fedNetLiquidityUpdatedAt ?? macroFred?.fedWalclDate ?? null;
  const asOf = {
    spot_utc: spotAsOf,
    oi_utc: oiAsOf,
    fed_liquidity_date: fedLiqAsOf,
    nfci_date: creditStress.nfci_date ?? null,
    vix_date: macroFred?.vixDate ?? null,
    fomc_utc: fomcOdds.as_of ?? null,
    hash_ribbons_utc: mempoolCached?.data?.fetchedAtUtc ?? null,
    sth_date: cointime?.data?.sthRealizedPriceDate ?? null,
    tmm_date: cointime?.data?.trueMarketMeanUtxoDate ?? null,
    nupl_date: nuplMetric?.observed_at ?? null,
    etf_date: etfFreshness.as_of,
    gate_utc: latestGate?.timestamp_utc ?? null,
  };

  // Fixed volatility scenario. Coverage from the offline EWMA experiment does not apply.
  // OU equilibrium cone (65% Power Law + 35% TMM) is demoted to scenario-only (unbacktested).
  const canonicalAnnualVol =
    typeof termQuant?.institutional?.cone90d?.effectiveVol === 'number' &&
    Number.isFinite(termQuant.institutional.cone90d.effectiveVol)
      ? termQuant.institutional.cone90d.effectiveVol
      : typeof termQuant?.realizedVolPct === 'number' && Number.isFinite(termQuant.realizedVolPct)
      ? termQuant.realizedVolPct
      : null;
  const forwardBand90d =
    spotNum != null && spotNum > 1000 && canonicalAnnualVol != null && canonicalAnnualVol > 0
      ? computeCanonicalForwardBand({
          spotUsd: spotNum,
          annualVolPct: canonicalAnnualVol,
          horizonDays: 90,
        })
      : null;

  // Strip uncalibrated Kelly % & winProbPct (e.g., 70.67% / 76%) from public API until BSS CI > 0.
  const sanitizePublicCone = (cone: any) => {
    if (!cone || typeof cone !== 'object') return null;
    const copy = { ...cone };
    if (strategy?.regimeFallback || !strategy) {
          delete copy.regimeResult;
          copy.dataProvenance = {...termQuant.institutional.dataProvenance,regime_is_fallback:true};
        }
        delete copy.winProbPct;
    delete copy.fullKellyPct;
    delete copy.fractionalKellyPct;
    delete copy.kellyMultiplier;
    copy.scenario_only = true;
    copy.isBacktested = false;
    copy.warning =
      'OU equilibrium scenario (65% Power Law + 35% TMM) is NOT backtested; forward_band_90d is also a scenario without matched empirical coverage.';
    copy.calibration_status = 'unbacktested_scenario_only';
    return copy;
  };
  const publicInstitutional = termQuant?.institutional
    ? (() => {
        const copy: Record<string, unknown> = { ...termQuant.institutional, ...strategy?.desk };
        if (strategy?.regimeFallback || !strategy) {
          delete copy.regimeResult;
          copy.dataProvenance = {...termQuant.institutional.dataProvenance,regime_is_fallback:true};
        }
        delete copy.winProbPct;
        delete copy.fullKellyPct;
        delete copy.fractionalKellyPct;
        delete copy.kellyMultiplier;
        if (copy.cone90d) copy.cone90d = sanitizePublicCone(copy.cone90d);
        if (copy.kellySizing && typeof copy.kellySizing === 'object') {
          copy.kellySizing = {
            calibration_status: 'hidden_until_bss_significant',
            note: 'Uncalibrated Kelly sizing hidden from public API while walk-forward BSS CI overlaps zero.',
          };
        }
        return copy;
      })()
    : null;
  const publicCointime = cointime?.data
    ? (() => {
        const copy: Record<string, any> = { ...cointime.data, sthStale, sthSoprDelayed: cointime.data.sthSoprDelayed ?? null };
        const hybridSopr = onchainCached?.data?.bottom_exhaustion?.sth_sopr;
        const hybridDate = typeof hybridSopr?.date === 'string' ? hybridSopr.date.slice(0, 10) : null;
        const ctDate = typeof copy.sthSoprDate === 'string' ? copy.sthSoprDate.slice(0, 10) : null;
        if (hybridSopr?.value != null && hybridDate && (!ctDate || hybridDate > ctDate)) {
          copy.sthSopr = hybridSopr.value;
          copy.sthSoprDate = hybridDate;
          copy.sthSoprDelayed = hybridSopr.delayed ?? null;
          copy.sthSoprIsLkg = hybridSopr.is_lkg ?? true;
          copy.sthSoprSource = 'bitcoin-data.com_reconciled_newer';
        }
        return copy;
      })()
    : null;
  const primaryConclusion = !unifiedGate ? {
    action_multiplier: null, gate_state: null, is_hard_gate_locked: true, confidence_status: 'PENDING_SNAPSHOT',
    headline_vi: 'Chưa đủ dữ liệu để xác nhận Hard Gate.', headline_en: 'Awaiting verified Hard Gate.',
  } : {
    action_multiplier: unifiedGate.appliedMultiplier,
    gate_state: unifiedGate.gateState,
    is_hard_gate_locked: unifiedGate.isHardGateLocked,
    confidence_status: 'VALUATION_AND_CONTEXT_ONLY',
    headline_vi: `Mô phỏng phân bổ: ${unifiedGate.appliedMultiplier.toFixed(2)}× (${unifiedGate.labelVi}) — điểm chu kỳ ${termQuant?.confluenceScore ?? '—'}/100 & hệ số thô ${unifiedGate.rawPillarMultiplier ?? '—'}× chỉ là ngữ cảnh định giá, không dùng để đặt lệnh trực tiếp.`,
    headline_en: `Allocation scenario: ${unifiedGate.appliedMultiplier.toFixed(2)}x (${unifiedGate.labelEn}) — raw cycle score ${termQuant?.confluenceScore ?? '—'}/100 and raw multiplier ${unifiedGate.rawPillarMultiplier ?? '—'}x are valuation context only.`,
  };
  const redactIfCoinMetrics = (node: any): any => {
    if (!node || typeof node !== 'object') return node;
    if (isCoinMetricsSource(node.source)) {
      return {
        ...node,
        value: null,
        source: 'redacted_cc_by_nc_4_internal_only',
        clock: 'internal_only',
        redacted: true,
      };
    }
    return node;
  };
  const publicCanonical = canonical
    ? {
        ...canonical,
        levels: canonical.levels
          ? {
              ...canonical.levels,
              ma200w: redactIfCoinMetrics(canonical.levels.ma200w),
            }
          : canonical.levels,
        lenses: canonical.lenses?.leading
          ? {
              ...canonical.lenses,
              leading: {
                ...canonical.lenses.leading,
                investorBehaviour: canonical.lenses.leading.investorBehaviour
                  ? {
                      ...canonical.lenses.leading.investorBehaviour,
                      primary: canonical.lenses.leading.investorBehaviour.primary
                        ? {
                            ...canonical.lenses.leading.investorBehaviour.primary,
                            observation: redactIfCoinMetrics(
                              canonical.lenses.leading.investorBehaviour.primary.observation
                            ),
                          }
                        : canonical.lenses.leading.investorBehaviour.primary,
                      referenceOnly: canonical.lenses.leading.investorBehaviour.referenceOnly
                        ? {
                            ...canonical.lenses.leading.investorBehaviour.referenceOnly,
                            observation: redactIfCoinMetrics(
                              canonical.lenses.leading.investorBehaviour.referenceOnly.observation
                            ),
                          }
                        : canonical.lenses.leading.investorBehaviour.referenceOnly,
                    }
                  : canonical.lenses.leading.investorBehaviour,
                onChainActivity: canonical.lenses.leading.onChainActivity
                  ? {
                      ...canonical.lenses.leading.onChainActivity,
                      observation: redactIfCoinMetrics(
                        canonical.lenses.leading.onChainActivity.observation
                      ),
                    }
                  : canonical.lenses.leading.onChainActivity,
              },
            }
          : canonical.lenses,
      }
    : canonical;
  const publicInvestor = publicCanonical?.lenses?.leading?.investorBehaviour;
  const unifiedQuant = {
    ...(termQuant || {}),
    ...(publicCanonical ? {
      mvrv: publicInvestor?.primary?.observation?.value ?? null,
      nupl: publicInvestor?.referenceOnly?.observation?.value ?? null,
      mvrv_as_of: publicInvestor?.primary?.observation?.asOf ?? null,
      avivRatio: publicCanonical.market?.aviv ?? null,
    } : {}),
    ...(publicInstitutional ? { institutional: publicInstitutional } : {}),
    ...gateFields(canonical),
  };

  return {
    schema_version: PUBLIC_SNAPSHOT_SCHEMA_VERSION,
    version: '6.7.0',
    canonical_snapshot: publicCanonical,
    cron_usage: publicUsage(usageRow?.data),
    read_only: true,
    companion_thunderfeed_url: COMPANION_THUNDERFEED_URL,
    generated_at_utc: new Date().toISOString(),
    as_of: asOf,
    spot_usd: valuation.spotPriceUsd,
    applied_multiplier: unifiedGate?.appliedMultiplier ?? null,
    primary_conclusion: primaryConclusion,
    plain_summary_vi: plainSummaryVi,
    valuation,
    effective_gate: effectiveGate,
    forward_band_90d: forwardBand90d,
    calibrated_cone_90d: buildCalibratedRwAciCone90d(
      valuation.spotPriceUsd,
      (termQuant as any)?.institutional?.dvolPct ?? (forwardBand90d as any)?.annualizedVolPct ?? 55
    ),
    model_card: {
      schema_version: CALIBRATION_MODEL_CARD.schema_version,
      ui_language_tier: CALIBRATION_MODEL_CARD.honest_verdict.ui_language_tier,
      commit: CALIBRATION_MODEL_CARD.model_card_commit,
      config_hash: CALIBRATION_MODEL_CARD.config_hash,
      leakage_passed:
        CALIBRATION_MODEL_CARD.leakage_checks.permutation_test.passed &&
        CALIBRATION_MODEL_CARD.leakage_checks.lag_1_step_check.passed,
      aci_12m_coverage_pct: CALIBRATION_MODEL_CARD.adaptive_conformal_inference.last_12m_coverage_pct,
      aci_within_target: CALIBRATION_MODEL_CARD.adaptive_conformal_inference.within_80_pm_3pp_last_12m,
      best_cone_90d: CALIBRATION_MODEL_CARD.cone_comparison_90d.best_by_pinball,
      best_pinball_loss: CALIBRATION_MODEL_CARD.cone_comparison_90d.models[0].meanPinballLoss,
    },
    ou_90d_cone: sanitizePublicCone(termQuant?.institutional?.cone90d ?? null),
    dxy_disambiguation: dxyDisambiguation,
    score_calibration_note: scoreCalibrationNote,
    invalidation_rules: invalidationRules,
    confirmation_rules: confirmationRules,
    distribution_and_exit_rules: distributionAndExitRules,
    sha256_ledger_summary: sha256LedgerSummary,
    fomc_odds: fomcOdds,
    credit_stress: creditStress,
    vietnam_liquidity: vietnamLiquidity,
    crypto_liquidity: cryptoLiquidity,
    spot: term?.data?.live ? {...term.data.live, ...(market ? {
      openInterestUsd:market.oiUsd, tracked_venues_names:market.venues, fearGreed:market.fearGreed,
      p2pUsdtVnd:canonical?.lenses?.standalone.vietnamCrossAsset.observation?.value ?? null,
    } : {})} : null,
    quant: unifiedQuant,
    cointime_utxo: publicCointime,
    macro_fred: publicMacroFred,
    freshness_registry: [
      evaluateFreshnessRecord({
        metric: 'spot_usd',
        asOf: spotAsOf,
        maxAgeMs: DEFAULT_MAX_AGE_MS.spot,
        source: venues.length ? 'snapshot: ' + venues.join(', ') : 'unknown',
        license: 'public_api_cached',
      }),
      !sthStale && cointime?.data?.sthRealizedPriceDate
        ? evaluateFreshnessRecord({
            metric: 'sth_realized_price',
            asOf: cointime.data.sthRealizedPriceDate,
            maxAgeMs: (DEFAULT_MAX_AGE_MS as Record<string, number>).sth_realized_price ?? 3 * 86_400_000,
            source:
              cointime.data.freshnessBreakdown?.sthStatus === 'T-0_BIGQUERY_LIVE'
                ? 'bigquery_public_bitcoin_t0'
                : 'bgeometrics_cointime_cdn',
            license: 'public_blockchain_data',
            excludedWhenStale: true,
          })
        : { ...referenceHealth('sth', canonical?.sth, Date.now()), excluded_from_gate: sthStale },
      referenceHealth('tmm',canonical?.levels.tmm,Date.now()),
      etfFreshness,
      hoseForeignFreshness,
      evaluateFreshnessRecord({
        metric: 'fed_net_liquidity',
        asOf: fedLiqAsOf,
        maxAgeMs: DEFAULT_MAX_AGE_MS.fed_net_liquidity,
        source: macroFred?.fedNetLiquiditySource ?? 'fred_h41',
        license: 'public_domain_fed_treasury',
      }),
      evaluateFreshnessRecord({
        metric: 'nfci',
        asOf: creditStress.nfci_date ?? null,
        maxAgeMs: DEFAULT_MAX_AGE_MS.nfci,
        source: 'fred_chicago_fed_nfci',
        license: 'public_citation_required',
      }),
      oiFreshness,
    ],
    data_license_matrix: {
      hy_oas_ice_bofa: 'internal_only_not_published',
      coin_metrics_community: 'internal_reconciliation_only_cc_by_nc_4',
      credit_stress_public_proxy: 'fred_chicago_fed_nfci',
      bgeometrics_sth: 'exclude_stale_or_missing_observations',
    },
    etf_flows: etf?.data
      ? {
          source: etfFreshness.source,
          as_of: etfFreshness.as_of,
          stale: etfFreshness.stale,
          excluded_from_gate: etfFreshness.excluded_from_gate,
          dayNetInflowMillionsUSD: etf.data.dayNetInflowMillionsUSD,
          flow7dMillionsUSD: etf.data.flow7dMillionsUSD,
          flow30dMillionsUSD: month.total,
          observed_sessions: month.count,
          observed_sum_usd_m:month.observed,
        }
      : null,
    derivatives_summary:
      rawDerivSummary || totalOiUsd != null || weightedFundingPct != null
        ? {
            ...(!market || market.oiAt === deriv?.data?.ingested_at ? rawDerivSummary || {} : {}),
            ...(market ? {aggregated_oi_usd:totalOiUsd,tracked_venues_names:market.venues,tracked_venues_count:market.venues.length,oi_as_of:market.oiAt} : {}),
            total_oi_usd: totalOiUsd,
            weighted_funding_rate_pct: weightedFundingPct,
          }
        : null,
    leverage_percentile_1y: deriv?.data?.leverage_percentile_1y ?? null,
    recent_strategy_gate_events: gateEvents,
    news_catalysts_top5: newsTop5.map((n) => ({
      title: n.titleVi || n.title,
      original_title:n.title,
      category: n.category,
      sentiment: n.sentiment,
      impactLevel: n.impactLevel,
      sources: n.sources,
      link: n.link,
      pubDate: n.pubDate,
    })),
    news_catalysts: newsFull.map((n) => ({
      id: n.id,
      title: n.title,
      titleVi: n.titleVi || n.title,
      descriptionVi: n.descriptionVi || n.description || null,
      category: n.category,
      sentiment: n.sentiment,
      impactLevel: n.impactLevel,
      sources: n.sources,
      sourcesCount: n.sourcesCount,
      link: n.link,
      pubDate: n.pubDate,
      origin: n.origin,
      quantAxes: n.quantAxes ?? null,
    })),
    macro_bridge: macroBridge,
  };
}

export function renderBtcBriefMarkdown(payload: Record<string, any>): string {
  const spot = payload.spot || {};
  const quant = payload.quant || {};
  const etf = payload.etf_flows || {};
  const macro = payload.macro_fred || {};
  const deriv = payload.derivatives_summary || {};
  const catalysts: any[] = Array.isArray(payload.news_catalysts)
    ? payload.news_catalysts.slice(0, 15)
    : Array.isArray(payload.news_catalysts_top5)
    ? payload.news_catalysts_top5
    : [];
  const plainVi = payload.plain_summary_vi;

  const lines: string[] = [
    '# BTC Macro Terminal — Institutional Brief',
    '',
    `- Generated: ${payload.generated_at_utc}`,
    `- Frontend: ${BTC_FRONTEND_URL}`,
    `- Companion ThunderFeed: ${COMPANION_THUNDERFEED_URL}`,
    '',
  ];

  if (plainVi) {
    lines.push('## Tóm tắt Đời thường (Plain-Language Digest)', '');
    lines.push(`- ${plainVi.valuationVerdictVi}`);
    lines.push(`- ${plainVi.flowAndLeverageVi}`);
    lines.push(`- **Giới hạn:** ${plainVi.actionGuidanceVi}`);
    lines.push('');
  }

  lines.push(
    '## Core Valuation & Market State',
    `- Snapshot ${payload.as_of?.spot_utc ?? '—'} · ${spot.spotSources?.join(', ') || 'unknown'} · Spot BTC: $${spot.price ?? '—'} (24h: ${spot.priceChange24h ?? '—'}%)`,
    `- 6-Pillar Score: ${quant.confluenceScore ?? '—'}/100 (${quant.zoneVi || quant.zone || '—'})`,
    `- MVRV: ${quant.mvrv ?? '—'} | 200W MA: $${quant.sma200w ?? '—'}`,
    `- US Spot ETF: ${publicLabel(etf.source ?? '—')} · ${etf.as_of ?? '—'} ${etf.excluded_from_gate ? '(excluded)' : ''} · Day ${etf.dayNetInflowMillionsUSD ?? '—'}M USD | 7D ${etf.flow7dMillionsUSD ?? '—'}M USD | 30D ${etf.flow30dMillionsUSD ?? '—'}M USD`,
    `- Derivatives: OI ${deriv.total_oi_usd ?? deriv.aggregated_oi_usd ?? '—'} | Avg Funding 8h ${deriv.weighted_funding_rate_pct ?? deriv.avg_funding_8h_pct ?? '—'}%`,
    `- Macro FRED: US M2 YoY ${macro.usM2YoYPct ?? '—'}% | US 10Y ${macro.us10yYieldPct ?? '—'}% | Fed Net Liq ${macro.fedNetLiquidityTrillions ?? macro.fedNetLiquidityT ?? '—'}T | ON RRP $${macro.fedRrpBillions ?? '—'}B`,
    `- FOMC Odds: next ${payload.fomc_odds?.next_meeting ?? '—'} | +25bp ${payload.fomc_odds?.hike_25bp_pct ?? '—'}% | hold ${payload.fomc_odds?.hold_pct ?? '—'}% | cut ${payload.fomc_odds?.cut_25bp_pct ?? '—'}% | terminal ${payload.fomc_odds?.terminal_rate != null ? `${payload.fomc_odds.terminal_rate}%` : `hidden (${payload.fomc_odds?.contracts_used ?? '?'}/${payload.fomc_odds?.contracts_expected ?? 6} contracts)`} | src=${payload.fomc_odds?.source ?? '—'}`,
    `- Credit Stress: NFCI ${payload.credit_stress?.nfci ?? '—'} (Chicago Fed) | Breakeven 10Y ${payload.credit_stress?.breakeven_10y ?? '—'}% (ICE BofA HY OAS withheld: internal-only license)`,
    `- Crypto Liquidity: Stablecoin $${payload.crypto_liquidity?.stablecoin_mcap_b ?? '—'}B (${payload.crypto_liquidity?.stablecoin_7d_pct ?? '—'}% 7D, USDT 7D ${payload.crypto_liquidity?.usdt_7d_b ?? '—'}B) | Coinbase Prem ${payload.crypto_liquidity?.coinbase_premium_pct ?? '—'}% | ETF Cum $${payload.crypto_liquidity?.etf_total_cum_b ?? '—'}B | OI 1Y Pct ${payload.crypto_liquidity?.oi_btc_1y_percentile ?? '—'}%`,
    `- Vietnam Liquidity: OMO ${payload.vietnam_liquidity?.omo_net_weekly_vnd_b ?? '—'} tỷ | Interbank ON ${payload.vietnam_liquidity?.interbank_on_pct ?? '—'}% | HOSE Foreign 1D ${payload.vietnam_liquidity?.hose_foreign_net_vnd_b ?? '—'} tỷ | SJC Prem ${payload.vietnam_liquidity?.sjc_premium_pct ?? '—'}% | Ring 9999 ${payload.vietnam_liquidity?.gold_ring_9999_vnd ?? '—'} VND`,
    '',
  );

  if (Number.isFinite(payload.effective_gate?.applied_multiplier)) {
    const eg = payload.effective_gate;
    const appliedMult = Number(eg.applied_multiplier);
    lines.push(
      `- **Effective Hard Gate v6.1:** ${eg.label_vi} (${eg.gate_state}) · Applied Multiplier: ${appliedMult.toFixed(2)}x (raw_pillar: ${eg.raw_pillar_multiplier ?? '—'}x)`,
      '',
    );
  }

  if (Array.isArray(payload.invalidation_rules) && payload.invalidation_rules.length > 0) {
    lines.push('## Effective Gate, Invalidation, Exit Ladder & Calibration', '');
    if (Number.isFinite(payload.effective_gate?.applied_multiplier)) {
      const eg = payload.effective_gate;
      const appliedMult = Number(eg.applied_multiplier);
      lines.push(
        `- **Effective Hard Gate v6.1:** ${eg.label_vi} (${eg.gate_state}) · Applied Multiplier: ${appliedMult.toFixed(2)}x (raw_pillar: ${eg.raw_pillar_multiplier ?? '—'}x). ${eg.note_vi}`,
      );
    }
    if (payload.score_calibration_note) lines.push(`- **Score Meaning:** ${payload.score_calibration_note}`);
    for (const r of payload.invalidation_rules) lines.push(`- ${r}`);
    for (const r of payload.confirmation_rules ?? []) lines.push(`- Confirmation: ${r}`);
    if (payload.distribution_and_exit_rules?.shorting_risk_guard_vi) {
      lines.push(`- **Distribution/Exit Ladder:** 5 tiers from MVRV 2.0x to 3.6x. ${payload.distribution_and_exit_rules.shorting_risk_guard_vi}`);
    }
    const ls = payload.sha256_ledger_summary;
    if (ls) {
      lines.push(
        `- **SHA-256 Ledger:** ${ls.total_entries} anchored entries (${ls.first_date_utc ?? '—'} → ${ls.last_date_utc ?? '—'}), ${ls.ots_bitcoin_anchors} Bitcoin OTS anchors. Verify: ${ls.verify_url}`,
      );
      if (ls.realized_30d_outcomes && ls.realized_30d_outcomes.matured_30d_count > 0) {
        const ro = ls.realized_30d_outcomes;
        lines.push(
          `- **30D price movement only:** ${ro.matured_30d_count} exact-date pairs in ${ro.weekly_matured_count} ISO weeks · mean change ${ro.avg_return_30d_pct}%. No forecast accuracy inferred.`,
        );
        if (ro.dca_benchmark) {
          const dbm = ro.dca_benchmark;
          lines.push(
            `- **DCA Benchmark (${dbm.sample_days} ledger days vs Spot $${dbm.current_spot_usd.toLocaleString('en-US')}):** Equal-DCA $${dbm.equal_dca_avg_entry_usd.toLocaleString('en-US')} (${dbm.equal_dca_pnl_pct}%) vs Score-DCA $${dbm.score_dca_avg_entry_usd.toLocaleString('en-US')} (${dbm.score_dca_pnl_pct}%) · Alpha ${dbm.alpha_vs_equal_dca_pct >= 0 ? '+' : ''}${dbm.alpha_vs_equal_dca_pct}%. ${dbm.verdict_vi}`,
          );
        }
      }
      if (ls.walk_forward_brier) {
        const w = ls.walk_forward_brier;
        lines.push(
          `- **Walk-Forward Out-of-Sample (30D):** ${w.evaluated_windows} overlapping windows (~${w.effective_independent_samples} non-overlapping, ${w.date_range}), Brier ${w.model_brier} vs Climatology ${w.climatology_brier} (BSS ${w.brier_skill_score}, 95% Block-Bootstrap CI [${w.bss_ci_95_low ?? '—'}, ${w.bss_ci_95_high ?? '—'}], significant=${w.is_bss_statistically_significant}, 80% coverage ${w.empirical_coverage_80_pct}%).`,
        );
      }
    }
    if (payload.dxy_disambiguation) {
      lines.push(
        `- **DXY Disambiguation:** ICE DXY Spot ${payload.dxy_disambiguation.ice_dxy_spot ?? '—'} | FRED Broad USD (DTWEXBGS) ${payload.dxy_disambiguation.fred_trade_weighted_broad_usd ?? '—'}.`,
      );
    }
    lines.push('');
  }

  if (catalysts.length > 0) {
    lines.push('## Top Live News & Macro Catalysts (with 4-Axis Impact)', '');
    for (const c of catalysts) {
      const srcs = Array.isArray(c.sources) ? c.sources.join(', ') : '';
      const axisSummary = c.quantAxes?.transmissionSummaryVi ? ` — *${c.quantAxes.transmissionSummaryVi}*` : '';
      lines.push(`- **[${c.category}]** ${c.titleVi || c.title} (${srcs})${axisSummary} — [Source](${c.link})`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

export function renderBtcLlmsTxt(): string {
  return [
    '# BTC Macro Terminal + ThunderFeed — Unified Intelligence Ecosystem',
    '',
    '> Zero-lookahead Bitcoin quantitative terminal paired with ThunderFeed multi-source macro/geopolitical intelligence.',
    '',
    '## BTC Macro Terminal',
    `- Web UI: ${BTC_FRONTEND_URL}/`,
    `- Briefing API (JSON): ${BTC_WORKER_URL}/api/v1/brief`,
    `- Briefing API (Markdown): ${BTC_WORKER_URL}/api/v1/brief?format=markdown`,
    `- Public Snapshot (JSON): ${BTC_WORKER_URL}/api/v1/public/snapshot`,
    `- Multi-Source Catalyst Wire (JSON): ${BTC_WORKER_URL}/api/news`,
    `- ThunderFeed Macro Bridge Cache (JSON): ${BTC_WORKER_URL}/api/v1/macro-bridge`,
    `- MCP Server (JSON-RPC 2.0, read-only, 7 tools): ${BTC_WORKER_URL}/api/v1/mcp`,
    `  - Tools: get_btc_live_snapshot, get_derivatives_risk, get_onchain_etf_flows, get_sha256_proof_bundle, get_btc_news_catalysts, get_macro_news_bridge, get_full_ecosystem_brief`,
    `- RSS 2.0 Feed: ${BTC_FRONTEND_URL}/rss.xml`,
    `- SHA-256 Proof Verification: ${BTC_FRONTEND_URL}/verify`,
    '',
    '## Companion: ThunderFeed',
    `- Web UI: ${COMPANION_THUNDERFEED_URL}/`,
    `- Briefing API (JSON/Markdown): ${COMPANION_THUNDERFEED_URL}/api/v1/brief`,
    `- MCP Server (JSON-RPC 2.0, read-only, 8 tools): ${COMPANION_THUNDERFEED_URL}/api/v1/mcp`,
    `  - Tools: get_thunderfeed_brief, search_news_events, get_macro_calendar, get_market_instruments, get_equity_fundamentals, get_macro_regime_and_central_banks, get_event_dossier, get_early_warning_radar`,
    `- Event Dossier JSON API: ${COMPANION_THUNDERFEED_URL}/api/events/{eventId}`,
    `- RSS 2.0 Feed: ${COMPANION_THUNDERFEED_URL}/rss.xml`,
    '',
    '## Data & News Sources',
    '- BTC Markets & Derivatives: Binance Vision, OKX, Coinbase, Deribit, Hyperliquid, dYdX, Mempool.space.',
    '- On-Chain & Flows: BGeometrics Open CDN UTXO (Coin Metrics Community: internal reconciliation only), Bitbo/Farside US Spot Bitcoin ETFs, DefiLlama Stablecoins.',
    '- Macro & Official: FRED (WALCL, WTREGEN, RRPONTSYD, M2SL, Chicago Fed NFCI, VIX; ICE BofA HY OAS internal-only), Federal Reserve, U.S. SEC.',
    '- Catalyst News Wire: CoinDesk, The Block, Cointelegraph, Bitcoin Magazine, Decrypt, plus ThunderFeed global macro/geopolitics bridge.',
    '',
  ].join('\n');
}

function escapeXml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function renderBtcRssXml(items: InstitutionalNewsItem[]): string {
  const rows = items.slice(0, 30).map((n) => {
    const pubDate = Number.isFinite(n.timeMs) ? new Date(n.timeMs).toUTCString() : new Date().toUTCString();
    const title = n.titleVi || n.title;
    const desc = `${n.descriptionVi || n.description || title} [${n.category} · ${n.sources.join(', ')}]`;
    return [
      '    <item>',
      `      <title>${escapeXml(title)}</title>`,
      `      <link>${escapeXml(n.link)}</link>`,
      `      <guid isPermaLink="false">${escapeXml(n.id)}</guid>`,
      `      <pubDate>${escapeXml(pubDate)}</pubDate>`,
      `      <category>${escapeXml(n.category)}</category>`,
      `      <description>${escapeXml(desc)}</description>`,
      '    </item>',
    ].join('\n');
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    '  <channel>',
    '    <title>BTC Macro Terminal — Bitcoin &amp; Macro Catalyst Wire</title>',
    `    <link>${escapeXml(BTC_FRONTEND_URL)}</link>`,
    '    <description>Multi-source Bitcoin, US Spot ETF, Fed/SEC &amp; ThunderFeed global macro catalyst stream.</description>',
    '    <language>vi</language>',
    `    <lastBuildDate>${escapeXml(new Date().toUTCString())}</lastBuildDate>`,
    ...rows,
    '  </channel>',
    '</rss>',
  ].join('\n');
}

export async function handlePublicSnapshotEndpoint(
  env: Env,
  corsHeaders: Record<string, string>,
  options?: { slim?: boolean }
): Promise<Response> {
  const payload: Record<string, any> = await buildPublicSnapshotData(env);
  if (options?.slim) {
    const slimMacro =
      payload.macro_fred && typeof payload.macro_fred === 'object'
        ? (() => {
            const copy = { ...payload.macro_fred };
            delete copy.vixHistory90D;
            delete copy.netLiquidityHistory52W;
            delete copy.m2History24M;
            delete copy.sofrHistory30D;
            return copy;
          })()
        : null;
    payload.macro_fred = slimMacro;
    delete payload.news_catalysts;
  }
  return new Response(JSON.stringify(payload), {
    headers: {
      ...corsHeaders,
      'Cache-Control': 'no-store, max-age=0',
    },
  });
}

export async function handleBtcBriefEndpoint(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>
): Promise<Response> {
  const url = new URL(request.url);
  const format = (url.searchParams.get('format') || 'json').toLowerCase();
  const payload = await buildPublicSnapshotData(env);
  if (format === 'markdown' || format === 'md') {
    return new Response(renderBtcBriefMarkdown(payload), {
      headers: {
        ...corsHeaders,
        'Content-Type': 'text/markdown; charset=utf-8',
        'Cache-Control': 'no-store, max-age=0',
      },
    });
  }
  return new Response(JSON.stringify(payload), {
    headers: {
      ...corsHeaders,
      'Cache-Control': 'no-store, max-age=0',
    },
  });
}

export async function handleMcpJsonRpcRequest(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>
): Promise<Response> {
  if (request.method === 'GET') {
    return new Response(
      JSON.stringify({
        protocolVersion: '2024-11-05',
        serverInfo: {
          name: 'btc-quant-analytics-mcp',
          version: '6.2.0',
          readOnly: true,
        },
        capabilities: { tools: { listChanged: false } },
        tools: MCP_READONLY_TOOLS,
        snapshotEndpoint: '/api/v1/public/snapshot',
        briefEndpoint: '/api/v1/brief',
        companionThunderFeedMcp: `${COMPANION_THUNDERFEED_URL}/api/v1/mcp`,
      }),
      { headers: { ...corsHeaders, 'Cache-Control': 'public, max-age=60' } }
    );
  }

  let body: { id?: unknown; method?: string; params?: { name?: string; arguments?: Record<string, unknown> } } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error: invalid JSON' },
      }),
      { status: 400, headers: corsHeaders }
    );
  }

  const rpcId = body.id ?? null;
  const method = body.method;

  if (method === 'initialize') {
    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          protocolVersion: '2024-11-05',
          serverInfo: { name: 'btc-quant-analytics-mcp', version: '6.2.0' },
          capabilities: { tools: { listChanged: false } },
        },
      }),
      { headers: corsHeaders }
    );
  }

  if (method === 'tools/list') {
    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        id: rpcId,
        result: { tools: MCP_READONLY_TOOLS },
      }),
      { headers: corsHeaders }
    );
  }

  if (method === 'tools/call') {
    const toolName = body.params?.name;
    const args = body.params?.arguments ?? {};
    let toolResult: unknown = null;

    if (toolName === 'get_btc_live_snapshot') {
      const term = await readD1EdgeCache<any>(env.DB, 'terminal_state_v4').catch(() => null);
      toolResult = term?.data ?? { status: 'cache_warming' };
    } else if (toolName === 'get_derivatives_risk') {
      const deriv = await readD1EdgeCache<any>(env.DB, 'derivatives_inst_live_v9').catch(() => null);
      toolResult = deriv?.data ?? { status: 'cache_warming' };
    } else if (toolName === 'get_onchain_etf_flows') {
      const [etf, cointime, macro] = await Promise.all([
        readD1EdgeCache<any>(env.DB, 'etf_flows_live_v4').catch(() => null),
        readD1EdgeCache<any>(env.DB, 'cointime_utxo_v3').catch(() => null),
        readD1EdgeCache<any>(env.DB, 'macro_live_v9').catch(() => null),
      ]);
      toolResult = {
        etf: etf?.data ?? null,
        cointime: cointime?.data ?? null,
        macro: macro?.data?.fred ?? null,
      };
    } else if (toolName === 'get_sha256_proof_bundle') {
      const [gateEvents, ledgerCount] = await Promise.all([
        readStrategyGateEvents(env.DB, 20).catch(() => []),
        env.DB
          ? env.DB.prepare('SELECT COUNT(*) as cnt FROM forecast_ledger')
              .first<{ cnt: number }>()
              .catch(() => ({ cnt: 0 }))
          : Promise.resolve({ cnt: 0 }),
      ]);
      toolResult = {
        forecast_ledger_count: ledgerCount?.cnt ?? 0,
        strategy_gate_events: gateEvents,
      };
    } else if (toolName === 'get_btc_news_catalysts') {
      const cached = await readD1EdgeCache<InstitutionalNewsItem[]>(env.DB, NEWS_CACHE_KEY).catch(() => null);
      const fakeUrl = new URL('https://btc-macro-edge-worker.internal/api/news');
      if (typeof args.category === 'string') fakeUrl.searchParams.set('category', args.category);
      if (typeof args.limit === 'number') fakeUrl.searchParams.set('limit', String(args.limit));
      const items = Array.isArray(cached?.data) ? filterNewsItems(cached.data, fakeUrl) : [];
      toolResult = { count: items.length, items };
    } else if (toolName === 'get_macro_news_bridge') {
      const bridge = await readD1EdgeCache<any>(env.DB, THUNDERFEED_BRIDGE_CACHE_KEY).catch(() => null);
      toolResult = bridge?.data ?? { status: 'bridge_warming', source: COMPANION_THUNDERFEED_URL };
    } else if (toolName === 'get_full_ecosystem_brief') {
      toolResult = await buildPublicSnapshotData(env);
    } else {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32602, message: `Unknown tool: ${String(toolName)}` },
        }),
        { status: 400, headers: corsHeaders }
      );
    }

    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          content: [{ type: 'text', text: JSON.stringify(toolResult) }],
        },
      }),
      { headers: corsHeaders }
    );
  }

  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      id: rpcId,
      error: { code: -32601, message: `Method not found: ${String(method)}` },
    }),
    { status: 404, headers: corsHeaders }
  );
}
