const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

async function testCalibratedQuant() {
  console.log('🚀 Running Calibrated Quant Engine Test against CoinGlass benchmarks...');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1536, height: 1000 }
  });
  const page = await context.newPage();

  page.on('console', msg => {
    if (msg.type() === 'error') console.log('Browser Error:', msg.text());
  });

  await page.goto('http://localhost:5173', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(4500);

  const artifactDir = 'C:/Users/thund/.gemini/antigravity/brain/2f43d1ec-8798-4740-98c7-2a494beb94e2';

  // 1. Extract Master Score
  const scoreText = await page.$eval('.text-3xl.font-extrabold', el => el.innerText.trim());
  console.log('1. Live Master Score:', scoreText, '(Target: 64 - 70 / 100)');

  // 2. Extract Badge description
  const badgeText = await page.$eval('.text-xs.font-semibold.text-emerald-600', el => el.innerText.trim());
  console.log('2. Regime Badge:', badgeText);

  // 3. Extract 4 KPI Cards
  const kpiCards = await page.$$eval('.grid.grid-cols-2.gap-4 .text-xl.font-bold', els => els.map(e => e.innerText.trim()));
  console.log('3. KPI Card Values:', {
    optimalDcaOrder: kpiCards[0],
    mvrvPercentile: kpiCards[1],
    ahr999: kpiCards[2],
    spotWinrate: kpiCards[3]
  });

  // 4. Extract Signals Table rows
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

  console.log('4. Recent Signals Rows:');
  console.table(rows);

  const rsiRow = rows.find(r => r.indicator.includes('RSI'));
  console.log('   Weekly RSI-14 Row:', rsiRow);

  // Save full screenshots
  await page.screenshot({ path: path.join(artifactDir, 'calibrated_quant_top.png'), fullPage: false });
  await page.evaluate(() => window.scrollBy(0, 500));
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(artifactDir, 'calibrated_quant_bottom.png'), fullPage: false });

  console.log('📸 Screenshots saved to:', artifactDir);
  await browser.close();
}

testCalibratedQuant().catch(err => {
  console.error('Test execution failed:', err);
  process.exit(1);
});

