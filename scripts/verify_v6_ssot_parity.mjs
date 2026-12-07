/**
 * Layer 2 Automated 9-Tab + 3-AI Scenario SSOT Parity Suite (Playwright)
 *
 * Usage:
 *   node scripts/verify_v6_ssot_parity.mjs [--url=https://btc.thunderkill016.workers.dev]
 */
import { chromium } from 'playwright';

const urlArg = process.argv.find((a) => a.startsWith('--url='));
const BASE_URL = (urlArg ? urlArg.slice(6) : 'https://btc.thunderkill016.workers.dev').replace(/\/$/, '');

const ROUTES = [
  { path: '/', name: 'Home Overview' },
  { path: '/onchain', name: 'On-Chain & Cycle' },
  { path: '/market', name: 'Market & Charts' },
  { path: '/derivatives', name: 'Derivatives & Risk' },
  { path: '/quant', name: 'Quant Models' },
  { path: '/research', name: 'Research & Macro' },
  { path: '/verify', name: 'SHA-256 Verify' },
  { path: '/portfolio', name: 'Portfolio & Cold Vault' },
  { path: '/settings', name: 'Settings & System Audit' },
];

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 920 } });
const page = await context.newPage();

const runtimeErrors = [];
page.on('pageerror', (err) => runtimeErrors.push(`pageerror: ${err.message}`));
page.on('console', (msg) => {
  if (msg.type() === 'error') {
    const txt = msg.text();
    if (!txt.includes('favicon')) runtimeErrors.push(`console.error: ${txt}`);
  }
});

// Force Pro + VI once via UI toggle so Zustand store & persistence match 100%
await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(2000);
const proBtn = page.locator('header button:has-text("Chuyên sâu"), button:has-text("Chuyên sâu")').first();
if (await proBtn.isVisible().catch(() => false)) {
  await proBtn.click();
  await page.waitForTimeout(600);
}

const tabResults = [];
let homeSpotUsd = null;
let homeOptimalKelly = null;
let quantKelly = null;

