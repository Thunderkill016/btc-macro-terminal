// Research only. Each leading lens has at most one primary observation.
// References and standalone context are never supplied to the production Gate.
export type LensInput = { value?: number | null; at?: string | null; source?: string | null; delayed?: boolean; received?: boolean };
export type LensInputs = Partial<Record<'macro'|'flows'|'mvrv'|'nupl'|'activity'|'cycle'|'derivatives'|'vietnam',LensInput>>;

export function separateLenses(inputs: LensInputs, cutoff: number) {
  function metric(key: keyof LensInputs, series: string, unit: string) {
    const item = inputs[key], date = item?.at;
    if (!item || !item.source || !date || !Number.isFinite(Date.parse(date)) ||
        Date.parse(date) > cutoff || new Date(date).toISOString().slice(0,10) !== date.slice(0,10) ||
        typeof item.value !== 'number' || !Number.isFinite(item.value)) return {series,unit,observation:null};
    return {series, unit, observation:{value:item.value, asOf:date, source:item.source,
      clock:item.received ? 'received' : 'observed', delayed:item.delayed ?? null}};
  }
  return {
    leading: {
      macro: metric('macro','Fed net liquidity','USD T'),
      capitalFlows: metric('flows','ETF 7D','USD M'),
      investorBehaviour: {primary:metric('mvrv','MVRV','ratio'), referenceOnly:metric('nupl','NUPL','ratio')},
      onChainActivity: metric('activity','Active addresses','addresses/day'),
    },
    standalone: {
      cyclePosition: metric('cycle','Confluence','points/100'),
      derivatives: metric('derivatives','DVOL','%'),
      vietnamCrossAsset: metric('vietnam','Vietnam FX','VND'),
    },
  };
}
