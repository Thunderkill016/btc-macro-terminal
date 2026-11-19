/**
 * Centralized Edge Worker base URL configuration (SSOT across all client services).
 * Override via VITE_EDGE_WORKER_URL in .env / Cloudflare build environment when staging.
 */
const envUrl =
  typeof import.meta !== 'undefined' &&
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_EDGE_WORKER_URL;

export const EDGE_WORKER_BASE: string =
  typeof envUrl === 'string' && envUrl.trim().length > 0
    ? envUrl.trim().replace(/\/+$/, '')
    : 'https://btc-macro-edge-worker.thunderkill016.workers.dev';
