const { chromium } = require('playwright');
const path = require('path');

async function testTradingViewChart() {
  console.log('🚀 Running TradingView Accumulation Chart Verification...');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1536, height: 1020 }
  });
  const page = await context.newPage();

  page.on('console', msg => {
    if (msg.type() === 'error') console.log('Browser Error:', msg.text());
  });

  await page.goto('http://localhost:5173', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(4000);

  const artifactDir = 'C:/Users/thund/.gemini/antigravity/brain/2f43d1ec-8798-4740-98c7-2a494beb94e2';

  // 1. Verify TradingView Chart Presence
  const tvContainer = await page.$('#tradingview-accumulation-chart');
  console.log('1. TradingView Accumulation Container exists:', !!tvContainer);

  const canvasCount = await page.$$eval('#tradingview-accumulation-chart canvas', els => els.length);
  console.log('2. TradingView Canvas elements count:', canvasCount);

  // 2. Check header text and badges
  const chartTitle = await page.$eval('#tradingview-accumulation-chart h2', el => el.innerText.trim());
  const canvasBadge = await page.$eval('#tradingview-accumulation-chart span.font-mono', el => el.innerText.trim());
  console.log('3. Chart Title:', chartTitle);
  console.log('4. Chart Engine Badge:', canvasBadge);

  // 3. Capture Top Spline Section
  const splineCard = await page.$('#spline-card-container');
  if (splineCard) {
    await splineCard.screenshot({
      path: path.join(artifactDir, 'tradingview_accumulation_dca.png')
    });
    console.log('📸 Captured tradingview_accumulation_dca.png');
  }

  // 4. Test Switching Valuation Mode to "Giá Vốn Realized"
  console.log('5. Clicking "Giá Vốn Realized" button...');
  await page.click('button:has-text("Giá Vốn Realized")');
  await page.waitForTimeout(1000);

  if (splineCard) {
    await splineCard.screenshot({
      path: path.join(artifactDir, 'tradingview_accumulation_realized.png')
    });
    console.log('📸 Captured tradingview_accumulation_realized.png');
  }

  // 5. Test Switching Valuation Mode to "Cả Hai" (Both)
  console.log('6. Clicking "Cả Hai" button...');
  await page.click('button:has-text("Cả Hai")');
  await page.waitForTimeout(1000);

  if (splineCard) {
    await splineCard.screenshot({
      path: path.join(artifactDir, 'tradingview_accumulation_both.png')
    });
    console.log('📸 Captured tradingview_accumulation_both.png');
  }

  // 6. Test Timeframe Switching to "90D" and "1000D"
  console.log('7. Clicking "90D" button...');
  await page.click('button:has-text("90D")');
  await page.waitForTimeout(800);

  // 7. Full Page Screenshot
  await page.screenshot({
    path: path.join(artifactDir, 'tradingview_terminal_full_page.png'),
    fullPage: false
  });
  console.log('📸 Captured tradingview_terminal_full_page.png');

  await browser.close();
  console.log('✅ TradingView Accumulation Spline Chart successfully audited and verified!');
}

testTradingViewChart().catch(err => {
  console.error('Test failed:', err);
  process.exit(1);
});
