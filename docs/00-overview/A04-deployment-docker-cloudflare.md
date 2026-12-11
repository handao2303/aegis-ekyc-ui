# A04 · Triển khai Aegis bằng Docker, Postgres và Cloudflare Tunnel

| | |
|---|---|
| Mã tài liệu | AEG-GEN-A04 |
| Phiên bản | 0.1 |
| Ngày phát hành | 11/12/2026 |
| Trạng thái | 🔧 Chạy được trên máy Mac · chờ Kiến trúc sư, Bảo mật duyệt |
| Phân loại | Nội bộ |
| Tác giả | Han Dao (BA) |
| Người duyệt | Kiến trúc sư · Bảo mật thông tin – chưa duyệt |
| Mục đích và phạm vi | Chạy đủ bộ Aegis (giao diện, ekyc-service, reconciliation-service, Postgres) trên một máy bằng Docker Compose và mở link https cho điện thoại qua Cloudflare Tunnel; vận hành hằng ngày, sao lưu, xử lý sự cố |
| Chuẩn tham chiếu | Mô hình C4 (Deployment) · ISO/IEC/IEEE 42010 · The Twelve-Factor App (cấu hình qua biến môi trường) · OWASP ASVS 4.0 V14 (cấu hình) |
| Thuật ngữ | [G02 Thuật ngữ và chữ viết tắt](G02-glossary.md) |
| Kiến trúc tổng thể | [A01](A01-solution-overview.md) |
| Mã nguồn | [`docker-compose.yml`](../../docker-compose.yml) · [`docker/`](../../docker) · [`server/Dockerfile`](../../server/Dockerfile) · [`services/reconciliation/Dockerfile`](../../services/reconciliation/Dockerfile) · [`scripts/stack.mjs`](../../scripts/stack.mjs) · [`server/src/sqldb.ts`](../../server/src/sqldb.ts) |

## 1. Kiến trúc triển khai

```mermaid
flowchart TB
    phone["Điện thoại khách<br/>trình duyệt"] --> cf
    staff["Nhân viên<br/>Compliance, Vận hành, Đối soát"] --> cf
    cf["Cloudflare Tunnel<br/>https://…trycloudflare.com"]
    subgraph mac["Máy Mac · Docker Compose (mạng nội bộ aegis_default)"]
        tunnel["tunnel<br/>cloudflared"] --> web
        web["web · Caddy<br/>mật khẩu demo, giao diện tĩnh,<br/>API Gateway gắn X-Gateway-Auth"]
        web -->|"/ekyc-api/*"| ekyc["ekyc<br/>Node.js 24 · cổng 8787"]
        web -->|"/rec-api/*"| rec["rec<br/>Node.js 24 · cổng 8788"]
        ekyc --> db[("db · Postgres 16<br/>aegis_ekyc · aegis_rec<br/>volume pgdata")]
        rec --> db
    end
    cf --> tunnel
    laptop["Trình duyệt trên Mac<br/>http://localhost:8080"] --> web
```

| Container | Ảnh | Vai trò | Mở ra ngoài |
|---|---|---|---|
| `db` | `postgres:16-alpine` | Hai database riêng: `aegis_ekyc` (18 bảng), `aegis_rec` (20 bảng). Dữ liệu nằm trên volume `pgdata` | Chỉ `127.0.0.1:5432` để xem bảng |
| `ekyc` | build từ `server/` | eKYC, Compliance, mở tài khoản Core Banking (mô phỏng), job nền mỗi 10 giây | Không |
| `rec` | build từ `services/reconciliation/` | Đối soát, bút toán GL, Hạn mức | Không |
| `web` | build từ `docker/web.Dockerfile` | Caddy: phát giao diện Next.js đã build, chuyển `/ekyc-api`, `/rec-api` vào service, hỏi mật khẩu demo | `localhost:8080` |
| `tunnel` | `cloudflare/cloudflared` | Mở link https tạm cho `web` | Qua Cloudflare |

**Nguyên tắc**
- Chỉ `web` nhận yêu cầu từ ngoài. Hai service và Postgres chỉ nói chuyện trong mạng nội bộ của Docker.
- Service chạy chế độ production: chỉ tin danh tính nhân viên (`x-staff-id`) khi yêu cầu có `X-Gateway-Auth` đúng bí mật dùng chung (G-SE-01). Caddy luôn ghi đè header này, người dùng không tự khai được.
- Mọi bí mật nằm trong `.env` (không đưa lên Git), sinh ngẫu nhiên bằng `npm run stack:init`.
- Mỗi service sở hữu database riêng, không đọc bảng của service kia.

