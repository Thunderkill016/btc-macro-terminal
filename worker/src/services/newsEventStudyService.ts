/**
 * ==============================================================================
 * 24-Hour News Catalyst Event Study Tracker (D1 SWR, Zero Migration)
 * ==============================================================================
 * Tracks whitelist high/medium-impact news events (FED_MACRO, ETF_INSTITUTIONAL,
 * REGULATION_SEC, ONCHAIN_MINING) with spotAtEvent, and resolves actual 24h |return|
 * once matured so the UI reports measured volatility impact instead of guesswork.
 */

import { readD1EdgeCache, writeD1EdgeCache } from '../core/edgeCache';
import type { Env } from '../core/types';
import type { CatalystCategory, InstitutionalNewsItem } from './newsFeed';

export const EVENT_STUDY_CACHE_KEY = 'news_event_study_24h_v1';
const MAX_TRACKED_EVENTS = 80;
const HORIZON_24H_MS = 24 * 3600_000;
const WHITELIST_CATEGORIES = new Set<CatalystCategory>([
  'FED_MACRO',
  'ETF_INSTITUTIONAL',
  'REGULATION_SEC',
  'ONCHAIN_MINING',
]);

export interface TrackedCatalystEvent {
  id: string;
  title: string;
  category: CatalystCategory;
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  impactLevel: 'HIGH' | 'MEDIUM' | 'LOW';
  source: string;
  detectedAtMs: number;
  spotAtEvent: number;
  observedAt?:number;
  moves?:Record<string,{minutes:number; pct:number}>;
  resolvedAtMs: number | null;
  spotAt24h: number | null;
  return24hPct: number | null;
  absReturn24hPct: number | null;
}

export interface EventStudyCategoryStats {
  category: CatalystCategory;
  totalTracked: number;
  resolvedCount: number;
  avgAbsReturn24hPct: number | null;
  maxAbsReturn24hPct: number | null;
  directionHitRatePct: number | null;
}

export interface EventStudySummary {
  updatedAtUtc: string;
  totalTracked: number;
  resolvedCount: number;
  pendingCount: number;
  overallAvgAbsReturn24hPct: number | null;
  byCategory: EventStudyCategoryStats[];
  recentResolved: TrackedCatalystEvent[];
}

export function applyEventStudyStep(
  existing: TrackedCatalystEvent[],
  newsItems: InstitutionalNewsItem[],
  liveSpotUsd: number,
  nowMs = Date.now()
): { events: TrackedCatalystEvent[]; changed: boolean } {
  if (!Number.isFinite(liveSpotUsd) || liveSpotUsd <= 100) {
    return { events: existing, changed: false };
  }
  const map = new Map<string, TrackedCatalystEvent>();
  for (const e of existing) {
    if (e && e.id) map.set(e.id, { ...e });
  }
  let changed = false;

  // 1. Resolve matured events (>= 24h elapsed and not yet resolved)
  for (const e of map.values()) {
    if (e.observedAt && e.spotAtEvent > 100) {
      const minutes = (nowMs-e.observedAt)/60000;
      for (const horizon of [5,15,60,240]) {
        if (minutes < horizon || minutes >= horizon + 5 || e.moves?.[horizon]) continue;
        e.moves = {...e.moves,[horizon]:{minutes:Math.round(minutes),pct:Number(((liveSpotUsd/e.spotAtEvent-1)*100).toFixed(2))}};
        changed = true;
      }
    }
    if (e.resolvedAtMs == null && nowMs - e.detectedAtMs >= HORIZON_24H_MS && e.spotAtEvent > 100) {
      const ret = ((liveSpotUsd - e.spotAtEvent) / e.spotAtEvent) * 100;
      e.resolvedAtMs = nowMs;
      e.spotAt24h = Math.round(liveSpotUsd * 100) / 100;
      e.return24hPct = Math.round(ret * 100) / 100;
      e.absReturn24hPct = Math.round(Math.abs(ret) * 100) / 100;
      changed = true;
    }
  }

  // 2. Enroll fresh whitelist events detected within the last 6 hours
  for (const n of newsItems) {
    if (!n?.id || map.has(n.id)) continue;
    if (!WHITELIST_CATEGORIES.has(n.category)) continue;
    if (n.impactLevel !== 'HIGH' && n.impactLevel !== 'MEDIUM') continue;
    const tMs = Number.isFinite(n.timeMs) && n.timeMs > 0 ? n.timeMs : nowMs;
    if (nowMs - tMs > 6 * 3600_000 || tMs > nowMs + 600_000) continue;
    map.set(n.id, {
      id: n.id,
      title: String(n.titleVi || n.title || '').slice(0, 180),
      category: n.category,
      sentiment: n.sentiment,
      impactLevel: n.impactLevel,
      source: String(n.source || n.sources?.[0] || 'Wire'),
      detectedAtMs: tMs,
      observedAt:nowMs,
      spotAtEvent: Math.round(liveSpotUsd * 100) / 100,
      resolvedAtMs: null,
      spotAt24h: null,
      return24hPct: null,
      absReturn24hPct: null,
    });
    changed = true;
  }

  const trimmed = [...map.values()]
    .sort((a, b) => b.detectedAtMs - a.detectedAtMs)
    .slice(0, MAX_TRACKED_EVENTS);
  return { events: trimmed, changed };
}

