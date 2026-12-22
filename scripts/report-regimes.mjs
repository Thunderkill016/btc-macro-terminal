// Aggregate results only. No prices or forecasts are pushed into the site.
import { readFile,writeFile } from 'node:fs/promises';
import { resolve,isAbsolute,relative,sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const root=fileURLToPath(new URL('../',import.meta.url)),dir=process.argv[2];
if(!dir || !isAbsolute(dir) || !relative(root,dir).startsWith('..'+sep)) throw Error('External cache required');
const {results,asOf,sources}=JSON.parse(await readFile(resolve(dir,'regime-summary.json'),'utf8'));
const css=await readFile(new URL('./research-report.css',import.meta.url),'utf8');
const num=(x,n=5)=>{
  if(!Number.isFinite(x)) throw Error('Missing number');
  return x.toLocaleString('vi-VN',{minimumFractionDigits:n,maximumFractionDigits:n});
};
const pct=x=>num(100*x,2)+'%';
const count=x=>num(x,0);
const date=x=>new Date(x).toISOString().slice(0,10).split('-').reverse().join('/');
const state=x=>({up:'Tăng',down:'Giảm',mixed:'Trái chiều'})[x.split('-')[0]]+
  (x.endsWith('-higher')?' · RV30 > RV90':' · RV30 ≤ RV90');
assert.deepEqual(results.map(r=>r.h),[30,90,180]);
assert.ok(results.every(x=>x.scores.u.brier<x.e));
assert.ok(results[2].e<.25 && results[0].e>.25 && results[1].e>.25);
const tabs=results.map(({h})=>`<input type="radio" name="h" id="d${h}" ${h===180?'checked':''}><label for="d${h}">${h} ngày</label>`).join('');
const sections=results.map(r=>{
  const s=r.scores;
  const methods=[['Mốc 50%',s.half.brier],['C · Định giá',s.c.brier],['D · Thanh khoản',s.d.brier],
    ['E · Trạng thái và phái sinh',r.e],['R · Chỉ trạng thái',s.regime.brier],
    ['U · Tần suất tăng',s.u.brier],['S · Cùng kỳ dữ liệu',s.sameEra.brier]];
  const best=Math.min(...methods.map(m=>m[1]));
  const methodsTable=methods.map(([label,b])=>`<tr><th>${label}</th><td>${b===best?'<strong>'+num(b)+'</strong>':num(b)}</td></tr>`).join('');
  const states=r.states.map(x=>`<tr><th>${state(x.id)}</th><td>${count(x.n)}</td><td>${num(x.e,4)}</td></tr>`).join('');
  const annual=r.years.map(y=>`<tr><th>${Number(y.id)}</th><td>${count(y.n)}</td><td>${num(y.e)}</td><td>${num(y.scores.u.brier)}</td></tr>`).join('');
  const change=s.half.ci95?'Khoảng 95% cho chênh lệch Brier của E so với mốc 50% từ '+num(s.half.ci95[0])+' đến '+num(s.half.ci95[1])+'.':'Dưới 10 kỳ rời nên chưa báo khoảng 95%.';
  return `<section id="p${r.h}"><p>Ngày dự báo từ ${date(r.first)} đến ${date(r.last)} · Giá đối soát đến ${date(r.lastDue)}</p>
  <div class="stats"><div>Số ngày được chấm<b>${count(r.n)}</b></div><div>Kỳ không chồng lấn<b>${count(r.disjoint)}</b></div><div>Brier của E<b>${num(r.e)}</b></div><div>BSS so với 50%<b>${pct(r.bss50)}</b></div></div>
  <div class="grid"><article><h2>Sai số dự báo giá tăng</h2><p>Cùng ngày và cùng giá đối soát. Brier thấp hơn là tốt hơn.</p>
  <table><thead><tr><th>Phương pháp</th><th>Brier</th></tr></thead><tbody>${methodsTable}</tbody></table>
  <p>U học từ lịch sử giá dài hơn. S chỉ dùng các ngày có đủ bốn biến phái sinh trong từng trạng thái rồi điều chỉnh về R.</p></article>
  <article><h2>E theo trạng thái thị trường</h2><p>Tăng, giảm hoặc trái chiều. RV30 và RV90 là biến động thực hiện trong 30 và 90 ngày.</p>
  <table><thead><tr><th>Trạng thái</th><th>Ngày</th><th>Brier</th></tr></thead><tbody>${states}</tbody></table>
  <p>Trong ${count(r.n)} ngày, có ${count(r.up)} lần giá cuối kỳ cao hơn. Các cửa sổ chồng lấn có thể cùng phản ánh một đợt biến động.</p></article></div>
  <aside><strong>${r.e<.25?'E vượt mốc 50% ở kỳ này.':'E kém mốc 50% ở kỳ này.'}</strong> ${change} U vẫn đạt sai số thấp hơn E.</aside>
  <details><summary>Kết quả theo năm và độ trễ</summary>
  <table><thead><tr><th>Năm</th><th>Ngày</th><th>E</th><th>U</th></tr></thead><tbody>${annual}</tbody></table>
  <p>Năm tính theo ngày dự báo. Trên ${count(r.sensitivity[0].n)} ngày chung, Brier của E khi lùi dữ liệu phái sinh ${r.sensitivity.sort((a,b)=>a.lag-b.lag).map(v=>v.lag+' ngày là '+num(v.e)).join(', ')}.</p></details></section>`;
}).join('');
const html=`<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>BTC QUANT · Trạng thái và phái sinh</title><style>${css}
article:nth-child(2) tbody tr:nth-child(4){color:inherit}article:first-child tbody tr:nth-child(4){background:#142c32}
@media(max-width:600px){label{width:32%}th,td{font-size:12px}}
</style>
<main><header><b>BTC QUANT</b><span>BTC/USD · Kiểm định lịch sử</span></header>
<h1>Phái sinh có giúp dự báo giá BTC?</h1>
<p class="intro">Chỉ kỳ 180 ngày vượt mốc dự báo cố định 50%. <strong>Tần suất tăng lịch sử vẫn tốt hơn E ở cả ba kỳ.</strong> Chưa có cơ sở áp dụng E vào giao dịch.</p>
<fieldset><legend>Kỳ dự báo</legend>${tabs}${sections}</fieldset>
<details><summary>Cách xác định sáu trạng thái</summary>
<p>Tăng khi giá đóng cửa cao hơn cả trung bình 200 ngày và giá 90 ngày trước. Giảm khi thấp hơn cả hai. Các trường hợp còn lại được xếp vào nhóm trái chiều. Mỗi nhóm tách tiếp theo RV30 có cao hơn RV90 hay không.</p>
<p>Ví dụ cuối mẫu ngày ${date(asOf.day)} thuộc nhóm ${state(asOf.state)}, với RV30 ${pct(asOf.rv30)} và RV90 ${pct(asOf.rv90)}. Đây là quan sát lịch sử.</p></details>
<details><summary>Dữ liệu phái sinh và giới hạn</summary>
<p>Dùng ${count(sources.fundingHours)} quan sát funding theo giờ, ${count(sources.dvolDays)} ngày DVOL, ${count(sources.contracts)} hợp đồng futures quý của Deribit và ${count(sources.oiDays)} ngày open interest một phía của Bybit. Bỏ ${count(sources.noTrade.length)} ngày không có giao dịch trong giờ chốt futures.</p>
<p>E xét funding 7 ngày, chênh lệch DVOL và RV30, giá kỳ hạn so với chỉ số cùng sàn và thay đổi open interest 7 ngày. Dữ liệu phái sinh lùi 2 ngày. Chỉ học từ kết quả đáo hạn trước ngày dự báo. Lịch sử đã được xem trong các nghiên cứu trước.</p></details>
<footer><a href="https://docs.deribit.com/api-reference/market-data/public-get_funding_rate_history">Deribit</a> · <a href="https://bybit-exchange.github.io/docs/v5/market/open-interest">Bybit</a> · <a href="https://coinmetrics.io/community-network-data/">Coin Metrics</a> ·
C và D dùng dữ liệu biến đổi từ <a href="https://bitview.space/dev/">Bitview</a> (<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>), BGeometrics, Fed, DefiLlama và <a href="https://alternative.me/crypto/fear-and-greed-index/">Alternative.me Fear &amp; Greed</a>.</footer></main></html>`;
await writeFile(resolve(dir,'regime-review.html'),html,{flag:'wx'});
