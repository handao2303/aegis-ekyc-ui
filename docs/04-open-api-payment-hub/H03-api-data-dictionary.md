# H03 · Open API & Payment Hub – đặc tả API, ánh xạ ISO 20022 và từ điển dữ liệu (thiết kế đề xuất)

| | |
|---|---|
| Mã tài liệu | AEG-OAP-H03 |
| Phiên bản | 0.1 |
| Ngày phát hành | 07/12/2026 |
| Trạng thái | 📝 Thiết kế đề xuất, chưa có mã nguồn. Danh mục API chờ đối chiếu Phụ lục 01 TT 64 (REQ-OAP-12) |
| Phân loại | Nội bộ |
| Tác giả | Han Dao (BA) |
| Người duyệt | Tech Lead · InfoSec · Thanh toán quốc tế · Data Owner – chưa duyệt |
| Mục đích và phạm vi | Đặc tả Open API, OAuth2 scope, mã lỗi, ánh xạ trường pacs.008 / pacs.002, event Kafka và bảng dữ liệu của open-api-service, payment-hub |
| Chuẩn tham chiếu | OpenAPI 3.1 · RFC 9110 (HTTP) · RFC 9457 (Problem Details) · RFC 6749, 7636, 8705 (OAuth 2.0, PKCE, mTLS) · ISO 20022 pacs.008.001.08, pacs.002.001.10 (CBPR+) · ISO 4217 · ISO 9362 (BIC) · ISO 13616 (IBAN) · BABOK v3 §10.15 (Data Dictionary) |
| Thuật ngữ | [G02 Thuật ngữ và chữ viết tắt](../00-overview/G02-glossary.md) |

## 1. Quy ước chung

| Mục | Quy ước |
|---|---|
| Base URL | `https://openapi.aegis.example/v1` (production) · `https://sandbox.openapi.aegis.example/v1` |
| Bảo mật | TLS 1.2+ với mTLS cho mọi API trừ nhóm công khai; `Authorization: Bearer <access_token>` gắn chứng thư (RFC 8705) |
| Header bắt buộc | `x-request-id` (UUID, để truy vết) · `x-idempotency-key` (UUID, bắt buộc với POST tạo lệnh) · `x-customer-ip` (khi khách đang thao tác) |
| Số tiền | Chuỗi thập phân + mã tiền tệ ISO 4217, ví dụ `{"amount": "1500.00", "currency": "USD"}` – không dùng số thực (giống [R05](../02-reconciliation/R05-api-data-dictionary.md)) |
| Thời gian | ISO 8601 có múi giờ, lưu UTC; ngày làm việc tính theo giờ Việt Nam |
| Lỗi | RFC 9457 Problem Details: `type`, `title`, `status`, `code`, `detail`, `instance` |
| Phân trang | `?page[size]=50&page[cursor]=…` – cursor, không dùng offset |

## 2. Danh mục API

### 2.1 Nhóm công khai (không cần consent)

| Phương thức | Đường dẫn | Mô tả | Scope |
|---|---|---|---|
| GET | `/fx-rates?currency=USD` | Tỷ giá niêm yết | `public:read` (client credentials) |
| GET | `/interest-rates?product=saving` | Lãi suất niêm yết | `public:read` |
| GET | `/branches`, `/atms` | Mạng lưới chi nhánh, ATM | `public:read` |

### 2.2 Nhóm truy vấn tài khoản (cần consent)

| Phương thức | Đường dẫn | Mô tả | Scope |
|---|---|---|---|
| POST | `/consents/account-access` | TPP tạo yêu cầu consent | `consents:write` |
| GET | `/consents/{consentId}` | Xem trạng thái consent | `consents:read` |
| DELETE | `/consents/{consentId}` | TPP thu hồi consent | `consents:write` |
| GET | `/accounts` | Danh sách tài khoản trong consent | `accounts:read` |
| GET | `/accounts/{accountId}/balances` | Số dư | `accounts:read` |
| GET | `/accounts/{accountId}/transactions?from=&to=` | Lịch sử giao dịch, tối đa 90 ngày một lần gọi | `accounts:read` |

