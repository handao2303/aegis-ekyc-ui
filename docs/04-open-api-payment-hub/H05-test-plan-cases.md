# H05 · Open API & Payment Hub – kế hoạch kiểm thử, test case, SIT và UAT

| | |
|---|---|
| Mã tài liệu | AEG-OAP-H05 |
| Phiên bản | 0.1 |
| Ngày phát hành | 07/12/2026 |
| Trạng thái | 📝 Bản nháp. Chưa chạy: chưa có mã nguồn và môi trường test Swift / NAPAS |
| Phân loại | Nội bộ |
| Tác giả | Han Dao (BA) |
| Người duyệt | QA Lead · Tech Lead · Thanh toán quốc tế · Compliance – chưa duyệt |
| Mục đích và phạm vi | Lập kế hoạch kiểm thử, test case chức năng, bảo mật, SIT với hạ tầng thanh toán và bộ kịch bản UAT cho Module 4 |
| Chuẩn tham chiếu | ISO/IEC/IEEE 29119-3:2021 (tài liệu kiểm thử) · OWASP API Security Testing · Swift CBPR+ test cases · Gherkin |
| Thuật ngữ | [G02 Thuật ngữ và chữ viết tắt](../00-overview/G02-glossary.md) |

## 1. Kế hoạch kiểm thử

| Mục | Nội dung |
|---|---|
| Phạm vi | Open API (công khai, account info, payment initiation), OAuth2 + mTLS, consent, payment-hub (validate, screening, repair, pacs.008 / pacs.002), event Kafka |
| Ngoài phạm vi | Inbound pacs.008, camt.056 (giai đoạn 2), hiệu năng Core Banking |
| Mức kiểm thử | Unit (dev) → API / component (QA) → SIT với sandbox NAPAS, Swift test → bảo mật (pentest độc lập) → hiệu năng → UAT |
| Môi trường | `sandbox.openapi` cho TPP thử; SIT nối Swift test environment và NAPAS UAT; dữ liệu giả, không dùng dữ liệu khách thật |
| Tiêu chí vào SIT | 100% TC-OAP mức Must đạt; không lỗi Nghiêm trọng mở; validator CBPR+ chạy trong pipeline |
| Tiêu chí ra UAT | 100% UAT-OAP đạt; pentest không còn lỗi Cao; NFR-OAP-01 → 06 đạt; biên bản ký bởi PO, Thanh toán quốc tế, Compliance |

## 2. Test case

| TC | Nhóm | Kịch bản | Kết quả mong đợi | Truy vết |
|---|---|---|---|---|
| TC-OAP-01 | Công khai | Gọi `/fx-rates` bằng token client credentials | 200, đủ loại tiền niêm yết, có thời điểm cập nhật | BR-OAP-01 |
| TC-OAP-02 | Bảo mật | Gọi `/accounts` không kèm chứng thư mTLS | 401 `MTLS_REQUIRED` | REQ-OAP-01 |
| TC-OAP-03 | Bảo mật | Token cấp cho chứng thư A, gọi bằng chứng thư B | 401 `TOKEN_BINDING_MISMATCH` | REQ-OAP-02 |
| TC-OAP-04 | Bảo mật | Token hết hạn 5 phút | 401 `TOKEN_EXPIRED` | RULE-OAP-01 |
| TC-OAP-05 | Bảo mật (BOLA) | Consent gồm TK 001, gọi `/accounts/002/balances` | 403 `ACCOUNT_NOT_IN_CONSENT` | REQ-OAP-04 |
| TC-OAP-06 | Consent | Khách chưa eKYC thành công cố cấp consent | Trang authorize báo không đủ điều kiện, consent `REJECTED` | RULE-OAP-09 |
| TC-OAP-07 | Idempotency | Gửi `/payments/domestic` hai lần cùng key, cùng nội dung | Lần 2 trả 201 cùng `paymentId`; chỉ 1 lệnh trong DB | REQ-OAP-05 |
| TC-OAP-08 | Idempotency | Cùng key, khác số tiền | 409 `IDEMPOTENCY_KEY_REUSED` | RULE-OAP-02 |
| TC-OAP-09 | Nội địa | Core Banking không hold được (thiếu tiền) | 422 `INSUFFICIENT_FUNDS`, không gửi NAPAS | RULE-OAP-03 |
| TC-OAP-10 | Validate | BIC `DBSSSG` (thiếu ký tự) | 400 `INVALID_BIC` | REQ-OAP-06 |
| TC-OAP-11 | Validate | IBAN sai checksum | 400 `INVALID_IBAN` | REQ-OAP-06 |
| TC-OAP-12 | Báo giá | Xác nhận sau khi báo giá quá 60 giây | 422 `QUOTE_EXPIRED` | REQ-OAP-07 |
| TC-OAP-13 | Cut-off | Lệnh USD lúc 15:45 | Báo ngày giá trị là ngày làm việc kế tiếp trước SCA | RULE-OAP-04 |
| TC-OAP-14 | pacs.002 | Nhận ACSC | `SETTLED`, hạch toán, khách nhận thông báo kèm UETR | REQ-OAP-09 |
| TC-OAP-15 | pacs.002 | Nhận RJCT mã AC01 | `REJECTED`, nhả hold, thông báo "Số tài khoản người nhận không đúng" | REQ-OAP-09 |
| TC-OAP-16 | ISO 20022 | Lệnh người nhận thiếu `TwnNm` | Chuyển `REPAIR`, không gửi Swift | REQ-OAP-08, D-OAP-06 |
| TC-OAP-17 | TPP | TPP loại khác ngân hàng / trung gian thanh toán xin scope `payments:write` | Admin console không cho gán scope | RULE-OAP-06 |
| TC-OAP-18 | TPP | Đình chỉ TPP đang có token | Mọi API của TPP trả 403 `TPP_SUSPENDED` trong ≤ 5 giây; consent `REVOKED` | RULE-OAP-07 |
| TC-OAP-19 | Consent | Khách thu hồi consent trong app | API dùng consent trả 403 `CONSENT_REVOKED` trong ≤ 5 giây | REQ-OAP-03 |
| TC-OAP-20 | Sanctions | Người nhận trùng danh sách cấm vận | `ON_HOLD_COMPLIANCE`, chưa hold tiền, chưa gửi | BR-OAP-07 |
| TC-OAP-21 | Sanctions | Compliance giải toả với lý do 10 ký tự | Không cho lưu, yêu cầu ≥ 20 ký tự | RULE-OAP-10 |
| TC-OAP-22 | Repair | Maker sửa lệnh rồi tự bấm Duyệt | 403, lệnh vẫn chờ Checker | RULE-OAP-05 |
| TC-OAP-23 | Event | Lệnh `SENT → SETTLED`, broker gửi trùng event | reconciliation-service ghi nhận 1 lần (chống trùng `messageId`) | REQ-OAP-11 |

