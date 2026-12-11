/* Lưu trữ: SQLite (node:sqlite) khi chạy local và test; Postgres khi chạy bằng Docker (DB_PATH=postgres://…).
   Lược đồ bám theo A01/C10; câu SQL chỉ dùng phần giao nhau của hai bên, chỗ khác nhau do sqldb.ts chuyển đổi. */
import { openDriver, toPgSchema, type Row, type SqlDriver } from "./sqldb.ts";

export type { Row };

/** Đồng hồ dùng chung – test tua thời gian bằng clock.set() */
export const clock = {
  offsetMs: 0,
  fixed: null as number | null,
  now(): number { return this.fixed ?? Date.now() + this.offsetMs; },
  set(ms: number) { this.fixed = ms; },
  advance(ms: number) { if (this.fixed !== null) this.fixed += ms; else this.offsetMs += ms; },
  reset() { this.fixed = null; this.offsetMs = 0; },
};
export const iso = (ms = clock.now()) => new Date(ms).toISOString();
export const H = 3_600_000;
export const D = 24 * H;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  last_step TEXT,
  product TEXT NOT NULL DEFAULT 'payment',
  device_id TEXT NOT NULL,
  device_model TEXT,
  device_rooted INTEGER NOT NULL DEFAULT 0,
  phone TEXT,
  terms_version TEXT,
  doc_type TEXT NOT NULL DEFAULT 'CCCD',
  nationality TEXT,
  passport_masked TEXT,
  id_number_hash TEXT,
  id_number_masked TEXT,
  full_name TEXT,
  dob TEXT,
  sex TEXT,
  doc_expiry TEXT,
  ocr_json TEXT,
  chip_json TEXT,
  chip_verified INTEGER,
  match_source TEXT,
  liveness REAL,
  face_match REAL,
  risk_score REAL,
  pep INTEGER NOT NULL DEFAULT 0,
  sanction INTEGER NOT NULL DEFAULT 0,
  cic_json TEXT,
  flags_json TEXT NOT NULL DEFAULT '[]',
  reasons_json TEXT NOT NULL DEFAULT '[]',
  warnings_json TEXT NOT NULL DEFAULT '[]',
  customer_reason TEXT,
  capture_failures INTEGER NOT NULL DEFAULT 0,
  info_request_count INTEGER NOT NULL DEFAULT 0,
  resubmitted INTEGER NOT NULL DEFAULT 0,
  queued_at INTEGER,
  sla_paused_at INTEGER,
  sla_paused_ms INTEGER NOT NULL DEFAULT 0,
  escalated_at INTEGER,
  breached_at INTEGER,
  assignee_id TEXT,
  claimed_at INTEGER,
  staff_activity_at INTEGER,
  pending_maker_id TEXT,
  account_no TEXT,
  decided_at INTEGER,
  retention_until INTEGER,
  purged_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_activity_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_sessions_hash ON sessions(id_number_hash);
CREATE INDEX IF NOT EXISTS ix_sessions_status ON sessions(status);
CREATE INDEX IF NOT EXISTS ix_sessions_device ON sessions(device_id);

CREATE TABLE IF NOT EXISTS consents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('GRANTED','WITHDRAWN')),
  terms_version TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- C19: Core Banking mock – CIF (khách hàng) và tài khoản tách riêng như CBS thật