### 2.3 Nhóm khởi tạo thanh toán (cần consent một lần + SCA)

| Phương thức | Đường dẫn | Mô tả | Scope |
|---|---|---|---|
| POST | `/payments/domestic` | Chuyển tiền nội địa NAPAS 247 | `payments:write` |
| POST | `/payments/international/quotes` | Báo giá tỷ giá, phí (giữ 60 giây) | `payments:write` |
| POST | `/payments/international` | Chuyển tiền quốc tế (pacs.008) | `payments:write` |
| GET | `/payments/{paymentId}` | Trạng thái lệnh, kèm `uetr` | `payments:read` |

Ví dụ tạo lệnh quốc tế:

```http
POST /v1/payments/international
Authorization: Bearer eyJ...
x-idempotency-key: 6f1c2a7e-0d5b-4f61-9a1e-3c2b8d7e9f10
x-request-id: 1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed
Content-Type: application/json

{
  "quoteId": "Q-20261207-00042",
  "debtorAccount": { "id": "0011004455667" },
  "creditor": {
    "name": "ACME TRADING PTE LTD",
    "postalAddress": { "streetName": "Robinson Road", "buildingNumber": "71", "postCode": "068895", "townName": "Singapore", "country": "SG" }
  },
  "creditorAccount": { "id": "1234567890" },
  "creditorAgent": { "bic": "DBSSSGSGXXX" },
  "instructedAmount": { "amount": "1500.00", "currency": "USD" },
  "chargeBearer": "SHAR",
  "purposeCode": "GDDS",
  "remittanceInformation": "INVOICE 2026-118"
}
```

Phản hồi `201 Created`: `{"paymentId": "PAY-…", "status": "AWAITING_SCA", "endToEndId": "AEG2612070000042", "uetr": "e3b5f1a2-…"}`.

### 2.4 Mã lỗi

| HTTP | `code` | Khi nào |
|---|---|---|
| 400 | `INVALID_BIC` · `INVALID_IBAN` · `INVALID_CURRENCY` · `MISSING_STRUCTURED_ADDRESS` | Dữ liệu sai định dạng hoặc thiếu theo CBPR+ |
| 401 | `MTLS_REQUIRED` · `TOKEN_EXPIRED` · `TOKEN_BINDING_MISMATCH` | Lỗi xác thực TPP |
| 403 | `INSUFFICIENT_SCOPE` · `CONSENT_REVOKED` · `ACCOUNT_NOT_IN_CONSENT` · `TPP_SUSPENDED` | Không có quyền |
| 409 | `IDEMPOTENCY_KEY_REUSED` | Cùng key nhưng nội dung khác lần đầu |
| 422 | `QUOTE_EXPIRED` · `AFTER_CUT_OFF` · `INSUFFICIENT_FUNDS` | Đúng định dạng nhưng vi phạm quy tắc nghiệp vụ |
| 429 | `RATE_LIMITED` | Vượt hạn mức gọi API (D-OAP-08) |
| 503 | `DOWNSTREAM_UNAVAILABLE` | Core Banking / Swift không phản hồi, circuit breaker mở |

## 3. OAuth 2.0

| Mục | Thiết kế |
|---|---|
| Grant type | `client_credentials` cho nhóm công khai · `authorization_code` + PKCE (S256) cho nhóm có consent · `refresh_token` |
| Xác thực TPP tại token endpoint | `tls_client_auth` (mTLS, RFC 8705) – không dùng client secret |
| Token | JWT ký RS256 / PS256, sống 5 phút, có `cnf.x5t#S256` (dấu vân tay chứng thư) |
| Scope | `public:read` · `consents:read` · `consents:write` · `accounts:read` · `payments:write` · `payments:read` |
| Thu hồi | RFC 7009 token revocation; consent bị thu hồi thì introspection trả `active: false` |

