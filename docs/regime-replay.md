# Kiểm định trạng thái thị trường và phái sinh BTC

Lượt chạy 22/12/2026. [Quy tắc đã chốt trước khi chấm](regime-protocol.md) và [nghiên cứu C, D](liquidity-replay.md). Mọi dữ liệu giá dùng để chấm đã xuất hiện trong các lượt nghiên cứu trước. Kết quả là walk-forward hồi cứu, chưa có mẫu tương lai độc lập.

**Quyết định.** Giữ E ở cấp nghiên cứu. E vượt C, D và dự báo 50% tại 180 ngày trên mẫu này, nhưng thua tần suất tăng lịch sử ở cả ba kỳ. Chưa có bằng chứng nâng cấp dự báo trực tiếp bằng bốn tín hiệu phái sinh.

## Trạng thái có thể tái dựng

- `src/domain/quant/institutionalQuantEngine.ts` dùng điểm chuyên gia từ nhiều đầu vào gồm độ lệch quyền chọn, OI, STH và ETF. `src/domain/quant/modernForecastModels.ts` trả ma trận dự phòng nếu thiếu nến. `src/domain/quant/engines/valuationAndVol.ts` có phân vị theo quy tắc. Không lấy các số mặc định này làm dữ liệu quan sát, không đổi các hàm đang dùng trên website.
- `eval/marketRegime.ts` nhận diện tăng khi giá cuối ngày cao hơn cả trung bình 200 giá đóng cửa và giá 90 ngày trước. Giảm khi thấp hơn cả hai. Còn lại là trái chiều. Mỗi nhóm chia tiếp theo độ lệch chuẩn mẫu quy năm của lợi suất log 30 ngày lớn hơn 90 ngày hay không. Yêu cầu 200 ngày liên tục. Không dùng đỉnh, đáy hoặc nhãn thuộc tương lai. [Nghiên cứu về động lượng](https://www.aqr.com/Insights/Datasets/Time-Series-Momentum-Original-Paper-Data) gợi ý tham khảo hướng giá quá khứ. Các cửa sổ và trọng số cụ thể là giả thuyết riêng của thử nghiệm.
- Sử dụng giá [Coin Metrics PriceUSD](https://github.com/coinmetrics/docs-website/blob/master/asset-metrics/market/priceusd.md) từ 01/01/2013, có trạng thái đầu tiên 19/07/2013. Lưu cả ma trận đếm chuyển trạng thái sau 30 ngày đến hết ngày gốc 20/11/2026. Ma trận toàn mẫu chỉ mô tả lịch sử và không được đưa vào huấn luyện.
- Quan sát cuối của bộ dữ liệu vào 20/11/2026 thuộc nhóm giảm, RV30 45,74% cao hơn RV90 40,16%. Dùng phái sinh ngày 18/11/2026. Đây là ví dụ lịch sử, không xác định trạng thái thị trường hiện tại.

## Phái sinh

134 tệp riêng, đọc công khai. Mỗi tệp có URL, thời gian nhận và dấu kiểm tra trong bộ lưu ngoài dự án. Các cửa sổ lấy dữ liệu từ 01/01/2021 tới hết 19/11/2026. Tách ngày xảy ra sự kiện, ngày sử dụng và thời điểm tải lại lịch sử. Độ trễ hai ngày là giả định nghiên cứu. Không xác minh được thời điểm công bố ban đầu và các lần sửa sau công bố.

| Thành phần | Nguồn và cách tính | Kiểm tra |
|---|---|---|
| Funding | [Deribit BTC-PERPETUAL](https://docs.deribit.com/api-reference/market-data/public-get_funding_rate_history), tổng đại số 168 giá trị interest_1h kết thúc cuối ngày nguồn | 51.576 giờ, truy vấn từng tháng vì API có thể trả về chỉ 744 giờ cuối. Không cộng các cửa sổ 8 giờ chồng lấn. Không diễn giải thành lãi/lỗ thực thu. |
| Biến động hàm ý | [DVOL BTC](https://insights.deribit.com/exchange-updates/dvol-deribit-implied-volatility-index/) đóng ngày nguồn chia 100 trừ RV30 tính tới cùng ngày | 2.067 nến [Deribit](https://docs.deribit.com/api-reference/market-data/public-get_volatility_index_data) từ 24/03/2021. DVOL hướng tới 30 ngày tiếp theo, RV30 đo 30 ngày trước. Không dùng biến động tương lai thực tế hay mô phỏng DVOL trước lịch sử. |
| Chênh lệch giá kỳ hạn | [Futures quý Deribit](https://support.deribit.com/hc/en-us/articles/25944688876957-Contract-Introduction-Policy), giá đóng [nến một giờ](https://docs.deribit.com/api-reference/market-data/public-get_tradingview_chart_data) bắt đầu 23:00 UTC chia index_price BTC của Deribit lúc 00:00 kế tiếp, trừ 1 rồi nhân 365 / số ngày còn lại | Xác minh 24 hợp đồng BTC nghịch đảo, niêm yết trước cửa sổ, hết hạn 08:00 UTC, chuyển kỳ khi còn dưới 30 ngày. Nến ngày của futures trong mẫu neo 08:00 nên dùng nến giờ. Giá khớp cuối giờ có thể sớm hơn mốc chỉ số. Loại giờ cuối không có giao dịch ngày 07/01, 03/06, 12/08/2023 và 31/08/2024. Còn 2.145 điểm. |
| Hợp đồng mở | [Bybit BTCUSD inverse](https://bybit-exchange.github.io/docs/v5/market/open-interest), singleOpenInterest một phía tính bằng USD, thay đổi tương đối sau 7 ngày | 2.149 quan sát có dấu thời gian 00:00 UTC. Kiểm tra openInterest hai phía chênh tối đa 1 USD so với hai lần số một phía. Không quy đổi qua giá khác, không đại diện tổng OI tất cả sàn. |

Tín hiệu chỉ dùng dấu dương của từng biến, không tối ưu ngưỡng. Khi thiếu một trong bốn, không dùng ngày đó để học nhánh phái sinh hoặc chấm bất cứ phương pháp nào trong so sánh. Không nội suy. Bốn chuỗi không cùng sàn, vì vậy chênh giá chỉ dùng giá kỳ hạn và chỉ số Deribit. OI là biến riêng. Không kết nối Binance.

## So sánh công bằng theo ngày

Lần đầu đủ bốn tín hiệu ngày 26/03/2021 với độ trễ 2 ngày. Có 2.062 ngày gốc đủ đầu vào phái sinh. Chỉ học từ kết quả đáo hạn trước ngày dự báo, yêu cầu ít nhất 365 nhãn đủ bốn biến. Chấm cùng ngày, cùng C và D đã lưu, cùng giá đầu/cuối, cùng H. Loại ngày C hoặc D chưa có dự báo. Ví dụ ngày 20/07/2022 thiếu dữ liệu cho C và D nên không chấm. Lịch sử học khác nhau do độ phủ từng phương pháp. Nhãn giá có sẵn vẫn dùng để học U và R.

- U là tần suất tăng chung từ lịch sử giá, làm trơn về 50%. R học tần suất tăng của cùng trạng thái, kéo về U. S dùng lịch sử cùng trạng thái giới hạn ở ngày đủ phái sinh rồi kéo về R.
- E học bốn tần suất có điều kiện trong cùng trạng thái theo dấu của từng biến phái sinh, kéo mỗi nhánh về R rồi lấy trung bình. Các hệ số co được quy định trước. C và D không huấn luyện lại để thích nghi với kết quả. Xác suất C, D kiểm tra theo dấu tệp đã lưu và Brier toàn mẫu cũ.
- Nguồn C, D còn có dữ liệu đã biến đổi từ [Bitview](https://bitview.space/dev/) theo [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), BGeometrics, [Alternative.me](https://alternative.me/crypto/fear-and-greed-index/), Fed và DefiLlama. Chi tiết trong báo cáo trước.

| H | Ngày gốc | Ngày / kỳ rời | 50% | C | D | U | R | S | E |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 30 | 25/04/2022 – 20/11/2026 | 1.656 / 56 | 0,250000 | 0,251638 | 0,250443 | 0,250893 | 0,253317 | 0,260501 | 0,259107 |
| 90 | 24/06/2022 – 21/09/2026 | 1.536 / 18 | 0,250000 | 0,258555 | 0,255314 | 0,248522 | 0,251908 | 0,257894 | 0,256138 |
| 180 | 22/09/2022 – 23/06/2026 | 1.357 / 8 | 0,250000 | 0,253622 | 0,255663 | 0,232240 | 0,235342 | 0,242644 | 0,241139 |

Ngày đối soát cuối 20/12/2026. Brier thấp hơn tốt hơn. BSS = 1 − Brier / 0,25 lần lượt −3,64%, −2,46%, +3,54% cho E. [Brier không tự chứng minh hiệu chuẩn](https://scikit-learn.org/stable/modules/calibration.html). Không tính phí hay hiệu quả thực thi lệnh vì đang chấm xác suất, không mô phỏng giao dịch.

- Chênh Brier E trừ 0,25 ở 30 ngày là +0,009107 với khoảng 95% [−0,006435, +0,023952]. Ở 90 ngày là +0,006138 [−0,016482, +0,029152]. Lấy mẫu lại theo cặp 2.000 lần với khối H ngày. Khoảng mang tính thăm dò, chưa điều chỉnh nhiều phép thử. Kỳ 180 chỉ có 8 cửa sổ rời, không ước lượng khoảng. Có 941/1.357 nhãn tăng ở 180 ngày, nên so với mốc 50% thôi dễ đánh giá quá cao kết quả.
- E giảm nhẹ Brier so với S. Mỗi nhánh E có ít quan sát hơn S nên tự động bị kéo nhiều hơn về R. Kiểm tra bổ sung sau khi xem kết quả, dùng cùng số mẫu từng nhánh nhưng thay tỷ lệ tăng riêng bằng tỷ lệ chung của S trước khi co. Brier đối chứng này là 0,258564 / 0,255574 / 0,240930, đều thấp hơn E. Chưa có căn cứ quy phần giảm sai số so với S cho thông tin phái sinh.
- Kỳ 180 ngày theo năm gốc, Brier E đạt 0,180893 năm 2024 và 0,328377 năm 2025. Thử độ trễ 1, 2 và 8 ngày trên 1.343 ngày chung cho H = 180 có Brier 0,241540 / 0,241492 / 0,241376. Không chọn độ trễ theo kết quả. Cần đối soát các dự báo thực sự được ghi trước với nhiều giai đoạn mới.
- Chương trình Python độc lập dựng lại trạng thái, nhãn, chọn kỳ hạn từ danh sách ngày đáo hạn, điều kiện phái sinh và bốn xác suất U, R, S, E. Khớp cả 4.549 lượt. Dùng chung dữ liệu nguồn và dự báo C, D đã lưu, không phải kiểm định trên mẫu mới.

## Chạy lại

Dùng cùng thư mục tuyệt đối ngoài dự án đã có [dữ liệu C và D](liquidity-replay.md). Chỉ lệnh lấy nguồn cần mạng. Tệp thô và báo cáo nội bộ nằm ngoài repo. Không cài phụ thuộc mới.

```powershell
node scripts/derivatives-sources.mjs $cache
node scripts/replay-regimes.mjs $cache --save
node scripts/report-regimes.mjs $cache
```

Tái lập và kiểm tra ngoại tuyến, không ghi đè.

```powershell
node scripts/replay-regimes.mjs $cache
py -B eval/verify_regimes.py $cache
npm.cmd test -- src/tests/regimeStudy.test.ts
```

`regime-summary.json` lưu bảng tổng hợp, cỡ mẫu, theo năm, từng trạng thái và độ trễ. `regime-forecasts.json` chứa các xác suất tính lại, ngày gốc, nhãn cuối đã học, ngày đích, biến đầu vào và kết quả. `regime-review.html` mở trực tiếp ngoại tuyến.
