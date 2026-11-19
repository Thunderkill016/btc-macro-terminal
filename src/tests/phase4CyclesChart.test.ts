import { describe, expect, it } from 'vitest';
import {
  RADAR_VIEW_GROUPS,
  computeCycleStudioChartHeight,
  normalizeRadarViewGroup,
  resolveNextRadarViewGroup,
  subTabForViewGroup,
} from '../domain/quant/cycleViewModel';

describe('Phase 4 cycleViewModel & studio sizing helpers', () => {
  it('consolidates the 4 legacy radar sub-tabs into 2 coherent view groups', () => {
    expect(RADAR_VIEW_GROUPS).toHaveLength(2);
    expect(normalizeRadarViewGroup('peak')).toBe('peak_miners');
    expect(normalizeRadarViewGroup('halving_miners')).toBe('peak_miners');
    expect(normalizeRadarViewGroup('cone')).toBe('cones_risk');
    expect(normalizeRadarViewGroup('downside')).toBe('cones_risk');

    expect(subTabForViewGroup('peak_miners')).toBe('peak');
    expect(subTabForViewGroup('cones_risk')).toBe('cone');
  });

  it('cycles tab keyboard focus deterministically via ArrowLeft, ArrowRight, Home, and End', () => {
    expect(resolveNextRadarViewGroup('peak_miners', 'ArrowRight')).toBe('cones_risk');
    expect(resolveNextRadarViewGroup('cones_risk', 'ArrowLeft')).toBe('peak_miners');
    expect(resolveNextRadarViewGroup('cones_risk', 'ArrowRight')).toBe('peak_miners');
    expect(resolveNextRadarViewGroup('cones_risk', 'Home')).toBe('peak_miners');
    expect(resolveNextRadarViewGroup('peak_miners', 'End')).toBe('cones_risk');
  });

  it('computes dynamic full-viewport studio chart height with safe floor and oscillator allowance', () => {
    const desktopNoOsc = computeCycleStudioChartHeight({
      viewportHeight: 900,
      isFullscreen: false,
      hasOscillator: false,
    });
    expect(desktopNoOsc).toBeGreaterThanOrEqual(900 * 0.55);
    expect(desktopNoOsc).toBeLessThanOrEqual(720);

    const desktopWithOsc = computeCycleStudioChartHeight({
      viewportHeight: 900,
      isFullscreen: false,
      hasOscillator: true,
    });
    expect(desktopWithOsc).toBeLessThan(desktopNoOsc);
    expect(desktopWithOsc).toBeGreaterThanOrEqual(380);

    const laptopHeight = computeCycleStudioChartHeight({
      viewportHeight: 800,
      isFullscreen: false,
      hasOscillator: false,
    });
    expect(laptopHeight).toBeGreaterThanOrEqual(800 * 0.55);

    const fullscreenHeight = computeCycleStudioChartHeight({
      viewportHeight: 900,
      isFullscreen: true,
      hasOscillator: false,
    });
    expect(fullscreenHeight).toBeGreaterThan(desktopNoOsc);

    expect(
      computeCycleStudioChartHeight({
        viewportHeight: 0,
        isFullscreen: false,
        hasOscillator: false,
      }),
    ).toBeGreaterThanOrEqual(380);
  });
});
