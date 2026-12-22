/**
 * Centralized Edge Worker base URL configuration (SSOT across all client services).
 * Override via VITE_EDGE_WORKER_URL in .env / Cloudflare build environment when staging.
 * On production btc.thunderkill016.workers.dev, use same-origin ('') so all /api/*
 * calls flow through the unified frontend Worker -> EDGE_WORKER Service Binding.
 */
const envUrl =
  typeof import.meta !== 'undefined' &&
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_EDGE_WORKER_URL;

function resolveDefaultEdgeBase(): string {
  if (typeof window !== 'undefined') {
    const host = window.location.hostname.toLowerCase();
    if (
      host === 'btc.thunderkill016.workers.dev' ||
      host.endsWith('.btc.thunderkill016.workers.dev')
    ) {
      return '';
    }
  }
  return 'https://btc-macro-edge-worker.thunderkill016.workers.dev';
}

export const EDGE_WORKER_BASE: string =
  typeof envUrl === 'string' && envUrl.trim().length > 0
    ? envUrl.trim().replace(/\/+$/, '')
    : resolveDefaultEdgeBase();
