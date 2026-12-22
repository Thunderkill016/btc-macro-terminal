// Run after npm run build. All requests and WebSockets are intercepted locally.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const origin = 'http://127.0.0.1:4173';
const browser = await chromium.launch({ channel: 'chrome' });
const index = readFileSync('dist/index.html', 'utf8');
let failures = 0;

async function check(name, { block, width = 1440, snapshot, path = '/', publicSnapshot }, run) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width, height: 844 } });
  const chunks = [];
  let ticker;
  await ctx.routeWebSocket(/.*/, socket => {
    if (socket.url().endsWith('@ticker')) ticker = socket;
  });
  await ctx.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || route.request().method() !== 'GET') return route.abort();
    if (url.pathname === '/api/v1/public/snapshot' && publicSnapshot) {
      return route.fulfill({ json: publicSnapshot });
    }
    if (url.pathname === path) {
      const fixture = snapshot ? '<script type="application/json" id="btc-ssr-snapshot">' + JSON.stringify(snapshot) + '</script>' : '';
      return route.fulfill({ contentType: 'text/html', body: index.replace('</head>', fixture + '</head>') });
    }
    if (!/^\/assets\/[\w.-]+$/.test(url.pathname)) return route.abort();
    chunks.push(url.pathname);
    if (block && url.pathname.includes(block)) return route.abort();
    return route.fulfill({ path: 'dist' + url.pathname });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.name));
  try {
    await page.goto(origin + path, { waitUntil: 'domcontentloaded', timeout: 15000 });
    await run(page, chunks, price => ticker.send(JSON.stringify({
      c: String(price), P: '0.14', h: '64000', l: '55000', v: '125', E: Date.now() - 100,
    })));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.deepEqual(errors, []);
    console.log('PASS', name);
  } catch (e) {
    failures++;
    console.error('FAIL', name, e.message.slice(0, 190), errors, 'dialogs fetched', chunks.filter(c => c.includes('Modal-')).length);
  } finally {
    await ctx.close();
  }
}

