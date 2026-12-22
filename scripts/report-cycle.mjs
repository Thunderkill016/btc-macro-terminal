// Local aggregate preview only. No third-party scripts or raw observations.
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { relative, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url)), dir = process.argv[2];
if (!dir || !isAbsolute(dir) || !relative(root, dir).startsWith('..')) throw Error('Use the external cache path');
const load = async name => JSON.parse(await readFile(resolve(dir, name+'.json'),'utf8'));
const summary = await load('extended-summary'), second = await load('ordinal-summary');
if (createHash('sha256').update(JSON.stringify(summary)).digest('hex') !== second.source) throw Error('Different runs');
const num = (v, n=0) => {
  if (!Number.isFinite(v)) throw Error('Missing numeric result');
  return v.toLocaleString('vi-VN',{minimumFractionDigits:n,maximumFractionDigits:n});
};
const pct = v => num(100*v,1)+'%';
const fmt = v => num(v,4);
const date = s => new Date(s).toISOString().slice(0,10).split('-').reverse().join('/');
const ci = c => c ? c.map(fmt).join(' đến ') : 'Không đủ 10 kỳ';
const fs = summary.horizons;
const coverage = summary.coverage.find(c=>c.lag===2);
if (fs.map(f=>f.h).join()!=='30,90,180,365' || fs.some((f,i)=>{
  const b = second.ordinal[i].brier, a = f.scores.candidate.brier;
  return f.h!==second.ordinal[i].h || Math.max(a,b)>=f.scores.trend.brier || Math.min(a,b)<=0.25;
})) throw Error('Review the findings before generating a new report');
const tabs = fs.map(({h})=>`<input type="radio" name="h" id="h${num(h)}" ${h===90?'checked':''}>
  <label for="h${num(h)}">${num(h)} ngày</label>`).join('');
