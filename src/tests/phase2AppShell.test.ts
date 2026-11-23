import { describe, it, expect, beforeEach } from 'vitest';
import {
  TERMINAL_ROUTES,
  getPathForTab,
  getTabForPath,
  normalizePathname,
  getRouteDefinition,
} from '../lib/routePaths';
import { useQuantTerminalStore, useTerminalStore } from '../store/useTerminalStore';

describe('Phase 2: 8-Route Institutional Sidebar Router Path Mapping', () => {
  it('maps every canonical route symmetrically between path and ActiveTab and preserves legacy aliases', () => {
    expect(TERMINAL_ROUTES).toHaveLength(9);
    expect(getTabForPath('/')).toBe('valuation');
    expect(getTabForPath('/market')).toBe('candles');
    expect(getTabForPath('/chart')).toBe('candles');
    expect(getTabForPath('/onchain')).toBe('models');
    expect(getTabForPath('/cycles')).toBe('models');
    expect(getTabForPath('/derivatives')).toBe('derivatives');
    expect(getTabForPath('/quant')).toBe('quant');
    expect(getTabForPath('/research')).toBe('research');
    expect(getTabForPath('/macro')).toBe('research');
    expect(getTabForPath('/verify')).toBe('verify');
    expect(getTabForPath('/portfolio')).toBe('portfolio');
    expect(getTabForPath('/settings')).toBe('settings');

    for (const route of TERMINAL_ROUTES) {
      expect(getPathForTab(route.tab)).toBe(route.path);
      expect(getTabForPath(route.path)).toBe(route.tab);
      expect(getRouteDefinition(route.tab).path).toBe(route.path);
    }
  });

  it('normalizes trailing slashes, queries, hashes, aliases, and unknown paths safely', () => {
    expect(normalizePathname('/cycles/')).toBe('/cycles');
    expect(normalizePathname('/chart?tf=1w#top')).toBe('/chart');
    expect(getTabForPath('/onchain/')).toBe('models');
    expect(getTabForPath('/models/')).toBe('quant');
    expect(getTabForPath('/candles')).toBe('candles');
    expect(getTabForPath('/research')).toBe('research');
    expect(getTabForPath('/nonexistent-route')).toBe('valuation');
  });
});

describe('Phase 2: Unified Shell Preferences & SSOT Facade Synchronization', () => {
  beforeEach(() => {
    useQuantTerminalStore.setState({
      activeTab: 'valuation',
      currency: 'USD',
      sidebarCollapsed: false,
      budgetModalOpen: false,
      themePreference: 'system',
      resolvedTheme: 'light',
    });
  });

  it('synchronizes activeTab, currency, sidebarCollapsed, and budgetModalOpen into useTerminalStore', () => {
    const qStore = useQuantTerminalStore.getState();

    qStore.setActiveTab('models', true);
    expect(useTerminalStore.getState().activeTab).toBe('models');

    qStore.setCurrency('VND');
    expect(useTerminalStore.getState().currency).toBe('VND');

    qStore.setSidebarCollapsed(true);
    expect(useTerminalStore.getState().sidebarCollapsed).toBe(true);

    qStore.setBudgetModalOpen(true);
    expect(useTerminalStore.getState().budgetModalOpen).toBe(true);
  });

  it('toggles theme across light and dark cleanly while preserving explicit/system semantics', () => {
    const qStore = useQuantTerminalStore.getState();
    // Initial light resolved (system = light in non-DOM test runtime)
    expect(useTerminalStore.getState().resolvedTheme).toBe('light');

    // Flip to dark -> diverges from light system default -> stores explicit 'dark'
    qStore.toggleTheme();
    expect(useTerminalStore.getState().resolvedTheme).toBe('dark');
    expect(useTerminalStore.getState().themePreference).toBe('dark');

    // Flip back to light -> matches system light default -> reverts to 'system'
    qStore.toggleTheme();
    expect(useTerminalStore.getState().resolvedTheme).toBe('light');
    expect(useTerminalStore.getState().themePreference).toBe('system');

    // Direct 3-state setThemePreference works consistently
    qStore.setThemePreference('dark');
    expect(useTerminalStore.getState().themePreference).toBe('dark');
    expect(useTerminalStore.getState().resolvedTheme).toBe('dark');

    qStore.setThemePreference('light');
    expect(useTerminalStore.getState().themePreference).toBe('light');
    expect(useTerminalStore.getState().resolvedTheme).toBe('light');
  });
});
