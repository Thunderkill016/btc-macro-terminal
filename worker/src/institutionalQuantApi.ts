/**
 * ==============================================================================
 * Institutional Quant Research & Hybrid Provenance API (/api/v1/*) — Barrel
 * ==============================================================================
 * Domain implementations live under worker/src/services/:
 *  - services/instSharedHelpers.ts          (Shared types & timed fetch helpers)
 *  - services/instDataHealthService.ts      (/api/v1/system/data-health)
 *  - services/instOnchainHybridService.ts   (/api/v1/onchain/hybrid + 365D Puell brief)
 *  - services/instDerivativesService.ts     (/api/v1/derivatives/institutional)
 *  - services/instResearchStorageService.ts (/api/v1/reports, experiments, telemetry, candles)
 */
export * from './services/instSharedHelpers';
export * from './services/instDataHealthService';
export * from './services/instOnchainHybridService';
export * from './services/instDerivativesService';
export * from './services/instResearchStorageService';
