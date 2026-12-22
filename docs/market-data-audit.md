# Kiểm tra dữ liệu BTC và dự báo

## Giá và thời gian

- Binance BTC/USDT cung cấp ticker qua WebSocket. REST 24h là nguồn dự phòng. Giờ sự kiện WS hoặc cuối cửa sổ REST khác thời điểm trình duyệt nhận. Hiệu số phụ thuộc đồng hồ máy. Snapshot SSR và bộ nhớ trình duyệt không chứng minh giá trực tiếp. Làm mới tỷ giá không đổi thời gian spot.
- Nến 1D mở lúc 00:00 UTC. Biểu đồ 1W gộp lại 1D từ thứ Hai 00:00 UTC. Kho tuần tĩnh khác quy ước, xem bên dưới. Nến hiện hành chưa đóng. Giá ticker không được ghi vào nến. Gói nến Binance giữ giờ nhận ban đầu qua bộ nhớ đệm. Kho Bitstamp/Binance đi kèm không có giờ thu thập xác minh được. ATR dùng nến và có thể cũ. Bộ dữ liệu tĩnh không được chỉnh sửa.
- Ngưỡng giao diện là 30 giây cho ticker, 60 giây cho lượt đối chiếu và sổ lệnh, 15 phút cùng ngày UTC cho nến gần nhất. Đây là lựa chọn hiển thị cục bộ. Không suy ra tần suất cập nhật từ độ dài nến. Thời gian tính sổ lệnh không xác định tuổi từng lệnh.
- Đối chiếu dùng báo giá trong một lượt kiểm tra Edge. Coinbase BTC/USD làm gốc, kế đến Kraken XBT/USD. Chọn lần lượt OKX BTC/USDT, Kraken, Deribit BTC/USD Index, bỏ chính nguồn gốc. Công thức là (đối chiếu / gốc − 1) × 100%. USDT có thể lệch USD và chỉ số khác giá giao dịch. Không có bảo đảm khớp cùng thời điểm giao dịch. Loại giá thiếu, không hữu hạn hoặc ≤ 1.000 theo bộ lọc sẵn có. Hiển thị chi tiết nguồn dự phòng nhưng ẩn chênh lệch khi dùng bản lưu, không rõ giờ kiểm tra hay thiếu cặp hợp lệ. Không trộn thêm lượt gọi Deribit riêng ở trình duyệt.
- Nến và lớp chỉ báo dùng chung trục ngày. Định giá, Realized, STH, Puell và MVRV có thể là mô phỏng theo giá hoặc ước tính từ kho lịch sử. Không dùng các lớp đó như quan sát on-chain tại thời điểm phát hành. Lịch sử gắn nhãn ví có thể được sửa đổi.

## Tái lập với công cụ đã cài

```powershell
python -B -m unittest discover -s eval
python -B eval/market_audit.py
npm.cmd test -- --minWorkers=1 --maxWorkers=1
npm.cmd run build -- --outDir (Join-Path $env:TEMP ('btc-market-' + [guid]::NewGuid()))
```

Lệnh thứ hai tạo lại `src/data/marketAudit.json` từ `RAW_HISTORICAL_DAILY`. Kho cũ chứa cả nến tuần, nên đọc tất cả tuple sẽ đưa giá cuối tuần vào ngày đầu tuần. Bộ đọc mới yêu cầu ngày liên tục và OHLC hợp lệ. Bỏ ngày cuối chưa xác nhận đủ phiên. Không sử dụng lại kết quả cũ trong `model_card.json` hoặc `goi2_calibration.json` cho bảng mới.

Mô hình logistic bốn biến dùng thông tin đến **sau giá đóng cửa** ngày t. Mục tiêu là close(t+h) > close(t), h bằng 30 hoặc 90 ngày. Huấn luyện mở rộng mỗi 30 ngày. Tại đầu khối T, chỉ dùng i ≤ T − 2h, tức nhãn kết thúc không muộn hơn T − h. Tối thiểu 1.095 mẫu sau lọc. Chuẩn hóa được khớp trong tập huấn luyện. Baseline là tần suất tăng trong chính tập đó và xác suất 0,5 của bước đi ngẫu nhiên đối xứng. So sánh đúng cùng mốc và nhãn.

Brier là trung bình bình phương sai số xác suất. BSS = 1 − Brier mô hình / Brier tần suất. Khoảng 95% dùng bootstrap khối vòng dài h ngày, 500 lần. Các quan sát chồng lấn, không phải các lần thử độc lập. Không đủ căn cứ để suy ra hiệu chuẩn, vẽ đường độ tin cậy theo nhóm nhỏ, hay hứa lợi nhuận sau chi phí. Dữ liệu lịch sử có thể đã được chỉnh sửa. Đây không phải kiểm định giao dịch sau phí.

## Các phép đo khác nhau

