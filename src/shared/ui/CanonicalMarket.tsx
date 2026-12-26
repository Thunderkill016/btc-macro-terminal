import { useCanonicalSnapshot } from '../../lib/useCanonicalSnapshot';
import { DEFAULT_MAX_AGE_MS } from '../../domain/quant/dataContractGuards';

export function CanonicalMarket() {
  const market = useCanonicalSnapshot()?.market;
  if (!market) return null;
  const stamp = (at:string|null,cached=false) => {
    const age = Date.now()-Date.parse(at ?? '');
    return !Number.isFinite(age) || age<0 ? '—' :
      at+' '+(cached || age>DEFAULT_MAX_AGE_MS.oi_aggregated ? '· stale' : '');
  };
  const {oiUsd,premiumPct,reference,venues}=market;
  return <div className="break-words text-xs leading-relaxed text-[var(--text-secondary)]">
    <p>OI · {oiUsd == null ? '—' : '$'+(oiUsd/1e9).toFixed(2)+'B'} · {venues.join(', ') || '—'} · {stamp(market.oiAt)}</p>
    <p>Coinbase Premium · ticker / {reference ?? '—'} · {premiumPct == null ? '—' :
      (premiumPct>0?'+':'')+premiumPct.toFixed(4)+'%'} · {stamp(market.premiumAt,market.cached)}</p>
  </div>;
}
