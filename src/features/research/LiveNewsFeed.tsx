import React, { useId, useState } from 'react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { timeAgo } from '../../lib/formatters';
import { Radio, ExternalLink, RefreshCw, Filter } from 'lucide-react';

type NewsCategoryFilter =
  | 'ALL'
  | 'FED_MACRO'
  | 'ETF_INSTITUTIONAL'
  | 'ONCHAIN_MINING'
  | 'BITCOIN_MARKET';

function sanitizeNewsHref(raw?: string): string {
  if (!raw) return 'https://cointelegraph.com/tags/bitcoin';
  try {
    const trimmed = raw.trim();
    if (!trimmed.toLowerCase().startsWith('https://')) {
      return 'https://cointelegraph.com/tags/bitcoin';
    }
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : 'https://cointelegraph.com/tags/bitcoin';
  } catch {
    return 'https://cointelegraph.com/tags/bitcoin';
  }
}

function decodeHtmlEntities(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<[^>]*>?/gm, '')
    .replace(/&#8217;|&#039;|&apos;/g, "'")
    .replace(/&#8216;/g, "'")
    .replace(/&#8220;|&#8221;|&quot;/g, '"')
    .replace(/&#8211;|&#8212;|&ndash;|&mdash;/g, '–')
    .replace(/&#8230;|&hellip;/g, '...')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)));
}

export const LiveNewsFeed: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const realNews = useTerminalStore((s) => s.realNews);
  const isLoading = useTerminalStore((s) => s.isLoadingRealData);
  const fetchRealData = useTerminalStore((s) => s.fetchRealData);

  const [activeFilter, setActiveFilter] = useState<NewsCategoryFilter>('ALL');
  const headingId = useId();
  const isVi = locale === 'vi';

  const filteredNews = realNews.filter((item) => {
    if (activeFilter === 'ALL') return true;
    return item.category === activeFilter;
  });

  const filterOptions: Array<{ id: NewsCategoryFilter; labelVi: string; labelEn: string }> = [
    { id: 'ALL', labelVi: `Tất cả (${realNews.length})`, labelEn: `All Feeds (${realNews.length})` },
    { id: 'FED_MACRO', labelVi: 'Vĩ mô & Fed', labelEn: 'Macro & Fed' },
    { id: 'ETF_INSTITUTIONAL', labelVi: 'Dòng tiền ETF', labelEn: 'ETF & Funds' },
    { id: 'ONCHAIN_MINING', labelVi: 'On-Chain & Đào', labelEn: 'On-Chain' },
    { id: 'BITCOIN_MARKET', labelVi: 'Bitcoin', labelEn: 'Bitcoin' },
  ];

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-card p-5 sm:p-6 flex flex-col font-sans text-xs space-y-4"
    >
      {/* Header */}
      <div className="flex items-center justify-between pb-3 border-b border-[var(--border-card)]">
        <div className="flex items-center gap-2.5">
          <div className="relative">
            <Radio className="w-4 h-4 text-rose-500 animate-pulse" aria-hidden="true" />
          </div>
          <div>
            <h2
              id={headingId}
              className="text-base sm:text-lg font-bold tracking-tight text-[var(--text-primary)]"
            >
              {isVi ? 'Băng tin Bitcoin & Vĩ mô Live' : 'Bitcoin & Macro Live News Feed'}
            </h2>
            <span className="text-[11px] text-[var(--text-muted)]">
              CryptoPanic Standard • Cointelegraph & Bitcoin Magazine RSS
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => fetchRealData()}
          disabled={isLoading}
          aria-label={isVi ? 'Làm mới nguồn tin' : 'Refresh news feed'}
          className="p-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
        >
          <RefreshCw
            className={`w-4 h-4 ${isLoading ? 'animate-spin text-amber-500' : ''}`}
            aria-hidden="true"
          />
        </button>
      </div>

      {/* Category Filter Pills */}
      <div
        role="group"
        aria-label={isVi ? 'Bộ lọc nhóm tin tức' : 'Filter news categories'}
        className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar text-[11px]"
      >
        <Filter className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
        {filterOptions.map((opt) => {
          const isSelected = activeFilter === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => setActiveFilter(opt.id)}
              className={`px-3 py-1.5 rounded-full transition-colors whitespace-nowrap font-bold border cursor-pointer ${
                isSelected
                  ? 'bg-[#7C3AED] border-[#7C3AED] text-white'
                  : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-card)]'
              }`}
            >
              {isVi ? opt.labelVi : opt.labelEn}
            </button>
          );
        })}
      </div>

      {/* Responsive 2-Column News Grid inside dedicated Tab 3 */}
      {filteredNews.length > 0 ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 max-h-[720px] overflow-y-auto pr-1">
          {filteredNews.map((item, idx) => {
            let categoryBadge = (
              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-card)]">
                ₿ BITCOIN
              </span>
            );
            if (item.category === 'FED_MACRO') {
              categoryBadge = (
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-sky-500/12 text-sky-700 dark:text-sky-300 border border-sky-500/25">
                  {isVi ? 'VĨ MÔ & FED' : 'FED & MACRO'}
                </span>
              );
            } else if (item.category === 'ETF_INSTITUTIONAL') {
              categoryBadge = (
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25">
                  {isVi ? 'DÒNG TIỀN ETF' : 'ETF INFLOW'}
                </span>
              );
            } else if (item.category === 'ONCHAIN_MINING') {
              categoryBadge = (
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/12 text-amber-800 dark:text-amber-300 border border-amber-500/25">
                  {isVi ? 'ON-CHAIN & ĐÀO' : 'MINING & ONCHAIN'}
                </span>
              );
            }

            let sentimentBadge = (
              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[var(--bg-surface)] text-[var(--text-muted)] border border-[var(--border-card)]">
                {isVi ? 'TRUNG LẬP' : 'NEUTRAL'}
              </span>
            );
            if (item.sentiment === 'BULLISH') {
              sentimentBadge = (
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
                  {isVi ? 'TÍCH CỰC' : 'BULLISH'}
                </span>
              );
            } else if (item.sentiment === 'BEARISH') {
              sentimentBadge = (
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-500/12 text-rose-700 dark:text-rose-300 border border-rose-500/25">
                  {isVi ? 'RỦI RO NGẮN HẠN' : 'BEARISH'}
                </span>
              );
            }

            const displayTitle = decodeHtmlEntities(isVi && item.titleVi ? item.titleVi : item.title);
            const displayDesc = decodeHtmlEntities(
              isVi && item.descriptionVi ? item.descriptionVi : item.description
            );

            return (
              <a
                key={item.id || idx}
                href={sanitizeNewsHref(item.link)}
                target="_blank"
                rel="noopener noreferrer"
                className="block p-4 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] border border-[var(--border-card)] hover:border-purple-500/35 transition-colors group"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] mb-2 text-[var(--text-muted)] font-mono">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded-full font-bold uppercase text-[9px] bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-card)]">
                      {item.source || 'Bitcoin'}
                    </span>
                    {categoryBadge}
                    {sentimentBadge}
                  </div>
                  <span className="text-[var(--text-muted)] text-[10px]">
                    {item.timeMs ? timeAgo(item.timeMs, locale) : item.pubDate?.slice(0, 16)}
                  </span>
                </div>

                <h3 className="font-bold text-[var(--text-primary)] group-hover:text-[#7C3AED] dark:group-hover:text-[#C4B5FD] text-xs sm:text-sm leading-snug mb-1.5 transition-colors flex items-start justify-between gap-2">
                  <span>{displayTitle}</span>
                  <ExternalLink
                    className="w-3.5 h-3.5 text-[var(--text-muted)] group-hover:text-[#7C3AED] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                </h3>

                {displayDesc && (
                  <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed line-clamp-2">
                    {displayDesc}
                  </p>
                )}
              </a>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center h-48 text-center text-[var(--text-muted)] space-y-2">
          <RefreshCw className="w-5 h-5 animate-spin text-amber-500" aria-hidden="true" />
          <p className="text-xs">
            {isVi ? 'Đang nạp luồng tin tức thực tế...' : 'Loading live RSS news feed...'}
          </p>
        </div>
      )}
    </section>
  );
};
