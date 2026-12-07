# H02 · Open API & Payment Hub – yêu cầu, quyết định chờ chốt & RTM

| | |
|---|---|
| Mã tài liệu | AEG-OAP-H02 |
| Phiên bản | 0.1 |
| Ngày phát hành | 07/12/2026 |
| Trạng thái | 📝 Bản nháp. Chưa có baseline BRD cho Module 4: các BR dưới đây là đề xuất của BA, chờ PO duyệt thành baseline |
| Phân loại | Nội bộ |
| Tác giả | Han Dao (BA) |
| Người duyệt | Product Owner · Thanh toán quốc tế · Compliance · InfoSec · Tech Lead – chưa duyệt |
| Mục đích và phạm vi | Liệt kê yêu cầu nghiệp vụ, quy tắc, yêu cầu chức năng của Module 4, các quyết định còn mở và ma trận truy vết tới thiết kế, test |
| Chuẩn tham chiếu | ISO/IEC/IEEE 29148:2018 (cách viết và thuộc tính yêu cầu) · BABOK v3 *Trace Requirements*, *Prioritize Requirements* · MoSCoW · Gherkin (Given/When/Then) |
| Thuật ngữ | [G02 Thuật ngữ và chữ viết tắt](../00-overview/G02-glossary.md) |

## 1. Yêu cầu nghiệp vụ (BR)

| BR | Nội dung | Ưu tiên | Nguồn | Thiết kế |
|---|---|---|---|---|
| BR-OAP-01 | Cung cấp Open API công khai: tỷ giá, lãi suất, chi nhánh / ATM | Must | TT 64 Điều 6 | H03 §2.1 |
| BR-OAP-02 | Cho TPP truy vấn số dư và lịch sử giao dịch khi có consent của khách | Must | TT 64 | H01 §6, H03 §2.2 |
| BR-OAP-03 | Cho TPP khởi tạo chuyển tiền nội địa qua NAPAS 247 khi có consent và SCA | Must | TT 64 | H01 §7.1, H03 §2.3 |
| BR-OAP-04 | Chuyển tiền quốc tế đi bằng ISO 20022 pacs.008 qua Swift | Must | Swift CBPR+ | H01 §7, H03 §4 |
| BR-OAP-05 | Quản lý vòng đời TPP: thẩm định, hợp đồng, cấp quyền, đình chỉ | Must | TT 64 Điều 8 | H01 §5 |
| BR-OAP-06 | Khách xem và thu hồi consent bất cứ lúc nào trong app ngân hàng | Must | Luật 91/2025 | H01 §6.1 |
| BR-OAP-07 | Sàng lọc sanctions / AML mọi lệnh trước khi gửi | Must | Luật PCRT 2022, FATF R.16 | H01 §8 |
| BR-OAP-08 | Hàng đợi sửa lệnh (repair) với Maker-Checker | Should | Vận hành | H01 §8 |
| BR-OAP-09 | Theo dõi trạng thái lệnh end-to-end (UETR) cho khách và vận hành | Should | Swift gpi | H03 §2.3 |
| BR-OAP-10 | Đẩy event thanh toán sang Reconciliation để đối soát với camt.053 / camt.054 | Should | Module 2 | H01 §9 |

## 2. Quy tắc nghiệp vụ (RULE)

| RULE | Quy tắc | Kiểm ở |
|---|---|---|
| RULE-OAP-01 | Access token sống 5 phút, gắn chứng thư mTLS của TPP; refresh token không vượt thời hạn consent | Authorization Server, Gateway |
| RULE-OAP-02 | Mỗi `x-idempotency-key` (theo `client_id`) chỉ tạo **một** lệnh trong 24 giờ; gọi lại trả đúng kết quả lần đầu. Cùng key nhưng nội dung khác → 409 | payment-hub |
| RULE-OAP-03 | Chỉ gửi lệnh ra NAPAS / Swift sau khi Core Banking xác nhận hold đủ tiền + phí | payment-hub |
| RULE-OAP-04 | Lệnh quốc tế nhận sau cut-off (mặc định 15:30 giờ Việt Nam, theo từng loại tiền) chuyển sang ngày làm việc kế tiếp và báo khách trước khi SCA | payment-hub |
| RULE-OAP-05 | Repair four-eyes: Maker sửa, Checker khác người duyệt; lệnh quốc tế ≥ 500 triệu VND quy đổi luôn cần Checker | payment-hub |
| RULE-OAP-06 | Scope gán theo loại TPP: API khởi tạo thanh toán chỉ cấp cho ngân hàng hoặc tổ chức trung gian thanh toán (TT 64) | Admin console |
| RULE-OAP-07 | TPP bị `SUSPENDED` / `TERMINATED` → thu hồi mọi token ngay; consent chuyển `REVOKED` | Authorization Server |
| RULE-OAP-08 | Consent account info tối đa 90 ngày (D-OAP-03); payment consent dùng **một lần** | Authorization Server |
| RULE-OAP-09 | Chỉ khách đã eKYC thành công (Module 1) mới được cấp consent và khởi tạo lệnh | open-api-service |
| RULE-OAP-10 | Sanctions hit chỉ Compliance được giải toả, bắt buộc lý do ≥ 20 ký tự | payment-hub |

