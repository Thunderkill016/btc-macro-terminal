import React, { useState } from 'react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { useLiveV3Allocation } from '../../lib/useLiveV3Allocation';
import { t } from '../../lib/i18n';
import { ShieldAlert, CheckCircle2, X } from 'lucide-react';

export const BearTrapBanner: React.FC = () => {
  const [dismissed, setDismissed] = useState(false);
  const confluence = useTerminalStore((s) => s.confluenceResult);
  const locale = useTerminalStore((s) => s.locale);
  const experienceMode = useTerminalStore((s) => s.experienceMode);
  const { v3Allocation } = useLiveV3Allocation();
  const isPro = experienceMode === 'pro';
  const alert = confluence.bearTrapAlert;

  // Strict check: ONLY render when alert exists, is active, and not dismissed
  if (!alert || !alert.active || dismissed) return null;

  const isVi = locale === 'vi';
  const headline = isVi ? alert.headlineVi : alert.headlineEn;
  const description = isVi ? alert.descriptionVi : alert.descriptionEn;
  const factors = isVi ? alert.triggerFactorsVi : alert.triggerFactorsEn;
  const multiplierText = `${v3Allocation.valuationMultiplier.toFixed(2)}X`;

  return (
    <div className="w-full bg-purple-50 dark:bg-purple-950/55 border-b border-purple-200 dark:border-purple-800/70 py-2.5 shadow-sm relative z-20 text-xs font-sans">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-xl bg-purple-100 dark:bg-purple-900/60 border border-purple-200 dark:border-purple-700/70 text-[#7C3AED] dark:text-violet-300 shrink-0 mt-0.5">
            <ShieldAlert className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono font-bold text-[10px] uppercase px-2 py-0.5 rounded-full bg-[#7C3AED] text-white tracking-wider">
                {isPro
                  ? 'QUANT ALERT • PHASE 2'
                  : isVi
                  ? 'CƠ HỘI GOM HÀNG'
                  : 'OPPORTUNITY ALERT'}
              </span>
              <span className="font-bold text-sm text-[var(--text-primary)]">
                {headline}
              </span>
            </div>
            <p className="text-[var(--text-secondary)] text-xs font-medium mt-1 leading-relaxed">
              {description}
            </p>
            {isPro && (
              <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[10px] text-[var(--text-secondary)]">
                {factors.map((factor, i) => (
                  <span
                    key={i}
                    className="inline-flex items-center gap-1 bg-[var(--bg-surface)] border border-purple-200 dark:border-purple-800/60 px-2 py-0.5 rounded-full shadow-sm"
                  >
                    <CheckCircle2 className="w-3 h-3 text-[#10B981]" aria-hidden="true" />
                    {factor}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0 self-end md:self-center">
          <div className="px-3.5 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-300 font-bold text-center shadow-sm">
            <div className="text-[9px] uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
              {isPro ? t('multiplierBadge', locale) : isVi ? 'Mức mua gợi ý' : 'Suggested Buy'}
            </div>
            <div className="text-base font-extrabold font-mono">
              {isPro ? `${multiplierText} DEPLOY` : `${multiplierText}`}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label={locale === 'vi' ? 'Đóng thông báo cảnh báo' : 'Dismiss alert banner'}
            className="min-w-9 min-h-9 p-1.5 rounded-full bg-white dark:bg-slate-900 hover:bg-gray-100 dark:hover:bg-slate-800 border border-purple-200 dark:border-purple-800/70 text-gray-500 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white transition-colors shadow-sm flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
};
