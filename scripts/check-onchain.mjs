// Run after npm run build. Serve dist in memory, with no external requests or writes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const origin = 'https://btc.thunderkill016.workers.dev';
const now = Date.now();
const day = n => new Date(now - n*86400000).toISOString().slice(0,10);
const received = new Date(now-30000).toISOString();
const history = Array.from({length:365}, (_,i)=>({
  date:day(365-i), price_usd:41000+i,realized_price_usd:50000,market_cap_usd:800e9,realized_cap_b:1000,
  mvrv_zscore:i/365-1,nupl:-.25,puell_multiple:.8,sopr_proxy:.985,exchange_netflow_btc:i===364?0:i-345,
}));
const cohorts = { source:'bgeometrics_cointime_cdn',fetchedAtUtc:received,
  realizedPriceDate:day(1),realizedPriceUtxoUsd:50000,trueMarketMeanUtxoUsd:60000,trueMarketMeanUtxoDate:day(1),
  lthRealizedPriceUtxoUsd:45222,lthRealizedPriceDate:day(2),sthRealizedPriceDate:day(7),sthRealizedPriceUtxoUsd:60700,
  sthStale:true,supplyInProfitPct:38.44,supplyInProfitDate:day(7),sthSopr:.9746,sthSoprDelayed:true,sthSoprDate:day(7) };
const hybrid = {mode:'live',history_version:2,history,metrics:[],cointime_utxo:cohorts,ingested_at:received};
const end = Math.floor((now-30000)/3600000)*3600000;
const flows = {fetchedAtUtc:received,coinbasePremium:{source:'coinbase_vs_gate',benchmarkVenue:'Gate.io Spot (BTC/USDT)',
  hourly168:Array.from({length:168},(_,i)=>({tsIso:new Date(end-(167-i)*3600000).toISOString(),
    coinbaseUsd:49950,globalUsd:50000,premiumPct:-.1,spreadUsd:-50}))},
  stablecoinSsr:{source:'defillama_live',change30dPct:1,change90dPct:2,
    history180d:[{date:day(1),billionsUsd:200},{date:day(0),billionsUsd:210}]}};
