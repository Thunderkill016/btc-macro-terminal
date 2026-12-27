/**
 * ==============================================================================
 * Independent Cross-Worker Watchdog Alert (D1 SWR, Zero Migration)
 * ==============================================================================
 * Monitors Atoryn Cloud (`/api/status`) and BTC Macro Edge spot freshness from
 * `btc-macro-edge-worker` so even a stalled Durable Object alarm in Atoryn is
 * detected independently. Applies 15-minute hysteresis + 6-hour cooldown so
 * transient hiccups never spam Telegram DMs.
 */

import { readD1EdgeCache, writeD1EdgeCache } from '../core/edgeCache';
import type { Env } from '../core/types';
import { sendTelegramMessage } from '../telegram/telegramClient';

export const WATCHDOG_STATE_CACHE_KEY = 'atoryn_watchdog_alert_state_v1';
export const ATORYN_STATUS_URL = 'https://atoryn-audit.thunderkill016.workers.dev/api/status';

const UNHEALTHY_HOLD_MS = 15 * 60_000;
const ALERT_COOLDOWN_MS = 6 * 3600_000;
const SPOT_STALE_MS = 30 * 60_000;
const DEFAULT_OWNER_CHAT_ID = '1962417775';

export interface WatchdogProbeResult {
  reachable: boolean;
  atorynStatus: 'OK' | 'DEGRADED' | 'STALE' | 'UNREACHABLE';
  primaryMissing: string[];
  primaryBtcAgeSec: number | null;
  radarOkCount: number | null;
  radarRestrictedCount: number | null;
  radarErrorCount: number | null;
  edgeSpotAgeSec: number | null;
  errorDetail: string | null;
}

export interface WatchdogAlertState {
  healthy: boolean;
  unhealthySinceMs: number | null;
  alerting: boolean;
  lastAlertSentMs: number | null;
  lastCheckedMs: number;
  lastCheckedAtUtc: string;
  lastProbe: WatchdogProbeResult;
  reasons: string[];
}

export interface WatchdogStepOutcome {
  nextState: WatchdogAlertState;
  action: 'NONE' | 'ALERT' | 'RECOVERY';
  messageHtml: string | null;
}