## 3. Quyết định chờ chốt

| Mã | Vấn đề | Phương án đề xuất | Người quyết |
|---|---|---|---|
| D-OAP-01 | Phạm vi MVP và tạo Epic Jira | MVP như [H01 §2](H01-open-api-payment-hub-flow.md); inbound quốc tế, camt.056 sang giai đoạn 2 | PO |
| D-OAP-02 | Mốc chuyển tiếp TT 64 (Điều 15) quyết định hạn go-live | Pháp chế đọc văn bản gốc, BA cập nhật lộ trình | Pháp chế |
| D-OAP-03 | Thời hạn consent truy vấn tài khoản | 90 ngày, khách gia hạn bằng SCA | PO + Compliance |
| D-OAP-04 | Vai trò ESB trong kiến trúc mới | ESB chỉ là adapter vào Core Banking; logic mới đặt ở microservice | Tech Lead + Kiến trúc |
| D-OAP-05 | Mua Payment Hub thương mại hay tự xây | So sánh TCO 5 năm, thời gian, khả năng CBPR+; BA chuẩn bị bảng tiêu chí RFP | PO + Tech Lead |
| D-OAP-06 | Địa chỉ khách trong Core Banking là chuỗi tự do, CBPR+ cần có cấu trúc | Bổ sung trường có cấu trúc khi khách cập nhật; lệnh thiếu → REPAIR | Tech Lead + Vận hành |
| D-OAP-07 | Danh mục mục đích chuyển tiền ra nước ngoài và chứng từ | Pháp chế lập danh mục; app hiển thị theo danh mục | Pháp chế + Thanh toán quốc tế |
| D-OAP-08 | Hạn mức gọi API mặc định cho mỗi TPP | 50 request / giây, 100.000 / ngày; nâng theo hợp đồng | PO + InfoSec |

## 4. Yêu cầu chức năng (REQ)

| REQ | Yêu cầu | Tiêu chí nghiệm thu | BR |
|---|---|---|---|
| REQ-OAP-01 | Gateway từ chối request không có chứng thư mTLS hợp lệ | Given TPP gọi không kèm chứng thư, When gọi bất kỳ API có bảo vệ, Then trả 401 và ghi log `MTLS_REQUIRED` | BR-OAP-02, 03 |
| REQ-OAP-02 | Gateway kiểm token gắn đúng chứng thư (RFC 8705) | Given token cấp cho chứng thư A, When gọi bằng chứng thư B, Then 401 `TOKEN_BINDING_MISMATCH` | BR-OAP-02, 03 |
| REQ-OAP-03 | Tạo, xác nhận, thu hồi consent | Given consent AUTHORISED, When khách thu hồi trong app, Then trong ≤ 5 giây mọi API dùng consent đó trả 403 `CONSENT_REVOKED` | BR-OAP-06 |
| REQ-OAP-04 | Trả số dư, lịch sử chỉ cho tài khoản nằm trong consent | Given consent gồm TK 001, When TPP hỏi TK 002, Then 403 `ACCOUNT_NOT_IN_CONSENT` | BR-OAP-02 |
| REQ-OAP-05 | Idempotency cho khởi tạo thanh toán | Given lệnh đã tạo với key K, When TPP gửi lại cùng key và cùng nội dung, Then trả 201 với cùng `paymentId`, không tạo lệnh mới | BR-OAP-03, 04 |
| REQ-OAP-06 | Validate lệnh quốc tế: BIC, IBAN hoặc số tài khoản, loại tiền ISO 4217, mục đích, chứng từ | Given BIC sai định dạng, When gửi lệnh, Then 400 `INVALID_BIC`, không chuyển AWAITING_SCA | BR-OAP-04 |
| REQ-OAP-07 | Báo giá tỷ giá và phí trước SCA, giữ giá 60 giây | Given báo giá đã hết 60 giây, When khách xác nhận, Then yêu cầu báo giá lại | BR-OAP-04 |
| REQ-OAP-08 | Sinh pacs.008 hợp lệ theo CBPR+ (schema + quy tắc mạng) | Given lệnh hợp lệ, When sinh pacs.008, Then qua kiểm tra schema XSD và quy tắc CBPR+ trên môi trường test Swift | BR-OAP-04 |
| REQ-OAP-09 | Xử lý pacs.002: ACSP, ACSC → cập nhật trạng thái, hạch toán; RJCT → nhả hold, báo khách lý do | Given pacs.002 RJCT mã AC01, When nhận, Then lệnh REJECTED, hold được nhả, khách nhận "Số tài khoản người nhận không đúng" | BR-OAP-04, 09 |
| REQ-OAP-10 | Hàng đợi sanctions và repair có Maker-Checker | Given Maker A sửa lệnh, When A mở nút Duyệt, Then hệ thống không cho phép (403) | BR-OAP-07, 08 |
| REQ-OAP-11 | Publish event `pay.payment.status-changed` mỗi lần đổi trạng thái, có `messageId` | Given lệnh SENT → SETTLED, When đổi trạng thái, Then có đúng 1 event với `paymentId`, `uetr`, `status` | BR-OAP-10 |
| REQ-OAP-12 | Đối chiếu danh mục API với Phụ lục 01 TT 64 | Bảng đối chiếu được Pháp chế ký duyệt | BR-OAP-01 |
| REQ-OAP-13 | Trang công khai danh mục, đặc tả Open API và sandbox | Trang có danh mục API, đặc tả OpenAPI 3.1, hướng dẫn đăng ký | BR-OAP-05 |
| REQ-OAP-14 | Báo cáo NHNN về triển khai Open API | Mẫu báo cáo được Pháp chế duyệt, xuất được từ dữ liệu log | BR-OAP-05 |
| REQ-OAP-15 | Báo cáo AML cho chuyển tiền điện tử | Compliance xác nhận đủ trường, đúng ngưỡng | BR-OAP-07 |