const views = fs.map(f=>{
  const o = second.ordinal.find(v=>v.h===f.h);
  if (o.n!==f.n || o.first!==f.first || o.last!==f.last) throw Error('Unmatched sample');
  const {scores:s,bands:b} = f;
  const models = [['Cố định 50%',s.coinFlip],['Tần suất chung',s.base],['MA200 ngày',s.trend],
    ['Bốn vùng điểm',s.score],['A · Kết hợp',s.candidate],['B · Điểm 0–100',o]];
  const ranges=['0–39','40–59','60–79','80–100','Tất cả'];
  const rows = models.map(([name,m])=>`<tr><th scope="row">${name}</th><td>${fmt(m.brier)}</td>
    <td>${m===s.coinFlip?'—':pct(m.accuracy)}</td></tr>`).join('');
  const history = b.map((v,i)=>`<tr><th scope="row">${ranges[i]}</th>
    <td>${v.n?num(v.wins)+'/'+num(v.n):'—'}</td><td>${v.n?num(v.disjoint):'—'}</td>
    <td>${v.n?pct(v.median):'—'}</td><td>${v.n?pct(v.worstDrawdown):'—'}</td></tr>`).join('');
  const years = o.years.map(v=>`<tr><th scope="row">${Number(v.year)}</th>
    <td>${num(v.n)}</td><td>${fmt(v.trend)}</td><td>${fmt(v.brier)}</td>
    <td>${v.rawAuc===null?'—':fmt(v.rawAuc)}</td></tr>`).join('');
  const delta = o.comparisons.trend;
  return `<section class="panel p${num(f.h)}">
    <div class="period">Ngày dự báo từ ${date(f.first)} đến ${date(f.last)} · Đích sau đúng ${num(f.h)} ngày</div>
    <div class="stats">
      <div>Ngày dự báo<b>${num(f.n)}</b></div><div>Kỳ không chồng lấn<b>${num(f.disjoint)}</b></div>
      <div>Giá đóng cửa tăng<b>${pct(f.positive)}</b></div><div>AUC điểm gốc<b>${fmt(o.rawAuc)}</b></div>
    </div>
    <div class="cols">
      <article><h2>Dự báo xác suất tăng</h2><p>Brier càng thấp, sai số xác suất càng nhỏ.</p>
      <table><thead><tr><th>Phương pháp</th><th>Brier</th><th>Đúng hướng</th></tr></thead>
      <tbody>${rows}</tbody></table>
      <p>Chọn hướng tăng nếu xác suất ≥ 50%. Mốc cố định 50% chỉ dùng để so sai số.</p></article>
      <article><h2>Sau khi điểm vào từng vùng</h2><p>Toàn bộ lịch sử đủ kỳ hạn, gồm cả thời gian học.</p>
      <table><thead><tr><th>Điểm</th><th>Tăng / số ngày</th><th>Kỳ rời</th><th>Trung vị</th><th>Sụt sâu</th></tr></thead>
      <tbody>${history}</tbody></table>
      <p>Kỳ rời được đếm riêng trong từng vùng. Trung vị là lợi suất trước phí. Sụt sâu đo từ đỉnh xuống đáy trong kỳ theo giá đóng cửa.</p></article>
    </div>
    <div class="note"><strong>Vùng 80–100 có ${num(b[3].n)} ngày nhưng chỉ ${num(b[3].disjoint)} kỳ không chồng lấn.</strong>
    Nhiều ngày liền nhau cùng phản ánh một đợt giảm. Tỷ lệ tăng sau đó không phải độ chính xác dự báo.</div>
    <details><summary>Sai số theo năm và độ bất định</summary>
    <p>Chênh lệch Brier của B so với MA200 là ${fmt(delta.delta)} (khoảng 95% · ${ci(delta.interval95)}).
    So với dự báo cố định 50%, chênh lệch là ${fmt(o.comparisons.coinFlip.delta)} (khoảng 95% · ${ci(o.comparisons.coinFlip.interval95)}).</p>
    <table><thead><tr><th>Năm</th><th>Ngày</th><th>MA200</th><th>B</th><th>AUC gốc</th></tr></thead><tbody>${years}</tbody></table>
    <p>Tính theo năm bắt đầu dự báo. Năm đầu và cuối có thể thiếu tháng. AUC đo khả năng xếp điểm ngày trước đợt tăng cao hơn ngày trước đợt không tăng. Mốc ngẫu nhiên là 0,5. Ô trống nếu chỉ có một loại kết quả.</p></details>
  </section>`;
}).join('');
const html = `<!doctype html>
<html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>BTC QUANT · Kiểm định điểm chu kỳ</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#0c1219;color:#edf2f7;font:15px/1.52 system-ui,sans-serif;font-variant-numeric:tabular-nums}
main{max-width:1140px;margin:auto;padding:32px 26px 45px}
header{display:flex;justify-content:space-between;align-items:center;color:#bdcbd7;font-size:13px;border-bottom:1px solid #2c3846;padding-bottom:19px}
header b{color:#ffbf76;letter-spacing:2px}h1{font-size:clamp(26px,3.4vw,40px);letter-spacing:-.035em;line-height:1.18;margin:26px 0 12px}
.lead{max-width:870px;color:#d4dce4;font-size:17px;margin:0 0 26px}strong{color:#ffca88;font-weight:600}
fieldset{padding:0;border:0;min-width:0;margin:0}legend{float:left;margin:10px 18px 0 0;color:#c1ccda}
input{position:absolute;opacity:0;width:1px;height:1px}label{display:inline-block;text-align:center;min-width:90px;cursor:pointer;padding:9px 14px;border:1px solid #3a4657;color:#ced9e5;border-radius:8px;font-weight:600;font-size:14px;margin-right:4px}
label:hover{border-color:#94adbf}input:checked+label{background:#ffd092;color:#271500;border-color:#ffd092}
input:focus-visible+label,summary:focus-visible,a:focus-visible{outline:3px solid #6cdcfa;outline-offset:3px}
.panel{display:none;clear:both}${fs.map(({h})=>'#h'+num(h)+':checked ~ .p'+num(h)).join(',')}{display:block}
.period{margin:14px 0;color:#afc0ce;font-size:14px}.stats,.cols{display:grid;gap:16px}
.stats{grid-template-columns:repeat(4,1fr);padding:19px 0;border-block:1px solid #2c3846;color:#b4c4d2;font-size:13px;margin:18px 0}
.stats b{display:block;color:#fff;font-size:25px;margin-top:2px}.stats div{border-left:2px solid #344b5e;padding-left:13px}
.cols{grid-template-columns:1fr 1.1fr;align-items:stretch}article{min-width:0;border:1px solid #2a394a;border-radius:14px;padding:21px 23px 14px;background:#131e2a}
h2{margin:0;font-size:19px;font-weight:620;letter-spacing:-.02em}p{font-size:14px;color:#bac8d6;margin:8px 0 14px}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:right;border-bottom:1px solid #293949;padding:9px 2px}
th:first-child{text-align:left}th{font-weight:500}thead th{color:#aabbcb;font-size:13px}
article:first-child tbody tr:nth-last-child(-n+2){color:#88e7d4}article p:last-child{margin:13px 0 0;font-size:13px}
.note{background:#24211e;color:#f1dbc2;border-left:3px solid #d69b58;padding:14px 18px;margin:18px 0;font-size:14px}
details{border-bottom:1px solid #2c3846}summary{cursor:pointer;padding:14px 0;font-weight:600}a{color:#9ed9fa}
footer{margin-top:18px;font-size:13px;color:#aebfce}footer a{display:inline-block;margin-right:10px}
@media(max-width:900px){.cols{grid-template-columns:1fr}}@media(max-width:600px){
main{padding:18px 14px 36px}header{font-size:11px}h1{margin-top:22px}.lead{font-size:15px}
.stats{grid-template-columns:repeat(2,1fr);gap:12px}.stats b{font-size:21px}.stats div{padding-left:8px}
legend{float:none;margin:0 0 8px;font-size:13px}label{margin:0;min-width:0;width:24%;padding:11px 0;font-size:13px}
.period{font-size:13px}article{padding:16px 12px}th,td{padding:8px 1px;font-size:13px}thead th{font-size:12px}
article:last-child table{table-layout:fixed}article:last-child th:first-child{width:16%}article:last-child th:nth-child(2){width:25%}
article:last-child th:nth-child(3){width:14%}article:last-child td:nth-child(2){overflow-wrap:anywhere}
.note{padding:12px}h2{font-size:18px}summary{font-size:14px}}
@media(max-width:370px){article:last-child th,article:last-child td{font-size:11px}label{font-size:12px}}
</style>
<main><header><b>BTC QUANT</b><span>Nghiên cứu nội bộ · BTC/USD</span></header>
<h1>Điểm chu kỳ dự báo được gì?</h1>
<p class="lead">Hai mô hình thử nghiệm giảm sai số so với MA200 trên mẫu chính.
<strong>Cả hai vẫn thua dự báo cố định 50%</strong> ở cả bốn kỳ. Điểm định giá chỉ dùng để tham khảo bối cảnh.</p>
<fieldset><legend>Kỳ dự báo</legend>${tabs}${views}</fieldset>
<details><summary>Cách đọc hai mô hình</summary>
<p>MA200 dùng tần suất tăng của bốn trạng thái giá so với đường trung bình 200 ngày. Mô hình A kết hợp tần suất chung, MA200, vùng điểm và dữ liệu thợ đào. Mô hình B học quan hệ giữa điểm 0–100 và khả năng giá tăng bằng hồi quy logistic. B được thử sau khi đã xem kết quả A.</p>
<p>Mỗi ngày cần ít nhất 365 kết quả đã biết trước ngày dự báo. Các phương pháp được chấm trên đúng cùng ngày. Khoảng 95% dựa vào 2.000 lần lấy mẫu lại theo khối dài bằng kỳ dự báo. Số kỳ rời không phải số quan sát độc lập. Brier riêng lẻ chưa đủ xác nhận hiệu chuẩn.</p></details>
<details><summary>Nguồn và giới hạn của sáu trụ</summary>
<p>Tái dựng ${num(coverage.n)} ngày từ ${date(summary.first)} đến ${date(summary.last)}. Bỏ ${num(coverage.missing.real)} ngày thiếu giá vốn và ${num(coverage.missing.fear)} ngày thiếu tâm lý. Dùng giá cuối ngày UTC. Các mốc on-chain, tâm lý và dữ liệu khai thác lùi 2 ngày. M2 Mỹ chỉ dùng sau ngày Fed công bố.</p>
<p>Điểm gồm AHR999 25%, giá vốn 20%, AVIV và MVRV 15%, thợ đào 15%, thời gian sau đỉnh 15%, tâm lý và M2 Mỹ 10%. Trụ thợ đào trong điểm gốc vẫn là ước tính. A dùng thêm phát hành BTC quy USD và tốc độ băm.</p>
<p>Dữ liệu on-chain có thể được sửa lại. Ngưỡng 10.000 USD của Worker và đỉnh dự phòng không được áp ngược vào quá khứ. Chưa có đủ bản ghi gốc được lưu trước kết quả để xác minh hiệu quả thực tế. Không dùng để đặt lệnh.</p></details>
<footer>Nguồn dùng để tái dựng ·
<a href="https://coinmetrics.io/community-network-data/">Coin Metrics</a>
<a href="https://charts.bgeometrics.com/realized_price_g.html">BGeometrics</a>
<a href="https://alternative.me/crypto/fear-and-greed-index/">Alternative.me Fear &amp; Greed</a>
<a href="https://www.federalreserve.gov/releases/h6/">Federal Reserve H.6</a></footer></main></html>`;
await writeFile(resolve(dir,'cycle-review.html'),html,{flag:'wx'});
console.log('Created cycle-review.html');
