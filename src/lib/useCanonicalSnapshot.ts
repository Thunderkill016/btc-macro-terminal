import { useSyncExternalStore } from 'react';
import { parseCanonical, type CanonicalSnapshot } from '../domain/quant/canonicalSnapshot';

function bootstrap() {
  if (typeof document === 'undefined') return null;
  try {
    return parseCanonical(JSON.parse(document.getElementById('btc-ssr-snapshot')?.textContent || '{}').canonical_snapshot);
  } catch { return null; }
}

let current = bootstrap();
const listeners = new Set<() => void>();
let controller: AbortController | null = null;
let timer: number | undefined;
let checked = current ? Date.parse(current.generatedAt) : 0;
const interval = 60_000;
async function refresh() {
  if (document.hidden || controller || Date.now() - checked < interval) return;
  const request = new AbortController();
  controller = request;
  try {
    const response = await fetch('/api/v1/canonical', { credentials:'omit', cache:'no-store',
      signal: AbortSignal.any([request.signal,AbortSignal.timeout(10_000)]) });
    if (!response.ok) return;
    const next = parseCanonical(await response.json());
    if (!next || request.signal.aborted) return;
    checked = Date.now();
    if (!current || next.generatedAt > current.generatedAt) {
      current = next;
      listeners.forEach(listener => listener());
    }
  } catch { /* Keep original observation times on a failed refresh. */ }
  finally { if (controller === request) controller = null; }
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    void refresh();
    timer = window.setInterval(refresh,60_000);
    document.addEventListener('visibilitychange',refresh);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange',refresh);
      controller?.abort();
      controller = null;
    }
  };
}
export function readCanonicalSnapshot() { return current; }
export function useCanonicalSnapshot(): CanonicalSnapshot | null {
  return useSyncExternalStore(subscribe,readCanonicalSnapshot,()=>null);
}
