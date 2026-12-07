# H06 · Open API & Payment Hub – đối chiếu tuân thủ (TT 64/2024, Swift ISO 20022, AML, dữ liệu cá nhân)

| | |
|---|---|
| Mã tài liệu | AEG-OAP-H06 |
| Phiên bản | 0.1 |
| Ngày phát hành | 07/12/2026 |
| Trạng thái | 📝 Bản nháp. Các điểm ghi "Pháp chế xác nhận" phải đối chiếu văn bản gốc trước khi dùng làm baseline |
| Phân loại | Nội bộ |
| Tác giả | Han Dao (BA) |
| Người duyệt | Pháp chế · Compliance · InfoSec · DPO · Thanh toán quốc tế – chưa duyệt |
| Mục đích và phạm vi | Đối chiếu yêu cầu pháp lý và chuẩn ngành với thiết kế Module 4, chỉ ra khoảng trống chặn go-live |
| Chuẩn tham chiếu | Thông tư 64/2024/TT-NHNN · Swift CBPR+ / ISO 20022 · FATF Recommendation 16 (wire transfer) · ISO/IEC 29100 (privacy) · BABOK v3 *Assess Requirements Changes* |
| Thuật ngữ | [G02 Thuật ngữ và chữ viết tắt](../00-overview/G02-glossary.md) |

Ký hiệu: ✅ thiết kế đã đáp ứng · 🟡 đáp ứng một phần · ❌ chưa có · 🔎 Pháp chế xác nhận nội dung văn bản.

## 1. Văn bản và chuẩn áp dụng

| Nhóm | Văn bản / chuẩn | Áp dụng cho | Ghi chú |
|---|---|---|---|
| Open API | Thông tư 64/2024/TT-NHNN ngày 31/12/2024, hiệu lực 01/03/2025 – triển khai giao diện lập trình ứng dụng mở trong ngành ngân hàng | Toàn bộ Open API, quản lý TPP, nhật ký | Văn bản pháp lý chuyên ngành đầu tiên về Open API |
| An toàn dịch vụ trực tuyến | Thông tư 50/2024/TT-NHNN về an toàn, bảo mật dịch vụ trực tuyến 🔎 | Xác thực khách, SCA, ứng dụng | Pháp chế xác nhận điều khoản áp dụng cho Open API |
| Xác thực sinh trắc học | QĐ 2345/QĐ-NHNN về giải pháp an toàn thanh toán trực tuyến | Chuyển tiền online vượt ngưỡng | Dùng lại face match Module 1 |
| Phòng chống rửa tiền | Luật Phòng, chống rửa tiền 2022 (14/2022/QH15) và văn bản hướng dẫn 🔎 | Sàng lọc, báo cáo giao dịch, lưu hồ sơ | Áp dụng cho chuyển tiền điện tử |
| Ngoại hối | Pháp lệnh Ngoại hối và văn bản hướng dẫn về chuyển tiền ra nước ngoài 🔎 | Mục đích chuyển tiền, chứng từ, hạn mức | Pháp chế liệt kê văn bản hiện hành |
| Dữ liệu cá nhân | Luật Bảo vệ dữ liệu cá nhân 2025 (91/2025/QH15) và văn bản hướng dẫn | Consent, chia sẻ dữ liệu cho TPP | Đồng bộ với [P01](../01-ekyc/1.2-compliance-legal/P01-terms-privacy.md), [C12](../01-ekyc/1.2-compliance-legal/C12-consent-retention.md) |
| Chuẩn ngành | Swift CBPR+ (ISO 20022) | Lệnh chuyển tiền quốc tế | Giai đoạn song song MT/MX cho lệnh thanh toán kết thúc 22/11/2025 |
| Chuẩn quốc tế | FATF Recommendation 16 | Thông tin người chuyển, người nhận đi kèm lệnh | Ánh xạ vào trường pacs.008 ở [H03 §4](H03-api-data-dictionary.md) |

## 2. Thông tư 64/2024/TT-NHNN

