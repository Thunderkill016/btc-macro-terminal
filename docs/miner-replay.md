# Thay đầu vào trụ thợ đào và kiểm định lại điểm chu kỳ

Nghiên cứu offline ngày 22/12/2026. Câu hỏi là liệu thay các biến suy từ giá trong trụ thợ đào có cải thiện dự báo BTC/USD tăng sau đúng H ngày. So sánh cùng ngày với [mô hình trước](cycle-replay.md). Chưa đưa vào điểm trên website hoặc phân bổ vốn.

**Kết luận.** Mô hình C mới với Bitview giảm Brier so với B cũ ở cả bốn kỳ. Chỉ kỳ 365 ngày tốt hơn dự báo cố định 50% trên toàn mẫu. Trong kỳ đó, thay riêng dữ liệu lại làm Brier của C tăng 0,000319. Lợi thế so với 50% biến mất khi đổi giai đoạn. Chưa có bằng chứng về lợi thế giao dịch thực tế.

## Nguồn và kiểm tra

- Dữ liệu của [Bitview](https://bitview.space/dev/) được biến đổi theo [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). [Điều khoản](https://bitview.space/terms/) nêu khả năng sửa lịch sử, thay đổi phương pháp hoặc tổ chức lại chuỗi. Không có bảo đảm về độ trễ. Lần đọc này dùng API v0.14.0, mốc cuối dữ liệu theo Bitview-Height là **975002**. Tệp kết quả lưu mã phiên bản từng chuỗi, URL, thời gian nhận UTC và dấu kiểm tra SHA-256 của đầu vào. Mốc này là khối cuối mà truy vấn sử dụng, không xác nhận thời điểm xuất bản từng giá trị.
- Mười chuỗi ngày cùng mốc khối và chỉ số hàng, từ 01/01/2017 đến hết 07/11/2026, 3.598 ngày. Kiểm tra [ngày UTC](https://bitview.space/api/series/date), kiểu, đơn vị, giới hạn, dữ liệu trùng và thiếu. Loại ngày trống và cửa sổ thiếu, dừng nếu thay đổi định dạng. Không chèn dữ liệu suy đoán vào ngày trống.
- Điểm thử trên 3.180 ngày từ 09/02/2018, giữ 14 ngày bị loại ở [lần trước](cycle-replay.md). Giá đối soát luôn là Coin Metrics PriceUSD. Dùng Bitview t−2, thử độ nhạy t−1 và t−8. Lùi ngày chỉ là giả định về độ sẵn có, không xác nhận lịch sử nguyên trạng lúc ra quyết định.
- So với dữ liệu Coin Metrics, chênh lệch tương đối tuyệt đối trung vị của Puell là 1,13%. Hai phương pháp đồng ý về phía trên/dưới của đường trung bình hash rate trên 3.122/3.180 ngày. Với [BGeometrics](https://charts.bgeometrics.com/supply_in_profit.html), chênh lệch tuyệt đối trung vị của tỷ lệ cung có lãi là 0,0033 điểm phần trăm trên 1.405 ngày chung.
- [Doanh thu USD của Bitview](https://bitview.space/api/series/coinbase_usd) từ đầu ra coinbase gồm trợ cấp và phí. So với [doanh thu Blockchain.com](https://www.blockchain.com/explorer/charts/miners-revenue), chênh lệch tương đối tuyệt đối trung vị 0,51% trên 3.180 ngày. Không dùng doanh thu gồm phí làm tử số Puell. Các nguồn có khác biệt về định giá USD và ranh giới kỳ. So sánh này giúp phát hiện lỗi đơn vị, không chứng minh các nguồn đồng nhất.

## Trụ 15% trong thử nghiệm

Giữ nguyên năm đóng góp còn lại, trọng số, khoảng chặn điểm, cách làm tròn và bốn vùng hiện có. Thay đầu vào trong `eval/minerComparison.ts` khi tính lại lịch sử. Hàm trực tiếp trên Edge trong `src/domain/quant/sharedCoreMath.ts` vẫn dùng các biến cũ.

| Thành phần | Trước | Sau |
|---|---|---|
| Puell, 40% | 0,706 × MVRV có chặn | [Puell Multiple](https://bitview.space/api/series/puell_multiple) dùng giá trị USD trợ cấp thực nhận 24 giờ so với bình quân năm, định giá tại từng khối. Mẫu ngày chốt tại khối cuối kỳ. |
| Cạn lực bán, 35% | Ước lượng cung có lãi từ MVRV nhân 0,414 | [Seller Exhaustion](https://bitview.space/api/series/seller_exhaustion) dùng [tỷ lệ cung có lãi](https://bitview.space/api/series/supply_in_profit_share) quy về 0–1 và độ lệch chuẩn mẫu của 30 lợi suất log từ [giá đóng cửa](https://bitview.space/api/series/price_close), nhân căn 30. Chỉ số toàn mạng, không đo lệnh bán riêng của thợ đào. |
| Phục hồi, 25% | Giá / MA200 tuần ≤ 1,3 | [Hash rate 30 ngày](https://bitview.space/api/series/hashrate_sma_1m) cắt lên [60 ngày](https://bitview.space/api/series/hashrate_sma_2m). Hôm trước ngắn ≤ dài và hôm nay ngắn > dài. Đánh dấu ngày cắt, không cộng lặp sau đó. |

- Độ lệch lớn nhất khi tính lại cạn lực bán là 0,000000268. Đổi chỉ số sang cơ sở năm bằng căn (365/30) để so trên thang biến động năm của `radarAndKelly.ts`. Đây là phép biến đổi nghiên cứu của BTC QUANT. Các ngưỡng cũ chưa được xác nhận riêng cho Bitview.
- [Hash rate](https://bitview.space/api/series/hashrate) là ước tính từ thời gian tạo khối và độ khó. Trung bình của Bitview tính theo khối trong cửa sổ theo thời gian. Tín hiệu giao cắt nghiên cứu khác quy tắc trạng thái có vùng đệm của `worker/src/services/networkMicrostructureService.ts`. Có 28 ngày giao cắt hợp lệ. Thay trụ làm đổi điểm nguyên trên 2.914 ngày và đổi vùng 142 ngày.
- So sánh thay đầu vào bao gồm cả quy tắc chuyển thành tín hiệu và độ dài cửa sổ. Không suy ra chất lượng nhà cung cấp từ chênh lệch Brier.

## Phương pháp và kết quả

Mỗi ngày học lại từ ít nhất 365 kết quả với ngày đáo hạn nhỏ hơn ngày dự báo. So sánh cùng ngày, cùng giá, cùng nhãn, cùng ngày đáo hạn cuối đã học. Mô hình B là hồi quy logistic có phạt của lượt trước. Mô hình C là thử nghiệm mới sau khi xem B. Với x = (điểm − 50) / 50, đặt z = x trừ trung bình x trên các nhãn đã biết. Hệ số góc bằng max(0, tổng z × y / (tổng z² + H)), với y bằng 1 nếu giá tăng. Xác suất bằng 0,5 cộng hệ số góc nhân z, chặn trong [0,1]. Khi quan hệ đảo dấu, C trả 0,5. Giả định quan hệ cùng chiều và mức phạt H là lựa chọn nghiên cứu.

| H | Ngày / kỳ rời | B cũ | B Bitview | C cũ | C Bitview | BSS C Bitview so với 50% |
|---:|---:|---:|---:|---:|---:|---:|
| 30 | 2.755 / 93 | 0,256011 | 0,256098 | 0,253746 | 0,253621 | −1,45% |
| 90 | 2.635 / 30 | 0,266457 | 0,265359 | 0,263448 | 0,261180 | −4,47% |
| 180 | 2.455 / 14 | 0,270986 | 0,270076 | 0,261581 | 0,258452 | −3,38% |
| 365 | 2.085 / 6 | 0,270824 | 0,271426 | 0,243920 | 0,244239 | +2,30% |

Cột B/C là Brier, thấp hơn tốt hơn. Xác suất 0,5 cố định có Brier 0,25. BSS = 1 − Brier / 0,25. Không đồng nhất với tỷ lệ đúng hướng, hiệu chuẩn, hay BSS có mẫu số tần suất lịch sử của báo cáo trước. [Giới hạn của Brier](https://scikit-learn.org/stable/modules/calibration.html). Không có mô phỏng lời lỗ hay đề xuất giao dịch từ các xác suất này.

- Chênh lệch Brier C Bitview trừ 0,25 với khoảng 95% thăm dò theo khối H ngày, 2.000 lượt lấy mẫu lại. Kỳ 30 ngày +0,003621 [−0,004299, +0,012112], 90 ngày +0,011180 [−0,004732, +0,028758], 180 ngày +0,008452 [−0,017970, +0,031959]. Dưới 10 kỳ rời nên không ước lượng khoảng cho 365 ngày. Các khoảng không điều chỉnh nhiều phép thử.
- C Bitview 365 ngày có Brier 0,270543 khi khởi động lại từ 08/01/2021, chỉ 3 kỳ rời. Nếu chỉ tính ngày dự báo từ 2024 với toàn lịch sử học, Brier là 0,263130 trên 676 ngày. Cả hai đều kém mốc 50%. Kết quả 365 ngày toàn mẫu không bền khi đổi giai đoạn.
- Sau khi xem kết quả chính, thử bỏ từng thành phần và chuẩn hóa tổng trọng số về 1. Bỏ cả trụ cho Brier lần lượt là 0,253577 / 0,262323 / 0,261147 / 0,247127. Thử thay thành phần cạn lực bán bằng tỷ lệ ngày có [hashprice](https://bitview.space/api/series/hash_price) cao hơn hôm quan sát trong 365 ngày liền trước, tính nửa điểm cho hòa. Đây là USD mỗi PH/s mỗi ngày trước chi phí. Brier 0,254137 / 0,261416 / 0,258350 / 0,244966. Không chọn mô hình theo từng kỳ sau khi xem kết quả.
- Nghiên cứu sử dụng cùng lịch sử qua nhiều lần cải tiến. Chưa có dữ liệu kiểm định độc lập sau lựa chọn mô hình. Cần dự báo được ghi nhận và khóa trước kết quả để đánh giá thực tế.

## Tái lập

Dùng thư mục ngoài repo đã tạo theo [hướng dẫn trước](cycle-replay.md). Chỉ lệnh lấy dữ liệu truy cập mạng. Lệnh ghi từ chối thay tệp đã tồn tại. Lần thu thập khác có thể cho dữ liệu khác.

```powershell
node scripts/miner-history-sources.mjs $cache
node scripts/replay-miners.mjs $cache --write
node scripts/report-miners.mjs $cache
```

Chạy lại ngoại tuyến để so khớp toàn bộ kết quả đã lưu, không dùng cờ ghi.

```powershell
node scripts/replay-cycle.mjs $cache
node scripts/replay-miners.mjs $cache
npm.cmd test -- src/tests/minerReplay.test.ts src/tests/cycleReplay.test.ts
```

`miner-summary.json` lưu nguồn, độ trễ, so sánh theo từng kỳ và năm. `miner-forecasts.json` lưu xác suất tính lại của từng ngày và các nhãn tương ứng, không phải sổ dự báo thực tế. `miner-attribution.json` lưu kết quả bỏ từng thành phần. `miner-review.html` chỉ hiển thị số tổng hợp trong trình duyệt local.