## 5. Ma trận truy vết (RTM)

| BR | RULE | REQ | Thiết kế | Test | UAT |
|---|---|---|---|---|---|
| BR-OAP-01 | — | REQ-OAP-12 | H03 §2.1 | TC-OAP-01 | — |
| BR-OAP-02 | RULE-OAP-01, 08, 09 | REQ-OAP-01, 02, 04 | H01 §6, H03 §2.2 | TC-OAP-02 → 06 | UAT-OAP-01 |
| BR-OAP-03 | RULE-OAP-02, 03 | REQ-OAP-05 | H01 §7.1, H03 §2.3 | TC-OAP-07 → 09 | UAT-OAP-02 |
| BR-OAP-04 | RULE-OAP-02, 03, 04 | REQ-OAP-06 → 09 | H01 §7, H03 §4 | TC-OAP-10 → 16, SIT-OAP-03 → 05 | UAT-OAP-03, 04 |
| BR-OAP-05 | RULE-OAP-06, 07 | REQ-OAP-13, 14 | H01 §5 | TC-OAP-17, 18 | UAT-OAP-06 |
| BR-OAP-06 | RULE-OAP-08 | REQ-OAP-03 | H01 §6.1 | TC-OAP-19 | UAT-OAP-01 |
| BR-OAP-07 | RULE-OAP-10 | REQ-OAP-10, 15 | H01 §8 | TC-OAP-20, 21 | UAT-OAP-05 |
| BR-OAP-08 | RULE-OAP-05 | REQ-OAP-10 | H01 §8 | TC-OAP-22 | UAT-OAP-05 |
| BR-OAP-09 | — | REQ-OAP-09 | H03 §2.3 | TC-OAP-14, 15 | UAT-OAP-03 |
| BR-OAP-10 | — | REQ-OAP-11 | H01 §9 | TC-OAP-23, SIT-OAP-06 | — |

Test case chi tiết ở [H05](H05-test-plan-cases.md). Yêu cầu phi chức năng (NFR-OAP-01 → 12) ở [H04](H04-nfr-kpi.md).

## Kiểm soát tài liệu

### Tài liệu tham chiếu

| Mã | Tài liệu |
|---|---|
| H01 | [H01 · Open API & Payment Hub – bối cảnh, kiến trúc và luồng nghiệp vụ](H01-open-api-payment-hub-flow.md) |
| H05 | [H05 · Open API & Payment Hub – kế hoạch kiểm thử, test case, SIT và UAT](H05-test-plan-cases.md) |
| H04 | [H04 · Open API & Payment Hub – yêu cầu phi chức năng & KPI](H04-nfr-kpi.md) |

Chuẩn quốc tế: xem trường *Chuẩn tham chiếu* ở đầu trang.

### Lịch sử phiên bản

| Phiên bản | Ngày | Người sửa | Commit | Thay đổi |
|---|---|---|---|---|
| 0.1 | 07/12/2026 | Han Dao | — | Bản đầu: 10 BR, 10 RULE, 8 quyết định chờ chốt, 15 REQ có tiêu chí nghiệm thu, RTM BR → RULE → REQ → thiết kế → test → UAT |

### Phê duyệt

| Vai trò | Người | Ngày | Kết luận |
|---|---|---|---|
| BA (soạn) | Han Dao | 07/12/2026 | Trình duyệt |
| Product Owner |  |  |  |
| Thanh toán quốc tế |  |  |  |
| Compliance |  |  |  |
| InfoSec |  |  |  |
| Tech Lead |  |  |  |
