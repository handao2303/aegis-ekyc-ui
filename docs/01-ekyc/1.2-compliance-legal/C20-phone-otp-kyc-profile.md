# C20 · Xác minh số điện thoại (OTP) và thông tin KYC bổ sung

| | |
|---|---|
| Mã tài liệu | AEG-EKYC-C20 |
| Phiên bản | 0.2 |
| Ngày phát hành | 11/12/2026 |
| Trạng thái | 🔧 Có backend + UI + test tự động · chờ Compliance, Pháp chế duyệt |
| Phân loại | Nội bộ |
| Tác giả | Han Dao (BA) |
| Người duyệt | Compliance · Pháp chế – chưa duyệt |
| Mục đích và phạm vi | Bước xác minh quyền sở hữu số điện thoại và bước thu thập thông tin nhận biết khách hàng ngoài giấy tờ (nghề nghiệp, mục đích, thu nhập, FATCA, chủ sở hữu hưởng lợi) |
| Chuẩn tham chiếu | ISO/IEC/IEEE 29148 · IIBA BABOK v3 · WCAG 2.2 (SC 1.3.5, 3.3.1, 3.3.8) |
| Thuật ngữ | [G02 Thuật ngữ và chữ viết tắt](../../00-overview/G02-glossary.md) |
| Jira | [SCRUM-106](https://baohandao2303.atlassian.net/browse/SCRUM-106) (§2 OTP) · [SCRUM-107](https://baohandao2303.atlassian.net/browse/SCRUM-107) (§3 KYC bổ sung) · Epic [SCRUM-69](https://baohandao2303.atlassian.net/browse/SCRUM-69) |
| Mã nguồn | [`service.ts`](../../../server/src/service.ts) (`sendOtp`, `verifyOtp`, `submitProfile`) · [`shared.ts`](../../../server/src/shared.ts) · test [`cbs.test.ts`](../../../server/test/cbs.test.ts) |
| UI | eKYC-01b Xác minh số điện thoại · eKYC-05b Thông tin bổ sung KYC |

## 1. Vị trí trong luồng

```mermaid
flowchart LR
    A["eKYC-01 Đồng ý"] --> B["eKYC-01b OTP"] --> C["eKYC-02 → 05 Giấy tờ"] --> D["eKYC-03B Chip"] --> E["eKYC-05b KYC bổ sung"] --> F["eKYC-05c Số tài khoản"] --> G["eKYC-06 Khuôn mặt"]
```

Backend chặn đúng thứ tự: gửi giấy tờ khi chưa xác minh OTP → `409 PHONE_NOT_VERIFIED`; gửi kết quả Liveness khi chưa khai KYC bổ sung → `409 PROFILE_REQUIRED`. Hai bước bật/tắt bằng cấu hình `require_phone_otp`, `require_kyc_profile`.

## 2. OTP số điện thoại

**Vì sao cần:** SMS báo số tài khoản, Smart OTP và biến động số dư đều đi tới số này. Nếu không xác minh, kẻ gian có thể nhập số của người khác hoặc số không có thật.

| Mã | Quy tắc | Tham số |
|---|---|---|
| RULE-OTP-01 | Mã 6 chữ số ngẫu nhiên, hết hạn sau 5 phút | `otp_ttl_seconds = 300` |
| RULE-OTP-02 | Gửi lại sau tối thiểu 60 giây; tối đa 5 lần gửi mỗi phiên | `otp_resend_seconds`, `otp_max_sends` |
| RULE-OTP-03 | Sai 5 lần → khoá 15 phút; đang khoá thì **mã đúng cũng không nhận**; phát `ekyc.fraud.otp_locked` | `otp_max_attempts`, `otp_lock_minutes` |
| RULE-OTP-04 | Chỉ lưu băm SHA-256 (có muối + mã phiên) của mã; so sánh bằng `timingSafeEqual`; nhật ký thông báo **không** chứa mã | — |
| RULE-OTP-05 | Môi trường sandbox trả `dev_code` trong phản hồi để test; production tắt (`svc.sandbox = false` khi không chạy dev) | — |

UI: một ô nhập `inputMode="numeric"` + `autocomplete="one-time-code"` để iOS/Android tự điền từ SMS; đếm ngược hết hạn và gửi lại; hiện số lần thử còn lại; câu cảnh báo "Aegis không bao giờ gọi điện hỏi mã OTP".

## 3. Thông tin KYC bổ sung

| Trường | Giá trị | Ghi chú |
|---|---|---|
| `occupation` | EMPLOYEE, CIVIL_SERVANT, BUSINESS_OWNER, FREELANCER, STUDENT, RETIRED, HOMEMAKER, UNEMPLOYED, OTHER | OTHER bắt buộc ghi rõ `occupation_other` |
| `purpose` | SALARY, SPENDING, SAVING, BUSINESS, OTHER | |
| `income_band` | UNDER_10M, 10_30M, 30_100M, OVER_100M, NONE | Khoảng, không hỏi số cụ thể |
| `fatca_us_person` | true / false | Công dân hoặc cư dân thuế Hoa Kỳ |
| `acting_for_self` | true / false | false = có chủ sở hữu hưởng lợi khác |

| Mã | Quy tắc |
|---|---|
| RULE-KYC-01 | `fatca_us_person = true` → cờ `FATCA_US_PERSON` → REFER; nhân viên thu mẫu W-9 |
| RULE-KYC-02 | `acting_for_self = false` → cờ `BENEFICIAL_OWNER_DECLARED` → REFER; nhân viên nhận biết chủ sở hữu hưởng lợi |
| RULE-KYC-03 | Mặc định chọn sẵn đáp án phổ biến nhất (Không / Có, của tôi) để giảm thao tác, nhưng câu hỏi luôn hiển thị rõ; backend vẫn từ chối nếu thiếu trường boolean |

Câu chữ cho khách không nhắc "rửa tiền" hay "nghi ngờ"; chỉ nói "theo quy định phòng, chống rửa tiền" ở phần mô tả trang.

## 4. Test

| Test | Nội dung |
|---|---|
| `C20 · OTP: chưa xác minh thì chặn bước giấy tờ…` | Chặn giấy tờ, chống gửi dồn, khoá sau 5 lần sai, hết hạn, không lưu mã |
| `UAT-EKYC-33 · TD-28 FATCA…` | FATCA → REFER; mở hộ → BENEFICIAL_OWNER_DECLARED |
| `C20 · KYC bổ sung: thiếu câu trả lời…` | 422 khi thiếu trường; Liveness bị chặn khi chưa khai |
| `HTTP · TD-01 đi hết luồng` | Luồng REST có OTP và profile |

## 5. Câu hỏi mở

| # | Câu hỏi | Ai trả lời |
|---|---|---|
| 1 | Có bắt buộc đối chiếu số điện thoại đứng tên chủ giấy tờ với nhà mạng không? Nếu có, dùng dịch vụ nào? | Pháp chế · Compliance |
| 2 | Danh mục nghề nghiệp và khoảng thu nhập theo chuẩn báo cáo nào của ngân hàng? | Compliance · Đội dữ liệu |
| 3 | Hiện trạng thực hiện FATCA của Aegis (đăng ký GIIN, mẫu tự khai) và có cần hỏi thêm CRS không? | Pháp chế |
| 4 | Thông tin KYC bổ sung có thuộc nhóm dữ liệu cá nhân cần đồng ý riêng không, hay dựa trên nghĩa vụ pháp lý? | DPO |

## 6. Kiểm soát tài liệu

### Tài liệu tham chiếu

| Mã | Tài liệu |
|---|---|
| C12 | [C12 · Đồng ý & lưu trữ](C12-consent-retention.md) |
| C13–C14 | [C13–C14 · Chống gian lận](C13-C14-fraud-controls.md) |
| C19 | [C19 · Tích hợp Core Banking](../1.1-business/C19-core-banking-integration.md) |
| C21 | [C21 · Thiết lập ngân hàng số](../1.1-business/C21-digital-banking-setup.md) |

Văn bản pháp lý (Pháp chế xác nhận điều khoản áp dụng): Luật Phòng, chống rửa tiền số 14/2022/QH15 (nhận biết khách hàng, chủ sở hữu hưởng lợi); quy định FATCA áp dụng cho tổ chức tài chính Việt Nam.

### Lịch sử phiên bản

| Phiên bản | Ngày | Người sửa | Commit | Thay đổi |
|---|---|---|---|---|
| 0.1 | 11/12/2026 | Han Dao | `0179b21` | Bản đầu |
| 0.2 | 11/12/2026 | Han Dao | — | Gắn Jira SCRUM-106, 107; đăng Confluence |

### Phê duyệt

| Vai trò | Người | Ngày | Kết luận |
|---|---|---|---|
| BA (soạn) | Han Dao | 11/12/2026 | Trình duyệt |
| Compliance |  |  |  |
| Pháp chế |  |  |  |
