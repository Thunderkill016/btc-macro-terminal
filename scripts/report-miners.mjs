// Local aggregate report of the offline miner experiment.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, relative, sep, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const dir=process.argv[2], root=fileURLToPath(new URL('../',import.meta.url));
if (!dir || !isAbsolute(dir) || !relative(root,dir).startsWith('..'+sep)) throw Error('Expected external cache');
const load=async name=>JSON.parse(await readFile(resolve(dir,name+'.json'),'utf8'));
const {results,coverage,provenance}=await load('miner-summary');
const attr=await load('miner-attribution');
function fmt(v,n=4) {
  if(!Number.isFinite(v)) throw Error('Missing value');
  return v.toLocaleString('vi-VN',{minimumFractionDigits:n,maximumFractionDigits:n});
}
const count=v=>fmt(v,0), pct=v=>fmt(100*v,2)+'%';
const delta=v=>(v>0?'+':'')+fmt(v);
const date=v=>new Date(v).toISOString().slice(0,10).split('-').reverse().join('/');
assert.deepEqual(results.map(f=>f.h),[30,90,180,365]);
const last=results.at(-1);
assert.ok(last.scores.newC.brier<.25 && last.scores.oldC.brier<last.scores.newC.brier &&
          last.reset.scores.newC.brier>.25 && results.slice(0,3).every(f=>f.scores.newC.brier>.25));
