import { describe, expect, it, beforeEach } from 'vitest';
import { vi } from 'vitest';
vi.mock('../lib/useCanonicalSnapshot', async () => {
  const { canonicalFixture } = await import('./canonicalFixture');
  return { readCanonicalSnapshot: () => canonicalFixture() };
});
import { useTerminalStore } from '../store/useTerminalStore';
import { useTickerStore } from '../store/useTickerStore';
import {
  getCatalystCountdownDays,
  MACRO_CATALYSTS,
} from '../lib/macroCatalysts';
import {
  buildExact3Tiers,
  buildSsotAiSnapshotFromState,
} from '../lib/ssotSnapshot';
import {
  executeGetV3Plan,
  formatTargetCloseLabel,
  normalizeNavigateRouteTarget,
} from '../ai/tools';
import { buildAiSystemPrompt } from '../ai/systemPrompt';
import {
  collectTerminalTelemetrySnapshot,
  executeClientQuantTool,
} from '../infrastructure/ai/quantAiAgent';
import { buildQuantSystemPrompt } from '../../worker/src/aiQuantAgent';

describe('Phase 28: AI Copilot SSOT Hardening, Exact 3 Tiers & MacroCatalystStrip', () => {
  beforeEach(() => {
    useTickerStore.setState((prev) => ({
      ...prev,
      ticker: { ...prev.ticker, price: 69135 },
    }));
    useTerminalStore.setState({
      activeTab: 'valuation',
      userBaseBudget: 500,
      dcaFrequency: 'weekly',
      activeChartContext: null,
      aiContextMetric: null,
    });
  });

  it('guarantees exact $1 sum in buildExact3Tiers for odd weekly budgets like $59', () => {
    for (const total of [59, 87, 101, 375, 1000]) {
      const tiers = buildExact3Tiers(total, 69135);
      expect(
        tiers.spotNow.usd + tiers.limitPullback.usd + tiers.limitDeepFloor.usd
      ).toBe(total);
    }
  });

  it('returns null from buildSsotAiSnapshotFromState and blocks tools when liveSpot <= 0 (zero fake 66800/69500 fallback)', () => {
    useTickerStore.setState((prev) => ({
      ...prev,
      ticker: { ...prev.ticker, price: 0 },
    }));
    useTerminalStore.setState({
      liveCoinMetrics: {
        realizedPrice: 54000,
        mvrv: 1,
        priceUsd: 0,
        time: new Date().toISOString(),
      } as any,
    });

    const ssot = buildSsotAiSnapshotFromState(useTerminalStore.getState());
    expect(ssot).toBeNull();
    expect(() => executeGetV3Plan(ssot)).toThrow(/LIVE_SPOT_UNAVAILABLE/);

    const v3ToolOut = executeClientQuantTool('get_v3_execution_plan', {});
    expect(v3ToolOut.data.error).toBe('LIVE_SPOT_UNAVAILABLE');
  });

  it('executes get_v3_execution_plan cleanly with STAGED_DCA_CARD and exact tier sums when live Spot is present', () => {
    const ssot = buildSsotAiSnapshotFromState(useTerminalStore.getState());
    expect(ssot).not.toBeNull();
    const payload = executeGetV3Plan(ssot);
    expect(payload.status).toBe('OK');
    expect(payload.uiWidget.type).toBe('STAGED_DCA_CARD');
    const orderSum = payload.uiWidget.orders.reduce((s, o) => s + o.amountUsd, 0);
    expect(orderSum).toBe(payload.weeklyBudgetUsd);

    const toolRes = executeClientQuantTool('get_v3_execution_plan', {});
    expect(toolRes.data.status).toBe('OK');
    expect((toolRes.data.uiWidget as any).type).toBe('STAGED_DCA_CARD');
  });

  it('fixes directional target close labels & normalizes /candles -> /market navigation log', () => {
    expect(formatTargetCloseLabel(60000, 69135, true)).toBe('Đóng nến dưới mốc');
    expect(formatTargetCloseLabel(85000, 69135, true)).toBe('Đóng nến vượt mốc');
    expect(formatTargetCloseLabel(60000, 69135, false)).toBe('Close Below Target');

    const navInfo = normalizeNavigateRouteTarget('candles');
    expect(navInfo).toEqual({ targetTab: 'candles', routePath: '/market' });

    const navOut = executeClientQuantTool('navigate_terminal', { tab: 'candles' });
    expect(navOut.summary).toBe('Switched view -> /market');
    expect(navOut.data.routePath).toBe('/market');
  });

  it('propagates structured activeChartContext from chart "Hỏi AI" into telemetry & prompts', () => {
    const store = useTerminalStore.getState();
    store.openAiWithContext({
      prompt: 'Phân tích MVRV Z-Score (365D) = -0.48σ trên khung 1Y',
      activeChartContext: {
        route: '/onchain',
        chartTitle: 'Biểu Đồ Lịch Sử On-Chain (365D CoinMetrics)',
        metricName: 'MVRV Z-Score (365D)',
        metricValue: '-0.48σ',
        timeframe: '1Y',
        statusLabel: 'Vùng Tích Lũy (<0.5σ)',
      },
    });

    const telemetry = collectTerminalTelemetrySnapshot();
    const json = JSON.stringify(telemetry);
    expect(json.length).toBeLessThan(8000);
    expect((telemetry.activeChartContext as any)?.metricName).toBe('MVRV Z-Score (365D)');
    expect((telemetry.activeChartContext as any)?.metricValue).toBe('-0.48σ');
    expect((telemetry.activeChartContext as any)?.timeframe).toBe('1Y');

    const workerSysPrompt = buildQuantSystemPrompt('vi', telemetry, 'pro');
    expect(workerSysPrompt).toContain('MVRV Z-Score (365D)');
    expect(workerSysPrompt).toContain('-0.48σ');
    expect(workerSysPrompt).toContain('0% Đòn bẩy / Cấm Margin & Futures');
  });

  it('enforces Hard Gate Lock & Simple Mode plain-Vietnamese constraints in buildAiSystemPrompt', () => {
    const ssot = buildSsotAiSnapshotFromState(useTerminalStore.getState())!;
    expect(ssot).not.toBeNull();
    ssot.hardGateActive = true;
    ssot.effectiveMultiplier = 0.75;
    ssot.rawKellyMultiplier = 1.45;
    ssot.banLeverage = true;
    ssot.activeChartContext = {
      route: '/onchain',
      chartTitle: 'On-Chain Studio',
      metricName: 'MVRV Z-Score (365D)',
      metricValue: '-0.48σ',
      timeframe: '1Y',
    };

    const proPrompt = buildAiSystemPrompt(ssot, 'pro', 'vi');
    expect(proPrompt).toContain('effectiveMultiplier = 0.75x');
    expect(proPrompt).toContain('MUA TẤN CÔNG');
    expect(proPrompt).toContain('0% Đòn bẩy / Cấm Margin & Futures');
    expect(proPrompt).toContain('downsideLongLiqUsd < Spot');
    expect(proPrompt).toContain('Fed FOMC 09/12');

    const simplePrompt = buildAiSystemPrompt(ssot, 'simple', 'vi');
    expect(simplePrompt).toContain('TIẾNG VIỆT BÌNH DÂN 100%');
    expect(simplePrompt).toContain('ACTIVE_CHART_CONTEXT');
    expect(simplePrompt).toContain('MVRV Z-Score (365D)');
  });

  it('computes accurate MacroCatalystStrip dates and countdowns for Fed / CPI / BOJ', () => {
    const refNow = new Date('2026-12-08T12:00:00Z');
    const fed = MACRO_CATALYSTS.find((c) => c.id === 'fed-fomc-2026-12');
    const cpi = MACRO_CATALYSTS.find((c) => c.id === 'us-cpi-2026-12');
    const boj = MACRO_CATALYSTS.find((c) => c.id === 'boj-2026-12');

    expect(fed?.dateIso).toBe('2026-12-09');
    expect(cpi?.dateIso).toBe('2026-12-10');
    expect(boj?.dateIso).toBe('2026-12-18');

    expect(getCatalystCountdownDays(fed!.dateIso, refNow)).toBe(1);
    expect(getCatalystCountdownDays(cpi!.dateIso, refNow)).toBe(2);
    expect(getCatalystCountdownDays(boj!.dateIso, refNow)).toBe(10);
  });
});
