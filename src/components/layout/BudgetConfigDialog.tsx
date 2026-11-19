import React, { useEffect, useId, useRef, useState } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { useTickerStore } from '../../store/useTickerStore';
import { VIETNAM_FINANCIAL_BENCHMARKS } from '../../data/historicalSeed';

export const BudgetConfigDialog: React.FC = () => {
  const isOpen = useTerminalStore((s) => s.budgetModalOpen);
  const setIsOpen = useTerminalStore((s) => s.setBudgetModalOpen);
  const locale = useTerminalStore((s) => s.locale);
  const currency = useTerminalStore((s) => s.currency);
  const userBaseBudget = useTerminalStore((s) => s.userBaseBudget);
  const setUserBaseBudget = useTerminalStore((s) => s.setUserBaseBudget);
  const dcaFrequency = useTerminalStore((s) => s.dcaFrequency);
  const setDcaFrequency = useTerminalStore((s) => s.setDcaFrequency);
  const recalculateQuantState = useTerminalStore((s) => s.recalculateQuantState);
  const p2pUsdtVndRate =
    useTickerStore((s) => s.ticker.p2pUsdtVndRate) ||
    VIETNAM_FINANCIAL_BENCHMARKS.p2pUsdtVndRate;

  const [tempBudgetInput, setTempBudgetInput] = useState<number>(userBaseBudget);
  const [tempFrequency, setTempFrequency] = useState(dcaFrequency);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const inputId = useId();
  const isVi = locale === 'vi';

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      setTempBudgetInput(userBaseBudget);
      setTempFrequency(dcaFrequency);
      if (!dialog.open) {
        dialog.showModal();
      }
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen, userBaseBudget, dcaFrequency]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    const isOutside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close('backdrop');
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  const handleClose = () => {
    if (dialogRef.current) {
      dialogRef.current.returnValue = '';
      if (dialogRef.current.open) return;
    }
    if (useTerminalStore.getState().budgetModalOpen) {
      setIsOpen(false);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const nextBudget = tempBudgetInput > 0 ? Math.round(tempBudgetInput) : 500;
    setUserBaseBudget(nextBudget);
    setDcaFrequency(tempFrequency);
    recalculateQuantState();
    setIsOpen(false);
  };

  const vndPreview = Math.round(((tempBudgetInput || 0) * p2pUsdtVndRate) / 1000000);
  const perPeriodUsd =
    tempFrequency === 'daily'
      ? Math.round((tempBudgetInput || 0) / 30)
      : tempFrequency === 'weekly'
      ? Math.round((tempBudgetInput || 0) / 4.33)
      : Math.round(tempBudgetInput || 0);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={headingId}
      onClose={handleClose}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="m-auto w-full max-w-md rounded-2xl bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-card)] shadow-2xl p-6 space-y-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-violet-500/10 text-[var(--brand-accent)] flex items-center justify-center shrink-0">
            <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <h2 id={headingId} className="text-base font-extrabold text-[var(--text-primary)]">
              {isVi ? 'Ngân Sách DCA Hàng Tháng' : 'Monthly DCA Budget'}
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              {isVi
                ? 'Vốn nền dùng để tính tự động lệnh DCA & quỹ dự phòng'
                : 'Baseline capital for automated DCA pacing and dip reserve'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setIsOpen(false)}
          aria-label={isVi ? 'Đóng cấu hình ngân sách' : 'Close budget dialog'}
          className="min-w-9 min-h-9 rounded-lg border border-[var(--border-card)] text-[var(--text-muted)] hover:text-[var(--text-primary)] flex items-center justify-center cursor-pointer"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <form onSubmit={handleSave} className="space-y-4">
        <div className="space-y-1.5">
          <label
            htmlFor={inputId}
            className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)] block"
          >
            {isVi ? 'Số tiền vốn nền (USD / tháng)' : 'Base Monthly Allocation (USD)'}
          </label>
          <div className="flex items-center gap-2 bg-[var(--bg-elevated)] border border-[var(--border-card)] rounded-xl px-4 py-2.5 focus-within:border-[var(--brand-accent)]">
            <span className="text-base font-bold text-[var(--text-muted)]">$</span>
            <input
              ref={inputRef}
              id={inputId}
              type="number"
              min="50"
              step="50"
              value={tempBudgetInput || ''}
              onChange={(e) => setTempBudgetInput(Math.max(0, Number(e.target.value)))}
              className="w-full bg-transparent text-xl font-black font-mono text-[var(--text-primary)] outline-none"
            />
          </div>
          <p className="text-[11px] font-mono text-[var(--text-muted)]">
            {currency === 'VND' || isVi
              ? `≈ ${vndPreview.toLocaleString('en-US')} Tr ₫ / tháng · Vốn mỗi kỳ (${
                  tempFrequency === 'daily' ? 'ngày' : tempFrequency === 'weekly' ? 'tuần' : 'tháng'
                }): $${perPeriodUsd.toLocaleString('en-US')}`
              : `Base tranche per ${tempFrequency}: $${perPeriodUsd.toLocaleString('en-US')}`}
          </p>
        </div>

        <fieldset className="space-y-1.5">
          <legend className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
            {isVi ? 'Tần suất giải ngân định kỳ (DCA Cadence)' : 'DCA Execution Frequency'}
          </legend>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'daily', vi: 'Mỗi ngày', en: 'Daily' },
                { id: 'weekly', vi: 'Mỗi tuần', en: 'Weekly' },
                { id: 'monthly', vi: 'Mỗi tháng', en: 'Monthly' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={tempFrequency === opt.id}
                onClick={() => setTempFrequency(opt.id)}
                className={`py-2 px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                  tempFrequency === opt.id
                    ? 'bg-[#2563EB] text-white border-[#2563EB]'
                    : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-card)] hover:text-[var(--text-primary)]'
                }`}
              >
                {isVi ? opt.vi : opt.en}
              </button>
            ))}
          </div>
        </fieldset>

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold text-[var(--text-secondary)] border border-[var(--border-card)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
          >
            {isVi ? 'Hủy' : 'Cancel'}
          </button>
          <button
            type="submit"
            className="min-h-[40px] px-5 py-2 rounded-xl text-xs font-bold text-white bg-violet-600 hover:bg-violet-700 transition-colors cursor-pointer shadow-xs"
          >
            {isVi ? 'Áp Dụng Ngân Sách' : 'Apply Budget'}
          </button>
        </div>
      </form>
    </dialog>
  );
};
