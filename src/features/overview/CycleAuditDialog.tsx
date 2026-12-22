import { useEffect, useState, type RefObject } from 'react';
import { X } from 'lucide-react';
import report from './cycleAudit.json';
import { RegimeEvidence } from './RegimeEvidence';

const pct = (v: number) => v.toFixed(1) + '%';
const skill = (v: number) => (v > 0 ? '+' : '') + v.toFixed(3);
const outline = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500';

export function CycleAuditDialog({
  vi,
  dialog,
  autoOpen = false,
  onClose,
}: {
  vi: boolean;
  dialog: RefObject<HTMLDialogElement>;
  autoOpen?: boolean;
  onClose?: () => void;
}) {
  const [derivatives, setDerivatives] = useState(false);
  const [selected, setSelected] = useState(0);
  useEffect(() => {
    const el = dialog.current;
    if (autoOpen && el && !el.open) {
      el.showModal();
    }
  }, [autoOpen, dialog]);
  const row = report.results[selected];
  const f = row.forecast;
  const metrics = [
    [vi ? 'Vượt lại MA200' : 'MA200 reclaim', row.reclaim],
    [vi ? 'Dưới DCA 200 ngày' : 'Below 200-day basis', row.discount],
    [vi ? 'Mọi ngày' : 'All days', row.all],
  ] as const;
  const models = [
    [vi ? 'Trạng thái MA200' : 'MA200 state', f.trendSkill],
    [vi ? 'Vị trí so với DCA 200 ngày' : '200-day basis', f.discountSkill],
    [vi ? 'Vị trí so với MA200 tuần' : '200-week average', f.weeklySkill],
  ] as const;
  return (
    <dialog ref={dialog} onClose={onClose} data-testid="cycle-audit" aria-labelledby="cycle-audit-title"
      className="m-auto w-[min(94vw,640px)] max-w-none max-h-[90dvh] overflow-y-auto rounded-2xl p-0 text-[var(--text-secondary)] bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-2xl text-xs leading-relaxed">
      <header className="sticky z-10 top-0 flex items-center justify-between gap-2 px-4 sm:px-6 py-3 bg-[var(--bg-surface)] border-b border-[var(--border-card)]">
        <h2 id="cycle-audit-title" className="text-base font-bold text-[var(--text-primary)]">
          {vi ? 'Kiểm định lịch sử' : 'Historical evaluation'}
        </h2>
        <button type="button" aria-label={vi ? 'Đóng kiểm định' : 'Close evaluation'} onClick={() => dialog.current?.close()}
          className={outline + ' rounded-lg p-2 hover:bg-[var(--bg-elevated)]'}><X size={18} aria-hidden /></button>
      </header>
      <div className="p-4 sm:p-6 space-y-4">
        <div role="group" aria-label={vi ? 'Chọn báo cáo' : 'Report'} className="grid grid-cols-2 gap-2">
          {[vi ? 'Tín hiệu giá' : 'Price signals', vi ? 'Mô hình C, D, E' : 'Models C, D, E'].map((label, i) => (
            <button type="button" key={label} aria-pressed={derivatives === Boolean(i)} onClick={() => setDerivatives(Boolean(i))}
              className={outline + ' min-h-10 font-semibold border-b-2 ' + (derivatives === Boolean(i)
                ? 'border-blue-500 text-blue-700 dark:text-blue-300' : 'border-transparent hover:underline')}>
              {label}
            </button>
          ))}
        </div>
        {derivatives ? <RegimeEvidence vi={vi} /> : <>
        <p className="border-l-2 border-amber-500 pl-3">
          <strong className="block text-[var(--text-primary)]">{vi ? 'Điểm 6 trụ cột chưa được kiểm chứng' : 'Six-pillar score unverified'}</strong>
          {vi ? 'Thiếu chuỗi điểm đã lưu trước kết quả và đầu vào gốc theo từng ngày. Bảng dưới chỉ kiểm tra hai tín hiệu từ nến ngày.'
            : 'We lack dated inputs and scores recorded before outcomes. Only two daily price signals are tested below.'}
        </p>
        <div role="group" aria-label={vi ? 'Kỳ đối soát' : 'Horizon'} className="grid grid-cols-4 gap-1 rounded-xl p-1 bg-[var(--bg-elevated)]">
          {report.results.map(({ h }, i) => (
            <button key={h} type="button" aria-pressed={selected === i} onClick={() => setSelected(i)}
              className={outline + ' rounded-lg min-h-9 px-1 font-semibold ' + (selected === i ? 'bg-blue-600 text-white shadow-sm' : 'hover:underline')}>
              {h}{vi ? ' ngày' : ' days'}
            </button>
          ))}
        </div>
        <div aria-live="polite" className="space-y-4" data-testid="cycle-audit-results">
          <section>
            <h3 className="font-bold text-sm text-[var(--text-primary)]">{vi ? 'Giá đóng cửa cao hơn sau ' + row.h + ' ngày' : 'Higher close after ' + row.h + ' days'}</h3>
            <p>{vi ? 'Ngày quan sát' : 'Origins'} · {row.first} – {row.last}</p>
            <dl className="mt-3 space-y-2.5">
              {metrics.map(([label, m]) => (
                <div key={label}>
                  <div className="flex justify-between gap-x-2 items-baseline flex-wrap">
                    <dt className="text-[var(--text-primary)] font-medium">{label}</dt>
                    <dd className="tabular-nums">{m.wins}/{m.n} · <strong className="text-[var(--text-primary)]">{pct(m.positivePct)}</strong></dd>
                  </div>
                  <div className="rounded-full h-1.5 bg-[var(--bg-elevated)] mt-1" aria-hidden>
                    <div className={'rounded-full h-full ' + (m === row.all ? 'bg-slate-400' : 'bg-blue-500')} style={{ width: m.positivePct + '%' }} />
                  </div>
                </div>
              ))}
            </dl>
            <p className="mt-3">{vi
              ? 'Sau khi vượt lại MA200, lợi suất trung vị ' + pct(row.reclaim.medianPct) + ', mức giảm từ đỉnh lớn nhất ' + pct(row.reclaim.worstDrawdownPct) + '. Chỉ có ' + row.reclaim.disjoint + ' cửa sổ không chồng lấn.'
              : 'After a reclaim, median return ' + pct(row.reclaim.medianPct) + ', worst drawdown ' + pct(row.reclaim.worstDrawdownPct) + '. Only ' + row.reclaim.disjoint + ' non-overlapping windows.'}</p>
          </section>
          <section className="border-t border-[var(--border-card)] pt-3">
            <h3 className="text-sm font-bold text-[var(--text-primary)]">{vi ? 'Dự báo ngoài mẫu · Walk-forward' : 'Out-of-sample walk-forward'}</h3>
            <p>{f.first} – {f.last} · {f.n} {vi ? 'dự báo' : 'predictions'} · {f.disjoint} {vi ? 'kỳ không chồng lấn' : 'non-overlapping'}</p>
            <dl className="my-2 space-y-1">
              {models.map(([name, value]) => (
                <div key={name} className="flex flex-wrap justify-between gap-x-2">
                  <dt>{name}</dt><dd className="tabular-nums text-[var(--text-primary)] font-semibold">BSS {skill(value)}</dd>
                </div>
              ))}
            </dl>
            <p>{vi ? 'BSS âm nghĩa là sai số Brier lớn hơn khi chỉ dùng tần suất tăng trong quá khứ. BSS không đo riêng độ hiệu chuẩn.'
              : 'Negative BSS means worse Brier loss than the historical up rate. BSS alone does not measure calibration.'}</p>
          </section>
          <details>
            <summary className={outline + ' cursor-pointer text-blue-700 dark:text-blue-300 font-semibold py-1'}>
              {vi ? 'Điểm định giá được tính thế nào?' : 'How is valuation scored?'}
            </summary>
            <p className="mt-2">{vi ? 'AHR999 25%, các mốc giá vốn 20%, AVIV và MVRV 15%, áp lực thợ đào 15%, thời gian từ đỉnh 15%, tâm lý và M2 10%. Điểm từ 40, 60 và 80 lần lượt thuộc vùng trung tính, chiết khấu và chiết khấu sâu.'
              : 'AHR999 25%, cost levels 20%, AVIV and MVRV 15%, miner stress 15%, time since peak 15%, sentiment and M2 10%. Neutral starts at 40, discount at 60 and deep discount at 80.'}</p>
            <p className="mt-2">{vi ? 'Giá và MVRV được dùng lại ở nhiều trụ. Edge ước tính áp lực thợ đào và dùng mốc đỉnh dự phòng 06/10/2025. Mô hình trên máy có thể tìm đỉnh từ nến. Số nguồn đạt kiểm tra chỉ tính các luồng trên Tổng quan.'
              : 'Several pillars reuse price and MVRV. Edge estimates miner stress and uses the 2025-10-06 fallback peak. The local model can infer a peak from candles. The feed count covers only Overview checks.'}</p>
          </details>
          <details>
            <summary className={outline + ' cursor-pointer text-blue-700 dark:text-blue-300 font-semibold py-1'}>
              {vi ? 'Công thức, chi phí và giới hạn' : 'Rules, costs and limitations'}
            </summary>
            <div className="space-y-2 mt-2">
              <p>{vi ? 'MA200 là trung bình cộng 200 giá đóng cửa. Vượt lại khi phiên trước đóng ở hoặc dưới MA200 và phiên này đóng trên MA200. DCA 200 ngày là trung bình nhân của 200 giá đóng cửa.'
                : 'A reclaim moves from at or below the 200-close arithmetic mean to above it. The DCA basis is the geometric mean of 200 closes.'}</p>
              <p>{vi ? 'Từng ngày, ước tính xác suất tăng từ các kỳ cùng trạng thái đã kết thúc trước đó. Cần ít nhất 365 kết quả chung. MA200 gồm vượt lên, ở trên, mất mốc, ở dưới. Hai mốc còn lại so theo hai phía. Các mô hình dùng chung ngày kiểm tra.'
                : 'Each day uses only previously completed outcomes, starting with 365 observations. MA200 states are reclaim, above, lost and below. Other rules have two states. Forecast dates are identical.'}</p>
              <p>Brier · {vi ? 'Tần suất gốc' : 'Base rate'} {f.baselineBrier.toFixed(4)} · MA200 {f.trendBrier.toFixed(4)} · DCA 200 {f.discountBrier.toFixed(4)}</p>
              <p>{vi ? 'Sau tín hiệu vượt lại, lợi suất trung bình mô phỏng mua một lần ' : 'After a reclaim, mean simulated lump-sum return '}
                {pct(row.reclaim.singleNetPct)} · {vi ? 'mua đều hằng ngày ' : 'daily purchases '}{pct(row.reclaim.dailyNetPct)}.
                {vi ? ' Cùng ngân sách, bắt đầu từ giá mở cửa ngày kế, bán cuối kỳ. Giả định phí 0,1% mỗi chiều, chưa tính trượt giá và lãi tiền chờ.'
                  : ' Same capital, next open to final close, 0.1% assumed per side. No slippage or cash yield.'}</p>
              <p>{vi ? 'Kho nến Binance BTC/USDT' : 'Binance BTC/USDT archive'} · {report.start} – {report.end} UTC.
                {vi ? ' Lợi suất và mức giảm dùng giá đóng cửa. Các kỳ chồng lấn, mẫu nhỏ. Dữ liệu lịch sử có thể đã được chỉnh sửa.'
                  : ' Close-based returns and drawdowns. Small overlapping samples. History may have been revised.'}</p>
            </div>
          </details>
        </div>
        </>}
      </div>
    </dialog>
  );
}
