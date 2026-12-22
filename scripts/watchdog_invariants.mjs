#!/usr/bin/env node
/**
 * Goi 4: Automated Production Watchdog & Contract Invariant Auditor.
 * Zero external deps (Node 22 built-in fetch).
 *
 * Usage:
 *   node scripts/watchdog_invariants.mjs
 * Optional env:
 *   EDGE_BASE_URL=https://btc-macro-edge-worker.thunderkill016.workers.dev
 *   TELEGRAM_BOT_TOKEN=... TELEGRAM_CHAT_ID=...
 */

const EDGE_BASE = (process.env.EDGE_BASE_URL || 'https://btc-macro-edge-worker.thunderkill016.workers.dev').replace(/\/+$/, '');
const FRONTEND_BASE = (process.env.FRONTEND_BASE_URL || 'https://btc.thunderkill016.workers.dev').replace(/\/+$/, '');

const EXPECTED_SCHEMA = '2026-12-21.v1';
const NOISE_RE = /(cháy cây xăng|cháy dữ dội|nhập lậu vàng|buôn lậu vàng|dập lửa)/i;

const errors = [];
const warnings = [];

async function fetchJson(url, timeoutMs = 15000) {
  const t0 = Date.now();
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  const ms = Date.now() - t0;
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  const data = await res.json();
  return { data, ms, headers: res.headers };
}

function checkMultiplierParity(snap) {
  const eg = snap?.effective_gate?.applied_multiplier;
  if (typeof eg !== 'number' || !Number.isFinite(eg)) {
    errors.push('effective_gate.applied_multiplier missing or non-finite');
    return;
  }
  const fields = [
    ['applied_multiplier', snap?.applied_multiplier],
    ['valuation.applied_multiplier', snap?.valuation?.applied_multiplier],
    ['valuation.dcaMultiplier', snap?.valuation?.dcaMultiplier],
    ['quant.applied_multiplier', snap?.quant?.applied_multiplier],
    ['quant.recommendedMultiplier', snap?.quant?.recommendedMultiplier],
  ];
  for (const [name, val] of fields) {
    if (val === undefined) continue;
    if (typeof val !== 'number' || Math.abs(val - eg) > 1e-6) {
      errors.push(`Multiplier parity mismatch: ${name}=${val} vs effective_gate=${eg}`);
    }
  }
  if (snap?.valuation?.hardGateLocked !== snap?.effective_gate?.is_hard_gate_locked) {
    errors.push('hardGateLocked parity mismatch between valuation and effective_gate');
  }
}

function checkQuantiles(band, label) {
  if (!band) return;
  const vals = [band.p10, band.p25, band.p50, band.p75, band.p90];
  if (vals.some((v) => typeof v !== 'number' || !Number.isFinite(v))) {
    errors.push(`${label}: non-finite quantile`);
    return;
  }
  for (let i = 0; i < vals.length - 1; i++) {
    if (!(vals[i] < vals[i + 1])) {
      errors.push(`${label}: non-monotonic quantiles ${vals.join(' < ')}`);
      break;
    }
  }
}

async function sendTelegramAlert(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    console.warn('Telegram alert failed:', String(err));
  }
}

