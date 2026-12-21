import React, { useId, useMemo, useState } from 'react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { timeAgo } from '../../lib/formatters';
import { openCatalystDossier } from '../../lib/catalystEvents';
import { Radio, ExternalLink, RefreshCw, Filter, Search, Layers } from 'lucide-react';

type NewsCategoryFilter =
  | 'ALL'
  | 'FED_MACRO'
  | 'ETF_INSTITUTIONAL'
  | 'ONCHAIN_MINING'
  | 'REGULATION_SEC'
  | 'BITCOIN_MARKET'
  | 'THUNDERFEED';

const ALLOWED_NEWS_HOSTS = [
  'cointelegraph.com',
  'bitcoinmagazine.com',
  'coindesk.com',
  'theblock.co',
  'decrypt.co',
  'blockworks.co',
  'federalreserve.gov',
  'sec.gov',
  'thunderfeed.thunderkill016.workers.dev',
];

function sanitizeNewsHref(raw?: string): string {
  if (!raw) return 'https://thunderfeed.thunderkill016.workers.dev';
  try {
    const trimmed = raw.trim();
    if (!trimmed.toLowerCase().startsWith('https://')) {
      return 'https://thunderfeed.thunderkill016.workers.dev';
    }
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const allowed = ALLOWED_NEWS_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
    return parsed.protocol === 'https:' && allowed
      ? parsed.toString()
      : 'https://thunderfeed.thunderkill016.workers.dev';
  } catch {
    return 'https://thunderfeed.thunderkill016.workers.dev';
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
  const [searchQuery, setSearchQuery] = useState('');
  const headingId = useId();
  const isVi = locale === 'vi';

  const filteredNews = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return realNews.filter((item) => {
      if (activeFilter === 'THUNDERFEED') {
        if (item.origin !== 'thunderfeed') return false;
      } else if (activeFilter !== 'ALL' && item.category !== activeFilter) {
        return false;
      }
      if (q) {
        const hay = `${item.title} ${item.titleVi || ''} ${item.description} ${item.source} ${(item.sources || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [realNews, activeFilter, searchQuery]);

  const filterOptions: Array<{ id: NewsCategoryFilter; labelVi: string; labelEn: string }> = [
    { id: 'ALL', labelVi: `Tất cả (${realNews.length})`, labelEn: `All (${realNews.length})` },
    { id: 'FED_MACRO', labelVi: 'Vĩ mô & Fed', labelEn: 'Macro & Fed' },
    { id: 'ETF_INSTITUTIONAL', labelVi: 'Dòng tiền ETF', labelEn: 'ETF & Funds' },
    { id: 'REGULATION_SEC', labelVi: 'Pháp lý & SEC', labelEn: 'Regulation & SEC' },
    { id: 'ONCHAIN_MINING', labelVi: 'On-Chain & Đào', labelEn: 'On-Chain' },
    { id: 'BITCOIN_MARKET', labelVi: 'Bitcoin', labelEn: 'Bitcoin' },
    { id: 'THUNDERFEED', labelVi: 'ThunderFeed Vĩ mô', labelEn: 'ThunderFeed Macro' },
  ];

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-card p-5 sm:p-6 flex flex-col font-sans text-xs space-y-4"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-card)]">
        <div className="flex items-center gap-2.5">
          <div className="relative">
            <Radio className="w-4 h-4 text-rose-500 animate-pulse" aria-hidden="true" />
          </div>
          <div>
            <h2
              id={headingId}
              className="text-base sm:text-lg font-bold tracking-tight text-[var(--text-primary)]"
            >
              {isVi ? 'Băng tin Bitcoin, ETF & Vĩ mô Đa nguồn' : 'Bitcoin, ETF & Macro Catalyst Wire'}
            </h2>
            <span className="text-[11px] text-[var(--text-muted)]">
              CoinDesk · The Block · Cointelegraph · Bitcoin Magazine · Decrypt · Fed/SEC · ThunderFeed
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <a
            href="https://thunderfeed.thunderkill016.workers.dev"
            target="_blank"
            rel="noopener noreferrer"
            className="px-2.5 py-1.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1"
          >
            <span>ThunderFeed</span>
            <ExternalLink className="w-3 h-3" aria-hidden="true" />
          </a>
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
      </div>

      {/* Inline Search & Filter Pills */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
        <label className="relative flex items-center sm:w-64 shrink-0">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 pointer-events-none" aria-hidden="true" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={isVi ? 'Lọc từ khóa (ETF, Fed, SEC...)' : 'Filter headlines...'}
            aria-label={isVi ? 'Tìm kiếm tin tức' : 'Search news headlines'}
            className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[#2563EB]"
          />
        </label>

        <div
          role="group"
          aria-label={isVi ? 'Bộ lọc nhóm tin tức' : 'Filter news categories'}
          className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar text-[11px] flex-1"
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
                    ? 'bg-[#2563EB] border-[#2563EB] text-white'
                    : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-card)]'
                }`}
              >
                {isVi ? opt.labelVi : opt.labelEn}
              </button>
            );
          })}
        </div>
      </div>

      {/* Responsive 2-Column News Grid */}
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
                  {isVi ? 'DÒNG TIỀN ETF' : 'ETF FLOWS'}
                </span>
              );
            } else if (item.category === 'REGULATION_SEC') {
              categoryBadge = (
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-500/12 text-purple-700 dark:text-purple-300 border border-purple-500/25">
                  {isVi ? 'PHÁP LÝ & SEC' : 'SEC / REG'}
                </span>
              );
            } else if (item.category === 'ONCHAIN_MINING') {
              categoryBadge = (
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/12 text-amber-800 dark:text-amber-300 border border-amber-500/25">
                  {isVi ? 'ON-CHAIN & ĐÀO' : 'ON-CHAIN'}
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
            const sourcesCount = item.sourcesCount || item.sources?.length || 1;

            return (
              <div
                key={item.id || idx}
                role="button"
                tabIndex={0}
                onClick={() => openCatalystDossier(item)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openCatalystDossier(item);
                  }
                }}
                className="block p-4 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] border border-[var(--border-card)] hover:border-[#2563EB]/40 transition-colors group cursor-pointer"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] mb-2 text-[var(--text-muted)] font-mono">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded-full font-bold uppercase text-[9px] bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-card)]">
                      {item.source || 'Bitcoin'}
                    </span>
                    {sourcesCount >= 2 && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
                        <Layers className="w-2.5 h-2.5" aria-hidden="true" />
                        {sourcesCount} {isVi ? 'nguồn' : 'srcs'}
                      </span>
                    )}
                    {item.impactLevel === 'HIGH' && (
                      <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">
                        HIGH
                      </span>
                    )}
                    {categoryBadge}
                    {sentimentBadge}
                  </div>
                  <span className="text-[var(--text-muted)] text-[10px]">
                    {item.timeMs ? timeAgo(item.timeMs, locale) : item.pubDate?.slice(0, 16)}
                  </span>
                </div>

                <h3 className="font-bold text-[var(--text-primary)] group-hover:text-[#2563EB] dark:group-hover:text-blue-400 text-xs sm:text-sm leading-snug mb-1.5 transition-colors flex items-start justify-between gap-2">
                  <span>{displayTitle}</span>
                  <a
                    href={sanitizeNewsHref(item.link)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    aria-label={isVi ? 'Mở bài gốc' : 'Open original article'}
                    className="p-0.5 rounded hover:bg-[var(--bg-elevated)] shrink-0"
                  >
                    <ExternalLink
                      className="w-3.5 h-3.5 text-[var(--text-muted)] hover:text-[#2563EB] mt-0.5"
                      aria-hidden="true"
                    />
                  </a>
                </h3>

                {displayDesc && (
                  <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed line-clamp-2">
                    {displayDesc}
                  </p>
                )}
                <div className="mt-2 text-[10px] font-semibold text-[#2563EB]">
                  {isVi ? 'Mở hồ sơ phân tích 4 trục & đối chiếu Terminal →' : 'Open 4-axis BTC dossier →'}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center h-40 text-center text-[var(--text-muted)] space-y-2">
          {realNews.length === 0 ? (
            <>
              <RefreshCw className="w-5 h-5 animate-spin text-amber-500" aria-hidden="true" />
              <p className="text-xs">
                {isVi ? 'Đang nạp luồng tin tức đa nguồn...' : 'Loading multi-source catalyst wire...'}
              </p>
            </>
          ) : (
            <p className="text-xs">
              {isVi ? 'Không có bản tin khớp bộ lọc hiện tại.' : 'No headlines match the active filter.'}
            </p>
          )}
        </div>
      )}
    </section>
  );
};
