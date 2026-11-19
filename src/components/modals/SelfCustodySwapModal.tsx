import React, { useEffect, useState } from 'react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { describeMempoolPlain } from '../../lib/plainQuantCopy';
import { X, ShieldCheck, CheckCircle2, Lock, Sparkles } from 'lucide-react';

const CHECKLIST_STORAGE_KEY = 'btc_terminal_cold_custody_checklist_v1';

interface CustodyStep {
  id: string;
  titleVi: string;
  titleEn: string;
  descVi: string;
  descEn: string;
}

const CUSTODY_STEPS: CustodyStep[] = [
  {
    id: 'seed_offline',
    titleVi: '1. Ghi 12/24 từ khóa khôi phục hoàn toàn ngoại tuyến',
    titleEn: '1. Record your 12/24 recovery words strictly offline',
    descVi: 'Tuyệt đối không chụp ảnh, không lưu trên Google Drive, iCloud hay tin nhắn. Nên khắc thép hoặc cất giấy ở 2 nơi an toàn.',
    descEn: 'Never photograph or store your seed phrase in cloud notes or chat apps. Keep physical paper or steel backups securely.',
  },
  {
    id: 'hardware_verify',
    titleVi: '2. Kiểm tra địa chỉ nhận trực tiếp trên màn hình ví cứng',
    titleEn: '2. Verify the receive address on your hardware wallet screen',
    descVi: 'Dùng ví cứng uy tín (Trezor, Ledger, BitBox, Coldcard) và luôn đối chiếu 4 ký tự đầu + cuối trên màn hình thiết bị trước khi bấm rút.',
    descEn: 'Use a reputable hardware wallet and always confirm the first & last characters directly on the device display.',
  },
  {
    id: 'test_transfer',
    titleVi: '3. Luôn rút thử một khoản nhỏ trước khi chuyển số tiền lớn',
    titleEn: '3. Send a small test withdrawal before moving large sums',
    descVi: 'Chuyển thử ~$20–$50 để chắc chắn bạn nhận được đúng địa chỉ (Native SegWit bc1q...) rồi mới rút phần còn lại.',
    descEn: 'Test with ~$20–$50 to confirm arrival on your Native SegWit (bc1q...) wallet before withdrawing the full balance.',
  },
  {
    id: 'low_fee_window',
    titleVi: '4. Chọn lúc phí mạng Bitcoin rẻ để rút về ví cá nhân',
    titleEn: '4. Withdraw during low Bitcoin network fee windows',
    descVi: 'Khi phí mạng dưới 10 sat/vB (thường vào cuối tuần), chi phí rút rất thấp và tránh làm vụn nhiều khoản nhỏ (UTXO).',
    descEn: 'Moving funds when fees sit below 10 sat/vB saves money and keeps your UTXOs clean for future spending.',
  },
  {
    id: 'withdrawal_threshold',
    titleVi: '5. Gom đủ ít nhất 0.01 BTC (1 triệu sats) rồi mới rút 1 lần',
    titleEn: '5. Batch withdrawals at 0.01 BTC (1M sats) or larger',
    descVi: 'Rút nhiều lần số tiền quá nhỏ sẽ khiến bạn tốn phí rất cao khi bán lại trong tương lai.',
    descEn: 'Withdrawing tiny amounts repeatedly creates fragmented UTXOs that cost significantly more to spend later.',
  },
  {
    id: 'binance_readonly',
    titleVi: '6. Nếu liên kết sàn với công cụ theo dõi, chỉ cấp quyền Đọc (Read-Only)',
    titleEn: '6. Use strictly Read-Only permissions when syncing exchange trackers',
    descVi: 'Không bao giờ bật quyền Giao dịch (Spot Trade) hay Rút tiền (Withdraw) trên API Key dùng để theo dõi danh mục.',
    descEn: 'Never enable Spot Trading or Withdrawals on any API key used for portfolio tracking.',
  },
];