## 4. Ánh xạ ISO 20022

### 4.1 API → pacs.008 (FI to FI Customer Credit Transfer)

| Trường API | Phần tử pacs.008 | Ghi chú |
|---|---|---|
| (sinh tự động) | `GrpHdr/MsgId` | Duy nhất mỗi thông điệp |
| (sinh tự động) | `GrpHdr/CreDtTm`, `GrpHdr/NbOfTxs` = 1 | CBPR+ một giao dịch mỗi thông điệp |
| `paymentId` | `CdtTrfTxInf/PmtId/InstrId` | Mã nội bộ |
| `endToEndId` | `CdtTrfTxInf/PmtId/EndToEndId` | Đi suốt chuỗi, dùng để đối soát |
| `uetr` | `CdtTrfTxInf/PmtId/UETR` | UUID v4, theo dõi Swift gpi |
| số tiền sau quy đổi | `CdtTrfTxInf/IntrBkSttlmAmt @Ccy` | Số tiền thanh toán liên ngân hàng |
| `instructedAmount` | `CdtTrfTxInf/InstdAmt @Ccy` | Số tiền khách ra lệnh |
| tỷ giá báo giá | `CdtTrfTxInf/XchgRate` | Khi khác loại tiền |
| `chargeBearer` | `CdtTrfTxInf/ChrgBr` | `DEBT` / `CRED` / `SHAR` (tương đương OUR / BEN / SHA của MT103) |
| tên, địa chỉ khách (Core Banking) | `Dbtr/Nm`, `Dbtr/PstlAdr` | Địa chỉ có cấu trúc (D-OAP-06), FATF R.16 |
| `debtorAccount.id` | `DbtrAcct/Id/Othr/Id` | |
| BIC của Aegis | `DbtrAgt/FinInstnId/BICFI`, `InstgAgt` | |
| `creditorAgent.bic` | `CdtrAgt/FinInstnId/BICFI` | Kiểm định dạng ISO 9362 |
| `creditor.name`, `creditor.postalAddress` | `Cdtr/Nm`, `Cdtr/PstlAdr/(StrtNm, BldgNb, PstCd, TwnNm, Ctry)` | Thiếu `TwnNm` hoặc `Ctry` → REPAIR |
| `creditorAccount.id` / IBAN | `CdtrAcct/Id/IBAN` hoặc `Othr/Id` | Kiểm checksum IBAN (ISO 13616) |
| `purposeCode` | `Purp/Cd` | Danh mục mục đích chờ Pháp chế (D-OAP-07) |
| `remittanceInformation` | `RmtInf/Ustrd` | ≤ 140 ký tự |

### 4.2 pacs.002 (trạng thái) → trạng thái lệnh

| `TxSts` | Nghĩa | Trạng thái Aegis | Hành động |
|---|---|---|---|
| `ACSP` | Đã chấp nhận, đang xử lý | `SENT` | Giữ hold |
| `ACSC` | Đã thanh toán xong | `SETTLED` | Hạch toán, báo khách |
| `PDNG` | Đang chờ | `SENT` | Không đổi |
| `RJCT` | Bị từ chối | `REJECTED` | Nhả hold, báo khách lý do theo bảng dưới |

| Mã lý do (`StsRsnInf/Rsn/Cd`) | Nghĩa | Thông báo cho khách |
|---|---|---|
| `AC01` | Số tài khoản không đúng | Số tài khoản người nhận không đúng |
| `AC04` | Tài khoản đã đóng | Tài khoản người nhận đã đóng |
| `AM04` | Không đủ tiền (ở ngân hàng trung gian) | Lệnh không thực hiện được, vui lòng liên hệ ngân hàng |
| `BE01` | Tên không khớp chủ tài khoản | Tên người nhận không khớp |
| `RR04` | Lý do pháp lý | Lệnh bị từ chối vì lý do tuân thủ |

## 5. Event (Kafka)

