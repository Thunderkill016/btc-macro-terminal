/**
 * Full-Session Core Web Vitals & Long Animation Frame (LoAF) Telemetry
 * Implements Baseline `PerformanceObserver` instrumentation and a safe
 * `fetchLater()` fallback polyfill using `visibilitychange` + `pagehide` + `keepalive`.
 */

import { schedulePrioritizedTask } from './modernScheduler';
import { EDGE_WORKER_BASE } from './edgeConfig';

export interface WebVitalsSnapshot {
  lcpMs: number | null;
  inpMs: number | null;
  cls: number;
  loafCount: number;
  swStatus: 'active' | 'registering' | 'unsupported';
  fetchLaterNative: boolean;
  updatedAt: number;
}

export interface FetchLaterResult {
  readonly activated: boolean;
}

type FetchLaterFn = (
  input: RequestInfo | URL,
  init?: RequestInit & { activateAfter?: number }
) => FetchLaterResult;

let currentSnapshot: WebVitalsSnapshot = {
  lcpMs: null,
  inpMs: null,
  cls: 0,
  loafCount: 0,
  swStatus: 'unsupported',
  fetchLaterNative: false,
  updatedAt: Date.now(),
};

const listeners = new Set<(snap: WebVitalsSnapshot) => void>();
let telemetryStarted = false;
let sessionStartPerf = typeof performance !== 'undefined' ? performance.now() : 0;
let telemetryBeaconSent = false;

function notifyListeners() {
  currentSnapshot = {
    ...currentSnapshot,
    updatedAt: Date.now(),
  };
  for (const listener of listeners) {
    listener(currentSnapshot);
  }
}

export function getWebVitalsSnapshot(): WebVitalsSnapshot {
  return currentSnapshot;
}

export function subscribeWebVitals(
  listener: (snap: WebVitalsSnapshot) => void
): () => void {
  listeners.add(listener);
  listener(currentSnapshot);
  return () => {
    listeners.delete(listener);
  };
}

export function updateServiceWorkerStatus(
  status: WebVitalsSnapshot['swStatus']
): void {
  if (currentSnapshot.swStatus === status) return;
  currentSnapshot.swStatus = status;
  notifyListeners();
}

/**
 * Installs a standards-aligned `fetchLater` fallback when the browser does not
 * natively support `globalThis.fetchLater`.
 */
export function ensureFetchLaterPolyfill(): boolean {
  const g = globalThis as typeof globalThis & { fetchLater?: FetchLaterFn };
  const isNative = typeof g.fetchLater === 'function';

  g.fetchLater ??= function fetchLaterPolyfill(
    input: RequestInfo | URL,
    init: RequestInit & { activateAfter?: number } = {}
  ): FetchLaterResult {
    let activated = false;
    const { activateAfter, ...fetchInit } = init;
    const controller = new AbortController();

    if (init.signal) {
      if (init.signal.aborted) {
        return { activated: false };
      }
      init.signal.addEventListener('abort', () => controller.abort(), {
        once: true,
      });
    }

    const send = () => {
      if (activated || controller.signal.aborted) return;
      activated = true;
      cleanup();
      try {
        void fetch(input, {
          ...fetchInit,
          keepalive: true,
          signal: controller.signal,
        }).catch(() => undefined);
      } catch {
        // Ignore beacon failures during unload
      }
    };

    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        send();
      }
    };

    const timeoutId =
      activateAfter !== undefined ? setTimeout(send, activateAfter) : undefined;

    function cleanup() {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (typeof globalThis.removeEventListener === 'function') {
        globalThis.removeEventListener('pagehide', send);
      }
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    if (typeof globalThis.addEventListener === 'function') {
      globalThis.addEventListener('pagehide', send);
    }

    return {
      get activated() {
        return activated;
      },
    };
  };

  return isNative;
}

