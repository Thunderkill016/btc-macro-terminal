import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Compass,
  Search,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import {
  GLOSSARY_CATEGORIES,
  METRIC_GLOSSARY,
  type GlossaryCategory,
  type GlossaryEntry,
} from '../../data/metricGlossary';
import { useTerminalStore } from '../../store/useTerminalStore';
import { navigateToTab } from '../../lib/router';

interface MetricGlossaryDrawerProps {
  isOpen: boolean;
  focusedMetricId?: string | null;
  onClose: () => void;
}

export const MetricGlossaryDrawer: React.FC<MetricGlossaryDrawerProps> = ({
  isOpen,
  focusedMetricId,
  onClose,
}) => {
  const locale = useTerminalStore((s) => s.locale);
  const openAiWithPrompt = useTerminalStore((s) => s.openAiWithPrompt);
  const isVi = locale === 'vi';

  const dialogRef = useRef<HTMLDialogElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const headingId = useId();

  const [query, setQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<'all' | GlossaryCategory>('all');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen) {
      if (!dialog.open) {
        dialog.showModal();
      }
      if (focusedMetricId) {
        setQuery('');
        setActiveCategory('all');
        requestAnimationFrame(() => {
          const el = dialog.querySelector(`[data-glossary-id="${focusedMetricId}"]`);
          if (el) {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        });
      } else {
        requestAnimationFrame(() => searchInputRef.current?.focus());
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen, focusedMetricId]);

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = METRIC_GLOSSARY.filter((entry) => {
      if (activeCategory !== 'all' && entry.category !== activeCategory) return false;
      if (!q) return true;
      const haystack = `${entry.nameVi} ${entry.nameEn} ${entry.plainVi} ${entry.plainEn} ${entry.keywords}`.toLowerCase();
      return haystack.includes(q);
    });

    // When opened from a specific `ⓘ` button with no search filter, pin the focused metric first
    if (focusedMetricId && !q && activeCategory === 'all') {
      const idx = list.findIndex((e) => e.id === focusedMetricId);
      if (idx > 0) {
        const copy = [...list];
        const [focused] = copy.splice(idx, 1);
        copy.unshift(focused);
        return copy;
      }
    }
    return list;
  }, [query, activeCategory, focusedMetricId]);

  const handleAskAiAboutEntry = (entry: GlossaryEntry) => {
    onClose();
    const prompt = isVi
      ? `Giải thích thật dễ hiểu chỉ số "${entry.nameVi}" dựa trên số liệu trực tiếp hôm nay trên web và cho tôi biết nó đang nói lên điều gì cho kế hoạch tích sản BTC Spot.`
      : `Explain "${entry.nameEn}" in plain language using today's live numbers on the terminal and what it implies for Spot BTC accumulation.`;
    openAiWithPrompt(prompt);
  };

  const handleJumpToTab = (entry: GlossaryEntry) => {
    onClose();
    navigateToTab(entry.tab);
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={headingId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          onClose();
        }
      }}
      className="fixed inset-0 m-0 ml-auto h-full max-h-none w-full max-w-xl bg-transparent p-0 backdrop:bg-slate-950/45 backdrop:backdrop-blur-[2px] open:flex justify-end"
    >
      <div className="w-full h-full bg-[var(--bg-surface)] text-[var(--text-primary)] border-l border-[var(--border-card)] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--border-card)] flex items-center justify-between gap-3 shrink-0 bg-[var(--bg-surface)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-[#2563EB]/12 text-[#2563EB] dark:text-blue-400 flex items-center justify-center shrink-0">
              <BookOpen className="w-4 h-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 id={headingId} className="text-sm font-extrabold tracking-tight truncate">
                {isVi ? 'Sổ Tay Đọc Chỉ Số Định Lượng' : 'Plain-Language Quant Glossary'}
              </h2>
              <p className="text-[11px] text-[var(--text-muted)] truncate">
                {isVi
                  ? `${METRIC_GLOSSARY.length} chỉ số giải thích bằng ngôn ngữ đời thường · Kèm ngưỡng Xanh/Đỏ`
                  : `${METRIC_GLOSSARY.length} indicators explained in plain English with Green/Red zones`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isVi ? 'Đóng sổ tay chỉ số' : 'Close metric glossary'}
            className="p-2 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search + Category Pills */}
        <div className="px-5 py-3 border-b border-[var(--border-card)] bg-[var(--bg-elevated)]/60 space-y-2.5 shrink-0">
          <div className="relative">
            <Search
              className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                isVi
                  ? 'Tìm nhanh: MVRV, 200W MA, Funding, VIX, Stablecoin, BSS...'
                  : 'Search: MVRV, 200W MA, Funding, VIX, Stablecoin, BSS...'
              }
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-card)] focus:border-[#2563EB] focus:outline-none text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
          </div>

          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={isVi ? 'Nhóm chỉ số' : 'Metric categories'}>
            <button
              type="button"
              role="tab"
              aria-selected={activeCategory === 'all'}
              onClick={() => setActiveCategory('all')}
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer ${
                activeCategory === 'all'
                  ? 'bg-[#172B45] dark:bg-[#2563EB] text-white'
                  : 'bg-[var(--bg-surface)] border border-[var(--border-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {isVi ? 'Tất cả' : 'All'} ({METRIC_GLOSSARY.length})
            </button>
            {GLOSSARY_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={activeCategory === cat.id}
                onClick={() => setActiveCategory(cat.id)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer ${
                  activeCategory === cat.id
                    ? 'bg-[#172B45] dark:bg-[#2563EB] text-white'
                    : 'bg-[var(--bg-surface)] border border-[var(--border-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {isVi ? cat.labelVi : cat.labelEn}
              </button>
            ))}
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3.5">
          {/* Quick 2-Minute Weekly Playbook Banner (shown when browsing unfiltered) */}
          {!query.trim() && (activeCategory === 'all' || activeCategory === 'start') && (
            <div className="rounded-xl border border-[#2563EB]/25 bg-[#2563EB]/[0.06] dark:bg-blue-500/10 p-3.5 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#172B45] dark:text-blue-300">
                <Compass className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
                <span>
                  {isVi
                    ? 'Quy trình dùng nhanh 2 phút mỗi tuần (cho người mới)'
                    : '2-Minute Weekly Playbook (Beginner Friendly)'}
                </span>
              </div>
              <ol className="text-xs text-[var(--text-secondary)] space-y-1 list-decimal list-inside leading-relaxed">
                <li>
                  {isVi ? (
                    <>
                      Bật chế độ <strong>Dễ hiểu</strong> + <strong>VND</strong> trên thanh công cụ để ẩn công thức phức tạp.
                    </>
                  ) : (
                    <>
                      Switch on <strong>Simple</strong> mode in the top bar to hide heavy quant formulas.
                    </>
                  )}
                </li>
                <li>
                  {isVi ? (
                    <>
                      Xem <strong>Điểm Định Giá (0–100)</strong> ở Tổng Quan: <code>≥ 70</code> là rẻ (tăng mua), <code>45–69</code> mua đều, <code>&lt; 45</code> mua ít lại.
                    </>
                  ) : (
                    <>
                      Check <strong>Valuation Score (0–100)</strong> on Overview: <code>≥ 70</code> cheap (buy more), <code>45–69</code> steady, <code>&lt; 45</code> scale down.
                    </>
                  )}
                </li>
                <li>
                  {isVi ? (
                    <>
                      Chia tiền theo đúng <strong>Kế hoạch 3 tầng</strong> (Spot, không đòn bẩy). Đừng nhầm <strong>Điểm Định Giá</strong> (mua ngược) với <strong>Q(t)</strong> (đà xu hướng).
                    </>
                  ) : (
                    <>
                      Split capital using the <strong>3-Tier Plan</strong> (Spot only, no leverage). Do not confuse <strong>Valuation Score</strong> (contrarian) with <strong>Q(t)</strong> (trend momentum).
                    </>
                  )}
                </li>
              </ol>
            </div>
          )}

          {filteredEntries.length === 0 ? (
            <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-6 text-center space-y-1.5">
              <p className="text-xs font-semibold text-[var(--text-primary)]">
                {isVi ? 'Không tìm thấy chỉ số phù hợp.' : 'No matching indicator found.'}
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                {isVi
                  ? 'Thử từ khóa khác (vd: MVRV, Funding, VIX, Stablecoin) hoặc bấm "Hỏi AI" ở góc trên.'
                  : 'Try another keyword (e.g. MVRV, Funding, VIX, Stablecoin) or ask the AI Copilot.'}
              </p>
            </div>
          ) : (
            filteredEntries.map((entry) => {
              const isFocused = focusedMetricId === entry.id;
              return (
                <article
                  key={entry.id}
                  data-glossary-id={entry.id}
                  className={`rounded-xl border p-4 space-y-2.5 transition-colors ${
                    isFocused
                      ? 'border-[#2563EB] bg-[#2563EB]/[0.04] dark:bg-blue-500/10 ring-1 ring-[#2563EB]/30'
                      : 'border-[var(--border-card)] bg-[var(--bg-surface)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-[13px] font-extrabold text-[var(--text-primary)] leading-snug">
                      {isVi ? entry.nameVi : entry.nameEn}
                    </h3>
                    {isFocused && (
                      <span className="px-2 py-0.5 rounded-full bg-[#2563EB]/15 text-[#2563EB] dark:text-blue-300 text-[10px] font-bold shrink-0">
                        {isVi ? 'Đang xem' : 'Selected'}
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                    {isVi ? entry.plainVi : entry.plainEn}
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11.5px]">
                    <div className="rounded-lg border border-[#16865C]/25 bg-[#16865C]/[0.06] dark:bg-emerald-500/10 px-2.5 py-2 flex items-start gap-1.5">
                      <CheckCircle2
                        className="w-3.5 h-3.5 text-[#16865C] dark:text-emerald-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span className="text-[var(--text-primary)] leading-snug">
                        {isVi ? entry.goodVi : entry.goodEn}
                      </span>
                    </div>
                    <div className="rounded-lg border border-[#DC5757]/25 bg-[#DC5757]/[0.06] dark:bg-rose-500/10 px-2.5 py-2 flex items-start gap-1.5">
                      <ShieldAlert
                        className="w-3.5 h-3.5 text-[#DC5757] dark:text-rose-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span className="text-[var(--text-primary)] leading-snug">
                        {isVi ? entry.riskVi : entry.riskEn}
                      </span>
                    </div>
                  </div>

                  {(entry.tipVi || entry.tipEn) && (
                    <p className="text-[11px] text-[var(--text-muted)] leading-relaxed bg-[var(--bg-elevated)] rounded-lg px-2.5 py-1.5">
                      <strong className="text-[var(--text-secondary)]">
                        {isVi ? 'Mẹo nhớ nhanh: ' : 'Quick tip: '}
                      </strong>
                      {isVi ? entry.tipVi : entry.tipEn}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleJumpToTab(entry)}
                      className="px-2.5 py-1 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] hover:border-[#2563EB]/40 text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>{isVi ? 'Mở trang chứa chỉ số' : 'View on page'}</span>
                      <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAskAiAboutEntry(entry)}
                      className="px-2.5 py-1 rounded-lg bg-[#2563EB]/10 hover:bg-[#2563EB]/20 text-[#2563EB] dark:text-blue-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Sparkles className="w-3 h-3" aria-hidden="true" />
                      <span>{isVi ? 'Hỏi AI theo số hôm nay' : 'Ask AI with live data'}</span>
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </div>
    </dialog>
  );
};