CREATE TABLE IF NOT EXISTS cbs_cif (
  cif_no TEXT PRIMARY KEY,
  id_number_hash TEXT UNIQUE,
  legacy_id_hash TEXT,
  legacy_id_masked TEXT,
  full_name TEXT NOT NULL,
  dob TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  segment TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_cif_legacy ON cbs_cif(legacy_id_hash);

CREATE TABLE IF NOT EXISTS cbs_accounts (
  idempotency_key TEXT PRIMARY KEY,
  account_no TEXT NOT NULL UNIQUE,
  cif_no TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  product TEXT NOT NULL DEFAULT 'payment',
  business_date TEXT,
  created_at INTEGER NOT NULL
);

-- Số tài khoản khách chọn, giữ chỗ có thời hạn
CREATE TABLE IF NOT EXISTS account_reservations (
  account_no TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  tier TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

-- OTP xác minh số điện thoại: chỉ lưu băm của mã
CREATE TABLE IF NOT EXISTS otp_challenges (
  session_id TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  send_count INTEGER NOT NULL DEFAULT 1,
  sent_at INTEGER NOT NULL,
  locked_until INTEGER
);

-- C21: tài khoản ngân hàng số và Smart OTP gắn thiết bị
CREATE TABLE IF NOT EXISTS digital_users (
  username TEXT PRIMARY KEY,
  cif_no TEXT NOT NULL UNIQUE,
  session_id TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS smart_otp (
  cif_no TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  activated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS kyc_decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  decision TEXT NOT NULL,
  decided_by TEXT NOT NULL,
  maker_id TEXT,
  checker_id TEXT,
  internal_reason TEXT,
  note TEXT,
  decided_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_event (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT,
  actor_id TEXT NOT NULL,
  role TEXT NOT NULL,
  action TEXT NOT NULL,
  before_after TEXT,
  reason TEXT,
  ip_device TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS info_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  items_json TEXT NOT NULL,
  message TEXT,
  requested_by TEXT NOT NULL,
  requested_at INTEGER NOT NULL,
  deadline_at INTEGER NOT NULL,
  reminded_at INTEGER,
  status TEXT NOT NULL,
  fulfilled_at INTEGER
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT,
  template TEXT NOT NULL,
  channels TEXT NOT NULL,
  recipient TEXT,
  payload TEXT,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  session_id TEXT,
  payload TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS velocity_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_velocity ON velocity_events(kind, key, created_at);

CREATE TABLE IF NOT EXISTS staff (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('OFFICER','LEAD','CS'))
);

CREATE TABLE IF NOT EXISTS config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS config_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT NOT NULL,
  reason TEXT,
  requested_by TEXT NOT NULL,
  approved_by TEXT,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  decided_at INTEGER
);

CREATE TABLE IF NOT EXISTS job_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job TEXT NOT NULL,
  affected INTEGER NOT NULL,
  detail TEXT,
  ran_at INTEGER NOT NULL
);

-- NFR-AUD-03: audit log và quyết định KYC chỉ được INSERT
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_event BEGIN SELECT RAISE(ABORT, 'audit_event is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_event BEGIN SELECT RAISE(ABORT, 'audit_event is append-only'); END;
CREATE TRIGGER IF NOT EXISTS decision_no_update BEFORE UPDATE ON kyc_decisions BEGIN SELECT RAISE(ABORT, 'kyc_decisions is immutable'); END;
CREATE TRIGGER IF NOT EXISTS decision_no_delete BEFORE DELETE ON kyc_decisions BEGIN SELECT RAISE(ABORT, 'kyc_decisions is immutable'); END;
CREATE TRIGGER IF NOT EXISTS consent_no_update BEFORE UPDATE ON consents BEGIN SELECT RAISE(ABORT, 'consents is append-only'); END;
`;

/** Cột thêm cho C19–C21 (Core Banking, KYC bổ sung, OTP, thiết lập ngân hàng số) */
const SESSION_COLUMNS_V3: [string, string][] = [
  ["device_integrity", "TEXT"],
  ["address", "TEXT"],
  ["phone_verified_at", "INTEGER"],
  ["profile_json", "TEXT"],
  ["cif_mode", "TEXT"],
  ["cif_no", "TEXT"],
  ["cif_candidate", "TEXT"],
  ["account_status", "TEXT"],
  ["account_attempts", "INTEGER NOT NULL DEFAULT 0"],
  ["account_next_at", "INTEGER"],
  ["account_error", "TEXT"],
  ["account_business_date", "TEXT"],
  ["account_opened_at", "INTEGER"],
  ["requested_account_no", "TEXT"],
  ["vanity_lost", "INTEGER NOT NULL DEFAULT 0"],
  ["cbs_payload_json", "TEXT"],
  ["stuck_alerted_at", "INTEGER"],
  ["liveness_attempts", "INTEGER NOT NULL DEFAULT 0"],
  ["liveness_locked_until", "INTEGER"],
];

export class Db {
  readonly driver: SqlDriver;
  constructor(path = ":memory:") {
    this.driver = openDriver(path);
    this.driver.exec(this.driver.kind === "postgres" ? toPgSchema(SCHEMA) : SCHEMA);
    this.migrate();
  }
  get kind() { return this.driver.kind; }
  /** Thêm cột mới cho DB tạo từ phiên bản trước */
  private migrate() {
    const add: [string, string][] = [
      ["doc_type", "TEXT NOT NULL DEFAULT 'CCCD'"], ["nationality", "TEXT"], ["passport_masked", "TEXT"],
      ...SESSION_COLUMNS_V3,
    ];
    const accAdd: [string, string][] = [["cif_no", "TEXT"], ["status", "TEXT NOT NULL DEFAULT 'ACTIVE'"], ["product", "TEXT NOT NULL DEFAULT 'payment'"], ["business_date", "TEXT"]];
    if (this.kind === "postgres") {
      // Postgres có ADD COLUMN IF NOT EXISTS; DB Postgres luôn tạo mới nên không có bảng customers cũ
      for (const [c, def] of add) this.driver.exec(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS ${c} ${toPgSchema(def)}`);
      for (const [c, def] of accAdd) this.driver.exec(`ALTER TABLE cbs_accounts ADD COLUMN IF NOT EXISTS ${c} ${def}`);
      return;
    }
    const cols = new Set(this.all<{ name: string }>("PRAGMA table_info(sessions)").map((c) => c.name));
    for (const [c, def] of add) if (!cols.has(c)) this.driver.exec(`ALTER TABLE sessions ADD COLUMN ${c} ${def}`);
    // DB tạo trước C19: cbs_accounts chưa có cột CIF; bảng customers cũ chuyển sang cbs_cif
    const acc = new Set(this.all<{ name: string }>("PRAGMA table_info(cbs_accounts)").map((c) => c.name));
    for (const [c, def] of accAdd) if (!acc.has(c)) this.driver.exec(`ALTER TABLE cbs_accounts ADD COLUMN ${c} ${def}`);
    if (this.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'customers'")) {
      for (const c of this.all("SELECT * FROM customers")) {
        const cif = "CIF" + String(c.id_number_hash).slice(0, 9).toUpperCase();
        this.run("INSERT INTO cbs_cif (cif_no, id_number_hash, full_name, dob, status, created_at) VALUES (?, ?, ?, ?, 'ACTIVE', ?) ON CONFLICT DO NOTHING", cif, c.id_number_hash, c.full_name, c.dob, c.opened_at);
        this.run("INSERT INTO cbs_accounts (idempotency_key, account_no, cif_no, status, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", "migrated:" + c.account_no, c.account_no, cif, c.status, c.opened_at);
      }
      this.driver.exec("DROP TABLE customers");
    }
  }
  all<T = Row>(sql: string, ...p: any[]): T[] { return this.driver.all<T>(sql, p); }
  get<T = Row>(sql: string, ...p: any[]): T | undefined { return this.driver.all<T>(sql, p)[0]; }
  run(sql: string, ...p: any[]) { return this.driver.run(sql, p); }
  tx<T>(fn: () => T): T {
    this.driver.begin();
    try { const r = fn(); this.driver.exec("COMMIT"); return r; }
    catch (e) { this.driver.exec("ROLLBACK"); throw e; }
  }
  close() { this.driver.close(); }
  /** UPDATE sessions theo danh sách cột */
  patchSession(id: string, patch: Row) {
    const keys = Object.keys(patch);
    if (!keys.length) return;
    this.run(`UPDATE sessions SET ${keys.map((k) => `${k} = ?`).join(", ")}, updated_at = ? WHERE id = ?`, ...keys.map((k) => patch[k]), clock.now(), id);
  }
}