const home = page => page.getByTestId('overview-page');
const openTrade = page => page.getByRole('button', { name: 'Ghi nhận lệnh', exact: true }).click();
try {
  await check('Dated valuation remains readable with a blocked feed, no action and no jump button', {
    width: 390, snapshot: {
      price: 45523.19, lastUpdated: Date.now() - 95000, score: 88, spotSources: ['Kraken', 'Coinbase'],
      mvrv: 0.92, realizedPrice: 49715, sma200w: 68928,
    },
  }, async page => {
    await home(page).waitFor();
    assert.equal(await page.getByTestId('section-jump').count(), 0);
    const panel = page.getByTestId('overview-edge-valuation');
    await panel.waitFor();
    assert.match(await panel.innerText(), /0\.92×/);
    assert.match(await panel.innerText(), /49,715/);
    assert.match(await panel.innerText(), /68,928/);
    assert.match(await page.getByTestId('overview-valuation-score-badge').innerText(), /88\/100/);
    assert.ok(await page.getByTestId('overview-hold').isVisible());
    assert.equal(await page.getByTestId('overview-single-action-headline').count(), 0);
    await panel.locator('summary').press('Enter');
    assert.match(await panel.innerText(), /25%/);
  });

  await check('A missing bootstrap can recover valuation from the public snapshot', {
    publicSnapshot: {
      spot: { price: 50100, timestamp: Date.now() - 70000, spotSources: ['Kraken'] },
      valuation: { cycleScore: 0, mvrv: 1.12, sma200wUsd: 61111 },
      quant: { realizedPrice: 44732 },
    },
  }, async page => {
    await page.getByTestId('overview-edge-valuation').waitFor();
    assert.match(await page.getByTestId('overview-valuation-score-badge').innerText(), /0\/100/);
    assert.match(await page.getByTestId('overview-edge-valuation').innerText(), /1\.12×/);
    assert.equal(await page.getByTestId('overview-quote').innerText(), '50,100.00 USD');
    assert.ok(await page.getByTestId('overview-hold').isVisible());
  });

  await check('Absent and future inputs do not display synthetic valuation or simulated orders', {
    width: 360, publicSnapshot: {
      spot: { price: 50100, timestamp: Date.now() + 86400000 }, valuation: { cycleScore: 98 },
    },
  }, async page => {
    await page.getByTestId('overview-hold').waitFor();
    assert.equal(await page.getByTestId('overview-valuation-score-badge').count(), 0);
    assert.equal(await page.getByTestId('overview-edge-valuation').count(), 0);
    assert.equal(await page.getByTestId('hard-gate-applied-mult').count(), 0);
    assert.doesNotMatch(await home(page).innerText(), /75,925|NaN|Infinity/);
    await page.getByTestId('overview-hold').getByRole('button').press('Enter');
    await page.getByTestId('source-summary').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'SUMMARY');
  });

  await check('Stale ETF and STH stay excluded when the spot feed recovers', {
    width: 390, snapshot: {
      price: 43900, lastUpdated: Date.now() - 900000, score: 67, mvrv: 0.8, realizedPrice: 54875,
      valuationSthDate: '2020-12-01', valuationSthStale: true, spotSources: ['Kraken'],
      etfObservation: { latestDateIso: '2020-12-01', source: 'farside_etf_live', flow7dMillionsUSD: 998877 },
    },
  }, async (page, _, tick) => {
    await page.getByTestId('overview-hold').waitFor();
    await home(page).getByText('Dữ liệu cũ', { exact: true }).waitFor();
    assert.match(await home(page).innerText(), /Bản lưu cũ/);
    assert.doesNotMatch(await home(page).innerText(), /998,?877/);
    tick(61022.85);
    await page.getByTestId('overview-quote').filter({ hasText: '61,022.85 USDT' }).waitFor();
    assert.match(await page.getByTestId('overview-hold').innerText(), /2020-12-01/);
    await page.getByTestId('overview-hold').getByRole('button').press('Enter');
    const sth = page.getByTestId('source-summary').getByText('Giá vốn STH', { exact: true }).locator('..');
    assert.match(await sth.innerText(), /Chưa xác nhận · Edge · 2020-12-01 · Cũ/);
    assert.match(await page.getByTestId('overview-edge-valuation').innerText(), /43,900/);
    assert.equal(await page.getByTestId('overview-single-action-headline').count(), 0);
  });

  await check('Missing transaction chunk does not blank the landing page', { block: 'AddTransactionModal-' }, async (page, chunks) => {
    await page.waitForTimeout(850);
    assert.ok(await home(page).isVisible(), 'overview disappeared');
    assert.equal(chunks.filter(p => p.includes('Modal-')).length, 0);
    await openTrade(page);
    await page.getByTestId('module-recovery').waitFor();
    assert.ok(await home(page).isVisible());
    await page.keyboard.press('Escape');
    await page.getByTestId('module-recovery').waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => document.activeElement.innerText), 'Ghi nhận lệnh');
  });

  await check('Manual execution price and draft survive a tick', { width: 390 }, async (page, _, tick) => {
    await home(page).waitFor();
    await openTrade(page);
    const price = page.locator('input[name="priceUsd"]');
    const startingPrice = await price.inputValue();
    await page.locator('input[name="amountUsd"]').fill('600');
    await price.fill('60000');
    assert.equal(Number(await page.locator('input[name="amountBtc"]').inputValue()), 0.01);
    await price.fill('60111.44');
    assert.equal(await page.locator('input[name="amountUsd"]').inputValue(), '600');
    const notes = page.locator('input[name="notes"]');
    await notes.fill('draft');
    tick(61022.85);
    await home(page).getByText('61,022.85 USDT', { exact: true }).first().waitFor();
    assert.equal(await price.inputValue(), '60111.44', 'tick overwrote execution price');
    assert.equal(await notes.inputValue(), 'draft');
    assert.equal(startingPrice, '', 'mock price prefilled');
    await page.locator('input[name="amountBtc"]').fill('0.01');
    const fee = page.locator('input[name="feeUsd"]');
    await fee.fill('-2');
    await page.getByTestId('submit-transaction-btn').click();
    assert.equal(await fee.getAttribute('aria-invalid'), 'true');
    assert.ok(await fee.evaluate(el => el === document.activeElement));
    assert.ok(await page.getByRole('dialog').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
  });

  await check('FX and dated zero ETF flow survive a failed refresh', {
    width: 390, snapshot: {
      price: 45001.25, spotSources: ['Coinbase', 'Kraken'], lastUpdated: Date.now() - 91000,
      p2pUsdtVndRate: 26411, officialUsdVndRate: 26082, p2pSource: 'thunderfeed',
      etfObservation: { source: 'farside_etf_live', latestDateIso: new Date().toISOString().slice(0, 10), flow7dMillionsUSD: 0 },
    },
  }, async page => {
    await home(page).locator('summary').filter({ hasText: 'Chi tiết nguồn' }).press('Enter');
    await page.waitForTimeout(2200);
    const panel = home(page).getByTestId('source-summary');
    assert.match(await panel.innerText(), /ETF 7D · Farside · snapshot/i);
    assert.equal(await panel.getByText(/ETF 7D · Farside/i).locator('..').innerText().then(t => t.includes('Chưa xác nhận')), false);
    await home(page).locator('summary').filter({ hasText: 'Tỷ giá, vàng' }).press('Enter');
    assert.match(await home(page).innerText(), /26\.411/);
    assert.match(await home(page).innerText(), /ThunderFeed/);
  });

  await check('Daily close is separate from the quote in both time ranges', { width: 390 }, async page => {
    await page.getByTestId('overview-secondary-toggle').press('Enter');
    const label = page.getByTestId('overview-daily-close-label');
    await label.waitFor();
    const chart = label.locator('xpath=ancestor::section[1]');
    assert.match(await label.innerText(), /Đóng 1D UTC/);
    assert.match(await chart.innerText(), /365 nến đến 2026-11-07/);
    await chart.getByRole('button', { name: '90D', exact: true }).press('Enter');
    await chart.getByText(/90 nến đến 2026-11-07/).waitFor();
    assert.doesNotMatch(await chart.innerText(), /Spot:/);
  });

  await check('Failed chart keeps v238 controls and navigation available', { block: 'TradingViewAccumulationSplineChart-', width: 390 }, async page => {
    await page.getByTestId('overview-secondary-toggle').press('Enter');
    await page.getByTestId('module-recovery').waitFor();
    assert.ok(await page.getByTestId('overview-3tier-plan-card').isVisible());
    assert.ok(await page.getByTestId('overview-ai-sidebar').isVisible());
  });

  await check('Unavailable route leaves navigation usable', { block: 'VerifyProofPage-', path: '/verify' }, async page => {
    await page.getByTestId('module-recovery').waitFor();
    assert.ok(await page.locator('#main-content').isVisible());
  });

  await check('Entry failure leaves recovery link', { block: 'index-' }, async page => {
    await page.locator('#root a[href=""]').waitFor({timeout: 2500});
  });
} finally {
  await browser.close();
}
if (failures) process.exitCode = 1;
