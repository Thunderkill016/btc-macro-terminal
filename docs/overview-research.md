# Tổng quan & Hành động • BTC QUANT

Khảo sát giao diện và tài liệu công khai ngày 22/12/2026. Các sản phẩm dưới đây là nguồn tham khảo thiết kế. BTC QUANT vẫn dùng đầu vào của dự án. Không sao chép mã, số liệu hay đồ họa của các sản phẩm này.

## Đối chiếu

| Sản phẩm | Bằng chứng công khai và giới hạn | Áp dụng trên Tổng quan |
| --- | --- | --- |
| [Glassnode Core On-Chain](https://studio.glassnode.com/dashboards/core-on-chain?a=BTC) | Trang công khai nhận diện BTC Core On-Chain. Phần biểu đồ động không hiện đủ trong bản đọc. [Trang sản phẩm Studio](https://glassnode.com/products/studio) mô tả các nhóm chỉ báo chính có sẵn và dashboard theo nhu cầu nghiên cứu. [Hướng dẫn MVRV](https://docs.glassnode.com/guides-and-tutorials/metric-guides/mvrv/mvrv-ratio) giải thích tỷ lệ vốn hóa thị trường so với vốn hóa thực hiện và ý nghĩa của giá vốn. | Đặt MVRV cạnh giá vốn. Tách giá tham chiếu cùng lần tính với giá đang giao dịch. Không suy ra xác suất tăng từ tỷ lệ hoặc điểm. |
| [CryptoQuant Bitcoin Summary](https://www.cryptoquant.com/asset/btc/summary) | Phần Trending metrics trong bản lập chỉ mục công khai ghép mô tả, giá trị cuối, biến động 24 giờ và đồ thị 7 ngày. Trang động có thể chỉ trả khung. [Realized Price](https://userguide.cryptoquant.com/cryptoquant-metrics/market/realized-price) dùng vốn hóa thực hiện chia cho cung. | Mỗi chỉ số có đơn vị và một câu giải nghĩa. Không vẽ xu hướng hoặc thay đổi 24 giờ khi chỉ có một quan sát. Cách tính điểm mở theo nhu cầu. |
| [CoinGlass](https://www.coinglass.com/) | Bảng thị trường phân kỳ 1 giờ và 24 giờ. Bảng ETF có lựa chọn đơn vị BTC và USD, ngày UTC và thời điểm cập nhật riêng. [Tài liệu ETF](https://docs.coinglass.com/reference/etf-flows-history) mô tả dòng ròng USD theo ngày. | Hiển thị dòng ETF ròng 7 ngày, triệu USD, nhà cung cấp và ngày quan sát. Giá trị 0 vẫn hợp lệ. Không đổi đơn vị bằng giá hiện tại để dựng số liệu lịch sử. |

## Nguyên tắc kiểm chứng

- Giá BTC trực tiếp cần đồng thời có giờ nhận và giờ sự kiện hợp lệ trong 30 giây theo `src/lib/spotStatus.ts`. Giá USD của Edge và giá USDT trực tiếp giữ nguyên đơn vị và nguồn. Dùng thời điểm giá của Edge cho bản định giá. Không gán giờ phản hồi API cho từng chỉ báo.
- `src/features/overview/edgeValuation.ts` chỉ nhận bản ghi có giá dương và thời gian đã qua. Đánh dấu cũ sau 10 phút theo chính sách snapshot của dự án. Bản ghi chỉ phục vụ hiển thị. Không ghi vào kho giá, thay đổi điều kiện quyết định, hệ số hay ngân sách.
- `worker/src/services/marketSnapshot.ts` tính tỷ lệ MVRV từ giá và giá vốn. Chênh lệch phần trăm dùng trực tiếp hai giá trị cùng bản ghi, không dùng MVRV đã làm tròn. Ngày nguồn UTXO chỉ hiển thị khi giá vốn khớp. Khớp giá chưa chứng minh cùng bản phát hành dữ liệu.
- `src/domain/quant/sharedCoreMath.ts` dùng trọng số 25/20/15/15/15/10 cho sáu thành phần. Các biến thợ đào có phần ước tính, thời gian chu kỳ có mốc dự phòng. Điểm là kết quả mô hình, không phải xác suất, tỷ suất sinh lời hay lời hứa đạt đáy.
- ETF theo ngưỡng 72 giờ, giá vốn STH theo ngưỡng 3 ngày và cờ cũ của nguồn. Chọn “Kiểm tra từng nguồn” để xem các điều kiện. Bộ đếm biểu thị số đầu vào chưa xác nhận cho hành động, không đo sức khỏe toàn bộ dịch vụ.

## Xem và kiểm tra

Dùng `npm run build`, `node scripts/check-overview.mjs` và `node scripts/preview-overview.mjs` với dependencies sẵn có. Preview tại [127.0.0.1:4188](http://127.0.0.1:4188/) dựng lại dữ liệu đầu trang từ [snapshot công khai](https://btc.thunderkill016.workers.dev/api/v1/public/snapshot) qua bộ chuyển đổi của frontend Worker. Máy chủ giữ phản hồi trong một phút và bảo toàn giờ nguồn. [Chế độ thiếu dữ liệu](http://127.0.0.1:4188/?empty=1) bỏ cả bản ghi đầu trang lẫn API dự phòng.

Preview giới hạn mạng ở máy cục bộ và endpoint đọc nói trên. Không dùng để đánh giá độ trễ WebSocket, vận hành tài khoản, gửi cảnh báo hoặc hiệu suất mô hình.
