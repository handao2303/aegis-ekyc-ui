# C19 · Tích hợp Core Banking: CIF, mở tài khoản bất đồng bộ, chuẩn hoá dữ liệu

| | |
|---|---|
| Mã tài liệu | AEG-EKYC-C19 |
| Phiên bản | 0.2 |
| Ngày phát hành | 11/12/2026 |
| Trạng thái | 🔧 Có backend + UI + test tự động · chờ PO, Vận hành, Pháp chế duyệt |
| Phân loại | Nội bộ |
| Tác giả | Han Dao (BA) |
| Người duyệt | PO · Vận hành · Pháp chế – chưa duyệt |
| Mục đích và phạm vi | Đặc tả phần eKYC giao tiếp với Core Banking (CBS): tra CIF, mở CIF + tài khoản, xử lý lỗi, đối soát, chuẩn hoá dữ liệu và số tài khoản theo yêu cầu |
| Chuẩn tham chiếu | ISO/IEC/IEEE 29148 · IIBA BABOK v3 · UML 2.5 (state machine) · BPMN 2.0 · ISO/IEC 25010 (độ tin cậy) |
| Thuật ngữ | [G02 Thuật ngữ và chữ viết tắt](../../00-overview/G02-glossary.md) |
| Jira | [SCRUM-101](https://baohandao2303.atlassian.net/browse/SCRUM-101) (§2, §6 mở tài khoản bất đồng bộ) · [SCRUM-102](https://baohandao2303.atlassian.net/browse/SCRUM-102) (§3 CIF) · [SCRUM-103](https://baohandao2303.atlassian.net/browse/SCRUM-103) (§4–§5 chuẩn hoá dữ liệu) · [SCRUM-104](https://baohandao2303.atlassian.net/browse/SCRUM-104) (§7 số tài khoản) · [SCRUM-105](https://baohandao2303.atlassian.net/browse/SCRUM-105) (§6.1 module vận hành) · Epic [SCRUM-69](https://baohandao2303.atlassian.net/browse/SCRUM-69) |
| BR / FR / RULE | BR-CBS-01 → 08 · RULE-CBS-01 → 06 (mục §9) |
| Mã nguồn | [`server/src/cbs.ts`](../../../server/src/cbs.ts) · [`service.ts`](../../../server/src/service.ts) (`openAccount`, `submitDocument`, `submitChip`) · [`jobs.ts`](../../../server/src/jobs.ts) · test [`cbs.test.ts`](../../../server/test/cbs.test.ts) |
| UI | App khách: eKYC-07a Đang mở tài khoản · eKYC-07b Đã duyệt, đang hoàn tất · eKYC-12b Khách hàng hiện hữu · eKYC-12c Tài khoản ngủ đông · eKYC-12d Nối hồ sơ CMND cũ · eKYC-05c Chọn số tài khoản. Vận hành: module **Aegis Mở tài khoản** (`/account-opening/`) – Chờ Core Banking · Địa chỉ sau sáp nhập |

## 1. Bối cảnh và vấn đề

Trước bản này, hệ thống coi việc **duyệt KYC** và **mở tài khoản ở CBS** là một bước đồng bộ, luôn thành công, và chỉ biết hai trạng thái khách: "đã có tài khoản" hoặc "khách mới". Thực tế CBS:

1. **Có thể chậm hoặc lỗi** đúng lúc tạo tài khoản. Nếu coi đó là lỗi của hồ sơ, khách đã được duyệt sẽ bị bắt làm lại.
2. **Có thể đã ghi xong nhưng phản hồi bị timeout.** Nếu tạo lại mà không hỏi lại, khách có hai tài khoản.
3. **Tách CIF (khách hàng) khỏi tài khoản.** Một người có thể có CIF vì đang vay hoặc gửi tiết kiệm mà chưa có tài khoản thanh toán, hoặc có tài khoản đã đóng hay đang ngủ đông.
4. **Còn nhiều CIF mở bằng CMND 9 số.** Tra trùng theo số CCCD 12 số sẽ không thấy, và một người dễ bị tạo hai CIF.
5. **Lưu địa chỉ theo đơn vị hành chính.** Từ 01/07/2025 cả nước còn 34 tỉnh và bỏ cấp huyện (Nghị quyết 202/2025/QH15), nên địa chỉ in trên CCCD cũ không còn khớp danh mục.

## 2. Trạng thái: quyết định KYC tách khỏi trạng thái tài khoản

```mermaid
stateDiagram-v2
    [*] --> DECIDED: STP_APPROVED / APPROVED
    state DECIDED {
        [*] --> OPENING: phát ekyc.decision.completed
        OPENING --> ACTIVE: CBS trả số tài khoản
        OPENING --> OPENING: lỗi / timeout · thử lại theo backoff
        OPENING --> FAILED: hết 5 lần · dead-letter
        FAILED --> OPENING: Vận hành bấm "Thử lại ngay"
    }
    ACTIVE --> [*]
```

| Cột | Giá trị | Ý nghĩa |
|---|---|---|
| `sessions.status` | `STP_APPROVED`, `APPROVED` | Quyết định KYC, **bất biến** – lỗi CBS không làm đổi |
| `sessions.account_status` | `OPENING` · `ACTIVE` · `FAILED` | Trạng thái mở tài khoản ở CBS |
| `account_attempts`, `account_next_at`, `account_error` | | Số lần thử, lúc thử lại kế tiếp, mã lỗi gần nhất |
| `account_business_date` | `YYYY-MM-DD` | Ngày hạch toán CBS (§5) |

App chọn màn theo cả hai trạng thái: `approved + OPENING` → eKYC-07a, `approved + FAILED` → eKYC-07b, `approved + ACTIVE` → eKYC-07 Thành công.

## 3. Tra CIF và quyết định cách mở tài khoản

```mermaid
flowchart TD
    A["OCR xong · số định danh"] --> B{"CSDL dân cư:<br/>giấy tờ còn hiệu lực?"}
    B -- "Báo mất / thu hồi" --> R1["REJECTED · DOC_REPORTED_LOST<br/>màn eKYC-13b"]
    B -- "Không tra được" --> F0["cờ NATIONAL_DB_UNAVAILABLE"]
    B -- "Hợp lệ" --> C{"CIF theo số CCCD?"}
    F0 --> C
    C -- "Có, TK thanh toán ACTIVE" --> S1["STOPPED_DUPLICATE · eKYC-12"]
    C -- "Có, TK thanh toán DORMANT" --> S2["Dừng · gợi ý kích hoạt lại · eKYC-12c"]
    C -- "Có, chỉ khoản vay / tiết kiệm / TK đã đóng" --> E["cif_mode = EXISTING · eKYC-12b"]
    E --> E2{"Họ tên / ngày sinh<br/>khớp giấy tờ?"}
    E2 -- "Không" --> F1["cờ CIF_DATA_MISMATCH → REFER"]
    C -- "Không" --> D{"CIF cũ chỉ có CMND,<br/>trùng họ tên + ngày sinh?"}
    D -- "Không" --> N["cif_mode = NEW"]
    D -- "Có" --> U["cif_mode = UPGRADE_CANDIDATE<br/>cờ POSSIBLE_DUPLICATE_CIF"]
    U --> V{"Chip hợp lệ và DG13<br/>có số CMND cũ khớp?"}
    V -- "Khớp" --> U2["cif_mode = UPGRADE · gỡ cờ<br/>eKYC-12d"]
    V -- "Không chip / không khớp" --> F2["giữ cờ → REFER"]
```

### 3.1 Quy tắc

| Mã | Quy tắc |
|---|---|
| RULE-CBS-01 | Chỉ tài khoản **thanh toán** đang `ACTIVE` mới tính là trùng khách. Khoản vay, tiết kiệm, tài khoản đã đóng thì mở thêm tài khoản trên **CIF cũ**, không tạo CIF mới |
| RULE-CBS-02 | Tài khoản thanh toán `DORMANT` → dừng trước Liveness/CIC (không tốn phí tra cứu), hướng dẫn kích hoạt lại, giữ nguyên số tài khoản |
| RULE-CBS-03 | CIF có sẵn nhưng họ tên (so không dấu) hoặc ngày sinh khác giấy tờ → `CIF_DATA_MISMATCH`, không STP; nhân viên cập nhật CIF trước khi duyệt |
| RULE-CBS-04 | Phiên khác cùng giấy tờ đang hoạt động trên **thiết bị khác** trong 30 phút gần nhất → dừng `ACTIVE_ELSEWHERE`, gửi push cho phiên kia, ghi sự kiện gian lận |

### 3.2 CIF cũ mở bằng CMND 9 số

- Chip CCCD có nhóm dữ liệu DG13 ghi số CMND cũ (nếu từng được cấp). Hệ thống chỉ nối CIF khi **chữ ký số của chip hợp lệ** (SOD) **và** số CMND trong DG13 khớp `legacy_id_hash` của CIF ứng viên. Ảnh chụp giả mạo không qua được bước này.
- Khi nối, CBS ghi số CCCD mới vào CIF cũ và giữ số CMND làm định danh cũ. Hệ thống ghi audit `CIF_MATCHED_BY_LEGACY_ID` và `CIF_ID_UPGRADED`.
- Trùng họ tên + ngày sinh mà không xác nhận được (không có chip, chip không có DG13, số CMND khác) → **không tự nối**, chuyển nhân viên (REFER `POSSIBLE_DUPLICATE_CIF`). Nối nhầm CIF của người khác là lỗi nghiêm trọng hơn nhiều so với tạo trùng CIF.

## 4. Chuẩn hoá dữ liệu gửi CBS

| Trường | Quy tắc | Hàm |
|---|---|---|
| Họ tên không dấu | Bỏ dấu, `Đ → D`, viết hoa, gộp khoảng trắng | `asciiName` |
| Tên in thẻ | Tối đa 26 ký tự (ISO/IEC 7813 track 1). Quá dài thì viết tắt tên đệm thành chữ cái đầu, giữ họ và tên; vẫn quá thì chỉ giữ họ + tên | `embossName` |
| Địa chỉ | Địa chỉ 3 cấp trên giấy tờ → 2 cấp: map tỉnh theo bảng 63 → 34 của Nghị quyết 202/2025/QH15, **bỏ cấp huyện**, giữ tên xã/phường cũ và đánh dấu `ward_verified = false` | `mapAddress` |

### 4.1 Địa chỉ sau sắp xếp đơn vị hành chính 2025

| Ví dụ trên CCCD | Gửi CBS |
|---|---|
| Xóm 3, Xã Nam Thanh, Huyện Nam Trực, Tỉnh Nam Định | Xóm 3, Xã Nam Thanh, **Tỉnh Ninh Bình** |
| 8 Yersin, Phường Phú Cường, TP. Thủ Dầu Một, Tỉnh Bình Dương | 8 Yersin, Phường Phú Cường, **Thành phố Hồ Chí Minh** |
| Thôn Đông, Xã Song Lãng, Huyện Vũ Thư, Tỉnh Thái Bình | Thôn Đông, Xã Song Lãng, **Tỉnh Hưng Yên** |

- Cấp tỉnh: map tự động, đủ 63 tỉnh cũ.
- Cấp xã: cả nước còn 3.321 đơn vị cấp xã sau sắp xếp, tên nhiều xã/phường đã đổi. Bản này **chưa** có danh mục cấp xã nên giữ tên cũ và phát sự kiện `data.quality.address_ward_review` để đội dữ liệu đối chiếu sau. **Không chặn mở tài khoản** vì địa chỉ không phải điều kiện định danh.
- Tỉnh không nhận ra (người nước ngoài, nhập lạ) → `UNKNOWN_PROVINCE`, giữ nguyên chuỗi.

## 5. Ngày hạch toán (business date)

- CBS chốt ngày lúc **22:00** giờ Việt Nam (tham số `cbs_cutoff_hour`, giới hạn 18–23).
- Tài khoản mở sau giờ chốt mang **ngày làm việc kế tiếp**. App hiện "Ngày hiệu lực" khi khác hôm nay.
- Mọi phép so ngày (hạn giấy tờ, tuổi, business date) dùng **giờ Việt Nam (UTC+7)**. Bản trước dùng UTC nên từ 00:00 đến 06:59 sáng sai một ngày. Lỗi này đã sửa ở `rules.ts` và có test giá trị biên.

## 6. Mở tài khoản bất đồng bộ, thử lại, dead-letter, đối soát

```mermaid
sequenceDiagram
    autonumber
    participant App
    participant EK as ekyc-service
    participant Q as Pub/Sub
    participant ACC as account consumer
    participant CBS
    participant OPS as Vận hành
    App->>EK: POST /liveness
    EK->>EK: quyết định STP_APPROVED · account_status = OPENING
    EK->>Q: ekyc.decision.completed
    EK-->>App: outcome = approved, account_status = OPENING
    App->>App: màn eKYC-07a · hỏi lại mỗi 3s (≤ 60s)
    Q->>ACC: giao sự kiện (at-least-once)
    ACC->>CBS: Inquiry(idempotency_key = session_id)
    alt đã có tài khoản (lần trước timeout)
        CBS-->>ACC: tài khoản cũ
    else chưa có
        ACC->>CBS: OpenAccount(CIF, tài khoản, số đã giữ)
        CBS--xACC: timeout / UNAVAILABLE
        ACC->>ACC: lần 2 sau 10s, 30s, 2', 10', 30'
    end
    ACC->>EK: account_status = ACTIVE · SMS số tài khoản
    Note over ACC,OPS: hết 5 lần → FAILED, dead-letter, SMS "đang hoàn tất", báo Vận hành
    Note over EK,OPS: job đối soát: đã duyệt > 15' mà chưa ACTIVE → cảnh báo 1 lần
```

| Mã | Quy tắc |
|---|---|
| RULE-CBS-05 | Mọi lệnh mở tài khoản dùng `idempotency_key = session_id`. Trước khi tạo, **bắt buộc Inquiry**; đã có thì dùng lại, không tạo tài khoản thứ hai |
| RULE-CBS-06 | Lỗi CBS không đổi quyết định KYC. Backoff 10 giây → 30 giây → 2 phút → 10 phút → 30 phút (`ACCOUNT_BACKOFF_SECONDS`), hết `account_max_attempts` (5) → `FAILED` + dead-letter |
| — | SMS chứa số tài khoản chỉ gửi khi `ACTIVE`; push "đã duyệt" gửi ngay và không mang số tài khoản (P01 §4.1) |
| — | Job `account-opening-reconcile`: quyết định duyệt quá `account_stuck_minutes` (15) mà chưa `ACTIVE` → sự kiện `ops.account.stuck` + thông báo nội bộ, **chỉ một lần** mỗi hồ sơ |
| — | Lỗi mô phỏng theo từng khách nằm ngoài circuit breaker để test một khách không làm hỏng các khách khác; lỗi CBS thật vẫn đi qua circuit breaker chung |

**NFR (đề xuất, chờ Vận hành chốt):** từ APPROVED đến ACTIVE p95 ≤ 5 giây, p99 ≤ 30 giây; hồ sơ dead-letter được xử lý trong 2 giờ làm việc.

### 6.1 Module vận hành "Aegis Mở tài khoản"

Module `/account-opening/` dùng cùng khung vận hành với Đối soát và Hạn mức (chuyển qua lại bằng menu module ở góc trái). Màn **Chờ Core Banking** liệt kê hồ sơ `OPENING`/`FAILED`: số lần thử, lỗi gần nhất, giờ thử lại, thời gian đã chờ, cờ "Đã cảnh báo". Nút **Thử lại ngay** gọi `POST /api/ops/account-openings/:id/retry` (OFFICER, LEAD; CS không được), ghi audit `ACCOUNT_OPEN_MANUAL_RETRY`.

Màn **Địa chỉ sau sáp nhập** liệt kê tài khoản đã mở có địa chỉ được chuyển sang 2 cấp (`GET /api/ops/address-reviews`) và có ô thử chuyển một địa chỉ bất kỳ để đối chiếu.

## 7. Số tài khoản theo yêu cầu

| Lựa chọn | Phí | Ghi chú |
|---|---|---|
| Ngân hàng cấp ngẫu nhiên | Miễn phí | Mặc định |
| Theo số điện thoại đã xác minh OTP | Miễn phí | `tier = PHONE` |
| Tự chọn 9–12 chữ số – số thường | Miễn phí | `tier = STANDARD` |
| Tự chọn – số đẹp (lặp ≥ 4, đuôi tiến/lùi 4 số, đối xứng) | 1.100.000 ₫ *(giả định)* | `tier = VIP`, thu khi tài khoản có số dư lần đầu |

- Số được **giữ 30 phút** (`account_reservation_minutes`). Hồ sơ chuyển REFER thì giữ tới **hết SLA + 1 giờ**.
- Số ngân hàng giữ lại (dãy nội bộ) và số đã cấp hoặc đang được người khác giữ → `409 ACCOUNT_NO_TAKEN`.
- Hết thời gian giữ và người khác lấy mất trước khi mở → **vẫn mở tài khoản** với số ngẫu nhiên, đặt `vanity_lost = true`, app báo rõ và **không thu phí**.

## 8. API

| Method | Đường dẫn | Mô tả |
|---|---|---|
| GET | `/api/sessions/:id/account-numbers?q=` | Gợi ý số + kiểm tra số khách nhập |
| POST | `/api/sessions/:id/account-number` | Giữ số (`account_no: null` = để ngân hàng cấp) |
| GET | `/api/sessions/:id` | Thêm `account_status`, `account_business_date`, `account_attempts`, `vanity_lost`, `cif_mode`, `setup` |
| GET | `/api/ops/account-openings` | Danh sách chờ CBS (nhân viên) |
| POST | `/api/ops/account-openings/:id/retry` | Thử lại tay |
| GET | `/api/ops/address-reviews` | Tài khoản có địa chỉ chờ đối chiếu xã/phường |

## 9. Yêu cầu nghiệp vụ và truy vết

| BR | Yêu cầu | Ưu tiên | Test |
|---|---|---|---|
| BR-CBS-01 | Lỗi CBS sau khi duyệt không bắt khách làm lại; khách thấy trạng thái trung gian | Must | UAT-CBS-01, 02 |
| BR-CBS-02 | Không bao giờ tạo hai tài khoản cho một hồ sơ, kể cả khi CBS timeout sau khi đã ghi | Must | UAT-CBS-03, UAT-EKYC-11 |
| BR-CBS-03 | Khách có CIF nhưng chưa có tài khoản thanh toán được mở thêm trên CIF cũ | Must | UAT-CBS-04 |
| BR-CBS-04 | CIF mở bằng CMND cũ được nhận ra và nối an toàn | Should | UAT-CBS-05, 05b, 06 |
| BR-CBS-05 | Tài khoản ngủ đông được gợi ý kích hoạt lại | Should | UAT-CBS-07 |
| BR-CBS-06 | CIF lệch thông tin giấy tờ không được duyệt tự động | Must | UAT-CBS-08 |
| BR-CBS-07 | Dữ liệu gửi CBS dùng địa chỉ theo đơn vị hành chính hiện hành | Should | C19 §4 test |
| BR-CBS-08 | Khách chọn được số tài khoản | Could | C19 §7 test |

## 10. Câu hỏi mở

| # | Câu hỏi | Ai trả lời |
|---|---|---|
| 1 | CBS có API Inquiry theo idempotency key không, hay phải tra theo số CCCD + thời gian? | Kiến trúc CBS |
| 2 | Giờ cut-off thật và CBS có chạy 24/7 cho kênh số không? | Vận hành CBS |
| 3 | Phí số đẹp, cách thu khi số dư bằng 0, có hoàn phí khi mất số không? | PO · Tài chính |
| 4 | Nguồn danh mục 3.321 xã mới (API Bộ Nội vụ hay bảng nội bộ) và ai chịu trách nhiệm cập nhật? | Đội dữ liệu |
| 5 | Kích hoạt lại tài khoản ngủ đông trên app cần bước KYC nào? | PO · Compliance |
| 6 | Khách trùng tên + ngày sinh với CIF cũ mà không có DG13: nhân viên xác minh bằng cách nào (gọi video, yêu cầu ảnh CMND cũ)? | Compliance |

## 11. Kiểm soát tài liệu

### Tài liệu tham chiếu

| Mã | Tài liệu |
|---|---|
| A01 | [A01 · Tổng quan giải pháp](../../00-overview/A01-solution-overview.md) |
| C04–C05 | [C04–C05 · Xác thực danh tính](C04-C05-identity-validation.md) |
| C13–C14 | [C13–C14 · Chống gian lận](../1.2-compliance-legal/C13-C14-fraud-controls.md) |
| C20 | [C20 · OTP số điện thoại & KYC bổ sung](../1.2-compliance-legal/C20-phone-otp-kyc-profile.md) |
| C21 | [C21 · Thiết lập ngân hàng số](C21-digital-banking-setup.md) |
| T02 | [T02 · Test case](../1.4-testing/T02-test-cases.md) §C19–C21 |

Văn bản pháp lý: Nghị quyết 202/2025/QH15 về sắp xếp đơn vị hành chính cấp tỉnh; Thông tư 17/2024/TT-NHNN về mở và sử dụng tài khoản thanh toán (Pháp chế xác nhận điều khoản áp dụng).

### Lịch sử phiên bản

| Phiên bản | Ngày | Người sửa | Commit | Thay đổi |
|---|---|---|---|---|
| 0.1 | 11/12/2026 | Han Dao | `0179b21` | Bản đầu: CIF, mở tài khoản bất đồng bộ, dead-letter, đối soát, chuẩn hoá địa chỉ 2025, business date, số theo yêu cầu |
| 0.2 | 11/12/2026 | Han Dao | — | Gắn Jira SCRUM-101 → 105; module vận hành `/account-opening/`; đăng Confluence |

### Phê duyệt

| Vai trò | Người | Ngày | Kết luận |
|---|---|---|---|
| BA (soạn) | Han Dao | 11/12/2026 | Trình duyệt |
| PO |  |  |  |
| Vận hành |  |  |  |
| Pháp chế |  |  |  |
