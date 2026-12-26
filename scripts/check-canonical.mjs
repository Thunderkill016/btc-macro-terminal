// Local-only production-bundle smoke test. No live HTTP or WebSocket traffic.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const index = readFileSync('dist/index.html','utf8');
const origin = 'http://127.0.0.1:4173';
const bundle = await build({
  stdin:{contents:"export {canonicalFixture} from './src/tests/canonicalFixture'; export {default as front, renderCrawlerDigestHtml, displaySnapshot} from './frontend-worker/index'; export * from './src/domain/quant/canonicalSnapshot';",resolveDir:process.cwd()},
  format:'esm', platform:'node', bundle:true, write:false,
});
const {front,canonicalFixture,buildCanonical,displaySnapshot,renderCrawlerDigestHtml} = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const browser = await chromium.launch({channel:'chrome'});
try {
  for (const width of [1440,390]) {
    const ctx = await browser.newContext({serviceWorkers:'block',viewport:{width,height:900},isMobile:width<500,locale:'vi-VN'});
    const now = Date.now()-3000;
    const day = n=>new Date(now-n*86400000).toISOString().slice(0,10);
    const term = {live:{price:64000,timestamp:now,spotSources:['Kraken']},
      quant:{dailyBasis:{source:'Coinbase',receivedAt:now,count:200},
        weeklyBasis:{source:'Coin Metrics 7D',receivedAt:now,count:200},geom200d:60412.5,sma200w:46567, strategy:canonicalFixture(0.73,now,64000).strategy}};
    const basis = {source:'bgeometrics_cointime_cdn',fetchedAtUtc:new Date(now).toISOString(),
      realizedPriceUtxoUsd:53214,realizedPriceDate:day(1),trueMarketMeanUtxoUsd:58700,trueMarketMeanUtxoDate:day(1),
      sthRealizedPriceUtxoUsd:69987,sthRealizedPriceDate:day(8)};
    let canonical = buildCanonical(term,basis,now);
    canonical.market = {oiUsd:27e9, venues:['Fixture A','Fixture B'],oiAt:new Date(now).toISOString(),
      premiumPct:-0.1292,premiumAt:new Date(now).toISOString(),reference:'fixture',cached:false,
      aviv:64000/58700,fearGreed:{value:0,date:day(0)}};
    const expected = ['$60,412.5','$46,567','$53,214','$58,700'];
    const base = {price:64000,change24h:0,lastUpdated:now,spotSources:['Kraken'],score:52,mvrv:1.2,
      p2pUsdtVndRate:25000,officialUsdVndRate:25000,realizedPrice:55555,sma200w:44444};
    const digest = renderCrawlerDigestHtml(displaySnapshot(base,canonical),{term,cointime:basis});
    for(const level of expected) assert.ok(digest.includes(level),'SSR missing '+level);
    let api = 0.73;
    const publicData = ()=>({canonical_snapshot:canonical,applied_multiplier:api,effective_gate:{applied_multiplier:api},
      freshness_registry:[{metric:'true_market_mean',stale:true,source:'stale API alias'},
        {metric:'sth_realized_price',license:'verify_subscription_and_terms'}],
      valuation:{dcaMultiplier:api},quant:{recommendedMultiplier:api},credit_stress:{hy_oas_pct:null},
      cron_usage:{rows_read:17,rows_written:3,subrequests_observed:9,finished_at:day(0),cron:'*/5 * * * *'}});
    await ctx.routeWebSocket(/.*/,()=>{});
    await ctx.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname;
      if(url.origin!==origin || req.method()!=='GET') return route.abort();
      if(/^\/assets\/[\w.-]+$/.test(path)||path==='/status-parity.js')return route.fulfill({path:'dist'+path});
      if(path==='/api/v1/canonical') return route.fulfill({json:canonical});
      if(path==='/api/v1/public/snapshot') return route.fulfill({json:publicData()});
      if(path==='/status'||path==='/methodology'){
        const response=await front.fetch(new Request(url),{EDGE_WORKER:{fetch:async()=>Response.json(publicData())}});
        assert.equal(response.headers.get('X-Robots-Tag'),'noindex, nofollow');
        return route.fulfill({contentType:'text/html',body:await response.text()});
      }
      if(['/', '/onchain','/quant','/market','/research','/settings','/portfolio','/derivatives','/verify'].includes(path)){
        const json=JSON.stringify(displaySnapshot(base,canonical));
        const tag='<script type="application/json" id="btc-ssr-snapshot">'+json+'</script>';
        return route.fulfill({contentType:'text/html',body:index.replace('</head>',tag+'</head>')});
      }
      return route.abort();
    });
    const page=await ctx.newPage();
    await page.addInitScript(()=>{
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.fixtureBrief=text;}}});
    });
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message.slice(0,140)));
    page.setDefaultTimeout(12000);
    const visit=async path=>page.goto(origin+path,{waitUntil:'domcontentloaded',timeout:30000});
    const overflow=async path=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,path+' overflow');
    const status=async state=>{
      await visit('/status');
      await page.waitForLoadState('load');
      assert.equal(await page.locator('#gate-result').innerText(),state,await page.locator('#gate-detail').innerText());
      const body=await page.locator('body').innerText();
      assert.equal(await page.locator('meta[name=robots]').getAttribute('content'),'noindex, nofollow');
      assert.ok(body.includes('rows_read 17') && body.includes('rows_written 3'));
      for (const name of ['DSR','PBO','Conformal 80%']) assert.ok(body.includes(name+' · '));
      assert.ok(body.includes('Purged walk-forward'));
      assert.match(await page.locator('tr').filter({hasText:'True Market Mean'}).innerText(),/FRESH/);
      assert.ok(!body.includes('*/5 * * * *') && !body.includes('sth_realized_price'));
      assert.ok(!body.includes('?/?'));
      const sth=page.locator('tr').filter({hasText:'Giá vốn STH'});
      assert.equal(await sth.locator('td').first().evaluate(el=>getComputedStyle(el).whiteSpace),'nowrap');
      assert.equal(await sth.locator('td').last().evaluate(el=>getComputedStyle(el).whiteSpace),'nowrap');
      await overflow('/status');
    };
    await status('CHECK');
    const gates=[];
    for(const path of ['/','/quant','/market','/onchain','/derivatives']){
      await visit(path);
      const panel=page.getByTestId('canonical-levels');
      await panel.waitFor();
      assert.equal(await panel.getAttribute('data-snapshot'),canonical.id);
      assert.deepEqual(await panel.locator('[data-level]').allTextContents(),expected);
      const sth=await page.getByTestId('snapshot-sth').innerText();
      assert.ok(sth.includes('$69,987') && sth.includes(day(8)) && /Trễ|Delayed/.test(sth),sth);
      if(path==='/' || path==='/quant'){
        const gate=page.getByTestId('rendered-gate-'+(path==='/'?'overview':'quant'));
        await gate.filter({hasText:/×/}).waitFor();
        gates.push(await gate.innerText());
        if(path==='/quant'){
          const audit=page.getByTestId('phase2-audit');
          await audit.locator('summary').press('Enter');
          assert.match(await audit.innerText(),/Purged walk-forward/);
        }
        if(path==='/'){
          assert.match(await page.locator('body').innerText(),/Fixture A, Fixture B/);
          assert.match(await page.locator('body').innerText(),/-0\.1292%/);
          const theme=page.getByRole('button',{name:/Chuyển sang giao diện|Switch to .* theme/});
          const initialTheme=await theme.getAttribute('aria-label');
          await theme.press('Enter');
          assert.notEqual(await theme.getAttribute('aria-label'),initialTheme);
          await theme.press('Enter');
          await page.getByTestId('model-reliability').waitFor();
          // The published multiplier can render before the local budget has hydrated.
          const plan = page.getByTestId('overview-3tier-plan-card');
          await plan.getByTestId('hard-gate-applied-mult').waitFor();
          const card = await plan.innerText();
          assert.match(card,/Hard Gate \/ (tháng|month)/i);
          assert.match(card,/\$365\b/);
          await page.getByRole('heading',{name:/The Read/}).waitFor();
          const copy=page.getByRole('button',{name:'Copy Brief 1-Click'});
          await copy.press('Enter');
          const brief=await page.evaluate(()=>window.fixtureBrief);
          assert.match(brief,/@spotbtc9999/);
          for(const value of expected) assert.ok(brief.includes(value));
          const btn=page.getByRole('button',{name:'Clean Capture Mode'});
          await btn.press('Enter');
          assert.equal(await btn.getAttribute('aria-pressed'),'true');
          await page.getByTestId('desktop-sidebar').waitFor({state:'hidden'});
          await overflow('/');
          await btn.press('Enter');
          assert.equal(await btn.getAttribute('aria-pressed'),'false');
          for(const name of ['Full History','Cycle 4','Modern Era','6M','3M','1Y']){
            const range=page.getByRole('button',{name,exact:true});
            await range.press('Enter');
            assert.equal(await range.getAttribute('aria-pressed'),'true');
          }
          const pngPromise=page.waitForEvent('download');
          await page.getByRole('button',{name:/Xuất PNG|Export PNG/}).click();
          assert.match((await pngPromise).suggestedFilename(),/^btc-quant-.*-1y\.png$/);
        }
      }
      await overflow(path);
      console.log('PASS',width,path,expected.join(' '),gates.join(' '));
    }
    assert.deepEqual(gates,['0.73×','0.73×']);
    await status('PASS');
    api=2;
    await status('MISMATCH');
    api=0.73;
    // Fault injection only in this isolated test tab. No production credentials or writes.
    await page.evaluate(()=>{
      const key='btc.gate.quant',record=JSON.parse(sessionStorage.getItem(key));
      sessionStorage.setItem(key,JSON.stringify({...record,text:'0.50×'}));
    });
    await status('MISMATCH');
    canonical=buildCanonical({...term,quant:{...term.quant,sma200w:undefined}},basis,now+1);
    await status('CHECK');
    await visit('/');
    await page.getByTestId('canonical-levels').waitFor();
    assert.deepEqual(await page.locator('[data-level]').allTextContents(),[expected[0],'—',...expected.slice(2)]);
    await page.getByTestId('model-reliability').waitFor();
    await page.getByTestId('partial-invalidation').waitFor();
    canonical=buildCanonical({...term,quant:{...term.quant,
      weeklyBasis:{source:'OKX',count:199,cached:true,receivedAt:now-86400000}}},
      {...basis,trueMarketMeanUtxoUsd:null},now+2);
    await visit('/quant');
    await page.getByTestId('canonical-levels').waitFor();
    assert.equal(await page.locator('[data-level="ma200w"]').innerText(),'46,567 USDT');
    assert.match(await page.getByTestId('canonical-levels').innerText(),/OKX · SMA 1W \(199\)/);
    assert.match(await page.getByTestId('canonical-levels').innerText(),/1\.185/);
    await visit('/portfolio');
    await page.getByTestId('portfolio-custody-page').waitFor();
    assert.ok((await page.locator('body').textContent()).includes('$53,214'));
    await overflow('/portfolio');
    await visit('/verify');
    await page.getByTestId('verify-proof-page').waitFor();
    await overflow('/verify');
    await visit('/settings');
    const monthly=page.getByRole('button',{name:/^(Hằng tháng|Monthly)$/});
    assert.equal(await monthly.getAttribute('aria-pressed'),'true');
    await overflow('/settings');
    await visit('/research');
    assert.equal(await page.getByRole('radio',{name:/^Hằng tháng$|^Monthly$/}).getAttribute('aria-checked'),'true');
    await overflow('/research');
    await visit('/methodology');
    await overflow('/methodology');
    assert.deepEqual(errors,[]);
    console.log('PASS',width,'11 routes · SSR · brief · ranges · PNG · capture · theme · parity');
    await ctx.close();
  }
} finally {await browser.close();}