export function classifyWatchdogHealth(probe: WatchdogProbeResult): {
  healthy: boolean;
  reasons: string[];
} {
  const reasons: string[] = [];
  if (!probe.reachable) {
    reasons.push(probe.errorDetail ? `Atoryn unreachable (${probe.errorDetail})` : 'Atoryn unreachable');
  } else {
    if (probe.atorynStatus === 'STALE') {
      reasons.push(`Atoryn status STALE (btcAge=${probe.primaryBtcAgeSec ?? 'n/a'}s)`);
    }
    if (probe.primaryMissing.length > 0) {
      reasons.push(`Atoryn missing: ${probe.primaryMissing.slice(0, 4).join(', ')}`);
    }
    // Restricted Telegram previews (no public t.me/s/ page) are expected, NOT incidents.
    if (typeof probe.radarErrorCount === 'number' && probe.radarErrorCount > 0) {
      reasons.push(`Radar fetch errors: ${probe.radarErrorCount}`);
    }
  }
  if (typeof probe.edgeSpotAgeSec === 'number' && probe.edgeSpotAgeSec * 1000 > SPOT_STALE_MS) {
    reasons.push(`Edge BTC spot stale (${probe.edgeSpotAgeSec}s)`);
  }
  return { healthy: reasons.length === 0, reasons };
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function evaluateWatchdogStep(
  prev: WatchdogAlertState | null,
  probe: WatchdogProbeResult,
  nowMs = Date.now()
): WatchdogStepOutcome {
  const { healthy, reasons } = classifyWatchdogHealth(probe);
  const nowUtc = new Date(nowMs).toISOString();

  if (healthy) {
    const wasAlerting = Boolean(prev?.alerting);
    const nextState: WatchdogAlertState = {
      healthy: true,
      unhealthySinceMs: null,
      alerting: false,
      lastAlertSentMs: prev?.lastAlertSentMs ?? null,
      lastCheckedMs: nowMs,
      lastCheckedAtUtc: nowUtc,
      lastProbe: probe,
      reasons: [],
    };
    if (!wasAlerting) {
      return { nextState, action: 'NONE', messageHtml: null };
    }
    const downMin = prev?.unhealthySinceMs
      ? Math.max(1, Math.round((nowMs - prev.unhealthySinceMs) / 60_000))
      : null;
    const messageHtml = [
      '<b>✅ ATORYN WATCHDOG · ĐÃ PHỤC HỒI</b>',
      `Hệ thống đã trở lại trạng thái <b>OK</b>${downMin ? ` sau ~${downMin} phút sự cố` : ''}.`,
      `• Primary btcAge: <code>${probe.primaryBtcAgeSec ?? 'n/a'}s</code>`,
      `• Radar: <code>${probe.radarOkCount ?? '?'}/12 OK</code> (${probe.radarRestrictedCount ?? 0} restricted, ${probe.radarErrorCount ?? 0} lỗi)`,
      `• Kiểm tra lúc: <code>${escapeHtml(nowUtc)}</code>`,
    ].join('\n');
    return { nextState, action: 'RECOVERY', messageHtml };
  }

  const unhealthySinceMs = prev && !prev.healthy && prev.unhealthySinceMs ? prev.unhealthySinceMs : nowMs;
  const elapsedMs = nowMs - unhealthySinceMs;
  const canSendAlert =
    elapsedMs >= UNHEALTHY_HOLD_MS &&
    (!prev?.lastAlertSentMs || nowMs - prev.lastAlertSentMs >= ALERT_COOLDOWN_MS);

  const nextState: WatchdogAlertState = {
    healthy: false,
    unhealthySinceMs,
    alerting: Boolean(prev?.alerting) || canSendAlert,
    lastAlertSentMs: canSendAlert ? nowMs : prev?.lastAlertSentMs ?? null,
    lastCheckedMs: nowMs,
    lastCheckedAtUtc: nowUtc,
    lastProbe: probe,
    reasons,
  };

  if (!canSendAlert) {
    return { nextState, action: 'NONE', messageHtml: null };
  }

  const heldMin = Math.round(elapsedMs / 60_000);
  const messageHtml = [
    '<b>🚨 ATORYN WATCHDOG · CẢNH BÁO HỆ THỐNG</b>',
    `Trạng thái bất thường kéo dài <b>${heldMin} phút</b>:`,
    ...reasons.map((r) => `• ${escapeHtml(r)}`),
    `• Radar: <code>${probe.radarOkCount ?? '?'} OK / ${probe.radarRestrictedCount ?? 0} restricted / ${probe.radarErrorCount ?? '?'} lỗi</code>`,
    `• Kiểm tra lúc: <code>${escapeHtml(nowUtc)}</code>`,
  ].join('\n');

  return { nextState, action: 'ALERT', messageHtml };
}

export async function probeAtorynWatchdog(
  edgeSpotTimestampMs: number | null,
  nowMs = Date.now(),
  fetcher: typeof fetch = fetch,
  atorynService?: Fetcher
): Promise<WatchdogProbeResult> {
  const edgeSpotAgeSec =
    typeof edgeSpotTimestampMs === 'number' && Number.isFinite(edgeSpotTimestampMs) && edgeSpotTimestampMs > 0
      ? Math.max(0, Math.round((nowMs - edgeSpotTimestampMs) / 1000))
      : null;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = atorynService
      ? await atorynService.fetch(`https://atoryn-audit.internal/api/status?_=${nowMs}`, {
          signal: ctrl.signal,
          headers: { Accept: 'application/json' },
        })
      : await fetcher(`${ATORYN_STATUS_URL}?_=${nowMs}`, {
          signal: ctrl.signal,
          headers: { Accept: 'application/json' },
        });
    if (!res.ok) {
      return {
        reachable: false,
        atorynStatus: 'UNREACHABLE',
        primaryMissing: [],
        primaryBtcAgeSec: null,
        radarOkCount: null,
        radarRestrictedCount: null,
        radarErrorCount: null,
        edgeSpotAgeSec,
        errorDetail: `HTTP ${res.status}`,
      };
    }
    const json: any = await res.json();
    const prim = json?.checks?.primary || {};
    const rad = json?.checks?.radar || {};
    const statusRaw = String(json?.status || 'DEGRADED').toUpperCase();
    const atorynStatus: WatchdogProbeResult['atorynStatus'] =
      statusRaw === 'OK' || statusRaw === 'DEGRADED' || statusRaw === 'STALE' ? statusRaw : 'DEGRADED';

    return {
      reachable: true,
      atorynStatus,
      primaryMissing: Array.isArray(prim.missing) ? prim.missing.map(String) : [],
      primaryBtcAgeSec: typeof prim.btcAgeSec === 'number' ? prim.btcAgeSec : null,
      radarOkCount: typeof rad.okCount === 'number' ? rad.okCount : null,
      radarRestrictedCount: typeof rad.restrictedCount === 'number' ? rad.restrictedCount : null,
      radarErrorCount: typeof rad.errorCount === 'number' ? rad.errorCount : null,
      edgeSpotAgeSec,
      errorDetail: null,
    };
  } catch (err: any) {
    return {
      reachable: false,
      atorynStatus: 'UNREACHABLE',
      primaryMissing: [],
      primaryBtcAgeSec: null,
      radarOkCount: null,
      radarRestrictedCount: null,
      radarErrorCount: null,
      edgeSpotAgeSec,
      errorDetail: String(err?.name === 'AbortError' ? 'timeout' : err?.message || 'fetch_error').slice(0, 48),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function evaluateWatchdogAlertCron(
  env: Env,
  edgeSpotTimestampMs: number | null,
  nowMs = Date.now(),
  fetcher: typeof fetch = fetch
): Promise<WatchdogStepOutcome> {
  const prevRow = await readD1EdgeCache<WatchdogAlertState>(env.DB, WATCHDOG_STATE_CACHE_KEY).catch(() => null);
  const probe = await probeAtorynWatchdog(edgeSpotTimestampMs, nowMs, fetcher, env.ATORYN);
  const outcome = evaluateWatchdogStep(prevRow?.data ?? null, probe, nowMs);

  const ownerChatId = env.TELEGRAM_ADMIN_CHAT_ID?.trim() || DEFAULT_OWNER_CHAT_ID;
  if (outcome.action !== 'NONE' && outcome.messageHtml && env.TELEGRAM_BOT_TOKEN) {
    const sent = await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, ownerChatId, outcome.messageHtml).catch(
      () => false
    );
    if (!sent && outcome.action === 'ALERT') {
      // Allow retry on the next cron cycle if Telegram delivery failed
      outcome.nextState.lastAlertSentMs = prevRow?.data?.lastAlertSentMs ?? null;
      outcome.nextState.alerting = Boolean(prevRow?.data?.alerting);
    }
  }

  await writeD1EdgeCache(env.DB, WATCHDOG_STATE_CACHE_KEY, outcome.nextState).catch(() => {});
  return outcome;
}

export async function readWatchdogStatusSummary(env: Env) {
  const row = await readD1EdgeCache<WatchdogAlertState>(env.DB, WATCHDOG_STATE_CACHE_KEY).catch(() => null);
  if (!row?.data) {
    return {
      status: 'WARMING',
      healthy: null,
      alerting: false,
      lastCheckedAtUtc: null,
      reasons: [],
      probe: null,
    };
  }
  const s = row.data;
  return {
    status: s.healthy ? 'OK' : s.alerting ? 'ALERTING' : 'WATCHING_DEGRADED',
    healthy: s.healthy,
    alerting: s.alerting,
    unhealthySinceUtc: s.unhealthySinceMs ? new Date(s.unhealthySinceMs).toISOString() : null,
    lastAlertSentUtc: s.lastAlertSentMs ? new Date(s.lastAlertSentMs).toISOString() : null,
    lastCheckedAtUtc: s.lastCheckedAtUtc,
    reasons: s.reasons,
    probe: s.lastProbe,
  };
}