const tabs=results.map(({h})=>`<input type="radio" name="h" id="d${h}" ${h===365?'checked':''}><label for="d${h}">${h} ngày</label>`).join('');
const views=results.map((f,i)=>{
  const {scores:s,h}=f, a=attr[i].models, c=f.comparisons.versusHalf.ci95;
  assert.equal(a.full.brier,s.newC.brier);
  assert.equal(a.full.n,f.n);
  const methods=[['B · Biến cũ',s.oldB],['B · Bitview',s.newB],['C · Biến cũ',s.oldC],['C · Bitview',s.newC],['Mốc 50%',s.half]];
  const table=methods.map(([label,x])=>`<tr><th scope="row">${label}</th><td>${fmt(x.brier,5)}</td><td>${pct(x.bss50)}</td></tr>`).join('');
  const deltas=[['Đổi nguồn, giữ B',f.comparisons.sourceB],['Đổi nguồn, giữ C',f.comparisons.sourceC],
    ['Đổi B sang C, giữ Bitview',f.comparisons.model],['C mới so với mốc 50%',f.comparisons.versusHalf]];
  const changes=deltas.map(([label,x])=>`<tr><th scope="row">${label}</th><td>${delta(x.delta)}</td></tr>`).join('');
  const variations=[['Đủ sáu trụ',a.full],['Bỏ trụ thợ đào',a.noMining],['Bỏ Puell',a.noPuell],
    ['Bỏ cạn lực bán',a.noSupply],['Bỏ giao cắt',a.noCross],['Thử hashprice',a.hashPrice]];
  const ablation=variations.map(([name,m])=>`<tr><th scope="row">${name}</th><td>${fmt(m.brier,5)}</td><td>${fmt(m.recent.brier,5)}</td></tr>`).join('');
  return `<section id="p${h}">
  <p>Ngày dự báo từ ${date(f.first)} đến ${date(f.last)} · Đối soát sau ${h} ngày</p>
  <div class="stats"><div>Ngày dự báo<b>${count(f.n)}</b></div><div>Kỳ không chồng lấn<b>${count(f.disjoint)}</b></div>
  <div>Brier của C mới<b>${fmt(s.newC.brier,5)}</b></div><div>So với mốc 50%<b>${s.newC.brier<.25?'Tốt hơn':'Kém hơn'}</b></div></div>
  <div class="grid"><article><h2>So sánh cùng ngày</h2><p>Brier thấp hơn là tốt hơn. BSS dương là tốt hơn mốc 50%.</p>
  <table><thead><tr><th>Mô hình</th><th>Brier</th><th>BSS</th></tr></thead><tbody>${table}</tbody></table>
  <p>C mới đúng hướng ${pct(s.newC.accuracyExcludingTies)} trên ${count(f.n-s.newC.ties)} ngày có hướng rõ ràng, loại ${count(s.newC.ties)} ngày dự báo đúng 50%.</p></article>
  <article><h2>Nguồn hay mô hình?</h2><p>Thay đổi Brier. Số âm biểu thị giảm sai số.</p>
  <table><thead><tr><th>Phép so sánh</th><th>Thay đổi</th></tr></thead><tbody>${changes}</tbody></table>
  <p>${c?'Khoảng 95% cho chênh lệch với mốc 50% từ '+delta(c[0])+' đến '+delta(c[1])+'.':'Dưới 10 kỳ rời nên không ước lượng khoảng 95%.'}</p></article></div>
  <aside>Khi bắt đầu học lại từ 08/01/2021, Brier của C với Bitview là <strong>${fmt(f.reset.scores.newC.brier,5)}</strong> trên ${count(f.reset.n)} ngày. Mốc đối chứng là 0,25000.</aside>
  <details><summary>Thử bỏ từng thành phần và thay bằng hashprice</summary>
  <p>Brier của C, giữ nguyên ngày dự báo. Cột từ 2024 có ${count(a.full.recent.n)} ngày, gồm các ngày đã xem trong mẫu chính.</p>
  <table><thead><tr><th>Biến thể</th><th>Toàn mẫu</th><th>Từ 2024</th></tr></thead><tbody>${ablation}</tbody></table>
  <p>Hashprice đo doanh thu trước chi phí trên một PH/s mỗi ngày. Thử dùng thứ hạng trong một năm thay thành phần cạn lực bán. Phép thử này được thực hiện sau khi đã xem kết quả chính.</p></details>
  </section>`;
}).join('');
const report=`<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>BTC QUANT · Dữ liệu thợ đào</title>
<style>
${(await readFile(new URL("./research-report.css",import.meta.url),"utf8")).trim()}
</style>
<main><header><b>BTC QUANT</b><span>BTC/USD · Nghiên cứu nội bộ</span></header>
<h1>Dữ liệu thợ đào giúp được bao nhiêu?</h1>
<p class="intro">Mô hình C vượt mốc 50% ở kỳ 365 ngày trên toàn mẫu. <strong>C với biến cũ còn nhỉnh hơn.</strong> Chỉ có ${count(last.disjoint)} kỳ không chồng lấn và kết quả đổi chiều khi rút ngắn lịch sử.</p>
<fieldset><legend>Kỳ dự báo</legend>${tabs}${views}</fieldset>
<details><summary>Hai mô hình và giới hạn dữ liệu</summary>
<p>B dùng hồi quy logistic trên điểm định giá. C dự báo 50% ở mức điểm trung bình đã biết, rồi học mức thay đổi xác suất theo điểm. Cả hai chỉ học từ tối thiểu 365 kết quả đáo hạn trước ngày dự báo. Kết quả này sử dụng lịch sử được tính lại, chưa được xác nhận bằng dự báo lưu trước.</p>
<p>Thay ba ước lượng trong trụ 15% bằng Puell Multiple, mức cạn lực bán đã quy đổi biến động theo năm và giao cắt đi lên của hash rate trung bình 30/60 ngày. Hash rate được ước lượng từ khối. Cạn lực bán xét toàn mạng. Dùng dữ liệu lùi 2 ngày, không bảo đảm phiên bản lúc công bố. Năm trụ còn lại giữ nguyên.</p></details>
<footer>Dữ liệu đã biến đổi từ <a href="https://bitview.space/dev/">Bitview</a> · khối ${count(provenance.date.height)} · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a> · ${count(coverage[0].n)} ngày.
Đối chiếu <a href="https://www.blockchain.com/explorer/charts/miners-revenue">Blockchain.com</a> · <a href="https://coinmetrics.io/community-network-data/">Coin Metrics</a> · <a href="https://charts.bgeometrics.com/supply_in_profit.html">BGeometrics</a> · <a href="https://alternative.me/crypto/fear-and-greed-index/">Alternative.me Fear &amp; Greed</a> · <a href="https://www.federalreserve.gov/releases/h6/">Fed H.6</a>.</footer></main></html>`;
await writeFile(resolve(dir,'miner-review.html'),report,{flag:'wx'});
