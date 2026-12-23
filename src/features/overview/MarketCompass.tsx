import type { CanonicalSnapshot } from '../../domain/quant/canonicalSnapshot';
import { auditLines } from '../../domain/quant/phase2Audit';
import { counterRatios, lensValue, marketStance, overviewLenses, utcStamp } from './spotBitcoinBrief';

type Props = { snapshot:CanonicalSnapshot|null; now:number; vi:boolean };
const levels = ['Risk-Off','Defensive','Neutral','Constructive','Risk-On'];

export function MarketCompass({snapshot,now,vi}:Props) {
  const {leading,standalone,nupl} = overviewLenses(snapshot);
  const stance = marketStance(snapshot,now,vi);
  const describe = (reading: typeof nupl) => {
    const o = reading.observation;
    return o ? (o.clock==='received' ? (vi?'Nhận ':'Received ') : 'as-of ')+utcStamp(o.asOf)+
      (o.delayed?(vi?' · Trễ':' · Delayed'):'') : (vi?'Thiếu dữ liệu':'Unavailable');
  };
  return <section aria-labelledby="compass-title" className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <h1 id="compass-title" className="text-lg font-extrabold">{vi?'Tổng quan & Hành động':'Overview & Action'}</h1>
      <span className="text-xs text-[var(--text-secondary)]">
        {stance ? 'as-of '+utcStamp(stance.asOf) : vi?'Chưa xác nhận trạng thái':'Market stance unavailable'}
      </span>
    </div>
    <ol aria-label={vi?'Thang trạng thái thị trường':'Market stance scale'} className="mt-3 grid grid-cols-5 gap-1">
      {levels.map((label,i) => <li key={label} aria-current={i===stance?.index?'true':undefined}
        className={'rounded px-1 py-2 text-center text-[10px] font-semibold break-words '+
          (i===stance?.index?'bg-blue-700 text-white':'bg-[var(--bg-elevated)] text-[var(--text-secondary)]')}>{label}</li>)}
    </ol>
    <div className="mt-4 grid gap-3 lg:grid-cols-[4fr_3fr]">
      {([[vi?'Trụ dẫn dắt':'Leading Lenses',leading],[vi?'Trụ độc lập':'Standalone Lenses',standalone]] as const)
      .map(([name,rows])=><section key={name} aria-label={name} className="min-w-0">
        <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-[var(--text-secondary)]">{name}</h2>
        <dl className={'grid grid-cols-2 gap-1.5 '+(rows.length===4?'sm:grid-cols-4':'sm:grid-cols-3')}>
          {rows.map(([title,reading])=><div key={title} className="min-w-0 rounded-lg bg-[var(--bg-elevated)] p-2">
            <dt className="text-xs font-semibold">{title}</dt>
            <dd className="my-1 break-words text-sm font-bold tabular-nums">{lensValue(reading)}</dd>
            <dd className="text-xs text-[var(--text-secondary)]">{reading.series}</dd>
            <dd className="break-words text-[11px] text-[var(--text-secondary)]">{describe(reading)}</dd>
          </div>)}
        </dl>
      </section>)}
    </div>
    {nupl.observation && <p className="mt-2 text-xs text-[var(--text-secondary)]">
      NUPL {vi?'tham khảo':'reference'} · {lensValue(nupl)} · {describe(nupl)}
    </p>}
  </section>;
}

export function OverviewEvidence({snapshot,now,vi}:Props) {
  const lines = auditLines(vi);
  return <section data-testid="model-reliability" className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] p-4">
    <h2 className="text-sm font-bold">{vi?'Độ tin cậy mô hình':'Model reliability'}</h2>
    <p className="mt-2 text-sm">{lines[4]}</p>
    <p className="mt-1 text-xs text-[var(--text-secondary)]">{lines[1]} · {lines[2]}</p>
    <p className="mt-1 text-xs text-[var(--text-secondary)]">
      {vi?'Đường cơ sở lịch sử 30D. Shadow Mode chỉ ghi log.' : 'Historical 30D baseline. Shadow Mode logs only.'}
      {' · '}<a className="underline" href="/status">{vi?'Phương pháp và số mẫu':'Methods and counts'}</a>
    </p>
  </section>;
}

export function OverviewRatios({snapshot,now,vi}:Props) {
  return <dl className="mt-1 grid gap-2 sm:grid-cols-2">
      {counterRatios(snapshot,now,vi).map(r=><div key={r.key} className="rounded-lg bg-[var(--bg-elevated)] p-2">
        <dt className="text-xs">{r.label}</dt>
        <dd className="text-lg font-bold tabular-nums">{r.value}</dd>
        <dd className="text-xs text-[var(--text-secondary)]">{r.asOf ??
          (vi?'Cần hai mốc có ngày và cùng đơn vị.':'Requires two dated values in the same unit.')}</dd>
      </div>)}
    </dl>;
}
