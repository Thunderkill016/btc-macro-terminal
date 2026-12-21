import React, { useEffect, useId, useState } from 'react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { useLiveV3Allocation } from '../../lib/useLiveV3Allocation';
import { formatUSD, formatVND, formatSats } from '../../lib/formatters';
import { VIETNAM_FINANCIAL_BENCHMARKS } from '../../data/historicalSeed';
import { Zap, X, ArrowRight, CheckCircle2, Cpu } from 'lucide-react';

interface DynamicDcaModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const DynamicDcaModal: React.FC<DynamicDcaModalProps> = ({ isOpen, onClose }) => {
  const ticker = useTerminalStore((s) => s.ticker);
  const quantMaster = useTerminalStore((s) => s.quantMaster);
  const userBaseBudget = useTerminalStore((s) => s.userBaseBudget);
  const setUserBaseBudget = useTerminalStore((s) => s.setUserBaseBudget);
  const quantMempoolFees = useTerminalStore((s) => s.quantMempoolFees);
  const executeSpotDca = useTerminalStore((s) => s.executeSpotDca);
  const locale = useTerminalStore((s) => s.locale);
  const currency = useTerminalStore((s) => s.currency);
  const titleId = useId();
  const p2pRate = ticker.p2pUsdtVndRate || VIETNAM_FINANCIAL_BENCHMARKS.p2pUsdtVndRate;

  const isVi = locale === 'vi';
  const { v3Allocation } = useLiveV3Allocation();
  const currentPrice = ticker.price || 75925;
  const multiplier = v3Allocation.valuationMultiplier;
  const multiplierLabel = `${multiplier.toFixed(2)}x`;
  const masterScore = quantMaster?.masterScore ?? 74.5;

  const [customBudget, setCustomBudget] = useState<number>(userBaseBudget);
  const [isSuccess, setIsSuccess] = useState<boolean>(false);

