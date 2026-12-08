# H01 · Open API & Payment Hub – bối cảnh, kiến trúc và luồng nghiệp vụ

| | |
|---|---|
| Mã tài liệu | AEG-OAP-H01 |
| Phiên bản | 0.1 |
| Ngày phát hành | 07/12/2026 |
| Trạng thái | 📝 Bản nháp đề xuất. Chưa có baseline BRD; 8 điểm chờ quyết định ở [H02 §3](H02-requirements-gap-rtm.md) |
| Phân loại | Nội bộ |
| Tác giả | Han Dao (BA) |
| Người duyệt | Product Owner · Thanh toán quốc tế · Compliance · InfoSec · Tech Lead – chưa duyệt |
| Mục đích và phạm vi | Mô tả bối cảnh, kiến trúc API Gateway / ESB / Payment Hub, luồng OAuth2 consent và luồng chuyển tiền nội địa, quốc tế theo ISO 20022 |
| Chuẩn tham chiếu | C4 model (context, container) · BPMN 2.0 · UML 2.5 (sequence, state) · ISO 20022 (pacs.008, pacs.002, camt.054) · Swift CBPR+ · RFC 6749 (OAuth 2.0) · RFC 7636 (PKCE) · RFC 8705 (OAuth 2.0 mTLS) · BABOK v3 |
| Thuật ngữ | [G02 Thuật ngữ và chữ viết tắt](../00-overview/G02-glossary.md) |
| Epic | [SCRUM-88](https://baohandao2303.atlassian.net/browse/SCRUM-88) "[Aegis] Open API & Payment Hub" · 12 story SCRUM-89 → SCRUM-100 · trang Confluence [Module 4](https://baohandao2303.atlassian.net/wiki/spaces/SCRUM/pages/18513922) |
| Bộ tài liệu | H01 luồng · [H02](H02-requirements-gap-rtm.md) yêu cầu, quyết định, RTM · [H03](H03-api-data-dictionary.md) API, ánh xạ ISO 20022, dữ liệu · [H04](H04-nfr-kpi.md) NFR, KPI · [H05](H05-test-plan-cases.md) kiểm thử, SIT, UAT · [H06](H06-compliance-mapping.md) tuân thủ |

## 1. Bối cảnh và mục tiêu

Module 4 mở rộng Aegis từ 3 module nội bộ sang **kênh mở cho bên thứ ba** và **thanh toán quốc tế**. Có ba lý do:

| Động lực | Nội dung | Hệ quả cho Aegis |
|---|---|---|
| Thông tư 64/2024/TT-NHNN (hiệu lực 01/03/2025) | Văn bản đầu tiên quy định trực tiếp việc triển khai Open API trong ngành ngân hàng: danh mục Open API cơ bản, hợp đồng với bên thứ ba, nhật ký sử dụng API | Cần **Open API Gateway**, quản lý bên thứ ba (TPP) và **consent** của khách. Đối chiếu chi tiết ở [H06](H06-compliance-mapping.md) |
| Swift kết thúc giai đoạn song song MT/MX ngày 22/11/2025 | Lệnh thanh toán xuyên biên giới giữa các tổ chức tài chính (MT103, MT202…) phải gửi bằng ISO 20022 (pacs.008, pacs.009) theo CBPR+ | Payment Hub phải **sinh pacs.008 gốc**, không chuyển đổi từ MT103 |
| Luồng thanh toán đang rời rạc | Mỗi kênh (app, quầy, đối tác) gọi thẳng Core Banking hoặc qua ESB với định dạng riêng | Gom về **Payment Hub**: một nơi kiểm tra, sàng lọc, định tuyến và theo dõi trạng thái |

**Mục tiêu đo được** (chi tiết ở [H04](H04-nfr-kpi.md)): STP rate chuyển tiền quốc tế ≥ 85%; 100% lệnh quốc tế đi bằng pacs.008; Open API p95 < 800 ms; 0 lệnh bị thực hiện hai lần do gửi lại.

## 2. Phạm vi

| Trong phạm vi (MVP) | Ngoài phạm vi |
|---|---|
| Open API **công khai**: tỷ giá, lãi suất, mạng lưới chi nhánh / ATM | Trade finance (L/C, nhờ thu) |
| Open API **có consent**: truy vấn số dư, lịch sử giao dịch tài khoản thanh toán | Mua bán ngoại tệ kỳ hạn, giao dịch FX dealing |
| Open API **khởi tạo thanh toán** (payment initiation) nội địa qua NAPAS 247 | Nhận tiền quốc tế đến (inbound pacs.008) – giai đoạn 2 |
| Chuyển tiền quốc tế đi (outbound) qua Swift bằng pacs.008, nhận pacs.002 và camt.054 | Thanh toán thẻ (thuộc Module 3) |
| Payment Hub: kiểm tra, sàng lọc cấm vận, định tuyến, hàng đợi sửa lệnh (repair queue) | Developer portal tự phục vụ hoàn chỉnh – MVP onboarding TPP thủ công |

## 3. Vai trò

| Vai trò | Làm gì | Màn hình / kênh |
|---|---|---|
| Khách hàng | Cấp, xem, thu hồi consent; xác nhận lệnh bằng SCA (OTP, sinh trắc học) | App ngân hàng, trang authorize |
| TPP (bên thứ ba) | Ngân hàng khác hoặc tổ chức trung gian thanh toán gọi Open API theo hợp đồng | Ứng dụng của TPP |
| Quản trị Open API | Đăng ký TPP, cấp `client_id`, chứng thư mTLS, gán scope, hạn mức gọi | Admin console |
| Vận hành thanh toán (Maker) | Sửa lệnh lỗi dữ liệu trong repair queue | Payment Hub console |
| Kiểm soát viên (Checker) | Duyệt lệnh đã sửa, lệnh vượt ngưỡng | Payment Hub console |
| Compliance | Xử lý cảnh báo sanctions / AML: giải toả (false positive) hoặc từ chối | Hàng đợi screening |
| Hệ thống ngoài | Core Banking (qua ESB), NAPAS, Swift, sanctions screening, fraud engine | Tích hợp |

## 4. Kiến trúc (C4 – container)

```mermaid
flowchart LR
    TPP["TPP app<br/>(ngân hàng, trung gian thanh toán)"]
    APP["App Aegis<br/>(kênh của ngân hàng)"]
    subgraph EDGE["Vùng biên (DMZ)"]
        GW["API Gateway<br/>OAuth2 · mTLS · rate limit · log"]
        AS["Authorization Server<br/>token · consent · SCA"]
    end
    subgraph CORE["Vùng nội bộ"]
        OAS["open-api-service<br/>consent · account info"]
        PH["payment-hub<br/>validate · screen · route · state"]
        ESB["ESB<br/>adapter SOAP / ISO 8583 / MQ"]
        CBS[("Core Banking")]
        SCR["Sanctions screening<br/>+ fraud engine"]
        K[["Kafka<br/>pay.* · oapi.*"]]
        REC["reconciliation-service<br/>(Module 2)"]
    end
    subgraph EXT["Hạ tầng thanh toán"]
        NAP["NAPAS 247<br/>ISO 20022"]
        SW["Swift<br/>CBPR+ pacs.008"]
    end
    TPP -- "HTTPS + mTLS" --> GW
    APP --> GW
    GW --> AS
    GW --> OAS
    GW --> PH
    OAS --> ESB
    PH --> SCR
    PH --> ESB
    ESB --> CBS
    PH --> NAP
    PH --> SW
    PH -- "publish" --> K
    OAS -- "publish" --> K
    K -- "subscribe" --> REC
```

### 4.1 API Gateway, ESB và Payment Hub khác nhau thế nào

Ba thành phần đều "nằm giữa", nên dễ nhầm. Mỗi cái giải một bài toán riêng:

| | API Gateway | ESB | Payment Hub |
|---|---|---|---|
| Giải bài toán | Cho **bên ngoài** gọi vào an toàn | Cho **hệ thống nội bộ** nói chuyện với nhau, nhất là hệ thống cũ | **Điều phối nghiệp vụ thanh toán** từ đầu đến cuối |
| Hướng lưu lượng | North-south (ngoài ↔ trong) | East-west (trong ↔ trong) | Từ mọi kênh → mọi hạ tầng thanh toán |
| Việc chính | Xác thực OAuth2, mTLS, rate limit, định tuyến, ghi log API | Chuyển đổi định dạng (SOAP, ISO 8583, MQ, file), adapter vào Core Banking | Kiểm tra lệnh, sàng lọc sanctions, tỷ giá, cut-off, định tuyến NAPAS / Swift, theo dõi trạng thái, repair |
| Có logic nghiệp vụ không | Không | Hạn chế (chỉ chuyển đổi) | Có – là nơi đặt quy tắc thanh toán |
| Ví dụ trong Aegis | Kiểm tra token có scope `payments:write` | Gọi lệnh hold tiền trên Core Banking | Từ chối lệnh sau cut-off, sinh pacs.008 có UETR |

**Hướng kiến trúc:** dịch vụ mới (open-api-service, payment-hub) là microservice, giao tiếp bằng REST và event trên Kafka. ESB **chỉ giữ vai trò adapter vào Core Banking**, không thêm logic nghiệp vụ mới vào ESB (D-OAP-04).

## 5. Luồng 1 – Đăng ký bên thứ ba (TPP onboarding)

```mermaid
flowchart LR
    A(["TPP gửi hồ sơ"]) --> B{"Đúng loại tổ chức<br/>được phép theo TT 64?"}
    B -- "Không" --> X(["Từ chối"])
    B -- "Có" --> C["Thẩm định: pháp lý, an toàn thông tin,<br/>đánh giá rủi ro"]
    C --> D["Ký hợp đồng và cam kết bảo mật"]
    D --> E["Cấp client_id, chứng thư mTLS,<br/>scope, hạn mức gọi API"]
    E --> F["Kiểm thử trên sandbox"]
    F --> G(["Kích hoạt production"])
```

Trạng thái TPP: `PENDING_REVIEW → APPROVED → ACTIVE → SUSPENDED → TERMINATED`. Khi `SUSPENDED` hoặc `TERMINATED`, mọi token của TPP bị thu hồi ngay (RULE-OAP-07).

## 6. Luồng 2 – Khách cấp consent (OAuth 2.0 authorization code + PKCE)

Khách không bao giờ nhập mật khẩu ngân hàng vào ứng dụng của TPP. TPP chuyển khách sang trang của ngân hàng để đăng nhập và đồng ý.

```mermaid
sequenceDiagram
    autonumber
    actor C as Khách hàng
    participant T as TPP app
    participant AS as Authorization Server
    participant GW as API Gateway
    participant OAS as open-api-service
    T->>AS: Tạo consent (scope accounts:read, thời hạn 90 ngày) qua mTLS
    AS-->>T: consentId (AWAITING_AUTHORISATION)
    T->>C: Chuyển hướng sang trang authorize (code_challenge PKCE)
    C->>AS: Đăng nhập + SCA (OTP / sinh trắc học)
    AS->>C: Màn hình consent: ai xin, xin gì, bao lâu
    C->>AS: Đồng ý, chọn tài khoản
    AS-->>T: authorization code (qua redirect_uri đã đăng ký)
    T->>AS: Đổi code lấy token (code_verifier + chứng thư mTLS)
    AS-->>T: access_token gắn chứng thư (5 phút) + refresh_token
    T->>GW: GET /accounts/{id}/balances (Bearer token + mTLS)
    GW->>GW: Token hợp lệ? scope đúng? chứng thư khớp token?
    GW->>OAS: Chuyển tiếp
    OAS->>OAS: Consent còn AUTHORISED và gồm tài khoản này?
    OAS-->>T: Số dư
```

**Vì sao cần cả OAuth2 và mTLS:**
- **OAuth2** trả lời "TPP được khách cho phép làm gì" (scope, consent, thời hạn).
- **mTLS** trả lời "đúng là TPP này đang gọi" bằng chứng thư hai chiều. Token được **gắn với chứng thư** (RFC 8705), nên token bị lộ cũng không dùng được từ máy khác.

### 6.1 Vòng đời consent

```mermaid
stateDiagram-v2
    [*] --> AWAITING_AUTHORISATION: TPP tạo yêu cầu
    AWAITING_AUTHORISATION --> AUTHORISED: Khách đồng ý + SCA
    AWAITING_AUTHORISATION --> REJECTED: Khách từ chối / quá 10 phút
    AUTHORISED --> REVOKED: Khách hoặc TPP thu hồi
    AUTHORISED --> EXPIRED: Hết thời hạn
    AUTHORISED --> REVOKED: TPP bị đình chỉ
    REJECTED --> [*]
    REVOKED --> [*]
    EXPIRED --> [*]
```

## 7. Luồng 3 – Chuyển tiền quốc tế đi (pacs.008 qua Swift)

```mermaid
sequenceDiagram
    autonumber
    participant T as TPP / App
    participant GW as API Gateway
    participant PH as payment-hub
    participant SCR as Sanctions + Fraud
    participant ESB as ESB → Core Banking
    participant SW as Swift
    participant K as Kafka
    T->>GW: POST /payments/international (x-idempotency-key)
    GW->>PH: Token + scope payments:write hợp lệ
    PH->>PH: Key đã dùng? → trả lại kết quả cũ, không tạo lệnh mới
    PH->>PH: Validate: BIC, IBAN / số TK, mục đích chuyển tiền, chứng từ, cut-off
    PH->>PH: Báo giá tỷ giá, phí (ChrgBr = SHAR / DEBT / CRED)
    PH->>T: 201 RECEIVED + yêu cầu SCA
    T->>PH: Khách xác nhận SCA
    PH->>SCR: Sàng lọc người nhận, ngân hàng nhận, quốc gia
    alt Trùng danh sách cấm vận (hit)
        SCR-->>PH: HIT
        PH->>PH: ON_HOLD_COMPLIANCE (Compliance xử lý)
    else Không trùng
        PH->>ESB: Hold tiền + phí trên tài khoản khách
        ESB-->>PH: Hold thành công
        PH->>PH: Sinh pacs.008 (UETR, EndToEndId)
        PH->>SW: Gửi pacs.008
        SW-->>PH: pacs.002 ACSP / ACSC hoặc RJCT
        PH->>ESB: Hạch toán (ACSC) hoặc nhả hold (RJCT)
    end
    PH-)K: pay.payment.status-changed
    K-)K: reconciliation-service và notification nhận event
```

**Hai mã định danh quan trọng:**
- **EndToEndId** do bên khởi tạo đặt, đi suốt chuỗi để đối soát.
- **UETR** (UUID v4) theo dõi lệnh qua mọi ngân hàng trung gian trên Swift gpi.

Payment Hub lưu cả hai và không bao giờ sinh hai pacs.008 cho cùng một `x-idempotency-key` (RULE-OAP-02).

### 7.1 Luồng chuyển tiền nội địa (NAPAS 247)

Giống luồng quốc tế nhưng **không có** bước tỷ giá và chứng từ mục đích chuyển tiền. Lệnh đi NAPAS 247 theo chuẩn ISO 20022, nhận phản hồi đồng bộ trong vài giây. Lệnh online vượt ngưỡng sinh trắc học theo QĐ 2345/QĐ-NHNN phải xác thực khuôn mặt (dùng lại kết quả face match của Module 1).

## 8. Vòng đời lệnh thanh toán

```mermaid
stateDiagram-v2
    [*] --> RECEIVED: API nhận lệnh
    RECEIVED --> REJECTED: Sai dữ liệu không sửa được
    RECEIVED --> AWAITING_SCA: Hợp lệ
    AWAITING_SCA --> CANCELLED: Khách không xác nhận / hết 5 phút
    AWAITING_SCA --> SCREENING: SCA thành công
    SCREENING --> ON_HOLD_COMPLIANCE: Có hit
    ON_HOLD_COMPLIANCE --> SCREENING: Compliance giải toả
    ON_HOLD_COMPLIANCE --> REJECTED: Compliance từ chối
    SCREENING --> REPAIR: Thiếu dữ liệu bắt buộc CBPR+
    REPAIR --> SCREENING: Maker sửa, Checker duyệt
    SCREENING --> SENT: Hold tiền + gửi pacs.008
    SENT --> SETTLED: pacs.002 ACSC
    SENT --> REJECTED: pacs.002 RJCT (nhả hold)
    SETTLED --> RETURNED: Ngân hàng nhận trả lại (pacs.004)
    REJECTED --> [*]
    CANCELLED --> [*]
    SETTLED --> [*]
    RETURNED --> [*]
```

| Quy tắc | Chi tiết |
|---|---|
| Không gửi khi chưa hold | Chỉ chuyển `SENT` sau khi Core Banking xác nhận hold đủ tiền + phí (RULE-OAP-03) |
| Repair four-eyes | Người sửa lệnh không được duyệt chính lệnh đó (SoD, RULE-OAP-05) |
| Giải toả sanctions | Chỉ Compliance; bắt buộc nhập lý do ≥ 20 ký tự, ghi audit log |
| Hủy sau khi gửi | Không hủy trực tiếp; gửi yêu cầu thu hồi (camt.056) và chờ ngân hàng nhận trả lời – giai đoạn 2 |

## 9. Kết nối với 3 module hiện có

| Module | Kết nối | Cách |
|---|---|---|
| 1 · eKYC | Chỉ khách đã định danh (`customer.verified`) mới cấp consent và khởi tạo thanh toán; dùng lại face match cho SCA vượt ngưỡng | Event + API |
| 2 · Reconciliation | Đối soát lệnh đã gửi với camt.054 (báo có / báo nợ) và camt.053 (sao kê) của ngân hàng đại lý, NAPAS | Event `pay.payment.status-changed` + file ISO 20022 |
| 3 · Credit Limit | Không phụ thuộc trực tiếp. Thanh toán thẻ vẫn đi ISO 8583 qua Module 3 | — |

## Kiểm soát tài liệu

### Tài liệu tham chiếu

| Mã | Tài liệu |
|---|---|
| H02 | [H02 · Open API & Payment Hub – yêu cầu, quyết định chờ chốt & RTM](H02-requirements-gap-rtm.md) |
| H03 | [H03 · Open API & Payment Hub – đặc tả API, ánh xạ ISO 20022 và từ điển dữ liệu (thiết kế đề xuất)](H03-api-data-dictionary.md) |
| H04 | [H04 · Open API & Payment Hub – yêu cầu phi chức năng & KPI](H04-nfr-kpi.md) |
| H05 | [H05 · Open API & Payment Hub – kế hoạch kiểm thử, test case, SIT và UAT](H05-test-plan-cases.md) |
| H06 | [H06 · Open API & Payment Hub – đối chiếu tuân thủ (TT 64/2024, Swift ISO 20022, AML, dữ liệu cá nhân)](H06-compliance-mapping.md) |

Chuẩn quốc tế: xem trường *Chuẩn tham chiếu* ở đầu trang.

### Lịch sử phiên bản

| Phiên bản | Ngày | Người sửa | Commit | Thay đổi |
|---|---|---|---|---|
| 0.1 | 07/12/2026 | Han Dao | — | Bản đầu: bối cảnh TT 64/2024 và Swift CBPR+, phạm vi MVP, C4 container, so sánh API Gateway / ESB / Payment Hub, 3 luồng (TPP onboarding, OAuth2 consent, chuyển tiền quốc tế), 3 máy trạng thái |

### Phê duyệt

| Vai trò | Người | Ngày | Kết luận |
|---|---|---|---|
| BA (soạn) | Han Dao | 07/12/2026 | Trình duyệt |
| Product Owner |  |  |  |
| Thanh toán quốc tế |  |  |  |
| Compliance |  |  |  |
| InfoSec |  |  |  |
| Tech Lead |  |  |  |
