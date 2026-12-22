// Self-contained local overview. Build only from the paired aggregate file.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const dir=process.argv[2],root=fileURLToPath(new URL('../',import.meta.url));
if(!dir || !isAbsolute(dir) || !relative(root,dir).startsWith('..'+sep)) throw Error('Pass the external cache');
const {results,originalHeight,bridgeHeight}=JSON.parse(await readFile(resolve(dir,'liq-summary.json'),'utf8'));
const css=await readFile(new URL('./research-report.css',import.meta.url),'utf8');
assert.deepEqual(results.map(r=>r.h),[30,90,180]);
assert.ok(results.every(r=>r.all.d<r.all.c && r.all.d>r.all.shrunk && r.all.d>.25));
const num=(v,n=5)=>{
  if(!Number.isFinite(v)) throw Error('Invalid report metric');
  return v.toLocaleString('vi-VN',{minimumFractionDigits:n,maximumFractionDigits:n});
};
const count=x=>num(x,0);
const delta=x=>(x>0?'+':'')+num(x,4);
const date=x=>new Date(x).toISOString().slice(0,10).split('-').reverse().join('/');
const tabs=results.map(({h})=>`<input type="radio" name="h" id="d${h}" ${h===30?'checked':''}><label for="d${h}">${h} ngày</label>`).join('');
const views=results.map(({h,history,all:s,newTargets:t,newOrigins:clean,restart,years})=>{
  const rows=[['Mốc 50%','half'],['C ban đầu','c'],['C kéo về 50%','shrunk'],['D thử nghiệm','d']];
  const agg=rows.map(([name,k])=>`<tr><th scope="row">${name}</th><td>${num(s[k])}</td><td>${num(t[k])}</td></tr>`).join('');
  const yearly=years.map(v=>`<tr><th>${Number(v.year)}</th><td>${count(v.n)}</td><td>${num(v.c)}</td><td>${num(v.d)}</td></tr>`).join('');
  const ablation=s.individual.map(({neutralized},i)=>`<tr><th>${['Cung stablecoin','Vốn hóa thực hiện','Biến động BTC','M2 Mỹ'][i]}</th><td>${num(neutralized)}</td><td>${delta(neutralized-s.d)}</td></tr>`).join('');
  return `<section id="p${h}"><p>Ngày dự báo từ ${date(s.first)} đến ${date(s.last)} · Khớp giá cuối ngày UTC sau ${h} ngày</p>
  <div class="stats"><div>Số ngày được chấm<b>${count(s.n)}</b></div><div>Kỳ không chồng lấn<b>${count(s.disjoint)}</b></div>
  <div>Brier của D<b>${num(s.d)}</b></div><div>BSS so với 50%<b>${num(100*s.bss50,2)}%</b></div></div>
  <div class="grid"><article><h2>Sai số dự báo tăng</h2><p>Brier thấp hơn là tốt hơn. Cột cuối chỉ xét giá đối soát từ ${date(t.firstDue)} đến ${date(t.lastDue)}.</p>
  <table><thead><tr><th>Phương pháp</th><th>Toàn mẫu</th><th>${count(t.n)} ngày mới</th></tr></thead><tbody>${agg}</tbody></table>
  <p>Phép đối chứng kéo xác suất C về 50%, giữ lại 1/5 độ lệch. D cũng dành 1/5 trọng số cho C và chia đều phần còn lại cho bốn tín hiệu mới.</p></article>
  <article><h2>Các tín hiệu có giúp ích?</h2><p>Thay từng tín hiệu bằng 50%, giữ nguyên phần khác. Chênh lệch âm cho biết sai số giảm khi bỏ tín hiệu đó.</p>
  <table><thead><tr><th>Tín hiệu đã bỏ</th><th>Brier</th><th>Thay đổi</th></tr></thead><tbody>${ablation}</tbody></table>
  <p>ETF được thử riêng trên ${count(s.etf.n)} ngày đủ dữ liệu. Brier từ ${num(s.etf.d)} thành ${num(s.etf.added)} khi thêm ETF.</p></article></div>
  <aside><strong>${count(t.up)}/${count(t.n)} kết quả mới có giá tăng.</strong> Chỉ có ${count(t.disjoint)} kỳ không chồng lấn.
  ${clean?'Có '+count(clean.n)+' ngày dự báo bắt đầu sau 07/11. Brier của C là '+num(clean.c)+', D là '+num(clean.d)+'.':'Tất cả ngày dự báo đều bắt đầu trước mốc 07/11. Chưa có kỳ trọn vẹn sau mốc này.'}</aside>
  <details><summary>Kết quả theo năm và độ bất định</summary>
  <p>Δ Brier của D so với C trên toàn mẫu là ${delta(s.vsC.delta)}. Khoảng 95% theo khối ${h} ngày từ ${delta(s.vsC.ci95[0])} đến ${delta(s.vsC.ci95[1])}.</p>
  <table><thead><tr><th>Năm dự báo</th><th>Ngày</th><th>C</th><th>D</th></tr></thead><tbody>${yearly}</tbody></table>
  <p>Trước khi thêm giá mới, Brier là ${num(history.c)} với C và ${num(history.d)} với D. Khi bắt đầu học lại từ 08/01/2021 để kiểm tra ảnh hưởng của dữ liệu đầu kỳ, hai con số lần lượt là ${num(restart.c)} và ${num(restart.d)} trên lịch sử cũ.</p></details></section>`;
}).join('');
const html=`<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>BTC QUANT · Thanh khoản và dòng vốn</title>
<style>${css}
article:nth-child(2) tbody tr:nth-child(4){color:inherit}
@media(max-width:600px){label{width:32%}th,td{font-size:12px}}
</style><main><header><b>BTC QUANT</b><span>BTC/USD · Nghiên cứu nội bộ</span></header>
<h1>Thanh khoản, dòng vốn và biến động</h1>
<p class="intro">D giảm sai số so với C trên cả ba kỳ. <strong>Mốc 50% vẫn tốt hơn.</strong> Chỉ cần kéo dự báo C về gần 50% cũng cho sai số thấp hơn D trên toàn mẫu.</p>
<fieldset><legend>Kỳ dự báo</legend>${tabs}${views}</fieldset>
<details><summary>Cách kiểm định và giới hạn</summary>
<p>So sánh cùng ngày, chỉ học từ 365 kết quả trở lên đã biết trước ngày dự báo. D dùng thay đổi 30 ngày của cung stablecoin neo USD và vốn hóa thực hiện BTC, tỷ lệ biến động 30/90 ngày và tăng trưởng M2 Mỹ. Cung stablecoin phản ánh cả thay đổi độ phủ. Vốn hóa thực hiện có thể đổi khi coin di chuyển giữa ví cùng chủ.</p>
<p>Đánh giá trên lịch sử tái dựng. Các kết quả đáo hạn sau 07/11/2026 được tách riêng, vẫn có thể chồng lấn với giai đoạn trước. BSS đo mức giảm sai số so với dự báo 50%. Không suy ra tỷ lệ đúng hoặc lợi thế giao dịch.</p></details>
<footer>Đã biến đổi dữ liệu của <a href="https://bitview.space/dev/">Bitview</a>, khối ${count(originalHeight)} và ${count(bridgeHeight)} · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a> · <a href="https://defillama.com/stablecoins">DefiLlama</a> · <a href="https://www.federalreserve.gov/releases/h6/">Fed H.6</a> · <a href="https://charts.bgeometrics.com/etf.html">BGeometrics</a> · <a href="https://coinmetrics.io/community-network-data/">Coin Metrics</a> · <a href="https://alternative.me/crypto/fear-and-greed-index/">Alternative.me Fear &amp; Greed</a></footer></main></html>`;
await writeFile(resolve(dir,'liquidity-review.html'),html,{flag:'wx'});
