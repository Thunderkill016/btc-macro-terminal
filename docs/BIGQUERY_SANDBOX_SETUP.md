# Hướng dẫn bật On-chain T-0 miễn phí (Google BigQuery Sandbox, 0đ, không cần thẻ)

Pipeline này chạy mỗi 2 ngày trên GitHub Actions (`01:00 UTC` = `08:00 VN`, `~25 GiB/lần` × 15 lần ≈ `375 GiB/tháng`, dưới 37% trần 1.024 GiB/tháng), tự tính **STH Realized Price (155 ngày)**, **STH-SOPR (24h)** và **STH Supply in Profit (%)** từ `bigquery-public-data.crypto_bitcoin.transactions` rồi đẩy thẳng vào Cloudflare D1 (`POST /api/admin/ingest-onchain-t0`) để thay thế dữ liệu trễ `T-7` của BGeometrics Free.

## 5 bước kích hoạt (3 phút, không cần thẻ tín dụng)

1. **Tạo Project trên Google Cloud BigQuery Sandbox:**
   - Truy cập https://console.cloud.google.com/bigquery (chọn tài khoản Google thường, **không** cần kích hoạt Billing).
   - Tạo project mới (ví dụ `atoryn-onchain-free`) và ghi lại **Project ID**.
   - Bật **BigQuery API** nếu được hỏi.

2. **Tạo Service Account chỉ có quyền chạy Job:**
   - Vào **IAM & Admin → Service Accounts → Create Service Account**.
   - Đặt tên `atoryn-bq-runner`, gán đúng 1 vai trò: **`BigQuery Job User`** (tuyệt đối không gán Owner/Editor).

3. **Tạo và tải JSON Key:**
   - Mở `atoryn-bq-runner` → tab **Keys → Add Key → Create new key → JSON**.
   - Sao chép toàn bộ nội dung file JSON vừa tải về (và xóa file khỏi máy sau khi lưu secret).

4. **Thêm 3 GitHub Secrets trong repo `btc-macro-terminal`:**
   Vào **Settings → Secrets and variables → Actions → New repository secret**:
   - `GCP_PROJECT_ID` — Project ID ở Bước 1.
   - `GCP_SA_KEY` — toàn bộ nội dung JSON key ở Bước 3.
   - `ATORYN_ADMIN_SECRET` — giá trị `ADMIN_API_SECRET` đang cấu hình trên `btc-macro-edge-worker`.

5. **Chạy thử `dry_run = true` trước khi chạy thật:**
   - Vào tab **Actions → BigQuery On-chain T-0 Sync → Run workflow**.
   - Tích chọn **`dry_run = true`** để xem chính xác dung lượng dự kiến (`estimatedTotalGiB`, trần miễn phí **1.024 GiB/tháng**; script đã khóa cứng tối đa **40 GiB/query** và luôn lọc phân vùng `block_timestamp_month >=` trên bảng `crypto_bitcoin.transactions`).
   - Nếu dung lượng hợp lý, chạy lại với **`dry_run = false`**. Worker sẽ tự động nhận dữ liệu mới và chuyển `freshnessBreakdown.sthStatus` từ `T-7_FREE_TIER` → **`T-0_BIGQUERY_LIVE`**.

## Cơ chế an toàn (Fail-Closed)
- Nếu bản ghi BigQuery trong D1 quá **72 giờ** (chu kỳ 48 giờ + đệm 24 giờ) không được cập nhật (lỗi mạng hoặc tạm dừng job), hệ thống tự động quay về fallback cũ và gắn lại cờ `stale` — tuyệt đối không bịa số.
- Nếu chưa thiết lập `GCP_PROJECT_ID` / `GCP_SA_KEY`, workflow tự bỏ qua sạch (`exit 0`) và không làm đỏ CI.
