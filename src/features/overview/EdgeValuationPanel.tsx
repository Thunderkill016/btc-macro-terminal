import { isStale, formatReference } from '../../domain/quant/canonicalSnapshot';
import { useCanonicalSnapshot } from '../../lib/useCanonicalSnapshot';
import { useEffect, useState } from 'react';
import { readSsrBootstrapSnapshot } from '../../store/useTickerStore';
import { bootstrapValuation, publicValuation, valuationStatus, type EdgeValuation } from './edgeValuation';

// Read-only context for the screen. Never hydrate the order-sizing or live ticker stores.
export function useEdgeValuation() {
  const canonical = useCanonicalSnapshot();
  const [data, setData] = useState(() => bootstrapValuation(readSsrBootstrapSnapshot()));
  useEffect(() => {
    const controller = new AbortController();
    let busy = false;
    const refresh = async () => {
      if (busy || document.hidden) return;
      busy = true;
      const timeout = AbortSignal.timeout(12_000);
      try {
        const res = await fetch('/api/v1/public/snapshot', {
          signal: AbortSignal.any([controller.signal, timeout]),
          credentials: 'omit',
        });
        if (!res.ok) return;
        const next = publicValuation(await res.json());
        if (!controller.signal.aborted && next) {
          setData((previous) => (previous && previous.at >= next.at ? previous : next));
        }
      } catch {
        // Keep the dated snapshot. Its age is recalculated as the page stays open.
      } finally {
        busy = false;
      }
    };
    const initial = bootstrapValuation(readSsrBootstrapSnapshot());
    if (!initial || initial.score == null || valuationStatus(initial, Date.now()) !== 'snapshot') {
      void refresh();
    }
    const timer = window.setInterval(refresh, 300_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  if (!canonical || !data) return data;
  return { ...data, mvrv:canonical.lenses?.leading.investorBehaviour.primary.observation?.value ?? null, realized:canonical.levels.realized?.value ?? null,
    sthDate:canonical.sth?.asOf.slice(0,10) ?? null,
    sthSource:canonical.sth?.cached ? 'd1_cached_cointime' : canonical.sth ? 'bgeometrics_cointime_cdn' : null,
    sthStale:!canonical.sth || isStale(canonical.sth,'sth',Date.now()),
    realizedDate:canonical.levels.realized?.asOf.slice(0,10) ?? null,
    weekly:canonical.levels.ma200w?.value ?? null };
}

const dollars = (n: number) => '$' + n.toLocaleString('en-US', { maximumFractionDigits: 2 });

export function EdgeValuationPanel({ data, vi, now }: { data: EdgeValuation; vi: boolean; now: number }) {
  const reference = useCanonicalSnapshot();
  const state = valuationStatus(data, now);
  const time = new Date(data.at).toISOString().slice(0, 19).replace('T', ' ');
  const rows = [
    [
      'MVRV',
      data.mvrv == null ? null : data.mvrv.toFixed(2) + '×',
      vi ? 'Giá so với giá vốn toàn mạng.' : 'Spot relative to realized price.',
    ],
    [
      vi ? 'Giá vốn toàn mạng' : 'Realized price',
      data.realized && dollars(data.realized),
      data.realizedDate
        ? 'UTXO · ' + data.realizedDate
        : vi ? 'Chưa rõ ngày nguồn.' : 'Source date unavailable.',
    ],
    [
      vi ? 'Mốc 200 tuần' : '200-week reference',
      data.weekly && (reference ? formatReference(reference.levels.ma200w) : dollars(data.weekly)),
      vi ? 'MA 200W ước tính · Edge.' : 'Estimated MA 200W · Edge.',
    ],
    [
      'Power Law',
      data.powerLaw && dollars(data.powerLaw),
      vi ? 'Định giá theo tuổi mạng lưới.' : 'Modeled from network age.',
    ],
  ].filter(([, value]) => value != null);

  const gap = data.realized && !(reference?.levels.realized && isStale(reference.levels.realized,'realized',now)) ? (data.price / data.realized - 1) * 100 : null;
  const compared =
    gap == null
      ? null
      : Math.abs(gap) < 0.05
      ? vi ? 'Giá tham chiếu xấp xỉ giá vốn toàn mạng.' : 'Reference price is close to realized price.'
      : vi
      ? `Giá tham chiếu ${gap < 0 ? 'thấp hơn' : 'cao hơn'} giá vốn toàn mạng ${Math.abs(gap).toFixed(1)}%.`
      : `Reference price is ${Math.abs(gap).toFixed(1)}% ${gap < 0 ? 'below' : 'above'} realized price.`;

  return (
    <div data-testid="overview-edge-valuation" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <strong className="text-sm font-bold text-[var(--text-primary)]">
          {vi ? 'Định giá dài hạn (Edge Snapshot)' : 'Long-term valuation (Edge Snapshot)'}
        </strong>
        <span className="text-xs font-mono text-[var(--text-secondary)] tabular-nums">
          {dollars(data.price)} · {time.slice(11)} UTC
          {state === 'stale' && (vi ? ' · Bản lưu cũ' : ' · Stale snapshot')}
          {state === 'unknown' && (vi ? ' · Chưa rõ nguồn' : ' · Source unknown')}
        </span>
      </div>

      {rows.length > 0 && (
        <dl className="grid grid-cols-2 gap-2.5">
          {rows.map(([name, value, description]) => (
            <div
              key={name}
              className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] px-3.5 py-2.5 min-w-0"
            >
              <dt className="text-xs font-semibold text-[var(--text-secondary)]">{name}</dt>
              <dd className="mt-0.5 text-lg sm:text-xl font-extrabold font-mono tabular-nums text-[var(--text-primary)]">
                {value}
              </dd>
              <p className="mt-0.5 text-[11px] text-[var(--text-secondary)] leading-snug">{description}</p>
            </div>
          ))}
        </dl>
      )}

      {compared && (
        <p className="text-xs sm:text-[13px] text-[var(--text-secondary)] leading-relaxed" data-testid="valuation-comparison">
          {compared}
        </p>
      )}

      <details className="text-xs leading-relaxed text-[var(--text-secondary)]">
        <summary className="cursor-pointer font-semibold text-[#2563EB] dark:text-blue-400">
          {vi ? 'Nguồn và trọng số điểm' : 'Sources and score weights'}
        </summary>
        <p className="mt-2">
          Edge ({data.venues.join(', ') || 'snapshot'}) · {time} UTC · {dollars(data.price)}.{' '}
          {vi
            ? 'Trọng số điểm chu kỳ: AHR999 25%, mốc giá vốn 20%, AVIV & MVRV 15%, thợ đào 15%, chu kỳ 15%, tâm lý & M2 10%.'
            : 'Cycle score weights: AHR999 25%, cost basis 20%, AVIV & MVRV 15%, miner stress 15%, timing 15%, sentiment & M2 10%.'}
        </p>
      </details>
    </div>
  );
}