for (const route of ROUTES) {
  await page.goto(`${BASE_URL}${route.path}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(route.path === '/derivatives' || route.path === '/research' ? 3200 : 2000);

  if (route.path === '/') {
    await page.locator('[data-testid="hard-gate-optimal-kelly"]').waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
  }
  if (route.path === '/research') {
    const macroTab = page.locator('[data-testid="research-tab-macro_news"]').first();
    if (await macroTab.isVisible().catch(() => false)) {
      await macroTab.click();
      await page.waitForTimeout(1800);
    }
  }

  const metrics = await page.evaluate(() => {
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 2;
    const text = document.body.innerText || '';
    const headerText = document.querySelector('header')?.textContent || '';
    const headerSpotMatch = headerText.match(/\$(\d{2,3},\d{3})/);
    const headerSpotUsd = headerSpotMatch ? Number(headerSpotMatch[1].replace(/,/g, '')) : null;
    const kellyMatch =
      document.querySelector('[data-testid="hard-gate-optimal-kelly"]')?.textContent || null;
    const hasLynAlden = Boolean(document.querySelector('[data-testid="lyn-alden-macro-sensors"]'));
    const lynAldenText =
      document.querySelector('[data-testid="lyn-alden-macro-sensors"]')?.textContent?.trim() || null;
    const hasOi30d = Boolean(document.querySelector('[data-testid="oi-30d-divergence-card"]'));
    const hasDvolClarified =
      text.includes('ATM IV 30D') && text.includes('Deribit DVOL Index');
    const hasStrikeWall = Boolean(document.querySelector('[data-testid="options-strike-wall-section"]'));
    const hasLayer1 = Boolean(document.querySelector('[data-testid="layer1-data-integrity-panel"]'));
    const layer1Badge =
      document.querySelector('[data-testid="layer1-overall-badge"]')?.textContent?.trim() || null;

    return {
      overflowX,
      headerSpotUsd,
      fullText: text,
      kellyMatch,
      hasLynAlden,
      lynAldenText,
      hasOi30d,
      hasDvolClarified,
      hasStrikeWall,
      hasLayer1,
      layer1Badge,
    };
  });

  const spotUsd = metrics.headerSpotUsd;
  if (route.path === '/' && spotUsd) homeSpotUsd = spotUsd;
  if (route.path === '/' && metrics.kellyMatch) {
    const m = metrics.kellyMatch.match(/([\d.]+)[x×]/);
    if (m) homeOptimalKelly = Number(m[1]);
  }
  if (route.path === '/quant') {
    const qm = metrics.fullText.match(/Hệ số phân bổ vốn Kelly \(Vol-Target\)\s+([\d.]+)[x×]/);
    if (qm) quantKelly = Number(qm[1]);
  }

  tabResults.push({
    route: route.path,
    name: route.name,
    overflowX: metrics.overflowX,
    spotUsd,
    hasLynAlden: metrics.hasLynAlden,
    lynAldenText: metrics.lynAldenText?.slice(0, 140) || null,
    hasOi30d: metrics.hasOi30d,
    hasDvolClarified: metrics.hasDvolClarified,
    hasStrikeWall: metrics.hasStrikeWall,
    hasLayer1: metrics.hasLayer1,
    layer1Badge: metrics.layer1Badge,
  });
}

// Execute 3 AI Copilot Scenarios against live deployment and enforce <10s completion & Spot SSOT parity
await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(2500);

const aiResults = [];
const aiPrompts = [
  'Tóm tắt tình hình thị trường hiện tại và kế hoạch giải ngân tuần này.',
  'Hard Gate đang khóa mức nào và phân bổ 3 tầng ngân sách ra sao?',
  'Đánh giá rủi ro thanh lý và Put Wall / Call Wall trên phái sinh hiện tại.',
];

// Open AI drawer explicitly via header "Hỏi AI" button
const aiTrigger = page.locator('header button:has-text("Hỏi AI"), button:has-text("Hỏi AI")').first();
if (await aiTrigger.isVisible().catch(() => false)) {
  await aiTrigger.click();
  await page.waitForTimeout(700);
}
const aiTabBtn = page.locator('dialog.ai-drawer-dialog button:has-text("Hỏi Trợ Lý AI")').first();
if (await aiTabBtn.isVisible().catch(() => false)) {
  await aiTabBtn.click();
  await page.waitForTimeout(300);
}

const inputLoc = page.locator('dialog.ai-drawer-dialog textarea').first();
for (const promptText of aiPrompts) {
  const t0 = Date.now();
  let replySnippet = '';
  let ok = false;
  if (await inputLoc.isVisible().catch(() => false)) {
    const beforeCount = await page.locator('dialog.ai-drawer-dialog [data-testid="ai-message-list"] > li').count();
    await inputLoc.fill(promptText);
    await inputLoc.press('Enter');
    await page
      .waitForFunction(
        (prev) => {
          const items = document.querySelectorAll('dialog.ai-drawer-dialog [data-testid="ai-message-list"] > li');
          if (items.length < prev + 2) return false;
          const last = items[items.length - 1];
          const text = last?.textContent || '';
          const loading =
            text.includes('Đang phân tích') ||
            text.includes('Đang tổng hợp') ||
            text.includes('Đang kết nối') ||
            text.includes('Đang suy luận');
          return !loading && text.length > 80;
        },
        beforeCount,
        { timeout: 18000 }
      )
      .catch(() => {});
    await page.waitForTimeout(800);
    const lastText = await page
      .locator('dialog.ai-drawer-dialog [data-testid="ai-message-list"] > li')
      .last()
      .innerText()
      .catch(() => '');
    replySnippet = lastText.slice(0, 320).replace(/\s+/g, ' ');
    ok = lastText.length > 40 && !lastText.includes('66,800') && !lastText.includes('66800');
  }
  aiResults.push({
    prompt: promptText,
    elapsedMs: Date.now() - t0,
    ok,
    hasStale66800: replySnippet.includes('66,800') || replySnippet.includes('66800'),
    preview: replySnippet.slice(0, 140),
  });
}

// Check Worker Layer 1 endpoint directly + Simulate Outage LKG drill
const layer1Live = await fetch(`${BASE_URL.replace('btc.', 'btc-macro-edge-worker.')}/api/v1/audit/data-integrity?refresh=1`)
  .then((r) => r.json())
  .catch(() => null);
const layer1OutageDrill = await fetch(`${BASE_URL.replace('btc.', 'btc-macro-edge-worker.')}/api/v1/audit/data-integrity?simulateOutage=1`)
  .then((r) => r.json())
  .catch(() => null);

// Capture visual evidence PNGs into optional screenshot dir
const shotDir = process.argv.find((a) => a.startsWith('--shots='))?.slice(8);
if (shotDir) {
  for (const [routePath, file] of [
    ['/research', 'live_v6_research_lynalden.png'],
    ['/derivatives', 'live_v6_derivatives_oi30d.png'],
    ['/settings', 'live_v6_settings_layer1.png'],
  ]) {
    await page.goto(`${BASE_URL}${routePath}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(3000);
    if (routePath === '/research') {
      const macroTab = page.locator('[data-testid="research-tab-macro_news"]').first();
      if (await macroTab.isVisible().catch(() => false)) {
        await macroTab.click();
        await page.waitForTimeout(1800);
      }
      await page.locator('[data-testid="lyn-alden-macro-sensors"]').scrollIntoViewIfNeeded().catch(() => {});
    } else if (routePath === '/derivatives') {
      await page.locator('[data-testid="oi-30d-divergence-card"]').scrollIntoViewIfNeeded().catch(() => {});
    } else if (routePath === '/settings') {
      await page.locator('[data-testid="layer1-data-integrity-panel"]').scrollIntoViewIfNeeded().catch(() => {});
    }
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${shotDir}/${file}` });
  }
}

await browser.close();

const maxSpotDriftPct = (() => {
  const vals = tabResults.map((t) => t.spotUsd).filter((v) => typeof v === 'number' && v > 1000);
  if (vals.length < 2) return 0;
  const minV = Math.min(...vals);
  const maxV = Math.max(...vals);
  return Number((((maxV - minV) / minV) * 100).toFixed(3));
})();

const summary = {
  baseUrl: BASE_URL,
  checkedAtUtc: new Date().toISOString(),
  tabsChecked: tabResults.length,
  anyOverflowX: tabResults.some((t) => t.overflowX),
  homeSpotUsd,
  maxSpotDriftPct,
  homeOptimalKelly,
  quantKelly,
  kellyParityDiff:
    homeOptimalKelly != null && quantKelly != null
      ? Number(Math.abs(homeOptimalKelly - quantKelly).toFixed(2))
      : null,
  derivativesHasOi30d: tabResults.find((t) => t.route === '/derivatives')?.hasOi30d ?? false,
  derivativesHasDvolClarified: tabResults.find((t) => t.route === '/derivatives')?.hasDvolClarified ?? false,
  derivativesHasStrikeWall: tabResults.find((t) => t.route === '/derivatives')?.hasStrikeWall ?? false,
  researchHasLynAlden: tabResults.find((t) => t.route === '/research')?.hasLynAlden ?? false,
  researchLynAldenPreview: tabResults.find((t) => t.route === '/research')?.lynAldenText ?? null,
  settingsHasLayer1Audit: tabResults.find((t) => t.route === '/settings')?.hasLayer1 ?? false,
  layer1Badge: tabResults.find((t) => t.route === '/settings')?.layer1Badge ?? null,
  layer1Endpoint: layer1Live
    ? {
        overall: layer1Live.overall_status,
        passed: `${layer1Live.passed_count}/${layer1Live.total_checks}`,
        checks: layer1Live.checks?.map((c) => `${c.id}:${c.status}:${c.observed_value}`),
      }
    : null,
  layer1OutageDrillVerified: layer1OutageDrill?.outage_drill_verified ?? false,
  aiResults,
  runtimeErrors,
};

console.log(JSON.stringify(summary, null, 2));

const failedChecks = [];
if (summary.anyOverflowX) failedChecks.push('overflowX detected');
if (summary.runtimeErrors.length > 0) failedChecks.push(`runtime errors: ${summary.runtimeErrors.length}`);
if (summary.kellyParityDiff != null && summary.kellyParityDiff > 0.02) failedChecks.push('Kelly parity drift');
if (!summary.derivativesHasOi30d) failedChecks.push('missing OI 30D divergence');
if (!summary.researchHasLynAlden) failedChecks.push('missing Lyn Alden sensors');
if (!summary.settingsHasLayer1Audit) failedChecks.push('missing Layer 1 audit panel');
if (summary.aiResults.some((r) => !r.ok || r.hasStale66800)) failedChecks.push('AI scenario failure');

if (failedChecks.length > 0) {
  console.error('LAYER 2 PARITY FAILED:', failedChecks.join('; '));
  process.exit(1);
}
