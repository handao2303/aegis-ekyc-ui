/* Lớp truy cập SQL dùng chung cho hai service (bản sao giống hệt ở server/src/sqldb.ts và services/reconciliation/src/sqldb.ts).

   - SQLite (node:sqlite): chạy local và chạy test, không cần cài gì.
   - Postgres: chạy thật trong Docker. Thư viện pg là bất đồng bộ, còn toàn bộ code nghiệp vụ gọi DB đồng bộ
     (giống SQLite). Lớp này chạy pg trong một worker thread và chờ kết quả bằng Atomics.wait, nên mỗi câu SQL
     vẫn chạy tuần tự trên một kết nối. Nhờ vậy giao dịch (BEGIN/COMMIT) giữ đúng ngữ nghĩa như SQLite:
     không có hai yêu cầu chen nhau giữa chừng một giao dịch.
   - Code nghiệp vụ viết SQL chung cho cả hai (dấu ?, ON CONFLICT, RETURNING). Lớp này chỉ đổi những chỗ khác
     nhau thật: ? → $n, kiểu cột, trigger, BEGIN IMMEDIATE, và chuẩn hoá thông báo lỗi UNIQUE. */
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { MessageChannel, Worker, receiveMessageOnPort } from "node:worker_threads";

export type Row = Record<string, any>;
export type RunResult = { changes: number };

export interface SqlDriver {
  readonly kind: "sqlite" | "postgres";
  exec(sql: string): void;
  all<T = Row>(sql: string, params: unknown[]): T[];
  run(sql: string, params: unknown[]): RunResult;
  begin(): void;
  close(): void;
}

export function isPostgresUrl(path: string) { return /^postgres(ql)?:\/\//.test(path); }

/** Mở driver theo đường dẫn: URL postgres://… → Postgres; còn lại là file SQLite (":memory:" cho test).
 *  Khi chạy test với TEST_DATABASE_URL, mỗi Db ":memory:" nhận một schema Postgres riêng, rỗng. */
export function openDriver(path: string): SqlDriver {
  const testPg = path === ":memory:" ? process.env.TEST_DATABASE_URL : undefined;
  if (testPg) return new PgDriver(testPg, "t_" + process.pid + "_" + (++testSchemas) + "_" + Math.random().toString(36).slice(2, 8));
  if (isPostgresUrl(path)) return new PgDriver(path, process.env.DB_SCHEMA);
  return new SqliteDriver(path);
}
let testSchemas = 0;

class SqliteDriver implements SqlDriver {
  readonly kind = "sqlite" as const;
  private raw: DatabaseSync;
  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.raw = new DatabaseSync(path);
    this.raw.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  }
  exec(sql: string) { this.raw.exec(sql); }
  all<T>(sql: string, p: unknown[]) { return this.raw.prepare(sql).all(...(p as any[])) as T[]; }
  run(sql: string, p: unknown[]) { return { changes: Number(this.raw.prepare(sql).run(...(p as any[])).changes) }; }
  begin() { this.raw.exec("BEGIN IMMEDIATE"); }
  close() { this.raw.close(); }
}

/* ---------- Postgres ---------- */

type Reply = { rows?: Row[]; rowCount?: number; error?: { message: string; code?: string; table?: string; detail?: string } };

/** Một worker + một kết nối cho mỗi URL; các Db dùng chung nó, mỗi Db có thể có schema riêng */
class PgBridge {
  private port; private flag: Int32Array; private worker: Worker; private schema: string | undefined = undefined;
  constructor(url: string) {
    const { port1, port2 } = new MessageChannel();
    const shared = new SharedArrayBuffer(4);
    this.flag = new Int32Array(shared);
    this.port = port1;
    this.worker = new Worker(new URL("./pg-worker.mjs", import.meta.url), { workerData: { url, port: port2, shared }, transferList: [port2] });
    this.worker.unref();
  }
  query(sql: string, params: unknown[] | null, schema: string | undefined): Reply {
    if (schema !== this.schema) {
      this.send(`SET search_path TO ${schema ? `"${schema}", ` : ""}public`, null);
      this.schema = schema;
    }
    return this.send(sql, params);
  }
  private send(sql: string, params: unknown[] | null): Reply {
    Atomics.store(this.flag, 0, 0);
    this.port.postMessage({ sql, params });
    if (Atomics.wait(this.flag, 0, 0, 30_000) === "timed-out") throw new Error("Postgres không phản hồi sau 30 giây");
    const msg = receiveMessageOnPort(this.port)?.message as Reply | undefined;
    if (!msg) throw new Error("Postgres worker không trả kết quả");
    if (msg.error) throw pgError(msg.error);
    return msg;
  }
  terminate() { void this.worker.terminate(); }
}
const bridges = new Map<string, PgBridge>();