| # | Nội dung | Nguồn | Thiết kế Aegis | Mức |
|---|---|---|---|---|
| OAP-C01 | Hiệu lực 01/03/2025; có điều khoản chuyển tiếp | Điều khoản thi hành, Điều 15 🔎 | Lộ trình MVP phải khớp mốc chuyển tiếp – Pháp chế đọc Điều 15 và chốt hạn | 🟡 D-OAP-02 |
| OAP-C02 | Danh mục Open API cơ bản chia theo nhóm (gồm nhóm truy vấn tỷ giá, lãi suất; nhóm dịch vụ ví điện tử…), đặc tả ở Phụ lục 01 | Điều 6, Phụ lục 01 | H03 §2 có nhóm công khai, account info, payment initiation. Chưa đối chiếu từng API với Phụ lục 01 | 🟡 REQ-OAP-12 |
| OAP-C03 | Một số Open API chỉ được cung cấp cho bên thứ ba là ngân hàng hoặc tổ chức cung ứng dịch vụ trung gian thanh toán | Điều 6 🔎 (các nguồn đánh số điểm khác nhau) | Bước "đúng loại tổ chức" khi onboarding TPP (H01 §5); scope gán theo loại TPP | ✅ RULE-OAP-06 |
| OAP-C04 | Ngân hàng ký hợp đồng với bên thứ ba, có cam kết bảo mật | Điều 8 | Bước ký hợp đồng trước khi cấp `client_id` (H01 §5) | ✅ |
| OAP-C05 | Ghi nhật ký sử dụng Open API, lưu tối thiểu 3 tháng, sao lưu tối thiểu 1 năm | Theo TT 64 | NFR-OAP-09: log online 3 tháng, lưu trữ 12 tháng (đề xuất 5 năm cho log thanh toán vì AML) | ✅ |
| OAP-C06 | Khách phải đồng ý trước khi bên thứ ba truy cập dữ liệu hoặc khởi tạo giao dịch | TT 64 🔎 + Luật 91/2025 | Consent có scope, thời hạn, thu hồi được (H01 §6.1) | ✅ |
| OAP-C07 | Công khai thông tin Open API trên trang thông tin điện tử của ngân hàng | TT 64 🔎 | Developer portal tối thiểu (danh mục, đặc tả, sandbox) – chưa có | ❌ REQ-OAP-13 |
| OAP-C08 | Tiêu chuẩn kỹ thuật, an toàn (mã hoá kênh, xác thực bên thứ ba) | Phụ lục 🔎 | TLS 1.2+, mTLS, OAuth 2.0, token gắn chứng thư | 🟡 cần đối chiếu Phụ lục |
| OAP-C09 | Báo cáo NHNN về triển khai Open API | TT 64 🔎 | Chưa có mẫu báo cáo | ❌ REQ-OAP-14 |

## 3. Swift ISO 20022 (CBPR+)

| # | Yêu cầu | Thiết kế | Mức |
|---|---|---|---|
| OAP-C10 | Từ 22/11/2025, lệnh thanh toán xuyên biên giới (MT103 → pacs.008, MT202 → pacs.009, MT202 COV) phải gửi bằng ISO 20022; MT trong phạm vi CBPR+ có thể bị từ chối | Payment Hub sinh pacs.008 gốc (H01 §7) | ✅ |
| OAP-C11 | Dữ liệu có cấu trúc: địa chỉ người chuyển, người nhận theo trường cấu trúc (không chỉ dòng tự do) | Ánh xạ `PstlAdr` có cấu trúc ở H03 §4; lệnh thiếu → REPAIR | 🟡 dữ liệu địa chỉ khách trong Core Banking đang là chuỗi tự do (D-OAP-06) |
| OAP-C12 | Mỗi lệnh có UETR để theo dõi trên Swift gpi | Sinh UUID v4, lưu và trả cho khách | ✅ |
| OAP-C13 | Nhận và xử lý pacs.002 (trạng thái), camt.054 (báo nợ / có) | H03 §4, Reconciliation dùng camt.054 | ✅ |
| OAP-C14 | Thông điệp không phải lệnh (ví dụ MT900/910, MT940/950) còn song song lâu hơn; MT101/pain.001 liên ngân hàng được gia hạn | Giai đoạn đầu Reconciliation vẫn nhận MT940 nếu ngân hàng đại lý chưa gửi camt.053 | 🟡 |

## 4. AML, sanctions và chuyển tiền

