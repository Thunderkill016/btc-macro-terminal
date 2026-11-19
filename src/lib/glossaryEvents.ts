/**
 * ==============================================================================
 * Lightweight Glossary Event Bus & Label-to-Metric Resolver (v4.4)
 * ==============================================================================
 * Zero-dependency helper so `MetricKpiCard` and `WorkspaceShell` can open the
 * lazy-loaded `MetricGlossaryDrawer` without pulling `metricGlossary.ts` into
 * the critical initial `/` JS bundle.
 */

export const OPEN_GLOSSARY_EVENT = 'btc-quant:open-glossary';

export interface OpenGlossaryEventDetail {
  metricId?: string;
}

export function openMetricGlossary(metricId?: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<OpenGlossaryEventDetail>(OPEN_GLOSSARY_EVENT, {
      detail: { metricId },
    })
  );
}

const LABEL_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/điểm định giá|điểm cơ hội|contrarian|valuation score|confluence/i, 'contrarian_score'],
  [/kế hoạch 3 tầng|3-tier|execution plan|tầng mua/i, 'three_tier_plan'],
  [/composite\s*q|xu hướng\s*q\(t\)|q\(t\)/i, 'composite_q'],
  [/200w\s*ma|200\s*tuần|hỗ trợ lịch sử 200w/i, 'wma200'],
  [/true market mean|aviv/i, 'aviv'],
  [/mvrv/i, 'mvrv'],
  [/\bsth\b|short-term holder|người mới mua/i, 'sth_cost_basis'],
  [/ahr999/i, 'mod_ahr999'],
  [/puell/i, 'puell'],
  [/mayer/i, 'mayer'],
  [/power law/i, 'power_law'],
  [/funding/i, 'funding_rate'],
  [/open interest|\boi\b/i, 'open_interest'],
  [/\bvrp\b|variance risk/i, 'vrp'],
  [/\bdvol\b|implied vol/i, 'dvol'],
  [/skew|25d|put.?call/i, 'skew_25d'],
  [/magnet|thanh lý|liquidation/i, 'liq_magnet'],
  [/\batr\b|atr\s*14|wilder/i, 'atr14'],
  [/hash ribbon|hashrate/i, 'hash_ribbons'],
  [/fed net liq|walcl|thanh khoản ròng/i, 'fed_netliq'],
  [/\bm2\b|cung tiền/i, 'us_m2'],
  [/\betf\b/i, 'etf_flow'],
  [/stablecoin/i, 'stablecoin'],
  [/hy\s*oas|credit spread|tín dụng/i, 'hy_oas'],
  [/\bvix\b/i, 'vix'],
  [/\bcvar\b|\bvar\b|expected shortfall|rủi ro đuôi/i, 'var_cvar'],
  [/\bbss\b|brier|walk-forward/i, 'bss'],
  [/conformal|\baci\b|độ phủ/i, 'conformal'],
  [/\bxirr\b/i, 'xirr'],
  [/capitulation|cổng đầu hàng/i, 'capitulation_gate'],
  [/sha-?256|merkle|opentimestamps|sổ cái|webcrypto/i, 'merkle_ots'],
];

export function inferGlossaryIdFromLabel(label: string): string | null {
  if (!label) return null;
  for (const [pattern, id] of LABEL_PATTERNS) {
    if (pattern.test(label)) return id;
  }
  return null;
}
