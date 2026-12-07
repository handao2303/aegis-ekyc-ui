# H04 · Open API & Payment Hub – yêu cầu phi chức năng & KPI

| | |
|---|---|
| Mã tài liệu | AEG-OAP-H04 |
| Phiên bản | 0.1 |
| Ngày phát hành | 07/12/2026 |
| Trạng thái | 📝 Bản nháp. Ngưỡng là đề xuất của BA, chờ Tech Lead, InfoSec và Vận hành xác nhận khả thi |
| Phân loại | Nội bộ |
| Tác giả | Han Dao (BA) |
| Người duyệt | Tech Lead · InfoSec · Vận hành thanh toán · Product Owner – chưa duyệt |
| Mục đích và phạm vi | Định nghĩa yêu cầu phi chức năng đo được và từ điển KPI cho Open API và Payment Hub |
| Chuẩn tham chiếu | ISO/IEC 25010:2023 (mô hình chất lượng) · ISO/IEC/IEEE 29148:2018 §9.6 · OWASP API Security Top 10 (2023) · Thông tư 64/2024/TT-NHNN (nhật ký API) |
| Thuật ngữ | [G02 Thuật ngữ và chữ viết tắt](../00-overview/G02-glossary.md) |

## 1. Yêu cầu phi chức năng

| NFR | Đặc tính (ISO/IEC 25010) | Yêu cầu | Cách đo |
|---|---|---|---|
| NFR-OAP-01 | Hiệu năng – thời gian phản hồi | Open API truy vấn: p95 < 800 ms, p99 < 1,5 s tại Gateway, không tính thời gian mạng của TPP | APM, load test 30 phút |
| NFR-OAP-02 | Hiệu năng – thời gian phản hồi | Tạo lệnh (đến trạng thái `AWAITING_SCA`): p95 < 1,5 s | Load test |
| NFR-OAP-03 | Hiệu năng – công suất | 500 request / giây toàn hệ thống, 50 / giây mỗi TPP; lệnh quốc tế 20 lệnh / giây | Load test bậc thang đến 150% |
| NFR-OAP-04 | Tin cậy – sẵn sàng | Open API 99,9% / tháng (trừ bảo trì báo trước 72 giờ); payment-hub 99,95% | Uptime monitor |
| NFR-OAP-05 | Tin cậy – chịu lỗi | Core Banking không phản hồi 3 giây → circuit breaker mở, trả 503 `DOWNSTREAM_UNAVAILABLE`, không treo lệnh | Chaos test |
| NFR-OAP-06 | Tin cậy – không mất lệnh | 0 lệnh mất hoặc gửi hai lần khi một node payment-hub chết giữa chừng; khôi phục từ `payment_events` | Kill pod trong load test |
| NFR-OAP-07 | Bảo mật – xác thực | TLS 1.2+ (ưu tiên 1.3), mTLS bắt buộc, token gắn chứng thư, token sống 5 phút | Pentest, cấu hình Gateway |
| NFR-OAP-08 | Bảo mật – OWASP API Top 10 | Không lỗi mức Cao trở lên, đặc biệt BOLA (truy cập tài khoản ngoài consent) và lỗi xác thực | Pentest độc lập trước go-live |
| NFR-OAP-09 | Truy vết | Log mọi lệnh gọi API (client, consent, endpoint, mã kết quả, độ trễ): online 3 tháng, sao lưu ≥ 1 năm theo TT 64; log thanh toán, thông điệp ISO lưu 5 năm (AML – chờ Compliance) | Kiểm tra cấu hình lưu trữ |
| NFR-OAP-10 | Bảo mật – giới hạn | Rate limit theo TPP (D-OAP-08), trả 429 kèm `Retry-After` | Test vượt ngưỡng |
| NFR-OAP-11 | Khả chuyển, tương thích | Đặc tả OpenAPI 3.1 công khai; thay đổi phá vỡ chỉ ở version mới (`/v2`), báo TPP trước 90 ngày | Review đặc tả |
| NFR-OAP-12 | Đúng chuẩn | 100% pacs.008 qua kiểm tra schema và quy tắc CBPR+ trước khi gửi | Validator trong pipeline |

## 2. KPI

| KPI | Công thức | Mục tiêu | Nguồn dữ liệu |
|---|---|---|---|
| KPI-OAP-01 STP rate quốc tế | Lệnh quốc tế đi thẳng `RECEIVED → SETTLED` không qua REPAIR / ON_HOLD ÷ tổng lệnh quốc tế | ≥ 85% | `payment_events` |
| KPI-OAP-02 Repair rate | Lệnh từng vào REPAIR ÷ tổng lệnh | ≤ 8% | `payment_events` |
| KPI-OAP-03 False positive sanctions | Hit được Compliance giải toả ÷ tổng hit | Theo dõi, mục tiêu giảm 20% sau 6 tháng tinh chỉnh | Hàng đợi screening |
| KPI-OAP-04 Thời gian xử lý hit | Trung vị từ `ON_HOLD_COMPLIANCE` đến quyết định | ≤ 2 giờ làm việc | `payment_events` |
| KPI-OAP-05 Tỷ lệ API thành công | Response 2xx ÷ tổng request (không tính 4xx do TPP) | ≥ 99,5% | `api_access_log` |
| KPI-OAP-06 Consent conversion | Consent `AUTHORISED` ÷ consent tạo ra | Theo dõi theo TPP | `consents` |
| KPI-OAP-07 Tỷ lệ pacs.008 bị RJCT | RJCT ÷ lệnh đã gửi | ≤ 1,5% | `iso_messages` |
| KPI-OAP-08 Lệnh trùng | Lệnh tạo hai lần cho cùng `x-idempotency-key` | 0 | `idempotency_keys` + `payments` |

Ví dụ câu SQL cho KPI-OAP-01:

```sql
SELECT COUNT(*) FILTER (
         WHERE p.status = 'SETTLED'
           AND NOT EXISTS (SELECT 1 FROM payment_events e
                           WHERE e.payment_id = p.payment_id
                             AND e.to_status IN ('REPAIR', 'ON_HOLD_COMPLIANCE'))
       )::numeric / NULLIF(COUNT(*), 0) AS stp_rate
FROM payments p
WHERE p.type = 'INTERNATIONAL'
  AND p.cut_off_date BETWEEN :from AND :to;
```

## Kiểm soát tài liệu

### Tài liệu tham chiếu

Không tham chiếu tài liệu khác trong bộ.

Chuẩn quốc tế: xem trường *Chuẩn tham chiếu* ở đầu trang.

### Lịch sử phiên bản

| Phiên bản | Ngày | Người sửa | Commit | Thay đổi |
|---|---|---|---|---|
| 0.1 | 07/12/2026 | Han Dao | — | Bản đầu: 12 NFR theo ISO/IEC 25010 và OWASP API Top 10, 8 KPI kèm công thức, ví dụ SQL STP rate |

### Phê duyệt

| Vai trò | Người | Ngày | Kết luận |
|---|---|---|---|
| BA (soạn) | Han Dao | 07/12/2026 | Trình duyệt |
| Tech Lead |  |  |  |
| InfoSec |  |  |  |
| Vận hành thanh toán |  |  |  |
| Product Owner |  |  |  |
