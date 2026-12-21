import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ACI_GAMMA,
  DEFAULT_ACI_TARGET_ALPHA,
  runDelayedAciSequence,
  updateAciAlpha,
} from '../domain/quant/aciCalibration';

describe('Gói 2: Adaptive Conformal Inference (ACI)', () => {
  it('updates alpha_t downward on miss and upward on hit while clamping to [0.01, 0.99]', () => {
    const miss = updateAciAlpha(0.2, 1, DEFAULT_ACI_TARGET_ALPHA, DEFAULT_ACI_GAMMA);
    expect(miss.nextAlpha).toBeCloseTo(0.196, 6);
    expect(miss.intervalTargetCoverage).toBeCloseTo(0.804, 4);

    const hit = updateAciAlpha(0.2, 0, DEFAULT_ACI_TARGET_ALPHA, DEFAULT_ACI_GAMMA);
    expect(hit.nextAlpha).toBeCloseTo(0.201, 6);
    expect(hit.intervalTargetCoverage).toBeCloseTo(0.799, 4);

    expect(updateAciAlpha(0.011, 1, 0.2, 0.5).nextAlpha).toBe(0.01);
    expect(updateAciAlpha(0.989, 0, 0.2, 0.5).nextAlpha).toBe(0.99);
  });

  it('tracks closer to 80% coverage than static quantiles across a regime shift', () => {
    // Deterministic pseudo-random series with abrupt 3x volatility shift
    let state = 42;
    const rand = () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 0x100000000;
    };
    const scores: number[] = [];
    for (let i = 0; i < 320; i++) scores.push(0.5 + rand() * 1.0);
    for (let i = 0; i < 480; i++) scores.push(1.5 + rand() * 3.0);

    const res = runDelayedAciSequence(scores, {
      targetAlpha: 0.2,
      gamma: 0.005,
      delaySteps: 1,
      warmup: 100,
    });
    expect(Math.abs(res.aciCoverage - 0.8)).toBeLessThan(Math.abs(res.staticCoverage - 0.8));
    expect(res.finalAlpha).toBeLessThan(0.2);
    expect(res.rolling90dCoverage.length).toBeGreaterThan(100);
  });
});