export const SelfCustodySwapModal: React.FC = () => {
  const isOpen = useTerminalStore((s) => s.selfCustodyModalOpen);
  const setIsOpen = useTerminalStore((s) => s.setSelfCustodyModalOpen);
  const livePrice = useTerminalStore((s) => s.ticker.price || 68000);
  const mempool = useTerminalStore((s) => s.mempool);
  const quantMempoolFees = useTerminalStore((s) => s.quantMempoolFees);
  const locale = useTerminalStore((s) => s.locale);

  const [checkedIds, setCheckedIds] = useState<string[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem(CHECKLIST_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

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

  const isVi = locale === 'vi';
  const feeSat = quantMempoolFees?.halfHourFee || mempool?.halfHourFee || 5;
  const feePlain = describeMempoolPlain(feeSat, livePrice, isVi);
  const completedCount = checkedIds.length;
  const progressPct = Math.round((completedCount / CUSTODY_STEPS.length) * 100);

  const toggleStep = (id: string) => {
    setCheckedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try {
        window.localStorage.setItem(CHECKLIST_STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="self-custody-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) setIsOpen(false);
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fadeIn"
    >
      <div className="bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-card)] rounded-3xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-6 sm:p-7 shadow-2xl relative font-sans text-xs space-y-4">
        <button
          type="button"
          aria-label={isVi ? 'Đóng cửa sổ' : 'Close modal'}
          onClick={() => setIsOpen(false)}
          className="absolute top-5 right-5 text-[var(--text-muted)] hover:text-[var(--text-primary)] p-2 rounded-xl hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
        >
          <X className="w-5 h-5" aria-hidden="true" />
        </button>

        {/* Header */}
        <div className="flex items-center gap-3 pr-8">
          <div className="w-10 h-10 rounded-2xl bg-indigo-500/12 border border-indigo-500/25 text-indigo-600 dark:text-indigo-300 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h3 id="self-custody-title" className="text-base font-bold text-[var(--text-primary)] tracking-tight">
              {isVi ? 'Checklist An Toàn Ví Lạnh (Tự Lưu Ký)' : 'Cold Storage Self-Custody Safety Checklist'}
            </h3>
            <p className="text-xs text-[var(--text-muted)]">
              {isVi
                ? '6 nguyên tắc thực tế giúp người mới bảo vệ Bitcoin an toàn tuyệt đối ngoài sàn.'
                : '6 practical rules to protect your Bitcoin safely off exchanges.'}
            </p>
          </div>
        </div>

        {/* Live Withdrawal Fee Status */}
        <div
          className={`rounded-2xl p-3.5 border flex items-start gap-3 ${
            feePlain.isGoodTime
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-200'
              : 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-200'
          }`}
        >
          <Sparkles className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5">
            <div className="font-bold text-xs">
              {feePlain.status} ({feeSat} sat/vB)
            </div>
            <p className="text-[11px] opacity-90 leading-relaxed">{feePlain.detail}</p>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-semibold">
            <span className="text-[var(--text-secondary)]">
              {isVi ? 'Mức độ an toàn đã hoàn thành' : 'Safety readiness progress'}
            </span>
            <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
              {completedCount}/{CUSTODY_STEPS.length} ({progressPct}%)
            </span>
          </div>
          <div className="h-2 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
            <div
              className="h-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Interactive Checklist */}
        <div className="space-y-2">
          {CUSTODY_STEPS.map((step) => {
            const done = checkedIds.includes(step.id);
            return (
              <label
                key={step.id}
                className={`flex items-start gap-3 p-3 rounded-2xl border cursor-pointer transition-colors ${
                  done
                    ? 'bg-emerald-500/8 border-emerald-500/30'
                    : 'bg-[var(--bg-elevated)] border-[var(--border-card)] hover:border-[var(--border-accent-hover)]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={done}
                  onChange={() => toggleStep(step.id)}
                  className="mt-0.5 w-4 h-4 rounded accent-emerald-600 shrink-0"
                />
                <div className="space-y-0.5">
                  <div className={`font-bold text-xs ${done ? 'line-through text-[var(--text-muted)]' : 'text-[var(--text-primary)]'}`}>
                    {isVi ? step.titleVi : step.titleEn}
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                    {isVi ? step.descVi : step.descEn}
                  </p>
                </div>
                {done && <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5 ml-auto" aria-hidden="true" />}
              </label>
            );
          })}
        </div>

        <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[11px] text-[var(--text-secondary)] flex items-center gap-2.5">
          <Lock className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />
          <span>
            {isVi
              ? 'Công cụ này chỉ lưu tiến độ checklist trên máy bạn — KHÔNG BAO GIỜ yêu cầu nhập 12/24 từ khóa hay thực hiện rút tiền hộ.'
              : 'Your checklist stays strictly on this device — this app NEVER asks for your seed phrase or executes withdrawals.'}
          </span>
        </div>
      </div>
    </div>
  );
};
