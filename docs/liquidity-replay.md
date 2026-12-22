# Kiểm định dự báo BTC/USD 30, 90 và 180 ngày

Lượt chạy ngày 22/12/2026 theo [quy tắc đã lưu](liquidity-protocol.md). Mô hình C dùng điểm Bitview của [thử nghiệm thợ đào](miner-replay.md). Giữ nguyên mã và mức phạt của C. Thử D bằng cách chia đều trọng số cho C và bốn xác suất dựa trên thứ hạng lịch sử của từng biến mới. Không đổi website, Worker hoặc giao dịch.

**Kết luận.** D giảm sai số so với C trên toàn mẫu nhưng kém mốc cố định 50% và kém cả đối chứng chỉ giữ 1/5 khoảng cách giữa C và 50%. Chưa chứng minh được đóng góp dự báo ổn định của nhóm biến mới. Không lựa chọn lại mô hình sau khi xem kết quả mới.

## Nguồn, mốc thời gian và giới hạn

| Biến | Dữ liệu | Cách hiểu |
|---|---|---|
| Thanh khoản bằng stablecoin | [DefiLlama](https://defillama.com/stablecoins), [API](https://stablecoins.llama.fi/stablecoincharts/all), thay đổi tương đối 30 ngày của `totalCirculating.peggedUSD` đến t−2 | Tổng cung danh nghĩa các stablecoin neo USD mà nguồn theo dõi. Không đo độ sâu sổ lệnh hay tiền chờ mua BTC. Khác giá trị USD sau khi xét lệch neo. |
| Dòng vốn trên chuỗi | [Bitview realized_cap](https://bitview.space/api/series/realized_cap), thay đổi tương đối 30 ngày đến t−2 | Vốn hóa thực hiện định giá BTC ở giá lúc mỗi đầu ra chưa chi tiêu được tạo ra. Thay đổi do phát hành và định giá lại khi coin dịch chuyển, kể cả chuyển nội bộ. Không đo trực tiếp tiền pháp định ròng. |
| Biến động thị trường | [Coin Metrics PriceUSD](https://github.com/coinmetrics/docs-website/blob/master/asset-metrics/market/priceusd.md), độ lệch chuẩn mẫu của lợi suất log 30 ngày chia 90 ngày, cần 91 giá đóng cửa UTC đến t | Hệ số quy năm triệt tiêu trong tỷ số. Tham khảo [biến động thực hiện](https://docs.glassnode.com/basic-api/endpoints/market). Không dùng giá ngày sau t. |
| Thanh khoản vĩ mô | [Fed H.6](https://www.federalreserve.gov/releases/h6/), 106 bản phát hành cũ | Dùng mức tăng trưởng M2 Mỹ so với cùng kỳ thay vì chỉ dùng dấu trong điểm C. Dùng từ ngày UTC tiếp theo. Ngày dự báo cuối 20/11 vẫn dùng bản 27/10, trước [đợt 24/11](https://www.federalreserve.gov/releases/h6/20261124/). Đây là biến có tương quan với C. |
| ETF, kiểm tra phụ | [BGeometrics](https://charts.bgeometrics.com/etf.html), [API](https://bitcoin-data.com/v1/etf-flow-btc), tổng BTC có dấu của 20 quan sát được báo cáo gần nhất | 726 dòng lấy từ 11/01/2024 đến 18/12/2026. Chỉ dùng khi ngày cuối đúng t−2. Loại ngày trống hoặc có cờ trì hoãn. Không tự điền 0 hay đổi sang USD. Không xác nhận đầy đủ lịch giao dịch, lịch công bố và các sửa đổi. Không có cờ trì hoãn không bảo đảm dữ liệu đã có vào ngày đó. |

- Không dùng bảng Farside vì yêu cầu trực tiếp nhận HTTP 403. Không trộn nguồn. Giữ nguyên các đầu vào khác của C, gồm [Alternative.me Fear & Greed](https://alternative.me/crypto/fear-and-greed-index/). Bản nghiên cứu dùng dữ liệu biến đổi từ [Bitview](https://bitview.space/dev/) theo [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), mốc khối 975002, 976802, và 980994 cho đối chiếu giá. Kiểm tra các ngày chồng lấn và phiên bản chuỗi trước khi nối phần mới.
- Cung stablecoin tăng từ 109.970 lên 30.109.970 đơn vị ngày 11/01/2018 rồi có các bước nhảy khác. Chưa phân biệt được thay đổi thực và thay đổi độ phủ. Không chỉnh số hoặc xóa ngày. Kiểm tra độ nhạy riêng từ 08/01/2021, cùng mốc với báo cáo trước. Trên các đích tới 07/11/2026, Brier của D khi học lại từ mốc này là 0,249898 / 0,255110 / 0,254700. Phép thử này bổ sung sau khi quan sát chuỗi nguồn.
- Một số nguồn có thể sửa dữ liệu cũ. Dùng độ trễ giả định hai ngày cho vốn hóa thực hiện và cung stablecoin, chưa có bản lưu tại mọi thời điểm công bố. Thử một và tám ngày trên cùng tập ngày dự báo, giữ riêng điểm C gốc. Cả hai độ trễ phụ vẫn cho Brier D trên 0,25 ở cả ba kỳ trên mẫu cũ.

## Kiểm tra độc lập C

1. Tái lập đúng xác suất C, ngày kết quả cuối được học và nhãn trên 7.845 lượt cũ. Chỉ học từ tối thiểu 365 nhãn có ngày đáo hạn **trước** ngày dự báo, không dịch ngày đích qua khoảng trống.
2. Đóng tệp xác suất có ngày gốc đến 07/11 trước khi nạp thêm giá Coin Metrics. Tiếp tục đóng 13 ngày gốc tới 20/11 trước khi đọc giá sau 20/11. Lưu dấu kiểm tra đầu vào và quy tắc. Đây là tái dựng hồi cứu, dấu kiểm tra chỉ dùng để so khớp tệp. Không có dấu thời gian phát hành dự báo trực tiếp. Một số nguồn phụ có lịch sử kéo dài sau mốc cũ.
3. `eval/verify_liquidity.py` dùng phương trình tính trên tổng số nguyên của điểm gốc, độc lập với phép tính chuẩn hóa TypeScript. Tính lại trụ thợ đào trên 3.180 ngày, dùng chung năm đóng góp trước và điểm đầu vào của 13 ngày mở rộng. Kiểm lại 8.184 xác suất kể cả chưa đáo hạn, chênh lệch lớn nhất dưới 8 × 10⁻¹⁵. Chỉ chấm 7.974 kết quả đã biết.
4. So ngày gốc và đích bằng 223 giá [Bitview price_close](https://bitview.space/api/series/price_close) từ 12/05 đến 20/12. Chênh lệch tương đối tuyệt đối trung vị với Coin Metrics 0,179%, lớn nhất 1,035%. Hai nguồn cùng chiều tăng/không tăng trên 129/129 cặp mới. Không gộp hai giá hay dùng giá thứ hai để huấn luyện.
5. Tách 43 ngày đích từ 08/11 đến 20/12 cho mỗi H. Cửa sổ 90 và 180 ngày đều bắt đầu trước 07/11. Chỉ 13 ngày gốc 08–20/11 của H = 30 nằm hoàn toàn sau mốc cũ và đã đủ hạn. Kiểm tra độc lập phép tính không thay thế kiểm chứng trên dự báo lưu trước sự kiện. Cần thêm các kỳ tương lai không chồng lấn để đánh giá dự báo trực tiếp.

## Brier trên cùng ngày

Càng nhỏ càng tốt. Xác suất cố định 50% luôn có Brier 0,25. BSS = 1 − Brier / 0,25. Không đồng nhất với độ chính xác theo hướng, [hiệu chuẩn](https://scikit-learn.org/stable/modules/calibration.html) hoặc lợi nhuận. Không tính chiến lược giao dịch.

| H | Lượt / kỳ rời | C | D | C kéo về 50% | BSS D | Khoảng 95% của D trừ C |
|---:|---:|---:|---:|---:|---:|---|
| 30 | 2.798 / 94 | 0,254576 | 0,252760 | 0,250450 | −1,10% | [−0,008215, +0,004586] |
| 90 | 2.678 / 30 | 0,260995 | 0,254987 | 0,251449 | −1,99% | [−0,022230, +0,008942] |
| 180 | 2.498 / 14 | 0,259879 | 0,255072 | 0,250683 | −2,03% | [−0,025197, +0,019622] |

Các khoảng lấy mẫu lại 2.000 lần theo khối tròn H ngày, giữ cặp cùng ngày. Cả ba chứa 0. Khoảng bất định thăm dò, chưa điều chỉnh nhiều phép thử. Kỳ rời đếm từ ngày gốc sớm nhất, mỗi lần cách ít nhất H ngày, không bảo đảm độc lập thống kê.

| H | C → D trên mẫu cũ | C → D trên 43 đích mới | Số tăng / kỳ rời mới |
|---:|---:|---:|---:|
| 30 | 0,253621 → 0,252668 | 0,315765 → 0,258610 | 0 / 2 |
| 90 | 0,261180 → 0,254995 | 0,249654 → 0,254492 | 9 / 1 |
| 180 | 0,258452 → 0,254772 | 0,341320 → 0,272185 | 0 / 1 |

Trong 13 ngày gốc mới hoàn toàn có một kỳ rời 30 ngày, Brier C là 0,367835 và D là 0,276367. Không suy rộng từ giai đoạn giảm này. Kiểm tra ETF dùng cùng các ngày đủ 365 nhãn riêng, D và D cộng ETF lần lượt là 0,246645 → 0,248030 (301 lượt), 0,248695 → 0,251573 (216) và 0,248819 → 0,250057 (92). Mẫu con khác mẫu chính. Tệp tổng hợp còn có đối chứng thay ETF bằng 50%, từng năm và từng biến thay bằng 50%.

## Tái lập

Dùng thư mục ngoài repo có [dữ liệu gốc của C](miner-replay.md). Chỉ các lệnh `liquidity-sources` đọc nguồn công khai. Không cài thêm gói. Tạo lần đầu tuần tự, các lệnh ghi từ chối ghi đè.

```powershell
node scripts/liquidity-sources.mjs $cache history
node scripts/replay-liquidity.mjs $cache history --save
node scripts/liquidity-sources.mjs $cache bridge
node scripts/replay-liquidity.mjs $cache bridge --save
node scripts/liquidity-sources.mjs $cache outcomes
node scripts/replay-liquidity.mjs $cache outcomes --save
node scripts/liquidity-sources.mjs $cache price-check
node scripts/report-liquidity.mjs $cache
```

Kiểm lại ngoại tuyến trên bộ tệp đã lưu.

```powershell
node scripts/replay-liquidity.mjs $cache outcomes
py -B eval/verify_liquidity.py $cache
npm.cmd test -- src/tests/liquidityReplay.test.ts
```

`liq-summary.json` chứa kết quả và dấu kiểm tra. `liquidity-review.html` là báo cáo tương tác, không truy cập nguồn ngoài khi mở. Không đóng gói dữ liệu gốc vào ứng dụng.
