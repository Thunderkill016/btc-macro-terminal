/**
 * ==============================================================================
 * Modular Quantitative Engine Facade (SSOT)
 * ==============================================================================
 * Composes focused single-responsibility modules under ./engines/:
 *  - valuationAndVol.ts    (Power Law, MVRV, Z-Scores, GK/EWMA Vol, Forward Cone)
 *  - radarAndKelly.ts      (ATR14, Fractional Kelly DCA, Peak & Downside Radars)
 *  - confluenceScoring.ts  (Confluence Engine, Signal History, Scenario Presets)
 *  - scaleOutAndDesk.ts    (Bottom Confluence, Dynamic Top & Hybrid Scale-Out)
 *  - masterCycleEngine.ts  (6-Axis Master Cycle Score, Spot Flow, Indicator Scans)
 *  - pillarInspection.ts   (1:1 Radar/Audit Pillar Parity & Live Store Hook)
 *  - institutionalQuantEngine.ts (4-State Markov, OU Cone, Causal OOS Tearsheet)
 */

export * from './engines/valuationAndVol';
export * from './engines/radarAndKelly';
export * from './engines/confluenceScoring';
export * from './engines/scaleOutAndDesk';
export * from './engines/masterCycleEngine';
export * from './engines/pillarInspection';
export * from './institutionalQuantEngine';



