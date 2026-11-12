const { chromium } = require('playwright');
const path = require('path');

async function runAudit() {
  console.log('🚀 Running Institutional Terminal Upgrades Verification...');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1536, height: 1020 }
  });
  const page = await context.newPage();

  page.on('console', msg => {
    if (msg.type() === 'error') console.log('Browser Error:', msg.text());
  });

  await page.goto('http://localhost:5173', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(5000);

  const artifactDir = 'C:/Users/thund/.gemini/antigravity/brain/2f43d1ec-8798-4740-98c7-2a494beb94e2';

  // 1. Verify Left Sidebar Rail (6 Quick Action Tools)
  const leftRailButtons = await page.$$eval('aside[aria-label="Sidebar Rail"] button', btns => 
    btns.map(b => ({
      ariaLabel: b.getAttribute('aria-label'),
      title: b.getAttribute('title')
    }))
  );
  console.log('1. Left Rail Quick Tools (Count:', leftRailButtons.length, '):');
  console.table(leftRailButtons);

  // 2. Verify 4 KPI Cards & USD Benchmarks
  const kpiCards = await page.$eval('#spline-card-container', el => {
    const parent = el.closest('section');
    if (!parent) return [];
    const cards = parent.querySelectorAll('.grid.grid-cols-2 > div');
    return Array.from(cards).map(c => {
      const title = c.querySelector('.text-\\[11px\\]')?.innerText?.trim() || '';
      const value = c.querySelector('.text-xl')?.innerText?.trim() || '';
      const badge = c.querySelector('span[class*="rounded"]')?.innerText?.trim() || '';
      return { title, value, badge };
    });
  });
  console.log('2. 4 KPI Cards & Concrete USD Benchmarks:');
  console.table(kpiCards);

  // 3. Verify Spline Chart (Unified Coordinates, Y-Axis Ticks, DCA Curve, ClipPath Cloud, End Tag)
  const splineYAxisText = await page.$$eval('#spline-card-container svg text', els => els.map(e => e.textContent.trim()));
  const dcaPathCount = await page.$$eval('#spline-card-container svg path[stroke="#F59E0B"]', els => els.length);
  const spotPathCount = await page.$$eval('#spline-card-container svg path[stroke="#7C3AED"]', els => els.length);
  const barcodeRectCount = await page.$$eval('#spline-card-container svg rect[fill="#10B981"]', els => els.length);
  const clipPathCount = await page.$$eval('#spline-card-container svg clipPath', els => els.length);
  const discountCloudCount = await page.$$eval('#spline-card-container svg g[clip-path="url(#clipBelowDca)"] path', els => els.length);
  const endPriceTag = await page.$$eval('#spline-card-container svg g text.fill-white', els => els.map(e => e.textContent.trim()));

  console.log('3. Spline Chart Verification:');
  console.log('   Y-Axis Ticks (Clean Multiples of $20k):', splineYAxisText.slice(0, 4));
  console.log('   Dynamic 200D DCA Fair Value Path Count:', dcaPathCount, '(Expected: 1)');
  console.log('   Spot Price Spline Path Count:', spotPathCount, '(Expected: 1)');
  console.log('   Barcode Rect Count (Old Striping):', barcodeRectCount, '(Expected: 0)');
  console.log('   ClipPath Count for Smooth Cloud:', clipPathCount, '(Expected: 2)');
  console.log('   Live Price Tag Pinned At End:', endPriceTag);

  // 4. Verify Bottom Left Bar Chart (Symmetrical 5 Ticks & 20D Net Badge)
  const barYAxisTicks = await page.$$eval('#bar-card-container .text-\\[10px\\].font-mono.text-gray-400.text-right span', els => els.map(e => e.textContent.trim()));
  const cumulativeBadge = await page.$eval('#bar-card-container span.rounded-full', el => el.textContent.trim());
  const barElementsCount = await page.$$eval('#bar-card-container [title*="USDT"]', els => els.length);
  console.log('4. Net Spot Inflows Verification:');
  console.log('   Symmetrical 5 Y-Axis Ticks:', barYAxisTicks);
  console.log('   20D Net Cumulative Badge:', cumulativeBadge);
  console.log('   Rendered Bar Elements Count:', barElementsCount, '(Expected: 20)');

  // 5. Verify Radar Chart (80 Benchmark, Uppercase Labels, Vertex Circles, Score Readouts)
  const radarLabels = await page.$$eval('#radar-card-container svg text.fill-slate-600', els => els.map(e => e.textContent.trim()));
  const radarScores = await page.$$eval('#radar-card-container svg text[class*="font-mono"]', els => els.map(e => e.textContent.trim()));
  const radarCircles = await page.$$eval('#radar-card-container svg circle', els => els.map(c => ({
    r: c.getAttribute('r'),
    fill: c.getAttribute('fill')
  })));
  console.log('5. Radar Chart Verification:');
  console.log('   6 Axis Labels:', radarLabels);
  console.log('   6 Axis Scores (/100):', radarScores);
  console.log('   Vertex Circles Count:', radarCircles.length, '(Expected: 6)');
  console.log('   Vertex 1 (AHR999) Dot Color:', radarCircles[0]?.fill, '(Expected: #10B981 if >= 80)');

  // 6. Verify Tab 1: Recent Signals Table
  const tableHeaders = await page.$$eval('table thead th', ths => ths.map(t => t.innerText.trim()));
  const tableRows = await page.$$eval('table tbody tr', trs => {
    return trs.map(tr => {
      const tds = tr.querySelectorAll('td');
      if (tds.length >= 4) {
        return {
          pillar: tds[0].innerText.trim(),
          indicator: tds[1].innerText.trim().replace(/\n/g, ' '),
          triggerPrice: tds[2].innerText.trim().replace(/\n/g, ' • '),
          action: tds[3].innerText.trim()
        };
      }
      return null;
    }).filter(Boolean);
  });
  const tab1Footer = await page.$eval('div.border-t.border-gray-100 span.text-\\[10px\\]', el => el.innerText.trim());

  console.log('6. Tab 1 (Recent Signals) Verification:');
  console.log('   Headers:', tableHeaders);
  console.log('   Footer text (No hardcoded 8):', tab1Footer);
  console.table(tableRows);

  // 7. Verify Tab 2: Scale-Out Plan (Exit Ladder)
  const scaleOutTabButton = await page.$('button:has-text("Kế Hoạch Thoái Vốn"), button:has-text("Scale-Out Plan")');
  if (scaleOutTabButton) {
    await scaleOutTabButton.click();
    await page.waitForTimeout(500);
  }

  const tab2Rows = await page.$$eval('table tbody tr', trs => {
    return trs.map(tr => {
      const tds = tr.querySelectorAll('td');
      if (tds.length >= 4) {
        return {
          tier: tds[0].innerText.trim(),
          scoreTrigger: tds[1].innerText.trim().replace(/\n/g, ' • '),
          sellPct: tds[2].innerText.trim(),
          targetPrice: tds[3].innerText.trim()
        };
      }
      return null;
    }).filter(Boolean);
  });
  const tab2Footer = await page.$eval('div.border-t.border-gray-100 span.text-\\[10px\\]', el => el.innerText.trim());

  console.log('7. Tab 2 (Scale-Out Plan) Verification:');
  console.log('   Footer Summary (Weighted Exit & 15% Moonbag):', tab2Footer);
  console.table(tab2Rows);

  // Capture Screenshots
  await page.screenshot({ path: path.join(artifactDir, 'terminal_upgrade_spline_top.png'), fullPage: false });

  await page.evaluate(() => window.scrollBy(0, 460));
  await page.waitForTimeout(1000);
  await page.screenshot({ path: path.join(artifactDir, 'terminal_upgrade_analytics_bottom.png'), fullPage: false });

  // Switch back to Tab 1 to screenshot
  const recentTabButton = await page.$('button:has-text("Tín Hiệu Gần Đây"), button:has-text("Recent Signals")');
  if (recentTabButton) {
    await recentTabButton.click();
    await page.waitForTimeout(500);
  }

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(artifactDir, 'terminal_upgrade_full_page.png'), fullPage: true });

  console.log('📸 All screenshots saved successfully.');
  await browser.close();
}

runAudit().catch(err => {
  console.error('Audit failed:', err);
  process.exit(1);
});
