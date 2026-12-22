# Quy tắc kiểm định trạng thái thị trường và phái sinh

Chốt thiết kế trước khi tính kết quả E, ngày 22/12/2026. Các kết quả BTC đến 20/12/2026 đã được xem khi phát triển C và D. Đây là đánh giá hồi cứu theo thời gian, không còn tập độc lập mới.

## Dữ liệu và nhãn

- Mục tiêu là xác suất giá BTC/USD cuối ngày UTC t+H lớn hơn cuối ngày t, H bằng 30, 90, 180. Nguồn Coin Metrics PriceUSD như [thử nghiệm D](liquidity-replay.md). Dùng dự báo C và D đã lưu, xác minh dấu kiểm tra, ngày đáo hạn và số mẫu cũ. Chỉ học từ nhãn i+H < t. Không đổi ngày đích khi thiếu dữ liệu.
- Trạng thái tại giá đóng cửa t dùng chính xác 200 ngày liên tiếp đến t. Tăng nếu giá cao hơn MA200 ngày và cao hơn 90 ngày trước. Giảm nếu cả hai thấp hơn. Còn lại là tín hiệu trái chiều hoặc bằng nhau. Gắn thêm biến động cao hơn hay không bằng RV30 > RV90 của cùng chuỗi lợi suất log. Sáu trạng thái mô tả quá khứ, không gán nhãn hành vi mua bán.
- Phái sinh dùng ngày u = t−2 UTC, thử thêm t−1 và t−8 trên ngày chung. Bốn điều kiện gồm tổng 168 giá trị funding giờ Deribit BTC-PERPETUAL trong 7 ngày kết thúc hết u dương, DVOL BTC đóng ngày u lớn hơn RV30 quy năm cùng ngày, chênh giá futures quý Deribit dương và OI một phía Bybit BTCUSD inverse tăng so với 7 ngày trước. Bằng 0 thuộc nhóm không dương. Không dùng dữ liệu điền sẵn, không trộn hai sàn để tính chênh giá.
- Chọn futures quý gần nhất còn ít nhất 30 ngày đến đáo hạn tại cuối u. Xác minh ngày niêm yết và đáo hạn, dùng giá đóng nến 23:00–00:00 UTC có khối lượng, so với chỉ số Deribit lúc 00:00 kết thúc u. Chênh giá quy năm đơn giản theo thời gian còn lại. Giá khớp cuối giờ và chỉ số có thể lệch thời điểm. Không xem đây là giá giao dịch chắc chắn.

## Các mô hình so sánh

Tận dụng lịch sử giá từ 2013 như các lượt trước. Cần 365 nhãn có đủ cả bốn biến phái sinh trước khi chấm E. Những ngày thiếu biến phái sinh không được tính cho E hoặc đưa vào mẫu so sánh chính của bất kỳ mô hình nào. Không thay đổi C, D hoặc dùng xác suất mặc định của ứng dụng.

- Mốc cố định 50% có Brier 0,25. Mốc U tính tần suất tăng chung của các ngày có trạng thái hợp lệ, làm trơn bằng (số tăng + H) / (số ngày + 2H).
- R nhận diện trạng thái. Học tần suất tăng trong trạng thái hiện tại, kéo về U với trọng số 6H ngày giả định. Công thức là (số tăng + 6H × U) / (số ngày + 6H). Mức co là giả định trước kiểm định để hạn chế phản ứng quá mức trước nhãn chồng lấn, không phải ước tính số mẫu độc lập.
- S kiểm soát giai đoạn dữ liệu. Chỉ tính những ngày có đủ phái sinh trong trạng thái hiện tại, dùng cùng công thức kéo về R. E tách tiếp theo từng điều kiện phái sinh đúng hoặc sai trong trạng thái đó. Mỗi nhánh cũng kéo về R với 6H. Xác suất E là trung bình đều của bốn nhánh. Không chọn trọng số theo kết quả.
- Báo Brier, BSS so với 50%, chênh lệch từng cặp cùng ngày, khoảng 95% lấy mẫu lại theo khối H ngày, số kỳ rời. Không báo khoảng dưới 10 kỳ rời. So sánh C, D, U, R, S, E và 50% trên cùng tập dự báo. Kiểm tra từng trạng thái, năm, thay từng nhánh bằng S và độ trễ. Không suy ra hiệu chuẩn, khả năng giao dịch hay lợi nhuận.