  useEffect(() => {
    setCustomBudget(userBaseBudget);
  }, [userBaseBudget, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const effectiveBudget = customBudget > 0 ? customBudget : userBaseBudget;
  const totalOrderUsd = Math.round(effectiveBudget * (multiplier > 0 ? multiplier : 1.0));
  const satsToAcquire = Math.round((totalOrderUsd / currentPrice) * 100_000_000);
  const btcAmount = totalOrderUsd / currentPrice;

  // Mempool withdrawal fee calculation (approx 140 vBytes for standard SegWit UTXO)
  const feeSatVb = quantMempoolFees?.halfHourFee || 6;
  const estFeeSats = feeSatVb * 140;
  const estFeeUsd = (estFeeSats / 100_000_000) * currentPrice;

  const handleConfirm = () => {
    if (customBudget !== userBaseBudget && customBudget > 0) {
      setUserBaseBudget(customBudget);
    }
    executeSpotDca(totalOrderUsd, currentPrice);
    setIsSuccess(true);
    setTimeout(() => {
      setIsSuccess(false);
      onClose();
    }, 1800);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-fadeIn"
    >
      <div
        className="relative w-full max-w-lg bg-[var(--bg-surface)] rounded-3xl shadow-2xl border border-[var(--border-card)] overflow-hidden text-[var(--text-primary)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className="flex items-center justify-between px-6 py-5 border-b border-[var(--border-card)] bg-[var(--bg-elevated)]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-[#7C3AED] to-[#A78BFA] text-white flex items-center justify-center shadow-md">
              <Zap className="w-5 h-5 text-amber-300" aria-hidden="true" />
            </div>
            <div>
              <h2 id={titleId} className="text-base font-extrabold tracking-tight text-[var(--text-primary)]">
                {isVi ? 'Kích Hoạt Lệnh Tích Sản Dynamic DCA' : 'Execute Dynamic Spot DCA'}
              </h2>
              <p className="text-[11px] text-[var(--text-muted)] font-medium">
                {isVi ? 'Định lượng quy mô tự động theo chu kỳ' : 'Cycle-weighted order sizing & execution'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isVi ? 'Đóng hộp thoại DCA' : 'Close DCA dialog'}
            className="w-8 h-8 rounded-full bg-[var(--bg-subtle)] hover:opacity-80 flex items-center justify-center text-[var(--text-secondary)] transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-5">
          {isSuccess ? (
            <div className="py-8 text-center space-y-3 animate-fadeIn">
              <div className="w-16 h-16 rounded-full bg-emerald-500/15 text-emerald-500 border border-emerald-500/30 flex items-center justify-center mx-auto shadow-sm">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <h3 className="text-lg font-extrabold text-[var(--text-primary)]">
                {isVi ? 'Đã Ghi Nhận Lệnh Thành Công!' : 'DCA Order Successfully Logged!'}
              </h3>
              <p className="text-xs text-[var(--text-muted)] max-w-xs mx-auto">
                {isVi
                  ? `Đã tích lũy +${btcAmount.toFixed(6)} BTC (~${formatSats(btcAmount)}) vào danh mục cục bộ.`
                  : `Accumulated +${btcAmount.toFixed(6)} BTC (~${formatSats(btcAmount)}) into local portfolio.`}
              </p>
            </div>
          ) : (
            <>
              {/* Quant Cycle Intelligence Snapshot */}
              <div className="bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[var(--text-secondary)]">
                    {isVi ? 'Giá Spot BTC Hiện Tại' : 'Current BTC Spot'}
                  </span>
                  <span className="font-mono font-extrabold text-[var(--text-primary)] text-sm">
                    {formatUSD(currentPrice)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[var(--text-secondary)]">
                    {isVi ? 'Điểm Cơ Hội Chu Kỳ' : 'Cycle Confluence Score'}
                  </span>
                  <span className="font-mono font-bold text-emerald-600 dark:text-emerald-300 bg-emerald-500/12 px-2 py-0.5 rounded border border-emerald-500/25">
                    {masterScore.toFixed(2)} / 100
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[var(--text-secondary)]">
                    {isVi ? 'Hệ Số DCA Đề Xuất' : 'Dynamic DCA Multiplier'}
                  </span>
                  <span className="font-mono font-extrabold text-[var(--brand-accent)] bg-purple-500/12 px-2 py-0.5 rounded">
                    {multiplierLabel} {isVi ? 'Ngân Sách Gốc' : 'Base Budget'}
                  </span>
                </div>
              </div>

              {/* Order Sizing Configuration */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-[var(--text-secondary)]">
                    {isVi ? 'Ngân Sách DCA Cơ Sở ($):' : 'User Base DCA Budget ($):'}
                  </label>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {isVi ? 'Mặc định $500 (Nhấp sửa đổi)' : 'Default $500 (Click to adjust)'}
                  </span>
                </div>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] font-bold">$</span>
                  <input
                    type="number"
                    min="10"
                    max="1000000"
                    value={customBudget}
                    onChange={(e) => setCustomBudget(parseFloat(e.target.value) || 0)}
                    className="w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] focus:border-[var(--brand-accent)] rounded-xl py-2.5 pl-8 pr-4 text-sm font-mono font-bold text-[var(--text-primary)] outline-none shadow-sm transition-colors"
                  />
                </div>
              </div>

              {/* Calculated Execution Order Summary */}
              <div className="bg-[#111827] dark:bg-[#0B0F19] border border-slate-800 text-white rounded-2xl p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>{isVi ? 'Tổng Khối Lượng Lệnh Thực Thi' : 'Net Order Value'}</span>
                  <span className="text-amber-400 font-bold">{multiplierLabel} Multiplier</span>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    <span className="text-2xl font-black font-mono tracking-tight text-white">
                      {currency === 'VND' ? formatVND(Math.round(totalOrderUsd * p2pRate)) : formatUSD(totalOrderUsd)}
                    </span>
                    <span className="block text-[11px] font-mono text-slate-400">
                      {currency === 'VND'
                        ? `≈ ${formatUSD(totalOrderUsd)}`
                        : `≈ ${formatVND(Math.round(totalOrderUsd * p2pRate))}`}
                    </span>
                  </div>
                  <span className="font-mono text-emerald-400 font-bold text-xs">
                    +{btcAmount.toFixed(6)} BTC
                  </span>
                </div>
                <div className="pt-2 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-400">
                  <span>{isVi ? 'Ước tính số Satoshis' : 'Estimated Satoshis'}</span>
                  <span className="font-mono text-slate-200 font-semibold">{formatSats(btcAmount)}</span>
                </div>
              </div>

              {/* Network Mempool Sniper Status */}
              <div className="flex items-center justify-between p-3 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-xl text-xs">
                <div className="flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-emerald-500" aria-hidden="true" />
                  <div>
                    <div className="font-bold text-[var(--text-primary)] text-[11px]">
                      {isVi ? 'Phí Rút Ví Lạnh (Mempool Sniper)' : 'Cold Storage Fee (Mempool Sniper)'}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      {isVi ? 'Ước tính phí mạng UTXO hiện tại' : 'Live UTXO network fee estimate'}
                    </div>
                  </div>
                </div>
                <div className="text-right font-mono">
                  <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                    {feeSatVb} sat/vB
                  </span>
                  <div className="text-[10px] text-[var(--text-muted)]">
                    ~${estFeeUsd.toFixed(2)}
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 py-3 px-4 rounded-full border border-[var(--border-subtle)] text-[var(--text-secondary)] text-xs font-semibold hover:bg-[var(--bg-elevated)] transition-colors"
                >
                  {isVi ? 'Hủy Bỏ' : 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={handleConfirm}
                  className="flex-1 py-3 px-4 rounded-full bg-[#7C3AED] hover:bg-purple-700 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-md transition-all"
                >
                  <span>{isVi ? 'Xác Nhận Tích Sản' : 'Confirm Purchase'}</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

