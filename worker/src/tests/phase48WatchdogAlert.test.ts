import { describe, expect, it, vi } from 'vitest';
import {
  classifyWatchdogHealth,
  evaluateWatchdogStep,
  probeAtorynWatchdog,
  type WatchdogProbeResult,
} from '../cron/watchdogAlert';

const okProbe: WatchdogProbeResult = {
  reachable: true,
  atorynStatus: 'OK',
  primaryMissing: [],
  primaryBtcAgeSec: 120,
  radarOkCount: 9,
  radarRestrictedCount: 3,
  radarErrorCount: 0,
  edgeSpotAgeSec: 60,
  errorDetail: null,
};

const staleProbe: WatchdogProbeResult = {
  ...okProbe,
  atorynStatus: 'STALE',
  primaryBtcAgeSec: 2400,
};

describe('phase48 cross-worker watchdog alert hysteresis', () => {
  it('treats restricted Radar channels (errorCount=0) as healthy with zero false alarm', () => {
    const res = classifyWatchdogHealth(okProbe);
    expect(res.healthy).toBe(true);
    expect(res.reasons).toEqual([]);
  });

  it('requires 15 minutes continuous unhealthy before alerting and enforces 6h cooldown', () => {
    const t0 = 1_798_300_000_000;
    const s1 = evaluateWatchdogStep(null, staleProbe, t0);
    expect(s1.action).toBe('NONE');
    expect(s1.nextState.healthy).toBe(false);
    expect(s1.nextState.alerting).toBe(false);

    // 10 minutes later: still holding (no flapping spam)
    const s2 = evaluateWatchdogStep(s1.nextState, staleProbe, t0 + 10 * 60_000);
    expect(s2.action).toBe('NONE');
    expect(s2.nextState.alerting).toBe(false);

    // 16 minutes later: fires exactly 1 ALERT
    const s3 = evaluateWatchdogStep(s2.nextState, staleProbe, t0 + 16 * 60_000);
    expect(s3.action).toBe('ALERT');
    expect(s3.nextState.alerting).toBe(true);
    expect(s3.messageHtml).toContain('CẢNH BÁO HỆ THỐNG');
    expect(s3.messageHtml).toContain('STALE');

    // 2 hours later: suppressed by 6h cooldown
    const s4 = evaluateWatchdogStep(s3.nextState, staleProbe, t0 + 2 * 3600_000);
    expect(s4.action).toBe('NONE');
    expect(s4.nextState.alerting).toBe(true);

    // 7 hours later: cooldown elapsed, sends reminder
    const s5 = evaluateWatchdogStep(s4.nextState, staleProbe, t0 + 7 * 3600_000);
    expect(s5.action).toBe('ALERT');
  });

  it('sends exactly one RECOVERY message when returning OK after active alert', () => {
    const t0 = 1_798_300_000_000;
    const errProbe: WatchdogProbeResult = {
      ...okProbe,
      radarErrorCount: 2,
      atorynStatus: 'DEGRADED',
    };
    const s1 = evaluateWatchdogStep(null, errProbe, t0);
    const s2 = evaluateWatchdogStep(s1.nextState, errProbe, t0 + 20 * 60_000);
    expect(s2.action).toBe('ALERT');

    const s3 = evaluateWatchdogStep(s2.nextState, okProbe, t0 + 35 * 60_000);
    expect(s3.action).toBe('RECOVERY');
    expect(s3.nextState.healthy).toBe(true);
    expect(s3.nextState.alerting).toBe(false);
    expect(s3.messageHtml).toContain('ĐÃ PHỤC HỒI');

    // Subsequent OK stays silent
    const s4 = evaluateWatchdogStep(s3.nextState, okProbe, t0 + 40 * 60_000);
    expect(s4.action).toBe('NONE');
  });

  it('uses ATORYN Service Binding fetcher instead of global fetch when provided', async () => {
    const globalSpy = vi.fn(() => Promise.reject(new Error('global fetch should not be called')));
    const serviceFetch = vi.fn(async () =>
      Response.json({
        ok: true,
        status: 'OK',
        checks: {
          primary: { status: 'OK', btcAgeSec: 95, missing: [] },
          radar: { okCount: 9, restrictedCount: 3, errorCount: 0, totalCount: 12 },
        },
      })
    );
    const service = { fetch: serviceFetch } as unknown as Fetcher;
    const nowMs = 1_798_300_000_000;
    const probe = await probeAtorynWatchdog(nowMs - 60_000, nowMs, globalSpy as any, service);
    expect(globalSpy).not.toHaveBeenCalled();
    expect(serviceFetch).toHaveBeenCalledTimes(1);
    expect(probe.reachable).toBe(true);
    expect(probe.atorynStatus).toBe('OK');
    expect(probe.primaryBtcAgeSec).toBe(95);
    expect(probe.radarOkCount).toBe(9);
    expect(probe.radarRestrictedCount).toBe(3);
    expect(probe.radarErrorCount).toBe(0);
    expect(probe.edgeSpotAgeSec).toBe(60);
  });
});