| # | Yêu cầu | Thiết kế | Mức |
|---|---|---|---|
| OAP-C15 | Sàng lọc người chuyển, người nhận, ngân hàng trung gian, quốc gia trước khi gửi lệnh | Bước SCREENING bắt buộc (H01 §8) | ✅ |
| OAP-C16 | Lệnh đi kèm đủ thông tin người chuyển và người nhận (FATF R.16) | Trường bắt buộc Dbtr, DbtrAcct, Cdtr, CdtrAcct trong pacs.008 | ✅ |
| OAP-C17 | Giải toả cảnh báo có lý do, người duyệt độc lập, lưu hồ sơ | Chỉ Compliance giải toả, lý do ≥ 20 ký tự, audit log | ✅ |
| OAP-C18 | Báo cáo giao dịch đáng ngờ, giao dịch chuyển tiền điện tử theo ngưỡng 🔎 | Event `pay.*` có đủ dữ liệu; mẫu báo cáo chưa có | ❌ REQ-OAP-15 |
| OAP-C19 | Chuyển tiền ra nước ngoài phải đúng mục đích được phép, có chứng từ 🔎 | Trường mục đích + tải chứng từ; danh mục mục đích chờ Pháp chế | 🟡 D-OAP-07 |

## 5. Dữ liệu cá nhân khi chia sẻ cho TPP

| Yêu cầu | Thiết kế |
|---|---|
| Đồng ý rõ ràng, cụ thể từng mục đích | Màn consent liệt kê tên TPP, dữ liệu, mục đích, thời hạn |
| Rút lại đồng ý dễ như khi đồng ý | Khách thu hồi trong app ngân hàng, hiệu lực ngay; token liên quan bị thu hồi |
| Tối thiểu hoá dữ liệu | Scope chỉ trả trường cần thiết; không trả CCCD, ảnh khuôn mặt qua Open API |
| Ghi nhận ai truy cập dữ liệu gì | Nhật ký API theo `consentId`, `client_id`, tài khoản (OAP-C05) |

## 6. Tổng hợp khoảng trống chặn go-live

| Mã | Khoảng trống | Chủ trì |
|---|---|---|
| REQ-OAP-12 | Đối chiếu từng Open API với Phụ lục 01 TT 64 | BA + Pháp chế |
| REQ-OAP-13 | Trang công khai danh mục và đặc tả Open API | PO + Tech Lead |
| REQ-OAP-14 | Mẫu báo cáo NHNN về Open API | Pháp chế |
| REQ-OAP-15 | Báo cáo AML cho chuyển tiền điện tử | Compliance |
| D-OAP-02 | Mốc chuyển tiếp TT 64 (Điều 15) | Pháp chế |
| D-OAP-06 | Chuẩn hoá địa chỉ có cấu trúc cho CBPR+ | Tech Lead + Vận hành |
| D-OAP-07 | Danh mục mục đích chuyển tiền và chứng từ | Pháp chế + Thanh toán quốc tế |

## Kiểm soát tài liệu

### Tài liệu tham chiếu

| Mã | Tài liệu |
|---|---|
| P01 | [P01 · Điều khoản, quyền riêng tư và cơ sở pháp lý – Module 1 eKYC](../01-ekyc/1.2-compliance-legal/P01-terms-privacy.md) |
| C12 | [C12 · Rút lại đồng ý & lưu trữ dữ liệu](../01-ekyc/1.2-compliance-legal/C12-consent-retention.md) |
| H03 | [H03 · Open API & Payment Hub – đặc tả API, ánh xạ ISO 20022 và từ điển dữ liệu (thiết kế đề xuất)](H03-api-data-dictionary.md) |

Chuẩn quốc tế: xem trường *Chuẩn tham chiếu* ở đầu trang.

### Lịch sử phiên bản

| Phiên bản | Ngày | Người sửa | Commit | Thay đổi |
|---|---|---|---|---|
| 0.1 | 07/12/2026 | Han Dao | — | Bản đầu: 8 nhóm văn bản, 19 điểm đối chiếu (TT 64/2024, Swift CBPR+, AML, ngoại hối, dữ liệu cá nhân), 7 khoảng trống chặn go-live |

### Phê duyệt

| Vai trò | Người | Ngày | Kết luận |
|---|---|---|---|
| BA (soạn) | Han Dao | 07/12/2026 | Trình duyệt |
| Pháp chế |  |  |  |
| Compliance |  |  |  |
| InfoSec |  |  |  |
| DPO |  |  |  |
| Thanh toán quốc tế |  |  |  |
