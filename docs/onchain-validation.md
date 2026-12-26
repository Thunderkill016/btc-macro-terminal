# Chu kỳ & Định giá · kiểm tra local ngày 23/12/2026 UTC

## Cách đọc kết quả

Trang `/onchain` có hai bộ đếm. “Có số liệu” bao gồm quan sát cũ còn đọc được. “Đủ điều kiện” trong ma trận chỉ đếm tín hiệu có đủ bằng chứng cho thời điểm xem. Chỉ báo thiếu hoặc trễ không nhận phiếu trung tính. Với chính sách hiện tại, chỉ số Coin Metrics của ngày đã đóng và SSR ghép theo ngày đó không thể đóng vai trò tín hiệu trong ngày. Không tự nâng hạn sử dụng để tăng số phiếu.

Giờ nhận của Hybrid, giờ nhận của Cointime và ngày quan sát có thể khác nhau. T−n đếm ngày UTC. Thời gian truyền từ nguồn đến máy chủ chưa được đo. Đồng hồ chu kỳ dùng giả định 1.460 ngày từ 20/04/2024, không xác định ngày halving kế tiếp hoặc pha thị trường thực tế.

## Đối chiếu số liệu

Chạy `node scripts/check-onchain-data.mjs` tại thư mục dự án. Script dùng handler Edge trong bộ nhớ, không truyền DB hay khóa, chỉ đọc các nguồn công khai. Tính lại từ [Coin Metrics Community](https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&frequency=1d&metrics=PriceUSD,CapMrktCurUSD,CapMVRVCur,IssTotUSD,SplyCur&start_time=2026-12-21&end_time=2026-12-22) bằng công thức riêng. Dữ liệu trả về sau này có thể được hiệu chỉnh.

| Quan sát | Ngày UTC | Kết quả ở lần chạy này |
|---|---|---|
| Giá đóng BTC/USD, SMA200, Mayer | 22/12 | 48.090,28 USD / 68.643,95 USD = 0,7006× |
| Pi Cycle | 22/12 | SMA111 / (2 × SMA350) = 49,63%. Không có giao cắt lên so với ngày trước |
| RSI 14 tuần | 20/12 | 27,18 theo Wilder với 52 giá đóng Chủ nhật. Khởi tạo bằng lịch sử dài hơn có thể cho kết quả khác |
| Vốn hóa, vốn thực hiện, MVRV, NUPL | 21/12 | 905,015 và 999,853 tỷ USD, 0,905× và −10,48%. Vốn thực hiện suy từ CapMrktCurUSD / CapMVRVCur |
| MVRV Z nội bộ, Puell | 21/12 | −0,436 và 0,513×. Mẫu số là độ lệch chuẩn mẫu của vốn hóa và bình quân IssTotUSD, cùng 365 ngày liền kề kết thúc tại ngày tính |
| Giá vốn Coin Metrics, địa chỉ hoạt động | 21/12 | 49.674 USD/BTC, 603.942 địa chỉ |
| Dòng ròng vào địa chỉ sàn, tỷ lệ ngoài sàn đã gắn nhãn | 21/12 | +17,514458 BTC/ngày, 87,95%. Nhãn địa chỉ có thể sửa đổi |
| Proxy Δ vốn thực hiện | 21/12 | 0,9750 ở chặn dưới của [công thức nội bộ](market-data-audit.md). Không thay SOPR |

Đối chiếu 365 ngày × 10 trường với sai số theo làm tròn, cộng ba phép tính giá. Dữ liệu ngày 22/12 chỉ có giá tại lần đọc này. Phép kiểm so sánh phép tính trên cùng nguồn, chưa xác minh cách nhà cung cấp dựng blockchain.

Các nguồn sau được đọc riêng trong lượt kiểm tra. Giá ở thẻ BGeometrics làm tròn đến USD.

