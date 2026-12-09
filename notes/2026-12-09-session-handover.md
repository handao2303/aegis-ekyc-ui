# Bàn giao phiên làm việc với Claude – 09/12/2026

File này tóm tắt một phiên làm việc dài với Claude Code để một phiên Claude khác có thể làm tiếp mà không phải hỏi lại từ đầu.

## 1. Cách làm việc với chị Hân (đọc trước)

- Trả lời bằng **tiếng Việt**, xưng **"em"**, gọi **"chị"**.
- Thuật ngữ chuyên ngành **giữ nguyên tiếng Anh** (microservice, idempotency, acceptance criteria, p95…), không dịch gượng.
- Tài liệu BA phải **dẫn chuẩn quốc tế**: ISO/IEC/IEEE 29148, 29119-3, 15289, BABOK v3, C4, BPMN 2.0, UML 2.5, WCAG 2.2, ISO/IEC 25010, ISO/IEC 29100.
- **Chỉ commit / tạo PR / merge khi chị bảo.** Mỗi lần merge phải có câu "merge luôn" của chị.
- Repo là **public**: không đưa email hay thông tin cá nhân vào file, URL hay request ra ngoài.
- Không tự nhập mật khẩu hay credential thay chị.

## 2. Những gì đã làm trong phiên này

| Việc | Kết quả |
|---|---|
| Trang ôn phỏng vấn BA Aegis | File HTML `ba-interview-aegis.html`, 53 câu theo 10 nhóm (intro, eKYC, Reconciliation, Credit limit, Architecture, Data, System design, Security, NFR, BA, Tình huống) – có ý chính và đáp án mẫu. **Lưu ý:** file nằm trong thư mục tạm của phiên cũ, chưa có trên git. |
| Giải thích kiến thức | Microservices và giao tiếp bằng event qua Pub/Sub; khác nhau giữa verify (authentication) và authorize (authorization) |
| Đối chiếu JD | So JD tuyển BA với những gì Aegis đã có; phần thiếu là Open API / thanh toán quốc tế → làm Module 4 |
| Module 4 · Open API & Payment Hub | 6 tài liệu H01–H06 trong `docs/04-open-api-payment-hub/` – PR #3 (đã merge) |
| Confluence + Jira cho Module 4 | Trang tổng Module 4 (18513922) và 6 trang H01–H06; Epic **SCRUM-88**, 12 story **SCRUM-89 → SCRUM-100** – PR #4 (đã merge) |
| README Confluence | Trang "Tài liệu Aegis" (16351233) thêm mục Module 4, lên version 29 |
| README tiếng Anh | Viết lại `README.md` theo bố cục chuẩn, thêm Module 4 – PR #5 (đã merge) |

### ID Confluence của Module 4

| Trang | ID |
|---|---|
| Module 4 (trang tổng) | 18513922 |
| H01 Bối cảnh, kiến trúc & luồng | 18546689 |
| H02 Yêu cầu & RTM | 18579457 |
| H03 API, ISO 20022 & dữ liệu | 18612225 |
| H04 NFR & KPI | 18612247 |
| H05 Kiểm thử, SIT & UAT | 18644993 |
| H06 Tuân thủ | 18677761 |

Các ID này cũng nằm trong `tools/diagrams/confluence-ids.json` để `toconf.mjs` đổi link `.md` thành link Confluence.

## 3. Việc còn dở

- **Phiên khác đang làm UI Payment Hub** (`src/ops/PaymentHub.tsx`, route `src/app/payments/`, sửa H01–H05) – chưa commit, không thuộc phiên này.
- Trang Confluence 16351233 vẫn giữ tiêu đề cũ "eKYC, Đối soát, Hạn mức" (chưa thêm "Open API").
- Module 4 chờ: PO duyệt phạm vi, Pháp chế đối chiếu TT 64/2024 (Điều 6, 15, Phụ lục 01), quyết định mua hay tự xây Payment Hub (D-OAP-05, gộp vào SCRUM-89).
- Trang ôn phỏng vấn HTML chưa được lưu lên git (chị cần quyết định có đưa lên repo public không).

## 4. Tiến độ ôn phỏng vấn

**Đã học:**
1. Microservices: mỗi module một service, database riêng, giao tiếp bằng event qua Pub/Sub.
2. Authentication vs authorization (verify vs authorize).
3. Bài 3 (09/12): **idempotency, eventual consistency, optimistic locking** – xem tóm tắt dưới.

