import type { RadarSubTab } from '../../types';

export type RadarViewGroup = 'peak_miners' | 'cones_risk';

export const RADAR_VIEW_GROUPS: readonly {
  id: RadarViewGroup;
  defaultSubTab: RadarSubTab;
  labelVi: string;
  labelEn: string;
}[] = [
  {
    id: 'peak_miners',
    defaultSubTab: 'peak',
    labelVi: 'Đỉnh Chu Kỳ & Thợ Đào',
    labelEn: 'Peak & Miner Valuation',
  },
  {
    id: 'cones_risk',
    defaultSubTab: 'cone',
    labelVi: 'Nón Biến Động & Rủi Ro',
    labelEn: 'Volatility Cones & Risk',
  },
] as const;

/**
 * Maps legacy 4-way store sub-tab values cleanly onto the consolidated 2-tab view groups
 * so deep-links and AI command drawer shortcuts continue working without store churn.
 */
export function normalizeRadarViewGroup(subTab: RadarSubTab): RadarViewGroup {
  if (subTab === 'cone' || subTab === 'downside') {
    return 'cones_risk';
  }
  return 'peak_miners';
}

export function subTabForViewGroup(group: RadarViewGroup): RadarSubTab {
  return group === 'cones_risk' ? 'cone' : 'peak';
}

export function resolveNextRadarViewGroup(
  current: RadarViewGroup,
  key: 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End',
): RadarViewGroup {
  if (key === 'Home') return 'peak_miners';
  if (key === 'End') return 'cones_risk';
  return current === 'peak_miners' ? 'cones_risk' : 'peak_miners';
}

export function computeCycleStudioChartHeight(params: {
  viewportHeight: number;
  isFullscreen: boolean;
  hasOscillator: boolean;
}): number {
  const vh = Number.isFinite(params.viewportHeight) && params.viewportHeight > 0 ? params.viewportHeight : 800;
  if (params.isFullscreen) {
    return Math.max(400, Math.round(vh - (params.hasOscillator ? 300 : 195)));
  }
  const reservedChrome = params.hasOscillator ? 385 : 260;
  return Math.max(380, Math.min(720, Math.round(vh - reservedChrome)));
}