| Nguồn | Ngày UTC | Đối chiếu |
|---|---|---|
| BGeometrics [TMM](https://charts.bgeometrics.com/files/true_market_mean.json), [LTH](https://charts.bgeometrics.com/files/lth_realized_price.json), [giá vốn](https://charts.bgeometrics.com/files/realized_price.json) | 21/12 | 69.908,11 / 46.550,90 / 49.715,44 USD. AVIV xấp xỉ 0,64 với giá đóng cùng ngày 44.962,18 USD |
| BGeometrics [STH](https://charts.bgeometrics.com/files/sth_realized_price.json), [cung có lãi](https://charts.bgeometrics.com/files/profit_loss.json) | 15/12 | 60.635,35 USD và 38,44%. Chỉ tham khảo. Explore21 khác phương pháp, hiển thị riêng khi có dữ liệu mới hơn |
| [SOPR toàn mạng](https://bitcoin-data.com/v1/sopr/last), [STH-SOPR](https://bitcoin-data.com/v1/sth-sopr/last) | 16/12 | 0,8774 và 0,9333. Cả hai bị loại. Tệp tĩnh STH-SOPR còn ở 15/12 với 0,9746 |
| Sell-Side Risk Ratio | 21/12 | 0,00278, chỉ đọc giá trị. Không xác nhận tín hiệu đáy |
| [Dữ liệu dòng tiền](https://btc.thunderkill016.workers.dev/api/v1/onchain/flows) | Nhận 23/12 00:48 UTC | Coinbase USD so với Bitget USDT trung bình −0,11187% trên 24 giờ đã đóng. Thiếu 2/168 giờ, không tính trung bình tuần |
| SSR | 21/12 | 905,015 tỷ USD BTC / 279,08 tỷ USD stablecoin DefiLlama = 3,24× |

Lần mở lại lúc 01:02 UTC trên Chrome đã dùng bản build local và dữ liệu công khai, chặn WebSocket và các nguồn ngoài danh sách kiểm tra. Handler local không nhận được SOPR trực tiếp hợp lệ trong lần này. Thẻ chuyển sang proxy 0,9750 và loại khỏi tổng hợp. STH-SOPR hiển thị 0,9746 từ Cointime ngày 15/12, Sell-Side Risk trống. Chưa xác định nguyên nhân mất nguồn. Chênh lệch giá cập nhật lần cuối lúc 00:56 UTC, chưa đủ nến giờ vừa đóng cho bộ lọc hiện tại. Ma trận có 0/8 phiếu đủ điều kiện trong môi trường này. Không suy ra trạng thái ma trận production từ phép thử đã chặn nguồn giá trực tiếp.

Alternative.me trả 10/100 ngày 23/12. Dữ liệu mạng trả −4,30% ước tính điều chỉnh độ khó và 872,6 EH/s từ mempool_3d_live. Đây là đối chiếu giá trị hiển thị với phản hồi nguồn. Chưa dựng lại chỉ số tâm lý hay tự đo tốc độ băm. Giá vốn ETF là mô phỏng với giả định 62.400 USD và 41,5 tỷ USD. URPD Lite xấp xỉ theo giá ngày và thay đổi vốn thực hiện. Hai ước tính này không xác nhận phân phối UTXO hay giao dịch quỹ thực tế.

## Kiểm định riêng các ngưỡng trên biểu đồ

Chạy `node scripts/check-onchain-data.mjs --walk`. Dữ liệu BTC/USD Coin Metrics bắt đầu từ 11/05/2020 sau giai đoạn khởi tạo. Mỗi ngày, dùng vùng thấp, giữa hoặc cao của chỉ báo từ hai ngày trước. Các ngưỡng có sẵn lần lượt là 0,5 và 2,5 cho Z, 25% và 60% cho NUPL, 0,7 và 2,2 cho Puell. Độ trễ hai ngày là giả định nghiên cứu. Không có bản chụp lúc phát hành để xác nhận độ trễ thực.

Biến đích là giá đóng sau H ngày cao hơn giá đóng ngày gốc. Xác suất thử nghiệm là tần suất tăng từng vùng trên các nhãn đáo hạn **trước** ngày gốc. Cần ít nhất 365 nhãn toàn bộ. Vùng chưa có mẫu dùng tần suất chung mở rộng. So sánh trên cùng ngày và cùng kỳ. Kết quả cuối đến 22/12/2026.

| Kỳ | Ngày gốc đầu và cuối | Số ngày | Brier 50% | Tần suất chung | Z | NUPL | Puell |
|---|---|---:|---:|---:|---:|---:|---:|
| 30 ngày | 12/06/2021 – 22/11/2026 | 1.990 | 0,25000 | 0,25663 | 0,28342 | 0,26766 | 0,26111 |
| 90 ngày | 11/08/2021 – 23/09/2026 | 1.870 | 0,25000 | 0,28843 | 0,33802 | 0,34454 | 0,34023 |
| 180 ngày | 09/11/2021 – 25/06/2026 | 1.690 | 0,25000 | 0,29817 | 0,36312 | 0,37800 | 0,34401 |

Brier nhỏ hơn tốt hơn. Cả ba cách phân vùng đều kém hai mốc so sánh trong thử nghiệm này. Các cửa sổ chồng lấn, lịch sử có thể đã sửa đổi, không có đánh giá hiệu chuẩn riêng. Đây là kiểm tra hồi cứu từng chỉ báo. Không chấm mô hình C/D/E, sổ dự báo live hay chiến lược giao dịch. Không có lợi nhuận, phí hay trượt giá trong phép đo xác suất.

## Hồi quy

Chạy tuần tự `npm test -- --maxWorkers=3 --minWorkers=1 --testTimeout=30000`, `npm run build`, `node scripts/check-onchain.mjs` và `node scripts/check-overview.mjs`. Kịch bản UI dùng Chrome có sẵn và bản build trong bộ nhớ, chặn WebSocket cùng mọi yêu cầu ngoài fixture. Xem thêm [ca dữ liệu biên](../src/tests/onchainReview.test.ts) và [quy tắc đủ điều kiện](../src/features/onchain/observation.ts).