**Bộ 5 câu hỏi của bài 3:**

| # | Câu hỏi | Trạng thái |
|---|---|---|
| 1 | TPP gọi `POST /payments`, timeout rồi gửi lại: không có / có idempotency thì sao? Gửi lại khác số tiền thì sao? | Chưa trả lời |
| 2 | Vì sao consumer của Pub/Sub bắt buộc phải idempotent? | Chưa trả lời |
| 3 | eKYC approved nhưng chưa thấy tài khoản: hiện tượng gì, viết requirement gì? | **Đã giải thích** (xem dưới) |
| 4 | Viết AC Given/When/Then cho hai officer cùng sửa hạn mức một thẻ | Chưa trả lời |
| 5 | Đã hold tiền, Swift trả RJCT – hoàn tác thế nào khi không có transaction chung? | Chưa trả lời – **nên học tiếp câu này** |

**Bước tiếp theo đề xuất:** làm câu 5 (saga / compensating action), rồi câu 1, 2, 4; sau đó sang nhóm **Data** (vì sao không lưu amount bằng float, ACID, journal entry không được update/delete, business date lúc 23:30, đọc ERD).

### Tóm tắt bài 3

**Idempotency** – gọi lặp lại vẫn chỉ có tác dụng một lần.
- Lý do: mạng timeout khiến client retry; Pub/Sub giao **at-least-once** nên có event trùng.
- API: header `Idempotency-Key`, server lưu key + hash request + response. Cùng key cùng nội dung → trả response cũ (TC-OAP-07). Cùng key khác nội dung → `409 IDEMPOTENCY_KEY_REUSED` (TC-OAP-08).
- Event: consumer lưu `messageId` đã xử lý, gặp trùng thì bỏ qua (TC-OAP-23).
- Câu chốt: "Trong banking, retry mà không có idempotency nghĩa là khách bị trừ tiền hai lần."

**Eventual consistency** – dữ liệu giữa các service lệch tạm thời rồi khớp lại.
- Khác **strong consistency** (một DB, ACID, thấy ngay).
- Ví dụ: eKYC lưu APPROVED → phát event → account-service nhận sau vài giây → gọi Core Banking mở tài khoản.
- Requirement BA cần viết (đáp án câu 3):
  1. UI có trạng thái trung gian "Đang mở tài khoản", không báo lỗi, không màn trống.
  2. NFR độ trễ: APPROVED → ACTIVE p95 ≤ 5 giây, p99 ≤ 30 giây.
  3. App tự cập nhật (push hoặc polling 3 giây, tối đa 60 giây).
  4. Quá hạn: thông báo sẽ báo lại, cảnh báo Vận hành; event lỗi retry rồi vào dead-letter queue.
  5. Đối soát EOD bắt hồ sơ APPROVED quá 15 phút chưa có tài khoản.
- AC mẫu: *Given* khách vừa APPROVED và tài khoản chưa tạo xong, *When* mở app, *Then* thấy "Đang mở tài khoản" *And* trong 5 giây (p95) tự chuyển sang màn tài khoản.
- Bước sau thất bại thì không rollback được mà phải làm thao tác ngược (**saga / compensating action**), ví dụ pacs.002 RJCT → nhả hold.

**Optimistic locking** – hai người cùng sửa một bản ghi.
- Bản ghi có `version`; lưu với điều kiện `WHERE version = version lúc mở`; lệch thì `409` và yêu cầu tải lại (BR-LIM-02).
- Pessimistic locking: khoá ngay khi mở, an toàn nhưng dễ kẹt; màn quản trị ít trùng thao tác nên chọn optimistic.
- Trừ hạn mức khi quẹt thẻ dùng cập nhật nguyên tử `available = available − x WHERE available ≥ x`.

## 5. Liên kết nhanh

- Repo: https://github.com/handao2303/aegis-ekyc-ui
- Live demo: https://handao2303.github.io/aegis-ekyc-ui/
- Mục lục tài liệu: [`docs/README.md`](../docs/README.md)
- Confluence space SCRUM, trang gốc "Tài liệu Aegis": https://baohandao2303.atlassian.net/wiki/spaces/SCRUM/pages/16351233
- Epic Module 4: https://baohandao2303.atlassian.net/browse/SCRUM-88
- PR trong phiên: #3, #4, #5 (đều đã merge)