## 3. SIT

| SIT | Giao diện | Kịch bản | Kết quả mong đợi |
|---|---|---|---|
| SIT-OAP-01 | Gateway ↔ Authorization Server | Luồng authorization code + PKCE đầy đủ với TPP sandbox | Nhận token gắn chứng thư, gọi API thành công |
| SIT-OAP-02 | payment-hub ↔ ESB ↔ Core Banking | Hold, hạch toán, nhả hold | Số dư khả dụng thay đổi đúng ở từng bước |
| SIT-OAP-03 | payment-hub → Swift test | Gửi pacs.008 hợp lệ | Swift chấp nhận, không NAK |
| SIT-OAP-04 | Swift test → payment-hub | Nhận pacs.002 ACSC / RJCT | Trạng thái và hold đúng như TC-OAP-14, 15 |
| SIT-OAP-05 | payment-hub ↔ NAPAS UAT | Chuyển tiền nội địa và phản hồi | Thành công / từ chối đúng mã |
| SIT-OAP-06 | Kafka → reconciliation-service | Event `pay.payment.status-changed` + camt.054 | Reconciliation khớp lệnh theo `endToEndId` |

## 4. UAT

| UAT | Vai trò | Kịch bản (Given / When / Then) | Truy vết |
|---|---|---|---|
| UAT-OAP-01 | Khách hàng | Given khách đã eKYC, When liên kết tài khoản với app TPP và đồng ý xem số dư 90 ngày, Then TPP thấy số dư; khách thu hồi trong app ngân hàng thì TPP mất quyền ngay | BR-OAP-02, 06 |
| UAT-OAP-02 | Khách hàng | Given consent thanh toán, When khách chuyển 2 triệu VND nội địa từ app TPP, Then tiền đến người nhận, khách nhận thông báo | BR-OAP-03 |
| UAT-OAP-03 | Khách hàng | Given khách có USD, When chuyển 1.500 USD sang Singapore phí SHAR, Then thấy báo giá, xác nhận SCA, theo dõi được trạng thái bằng UETR đến khi SETTLED | BR-OAP-04, 09 |
| UAT-OAP-04 | Vận hành | Given pacs.002 RJCT, When kiểm tra lệnh, Then tiền đã nhả lại cho khách và có lý do rõ ràng | BR-OAP-04 |
| UAT-OAP-05 | Vận hành + Compliance | Given lệnh có hit sanctions và lệnh thiếu địa chỉ, When Compliance giải toả và Maker sửa, Checker duyệt, Then cả hai lệnh đi tiếp, audit log đủ người, thời điểm, lý do | BR-OAP-07, 08 |
| UAT-OAP-06 | Quản trị Open API | Given TPP mới đã ký hợp đồng, When cấp quyền rồi đình chỉ, Then TPP gọi được sandbox, sau khi đình chỉ mọi token bị thu hồi | BR-OAP-05 |

## Kiểm soát tài liệu

### Tài liệu tham chiếu

Không tham chiếu tài liệu khác trong bộ.

Chuẩn quốc tế: xem trường *Chuẩn tham chiếu* ở đầu trang.

### Lịch sử phiên bản

| Phiên bản | Ngày | Người sửa | Commit | Thay đổi |
|---|---|---|---|---|
| 0.1 | 07/12/2026 | Han Dao | — | Bản đầu: kế hoạch kiểm thử, 23 test case (chức năng, bảo mật, idempotency, ISO 20022), 6 kịch bản SIT, 6 kịch bản UAT |

### Phê duyệt

| Vai trò | Người | Ngày | Kết luận |
|---|---|---|---|
| BA (soạn) | Han Dao | 07/12/2026 | Trình duyệt |
| QA Lead |  |  |  |
| Tech Lead |  |  |  |
| Thanh toán quốc tế |  |  |  |
| Compliance |  |  |  |
