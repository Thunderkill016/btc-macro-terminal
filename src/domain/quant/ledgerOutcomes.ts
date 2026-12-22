import { fundedDca, isMultiplier, sealedMultiplier, type Seal } from './fundedDca';
export type { Seal } from './fundedDca';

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
  band_80_eligible_count: number;
  hit_80_band_count: number;
  hit_80_band_pct: number | null;
  bullish_calls_count: number;
  bullish_positive_30d_pct: number | null;
  avg_return_30d_pct: number | null;
  oldest_matured_date: string | null;
  newest_matured_date: string | null;
  funded_comparison: ReturnType<typeof fundedDca>;
  dca_benchmark: DcaBenchmarkResult | null;
}

function isoWeekKey(dateIso: string): string {
  const dt = new Date(`${dateIso.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(dt.getTime())) return dateIso.slice(0, 7);
  const day = (dt.getUTCDay() + 6) % 7;
  dt.setUTCDate(dt.getUTCDate() - day + 3);
  const firstThu = new Date(Date.UTC(dt.getUTCFullYear(), 0, 4));
  const week =
    1 +
    Math.round(((dt.getTime() - firstThu.getTime()) / 86_400_000 - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7);
  return `${dt.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export function scoreMaturedForecastLedger30d(
  rows: readonly Seal[],
  currentSpotUsd?: number | null,
  gateEvents?: ReadonlyArray<{ date_utc?: string; timestamp_utc?: string; applied_multiplier: number }>
): RealizedLedger30dOutcomes {
  const sorted = [...(rows ?? [])]
    .filter(
      (r) =>
        typeof r.date_utc === 'string' &&
        Number.isFinite(Date.parse(r.date_utc)) &&
        Number.isFinite(Number(r.spot_price)) &&
        Number(r.spot_price) > 0
    )
    .sort((a, b) => a.date_utc.localeCompare(b.date_utc));

  if (sorted.length < 2) {
    return {
      matured_30d_count: 0,
      weekly_matured_count: 0,
      band_80_eligible_count: 0,
      hit_80_band_count: 0,
      funded_comparison: null,
      hit_80_band_pct: null,
      bullish_calls_count: 0,
      bullish_positive_30d_pct: null,
      avg_return_30d_pct: null,
      oldest_matured_date: null,
      newest_matured_date: null,
      dca_benchmark: null,
    };
  }
  const parsedTs = sorted.map((r) => Date.parse(`${r.date_utc}T00:00:00Z`));
  let matured = 0;
  const maturedWeeks = new Set<string>();
  let hit80 = 0;
  let withBand = 0;
  let bullishCalls = 0;
  let bullishWins = 0;
  let sumRet = 0;
  let oldest: string | null = null;
  let newest: string | null = null;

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
  // Historical cost-basis diagnostic only. A later intraday gate must
  // never be paired with an earlier price. Use midnight for undated quotes.
  const history = (gateEvents ?? [])
    .filter((g) => isMultiplier(g.applied_multiplier))
    .map((g) => ({
      at: Date.parse(g.timestamp_utc ?? g.date_utc + 'T23:59:59.999Z'),
      mult: g.applied_multiplier,
    }))
    .filter((g) => Number.isFinite(g.at))
    .sort((a, b) => a.at - b.at);
  let cursor = 0;
  const observedGate = (r: Seal) => {
    const asOf = Date.parse(r.timestamp_utc ?? r.date_utc + 'T00:00:00Z');
    if (!Number.isFinite(asOf)) return null;
    while (cursor < history.length && history[cursor].at <= asOf) cursor++;
    return sealedMultiplier(r) ?? (cursor ? history[cursor - 1].mult : null);
  };

  for (let i = 0; i < sorted.length; i++) {
    const spot0 = Number(sorted[i].spot_price);
    const score0 = Number(sorted[i].confluence_score);
    const mult0 = score0 >= 80 ? 1.85 : score0 >= 65 ? 1.25 : score0 >= 45 ? 1.0 : score0 >= 25 ? 0.5 : 0.0;
    eqInvested += 100;
    eqBtc += 100 / spot0;
    if (mult0 > 0) {
      const alloc = 100 * mult0;
      scInvested += alloc;
      scBtc += alloc / spot0;
    }
    const gMult = observedGate(sorted[i]);
    if (gMult != null) {
      gateCoveredDays++;
      gateEqInvested += 100;
      gateEqBtc += 100 / spot0;
      const gAlloc = 100 * gMult;
      gateInvested += gAlloc;
      gateBtc += gAlloc / spot0;
    }

    const t0 = parsedTs[i];
    if (!Number.isFinite(t0)) continue;
    const targetMs = t0 + 30 * 86_400_000;
    let bestIdx = -1;
    let bestDiff = Infinity;
    for (let j = i + 1; j < sorted.length; j++) {
      // Strictly require at least 30 full calendar days elapsed (never score 28–29D early!)
      const diff = parsedTs[j] - targetMs;
      if (diff > 3 * 86_400_000) break;
      if (diff >= 0 && diff <= 3 * 86_400_000 && diff < bestDiff) {
        bestDiff = diff;
        bestIdx = j;
      }
    }
    if (bestIdx < 0) continue;

    const spot30 = Number(sorted[bestIdx].spot_price);
    const retPct = ((spot30 - spot0) / spot0) * 100;
    matured++;
    maturedWeeks.add(isoWeekKey(sorted[i].date_utc));
    sumRet += retPct;
    if (!oldest) oldest = sorted[i].date_utc;
    newest = sorted[i].date_utc;

    if (score0 >= 65) {
      bullishCalls++;
      if (spot30 > spot0) bullishWins++;
    }

    if (sorted[i].quantiles_30d_json) {
      try {
        const q = JSON.parse(String(sorted[i].quantiles_30d_json));
        const p10 = Number(q?.p10 ?? q?.P10);
        const p90 = Number(q?.p90 ?? q?.P90);
        if (Number.isFinite(p10) && Number.isFinite(p90) && p10 > 0 && p90 > p10) {
          withBand++;
          if (spot30 >= p10 && spot30 <= p90) hit80++;
        }
      } catch {
        // Ignore malformed quantiles JSON
      }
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
    // Compatibility field only. Comparing entry prices ignores idle cash.
    const gateAlpha = gatePnl != null && gateEqPnl != null ? gatePnl - gateEqPnl : null;
    const gateAvgMult =
      hasGateDca && gateEqInvested > 0 ? Number((gateInvested / gateEqInvested).toFixed(2)) : null;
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
          ? `Giá vốn, chưa tính tiền mặt và chi phí. Hard Gate DCA (cùng ${gateCoveredDays} ngày có log, TB ${gateAvgMult}×): ${gatePnl!.toFixed(2)}% vs Equal-DCA cùng cửa sổ ${gateEqPnl!.toFixed(2)}% (chênh ${gateAlphaRounded >= 0 ? '+' : ''}${gateAlphaRounded.toFixed(2)}%).`
          : alpha >= 0
            ? `Raw Score-DCA (chưa áp Hard Gate, TB ${avgMult}× so với DCA đều 1×) tạm chênh +${alpha.toFixed(2)}% trên ${sorted.length} phiên — không đo trực tiếp quy tắc Hard Gate hiện tại (0.8×–1.25×).`
            : `Raw Score-DCA (chưa áp Hard Gate, TB ${avgMult}×) đang KÉM Equal-DCA ${alpha.toFixed(2)}% trên ${sorted.length} phiên ledger thật.`,
    };
  }

  return {
    matured_30d_count: matured,
    weekly_matured_count: maturedWeeks.size,
    band_80_eligible_count: withBand,
    hit_80_band_count: hit80,
    funded_comparison: fundedDca(sorted, refSpot),
    hit_80_band_pct: withBand > 0 ? Number(((hit80 / withBand) * 100).toFixed(1)) : null,
    bullish_calls_count: bullishCalls,
    bullish_positive_30d_pct:
      bullishCalls > 0 ? Number(((bullishWins / bullishCalls) * 100).toFixed(1)) : null,
    avg_return_30d_pct: matured > 0 ? Number((sumRet / matured).toFixed(2)) : null,
    oldest_matured_date: oldest,
    newest_matured_date: newest,
    dca_benchmark: dcaBenchmark,
  };
}

export function comparisonText(result: RealizedLedger30dOutcomes): string {
  const c = result.funded_comparison;
  if (!c) return 'Chưa đủ cặp ngày liên tiếp có hệ số đã ghi nhận để so sánh cùng vốn.';
  return `Mô phỏng ${c.periods} kỳ, ${c.capital_usd_each} USD mỗi bên. DCA đều ${c.equal_return_pct}%, theo giới hạn ${c.gate_return_pct}% (gồm ${c.gate_cash_usd} USD tiền dư). Chênh ${c.difference_pp} điểm %. Giá ngày kế tiếp, phí ${c.fee_bps} bps và trượt giá ${c.slippage_bps} bps.`;
}
