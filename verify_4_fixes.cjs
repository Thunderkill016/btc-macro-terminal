const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

async function runAudit() {
  console.log('🚀 Running 4 Fixes Verification Test...');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1536, height: 1000 }
  });
  const page = await context.newPage();

  page.on('console', msg => {
    if (msg.type() === 'error') console.log('Browser Error:', msg.text());
  });

  await page.goto('http://localhost:5173', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(4000);

  const artifactDir = 'C:/Users/thund/.gemini/antigravity/brain/2f43d1ec-8798-4740-98c7-2a494beb94e2';

  // 1. Verify Header Cycle Text
  const headerPill = await page.locator('div:has-text("Chu Kỳ 1 Tuần"), div:has-text("Halving 4")').first();
  const headerText = await headerPill.innerText();
  console.log('1. Header Cycle Pill Text:', headerText);

  // 2. Verify Spline Chart Elements (Circles, Dashed DCA Line, Y-Axis)
  const splineCircles = await page.$$eval('#spline-card-container svg circle', els => els.length);
  const dashedDcaLines = await page.$$eval('#spline-card-container svg line[stroke="#F59E0B"]', els => els.length);
  const splineYAxisText = await page.$$eval('#spline-card-container svg text', els => els.map(e => e.textContent));
  console.log('2. Spline Chart Circle Count:', splineCircles, '(Expected: 0 stray circles)');
  console.log('   DCA Fair Value Dashed Line Count:', dashedDcaLines, '(Expected: >= 1)');
  console.log('   Spline Y-Axis Text Elements:', splineYAxisText);

  // 3. Verify Net Spot Flow Y-Axis Labels
  const barYLabels = await page.$$eval('#bar-card-container svg text', els => els.map(e => e.textContent));
  console.log('3. Net Spot Flow Y-Axis Labels:', barYLabels);

  // 4. Verify Table Prices (Must not all be identical live price)
  const rows = await page.$$eval('table tbody tr', trs => {
    return trs.map(tr => {
      const tds = tr.querySelectorAll('td');
      if (tds.length >= 4) {
        return {
          date: tds[0].innerText.trim(),
          indicator: tds[1].innerText.trim().replace(/\n/g, ' '),
          price: tds[2].innerText.trim(),
          action: tds[3].innerText.trim()
        };
      }
      return null;
    }).filter(Boolean);
  });
  console.log('4. Recent Signals Table Rows:');
  console.table(rows);

  const prices = rows.map(r => r.price);
  const uniquePrices = new Set(prices);
  console.log('   Unique Prices count:', uniquePrices.size, 'out of', prices.length);

  // Capture Screenshots
  await page.screenshot({ path: path.join(artifactDir, 'fix_header_spline_live.png'), fullPage: false });

  await page.evaluate(() => window.scrollBy(0, 500));
  await page.waitForTimeout(1000);
  await page.screenshot({ path: path.join(artifactDir, 'fix_bottom_grid_live.png'), fullPage: false });

  console.log('📸 Screenshots saved to artifact directory.');
  await browser.close();
}

runAudit().catch(err => {
  console.error('Audit failed:', err);
  process.exit(1);
});

