import { formatReference, isStale } from '../../domain/quant/canonicalSnapshot';
import { useCanonicalSnapshot } from '../../lib/useCanonicalSnapshot';
import { useObservationClock } from '../../shared/ui/SourceSummary';
import { quoteText, spotStatus } from '../../lib/spotStatus';
import { SectionNavigator } from './SectionNavigator';
import './workspace.css';
import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  BookOpen,
  Briefcase,
  Camera,
  CandlestickChart,
  ChevronLeft,
  ChevronRight,
  Cpu,
  FlaskConical,
  LayoutDashboard,
  Menu,
  MoreHorizontal,
  Moon,
  Orbit,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { useTerminalStore } from '../../store/useTerminalStore';
import {
  getRouteDefinition,
  navigateToTab,
  TERMINAL_ROUTES,
} from '../../lib/router';
import type { NavGroupId } from '../../lib/routePaths';
import { ActiveTab } from '../../types';
import { BearTrapBanner } from '../../components/common/BearTrapBanner';
import { BudgetConfigDialog } from '../../components/layout/BudgetConfigDialog';
import { openMetricGlossary } from '../../lib/glossaryEvents';

const ROUTE_ICONS: Record<ActiveTab, React.ComponentType<{ className?: string }>> = {
  valuation: LayoutDashboard,
  candles: CandlestickChart,
  models: Orbit,
  derivatives: ShieldAlert,
  quant: Cpu,
  research: FlaskConical,
  verify: ShieldCheck,
  portfolio: Briefcase,
  settings: Settings,
};

export interface SidebarNavItem {
  tab: ActiveTab;
  path: string;
  group: NavGroupId;
  labelVi: string;
  labelEn: string;
}

const SIMPLE_MODE_NAV_OVERRIDES: ReadonlyArray<SidebarNavItem> = [
  {
    tab: 'valuation',
    path: '/',
    group: 'market_action',
    labelVi: 'Tổng Quan & Hành Động',
    labelEn: 'Overview & Action',
  },
  {
    tab: 'models',
    path: '/onchain',
    group: 'market_action',
    labelVi: 'Chu Kỳ & Định Giá',
    labelEn: 'Cycles & Valuation',
  },
  {
    tab: 'portfolio',
    path: '/portfolio',
    group: 'portfolio_system',
    labelVi: 'Danh Mục & Ví Lạnh',
    labelEn: 'Portfolio, Gold & Custody',
  },
  {
    tab: 'verify',
    path: '/verify',
    group: 'quant_risk',
    labelVi: 'Xác Minh SHA-256',
    labelEn: 'SHA-256 Verify',
  },
];

export function getVisibleSidebarRoutes(mode: 'simple' | 'pro'): readonly SidebarNavItem[] {
  if (mode === 'simple') {
    return SIMPLE_MODE_NAV_OVERRIDES;
  }
  return TERMINAL_ROUTES.map((r) => ({
    tab: r.tab,
    path: r.path,
    group: r.group,
    labelVi: r.labelVi,
    labelEn: r.labelEn,
  }));
}

interface WorkspaceShellProps {
  children: React.ReactNode;
}

interface LiveSpotHeaderPillProps {
  isHydrated: boolean;
  feed: boolean;
  formattedSpot: string;
  change24h: number;
  lastUpdated: number;
  isVi: boolean;
}

const LiveSpotHeaderPill: React.FC<LiveSpotHeaderPillProps> = ({
  isHydrated,
  feed,
  formattedSpot,
  change24h,
  lastUpdated,
  isVi,
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (!isHydrated) {
    return (
      <div
        aria-label={isVi ? 'Đang tải giá Bitcoin trực tiếp' : 'Loading live Bitcoin price'}
        className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)]"
      >
        <span className="h-3.5 w-20 rounded bg-[var(--bg-subtle)] animate-pulse" />
        <span className="h-3.5 w-12 rounded bg-[var(--bg-subtle)] animate-pulse" />
      </div>
    );
  }

  const isPriceUp = change24h >= 0;
  const elapsedSec = lastUpdated > 0 ? Math.max(0, Math.floor((nowMs - lastUpdated) / 1000)) : 0;
  const ageText =
    elapsedSec < 60
      ? isVi
        ? `${elapsedSec}s`
        : `${elapsedSec}s`
      : elapsedSec < 3600
      ? isVi
        ? `${Math.floor(elapsedSec / 60)}p`
        : `${Math.floor(elapsedSec / 60)}m`
      : isVi
      ? `${Math.floor(elapsedSec / 3600)}g`
      : `${Math.floor(elapsedSec / 3600)}h`;
  const asOfUtc = lastUpdated > 0 ? new Date(lastUpdated).toISOString().slice(11, 16) : null;

  return (
    <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)]">
      <Activity
        className={`w-3.5 h-3.5 shrink-0 ${
          isPriceUp ? 'text-[#16865C]' : 'text-[#DC5757]'
        }`}
        aria-hidden="true"
      />
      <span className="text-xs font-extrabold font-mono text-[var(--text-primary)] tabular-nums whitespace-nowrap">
        {formattedSpot}
      </span>
      <span
        className={`text-[11px] font-mono font-bold tabular-nums whitespace-nowrap ${
          isPriceUp
            ? 'text-[#16865C] dark:text-emerald-400'
            : 'text-[#DC5757] dark:text-rose-400'
        }`}
      >
        {feed ? `${isPriceUp ? '+' : ''}${change24h.toFixed(2)}%` : 'Snapshot'}
      </span>
      <span
        data-testid="live-price-age"
        title={asOfUtc ? `${feed ? 'Binance' : 'Snapshot'} · ${ageText}` : '—'}
        className="hidden xl:inline text-[10px] font-mono text-[var(--text-muted)] border-l border-[var(--border-card)] pl-2 whitespace-nowrap tabular-nums"
      >
        {asOfUtc ? `${asOfUtc} UTC` : '—'}
      </span>
    </div>
  );
};

