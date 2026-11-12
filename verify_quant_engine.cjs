const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

async function verifyQuantEngine() {
  console.log('🚀 Launching headless browser to verify Live Quant Engine...');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1536, height: 1000 }
  });
  const page = await context.newPage();

  // Listen for console logs and errors
  page.on('console', msg => {
    if (msg.type() === 'error') {
      console.log('Browser Error:', msg.text());
    }
  });

  console.log('Navigating to http://localhost:5173 ...');
  await page.goto('http://localhost:5173', { waitUntil: 'domcontentloaded', timeout: 30000 });

  // Wait for React to render and quantitative engine to calculate
  await page.waitForTimeout(4000);

  // Take screenshot of the top dashboard
  const artifactDir = 'C:/Users/thund/.gemini/antigravity/brain/2f43d1ec-8798-4740-98c7-2a494beb94e2';
  const dashPath = path.join(artifactDir, 'quant_engine_dashboard_live.png');
  await page.screenshot({ path: dashPath, fullPage: false });
  console.log('📸 Saved Dashboard Screenshot to:', dashPath);

  // Evaluate text content to verify values are non-NaN and calculated
  const pageText = await page.innerText('body');
  const hasNaN = pageText.includes('NaN');
  console.log('Contains NaN text:', hasNaN ? '❌ YES (ERROR)' : '✅ NO (CLEAN)');

  // Extract specific values from page
  const scoreElement = await page.$('.text-4xl.font-extrabold, .text-3xl.font-extrabold');
  if (scoreElement) {
    const scoreText = await scoreElement.innerText();
    console.log('Score Header Text:', scoreText);
  }

  // Scroll down slightly to capture the charts and table
  await page.evaluate(() => window.scrollBy(0, 450));
  await page.waitForTimeout(1000);

  const chartsPath = path.join(artifactDir, 'quant_engine_charts_live.png');
  await page.screenshot({ path: chartsPath, fullPage: false });
  console.log('📸 Saved Charts & Signals Screenshot to:', chartsPath);

  // Scroll down further to capture full signals table
  await page.evaluate(() => window.scrollBy(0, 400));
  await page.waitForTimeout(1000);

  const signalsPath = path.join(artifactDir, 'quant_engine_signals_live.png');
  await page.screenshot({ path: signalsPath, fullPage: false });
  console.log('📸 Saved Full Signals Table Screenshot to:', signalsPath);

  await browser.close();
  console.log('✨ Quant Engine Verification Completed Successfully!');
}

verifyQuantEngine().catch(err => {
  console.error('Test execution failed:', err);
  process.exit(1);
});

