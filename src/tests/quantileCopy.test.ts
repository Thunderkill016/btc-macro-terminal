import { describe, expect, it } from 'vitest';
import { quantileCopy } from '../features/quant/quantileCopy';

describe('90-day forecast labels', () => {
  it.each([true, false])('separates median, nominal band, historical ACI and live evidence (vi=%s)', vi => {
    const copy = quantileCopy(vi);
    expect(copy.median).toMatch(/Trung vị|Median/);
    expect(copy.median + copy.badge).not.toMatch(/Xác suất cao nhất|most likely|kỳ vọng/i);
    expect(copy.definition).toMatch(/mốt|mode /);
    expect(copy.interval).toMatch(/P10–P90/);
    expect(copy.interval).toMatch(/80%/);
    expect(copy.interval).toMatch(/thực nghiệm|Empirical/);
    expect(copy.evidence).toMatch(/Chưa kiểm chứng|unverified/);
    expect(copy.evidence).toMatch(/nội suy|interpolates/);
    expect(copy.audit).toMatch(/30/);
    expect(copy.audit).not.toContain('90');
  });
});