export const WorkspaceShell: React.FC<WorkspaceShellProps> = ({ children }) => {
  const activeTab = useTerminalStore((s) => s.activeTab);
  const locale = useTerminalStore((s) => s.locale);
  const setLocale = useTerminalStore((s) => s.setLocale);
  const currency = useTerminalStore((s) => s.currency);
  const setCurrency = useTerminalStore((s) => s.setCurrency);
  const resolvedTheme = useTerminalStore((s) => s.resolvedTheme);
  const toggleTheme = useTerminalStore((s) => s.toggleTheme);
  const experienceMode = useTerminalStore((s) => s.experienceMode);
  const setExperienceMode = useTerminalStore((s) => s.setExperienceMode);
  const sidebarCollapsed = useTerminalStore((s) => s.sidebarCollapsed);
  const setSidebarCollapsed = useTerminalStore((s) => s.setSidebarCollapsed);
  const setCommandPaletteOpen = useTerminalStore((s) => s.setCommandPaletteOpen);
  const setTelegramModalOpen = useTerminalStore((s) => s.setTelegramModalOpen);
  const ticker = useTerminalStore((s) => s.ticker);
  const isSpotHydrated = useTerminalStore((s) => s.isSpotHydrated);
  const snapshot = useCanonicalSnapshot();
  const mempool = useTerminalStore((s) => s.mempool);
  const fetchRealData = useTerminalStore((s) => s.fetchRealData);
  const isLoadingRealData = useTerminalStore((s) => s.isLoadingRealData);
  const [cleanCapture, setCleanCapture] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [proAdvancedOpen, setProAdvancedOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);

  const toggleCleanCapture = () => {
    setCleanCapture((prev) => {
      const next = !prev;
      if (typeof document !== 'undefined') {
        document.documentElement.classList.toggle('clean-capture', next);
      }
      return next;
    });
  };

  // Close the secondary tools menu on outside click / Escape
  useEffect(() => {
    if (!moreMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [moreMenuOpen]);

  // Publish the real sticky header height so sticky side rails never slide under it
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const publish = () =>
      document.documentElement.style.setProperty('--terminal-header-h', `${Math.ceil(el.getBoundingClientRect().height)}px`);
    publish();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const isVi = locale === 'vi';
  const isPro = experienceMode === 'pro';
  const currentRoute = getRouteDefinition(activeTab);

  // Native <dialog> mobile navigation drawer (modern-web-guidance: navigation-drawer)
  const drawerRef = useRef<HTMLDialogElement | null>(null);
  const drawerSheetRef = useRef<HTMLElement | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const openMobileDrawer = () => {
    const el = drawerRef.current;
    if (!el) return;
    if (!el.open) {
      el.showModal();
      setDrawerOpen(true);
    }
  };

  const closeMobileDrawer = () => {
    const el = drawerRef.current;
    if (el?.open) {
      el.close();
    }
    setDrawerOpen(false);
  };

  useEffect(() => {
    const el = drawerRef.current;
    if (!el) return;
    const handleClose = () => setDrawerOpen(false);
    el.addEventListener('close', handleClose);
    return () => el.removeEventListener('close', handleClose);
  }, []);

  const handleNavClick = (
    e: React.MouseEvent<HTMLAnchorElement>,
    tab: ActiveTab,
    closeDrawer = false
  ) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    navigateToTab(tab);
    if (closeDrawer) closeMobileDrawer();
  };

  const currentSpot = spotStatus(ticker, useObservationClock(), isVi);
  const feed = currentSpot.fresh;
  const hasValidLiveSpot = isSpotHydrated && currentSpot.price !== null && currentSpot.price > 1000;
  const livePrice = hasValidLiveSpot ? ticker.price : 0;
  const change24h = Number.isFinite(ticker.change24h) ? ticker.change24h : 0;
  const isPriceUp = change24h >= 0;
  const p2pRate = ticker.p2pUsdtVndRate || 25850;
  const floor200w = snapshot?.levels.ma200w;
  const mempoolFee = mempool?.halfHourFee || 2;

  const formattedSpot = hasValidLiveSpot
    ? currency === 'VND'
      ? `≈${((livePrice * p2pRate) / 1e9).toFixed(2)} tỷ ₫`
      : quoteText(currentSpot)
    : '';

  const visibleRoutes = getVisibleSidebarRoutes(isPro ? 'pro' : 'simple');
  const coreTabsSet = new Set<ActiveTab>(['valuation', 'models', 'portfolio', 'verify']);
  const coreRoutesForNav = SIMPLE_MODE_NAV_OVERRIDES;
  const secondaryProRoutes = visibleRoutes.filter((r) => !coreTabsSet.has(r.tab));
  const showSecondaryPro = proAdvancedOpen || !coreTabsSet.has(activeTab);

  const renderNavGroups = (collapsed: boolean, isDrawer: boolean) => (
    <nav
      aria-label={isVi ? 'Điều hướng chính' : 'Primary navigation'}
      className="flex-1 px-3 py-3 space-y-4 overflow-y-auto"
    >
      {/* Quick Search (⌘K) right at top of sidebar */}
      <button
        type="button"
        data-testid={isDrawer ? 'mobile-sidebar-quick-search' : 'sidebar-quick-search'}
        onClick={() => {
          if (isDrawer) closeMobileDrawer();
          setCommandPaletteOpen(true);
        }}
        title={isVi ? 'Tìm nhanh chỉ số... (⌘K)' : 'Quick Search... (⌘K)'}
        className={`w-full flex items-center ${
          collapsed ? 'justify-center px-2 py-2' : 'justify-between gap-2 px-2.5 py-2'
        } rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] hover:border-[#2563EB]/40 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer`}
      >
        <span className="flex items-center gap-2 min-w-0">
          <Search className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          {!collapsed && (
            <span className="truncate font-medium">
              {isVi ? 'Tìm nhanh chỉ số...' : 'Search metrics...'}
            </span>
          )}
        </span>
        {!collapsed && (
          <kbd className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-[var(--bg-surface)] border border-[var(--border-card)] text-[var(--text-muted)] shrink-0">
            ⌘K
          </kbd>
        )}
      </button>

      {!isPro ? (
        <div className="space-y-2">
          {!collapsed && (
            <div className="px-2.5 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              {isVi ? 'Chế độ Dễ hiểu (4 mục)' : 'Simple Mode (4 Core)'}
            </div>
          )}
          <ul className="space-y-1">
            {visibleRoutes.map((route) => {
              const Icon = ROUTE_ICONS[route.tab];
              const isActive = activeTab === route.tab;
              const label = isVi ? route.labelVi : route.labelEn;
              return (
                <li key={route.tab}>
                  <a
                    href={route.path}
                    onClick={(e) => handleNavClick(e, route.tab, isDrawer)}
                    aria-current={isActive ? 'page' : undefined}
                    title={collapsed ? label : undefined}
                    className={`group flex items-center ${
                      collapsed ? 'justify-center px-2' : 'gap-2.5 px-2.5'
                    } py-2.5 rounded-lg text-xs font-semibold transition-colors ${
                      isActive
                        ? 'bg-[#2563EB]/10 text-[#2563EB] dark:bg-blue-500/15 dark:text-blue-300 font-bold'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive
                          ? 'text-[#2563EB] dark:text-blue-400'
                          : 'text-[var(--text-muted)] group-hover:text-[var(--text-primary)]'
                      }`}
                    />
                    {!collapsed && <span className="truncate">{label}</span>}
                  </a>
                </li>
              );
            })}
          </ul>
          {!collapsed && (
            <button
              type="button"
              data-testid={isDrawer ? 'mobile-switch-pro-nav' : 'sidebar-switch-pro-nav'}
              onClick={() => setExperienceMode('pro')}
              className="w-full text-left px-2.5 py-2 rounded-lg text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 hover:bg-[#2563EB]/8 transition-colors cursor-pointer"
            >
              {isVi ? 'Mở 9 mục Chuyên sâu →' : 'Unlock all 9 Pro views →'}
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="space-y-1">
            {!collapsed && (
              <div className="px-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                {isVi ? 'Chính (4 mục)' : 'Core (4 Views)'}
              </div>
            )}
            <ul className="space-y-0.5">
              {coreRoutesForNav.map((route) => {
                const Icon = ROUTE_ICONS[route.tab];
                const isActive = activeTab === route.tab;
                const label = isVi ? route.labelVi : route.labelEn;
                return (
                  <li key={route.tab}>
                    <a
                      href={route.path}
                      onClick={(e) => handleNavClick(e, route.tab, isDrawer)}
                      aria-current={isActive ? 'page' : undefined}
                      title={collapsed ? label : undefined}
                      className={`group flex items-center ${
                        collapsed ? 'justify-center px-2' : 'gap-2.5 px-2.5'
                      } py-2.5 rounded-lg text-xs font-semibold transition-colors ${
                        isActive
                          ? 'bg-[#2563EB]/10 text-[#2563EB] dark:bg-blue-500/15 dark:text-blue-300 font-bold'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                      }`}
                    >
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isActive
                            ? 'text-[#2563EB] dark:text-blue-400'
                            : 'text-[var(--text-muted)] group-hover:text-[var(--text-primary)]'
                        }`}
                      />
                      {!collapsed && <span className="truncate">{label}</span>}
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="space-y-1 pt-2 border-t border-[var(--border-card)]">
            {!collapsed && (
              <button
                type="button"
                data-testid={isDrawer ? 'mobile-pro-secondary-nav-toggle' : 'pro-secondary-nav-toggle'}
                aria-expanded={showSecondaryPro}
                onClick={() => setProAdvancedOpen((prev) => !prev)}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
              >
                <span>{isVi ? 'Chuyên sâu (5 mục)' : 'Advanced (5 Views)'}</span>
                <span>{showSecondaryPro ? '−' : '+'}</span>
              </button>
            )}
            {(collapsed || showSecondaryPro) && (
              <ul className="space-y-0.5">
                {secondaryProRoutes.map((route) => {
                  const Icon = ROUTE_ICONS[route.tab];
                  const isActive = activeTab === route.tab;
                  const label = isVi ? route.labelVi : route.labelEn;
                  return (
                    <li key={route.tab}>
                      <a
                        href={route.path}
                        onClick={(e) => handleNavClick(e, route.tab, isDrawer)}
                        aria-current={isActive ? 'page' : undefined}
                        title={collapsed ? label : undefined}
                        className={`group flex items-center ${
                          collapsed ? 'justify-center px-2' : 'gap-2.5 px-2.5'
                        } py-2 rounded-lg text-xs font-semibold transition-colors ${
                          isActive
                            ? 'bg-[#2563EB]/10 text-[#2563EB] dark:bg-blue-500/15 dark:text-blue-300 font-bold'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                        }`}
                      >
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            isActive
                              ? 'text-[#2563EB] dark:text-blue-400'
                              : 'text-[var(--text-muted)] group-hover:text-[var(--text-primary)]'
                          }`}
                        />
                        {!collapsed && <span className="truncate">{label}</span>}
                      </a>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </nav>
  );

  return (
    <div
      className={`institutional-workspace ${sidebarCollapsed ? 'is-sidebar-collapsed' : ''}`}
      data-testid="institutional-workspace"
    >
      {/* Skip link for keyboard accessibility */}
      <a href="#main-content" className="skip-link visually-hidden">
        {isVi ? 'Bỏ qua điều hướng đến nội dung chính' : 'Skip to main content'}
      </a>

      {/* ================================================================ */}
      {/* DESKTOP FIXED LEFT SIDEBAR (240px expanded / 72px collapsed)      */}
      {/* ================================================================ */}
      <aside
        data-testid="desktop-sidebar"
        className="institutional-sidebar hidden lg:flex flex-col select-none"
      >
        {/* Brand Header (64px) */}
        <div
          className={`h-16 border-b border-[var(--border-card)] flex items-center shrink-0 ${
            sidebarCollapsed ? 'px-2 justify-between gap-1' : 'px-4 justify-between gap-2'
          }`}
        >
          <a
            href="/"
            onClick={(e) => handleNavClick(e, 'valuation')}
            className="flex items-center gap-2.5 min-w-0"
          >
            <span
              className={`${
                sidebarCollapsed ? 'w-7 h-7 text-xs' : 'w-8 h-8 text-sm'
              } rounded-lg bg-[#172B45] dark:bg-[#2563EB] text-white font-extrabold flex items-center justify-center shrink-0`}
            >
              ₿
            </span>
            {!sidebarCollapsed && (
              <span className="min-w-0 leading-tight">
                <span className="block text-[13px] font-extrabold text-[var(--text-primary)] tracking-tight truncate">
                  BTC QUANT
                </span>
                <span className="block text-[10px] font-semibold text-[var(--text-muted)] truncate">
                  {isVi ? 'Phân Tích Định Lượng' : 'Institutional Research'}
                </span>
              </span>
            )}
          </a>
          <button
            type="button"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            aria-label={
              sidebarCollapsed
                ? isVi
                  ? 'Mở rộng thanh bên'
                  : 'Expand sidebar'
                : isVi
                ? 'Thu gọn thanh bên'
                : 'Collapse sidebar'
            }
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer shrink-0"
          >
            {sidebarCollapsed ? (
              <ChevronRight className="w-4 h-4" />
            ) : (
              <ChevronLeft className="w-4 h-4" />
            )}
          </button>
        </div>

        {/* Navigation Links */}
        {renderNavGroups(sidebarCollapsed, false)}

        {/* Sidebar Footer Status */}
        <div className="p-3 border-t border-[var(--border-card)] shrink-0">
          {!sidebarCollapsed ? (
            <div className="rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] p-3 space-y-2">
              {activeTab !== 'valuation' && <>
              <div className="flex items-center justify-between text-[11px]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                  {feed ? (ticker.spotSource === 'binance_ws' ? 'Binance WS' : 'Binance REST') : hasValidLiveSpot ? 'BTC · Snapshot' : 'BTC · —'}
                </span>
                <span className="font-mono text-[10px] text-[var(--text-muted)]">
                  {mempoolFee} sat/vB
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>{isVi ? '200W MA (ước tính)' : '200W MA (est.)'}</span>
                <span className="font-mono font-bold text-[var(--text-primary)] tabular-nums">
                  {formatReference(floor200w)}
                  {floor200w && <small className="block text-[10px]">as-of {floor200w.asOf.slice(0,10)}{isStale(floor200w,'ma200w',Date.now()) ? isVi ? ' · Trễ' : ' · Delayed' : ''}</small>}
                </span>
              </div>
              </>}
              <button
                type="button"
                onClick={() => setTelegramModalOpen(true)}
                className="w-full py-1.5 px-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-card)] hover:border-[#2563EB]/40 text-[11px] font-semibold text-[var(--text-primary)] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Bell className="w-3.5 h-3.5 text-[#2563EB]" aria-hidden="true" />
                <span>{isVi ? 'Cảnh báo @AtorynBot' : '@AtorynBot Alerts'}</span>
              </button>
              <a
                href="https://thunderfeed.thunderkill016.workers.dev"
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-1.5 px-2.5 rounded-md border border-[var(--border-card)] hover:border-[#2563EB]/40 text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center gap-1.5 transition-colors"
              >
                <span>{isVi ? 'ThunderFeed Vĩ Mô ↗' : 'ThunderFeed Macro ↗'}</span>
              </a>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setTelegramModalOpen(true)}
              title={isVi ? 'Cảnh báo Telegram @AtorynBot' : 'Telegram @AtorynBot Alerts'}
              className="w-full p-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] hover:border-[#2563EB]/40 flex items-center justify-center text-[#2563EB] cursor-pointer"
            >
              <Bell className="w-4 h-4" />
            </button>
          )}
        </div>
      </aside>

      {/* ================================================================ */}
      {/* MOBILE MODAL <dialog> NAVIGATION DRAWER (< 1024px)               */}
      {/* ================================================================ */}
      <dialog
        ref={drawerRef}
        id="mobile-navigation-drawer"
        className="mobile-nav-drawer lg:hidden"
        aria-label={isVi ? 'Menu điều hướng' : 'Navigation menu'}
        onClick={(e) => {
          if (drawerSheetRef.current && !drawerSheetRef.current.contains(e.target as Node)) {
            closeMobileDrawer();
          }
        }}
      >
        <aside ref={drawerSheetRef} className="mobile-nav-drawer-sheet flex flex-col">
          <div className="h-16 px-4 border-b border-[var(--border-card)] flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="w-8 h-8 rounded-lg bg-[#172B45] dark:bg-[#2563EB] text-white font-extrabold text-sm flex items-center justify-center">
                ₿
              </span>
              <div>
                <div className="text-[13px] font-extrabold text-[var(--text-primary)]">
                  BTC QUANT
                </div>
                <div className="text-[10px] font-semibold text-[var(--text-muted)]">
                  {isVi ? 'Phân Tích Định Lượng' : 'Institutional Research'}
                </div>
              </div>
            </div>
            <button
              type="button"
              autoFocus
              onClick={closeMobileDrawer}
              aria-label={isVi ? 'Đóng menu' : 'Close menu'}
              className="p-2 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {renderNavGroups(false, true)}

          {/* Mobile Drawer Controls: Spot Price + USD/VND + VI/EN + Theme + Alerts */}
          <div className="p-3 border-t border-[var(--border-card)] space-y-2.5 shrink-0">
            <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)]">
              <span className="text-[11px] font-semibold text-[var(--text-muted)]">{currentSpot.unit ? 'BTC/' + currentSpot.unit : 'BTC'}</span>
              {hasValidLiveSpot ? (
                <span className="text-xs font-mono font-extrabold text-[var(--text-primary)] tabular-nums">
                  {formattedSpot}{' '}
                  <span className={isPriceUp ? 'text-[#16865C]' : 'text-[#DC5757]'}>
                    {feed ? `(${isPriceUp ? '+' : ''}${change24h.toFixed(2)}%)` : 'Snapshot'}
                  </span>
                </span>
              ) : (
                <span className="h-3.5 w-24 rounded bg-[var(--bg-subtle)] animate-pulse" />
              )}
            </div>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                data-testid="mobile-currency-toggle"
                onClick={() => setCurrency(currency === 'USD' ? 'VND' : 'USD')}
                className="h-9 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] text-xs font-mono font-bold text-[var(--text-primary)] cursor-pointer"
              >
                {currency}
              </button>
              <button
                type="button"
                data-testid="mobile-locale-toggle"
                onClick={() => setLocale(isVi ? 'en' : 'vi')}
                className="h-9 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] text-xs font-bold text-[var(--text-primary)] cursor-pointer"
              >
                {isVi ? 'VI / EN' : 'EN / VI'}
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                className="h-9 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] text-xs font-bold text-[var(--text-primary)] inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                {resolvedTheme === 'dark' ? (
                  <>
                    <Sun className="w-3.5 h-3.5 text-amber-400" />
                    <span>{isVi ? 'Sáng' : 'Light'}</span>
                  </>
                ) : (
                  <>
                    <Moon className="w-3.5 h-3.5" />
                    <span>{isVi ? 'Tối' : 'Dark'}</span>
                  </>
                )}
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                closeMobileDrawer();
                openMetricGlossary();
              }}
              data-testid="mobile-open-glossary-btn"
              className="w-full py-2 px-3 rounded-lg bg-[#2563EB]/10 border border-[#2563EB]/25 text-xs font-semibold text-[#2563EB] dark:text-blue-300 inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isVi ? 'Sổ tay đọc chỉ số' : 'Metric Glossary Guide'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                closeMobileDrawer();
                setTelegramModalOpen(true);
              }}
              className="w-full py-2 px-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-card)] text-xs font-semibold text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5 text-[#2563EB]" aria-hidden="true" />
              <span>{isVi ? 'Cảnh báo @AtorynBot' : '@AtorynBot Alerts'}</span>
            </button>
          </div>
        </aside>
      </dialog>

      {/* ================================================================ */}
      {/* RIGHT MAIN COLUMN (64px Sticky Header + Main Workspace Canvas)    */}
      {/* ================================================================ */}
      <div className="min-w-0 flex flex-col">
        <header ref={headerRef} className="terminal-persistent-header sticky top-0 z-30 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border-b border-slate-200 dark:border-white/10">
          <div className="min-h-14 sm:min-h-16 max-w-[1440px] mx-auto px-3 sm:px-6 pt-2 pb-3 flex items-center justify-between gap-2 sm:gap-3 flex-wrap lg:flex-nowrap">
            {/* Left: Mobile Menu Button + Page Heading */}
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-fit lg:min-w-0 flex-1">
              <button
                type="button"
                onClick={openMobileDrawer}
                aria-label={isVi ? 'Mở menu điều hướng' : 'Open navigation menu'}
                aria-expanded={drawerOpen}
                aria-controls="mobile-navigation-drawer"
                className="lg:hidden p-2 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] text-[var(--text-primary)] cursor-pointer shrink-0"
              >
                <Menu className="w-4 h-4" />
              </button>
              {activeTab !== 'valuation' && <SectionNavigator key={activeTab} vi={isVi} />}
              <div className="hidden lg:block min-w-0">
                <div className="text-sm sm:text-base font-extrabold text-[var(--text-primary)] tracking-tight truncate">
                  {isVi ? currentRoute.labelVi : currentRoute.labelEn}
                </div>
                <div className="hidden lg:block text-[11px] text-[var(--text-muted)] leading-snug line-clamp-2">
                  {isVi ? currentRoute.descriptionVi : currentRoute.descriptionEn}
                </div>
              </div>
            </div>

            {/* Right: Live Spot + Mode Toggle + Compact Controls + Ask AI */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {/* Live BTC Price Indicator (Desktop/Tablet inline; Mobile shown cleanly in sub-bar below) */}
              {(activeTab !== 'valuation' || feed) && <LiveSpotHeaderPill
                feed={feed}
                isHydrated={hasValidLiveSpot}
                formattedSpot={formattedSpot}
                change24h={change24h}
                lastUpdated={currentSpot.event ? ticker.spotEventAt! : currentSpot.received ? ticker.lastUpdated : 0}
                isVi={isVi}
              />}

              {/* Global Simple vs Pro Mode Pill */}
              <div
                role="group"
                aria-label={isVi ? 'Chế độ hiển thị nội dung' : 'Content complexity mode'}
                data-testid="experience-mode-toggle"
                className="inline-flex items-center rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] p-0.5"
              >
                <button
                  type="button"
                  data-testid="mode-simple-btn"
                  aria-pressed={!isPro}
                  onClick={() => setExperienceMode('simple')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    !isPro
                      ? 'bg-[#16865C] text-white'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {isVi ? 'Dễ hiểu' : 'Simple'}
                </button>
                <button
                  type="button"
                  data-testid="mode-pro-btn"
                  aria-pressed={isPro}
                  onClick={() => setExperienceMode('pro')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    isPro
                      ? 'bg-[#2563EB] text-white'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {isVi ? 'Chuyên sâu' : 'Pro'}
                </button>
              </div>

              {/* Light / Dark Toggle */}
              <button
                type="button"
                onClick={toggleTheme}
                data-testid="theme-toggle-btn"
                aria-label={
                  resolvedTheme === 'dark'
                    ? isVi
                      ? 'Chuyển sang giao diện Sáng'
                      : 'Switch to light theme'
                    : isVi
                    ? 'Chuyển sang giao diện Tối'
                    : 'Switch to dark theme'
                }
                className="h-8 w-8 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] hover:border-[var(--border-accent-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors cursor-pointer"
              >
                {resolvedTheme === 'dark' ? (
                  <Sun className="w-4 h-4 text-amber-400" />
                ) : (
                  <Moon className="w-4 h-4 text-[#172B45]" />
                )}
              </button>

              {/* Secondary tools menu: Guide, Currency, Language, Refresh, Clean Capture */}
              <div ref={moreMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setMoreMenuOpen((v) => !v)}
                  aria-haspopup="menu"
                  aria-expanded={moreMenuOpen}
                  aria-label={isVi ? 'Công cụ khác' : 'More tools'}
                  title={isVi ? 'Sổ tay, tiền tệ, ngôn ngữ, làm mới, chụp gọn' : 'Guide, currency, language, refresh, clean capture'}
                  data-testid="header-more-menu-btn"
                  className={`h-8 w-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                    moreMenuOpen
                      ? 'bg-[var(--bg-subtle)] border-[var(--border-accent-hover)] text-[var(--text-primary)]'
                      : 'bg-[var(--bg-elevated)] border-[var(--border-card)] hover:border-[var(--border-accent-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
                </button>
                {moreMenuOpen && (
                  <div
                    role="menu"
                    data-testid="header-more-menu"
                    className="absolute right-0 top-full mt-2 w-64 rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-1.5 z-50"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        openMetricGlossary();
                        setMoreMenuOpen(false);
                      }}
                      data-testid="open-metric-glossary-btn"
                      className="w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] transition-colors cursor-pointer text-left whitespace-nowrap disabled:opacity-50"
                    >
                      <span className="inline-flex items-center gap-2">
                        <BookOpen className="w-3.5 h-3.5 text-[#2563EB]" aria-hidden="true" />
                        {isVi ? 'Sổ tay giải thích chỉ số' : 'Metric glossary'}
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => setCurrency(currency === 'USD' ? 'VND' : 'USD')}
                      aria-label={isVi ? `Đổi tiền tệ (${currency})` : `Toggle currency (${currency})`}
                      className="hidden sm:flex w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] transition-colors cursor-pointer text-left whitespace-nowrap disabled:opacity-50"
                    >
                      <span>{isVi ? 'Tiền tệ hiển thị' : 'Display currency'}</span>
                      <span className="font-mono font-bold text-[var(--text-primary)]">{currency}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => setLocale(isVi ? 'en' : 'vi')}
                      aria-label={isVi ? 'Switch to English' : 'Chuyển sang Tiếng Việt'}
                      className="hidden sm:flex w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] transition-colors cursor-pointer text-left whitespace-nowrap disabled:opacity-50"
                    >
                      <span>{isVi ? 'Ngôn ngữ' : 'Language'}</span>
                      <span className="font-bold text-[var(--text-primary)]">{isVi ? 'VI → EN' : 'EN → VI'}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void fetchRealData()}
                      disabled={isLoadingRealData}
                      className="hidden sm:flex w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] transition-colors cursor-pointer text-left whitespace-nowrap disabled:opacity-50"
                    >
                      <span className="inline-flex items-center gap-2">
                        <RefreshCw className={`w-3.5 h-3.5 ${isLoadingRealData ? 'animate-spin' : ''}`} aria-hidden="true" />
                        {isVi ? 'Làm mới dữ liệu ngay' : 'Refresh data now'}
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={cleanCapture}
                      onClick={toggleCleanCapture}
                      title={
                        isVi
                          ? 'Ẩn thanh công cụ phụ để chụp màn hình gọn'
                          : 'Hide secondary toolbars for clean screenshots'
                      }
                      className="hidden md:flex w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] transition-colors cursor-pointer text-left whitespace-nowrap disabled:opacity-50"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                        {isVi ? 'Chế độ chụp gọn' : 'Clean Capture'}
                      </span>
                      <span className={cleanCapture ? 'text-[#2563EB] font-bold' : 'text-[var(--text-muted)]'}>
                        {cleanCapture ? (isVi ? 'BẬT' : 'ON') : isVi ? 'TẮT' : 'OFF'}
                      </span>
                    </button>
                  </div>
                )}
              </div>

              {/* Primary Ask AI Button */}
              <button
                type="button"
                onClick={() => setCommandPaletteOpen(true, 'ai')}
                data-testid="open-ai-copilot-btn"
                className="h-8 px-2.5 sm:px-3 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">{isVi ? 'Hỏi AI' : 'Ask AI'}</span>
                <kbd className="hidden xl:inline-block px-1 py-0.5 rounded bg-white/15 text-[9.5px] font-mono">
                  ⌘K
                </kbd>
              </button>
            </div>
          </div>

          {/* Mobile Compact Ticker & Currency/Locale Strip (<640px) */}
          <div className="sm:hidden border-t border-[var(--border-card)] bg-[var(--bg-elevated)]/70 px-3 py-1.5 flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 min-w-0">
              {activeTab === 'valuation' && !feed ? (
                <span className="text-sm font-bold">{isVi ? 'Tổng quan' : 'Overview'}</span>
              ) : hasValidLiveSpot ? (
                <>
                  <Activity
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isPriceUp ? 'text-[#16865C]' : 'text-[#DC5757]'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="text-xs font-extrabold font-mono text-[var(--text-primary)] tabular-nums truncate">
                    {formattedSpot}
                  </span>
                  <span
                    className={`text-[11px] font-mono font-bold tabular-nums shrink-0 ${
                      isPriceUp
                        ? 'text-[#16865C] dark:text-emerald-400'
                        : 'text-[#DC5757] dark:text-rose-400'
                    }`}
                  >
                    {feed ? `${isPriceUp ? '+' : ''}${change24h.toFixed(2)}%` : 'Snapshot'}
                  </span>
                </>
              ) : (
                <span className="h-4 w-28 rounded bg-[var(--bg-subtle)] animate-pulse" />
              )}
            </div>
            <div className="inline-flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setCurrency(currency === 'USD' ? 'VND' : 'USD')}
                aria-label={isVi ? `Đổi tiền tệ (${currency})` : `Toggle currency (${currency})`}
                className="h-6 px-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-card)] text-[10.5px] font-mono font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                {currency}
              </button>
              <button
                type="button"
                onClick={() => setLocale(isVi ? 'en' : 'vi')}
                aria-label={isVi ? 'Switch to English' : 'Chuyển sang Tiếng Việt'}
                className="h-6 px-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-card)] text-[10.5px] font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                {isVi ? 'VI' : 'EN'}
              </button>
            </div>
          </div>
        </header>

        {/* Main Workspace Canvas */}
        <main
          id="main-content"
          data-route={currentRoute.path}
          className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-6 focus:outline-none"
        >
          <div className={activeTab === 'valuation' && !feed ? 'hidden sm:block lg:hidden text-base font-bold' : 'lg:hidden text-base font-bold tracking-tight'} data-testid="mobile-route-title">
            {isVi ? currentRoute.labelVi : currentRoute.labelEn}
          </div>
          <BearTrapBanner />
          {children}

          <footer
            data-testid="global-legal-disclaimer"
            className="pt-6 border-t border-[var(--border-card)] flex flex-col gap-2 text-[11px] text-[var(--text-muted)]"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <strong className="text-[var(--text-secondary)]">BTC Quant Analytics v6.1</strong> ·{' '}
                {isVi
                  ? 'Tuyên bố miễn trừ pháp lý: BTC QUANT là nền tảng phần mềm cung cấp dữ liệu công khai và công cụ phân tích định lượng độc lập (chỉ đọc). Nền tảng không cung cấp dịch vụ tư vấn đầu tư cá nhân hóa, không môi giới, không nhận ký quỹ và không thực thi giao dịch hộ người dùng.'
                  : 'Legal Disclaimer: BTC QUANT is an independent read-only public data and quantitative analytics software platform. It does not provide personalized investment advice, brokerage, custody, or trade execution.'}
              </div>
              <div className="font-mono text-[10.5px] shrink-0">
                SSOT Quant Engine · Cloudflare Edge + D1 · @AtorynBot
              </div>
            </div>
          </footer>
        </main>
      </div>

      <BudgetConfigDialog />
    </div>
  );
};
