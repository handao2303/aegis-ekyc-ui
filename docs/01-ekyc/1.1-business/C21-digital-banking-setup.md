# C21 · Thiết lập ngân hàng số sau khi mở tài khoản và các ngoại lệ hiếm

| | |
|---|---|
| Mã tài liệu | AEG-EKYC-C21 |
| Phiên bản | 0.2 |
| Ngày phát hành | 11/12/2026 |
| Trạng thái | 🔧 Có backend + UI + test tự động · chờ PO, Bảo mật duyệt |
| Phân loại | Nội bộ |
| Tác giả | Han Dao (BA) |
| Người duyệt | PO · Bảo mật thông tin – chưa duyệt |
| Mục đích và phạm vi | (1) Tạo tên đăng nhập, mật khẩu và kích hoạt Smart OTP gắn thiết bị ngay sau khi tài khoản ACTIVE; (2) các màn ngoại lệ hiếm chưa có trước đây |
| Chuẩn tham chiếu | ISO/IEC/IEEE 29148 · OWASP ASVS 4.0 (V2 xác thực) · WCAG 2.2 (SC 3.3.8 xác thực dễ dùng) |
| Thuật ngữ | [G02 Thuật ngữ và chữ viết tắt](../../00-overview/G02-glossary.md) |
| Jira | [SCRUM-108](https://baohandao2303.atlassian.net/browse/SCRUM-108) (§1 ngân hàng số) · [SCRUM-109](https://baohandao2303.atlassian.net/browse/SCRUM-109) (§2 ngoại lệ hiếm) · Bug [SCRUM-110](https://baohandao2303.atlassian.net/browse/SCRUM-110) (so ngày theo UTC) · Epic [SCRUM-69](https://baohandao2303.atlassian.net/browse/SCRUM-69) |
| Mã nguồn | [`service.ts`](../../../server/src/service.ts) (`setupLogin`, `activateSmartOtp`, `livenessFailure`, `createSession`) · [`shared.ts`](../../../server/src/shared.ts) · UI [`coreScreens.tsx`](../../../src/mobile/coreScreens.tsx) |

## 1. Thiết lập ngân hàng số

```mermaid
flowchart LR
    A["eKYC-07 Thành công<br/>account_status = ACTIVE"] --> B["eKYC-15 Tạo tên đăng nhập"] --> C["eKYC-16 Kích hoạt Smart OTP"] --> D["LIM-M1 Trang chủ thẻ"]
```

| Mã | Quy tắc |
|---|---|
| RULE-DB-01 | Chỉ tạo được khi tài khoản `ACTIVE` (`409 ACCOUNT_NOT_READY` khi còn OPENING) |
| RULE-DB-02 | Tên đăng nhập 6–20 ký tự, bắt đầu bằng chữ, chỉ a–z, 0–9, `.`, `_`; không phân biệt hoa thường; duy nhất (`409 USERNAME_TAKEN`) |
| RULE-DB-03 | Mật khẩu ≥ 8 ký tự, có chữ và số; không chứa tên đăng nhập, năm sinh, ngày sinh `ddmmyyyy`, 6 số cuối số điện thoại. Băm **scrypt** + muối ngẫu nhiên, không lưu bản rõ |
| RULE-DB-04 | PIN Smart OTP 6 số; cấm lặp (111111), dãy liên tiếp (123456, 654321), ngày sinh `ddmmyy`, đuôi số điện thoại |
| RULE-DB-05 | Smart OTP gắn **một** thiết bị cho mỗi CIF. Kích hoạt trên máy mới → gỡ máy cũ, SMS báo khách (`SMART_OTP_DEVICE_CHANGED`) |

App kiểm tra quy tắc ngay khi gõ (danh sách tích xanh, có văn bản cho trình đọc màn hình) bằng cùng hàm `credentialIssues` / `pinIssues` với backend; backend vẫn kiểm tra lại.

## 2. Các ngoại lệ hiếm

| Màn | Tình huống | Cách xử lý | Test |
|---|---|---|---|
| eKYC-00b Thiết bị không hỗ trợ | Máy giả lập, camera ảo, công cụ hook (Play Integrity / App Attest báo) | `403 DEVICE_NOT_SUPPORTED` trước khi tạo phiên; không nói cơ chế phát hiện; máy root vẫn cho làm nhưng gắn `DEVICE_RISK` | UAT-EKYC-32 · TD-26 |
| eKYC-03D Chưa cấp quyền camera | Khách từ chối quyền | Hướng dẫn riêng iPhone/Android, nút Thử lại, lối ra quầy | Thủ công |
| eKYC-03E NFC đang tắt | Quét chip mãi không được | 4 nguyên nhân phổ biến: NFC tắt, vị trí ăng-ten, ốp lưng, nhấc thẻ giữa chừng | Thủ công |
| eKYC-06c Bị gián đoạn | App xuống nền giữa Liveness (cuộc gọi đến) | Huỷ lượt, làm lại bước khuôn mặt, **không tính** lượt (`INTERRUPTED`) | C14 test |
| eKYC-06d Không nhận diện được mặt | SDK báo NO_FACE, OCCLUDED, TOO_DARK, MULTIPLE_FACES | Mẹo theo đúng nguyên nhân; 3 lần → khoá 24 giờ (`423 LIVENESS_LOCKED`), tính vào velocity thiết bị | C14 test |
| eKYC-10b Đang làm trên máy khác | Cùng giấy tờ có phiên hoạt động trên thiết bị khác < 30 phút | Dừng `ACTIVE_ELSEWHERE`, push cho phiên kia, sự kiện gian lận | UAT-EKYC-31 · TD-25 |
| eKYC-10c Phiên đã hết hạn | Phiên bỏ dở > 7 ngày đã xoá dữ liệu | API `410 SESSION_EXPIRED` → màn riêng thay vì thông báo lỗi chung | C06 test |
| eKYC-13b Giấy tờ đã báo mất | CSDL dân cư báo mất / thu hồi | REJECTED, thông điệp trung tính, hướng dẫn khôi phục qua Công an cấp xã / VNeID | UAT-EKYC-30 · TD-24 |
| — | Tròn 16 tuổi đúng hôm nay; giấy tờ hết hạn đúng hôm nay | So ngày theo giờ Việt Nam; hết ngày hết hạn mới tính là hết hạn | UAT-EKYC-14 · TD-27 |

## 3. Câu hỏi mở

| # | Câu hỏi | Ai trả lời |
|---|---|---|
| 1 | Khi đổi máy, khách cần xác thực lại khuôn mặt trước khi chuyển Smart OTP không? | Bảo mật · Pháp chế |
| 2 | Khoá Liveness 24 giờ có cần nhân viên mở khoá thủ công cho khách có lý do chính đáng (khuyết tật khuôn mặt) không? | Compliance · PO |
| 3 | Danh sách công cụ hook / camera ảo nào chặn hẳn, nào chỉ gắn cờ? | Bảo mật |

## 4. Kiểm soát tài liệu

### Tài liệu tham chiếu

| Mã | Tài liệu |
|---|---|
| C13–C14 | [C13–C14 · Chống gian lận](../1.2-compliance-legal/C13-C14-fraud-controls.md) |
| C19 | [C19 · Tích hợp Core Banking](C19-core-banking-integration.md) |
| C20 | [C20 · OTP số điện thoại & KYC bổ sung](../1.2-compliance-legal/C20-phone-otp-kyc-profile.md) |
| U01 | [U01 · Đặc tả UI app khách](../1.3-ui/U01-customer-app-ui-spec.md) |

### Lịch sử phiên bản

| Phiên bản | Ngày | Người sửa | Commit | Thay đổi |
|---|---|---|---|---|
| 0.1 | 11/12/2026 | Han Dao | `0179b21` | Bản đầu |
| 0.2 | 11/12/2026 | Han Dao | — | Gắn Jira SCRUM-108 → 110; đăng Confluence |

### Phê duyệt

| Vai trò | Người | Ngày | Kết luận |
|---|---|---|---|
| BA (soạn) | Han Dao | 11/12/2026 | Trình duyệt |
| PO |  |  |  |
| Bảo mật |  |  |  |