export function summarizeEventStudy(events: TrackedCatalystEvent[], nowMs = Date.now()): EventStudySummary {
  const resolved = events.filter((e) => e.resolvedAtMs != null && e.absReturn24hPct != null);
  const overallAvg = resolved.length
    ? Math.round((resolved.reduce((s, e) => s + Number(e.absReturn24hPct || 0), 0) / resolved.length) * 100) / 100
    : null;

  const byCategory: EventStudyCategoryStats[] = [...WHITELIST_CATEGORIES].map((cat) => {
    const allCat = events.filter((e) => e.category === cat);
    const resCat = allCat.filter((e) => e.resolvedAtMs != null && e.absReturn24hPct != null);
    const dirCat = resCat.filter((e) => e.sentiment === 'BULLISH' || e.sentiment === 'BEARISH');
    const hits = dirCat.filter((e) =>
      (e.sentiment === 'BULLISH' && Number(e.return24hPct) > 0) ||
      (e.sentiment === 'BEARISH' && Number(e.return24hPct) < 0)
    ).length;
    return {
      category: cat,
      totalTracked: allCat.length,
      resolvedCount: resCat.length,
      avgAbsReturn24hPct: resCat.length
        ? Math.round((resCat.reduce((s, e) => s + Number(e.absReturn24hPct || 0), 0) / resCat.length) * 100) / 100
        : null,
      maxAbsReturn24hPct: resCat.length
        ? Math.round(Math.max(...resCat.map((e) => Number(e.absReturn24hPct || 0))) * 100) / 100
        : null,
      directionHitRatePct: dirCat.length ? Math.round((hits / dirCat.length) * 1000) / 10 : null,
    };
  });

  return {
    updatedAtUtc: new Date(nowMs).toISOString(),
    totalTracked: events.length,
    resolvedCount: resolved.length,
    pendingCount: events.length - resolved.length,
    overallAvgAbsReturn24hPct: overallAvg,
    byCategory,
    recentResolved: resolved.slice(0, 8),
  };
}

export async function updateNewsEventStudyCron(
  env: Env,
  newsItems: InstitutionalNewsItem[],
  liveSpotUsd: number,
  nowMs = Date.now()
): Promise<EventStudySummary> {
  const cached = await readD1EdgeCache<{ events: TrackedCatalystEvent[] }>(env.DB, EVENT_STUDY_CACHE_KEY).catch(() => null);
  const existing = Array.isArray(cached?.data?.events) ? cached!.data.events : [];
  const { events, changed } = applyEventStudyStep(existing, newsItems, liveSpotUsd, nowMs);
  if (changed) {
    await writeD1EdgeCache(env.DB, EVENT_STUDY_CACHE_KEY, { events }).catch(() => {});
  }
  return summarizeEventStudy(events, nowMs);
}

export async function readNewsEventStudySummary(env: Env): Promise<EventStudySummary> {
  const cached = await readD1EdgeCache<{ events: TrackedCatalystEvent[] }>(env.DB, EVENT_STUDY_CACHE_KEY).catch(() => null);
  const existing = Array.isArray(cached?.data?.events) ? cached!.data.events : [];
  return summarizeEventStudy(existing);
}