## 2. Cần chuẩn bị (một lần)

1. Cài **Docker Desktop for Mac** và mở nó lên (biểu tượng cá voi trên thanh menu).
2. Cài **Node.js 22 trở lên** (để chạy lệnh `npm run stack:*`; bản thân hệ thống chạy Node 24 trong container).
3. Lấy mã nguồn: `git clone https://github.com/handao2303/aegis-ekyc-ui.git && cd aegis-ekyc-ui`.

## 3. Chạy

```bash
npm run stack:up
```

Lệnh này:
1. Tạo `.env` với mật khẩu Postgres, bí mật gateway, muối băm số CCCD và mật khẩu demo ngẫu nhiên (chỉ khi chưa có).
2. Build 3 ảnh (lần đầu mất vài phút), chạy Postgres → hai service → web, chờ tất cả báo khoẻ (`/health`).
3. Bật Cloudflare Tunnel và in ra:

```
=== Aegis đang chạy ===
Trên máy này : http://localhost:8080/
Điện thoại   : https://xxxx-yyyy.trycloudflare.com/app/   (mạng nào cũng được)
Đăng nhập    : aegis / sen-1a2b3c
Nhân viên    : /compliance/ · /account-opening/ · /reconciliation/ · /credit-limit/
```

Lần chạy đầu, mỗi service tạo dữ liệu mẫu (hàng đợi Compliance, quy tắc đối soát, CIF Core Banking cho TD-08, TD-20 → TD-23, TD-29).

## 4. Dùng trên điện thoại

1. Mở link `…trycloudflare.com/app/` trên điện thoại (4G hay Wi-Fi đều được), nhập tên `aegis` và mật khẩu demo.
2. Chọn hồ sơ mẫu TD-01 → TD-29 ở góc màn hình, đi hết luồng. Mã OTP hiện ngay trên màn hình vì bản demo chưa nối SMS thật (`AEGIS_SANDBOX=1`).
3. Trên Mac mở `/compliance/`: hồ sơ REFER vừa gửi từ điện thoại xuất hiện trong hàng đợi. Duyệt xong, điện thoại bấm "Kiểm tra kết quả" sẽ thấy tài khoản.
4. `/account-opening/` hiện hồ sơ đang chờ Core Banking (thử TD-17, TD-18).

Link tạm đổi mỗi lần khởi động lại `tunnel`. Xem lại link: `npm run stack:url`.

## 5. Vận hành hằng ngày

| Việc | Lệnh |
|---|---|
| Bật / cập nhật sau khi `git pull` | `npm run stack:up` (build lại phần đổi) |
| Xem link, mật khẩu | `npm run stack:url` |
| Xem log | `npm run stack:logs` |
| Tắt (giữ dữ liệu) | `npm run stack:down` |
| Xem bảng dữ liệu | TablePlus/DBeaver tới `127.0.0.1:5432`, user `aegis`, mật khẩu `POSTGRES_PASSWORD` trong `.env`, database `aegis_ekyc` hoặc `aegis_rec` |
| Vào psql | `docker compose exec db psql -U aegis aegis_ekyc` |
| Xoá sạch dữ liệu, chạy lại từ đầu | `docker compose down -v` rồi `npm run stack:up` (mất toàn bộ dữ liệu) |

## 6. Sao lưu và khôi phục

```bash
# Sao lưu (nên chạy trước khi cập nhật lớn)
docker compose exec -T db pg_dump -U aegis -Fc aegis_ekyc > backup-ekyc-$(date +%F).dump
docker compose exec -T db pg_dump -U aegis -Fc aegis_rec  > backup-rec-$(date +%F).dump

# Khôi phục
docker compose exec -T db pg_restore -U aegis -d aegis_ekyc --clean < backup-ekyc-2026-12-11.dump
```

File sao lưu có dữ liệu cá nhân (dạng mô phỏng): không đưa lên Git, không gửi qua chat.

## 7. Postgres trong code

