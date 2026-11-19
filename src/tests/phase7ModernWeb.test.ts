import { describe, it, expect } from 'vitest';
import { schedulePrioritizedTask, yieldToMain } from '../lib/modernScheduler';
import {
  ensureFetchLaterPolyfill,
  getWebVitalsSnapshot,
  updateServiceWorkerStatus,
} from '../lib/webVitalsMonitor';
import { getNavigationDirection } from '../lib/router';
import { triggerPwaInstall } from '../lib/pwaInstall';
import { executeQuantWorkerTaskSync } from '../workers/quantWorker';
import { runBacktest } from '../domain/quant/backtester';
import { HISTORICAL_DAILY_CANDLES } from '../data/historicalMultiCycleCandles';
import type { BacktestParams, BacktestResult } from '../types';

describe('Phase 7: Cutting-Edge 2026 Web Platform Upgrades', () => {
  it('computes directional SPA View Transition orientation accurately across the 5 ordered routes', () => {
    expect(getNavigationDirection('valuation', 'models')).toBe('forward');
    expect(getNavigationDirection('valuation', 'research')).toBe('forward');
    expect(getNavigationDirection('models', 'portfolio')).toBe('forward');
    expect(getNavigationDirection('research', 'valuation')).toBe('backward');
    expect(getNavigationDirection('candles', 'models')).toBe('backward');
    expect(getNavigationDirection('portfolio', 'portfolio')).toBe('forward');
  });

  it('schedules prioritized tasks cleanly and supports AbortSignal cancellation & yieldToMain', async () => {
    const executionOrder: string[] = [];

    await schedulePrioritizedTask(
      () => executionOrder.push('background'),
      { priority: 'background' }
    );
    await schedulePrioritizedTask(
      () => executionOrder.push('user-visible'),
      { priority: 'user-visible' }
    );
    await schedulePrioritizedTask(
      () => executionOrder.push('user-blocking'),
      { priority: 'user-blocking' }
    );

    expect(executionOrder).toContain('background');
    expect(executionOrder).toContain('user-visible');
    expect(executionOrder).toContain('user-blocking');

    const controller = new AbortController();
    controller.abort(new Error('Cancelled by user'));
    await expect(
      schedulePrioritizedTask(() => 'should-not-run', { signal: controller.signal })
    ).rejects.toThrow();

    await expect(yieldToMain()).resolves.toBeUndefined();
  });

  it('provides a resilient fetchLater() fallback polyfill, SW status tracking, and Web Vitals snapshot structure', () => {
    ensureFetchLaterPolyfill();
    const g = globalThis as typeof globalThis & {
      fetchLater?: (
        input: RequestInfo | URL,
        init?: RequestInit & { activateAfter?: number }
      ) => { readonly activated: boolean };
    };

    expect(typeof g.fetchLater).toBe('function');

    const aborted = new AbortController();
    aborted.abort();
    const res = g.fetchLater!('/api/telemetry', {
      method: 'POST',
      body: '{}',
      signal: aborted.signal,
    });
    expect(res.activated).toBe(false);

    updateServiceWorkerStatus('active');
    const snap = getWebVitalsSnapshot();
    expect(typeof snap.cls).toBe('number');
    expect(typeof snap.loafCount).toBe('number');
    expect(snap.swStatus).toBe('active');
    updateServiceWorkerStatus('unsupported');
  });

  it('returns unsupported safely when triggering PWA install in non-DOM test environments', async () => {
    await expect(triggerPwaInstall()).resolves.toBe('unsupported');
  });

  it('maintains 100% parity between worker RUN_BACKTEST handler and synchronous runBacktest', () => {
    const params: BacktestParams = {
      startDate: '2023-01-01',
      endDate: '2026-11-08',
      monthlyBudgetUsd: 1000,
      strategy: 'DYNAMIC_CONFLUENCE_DCA',
      frequency: 'monthly',
      exchangeFeeRate: 0.001,
      p2pSpreadRate: 0.005,
      sjcGoldAnnualReturn: 0.142,
      sjcPhysicalSpread: 0.015,
      vndBankAnnualRate: 0.06,
      vndInflationRate: 0.038,
    };

    const sampleCandles = HISTORICAL_DAILY_CANDLES.slice(-400);
    const direct = runBacktest(params, sampleCandles);
    const workerSync = executeQuantWorkerTaskSync({
      id: 'test-backtest-parity',
      type: 'RUN_BACKTEST',
      payload: { params, candles: sampleCandles },
    }) as BacktestResult;

    expect(workerSync.btcPortfolio.totalInvestedUsd).toBe(direct.btcPortfolio.totalInvestedUsd);
    expect(workerSync.btcPortfolio.totalBtcAccumulated).toBe(
      direct.btcPortfolio.totalBtcAccumulated
    );
    expect(workerSync.btcPortfolio.currentValueUsd).toBe(direct.btcPortfolio.currentValueUsd);
  });
});
