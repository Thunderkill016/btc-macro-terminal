import { useEffect, useRef } from 'react';
import { useCanonicalSnapshot } from '../../lib/useCanonicalSnapshot';
import { isStale, LEVEL_KEYS, formatReference } from '../../domain/quant/canonicalSnapshot';
import { useObservationClock } from './SourceSummary';

const names = { dca200d:'DCA 200D', ma200w:'MA 200W', realized:'Realized Price', tmm:'TMM' };
export { formatReference as usdLevel };

export function useReferenceLabel(key:typeof LEVEL_KEYS[number] | 'sth',vi:boolean) {
  const s = useCanonicalSnapshot();
  const p = key === 'sth' ? s?.sth : s?.levels[key];
  const now = useObservationClock();
  if (!p) return vi ? 'Thiếu dữ liệu' : 'Missing';
  return [formatReference(p), p.estimated && (vi ? 'Ước tính' : 'Estimated'),p.source,
    'as-of '+p.asOf.slice(0,10)+' UTC',isStale(p,key,now) && (vi ? 'Trễ' : 'Delayed')].filter(Boolean).join(' · ');
}

export function CanonicalLevels({vi}:{vi:boolean}) {
  const s = useCanonicalSnapshot();
  const now = useObservationClock();
  if (!s) return null;
  return <div data-testid="canonical-levels" data-snapshot={s.id}
    className="grid grid-cols-2 lg:grid-cols-4 gap-2 rounded-xl border border-[var(--border-card)] p-3 text-xs leading-relaxed">
    {LEVEL_KEYS.map(key => {
      const p = s.levels[key];
      return <div key={key} className="min-w-0">
        <span className="text-[var(--text-secondary)]">{names[key]}</span>
        <strong className="block text-sm tabular-nums" data-level={key}>{formatReference(p)}</strong>
        {p ? <div className="text-[11px] text-[var(--text-secondary)] break-words">
          {p.estimated && (vi ? 'Ước tính · ' : 'Estimated · ')}{p.source}
          <div>{key === 'dca200d' || key === 'ma200w' ? (vi ? 'Nhận · ' : 'Received · ') : ''}as-of {p.asOf.slice(0,16).replace('T',' ')} UTC{isStale(p,key,now) && <b className="text-amber-800 dark:text-amber-300">{vi ? ' · Trễ' : ' · Delayed'}</b>}
          {p.cached && (vi ? ' · Bản lưu' : ' · Cached')}</div>
        </div> : <span>{vi ? 'Thiếu dữ liệu' : 'Missing'}</span>}
      </div>;
    })}
    <div className="col-span-full text-[11px] text-[var(--text-secondary)]">
      {vi ? 'DCA và MA dùng giá nến tại lúc nhận, có thể gồm nến đang hình thành. Số trong ngoặc là số nến.'
          : 'DCA and MA use prices at receipt and may include a forming candle. Counts in parentheses.'}
    </div>
    <div className="col-span-full text-[11px] text-[var(--text-secondary)]" data-testid="snapshot-sth">
      STH · {formatReference(s.sth)} {s.sth ? <>· {s.sth.source} · as-of {s.sth.asOf.slice(0,10)} UTC
        {isStale(s.sth,'sth',now) && <b className="text-amber-800 dark:text-amber-300">{vi ? ' · Trễ' : ' · Delayed'}</b>}
        {vi ? ' · Tham khảo' : ' · Reference'}</> : vi ? '· Thiếu dữ liệu' : '· Missing'}
    </div>
  </div>;
}

// Keep a browser-local observation of the actual label. Never transmit holdings or UI data.
export function DisplayedGate({route, value}:{route:'overview'|'quant';value:number|null}) {
  const s = useCanonicalSnapshot();
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const node = ref.current;
    const key = 'btc.gate.' + route;
    try {
      if (!s || !node || value == null || !Number.isFinite(value)) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key,JSON.stringify({ id:s.id, text:node.textContent, at:Date.now() }));
    } catch { /* No session storage means no verification. */ }
  },[route,value,s]);
  return <span ref={ref} data-testid={'rendered-gate-'+route} data-snapshot={s?.id}>
    {value != null && Number.isFinite(value) ? value.toFixed(2)+'×' : '—'}
  </span>;
}