- `server/src/sqldb.ts` (bản sao giống hệt ở `services/reconciliation/src/`) chọn driver theo `DB_PATH`: đường dẫn file → SQLite; `postgres://…` → Postgres.
- Code nghiệp vụ gọi DB đồng bộ. Driver Postgres chạy thư viện `pg` trong một worker thread và chờ bằng `Atomics.wait`, nên các câu SQL chạy tuần tự trên một kết nối và giao dịch giữ đúng ngữ nghĩa như SQLite.
- SQL viết chung cho cả hai (`?`, `ON CONFLICT`, `RETURNING`). Driver chỉ đổi: `?` → `$n`; `INTEGER` → `BIGINT` (thời gian ms); `AUTOINCREMENT` → `BIGSERIAL`; trigger chặn sửa xoá (audit, quyết định, bút toán đã hạch toán) → hàm PL/pgSQL; thông báo lỗi trùng khoá về cùng dạng với SQLite.
- Test chạy trên cả hai: `npm test --prefix server` (SQLite) và `TEST_DATABASE_URL=postgres://… npm test --prefix server` (mỗi test một schema riêng). GitHub Actions ([`ci.yml`](../../.github/workflows/ci.yml)) chạy cả hai cho mọi PR và build thử 3 ảnh Docker.
- Đánh đổi đã chấp nhận: một kết nối cho mỗi service, xử lý tuần tự. Đủ cho demo và UAT; khi cần tải lớn thì chuyển tầng truy cập DB sang bất đồng bộ với pool kết nối (mục 10).

## 8. Bảo mật của bản demo

| Rủi ro | Biện pháp hiện có |
|---|---|
| Người lạ có link tunnel | Mật khẩu demo (HTTP Basic Auth) ở Caddy cho toàn bộ trang và API |
| Tự khai danh tính nhân viên | Service bỏ qua `x-staff-id` nếu thiếu `X-Gateway-Auth`; Caddy ghi đè header này |
| Lộ bí mật | `.env` sinh ngẫu nhiên, quyền 600, nằm trong `.gitignore` |
| Truy cập trực tiếp Postgres | Chỉ mở `127.0.0.1`, không mở ra mạng hay tunnel |
| Dữ liệu thật | **Không nhập CCCD, ảnh, số điện thoại thật.** Chỉ dùng hồ sơ mẫu TD-01 → TD-29 |

Danh tính nhân viên vẫn là chọn từ danh sách (thay cho SSO). Đây là bản UAT, không phải production.

## 9. Xử lý sự cố

| Hiện tượng | Nguyên nhân thường gặp | Cách xử lý |
|---|---|---|
| `Cannot connect to the Docker daemon` | Docker Desktop chưa mở | Mở Docker Desktop, chờ biểu tượng hết nhấp nháy |
| `port is already allocated` (5432 hoặc 8080) | Máy đang chạy Postgres hoặc app khác | Đổi `POSTGRES_PORT` / `WEB_PORT` trong `.env` |
| Không in được link điện thoại | Tunnel chưa kịp lên | `npm run stack:url` sau 10–20 giây; xem `docker compose logs tunnel` |
| Trang báo "Chế độ demo · dữ liệu mẫu" | Trình duyệt nhớ lựa chọn tắt backend | Thêm `?api=on` vào cuối link một lần |
| `ekyc` hoặc `rec` không khoẻ | Lỗi kết nối Postgres | `docker compose logs ekyc`; kiểm tra `db` đã healthy |

## 10. Từ bản demo lên production

| Hạng mục | Bản demo (A04) | Production (A01) |
|---|---|---|
| Nơi chạy | Docker Compose trên Mac | Cloud Run / Kubernetes, nhiều bản chạy song song |
| Postgres | Container + volume | Cloud SQL / RDS có sao lưu tự động, PITR, mã hoá |
| Truy cập DB | Một kết nối, tuần tự | Bất đồng bộ, pool kết nối |
| Đăng nhập nhân viên | Chọn từ danh sách | SSO ở API Gateway |
| Link | trycloudflare tạm | Tên miền riêng, named tunnel hoặc load balancer, WAF |
| OTP | Hiện trên màn hình | SMS Gateway thật (`AEGIS_SANDBOX=0`) |
| Triển khai | `npm run stack:up` | CI build ảnh → registry → deploy có health check, rollback |

## 11. Kiểm soát tài liệu

### Tài liệu tham chiếu

| Mã | Tài liệu |
|---|---|
| A01 | [Tổng quan giải pháp](A01-solution-overview.md) |
| A03 | [Đặc tả API](../01-ekyc/1.6-api-data/A03-api-specification.md) |
| C19 | [Tích hợp Core Banking](../01-ekyc/1.1-business/C19-core-banking-integration.md) |

### Lịch sử phiên bản

| Phiên bản | Ngày | Người sửa | Commit | Thay đổi |
|---|---|---|---|---|
| 0.1 | 11/12/2026 | Han Dao | — | Bản đầu: Docker Compose 5 container, Postgres cho hai service, Cloudflare Tunnel, mật khẩu demo, CI |

### Phê duyệt

| Vai trò | Người | Ngày | Kết luận |
|---|---|---|---|
| BA (soạn) | Han Dao | 11/12/2026 | Trình duyệt |
| Kiến trúc sư | | | |
| Bảo mật | | | |
