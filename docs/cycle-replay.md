# Kiểm định điểm định giá 6 trụ của BTC QUANT

Nghiên cứu ngoại tuyến ngày 22/12/2026. Ngày chốt giá là 07/11/2026 để so sánh với giai đoạn của [báo cáo tín hiệu giá](overview-cycle-evidence.md). **Chưa có bằng chứng để dùng mô hình mới cho giao dịch.** Hai phương án giảm sai số so với MA200 trên mẫu chính, nhưng đều có Brier cao hơn 0,25 khi luôn dự báo 50%. Không gắn xác suất vào điểm trên Tổng quan.

## Ý nghĩa và nguồn

Câu hỏi là xác suất giá BTC/USD cuối ngày t+H cao hơn cuối ngày t. Tái dựng được 3.180/3.194 ngày từ 09/02/2018. Loại 10 ngày thiếu Realized Price và 4 ngày thiếu Fear & Greed. Không kéo giá trị trước sang ngày trống. Thời điểm phát hành gốc của nhiều chỉ số không có trong dữ liệu, nên đây là nghiên cứu lịch sử theo công thức hiện tại. Kết quả chưa xác nhận được các con số từng hiển thị trực tiếp.

| Trụ | Trọng số | Dữ liệu sử dụng và giới hạn |
|---|---:|---|
| AHR999 sửa đổi | 25% | [Coin Metrics PriceUSD](https://github.com/coinmetrics/docs-website/blob/master/asset-metrics/market/priceusd.md) từ 01/01/2013, USD/BTC cuối ngày UTC. Giá chia trung bình nhân 200 ngày, nhân với giá chia đường Power Law hiện tại. Không có bằng chứng bộ hệ số đã biết ở mọi thời điểm. |
| Giá vốn | 20% | Trung bình nhân 200 ngày, trung bình cộng 200 tuần đã đóng vào hết Chủ Nhật UTC, [True Market Mean](https://charts.bgeometrics.com/files/true_market_mean.json) và [Realized Price toàn mạng](https://charts.bgeometrics.com/realized_price_g.html) của BGeometrics. Đơn vị USD/BTC. Không dùng giá vốn STH. |
| Cointime | 15% | 60% từ AVIV và 40% từ MVRV, lần lượt tính bằng giá hôm t chia cho True Market Mean và Realized Price có độ trễ. Hai tỷ số làm tròn đến 2 chữ số. Có dùng lại đầu vào của trụ giá vốn. |
| Thợ đào | 15% | Công thức Edge ước lượng Puell từ 0,706 × MVRV, cung có lãi từ MVRV, rồi nhân 0,414 để ước lượng áp lực bán. Dùng giá/MA200 tuần ≤ 1,3 làm điều kiện phục hồi. Chúng không đo trực tiếp hoạt động thợ đào. |
| Thời gian | 15% | Số ngày từ đỉnh giá đóng cửa cao nhất trong 1.461 ngày đã qua, kể cả t. Hàm Gaussian có tâm 380 ngày và độ lệch chuẩn 45 ngày. Tránh đưa đỉnh dự phòng biết sau vào quá khứ. |
| Tâm lý và M2 | 10% | 65% từ 100 trừ [Alternative.me Fear & Greed](https://alternative.me/crypto/fear-and-greed-index/), 35% khi M2 Mỹ tăng so với cùng kỳ. Dùng M2 Mỹ theo `worker/src/index.ts` và `worker/src/cron/pipelines.ts`, không đại diện toàn cầu. |

- Trọng số và cách chặn giá trị dùng chung hàm `scoreCycleComponents` trong `src/domain/quant/sharedCoreMath.ts`. Ghi sáu đóng góp mỗi ngày, làm tròn tổng đến 1 chữ số rồi làm tròn nguyên. Giá, điểm và trạng thái MA200 có thể cùng phản ánh một biến động.
- Nguồn giá, phát hành và hash rate là [Coin Metrics Community](https://coinmetrics.io/community-network-data/). Tách biệt chuỗi USD với kho USDT cũ của dự án. So sánh trước/sau tính lại cả hai mô hình trên USD. Không dùng kết quả của báo cáo nến cũ làm mốc số học.
- Dữ liệu BGeometrics, tâm lý, phát hành và hash rate dùng ngày t−2. Thử thêm t−1 và t−8. Các độ trễ này là giả định nghiên cứu. Không bảo đảm dữ liệu đã được công bố hay chưa bị sửa. M2 từ 106 bản [Fed H.6](https://www.federalreserve.gov/releases/h6/) ngày 25/01/2018 đến 27/10/2026. Dùng bản cuối mỗi tháng, kể cả thời kỳ công bố hàng tuần. So sánh M2 đã điều chỉnh mùa vụ tháng trước với cùng tháng năm trước trong chính bản công bố đó, chỉ dùng từ ngày UTC tiếp theo. [Ví dụ Fed sửa số lịch sử](https://www.federalreserve.gov/releases/h6/20230328/).
- Thử thêm thông tin khai thác trong A, giữ nguyên trụ thợ đào của điểm gốc. Phát hành USD trong ngày chia trung bình 365 ngày và tỷ lệ trung bình hash rate 30/60 ngày, mỗi tỷ lệ chia nhóm ở mốc 1. [Định nghĩa tham khảo](https://docs.glassnode.com/basic-api/endpoints/indicators). Không suy ra tín hiệu cắt lên từ một tỷ lệ. Chuỗi [profit/loss](https://charts.bgeometrics.com/files/profit_loss.json) chỉ phủ 1.405/3.180 ngày, thiếu bằng chứng thời điểm công bố. Không thay bằng 0, không tuyên bố có [Seller Exhaustion Constant](https://studio.glassnode.com/charts/indicators.SellerExhaustionConstant) thực.
- Bộ lọc nguồn hiện tại trong `worker/src/services/marketSnapshot.ts` chỉ chấp nhận mốc giá vốn trên 10.000 USD. Có 1.061 ngày không đạt, cuối cùng là 07/01/2021. Mẫu chính giữ giá vốn lịch sử hợp lệ. Mẫu kiểm tra thêm học và chấm lại từ 08/01/2021. Các khác biệt về đỉnh, giá trong ngày, nguồn và dữ liệu dự phòng khiến kết quả không thể thay thế bản ghi đã phát hành.

## Walk-forward

Mỗi kỳ có mô hình riêng. Tại ngày t, chỉ học nhãn bắt đầu từ i khi i+H < t. Ít nhất 365 nhãn đã đáo hạn. Ngày đích dùng đúng lịch UTC dù thiếu điểm ở ngày đó. Thiếu giá đích thì không chấm. Không thay giá ngày t+H bằng dòng gần nhất. Tất cả phương pháp chấm cùng ngày trong từng kỳ. Xem [kiểm định chuỗi thời gian](https://otexts.com/fpp3/tscv.html).

- Mốc trước là tần suất tăng theo 4 trạng thái MA200 ngày trên Tổng quan. Chưa có quan sát cùng trạng thái thì dùng tần suất chung. Chấm thêm tần suất chung, xác suất cố định 0,5, 4 vùng điểm, MVRV dưới 1 và vị trí so với MA200 tuần.
- **A** lấy trung bình tần suất chung p và ba tần suất nhóm theo MA200, vùng điểm và khai thác. Ước lượng nhóm bằng (số lần tăng + H × p) / (số mẫu + H). Khi bỏ một nhóm để đo đóng góp, thay bằng p. Có thử thêm biến thể kéo về 0,5 sau lượt ngắn, lưu ở `conservative`. Không chọn biến thể tối ưu theo từng kỳ.
- **B** thử sau khi đã xem A. Dùng [hồi quy logistic](https://scikit-learn.org/stable/modules/linear_model.html#logistic-regression) với x = (điểm nguyên − 50) / 50. Mỗi ngày tối thiểu hóa tổng log loss cộng H × (hệ số chặn² + hệ số góc²) / 2. Mức phạt tăng theo H để hạn chế phản ứng quá mức với nhãn chồng lấn. Đây là giả định, chưa có tập xác nhận độc lập sau khi chọn mô hình.
- [AUC](https://scikit-learn.org/stable/modules/generated/sklearn.metrics.roc_auc_score.html) xếp hạng điểm gốc trên các ngày kiểm tra, tính nửa điểm cho cặp hòa. AUC 0,5 tương ứng phân hạng ngẫu nhiên. Brier là trung bình bình phương sai khác giữa xác suất và kết quả 0/1. [Brier còn phụ thuộc khả năng phân biệt và độ bất định](https://scikit-learn.org/stable/modules/calibration.html). Không suy ra hiệu chuẩn. BSS trong JSON dùng tần suất chung làm mẫu số. Đúng hướng dùng ngưỡng ≥ 0,5 cho tăng. Không diễn giải tỷ lệ đúng hướng của mốc 0,5.

### Kết quả trên cùng mẫu

Các cột phương pháp là Brier, càng thấp càng tốt. Mốc cố định luôn bằng 0,2500.

| H ngày | Ngày dự báo đầu và cuối | Số ngày / kỳ rời | Chung | MA200 | Vùng điểm | A | B | AUC gốc |
|---:|---|---:|---:|---:|---:|---:|---:|---:|
| 30 | 14/03/2019 – 08/10/2026 | 2.755 / 93 | 0,2557 | 0,2692 | 0,2659 | 0,2581 | 0,2560 | 0,5583 |
| 90 | 13/05/2019 – 09/08/2026 | 2.635 / 30 | 0,2640 | 0,2814 | 0,2923 | 0,2687 | 0,2665 | 0,5273 |
| 180 | 11/08/2019 – 11/05/2026 | 2.455 / 14 | 0,2765 | 0,2918 | 0,3041 | 0,2823 | 0,2710 | 0,5526 |
| 365 | 12/02/2020 – 07/11/2025 | 2.085 / 6 | 0,3080 | 0,3318 | 0,2874 | 0,3020 | 0,2708 | 0,6186 |

| H | Đúng hướng MA200 → B | Δ Brier B − MA200, khoảng 95% | Δ Brier B − 0,25, khoảng 95% | B sau khi khởi động lại năm 2021 |
|---:|---|---|---|---:|
| 30 | 49,1% → 48,2% | −0,0132 [−0,0248, −0,0033] | +0,0060 [−0,0015, +0,0144] | 0,2532 (1.694 ngày) |
| 90 | 43,0% → 39,4% | −0,0150 [−0,0415, +0,0120] | +0,0165 [+0,0011, +0,0329] | 0,2690 (1.574 ngày) |
| 180 | 40,2% → 39,3% | −0,0208 [−0,0490, +0,0074] | +0,0210 [−0,0028, +0,0467] | 0,2866 (1.394 ngày) |
| 365 | 57,9% → 59,6% | −0,0610 | +0,0208 | 0,3291 (1.025 ngày) |

Lấy mẫu lại 2.000 lần trên chênh lệch sai số cùng ngày, khối tròn dài H ngày lịch, giữ ngày thiếu. Không báo khoảng nếu dưới 10 kỳ rời. Ước lượng thăm dò, chưa điều chỉnh nhiều phép thử và không phản ánh bất định từ sửa dữ liệu. Kỳ rời tính bằng cách đi từ ngày đầu, chọn tiếp ngày cách ít nhất H ngày. Chúng vẫn có thể cùng chế độ thị trường.

Với độ trễ 1, 2 và 8 ngày, Brier B lần lượt là 0,26651 / 0,26651 / 0,26648 trên 2.619 ngày chung ở kỳ 90 ngày. Không cấu hình trễ nào vượt mốc cố định ở bất kỳ kỳ hạn nào. Khi bỏ nhóm thợ đào khỏi A, Brier 90 ngày giảm từ 0,26875 xuống 0,26829. Bỏ nhóm định giá còn 0,26561. Chưa thể kết luận thêm nhiều chỉ số sẽ giúp dự báo tốt hơn.

### Sau khi điểm đạt 80–100

Thống kê điều kiện trên toàn lịch sử, gồm thời kỳ học. Có 122 ngày, trong đó 95 ngày năm 2022 và 11 ngày năm 2023. Ở H = 90, giá tăng sau 99/122 ngày, so với 1.666/3.090 ngày toàn mẫu. Chỉ còn 5 kỳ rời trong vùng này. Lợi suất trung vị +29,15%, sụt sâu nhất trong kỳ −29,54%. Ở H = 365 có 122/122 ngày tăng nhưng chỉ 3 kỳ rời, có lúc sụt −48,62%. Không dùng tỷ lệ này làm xác suất tăng hôm nay.

Trong JSON, `singleNet` mô phỏng mua tại giá đóng cửa tiếp theo, `dailyNet` chia vốn đều từ t+1 đến t+H. Cùng bán cuối kỳ, giả định phí mỗi bên 0,1%, không trượt giá, thuế hay lãi vốn chờ. Tính trung bình từng cơ hội, không cộng dồn. Giá tham chiếu không bảo đảm khớp lệnh. [Tham khảo nghiên cứu về chi phí](https://arxiv.org/abs/2606.00060).

## Tái lập

Dùng thư mục tuyệt đối trống nằm ngoài repo cho lần chạy mới. Kiểm tra điều kiện sử dụng của từng nguồn trước khi phân phối. Không đóng gói dữ liệu thô vào web. Chạy trong thư mục dự án với dependency hiện có.

```powershell
$cache = Join-Path $env:LOCALAPPDATA "btc-quant-cycle-research-v1"
node scripts/cycle-history-sources.mjs $cache
node scripts/replay-cycle.mjs $cache --write
node scripts/replay-cycle.mjs $cache
node scripts/report-cycle.mjs $cache
npm.cmd test -- src/tests/cycleReplay.test.ts
```

- Thu thập chỉ khi tệp chưa tồn tại. Một lần thu thập mới có thể cho lịch sử khác nếu nhà cung cấp đã sửa dữ liệu. Lần đã chạy lưu SHA-256 của 114 đầu vào trong `extended-summary.json`. SHA-256 kiểm tra tính nhất quán của bản sao. Không chứng minh thời gian công bố hay độ chính xác dữ liệu.
- Chạy lại ngoại tuyến bằng lệnh `node scripts/replay-cycle.mjs $cache` không có cờ ghi. Đối chiếu cả đầu vào, 106 bản M2, từng ngày, kết quả trước và sau. `extended-replay.json` lưu các đóng góp, `extended-m2.json` lưu bản công bố, `ordinal-summary.json` lưu B cùng phân tích theo năm và độ trễ. `cycle-review.html` là báo cáo riêng hoạt động ngoại tuyến. Các lệnh tạo tệp từ chối ghi đè.
- Cần lưu trước kết quả từng phiên bản mô hình, điểm và các đầu vào gốc, thời điểm nhận và chốt dự báo, nguồn USD, ngày đáo hạn và giá đối soát. Khóa quy tắc trước đợt đánh giá tiếp theo. Theo dõi song song với mốc cố định và tần suất tăng, không tác động giao dịch. Chưa có tập như vậy đủ dài để xác nhận khả năng dự báo trực tiếp.
