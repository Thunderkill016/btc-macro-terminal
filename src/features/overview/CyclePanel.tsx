import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import { Activity, ArrowUpRight, ChevronRight, Database, Gauge } from 'lucide-react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { openOverviewSourcesPanel, type OverviewSources } from './OverviewSnapshot';
import { valuationStatus, type EdgeValuation } from './edgeValuation';
import { closedCycleTrend, valuationBand, DAY } from './cycleSignals';

const CycleAuditDialog = lazy(() =>
  import('./CycleAuditDialog').then((m) => ({ default: m.CycleAuditDialog }))
);

const zones = {
  deep: ['Chiết khấu sâu', 'Deep discount'],
  discount: ['Chiết khấu', 'Discount'],
  neutral: ['Trung tính', 'Neutral'],
  hot: ['Định giá cao', 'Elevated'],
};
const moves = {
  reclaim: ['Vừa vượt MA200', 'Reclaimed MA200'],
  above: ['Giữ trên MA200', 'Above MA200'],
  lost: ['Vừa mất MA200', 'Lost MA200'],
  below: ['Dưới MA200', 'Below MA200'],
};
const signed = (n: number) => (n > 0 ? '+' : '') + n.toFixed(1) + '%';
const focus = 'rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500';

export function CyclePanel({ vi, sources, score, fromModel, valuation }: {
  vi: boolean; sources: OverviewSources; score: number | null; fromModel: boolean;
  valuation: EdgeValuation | null;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [auditMounted, setAuditMounted] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const candles = useTerminalStore(s => s.candles);
  const openAudit = () => {
    setAuditMounted(true);
    setAuditOpen(true);
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  };
  const closeAudit = () => {
    setAuditOpen(false);
    // Native dialogs normally restore focus. A queued close event can arrive
    // after the user has already moved on to another control.
    if (document.activeElement === document.body || dialog.current?.contains(document.activeElement)) {
      triggerRef.current?.focus();
    }
  };
  const today = Math.floor(sources.now / DAY);
  const trend = useMemo(() => closedCycleTrend(candles, Date.now()), [candles, today]);
  const band = valuationBand(score);
  const language = vi ? 0 : 1;
  const passed = sources.rows.filter(row => row[2]).map(row => row[0].split(' · ')[0]);
  const snapshot = !fromModel && valuation && valuationStatus(valuation, sources.now);
  const stamp = !fromModel && valuation ? new Date(valuation.at).toISOString().slice(0, 16).replace('T', ' ') : null;
  const reading = trend.measure;
  const origin = fromModel
    ? vi ? 'Mô hình trên máy · Có đầu vào ước tính' : 'Local model · Includes approximations'
    : stamp ? 'Edge · ' + stamp + ' UTC' : '';
  const state = snapshot === 'stale' ? vi ? ' · Cũ' : ' · Stale'
    : snapshot === 'unknown' ? vi ? ' · Thiếu nguồn giá' : ' · Quote source missing' : '';

  return (
    <section aria-label={vi ? 'Đọc chu kỳ Bitcoin' : 'Bitcoin cycle'} data-testid="overview-cycle"
      className="text-xs text-[var(--text-secondary)] leading-relaxed">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-bold text-[var(--text-primary)] text-sm">{vi ? 'Chu kỳ Bitcoin' : 'Bitcoin cycle'}</h2>
        <button ref={triggerRef} type="button" onClick={openAudit} data-testid="cycle-open-audit"
          className={focus + ' inline-flex items-center gap-1 text-[#1D4ED8] dark:text-blue-300 font-semibold hover:underline min-h-8'}>
          {vi ? 'Xem kiểm định' : 'View evidence'}<ArrowUpRight size={14} aria-hidden />
        </button>
      </div>
      <div className="pt-2 pb-3" data-testid="cycle-valuation">
        <div className="flex items-center justify-between gap-x-2 flex-wrap">
          <span className="flex items-center gap-1.5 font-semibold">
            <Gauge size={15} aria-hidden />{vi ? 'Định giá chu kỳ' : 'Cycle valuation'}
          </span>
          <span className="font-semibold text-[var(--text-primary)]">{band ? zones[band][language] : '—'}</span>
        </div>
        {band && score != null ? (
          <>
            <div className="flex items-center gap-3 my-1.5">
              <strong data-testid="overview-valuation-score-badge" className="text-[26px] leading-tight font-bold tabular-nums text-[var(--text-primary)]">
                {score}<small className="text-sm text-[var(--text-secondary)] font-medium">/100</small>
              </strong>
              <div className="flex-1 min-w-0" aria-hidden="true">
                <div className="relative flex gap-0.5 h-2 rounded-full bg-[var(--bg-elevated)]">
                  <span className="flex-[2] rounded-l-full bg-rose-400/80" />
                  <span className="flex-1 bg-amber-400/80" />
                  <span className="flex-1 bg-sky-500/80" />
                  <span className="flex-1 rounded-r-full bg-emerald-500/90" />
                  <span className="absolute -top-1 h-4 w-1.5 rounded-full bg-[var(--text-primary)] ring-2 ring-[var(--bg-surface)]"
                    style={{ left: 'calc(' + score + '% - 3px)' }} />
                </div>
                <div className="flex justify-between mt-1 text-[11px]">
                  <span>{vi ? 'Cao' : 'High'}</span><span>{vi ? 'Chiết khấu' : 'Discount'}</span>
                </div>
              </div>
            </div>
            <p>{origin}{state}</p>
            <p>{vi ? '6 trụ cột · Chưa kiểm chứng khả năng bắt đáy' : '6 pillars · Bottom timing unverified'}</p>
          </>
        ) : <p className="mt-1">{vi ? 'Chưa có điểm định giá' : 'Valuation unavailable'}</p>}
        {reading && <p>{vi ? 'Đóng cửa so với DCA 200 ngày' : 'Close vs 200-day geometric mean'} · {signed(reading.basisGap)}</p>}
      </div>
      <div className="border-y border-[var(--border-card)] py-3 space-y-1" data-testid="cycle-reversal">
        <div className="flex justify-between items-center gap-x-2 flex-wrap">
          <span className="flex items-center gap-1.5 font-semibold"><Activity size={15} aria-hidden />
            {vi ? 'Tín hiệu đảo chiều' : 'Reversal signal'}</span>
          <strong className="text-[var(--text-primary)]">{reading ? moves[reading.state][language]
            : vi ? 'Chưa xác nhận' : 'Unconfirmed'}</strong>
        </div>
        <p>{reading ? (vi ? 'Đóng cửa so với MA200' : 'Close vs MA200') + ' · ' + signed(reading.gapPct)
          : trend.stale ? vi ? 'Nến ngày đã cũ' : 'Stale daily candles'
          : vi ? 'Cần 201 nến ngày đã đóng từ cùng một nguồn.' : 'Requires 201 closed daily bars from one source.'}
          {trend.date && <> · {trend.date} UTC</>}</p>
        {trend.source && <p>{trend.source === 'Binance archive' && vi ? 'Kho nến Binance' : trend.source}{reading && (vi ? ' · Chỉ phản ánh giá' : ' · Price only')}</p>}
      </div>
      <button type="button" onClick={openOverviewSourcesPanel} data-testid="cycle-sources"
        className={focus + ' w-full text-left pt-3 hover:text-[var(--text-primary)]'}>
        <span className="flex justify-between items-center gap-2">
          <span className="flex items-center gap-1.5 font-semibold"><Database size={15} aria-hidden />
            {vi ? 'Độ tin cậy dữ liệu' : 'Data quality'}</span>
          <strong className="inline-flex items-center gap-1 text-[var(--text-primary)] tabular-nums">
            {passed.length}/{sources.rows.length} {vi ? 'nguồn' : 'feeds'}<ChevronRight size={14} aria-hidden />
          </strong>
        </span>
        <span className="block mt-1">
          {passed.length ? (vi ? 'Đã xác nhận' : 'Passing') + ' · ' + passed.join(', ')
            : vi ? 'Chưa xác nhận được nguồn nào' : 'No verified feeds yet'}
        </span>
      </button>
      {auditMounted && (
        <Suspense fallback={null}>
          <CycleAuditDialog vi={vi} dialog={dialog} autoOpen={auditOpen} onClose={closeAudit} />
        </Suspense>
      )}
    </section>
  );
}
