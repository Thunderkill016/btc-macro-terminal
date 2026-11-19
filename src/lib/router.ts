import { useEffect } from 'react';
import { flushSync } from 'react-dom';
import { ActiveTab } from '../types';
import { useQuantTerminalStore } from '../store/useQuantTerminalStore';
import {
  TERMINAL_ROUTES,
  RouteDefinition,
  getPathForTab,
  getRouteDefinition,
  getTabForPath,
  normalizePathname,
  updateDocumentRouteMetadata,
} from './routePaths';

export {
  TERMINAL_ROUTES,
  getPathForTab,
  getRouteDefinition,
  getTabForPath,
  normalizePathname,
  updateDocumentRouteMetadata,
};
export type { RouteDefinition };

export type NavigationDirection = 'forward' | 'backward';

interface ViewTransitionLike {
  finished?: Promise<void>;
}

type DocumentWithViewTransition = Document & {
  startViewTransition?: (
    callbackOrOptions:
      | (() => void | Promise<void>)
      | { update: () => void | Promise<void>; types?: string[] }
  ) => ViewTransitionLike;
};

export function getNavigationDirection(
  fromTab: ActiveTab,
  toTab: ActiveTab
): NavigationDirection {
  const fromIdx = TERMINAL_ROUTES.findIndex((r) => r.tab === fromTab);
  const toIdx = TERMINAL_ROUTES.findIndex((r) => r.tab === toTab);
  if (fromIdx === -1 || toIdx === -1) return 'forward';
  return toIdx >= fromIdx ? 'forward' : 'backward';
}

function focusMainContent(): void {
  if (typeof document === 'undefined') return;
  const mainEl = document.getElementById('main-content');
  if (!mainEl) return;
  if (!mainEl.hasAttribute('tabindex')) {
    mainEl.setAttribute('tabindex', '-1');
  }
  mainEl.focus({ preventScroll: true });
}

function runRouteViewTransition(
  direction: NavigationDirection,
  applyDomUpdate: () => void,
  shouldMoveFocus: boolean
): void {
  if (typeof document === 'undefined') {
    applyDomUpdate();
    return;
  }

  const doc = document as DocumentWithViewTransition;
  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (typeof doc.startViewTransition !== 'function' || prefersReducedMotion) {
    applyDomUpdate();
    if (shouldMoveFocus) {
      queueMicrotask(focusMainContent);
    }
    return;
  }

  const commit = () => {
    flushSync(() => {
      applyDomUpdate();
    });
  };

  try {
    const transition = doc.startViewTransition({
      update: commit,
      types: [direction],
    });

    if (transition?.finished && typeof transition.finished.then === 'function') {
      void transition.finished
        .catch(() => undefined)
        .finally(() => {
          if (shouldMoveFocus) {
            focusMainContent();
          }
        });
    } else if (shouldMoveFocus) {
      queueMicrotask(focusMainContent);
    }
  } catch {
    // Fallback for engines expecting callback argument only
    try {
      const transition = doc.startViewTransition(commit);
      void transition?.finished
        ?.catch(() => undefined)
        .finally(() => {
          if (shouldMoveFocus) {
            focusMainContent();
          }
        });
    } catch {
      applyDomUpdate();
      if (shouldMoveFocus) {
        queueMicrotask(focusMainContent);
      }
    }
  }
}

export function navigateToTab(tab: ActiveTab, options?: { replace?: boolean }): void {
  const store = useQuantTerminalStore.getState();
  const prevTab = store.activeTab;
  const direction = getNavigationDirection(prevTab, tab);
  const targetPath = getPathForTab(tab);

  const applyNavigation = () => {
    if (typeof window !== 'undefined') {
      const currentPath = normalizePathname(window.location.pathname);
      if (currentPath !== targetPath) {
        const method = options?.replace ? 'replaceState' : 'pushState';
        window.history[method]({ tab }, '', targetPath);
      }
    }

    const latestStore = useQuantTerminalStore.getState();
    if (latestStore.activeTab !== tab) {
      latestStore.setActiveTab(tab, true);
    }
    updateDocumentRouteMetadata(tab, latestStore.locale);
  };

  if (prevTab === tab) {
    applyNavigation();
    return;
  }

  runRouteViewTransition(direction, applyNavigation, !options?.replace);
}

export function navigateToPath(pathname: string, options?: { replace?: boolean }): void {
  const tab = getTabForPath(pathname);
  navigateToTab(tab, options);
}

export function useRouteSync(): void {
  const activeTab = useQuantTerminalStore((s) => s.activeTab);
  const locale = useQuantTerminalStore((s) => s.locale);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const currentNormalized = normalizePathname(window.location.pathname);
    const initialTab = getTabForPath(currentNormalized);
    const canonicalPath = getPathForTab(initialTab);

    if (useQuantTerminalStore.getState().activeTab !== initialTab) {
      useQuantTerminalStore.getState().setActiveTab(initialTab, true);
    }
    if (currentNormalized !== canonicalPath) {
      window.history.replaceState({ tab: initialTab }, '', canonicalPath);
    }

    const handlePopState = () => {
      const poppedTab = getTabForPath(window.location.pathname);
      const state = useQuantTerminalStore.getState();
      if (state.activeTab === poppedTab) return;

      const direction = getNavigationDirection(state.activeTab, poppedTab);
      runRouteViewTransition(
        direction,
        () => {
          const latest = useQuantTerminalStore.getState();
          latest.setActiveTab(poppedTab, true);
          updateDocumentRouteMetadata(poppedTab, latest.locale);
        },
        true
      );
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    updateDocumentRouteMetadata(activeTab, locale);
  }, [activeTab, locale]);
}
