# Atoryn · Vận hành bản tin

Ngày 02/01/2027, giờ Việt Nam. Không lưu token, ID người nhận hay nội dung tin nhắn cá nhân vào tài liệu này.

## Luồng dữ liệu

ThunderFeed thu thập theo lịch cũ, xếp hạng rủi ro và đối chiếu nguồn. Bản tin ngắn và luồng tin theo chủ đề dùng chung hàm marketRisk. Hai API còn có phạm vi, giới hạn và bộ lọc riêng. Mã chính sách ở lib/marketRisk.ts của ThunderFeed và worker/src/services/marketRisk.ts của Edge phải giống nhau. Kiểm tra bằng Get-FileHash trước khi phát hành.

Mỗi lần cron ThunderFeed chỉ gửi tối đa một gói chứa tối đa năm sự kiện rủi ro đủ nguồn trong 15 phút gần nhất. Queue atoryn-events chuyển cho Edge. Sau ba lần thử lại cách nhau 90 giây, xem atoryn-events-dlq. Đối chiếu mã sự kiện với trạng thái D1 trước khi phát lại để tránh báo tin cũ. Lịch Edge ở các phút 12, 27, 42, 57 tiếp tục lấy tin RSS và bản tin ThunderFeed. Các sự kiện đủ nguồn trong 24 giờ được lưu vào news_archive_v1. Dữ liệu lưu hai ngày. Nhật ký news_delivery_v1 lưu bảy ngày, phân biệt đích nhận. Không chia sẻ bảng này công khai.

BTC Terminal chuyển tiếp API sang Edge. Audit ưu tiên nguồn Edge, dự phòng bằng ThunderFeed. Reader vẫn chỉ nhận kết nối nội bộ. Đường dẫn /api/wire-health ở Audit kiểm tra kết nối và sự hiện diện cấu hình Reader, không đăng nhập Telegram. Bot vẫn tôn trọng lựa chọn cá nhân và giờ yên lặng. Các phân tích giá theo mốc là thay đổi từ lần quan sát BTC đầu tiên, không suy diễn quan hệ nhân quả.

## Kiểm tra

- So sánh ID, thời gian và tiêu đề của /api/news trên btc và btc-macro-edge-worker. Kiểm tra /api/v1/news-status và /market-wire trên btc. Nếu bản tin cũ hơn 25 phút, kiểm tra lịch Edge, log ThunderFeed và D1 trước khi can thiệp.
- Đối chiếu /api/v1/brief?limit=30 và /api/v1/news?limit=35 trên ThunderFeed theo id. Edge thêm tiền tố tf- cho sự kiện từ ThunderFeed.
- Kiểm tra kết quả gửi bằng truy vấn tổng hợp SELECT status, COUNT(*) FROM news_delivery_v1 GROUP BY status. Trạng thái sent ghi nhận API trả về thành công, không chứng minh người dùng đã đọc. Nếu yêu cầu mất phản hồi sau khi Telegram đã nhận thì vẫn có khả năng trùng.
- Theo dõi kích thước hàng đợi, số lần thử lại, D1 rows read/written và CPU trong Cloudflare. Các thay đổi không bổ sung cron hay yêu cầu AI từng sự kiện. Chi phí còn phụ thuộc lưu lượng, dịch và mức dùng chung tài khoản.

## Quay lại khi có sự cố

Kiểm tra lịch sử Deployments trước khi dùng phiên bản dưới đây. Nếu có bản phát hành mới của nhóm, đối chiếu thay đổi trước. Dừng producer bằng cách quay lại ThunderFeed trước, kiểm tra hàng đợi rồi mới quay lại consumer. Giữ bảng D1 và hàng đợi cho đến khi đối soát xong. Kiểm tra lại cron và binding sau khi quay lại. Cấu hình thông báo người dùng lưu trong D1 độc lập với phiên bản Worker.

| Worker | Phiên bản trước thay đổi |
| --- | --- |
| thunderfeed | a40602f5-f9b0-4116-872b-99c13c0f0e9c |
| btc | 56b63c24-9709-4c2c-bae7-abc240e468f5 |
| atoryn-audit | 5c935249-8144-4249-924b-4ebace0e702d |
| atoryn-radar-reader | 64677c6d-0aaa-4888-b47d-8ae05f40ed2a |
| btc-macro-edge-worker | ee5ff2cf-ee28-4cd1-91c2-54472788e0fc |