const urls = {
  '/api/v1/onchain/hybrid':hybrid,
  '/api/v1/onchain/cointime':{...cohorts,lthRealizedPriceUtxoUsd:46123,lthRealizedPriceDate:day(1)},
  '/api/overview/sth-reference':{date:day(1),source:'Explore21',usdPerBtc:57404.59,methodVersion:2,
    cohortDays:155,asOfBlock:980000,license:'CC BY 4.0'},
  '/api/v1/onchain/flows':flows,
  '/api/v1/network/mempool':{fetchedAtUtc:received,hashrateEh:900,is_fallback:true,hashrateSource:'d1_lkg'},
};
const browser = await chromium.launch({channel:'chrome'});
try {
  for(const [width,mode] of [[1440,'normal'],[390,'normal'],[360,'offline'],[390,'legacy']]){
    const ctx = await browser.newContext({serviceWorkers:'block',viewport:{width,height:900},isMobile:width<500,locale:'vi-VN'});
    try {
      await ctx.routeWebSocket(/.*/,()=>{});
      await ctx.route('**/*',route=>{
        const r=route.request(),u=new URL(r.url());
        if(r.method()!=='GET') return route.abort();
        if(u.origin===origin && u.pathname==='/onchain') return route.fulfill({contentType:'text/html',body:readFileSync('dist/index.html','utf8')});
        if(u.origin===origin && /^\/assets\/[\w.-]+$/.test(u.pathname)) return route.fulfill({path:'dist'+u.pathname});
        if(mode==='offline') return route.abort();
        if(u.hostname==='api.alternative.me') return route.fulfill({json:{data:[{timestamp:Date.parse(day(0))/1000,value:'0'}]},headers:{'Access-Control-Allow-Origin':'*'}});
        if(u.origin!==origin || !urls[u.pathname])return route.abort();
        const data=urls[u.pathname];
        if(data===hybrid && u.searchParams.get('mode')==='simulated') return route.fulfill({json:{
          ...hybrid,mode:'simulated',metrics:[{key:'sopr',is_simulated:true,value:1.014,source:'Simulation',observed_at:received}],
        }});
        if(mode==='legacy' && data===hybrid) return route.fulfill({json:{...hybrid,history_version:undefined,history:history.map(p=>({...p,sopr_proxy:undefined,sopr:.98}))}});
        return route.fulfill({json:data});
      });
      const p=await ctx.newPage(),errors=[];
      p.on('pageerror',e=>errors.push(e.message));
      p.setDefaultTimeout(10000);
      await p.goto(origin+'/onchain',{waitUntil:'domcontentloaded',timeout:30000});
      const tid=x=>p.getByTestId(x),root=tid('onchain-cycles-page'),gauges=tid('onchain-heat-gauges');
      await gauges.waitFor();
      const charts=root.getByRole('tablist',{name:'On-chain chart metrics'}).getByRole('tab');
      const panel=root.locator('section[aria-label="Phân tích on-chain chi tiết"]');
      if(mode==='offline'){
        await p.waitForTimeout(1100);
        assert.doesNotMatch(await root.innerText(),/1.41×|28\/100|49.0\b|0\/8 cảnh báo|thời điểm vàng|1.04×|75,700|68,000|995.2 EH/);
        assert.ok((await gauges.innerText()).includes('Chưa đủ dữ liệu'));
      } else {
        await tid('onchain-sth-reference').getByText(/57,404/).waitFor();
        await tid('cohort-anchors').getByText(/46,123/).waitFor();
        assert.match(await tid('cohort-anchors').innerText(),/Cũ/);
        await panel.getByText(/d1_lkg/).waitFor();
        await gauges.getByText('0/100',{exact:true}).waitFor();
        if(mode==='normal'){
          assert.match(await gauges.innerText(),/0.80×/);
          assert.match(await gauges.innerText(),/NUPL -25.00%/);
          for(let i=0;i<5;i++){
            await charts.nth(i).press('Enter');
            assert.equal(await charts.nth(i).getAttribute('aria-selected'),'true');
            await root.locator('svg[aria-label^="Biểu đồ lịch sử"]').waitFor();
          }
        } else {
          await charts.nth(3).press('Enter');
          await root.getByText(/Chưa đủ quan sát hợp lệ/).waitFor();
        }
      }
      const tabs=panel.getByRole('tab');
      for(const i of [1,2,3,0]){
        await tabs.nth(i).press('Enter');
        assert.equal(await tabs.nth(i).getAttribute('aria-selected'),'true');
        const text=await panel.innerText();
        if(i===1 && mode==='normal')assert.ok(text.includes('167/168h')&&text.includes('4.00×'),text.slice(0,550));
        if(i===1 && mode==='normal'){
          const zero=tid('onchain-netflow-30d-bars').locator('[title$="· 0 BTC/day"] > div').last();
          assert.equal(await zero.evaluate(el=>el.clientHeight),0);
        }
        assert.doesNotMatch(text,/NaN|Infinity/);
        if(i===3 && mode==='normal'){
          await panel.getByRole('button',{name:'Mô phỏng',exact:true}).press('Space');
          await panel.getByText('SIMULATED',{exact:true}).waitFor();
          await tabs.nth(2).press('Enter');
          assert.match(await tid('sopr-status').innerText(),/0\/7/);
          await tabs.nth(0).press('Enter');
          assert.doesNotMatch(await panel.innerText(),/d1_lkg|46,123|57,404|60,700/);
          await root.getByRole('button',{name:'Về dữ liệu quan sát'}).press('Enter');
          await tid('cohort-anchors').getByText(/46,123/).waitFor();
        }
        if(i===2){
          assert.doesNotMatch(text,/Đang kích hoạt|Đang chiết khấu|UTXO toàn lịch sử \(36%\)/);
          if(mode==='normal'){
            assert.match(text,/38.44%/);
            const table=await tid('onchain-sparkline-table').innerText();
            assert.ok(table.includes('BGeometrics · '+day(7)) && table.includes('Coin Metrics / DefiLlama · '+day(1)));
          }
        }
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
      }
      assert.deepEqual(errors,[]);
      console.log('PASS',width,mode);
    } finally {await ctx.close()}
  }
} finally {await browser.close()}