/** Đổi lỗi Postgres sang cùng dạng thông báo với SQLite để code và test xử lý giống nhau */
function pgError(e: NonNullable<Reply["error"]>): Error {
  if (e.code === "23505") {
    const cols = /Key \(([^)]+)\)=/.exec(e.detail ?? "")?.[1]?.split(", ").map((c) => `${e.table}.${c}`).join(", ");
    return Object.assign(new Error(`UNIQUE constraint failed: ${cols ?? e.table}`), { code: e.code });
  }
  return Object.assign(new Error(e.message), { code: e.code });
}

/** ? → $1, $2… (bỏ qua dấu ? nằm trong chuỗi '…').
 *  Bộ lọc tuỳ chọn kiểu "(? IS NULL OR cột = ?)": Postgres không tự đoán được kiểu của tham số chỉ dùng để so NULL,
 *  nên tham số đó được ép ::text (chỉ dùng để kiểm tra NULL, không ảnh hưởng giá trị). */
export function toPgParams(sql: string): string {
  let n = 0, out = "", inStr = false;
  for (const ch of sql) {
    if (ch === "'") inStr = !inStr;
    out += ch === "?" && !inStr ? "$" + ++n : ch;
  }
  return out.replace(/(\$\d+) IS (NOT )?NULL/g, "$1::text IS $2NULL");
}

/** Lược đồ SQLite → Postgres: kiểu số nguyên 64 bit (thời gian tính bằng ms), khoá tự tăng, số thực, trigger */
export function toPgSchema(schema: string): string {
  const triggers: string[] = [];
  const body = schema
    .replace(/CREATE TRIGGER IF NOT EXISTS (\w+) BEFORE (UPDATE|DELETE) ON (\w+)\s*(?:WHEN ([\s\S]*?))?\s*BEGIN SELECT RAISE\(ABORT, '([^']*)'\); END;/g,
      (_m, name: string, ev: string, table: string, when: string | undefined, msg: string) => {
        triggers.push(
          `CREATE OR REPLACE FUNCTION ${name}_fn() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN ` +
          `IF ${when ? when.trim() : "TRUE"} THEN RAISE EXCEPTION '${msg}'; END IF; ` +
          `IF TG_OP = 'DELETE' THEN RETURN OLD; END IF; RETURN NEW; END $f$;\n` +
          `DROP TRIGGER IF EXISTS ${name} ON ${table};\n` +
          `CREATE TRIGGER ${name} BEFORE ${ev} ON ${table} FOR EACH ROW EXECUTE FUNCTION ${name}_fn();`);
        return "";
      })
    .replace(/INTEGER PRIMARY KEY AUTOINCREMENT/g, "BIGSERIAL PRIMARY KEY")
    .replace(/\bINTEGER\b/g, "BIGINT")
    .replace(/\bREAL\b/g, "DOUBLE PRECISION");
  return body + "\n" + triggers.join("\n");
}

class PgDriver implements SqlDriver {
  readonly kind = "postgres" as const;
  private bridge: PgBridge;
  private url: string;
  private schema: string | undefined;
  constructor(url: string, schema?: string) {
    this.url = url; this.schema = schema;
    let b = bridges.get(url);
    if (!b) bridges.set(url, (b = new PgBridge(url)));
    this.bridge = b;
    if (schema) this.bridge.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`, null, undefined);
  }
  private q(sql: string, params: unknown[] | null) { return this.bridge.query(sql, params, this.schema); }
  exec(sql: string) { this.q(sql, null); }
  all<T>(sql: string, p: unknown[]) { return (this.q(toPgParams(sql), p).rows ?? []) as T[]; }
  run(sql: string, p: unknown[]) { return { changes: this.q(toPgParams(sql), p).rowCount ?? 0 }; }
  begin() { this.q("BEGIN", null); }
  close() {
    if ([...bridges.values()].includes(this.bridge) && !process.env.TEST_DATABASE_URL) {
      this.bridge.terminate();
      bridges.delete(this.url);
    }
  }
}