- OU P50 là trung vị. P10–P90 là dải danh nghĩa trên giá cuối kỳ 90 ngày. Dải ACI 30 ngày trong walk-forward của Worker là đánh giá lịch sử riêng.
- Live BSS của bản cũ chấm sự kiện giảm ít nhất 15% tại hạn 30 ngày. Giá sau hạn hoặc giá hiện tại và xác suất mặc định có thể thay số liệu thiếu. Điểm −1 trên 10 dòng do người dùng quan sát có thể chạm sàn [−1, 1], chưa tái lập từ API 30 dòng. Bản sửa chỉ công bố khi có cờ chính sách mới, đối chiếu hash hai snapshot, timestamp và created_at, ngày đích UTC sau đủ kỳ, xác suất lưu trước hạn. Tối đa 180 dòng, tối thiểu 5 cặp. Mẫu số dùng tần suất cùng mẫu có sàn Brier 0,04 nên chỉ mô tả. Chưa có baseline tiền nghiệm và xác thực độc lập thời điểm xuất bản.
- D1 lưu P5/P15/P50/P85/P95 cho 30 và 90 ngày. V2 nội suy P10/P90 từ các mốc lân cận khi xuất. Không có cặp biên OU P10/P90 gốc và baseline cùng ngày phát hành. Không báo độ phủ, độ rộng trung bình hay điểm khoảng live. Khi có dữ liệu phù hợp phải ghép theo ngày phát hành, mô hình, kỳ hạn, đơn vị và cùng quy tắc giá đáo hạn. Với L=P10, U=P90, giá y, độ phủ dùng L ≤ y ≤ U. Điểm khoảng 80% là U − L + 10 max(L − y, 0) + 10 max(y − U, 0). Thấp hơn tốt hơn trên cùng mẫu. Đây là điểm một khoảng, khác WIS.
- BSS lịch sử của Worker dùng giá cuối kỳ 30 ngày giảm ≥15%, so tần suất mở rộng của các nhãn đã đến hạn. ACI ở đó là khoảng 80% cho 30 ngày. Đây là một phép kiểm tra khác với logistic hướng giá, bảng quan sát D1 và OU.

### Số cũ trên Tổng quan

Bản ghi `model_card.json` ngày 21/12/2026 13:38 UTC (1c08260), track A, có 3.772 cửa sổ, 41 không chồng lấn theo báo cáo, kỳ 90, so Brier với climatology. Composite bốn biến P(R90>0) −0,0417 [−0,3035, 0,1973], khác MA200W cùng mục tiêu −0,0418. MA200W cho MaxDD dưới −20% là +0,1376 [0,0033, 0,2612]. Dữ liệu 18/08/2011–08/11/2026, **6.357 dòng gồm 795 tuần**, sai tần suất và rủi ro nhìn trước. Không suy ra 90 dòng là 90 ngày. Không có biên ngày chi tiết của từng fold trong tệp.

`goi2_calibration.json` ngày 21/12/2026 13:44 UTC (e0d503a) ghi ACI 90 ngày, n=3.502, last_12m_coverage 0,7836 lấy 365 vị trí cuối, mục tiêu 0,80. Cùng bộ đọc cũ, chưa xác nhận 12 tháng lịch. Không dùng ba số này để khuyến nghị. Giữ nguyên hai artifact.

### Verify và kỳ đối soát

- `forecastLedgerService` lưu cả hai bộ phân vị 30/90 trong JSON và canonical payload. GET trả tối đa 30 dòng để kiểm hash. `/verify/proof` có thể lấy 180 dòng trực tiếp, không có xác nhận hash và thời điểm công bố độc lập cho từng dòng mở rộng.
- Bản cũ so T+7 với **dải 30D**. Nếu 33/40 là số đủ hạn thì 81,8% phù hợp 27/33, chưa xác nhận được từng dòng. T+30 so đúng tên dải, nhưng 0%/10 chưa xác nhận đúng giá. MTM dùng **một giá** trên cả 40 dòng, 47,5% và 55% tương ứng 19 và 22 nếu mẫu đúng 40. Đây chỉ là suy ra số học từ màn hình. Không phải độ phủ đáo hạn.
- `daily_metrics.close_price` được cron ghi bằng live.price, có thể cập nhật lại trong ngày. Bản cũ ưu tiên bảng này rồi spot ledger, có thể lệch +3 ngày hoặc dùng spot. Bản sửa chỉ ghép đúng ngày đã qua UTC để hiển thị biến động. Đặt tỷ lệ coverage bằng null. Bảng UI tự đếm dòng theo ngày, loại giá lệch ngày, không lấy tỉ lệ từ API cũ. MTM tổng hợp chỉ tính nhóm dưới 30 ngày theo lịch. Không công nhận ngày ghi D1 là bằng chứng thời gian độc lập.

## Nến và biên thời gian