function isLocalhostOrigin(): boolean {
  if (typeof window === 'undefined') return true;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

const TELEMETRY_ENDPOINT = `${EDGE_WORKER_BASE}/api/telemetry`;

function createTelemetryRequest(
  eventName: 'session_end' | 'page_load'
): RequestInit {
  const payload = {
    event: eventName,
    path: typeof window !== 'undefined' ? window.location.pathname : '/',
    lcpMs: currentSnapshot.lcpMs,
    inpMs: currentSnapshot.inpMs,
    cls: Number(currentSnapshot.cls.toFixed(4)),
    loafCount: currentSnapshot.loafCount,
    durationMs: Math.round(
      (typeof performance !== 'undefined' ? performance.now() : 0) - sessionStartPerf
    ),
    ts: Date.now(),
  };

  return {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
    body: JSON.stringify(payload),
  };
}

/**
 * Starts native Web Vitals PerformanceObservers (LCP, CLS, INP, LoAF) and
 * schedules full-session telemetry with `fetchLater()` on deployed origins.
 */
export function startWebVitalsTelemetry(): void {
  if (telemetryStarted || typeof window === 'undefined') return;
  telemetryStarted = true;
  sessionStartPerf = typeof performance !== 'undefined' ? performance.now() : 0;

  const isNativeFetchLater = ensureFetchLaterPolyfill();
  currentSnapshot.fetchLaterNative = isNativeFetchLater;
  notifyListeners();

  if (typeof PerformanceObserver === 'undefined') return;

  // 1. Largest Contentful Paint (LCP)
  try {
    const lcpObserver = new PerformanceObserver((list) => {
      const entries = list.getEntries();
      const last = entries[entries.length - 1];
      if (last) {
        currentSnapshot.lcpMs = Math.round(last.startTime);
        notifyListeners();
      }
    });
    lcpObserver.observe({ type: 'largest-contentful-paint', buffered: true });
  } catch {
    // Entry type unsupported in this environment
  }

  // 2. Cumulative Layout Shift (CLS - session window approximation)
  try {
    let clsValue = 0;
    const clsObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as Array<
        PerformanceEntry & { hadRecentInput?: boolean; value?: number }
      >) {
        if (!entry.hadRecentInput && typeof entry.value === 'number') {
          clsValue += entry.value;
        }
      }
      currentSnapshot.cls = Number(clsValue.toFixed(4));
      notifyListeners();
    });
    clsObserver.observe({ type: 'layout-shift', buffered: true });
  } catch {
    // Entry type unsupported
  }

  // 3. Interaction to Next Paint (INP - worst responsiveness latency observed)
  try {
    let worstInp = 0;
    const inpObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as Array<
        PerformanceEntry & { interactionId?: number; duration: number }
      >) {
        if ((entry.interactionId ?? 0) > 0 && entry.duration > worstInp) {
          worstInp = entry.duration;
        }
      }
      if (worstInp > 0) {
        currentSnapshot.inpMs = Math.round(worstInp);
        notifyListeners();
      }
    });
    inpObserver.observe({
      type: 'event',
      buffered: true,
      durationThreshold: 16,
    } as PerformanceObserverInit & { durationThreshold?: number });
  } catch {
    // Entry type unsupported
  }

  // 4. Long Animation Frames (LoAF)
  try {
    const loafObserver = new PerformanceObserver((list) => {
      const count = list.getEntries().length;
      if (count > 0) {
        currentSnapshot.loafCount += count;
        notifyListeners();
      }
    });
    loafObserver.observe({ type: 'long-animation-frame', buffered: true });
  } catch {
    // Entry type unsupported
  }

  // 5. Queue full-session telemetry via fetchLater at low background priority on live origins
  if (!isLocalhostOrigin()) {
    void schedulePrioritizedTask(
      () => {
        if (telemetryBeaconSent) return;
        const g = globalThis as typeof globalThis & { fetchLater?: FetchLaterFn };
        if (typeof g.fetchLater !== 'function') return;

        telemetryBeaconSent = true;
        let pendingController: AbortController | null = null;
        let lastResult: FetchLaterResult | null = null;

        const queueReport = () => {
          if (lastResult?.activated) return;
          pendingController?.abort();
          pendingController = new AbortController();
          try {
            lastResult =
              g.fetchLater?.(TELEMETRY_ENDPOINT, {
                ...createTelemetryRequest('session_end'),
                signal: pendingController.signal,
              }) ?? null;
          } catch {
            // Best-effort telemetry only
          }
        };

        queueReport();
        const intervalId = window.setInterval(() => {
          if (document.visibilityState === 'visible') {
            queueReport();
          }
        }, 15000);
        window.addEventListener('pagehide', () => window.clearInterval(intervalId), {
          once: true,
        });
      },
      { priority: 'background' }
    );
  }
}
