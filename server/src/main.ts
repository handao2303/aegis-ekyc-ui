/* Khởi chạy ekyc-service: npm start (cổng 8787). Dữ liệu: server/data/aegis.db, hoặc Postgres khi DB_PATH=postgres://… (Docker) */
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Db } from "./db.ts";
import { isPostgresUrl } from "./sqldb.ts";
import { EkycService } from "./service.ts";
import { createApp } from "./http.ts";
import { seedIfEmpty } from "./seed.ts";
import { runJobs } from "./jobs.ts";

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? "0.0.0.0"; // 0.0.0.0 để iPhone cùng Wi-Fi gọi được
const DB_PATH = process.env.DB_PATH ?? fileURLToPath(new URL("../data/aegis.db", import.meta.url));
const DEV = process.env.NODE_ENV !== "production";

const svc = new EkycService(new Db(DB_PATH), process.env.ID_HASH_SALT ?? "aegis-dev-salt");
if (seedIfEmpty(svc)) console.log("Đã tạo dữ liệu mẫu");

const resetDb = () => {
  if (isPostgresUrl(DB_PATH)) {
    // Postgres: xoá toàn bộ bảng của database này rồi tạo lại lược đồ
    svc.db.run("DROP SCHEMA IF EXISTS public CASCADE");
    svc.db.run("CREATE SCHEMA public");
    return new Db(DB_PATH);
  }
  svc.db.close();
  for (const f of [DB_PATH, DB_PATH + "-wal", DB_PATH + "-shm"]) rmSync(f, { force: true });
  return new Db(DB_PATH);
};

const security = { gatewaySecret: process.env.GATEWAY_SHARED_SECRET, allowedOrigins: (process.env.ALLOWED_ORIGINS ?? "").split(",").filter(Boolean) };
const app = createApp(svc, { dev: DEV, sandbox: process.env.AEGIS_SANDBOX === "1", resetDb, security });
app.server().listen(PORT, HOST, () => console.log(`ekyc-service chạy tại http://localhost:${PORT} (${DEV ? "dev" : "production"})`));

// Job nền mỗi 10 giây để lần thử lại mở tài khoản đầu tiên (10s) chạy đúng hẹn.
// Production: Pub/Sub tự giao lại sự kiện theo retry policy; Cloud Scheduler gọi các job theo lịch C06/C09/C12/C19.
setInterval(() => {
  const r = runJobs(svc);
  const changed = Object.entries(r).filter(([, n]) => n);
  if (changed.length) console.log("jobs", Object.fromEntries(changed));
}, 10_000).unref();
