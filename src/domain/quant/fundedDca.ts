/** Spot research simulation. A decision sealed on day t can first trade at the
 * next day's observed price. Both accounts receive the same USD contribution.
 * Never borrow. Cash is carried without interest and BTC is marked, not sold. */
export interface Seal {
  date_utc: string;
  timestamp_utc?: string;
  spot_price: number;
  confluence_score: number;
  quantiles_30d_json?: string | null;
  events_json?: string | null;
}

export const isMultiplier = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1.85;

export function sealedMultiplier(row: Seal): number | null {
  try {
    const m: unknown = JSON.parse(row.events_json ?? 'null')?.appliedMultiplier;
    return isMultiplier(m) ? m : null;
  } catch {
    return null;
  }
}

const cents = (n: number) => Number(n.toFixed(2));

export function fundedDca(rows: readonly Seal[], markUsd: number, feeBps = 10, slippageBps = 5) {
  if (
    !Number.isFinite(markUsd) ||
    markUsd <= 0 ||
    [feeBps, slippageBps].some((n) => !Number.isFinite(n) || n < 0 || n >= 10_000)
  )
    return null;
  const contribution = 100;
  const units = (cash: number, price: number) =>
    (cash * (1 - feeBps / 10_000)) / (price * (1 + slippageBps / 10_000));
  const ordered = [...rows].sort((a, b) => a.date_utc.localeCompare(b.date_utc));
  let baseBtc = 0,
    gateBtc = 0,
    cash = 0,
    count = 0;
  let first = '',
    last = '';
  for (let i = 1; i < ordered.length; i++) {
    const a = ordered[i - 1],
      b = ordered[i];
    if (a.date_utc === b.date_utc) return null;
    const mult = sealedMultiplier(a);
    const seal = Date.parse(a.timestamp_utc ?? '');
    const fill = Date.parse(b.timestamp_utc ?? '');
    if (
      mult == null ||
      !(seal < fill) ||
      new Date(seal).toISOString().slice(0, 10) !== a.date_utc ||
      new Date(fill).toISOString().slice(0, 10) !== b.date_utc ||
      Date.parse(b.date_utc) - Date.parse(a.date_utc) !== 86_400_000 ||
      !Number.isFinite(b.spot_price) ||
      b.spot_price <= 0
    )
      continue;
    first ||= b.date_utc;
    last = b.date_utc;
    count++;
    cash += contribution;
    const spend = Math.min(cash, cents(mult * contribution));
    cash -= spend;
    gateBtc += units(spend, b.spot_price);
    baseBtc += units(contribution, b.spot_price);
  }
  if (!count) return null;
  const capital = count * contribution;
  const equal = baseBtc * markUsd,
    gated = gateBtc * markUsd + cash;
  return {
    basis: 'sealed_gate_next_utc_day' as const,
    first_fill: first,
    last_fill: last,
    periods: count,
    skipped_pairs: ordered.length - 1 - count,
    contribution_usd: contribution,
    capital_usd_each: capital,
    fee_bps: feeBps,
    slippage_bps: slippageBps,
    mark_usd: markUsd,
    equal_nav_usd: cents(equal),
    gate_nav_usd: cents(gated),
    gate_cash_usd: cents(cash),
    equal_return_pct: cents(100 * (equal / capital - 1)),
    gate_return_pct: cents(100 * (gated / capital - 1)),
    difference_pp: cents((100 * (gated - equal)) / capital),
  };
}
export type FundedComparison = NonNullable<ReturnType<typeof fundedDca>>;
