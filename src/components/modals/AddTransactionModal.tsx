import React, { useState, useEffect, useId, useRef } from 'react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { formatUSD, formatVND } from '../../lib/formatters';
import { useUnifiedMetrics } from '../../lib/metricsSelector';
import {
  resolveSsotVndRate,
  convertUsdToVndSsot,
} from '../../domain/quant/portfolioMacroViewModel';
import {
  X,
  Plus,
  Edit3,
  Calendar,
  DollarSign,
  Coins,
  CheckCircle2,
  HardDrive,
} from 'lucide-react';

export const AddTransactionModal: React.FC = () => {
  const isOpen = useTerminalStore((s) => s.addTransactionModalOpen);
  const setIsOpen = useTerminalStore((s) => s.setAddTransactionModalOpen);
  const editingTx = useTerminalStore((s) => s.editingTransaction);
  const addTransaction = useTerminalStore((s) => s.addTransaction);
  const editTransaction = useTerminalStore((s) => s.editTransaction);
  const locale = useTerminalStore((s) => s.locale);
  const metrics = useUnifiedMetrics();

  const isVi = locale === 'vi';
  const livePrice = metrics.livePrice;
  const p2pRate = resolveSsotVndRate(metrics.p2pRate);

  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [amountBtc, setAmountBtc] = useState('');
  const [amountUsd, setAmountUsd] = useState('');
  const [priceUsd, setPriceUsd] = useState(livePrice.toString());
  const [storageLocation, setStorageLocation] = useState<
    'binance_spot' | 'binance_earn' | 'cold_wallet'
  >('binance_spot');
  const [feeUsd, setFeeUsd] = useState('');
  const [notes, setNotes] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{
    btc?: string;
    price?: string;
  }>({});

  const btcInputRef = useRef<HTMLInputElement | null>(null);
  const priceInputRef = useRef<HTMLInputElement | null>(null);

  const titleId = useId();
  const dateId = useId();
  const priceId = useId();
  const btcId = useId();
  const usdId = useId();
  const feeId = useId();
  const notesId = useId();
  const errorSummaryId = useId();

  useEffect(() => {
    if (editingTx) {
      setDate(editingTx.date);
      setAmountBtc(editingTx.amountBtc.toString());
      setPriceUsd(editingTx.priceUsd.toString());
      setAmountUsd((editingTx.amountBtc * editingTx.priceUsd).toFixed(2));
      setFeeUsd(editingTx.feeUsd.toString());
      setNotes(editingTx.notes || '');
      setStorageLocation((editingTx.storageLocation as any) || 'binance_spot');
    } else {
      setDate(new Date().toISOString().split('T')[0]);
      setAmountBtc('');
      setAmountUsd('');
      setPriceUsd(livePrice ? Math.round(livePrice).toString() : '75925');
      setFeeUsd('');
      setNotes('');
      setStorageLocation('binance_spot');
    }
    setFieldErrors({});
  }, [editingTx, isOpen, livePrice]);

  useEffect(() => {
    if (!isOpen) return;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = 'unset';
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, setIsOpen]);

  if (!isOpen) return null;

  const validateBtc = (val: string): string | undefined => {
    const num = parseFloat(val);
    if (!Number.isFinite(num) || num <= 0) {
      return isVi ? 'Vui lòng nhập số lượng BTC lớn hơn 0.' : 'Enter a valid BTC amount (> 0).';
    }
    return undefined;
  };

  const validatePrice = (val: string): string | undefined => {
    const num = parseFloat(val);
    if (!Number.isFinite(num) || num <= 0) {
      return isVi ? 'Vui lòng nhập giá khớp USD lớn hơn 0.' : 'Enter a valid USD price (> 0).';
    }
    return undefined;
  };

  const handleBtcChange = (val: string) => {
    setAmountBtc(val);
    if (fieldErrors.btc && !validateBtc(val)) {
      setFieldErrors((prev) => ({ ...prev, btc: undefined }));
    }
    const btc = parseFloat(val);
    const pr = parseFloat(priceUsd) || livePrice;
    if (!isNaN(btc) && btc > 0 && pr > 0) {
      setAmountUsd((btc * pr).toFixed(2));
    } else {
      setAmountUsd('');
    }
  };

  const handleUsdChange = (val: string) => {
    setAmountUsd(val);
    const usd = parseFloat(val);
    const pr = parseFloat(priceUsd) || livePrice;
    if (!isNaN(usd) && usd > 0 && pr > 0) {
      const nextBtc = (usd / pr).toFixed(6);
      setAmountBtc(nextBtc);
      if (fieldErrors.btc) {
        setFieldErrors((prev) => ({ ...prev, btc: undefined }));
      }
    } else {
      setAmountBtc('');
    }
  };

  const handlePriceChange = (val: string) => {
    setPriceUsd(val);
    if (fieldErrors.price && !validatePrice(val)) {
      setFieldErrors((prev) => ({ ...prev, price: undefined }));
    }
    const pr = parseFloat(val);
    const btc = parseFloat(amountBtc);
    if (!isNaN(pr) && pr > 0 && !isNaN(btc) && btc > 0) {
      setAmountUsd((btc * pr).toFixed(2));
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const btcErr = validateBtc(amountBtc);
    const priceErr = validatePrice(priceUsd);
    if (btcErr || priceErr) {
      setFieldErrors({ btc: btcErr, price: priceErr });
      if (priceErr) {
        priceInputRef.current?.focus();
      } else if (btcErr) {
        btcInputRef.current?.focus();
      }
      return;
    }

    const btc = parseFloat(amountBtc);
    const pr = parseFloat(priceUsd);
    const calculatedFee = feeUsd
      ? parseFloat(feeUsd)
      : Math.round(btc * pr * 0.001 * 100) / 100;

    if (editingTx) {
      editTransaction(editingTx.id, {
        date,
        type: 'BUY',
        amountBtc: btc,
        priceUsd: pr,
        feeUsd: calculatedFee,
        storageLocation,
        notes: notes || (isVi ? 'Mua Spot Thủ Công' : 'Manual Spot Buy'),
      });
    } else {
      addTransaction({
        date,
        type: 'BUY',
        amountBtc: btc,
        priceUsd: pr,
        feeUsd: calculatedFee,
        storageLocation,
        notes: notes || (isVi ? 'Mua Spot Thủ Công' : 'Manual Spot Buy'),
      });
    }
    setIsOpen(false);
  };

  const btcNum = parseFloat(amountBtc) || 0;
  const priceNum = parseFloat(priceUsd) || 0;
  const totalUsd = btcNum * priceNum;
  const totalVnd = convertUsdToVndSsot(totalUsd, p2pRate);

  const storageOptions: Array<{
    id: 'binance_spot' | 'binance_earn' | 'cold_wallet';
    title: string;
    subtitleVi: string;
    subtitleEn: string;
  }> = [
    {
      id: 'binance_spot',
      title: 'Binance Spot',
      subtitleVi: 'Ví giao ngay sàn',
      subtitleEn: 'Spot exchange',
    },
    {
      id: 'binance_earn',
      title: 'Binance Earn',
      subtitleVi: 'Lãi linh hoạt',
      subtitleEn: 'Simple Earn Flex',
    },
    {
      id: 'cold_wallet',
      title: isVi ? 'Ví lạnh (Cold)' : 'Cold Wallet',
      subtitleVi: 'Ledger / Trezor / Coldcard',
      subtitleEn: 'Hardware custody',
    },
  ];

  const errorMessage = fieldErrors.price || fieldErrors.btc;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) setIsOpen(false);
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-sm animate-fadeIn text-xs"
    >
      <div className="bg-[var(--bg-surface)] border border-[var(--border-card)] rounded-3xl max-w-lg w-full p-6 sm:p-7 shadow-2xl relative space-y-4">
        <button
          type="button"
          aria-label={isVi ? 'Đóng cửa sổ' : 'Close dialog'}
          onClick={() => setIsOpen(false)}
          className="absolute top-5 right-5 text-[var(--text-muted)] hover:text-[var(--text-primary)] p-2 rounded-xl hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
        >
          <X className="w-5 h-5" aria-hidden="true" />
        </button>

        {/* Header */}
        <div className="flex items-center gap-3 pr-8">
          <div className="w-10 h-10 rounded-2xl bg-purple-500/12 border border-purple-500/25 text-[#7C3AED] dark:text-[#C4B5FD] flex items-center justify-center font-bold shrink-0">
            {editingTx ? (
              <Edit3 className="w-5 h-5" aria-hidden="true" />
            ) : (
              <Plus className="w-5 h-5" aria-hidden="true" />
            )}
          </div>
          <div>
            <h2
              id={titleId}
              className="text-base font-bold text-[var(--text-primary)] tracking-tight"
            >
              {editingTx
                ? isVi
                  ? 'Chỉnh sửa lệnh mua Spot'
                  : 'Edit Spot Buy Order'
                : isVi
                ? 'Nhập lệnh mua Bitcoin thực tế'
                : 'Add Spot Buy Order'}
            </h2>
            <p className="text-xs text-[var(--text-muted)] font-medium mt-0.5">
              {isVi
                ? 'Ghi nhận vào sổ cái nội bộ 100% riêng tư trên trình duyệt'
                : 'Stored locally in your private browser ledger'}
            </p>
          </div>
        </div>

        {errorMessage && (
          <div
            id={errorSummaryId}
            role="alert"
            aria-live="polite"
            className="p-3 rounded-xl bg-rose-500/12 border border-rose-500/25 text-rose-700 dark:text-rose-300 text-xs font-medium"
          >
            {errorMessage}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate aria-labelledby={titleId} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Purchase Date */}
            <div className="space-y-1.5">
              <label
                htmlFor={dateId}
                className="text-[11px] text-[var(--text-secondary)] font-semibold flex items-center gap-1"
              >
                <Calendar className="w-3.5 h-3.5 text-[#7C3AED] dark:text-[#C4B5FD]" aria-hidden="true" />
                <span>{isVi ? 'Ngày mua' : 'Purchase date'} *</span>
              </label>
              <input
                id={dateId}
                name="date"
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full min-h-[44px] bg-[var(--bg-elevated)] border border-[var(--border-card)] rounded-xl px-3 py-2 text-[var(--text-primary)] text-sm font-mono focus:outline-none focus:border-[var(--brand-accent)]"
              />
            </div>

            {/* Execution Price USD */}
            <div className="space-y-1.5">
              <label
                htmlFor={priceId}
                className="text-[11px] text-[var(--text-secondary)] font-semibold flex items-center gap-1"
              >
                <DollarSign className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <span>{isVi ? 'Giá khớp BTC (USD)' : 'Execution price (USD)'} *</span>
              </label>
              <input
                ref={priceInputRef}
                id={priceId}
                name="priceUsd"
                type="text"
                inputMode="decimal"
                required
                aria-invalid={Boolean(fieldErrors.price)}
                aria-describedby={fieldErrors.price ? errorSummaryId : undefined}
                placeholder="75925"
                value={priceUsd}
                onChange={(e) => handlePriceChange(e.target.value)}
                onBlur={() => {
                  if (priceUsd.trim().length > 0) {
                    setFieldErrors((prev) => ({ ...prev, price: validatePrice(priceUsd) }));
                  }
                }}
                className="w-full min-h-[44px] bg-[var(--bg-elevated)] border border-[var(--border-card)] rounded-xl px-3 py-2 text-[var(--text-primary)] text-sm font-mono font-bold focus:outline-none focus:border-[var(--brand-accent)]"
              />
            </div>

            {/* BTC Amount */}
            <div className="space-y-1.5">
              <label
                htmlFor={btcId}
                className="text-[11px] text-[var(--text-secondary)] font-semibold flex items-center gap-1"
              >
                <Coins className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                <span>{isVi ? 'Số lượng BTC' : 'BTC amount'} *</span>
              </label>
              <input
                ref={btcInputRef}
                id={btcId}
                name="amountBtc"
                type="text"
                inputMode="decimal"
                required
                aria-invalid={Boolean(fieldErrors.btc)}
                aria-describedby={fieldErrors.btc ? errorSummaryId : undefined}
                placeholder="0.025"
                value={amountBtc}
                onChange={(e) => handleBtcChange(e.target.value)}
                onBlur={() => {
                  if (amountBtc.trim().length > 0) {
                    setFieldErrors((prev) => ({ ...prev, btc: validateBtc(amountBtc) }));
                  }
                }}
                className="w-full min-h-[44px] bg-[var(--bg-elevated)] border border-[var(--border-card)] rounded-xl px-3 py-2 text-[var(--text-primary)] text-sm font-mono font-bold focus:outline-none focus:border-[var(--brand-accent)]"
              />
            </div>

            {/* Or USD Paid */}
            <div className="space-y-1.5">
              <label
                htmlFor={usdId}
                className="text-[11px] text-[var(--text-secondary)] font-semibold flex items-center gap-1"
              >
                <DollarSign className="w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                <span>{isVi ? 'Hoặc tổng tiền (USD)' : 'Or total paid (USD)'}</span>
              </label>
              <input
                id={usdId}
                name="amountUsd"
                type="text"
                inputMode="decimal"
                placeholder="1898.12"
                value={amountUsd}
                onChange={(e) => handleUsdChange(e.target.value)}
                className="w-full min-h-[44px] bg-[var(--bg-elevated)] border border-[var(--border-card)] rounded-xl px-3 py-2 text-[var(--text-primary)] text-sm font-mono focus:outline-none focus:border-[var(--brand-accent)]"
              />
            </div>
          </div>

          {/* Semantic Storage Location Fieldset */}
          <fieldset className="space-y-1.5">
            <legend className="text-[11px] text-[var(--text-secondary)] font-semibold flex items-center gap-1 mb-1">
              <HardDrive className="w-3.5 h-3.5 text-[#7C3AED] dark:text-[#C4B5FD]" aria-hidden="true" />
              <span>{isVi ? 'Nơi lưu trữ BTC' : 'Storage custody location'}</span>
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {storageOptions.map((opt) => {
                const selected = storageLocation === opt.id;
                return (
                  <label
                    key={opt.id}
                    className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer flex items-start gap-2 min-h-[44px] ${
                      selected
                        ? 'bg-purple-500/12 border-[var(--brand-accent)] text-[#7C3AED] dark:text-[#C4B5FD]'
                        : 'bg-[var(--bg-elevated)] border-[var(--border-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="storageLocation"
                      value={opt.id}
                      checked={selected}
                      onChange={() => setStorageLocation(opt.id)}
                      className="mt-0.5 accent-[#7C3AED]"
                    />
                    <span>
                      <span className="font-bold text-[11px] block">{opt.title}</span>
                      <span className="text-[10px] opacity-80 block">
                        {isVi ? opt.subtitleVi : opt.subtitleEn}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Fee USD */}
            <div className="space-y-1.5">
              <label
                htmlFor={feeId}
                className="text-[11px] text-[var(--text-secondary)] font-semibold block"
              >
                {isVi ? 'Phí giao dịch (USD)' : 'Trading fee (USD)'}
              </label>
              <input
                id={feeId}
                name="feeUsd"
                type="text"
                inputMode="decimal"
                placeholder={totalUsd > 0 ? (totalUsd * 0.001).toFixed(2) : '0.1%'}
                value={feeUsd}
                onChange={(e) => setFeeUsd(e.target.value)}
                className="w-full min-h-[44px] bg-[var(--bg-elevated)] border border-[var(--border-card)] rounded-xl px-3 py-2 text-[var(--text-primary)] text-sm font-mono focus:outline-none focus:border-[var(--brand-accent)]"
              />
            </div>

            {/* Strategic Notes */}
            <div className="space-y-1.5">
              <label
                htmlFor={notesId}
                className="text-[11px] text-[var(--text-secondary)] font-semibold block"
              >
                {isVi ? 'Ghi chú chiến lược' : 'Strategic notes'}
              </label>
              <input
                id={notesId}
                name="notes"
                type="text"
                placeholder={isVi ? 'DCA hàng tuần' : 'Weekly DCA'}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full min-h-[44px] bg-[var(--bg-elevated)] border border-[var(--border-card)] rounded-xl px-3 py-2 text-[var(--text-primary)] text-sm focus:outline-none focus:border-[var(--brand-accent)]"
              />
            </div>
          </div>

          {totalUsd > 0 && (
            <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[var(--text-muted)]">
                {isVi ? 'Quy đổi vốn SSOT:' : 'SSOT capital value:'}
              </span>
              <span className="font-bold text-[var(--text-primary)] font-mono tabular-nums">
                {formatUSD(totalUsd)}{' '}
                <span className="text-emerald-700 dark:text-emerald-300 font-medium">
                  (≈ {formatVND(totalVnd)})
                </span>
              </span>
            </div>
          )}

          <div className="flex gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="py-3 px-4 min-h-[44px] rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] border border-[var(--border-card)] text-[var(--text-secondary)] font-bold text-xs transition-colors cursor-pointer"
            >
              {isVi ? 'Hủy' : 'Cancel'}
            </button>

            <button
              type="submit"
              data-testid="submit-transaction-btn"
              className="flex-1 py-3 px-4 min-h-[44px] rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white font-bold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              <span>
                {editingTx
                  ? isVi
                    ? 'Lưu thay đổi'
                    : 'Save Changes'
                  : isVi
                  ? 'Lưu lệnh mua vào sổ cái'
                  : 'Record Order to Ledger'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