async function main() {
  // 1. Public snapshot invariants
  const { data: snap, ms: snapMs } = await fetchJson(`${EDGE_BASE}/api/v1/public/snapshot`);
  if (snap.schema_version !== EXPECTED_SCHEMA) {
    errors.push(`schema_version=${snap.schema_version} != ${EXPECTED_SCHEMA}`);
  }
  checkMultiplierParity(snap);
  checkQuantiles(snap.ou_90d_cone, 'ou_90d_cone');

  if (snap?.credit_stress?.hy_oas_pct !== null) {
    errors.push(`Public snapshot leaked credit_stress.hy_oas_pct=${snap?.credit_stress?.hy_oas_pct}`);
  }

  const fomc = snap?.fomc_odds;
  if (fomc) {
    if (fomc.probabilities_valid === false) errors.push('fomc_odds.probabilities_valid=false');
    if (fomc.effective_rate_valid === false) {
      if (fomc.effective_rate_pct !== null) {
        errors.push(`fomc_odds leaked out-of-band effective_rate_pct=${fomc.effective_rate_pct}`);
      } else {
        warnings.push(fomc.effective_rate_warning || 'fomc_odds.effective_rate_valid=false (withheld)');
      }
    }
    if (
      typeof fomc.contracts_used === 'number' &&
      typeof fomc.contracts_expected === 'number' &&
      fomc.contracts_used < fomc.contracts_expected &&
      fomc.terminal_rate !== null
    ) {
      errors.push(`fomc_odds.terminal_rate=${fomc.terminal_rate} exposed despite incomplete contracts (${fomc.contracts_used}/${fomc.contracts_expected})`);
    }
  }

  const staleMetrics = [];
  if (Array.isArray(snap.freshness_registry)) {
    for (const entry of snap.freshness_registry) {
      if (entry.stale) {
        staleMetrics.push(`${entry.metric}(as_of=${entry.as_of ?? 'null'},excluded=${Boolean(entry.excluded_from_gate)})`);
      }
      if ((entry.metric === 'sth_realized_price' || entry.metric === 'oi_aggregated') && entry.stale && !entry.excluded_from_gate) {
        errors.push(`Stale ${entry.metric} MUST have excluded_from_gate=true`);
      }
    }
  }
  if (staleMetrics.length > 0) {
    warnings.push(`Stale metrics: ${staleMetrics.join(', ')}`);
  }

  if (Array.isArray(snap?.macro_bridge?.eventsTop8)) {
    for (const ev of snap.macro_bridge.eventsTop8) {
      if (NOISE_RE.test(String(ev?.title || ''))) {
        errors.push(`Noise leaked into macro_bridge.eventsTop8: ${ev.title}`);
      }
    }
  }

  // 2. /api/macro-live license check
  const { data: ml, ms: mlMs } = await fetchJson(`${EDGE_BASE}/api/macro-live`);
  if (ml?.fred?.hyCreditSpreadPct !== null && ml?.fred?.hyCreditSpreadPct !== undefined) {
    errors.push(`/api/macro-live leaked fred.hyCreditSpreadPct=${ml.fred.hyCreditSpreadPct}`);
  }

  // 3. /api/news latency & denylist check
  const { data: news, ms: newsMs, headers: newsHeaders } = await fetchJson(`${EDGE_BASE}/api/news`);
  if (newsMs > 5000) errors.push(`/api/news latency ${newsMs}ms > 5000ms`);
  if (!Array.isArray(news)) {
    errors.push('/api/news did not return an array');
  } else {
    for (const item of news) {
      if (NOISE_RE.test(`${item?.title || ''} ${item?.titleVi || ''}`)) {
        errors.push(`Noise leaked into /api/news: ${item.title}`);
      }
    }
  }

  // 4. Frontend /status & /methodology reachability
  const [stRes, meRes] = await Promise.all([
    fetch(`${FRONTEND_BASE}/status`, { signal: AbortSignal.timeout(10000) }),
    fetch(`${FRONTEND_BASE}/methodology`, { signal: AbortSignal.timeout(10000) }),
  ]);
  if (!stRes.ok) warnings.push(`/status returned HTTP ${stRes.status}`);
  if (!meRes.ok) warnings.push(`/methodology returned HTTP ${meRes.status}`);

  const summary = {
    checkedAtUtc: new Date().toISOString(),
    edgeBase: EDGE_BASE,
    timingsMs: { snapshot: snapMs, macroLive: mlMs, news: newsMs },
    newsCache: newsHeaders.get('x-cache-status'),
    newsCount: Array.isArray(news) ? news.length : 0,
    appliedMultiplier: snap.applied_multiplier,
    fomcContracts: fomc ? `${fomc.contracts_used}/${fomc.contracts_expected}` : null,
    errors,
    warnings,
    ok: errors.length === 0,
  };
  console.log(JSON.stringify(summary, null, 2));

  if (errors.length > 0) {
    await sendTelegramAlert(
      `[BTC Quant Watchdog FAIL]\n${errors.map((e) => `• ${e}`).join('\n')}\nTime: ${summary.checkedAtUtc}`
    );
    process.exit(1);
  }
}

main().catch(async (err) => {
  console.error('Watchdog fatal error:', err);
  await sendTelegramAlert(`[BTC Quant Watchdog FATAL] ${String(err)}`);
  process.exit(1);
});
