import { beforeEach, describe, expect, it } from 'vitest';
import { vi } from 'vitest';
vi.mock('../lib/useCanonicalSnapshot', async () => {
  const { canonicalFixture } = await import('./canonicalFixture');
  return { readCanonicalSnapshot: () => canonicalFixture() };
});
import { useTerminalStore } from '../store/useTerminalStore';
import { useTickerStore } from '../store/useTickerStore';
import { buildSsotAiSnapshotFromState } from '../lib/ssotSnapshot';
import { collectTerminalTelemetrySnapshot } from '../infrastructure/ai/quantAiAgent';
import { buildAiSystemPrompt as buildFrontendPrompt } from '../ai/systemPrompt';
import { extractWorkerSsotFromTelemetry } from '../../worker/src/shared/ssotSnapshot';
import { buildAiSystemPrompt as buildWorkerPrompt } from '../../worker/src/ai/systemPrompt';
import { buildDeterministicSsotReply } from '../../worker/src/ai/resilientChat';
import { resolveFedNetLiquidity } from '../../worker/src/services/fredMacroService';

describe('Phase 31 Layer 2: Automated SSOT Parity & 3-Scenario AI Contract', () => {
  beforeEach(() => {
    useTickerStore.setState((prev) => ({
      ...prev,
      ticker: { ...prev.ticker, price: 47480 },
    }));
    useTerminalStore.setState({
      activeTab: 'valuation',
      userBaseBudget: 500,
      dcaFrequency: 'weekly',
      experienceMode: 'pro',
      locale: 'vi',
      activeChartContext: null,
      aiContextMetric: null,
      fredMacro: {
        usM2Billions: 23413.9,
        usM2YoYPct: 6.2,
        usM23mAnnPct: 6.8,
        usM2Date: '2026-10-01',
        fedWalclTrillions: 6.76,
        fedWalcl4wDeltaBillions: 12,
        fedWalclDate: '2026-12-03',
        fedTgaBillions: 950,
        fedRrpBillions: 160,
        fedNetLiquidityTrillions: 5.65,
        us10yYieldPct: 5.08,
        us10yDate: '2026-12-06',
        dxyBroadIndex: 122.65,
        dxy30dChangePct: 0.4,
        dxyDate: '2026-12-03',
        sofrPct: 3.91,
        iorbPct: 3.9,
        sofrIorbSpreadBps: 1,
        japan10yYieldPct: 2.783,
        usdJpyRate: 159.28,
        lynAldenCarryRegime: 'CALM_PLUMBING',
        m2History24M: [],
        source: 'fred_live_api',
        fetchedAtUtc: '2026-12-08T00:00:00Z',
      },
    });
  });

  it('maintains 0% SSOT parity drift between Frontend snapshot, Telemetry, and Worker extractor', () => {
    const feSsot = buildSsotAiSnapshotFromState(useTerminalStore.getState());
    expect(feSsot).not.toBeNull();
    const telemetry = collectTerminalTelemetrySnapshot();
    const workerSsot = extractWorkerSsotFromTelemetry(telemetry as Record<string, unknown>);

    expect(workerSsot).not.toBeNull();
    expect(workerSsot!.liveSpotUsd).toBe(feSsot!.liveSpotUsd);
    expect(workerSsot!.confluenceScore).toBe(feSsot!.heroScore);
    expect(workerSsot!.rawKellyMultiplier).toBe(feSsot!.rawKellyMultiplier);
    expect(workerSsot!.effectiveMultiplier).toBe(feSsot!.effectiveMultiplier);
    expect(workerSsot!.weeklyBudgetUsd).toBe(feSsot!.weeklyBudgetUsd);
    expect(workerSsot!.hardGateActive).toBe(feSsot!.hardGateActive);

    const feSum =
      feSsot!.tiers.spotNow.usd +
      feSsot!.tiers.limitPullback.usd +
      feSsot!.tiers.limitDeepFloor.usd;
    const wkSum =
      workerSsot!.tiers.spotNow.usd +
      workerSsot!.tiers.limitPullback.usd +
      workerSsot!.tiers.limitDeepFloor.usd;
    expect(feSum).toBe(feSsot!.weeklyBudgetUsd);
    expect(wkSum).toBe(workerSsot!.weeklyBudgetUsd);

    const expectedNetLiq = resolveFedNetLiquidity({
      walcl: 6.76,
      tga: 0.95,
      rrp: 0.16,
    });
    expect(expectedNetLiq).toBe(5.65);
  });

  it('passes 3 AI scenarios (Simple Overview, Pro Hard Gate, Derivatives Active Context) without conflicting rules', () => {
    // Scenario 1: Simple mode general guidance
    const ssot1 = buildSsotAiSnapshotFromState(useTerminalStore.getState())!;
    const wkSsot1 = extractWorkerSsotFromTelemetry(collectTerminalTelemetrySnapshot() as any)!;
    const feSimplePrompt = buildFrontendPrompt(ssot1, 'simple', 'vi');
    const wkSimpleReply = buildDeterministicSsotReply(wkSsot1, 'vi', 'simple');

    expect(feSimplePrompt).toContain(String(ssot1.weeklyBudgetUsd));
    expect(wkSimpleReply).toContain(`$${wkSsot1.liveSpotUsd.toLocaleString('en-US')}`);
    expect(wkSimpleReply).toContain(`$${wkSsot1.weeklyBudgetUsd}`);
    expect(wkSimpleReply).not.toContain('AGGRESSIVE_BUY');
    expect(wkSimpleReply).not.toContain('66,800');

    // Scenario 2: Pro mode with Hard Gate enforced
    const feProPrompt = buildFrontendPrompt(ssot1, 'pro', 'vi');
    const wkProPrompt = buildWorkerPrompt(wkSsot1, 'pro', 'vi');
    const wkProReply = buildDeterministicSsotReply(wkSsot1, 'vi', 'pro');
    if (ssot1.hardGateActive) {
      expect(feProPrompt).toContain('AGGRESSIVE_BUY'); // explicit prohibition rule
      expect(wkProPrompt).toContain('AGGRESSIVE_BUY'); // explicit prohibition rule
      expect(wkProReply).toContain('Hard Gate');
      expect(wkProReply).toContain(`${wkSsot1.effectiveMultiplier}×`);
    }

    // Scenario 3: Active chart context from /derivatives (Options Put/Call Walls & OI 30D Divergence)
    useTerminalStore.setState({
      activeTab: 'derivatives',
      activeChartContext: {
        route: '/derivatives',
        chartTitle: 'Put Wall / Max Pain / Call Wall',
        metricName: '25DEC26 Options Strikes',
        metricValue: 'Put $40,000 · Max Pain $61,000 · Call $100,000',
        timeframe: '25DEC26',
      },
    });
    const wkWithCtx = extractWorkerSsotFromTelemetry(collectTerminalTelemetrySnapshot() as any)!;
    const replyWithCtx = buildDeterministicSsotReply(wkWithCtx, 'vi', 'pro');
    expect(wkWithCtx.activeChartContext?.chartTitle).toBe('Put Wall / Max Pain / Call Wall');
    expect(replyWithCtx).toContain('Put Wall / Max Pain / Call Wall');
    expect(replyWithCtx).toContain('25DEC26');
  });

  it('guarantees zero stale 66800 Spot fallback defaults remain in SSOT/AI/API runtime paths', async () => {
    const fs = await import(/* @vite-ignore */ 'node:fs');
    const path = await import(/* @vite-ignore */ 'node:path');
    const projectRoot = process.cwd();
    const scanDirs = [path.join(projectRoot, 'src'), path.join(projectRoot, 'worker/src')];
    const offending: string[] = [];

    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === 'tests' || entry.name === 'node_modules') continue;
          walk(full);
        } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.test.ts')) {
          const text = fs.readFileSync(full, 'utf8');
          const rel = path.relative(projectRoot, full).replace(/\\/g, '/');
          // Allow immutable SHA-256 baseline entry & explicit opt-in BEAR_TRAP simulator preset
          if (
            rel.endsWith('quantForecastingEngine.ts') ||
            rel.endsWith('confluenceScoring.ts')
          ) {
            continue;
          }
          // Detect any fallback assignment (`?? 66800`, `|| 66800`, `: 66800`, `= 66800`) excluding `!== 66800` guards & comments
          const lines = text.split(/\r?\n/);
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (line.startsWith('//') || line.startsWith('*') || line.includes('!== 66800')) continue;
            if (/(\?\?|\|\||=|:)\s*66[,]?800\b/.test(line)) {
              offending.push(rel);
              break;
            }
          }
        }
      }
    };

    for (const d of scanDirs) {
      if (fs.existsSync(d)) walk(d);
    }
    expect(offending).toEqual([]);
  });
});