`DATA_SOURCES.md` và header tệp seed cho biết Bitstamp và Binance, đổi trong năm 2017. Dòng 17/08/2017 có đứt chuyển nguồn khả dĩ, chưa có metadata chứng minh chính xác. Ngoài năm đó đã so 280 tuần trước và 461 tuần sau giữa hai bảng lưu cùng kỳ thứ Năm, khớp OHLC và tổng volume. Đây là đối chiếu nội bộ. Không gọi Binance. Ví dụ tuần 1797811200000 do người dùng cung cấp trùng thứ Hai 21/12/2026. Hai đường REST cùng BTCUSDT ở `src/services/api.ts`. Chọn thứ Hai cho biểu đồ 1W và CSV, giữ nguyên nguồn 200W cũ của mô hình. Không nhận là bản sao 1W chính thức. Tách REST khỏi archive trong mỗi tuần. Bỏ tuần chuyển tiếp nghi vấn, trùng ngày, khuyết ngày, tuần lịch sử cụt hai đầu. Nến tạm phải bắt đầu thứ Hai và liên tục tới ngày cutoff. Không điền volume. Chưa đối chiếu venue thực, cutoff API thực hoặc từng hàng năm 2017.

## SOPR và trễ nguồn

- Endpoint `/api/v1/onchain/hybrid` ưu tiên [BGeometrics SOPR](https://bitcoin-data.com/v1/sopr/last) cho toàn mạng. Cache trong tiến trình 6 giờ, outer cache 5 phút và SWR 12 giờ. Không lấy thời điểm cache làm ngày quan sát. Tần suất Daily UTC. Chỉ đưa vào ma trận khi trực tiếp, live, delayed=false và cùng ngày UTC với lúc xem. Điều kiện cùng ngày là cách trình bày tín hiệu hiện tại, không phải SLA. Thiếu xác nhận thì bỏ phiếu trống.
- [STH-SOPR](https://bitcoin-data.com/v1/sth-sopr/last) thuộc nhóm nắm giữ ngắn hạn. Giữ riêng ngày, giây Unix, cohort, trạng thái trễ ba giá trị, LKG. Đường Cointime còn có CDN, cache và API theo cấu hình. Ngưỡng 3 ngày lấy từ DEFAULT_MAX_AGE_MS.sth_sopr. Không suy từ ngày giá vốn STH. [Tài liệu gốc](https://api.bgeometrics.com/scalar.html) nói về trễ 7 ngày và cập nhật 03:00 UTC, [landing](https://bgeometrics.com/api/) ghi 02:30. Không suy ra gói hay giờ thực tế. Mẫu công khai qua ứng dụng ngày 22/12 cho proxy 0,975 ngày 21/12, STH và Supply ngày 14/12. Fixture người dùng có STH 0,9746 ngày 15/12, delayed=true. Không diễn giải chênh ngày là lỗi nguồn.
- Community Coin Metrics, endpoint v4/timeseries/asset-metrics, BTC 1d. Không yêu cầu field SOPR. [Coverage](https://coverage.coinmetrics.io/asset-metrics-v2/SOPR) không xác minh đường dữ liệu trong app. R(t) = CapMrktCurUSD / CapMVRVCur (ưu tiên CapRealUSD hợp lệ nếu có, hiện không yêu cầu). T(t) = FlowInExUSD + FlowOutExUSD + 8 × IssTotUSD. Proxy = 1 + clip((R(t) − R(t−1)) / max(2 tỷ, 10 × T(t)), −0,025, 0,035), làm tròn 4 chữ số. Các tổng USD, kết quả vô thứ nguyên. Thiếu ngày liền kề hoặc thiếu đầu vào thì không tính. Hệ số, sàn và chặn là heuristic cũ, không đo UTXO đã chi, không phân loại lãi lỗ, không suy STH. Đã bỏ proxy thứ hai khác mẫu số trong telemetry và chuỗi ước lượng từ biến động giá ở chart. Không sửa bản ghi lịch sử.

## Tham khảo

- [Glassnode và dữ liệu point-in-time](https://docs.glassnode.com/basic-api/endpoints/pit)
- [Coin Metrics và tiêu chí chọn thị trường](https://coinmetrics.io/wp-content/uploads/2021/05/reference-rates-methodology.pdf)
- [CF Benchmarks, trang 10 và 14](https://docs.cfbenchmarks.com/CME%20CF%20Reference%20Rates%20Methodology.pdf) và [CoinGlass về khoảng nến](https://docs.coinglass.com/reference/plans-and-permissions). Đối chiếu của ứng dụng không phải BRR.
- [scikit-learn về Brier và hiệu chuẩn](https://scikit-learn.org/stable/modules/calibration.html) và [preprint về chi phí giao dịch](https://arxiv.org/html/2606.00060v1)
- [Bracher và cộng sự, 2021](https://journals.plos.org/ploscompbiol/article?id=10.1371/journal.pcbi.1008618#sec002) và [đính chính năm 2022](https://journals.plos.org/ploscompbiol/article?id=10.1371/journal.pcbi.1010592)
