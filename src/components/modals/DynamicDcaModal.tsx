import React, { useState } from 'react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { formatUSD, formatSats } from '../../lib/formatters';
import { Zap, X, Shield, ArrowRight, CheckCircle2, TrendingUp, Cpu } from 'lucide-react';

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

  const isVi = locale === 'vi';
  const currentPrice = ticker.price || 75925;
  const multiplier = quantMaster?.dcaMultiplier ?? 1.5;
  const multiplierLabel = quantMaster?.multiplierLabel ?? '1.5x';
  const masterScore = quantMaster?.masterScore ?? 74.5;

  const [customBudget, setCustomBudget] = useState<number>(userBaseBudget);
  const [isSuccess, setIsSuccess] = useState<boolean>(false);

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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fadeIn">
      <div
        className="relative w-full max-w-lg bg-white rounded-3xl shadow-2xl border border-[#EEF0F5] overflow-hidden text-[#111827]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className="flex items-center justify-between px-6 py-5 border-b border-[#EEF0F5] bg-gradient-to-r from-purple-50/50 to-white">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-[#7C3AED] to-[#A78BFA] text-white flex items-center justify-center shadow-md">
              <Zap className="w-5 h-5 text-amber-300" />
            </div>
            <div>
              <h2 className="text-base font-extrabold tracking-tight text-[#111827]">
                {isVi ? 'Kích Hoạt Lệnh Tích Sản Dynamic DCA' : 'Execute Dynamic Spot DCA'}
              </h2>
              <p className="text-[11px] text-gray-500 font-medium">
                {isVi ? 'Định lượng quy mô tự động theo chu kỳ' : 'Cycle-weighted order sizing & execution'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-500 hover:text-gray-900 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-5">
          {isSuccess ? (
            <div className="py-8 text-center space-y-3 animate-fadeIn">
              <div className="w-16 h-16 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center mx-auto shadow-sm">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <h3 className="text-lg font-extrabold text-gray-900">
                {isVi ? 'Đã Ghi Nhận Lệnh Thành Công!' : 'DCA Order Successfully Logged!'}
              </h3>
              <p className="text-xs text-gray-500 max-w-xs mx-auto">
                {isVi
                  ? `Đã tích lũy +${btcAmount.toFixed(6)} BTC (~${formatSats(btcAmount)}) vào danh mục cục bộ.`
                  : `Accumulated +${btcAmount.toFixed(6)} BTC (~${formatSats(btcAmount)}) into local portfolio.`}
              </p>
            </div>
          ) : (
            <>
              {/* Quant Cycle Intelligence Snapshot */}
              <div className="bg-purple-50/50 border border-purple-100 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-gray-600">
                    {isVi ? 'Giá Spot BTC Hiện Tại' : 'Current BTC Spot'}
                  </span>
                  <span className="font-mono font-extrabold text-gray-900 text-sm">
                    {formatUSD(currentPrice)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-gray-600">
                    {isVi ? 'Điểm Cơ Hội Chu Kỳ' : 'Cycle Confluence Score'}
                  </span>
                  <span className="font-mono font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                    {masterScore.toFixed(2)} / 100
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-gray-600">
                    {isVi ? 'Hệ Số DCA Đề Xuất' : 'Dynamic DCA Multiplier'}
                  </span>
                  <span className="font-mono font-extrabold text-[#7C3AED] bg-purple-100 px-2 py-0.5 rounded">
                    {multiplierLabel} {isVi ? 'Ngân Sách Gốc' : 'Base Budget'}
                  </span>
                </div>
              </div>

              {/* Order Sizing Configuration */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-gray-700">
                    {isVi ? 'Ngân Sách DCA Cơ Sở ($):' : 'User Base DCA Budget ($):'}
                  </label>
                  <span className="text-[11px] text-gray-400">
                    {isVi ? 'Mặc định $500 (Nhấp sửa đổi)' : 'Default $500 (Click to adjust)'}
                  </span>
                </div>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 font-bold">$</span>
                  <input
                    type="number"
                    min="10"
                    max="1000000"
                    value={customBudget}
                    onChange={(e) => setCustomBudget(parseFloat(e.target.value) || 0)}
                    className="w-full bg-white border border-[#EEF0F5] focus:border-[#7C3AED] rounded-xl py-2.5 pl-8 pr-4 text-sm font-mono font-bold text-gray-900 outline-none shadow-sm transition-colors"
                  />
                </div>
              </div>

              {/* Calculated Execution Order Summary */}
              <div className="bg-[#111827] text-white rounded-2xl p-4.5 space-y-2.5">
                <div className="flex items-center justify-between text-xs text-gray-400">
                  <span>{isVi ? 'Tổng Khối Lượng Lệnh Thực Thi' : 'Net Order Value'}</span>
                  <span className="text-amber-400 font-bold">{multiplierLabel} Multiplier</span>
                </div>
                <div className="flex items-baseline justify-between">
                  <span className="text-2xl font-black font-mono tracking-tight text-white">
                    {formatUSD(totalOrderUsd)}
                  </span>
                  <span className="font-mono text-emerald-400 font-bold text-xs">
                    +{btcAmount.toFixed(6)} BTC
                  </span>
                </div>
                <div className="pt-2 border-t border-gray-800 flex items-center justify-between text-[11px] text-gray-400">
                  <span>{isVi ? 'Ước tính số Satoshis' : 'Estimated Satoshis'}</span>
                  <span className="font-mono text-gray-200 font-semibold">{formatSats(btcAmount)}</span>
                </div>
              </div>

              {/* Network Mempool Sniper Status */}
              <div className="flex items-center justify-between p-3 bg-gray-50 border border-gray-200/80 rounded-xl text-xs">
                <div className="flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-emerald-600" />
                  <div>
                    <div className="font-bold text-gray-800 text-[11px]">
                      {isVi ? 'Phí Rút Ví Lạnh (Mempool Sniper)' : 'Cold Storage Fee (Mempool Sniper)'}
                    </div>
                    <div className="text-[10px] text-gray-500">
                      {isVi ? 'Ước tính phí mạng UTXO hiện tại' : 'Live UTXO network fee estimate'}
                    </div>
                  </div>
                </div>
                <div className="text-right font-mono">
                  <span className="text-xs font-bold text-emerald-600">
                    {feeSatVb} sat/vB
                  </span>
                  <div className="text-[10px] text-gray-400">
                    ~${estFeeUsd.toFixed(2)}
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 py-3 px-4 rounded-full border border-gray-200 text-gray-700 text-xs font-semibold hover:bg-gray-50 transition-colors"
                >
                  {isVi ? 'Hủy Bỏ' : 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={handleConfirm}
                  className="flex-1 py-3 px-4 rounded-full bg-[#7C3AED] hover:bg-purple-800 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-md transition-all hover:scale-[1.02]"
                >
                  <span>{isVi ? 'Xác Nhận Tích Sản' : 'Confirm Purchase'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

