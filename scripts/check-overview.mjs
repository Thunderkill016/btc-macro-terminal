// Run after npm run build. All requests and WebSockets are intercepted locally.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const origin = 'http://127.0.0.1:4173';
const browser = await chromium.launch({ channel: 'chrome' });
const index = readFileSync('dist/index.html', 'utf8');
let failures = 0;

async function check(name, { block, width = 1440, snapshot, path = '/', publicSnapshot, sthReference }, run) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width, height: 844 } });
  const chunks = [];
  let ticker;
  await ctx.routeWebSocket(/.*/, socket => {
    if (socket.url().endsWith('@ticker')) ticker = socket;
  });
  await ctx.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || route.request().method() !== 'GET') return route.abort();
    if (url.pathname === '/api/overview/sth-reference') {
      chunks.push(url.pathname);
      return sthReference ? route.fulfill({ json: sthReference }) : route.fulfill({ status: 503 });
    }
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

const yesterday = new Date(Date.now() - 86400_000).toISOString().slice(0, 10);
const reference = {
  source: 'Explore21', methodVersion: 2, cohortDays: 155, date: yesterday, usdPerBtc: 53876.127,
  asOfBlock: 970000, license: 'CC BY 4.0',
};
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

  await check('Separate cycle indicators, date, score thresholds and keyboard evidence on mobile', {
    width: 320, snapshot: {
      price: 45100, lastUpdated: Date.now() - 800000, score: 79, spotSources: ['Kraken'], fngValue: 0,
    },
  }, async page => {
    const panel = page.getByTestId('overview-cycle');
    await panel.waitFor();
    const text = await page.getByTestId('cycle-valuation').innerText();
    assert.match(text, /Chiết khấu/);
    assert.doesNotMatch(text, /Chiết khấu sâu/);
    assert.match(text, /UTC · Cũ/);
    assert.equal(await page.getByTestId('cycle-fear-greed').innerText(), '0/100');
    assert.match(await page.getByTestId('cycle-reversal').innerText(), /Chưa xác nhận/);
    const button = page.getByTestId('cycle-open-audit');
    await button.press('Enter');
    const modal = page.getByTestId('cycle-audit');
    await modal.waitFor();
    assert.match(await modal.innerText(), /6 trụ cột chưa được kiểm chứng/);
    for (const h of [30, 90, 180, 365]) {
      const control = modal.getByRole('button', { name: h + ' ngày', exact: true });
      await control.press('Space');
      assert.equal(await control.getAttribute('aria-pressed'), 'true');
      assert.equal(await modal.evaluate(el => el.scrollWidth > el.clientWidth + 1), false);
      if (h === 90) {
        assert.match(await modal.innerText(), /13\/18/);
        assert.match(await modal.innerText(), /BSS -0.110/);
      }
    }
    await modal.locator('summary').last().press('Enter');
    assert.match(await modal.innerText(), /trượt giá/);
    await modal.evaluate(el => el.addEventListener('close', () => { el.dataset.closed = 'true'; }, { once: true }));
    await page.keyboard.press('Escape');
    assert.ok(await button.evaluate(el => el === document.activeElement));
    await page.getByTestId('cycle-sources').press('Enter');
    await page.locator('[data-testid="cycle-audit"][data-closed="true"]').waitFor({ state: 'attached' });
    await page.getByTestId('source-summary').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'SUMMARY');
  });

  for (const width of [360, 1440]) await check('Matched C/D/E evidence at width ' + width, {
    width, snapshot: { price: 45100, lastUpdated: Date.now() - 20000, score: 79, spotSources: ['Kraken'] },
  }, async page => {
    const button = page.getByTestId('cycle-open-audit');
    await button.press('Enter');
    const modal = page.getByTestId('cycle-audit');
    await modal.getByRole('button', { name: 'Mô hình C, D, E' }).press('Enter');
    const panel = page.getByTestId('regime-evidence');
    await panel.waitFor();
    for (const [h, value] of [[30, '0,25911'], [90, '0,25614'], [180, '0,24114']]) {
      await panel.getByRole('button', { name: h + ' ngày', exact: true }).press('Space');
      assert.ok((await panel.innerText()).includes(value));
      assert.equal(await modal.evaluate(el => el.scrollWidth > el.clientWidth + 1), false);
    }
    assert.match(await panel.innerText(), /chưa ước lượng khoảng 95%/);
    await panel.locator('summary').press('Enter');
    assert.match(await panel.innerText(), /Deribit/);
    await page.keyboard.press('Escape');
    assert.ok(await button.evaluate(el => el === document.activeElement));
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
    assert.equal(await page.getByTestId('cycle-fear-greed').innerText(), '—');
    assert.match(await page.getByTestId('cycle-sources').innerText(), /0\/6/);
    assert.equal(await page.getByTestId('overview-edge-valuation').count(), 0);
    assert.equal(await page.getByTestId('hard-gate-applied-mult').count(), 0);
    assert.doesNotMatch(await home(page).innerText(), /75,925|NaN|Infinity/);
    await page.getByTestId('sth-reference-state').filter({ hasText: /Chưa lấy được bản mới hợp lệ/ }).waitFor();
    assert.equal(await page.getByTestId('sth-reference-value').count(), 0);
    await page.getByTestId('overview-hold').getByRole('button').press('Enter');
    await page.getByTestId('source-summary').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'SUMMARY');
  });

  await check('Stale ETF and STH stay excluded with a newer Explore21 reading and a recovered quote', {
    sthReference: reference,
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
    const ref = page.getByTestId('sth-reference');
    await page.getByTestId('sth-reference-value').waitFor();
    assert.match(await ref.innerText(), /53,876.13 USD\/BTC/);
    assert.match(await ref.innerText(), /Không dùng để phân bổ/);
    assert.equal(await ref.locator('time').getAttribute('datetime'), yesterday);
    const method = page.getByTestId('sth-method');
    assert.match(await method.innerText(), /155 ngày/);
    assert.equal(await method.getByRole('link', { name: 'Explore21' }).getAttribute('href'), 'https://charts.explore21.com/bitcoin-realized-price');
    assert.match(await method.innerText(), /CC BY 4.0/);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.innerText), 'Explore21');
    assert.match(await page.getByTestId('overview-edge-valuation').innerText(), /43,900/);
    assert.equal(await page.getByTestId('overview-single-action-headline').count(), 0);
  });

  await check('A current primary snapshot skips the second provider without certifying live input', {
    snapshot: {
      price: 45000, lastUpdated: Date.now() - 20000, score: 62, spotSources: ['Kraken'],
      valuationSthDate: yesterday, valuationSthStale: false, valuationSthSource: 'bgeometrics_cointime_cdn',
    }, sthReference: reference,
  }, async (page, chunks) => {
    await page.getByTestId('overview-hold').getByRole('button').press('Enter');
    const details = page.getByTestId('source-summary');
    await details.waitFor();
    assert.ok((await details.innerText()).includes('Chưa xác nhận · BGeometrics · ' + yesterday));
    assert.equal(chunks.includes('/api/overview/sth-reference'), false);
    assert.equal(await page.getByTestId('sth-reference').count(), 0);
    assert.equal(await page.getByTestId('overview-single-action-headline').count(), 0);
  });

  await check('An unclosed daily observation cannot replace a missing STH source', {
    width: 320, sthReference: { ...reference, date: new Date().toISOString().slice(0, 10) },
  }, async page => {
    await page.getByTestId('sth-reference-state').filter({ hasText: /Chưa lấy được bản mới hợp lệ/ }).waitFor();
    assert.equal(await page.getByTestId('sth-reference-value').count(), 0);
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
    await page.getByRole('tab', { name: /Vĩ mô & FX/i }).click();
    assert.match(await home(page).innerText(), /26\.411/);
    assert.match(await home(page).innerText(), /ThunderFeed/);
  });

  await check('Daily close is separate from the quote in both time ranges', { width: 390 }, async page => {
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
    await page.getByTestId('module-recovery').waitFor();
    assert.ok(await page.getByTestId('overview-3tier-plan-card').isVisible());
    assert.ok(await page.getByTestId('overview-decision-rail').isVisible());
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