| Topic | Event | Trường chính | Bên nhận |
|---|---|---|---|
| `oapi.consent` | `consent.authorised`, `consent.revoked`, `consent.expired` | `messageId`, `consentId`, `clientId`, `customerId`, `scopes`, `time` | notification, audit |
| `oapi.tpp` | `tpp.suspended`, `tpp.terminated` | `messageId`, `clientId`, `reason` | Authorization Server |
| `pay.payment` | `pay.payment.status-changed` | `messageId`, `paymentId`, `endToEndId`, `uetr`, `status`, `amount`, `currency`, `time` | reconciliation-service, notification |

Mọi bên nhận chống trùng theo `messageId` (at-least-once delivery), giống quy ước Module 2 (TC-REC-B09).

## 6. Từ điển dữ liệu

| Bảng | Trường chính | Phân loại | Ghi chú |
|---|---|---|---|
| `tpp_clients` | `client_id` (PK), `legal_name`, `tpp_type` (BANK / PAYMENT_INTERMEDIARY), `status`, `cert_thumbprint`, `scopes[]`, `rate_limit`, `contract_ref` | Nội bộ | Trạng thái theo H01 §5 |
| `consents` | `consent_id` (PK), `client_id` (FK), `customer_id`, `type` (ACCOUNT_ACCESS / PAYMENT), `scopes[]`, `account_ids[]`, `status`, `expires_at`, `authorised_at`, `revoked_at`, `revoked_by` | Dữ liệu cá nhân | Lưu 5 năm sau khi hết hiệu lực (đề xuất, chờ DPO) |
| `payments` | `payment_id` (PK), `client_id`, `consent_id`, `type` (DOMESTIC / INTERNATIONAL), `end_to_end_id` (unique), `uetr` (unique), `amount`, `currency`, `status`, `charge_bearer`, `purpose_code`, `cut_off_date`, `version` | Dữ liệu cá nhân + tài chính | `version` cho optimistic locking khi Maker và hệ thống cùng cập nhật |
| `payment_events` | `event_id` (PK), `payment_id` (FK), `from_status`, `to_status`, `actor`, `reason`, `time` | Audit | Append-only |
| `idempotency_keys` | (`client_id`, `idem_key`) (PK), `request_hash`, `payment_id`, `response`, `created_at` | Nội bộ | Hết hạn sau 24 giờ (RULE-OAP-02) |
| `iso_messages` | `msg_id` (PK), `payment_id`, `type` (pacs.008 / pacs.002 / camt.054), `direction`, `xml`, `received_at` | Tài chính | Lưu nguyên văn để đối soát, tranh chấp |
| `api_access_log` | `request_id`, `client_id`, `consent_id`, `endpoint`, `status_code`, `latency_ms`, `time` | Nội bộ | Online 3 tháng, lưu trữ ≥ 1 năm (TT 64, NFR-OAP-09) |

## Kiểm soát tài liệu

### Tài liệu tham chiếu

| Mã | Tài liệu |
|---|---|
| R05 | [R05 · Đối soát – đặc tả API và từ điển dữ liệu (thiết kế đề xuất)](../02-reconciliation/R05-api-data-dictionary.md) |

Chuẩn quốc tế: xem trường *Chuẩn tham chiếu* ở đầu trang.

### Lịch sử phiên bản

| Phiên bản | Ngày | Người sửa | Commit | Thay đổi |
|---|---|---|---|---|
| 0.1 | 07/12/2026 | Han Dao | — | Bản đầu: quy ước, 14 endpoint trong 3 nhóm, mã lỗi RFC 9457, OAuth 2.0 + mTLS, ánh xạ pacs.008 / pacs.002, 3 topic Kafka, 7 bảng dữ liệu |

### Phê duyệt

| Vai trò | Người | Ngày | Kết luận |
|---|---|---|---|
| BA (soạn) | Han Dao | 07/12/2026 | Trình duyệt |
| Tech Lead |  |  |  |
| InfoSec |  |  |  |
| Thanh toán quốc tế |  |  |  |
| Data Owner |  |  |  |
