import { describe, expect, it } from 'vitest';
import { getTrancheWeightPcts } from './sharedAllocationKernel';

describe('getTrancheWeightPcts (largest remainder)', () => {
  it('never renders 46% + 34% + 21% = 101%', () => {
    const pcts = getTrancheWeightPcts([{ weight: 0.4550 }, { weight: 0.3388 }, { weight: 0.2062 }]);
    expect(pcts.reduce((a, b) => a + b, 0)).toBe(100);
  });

  it('always sums to exactly 100 across the full headwind range', () => {
    for (let h = 0; h <= 1.0001; h += 0.0137) {
      const wMkt = Number(Math.min(0.7, Math.max(0.25, 0.7 - 0.45 * h)).toFixed(4));
      const wLiq = Number(Math.min(0.45, Math.max(0.2, 0.2 + 0.25 * h)).toFixed(4));
      const wFloor = Number(Math.max(0, 1 - wMkt - wLiq).toFixed(4));
      const pcts = getTrancheWeightPcts([{ weight: wMkt }, { weight: wLiq }, { weight: wFloor }]);
      expect(pcts.reduce((a, b) => a + b, 0)).toBe(100);
      expect(pcts.every((p) => Number.isInteger(p) && p >= 0)).toBe(true);
    }
  });

  it('handles degenerate inputs', () => {
    expect(getTrancheWeightPcts([{ weight: 0 }, { weight: 0 }, { weight: 0 }])).toEqual([0, 0, 0]);
    expect(getTrancheWeightPcts([{ weight: Number.NaN }, { weight: 1 }, { weight: 0 }])).toEqual([0, 100, 0]);
  });
});
