/**
 * Progressive Web App (PWA) Install Helper
 * Implements Web Install API (`navigator.install()`) with `beforeinstallprompt` fallback,
 * clean capability detection (`canInstall`), and standalone detection.
 */

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
}

interface NavigatorWithInstall extends Navigator {
  install?: (installUrl?: string, manifestId?: string) => Promise<void>;
  standalone?: boolean;
}

export interface PwaInstallState {
  canInstall: boolean;
  isStandalone: boolean;
  isInstalling: boolean;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let listenersInitialized = false;
let currentState: PwaInstallState = {
  canInstall: false,
  isStandalone: false,
  isInstalling: false,
};

const subscribers = new Set<(state: PwaInstallState) => void>();

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as NavigatorWithInstall;
  const mqStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  return Boolean(mqStandalone || nav.standalone);
}

function detectWebInstallApi(): boolean {
  if (typeof navigator === 'undefined') return false;
  return typeof (navigator as NavigatorWithInstall).install === 'function';
}

function notify() {
  for (const listener of subscribers) {
    listener(currentState);
  }
}

export function initPwaInstallMonitor(): void {
  if (listenersInitialized || typeof window === 'undefined') return;
  listenersInitialized = true;

  currentState = {
    canInstall: !detectStandalone() && (detectWebInstallApi() || deferredPrompt !== null),
    isStandalone: detectStandalone(),
    isInstalling: false,
  };

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    currentState = {
      ...currentState,
      canInstall: !detectStandalone(),
    };
    notify();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    currentState = {
      canInstall: false,
      isStandalone: true,
      isInstalling: false,
    };
    notify();
  });
}

export function subscribePwaInstall(
  listener: (state: PwaInstallState) => void
): () => void {
  initPwaInstallMonitor();
  subscribers.add(listener);
  listener(currentState);
  return () => {
    subscribers.delete(listener);
  };
}

export async function triggerPwaInstall(): Promise<'accepted' | 'dismissed' | 'unsupported'> {
  if (typeof window === 'undefined' || currentState.isInstalling) {
    return 'unsupported';
  }

  const nav = navigator as NavigatorWithInstall;
  if (!deferredPrompt && typeof nav.install !== 'function') {
    return 'unsupported';
  }

  currentState = { ...currentState, isInstalling: true };
  notify();

  try {
    // Path A: Progressive Web Install API (Chromium origin/native support)
    if (typeof nav.install === 'function' && !deferredPrompt) {
      await nav.install();
      currentState = {
        ...currentState,
        canInstall: false,
        isStandalone: detectStandalone(),
        isInstalling: false,
      };
      notify();
      return 'accepted';
    }

    // Path B: Legacy `beforeinstallprompt` fallback
    if (deferredPrompt) {
      const choice = await deferredPrompt.prompt();
      deferredPrompt = null;
      currentState = {
        ...currentState,
        canInstall: detectWebInstallApi(),
        isStandalone: choice?.outcome === 'accepted' ? true : detectStandalone(),
        isInstalling: false,
      };
      notify();
      return choice?.outcome ?? 'dismissed';
    }

    currentState = { ...currentState, isInstalling: false };
    notify();
    return 'unsupported';
  } catch {
    // Graceful cancellation / AbortError handling without breaking the UI
    currentState = {
      ...currentState,
      isInstalling: false,
      canInstall: !detectStandalone() && (detectWebInstallApi() || deferredPrompt !== null),
    };
    notify();
    return 'dismissed';
  }
}
