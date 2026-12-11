/* Core Banking (CBS) – adapter mock theo C19 (tích hợp CBS).
   Mô hình hai tầng như CBS thật: CIF (khách hàng) → nhiều tài khoản. Mọi lệnh ghi có idempotency key;
   lỗi mô phỏng lấy từ fixture SANDBOX theo số định danh để test retry, dead-letter và timeout-sau-khi-đã-ghi.
   Thay thân hàm bằng HTTP/MQ client thật khi có DEP-05, giữ nguyên chữ ký. */
import { createHash } from "node:crypto";
import { clock, D, type Db } from "./db.ts";
import { AdapterError, breakers } from "./adapters.ts";
import { SANDBOX } from "./personas.ts";
export { classifyAccountNo, validateAccountNo, asciiName, embossName, mapAddress, PROVINCE_MERGE_2025, type AddressMapping } from "./shared.ts";
import { asciiName, embossName, mapAddress } from "./shared.ts";

export type CifRecord = {
  cif_no: string; id_number_hash: string | null; legacy_id_hash: string | null; legacy_id_masked: string | null;
  full_name: string; dob: string; status: "ACTIVE" | "CLOSED"; segment: string | null; created_at: number;
};
export type CbsAccount = {
  account_no: string; cif_no: string | null; status: "ACTIVE" | "DORMANT" | "CLOSED"; product: string;
  business_date: string | null; idempotency_key: string; created_at: number;
};

/* ---------------- Ngày & giờ theo giờ Việt Nam ---------------- */
/** Ngày theo giờ Việt Nam (UTC+7) – dùng cho hạn giấy tờ, tuổi, business date */
export const vnDate = (ms: number) => new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10);
export const vnHour = (ms: number) => new Date(ms + 7 * 3_600_000).getUTCHours();
/** Ngày hạch toán CBS: sau giờ cut-off (mặc định 22:00) tài khoản mang ngày làm việc kế tiếp (C19 §5) */
export function businessDate(ms: number, cutoffHour: number): string {
  return vnHour(ms) >= cutoffHour ? vnDate(ms + D) : vnDate(ms);
}

/* ---------------- Tra cứu ---------------- */
export async function cbsFindCustomer(db: Db, idHash: string, idNumber: string) {
  return breakers.cbs.call(async () => {
    if (idNumber.endsWith("0000")) throw new AdapterError("CBS", "UNAVAILABLE");
    const cif = db.get<CifRecord>("SELECT * FROM cbs_cif WHERE id_number_hash = ?", idHash) ?? null;
    return { cif, accounts: cif ? accountsOf(db, cif.cif_no) : [] };
  });
}
export const accountsOf = (db: Db, cifNo: string) =>
  db.all<CbsAccount>("SELECT * FROM cbs_accounts WHERE cif_no = ? ORDER BY created_at", cifNo);

/** CIF cũ chỉ có số CMND 9 số (chưa cập nhật CCCD): tìm theo họ tên chuẩn hoá + ngày sinh (C19 §3.2) */
export function cbsFindLegacyCandidates(db: Db, fullName: string, dob: string) {
  return db.all<CifRecord>("SELECT * FROM cbs_cif WHERE id_number_hash IS NULL AND legacy_id_hash IS NOT NULL AND dob = ?", dob)
    .filter((c) => asciiName(c.full_name) === asciiName(fullName));
}

/* ---------------- Ghi: CIF & tài khoản ---------------- */
const pad = (n: number, w: number) => String(n).padStart(w, "0");
function nextCifNo(db: Db) {
  const n = (db.get<{ n: number }>("SELECT COUNT(*) AS n FROM cbs_cif")?.n ?? 0) + 1;
  return "CIF" + pad(7_000_000 + n, 9);
}
function nextAccountNo(db: Db) {
  const n = (db.get<{ n: number }>("SELECT COUNT(*) AS n FROM cbs_accounts")?.n ?? 0) + 1;
  let no = "1903" + pad(66880000 + n, 8);
  while (!isAccountNoFree(db, no, null)) no = "1903" + pad(Number(no.slice(4)) + 1, 8);
  return no;
}

export type CreateAccountReq = {
  idempotencyKey: string;
  /** Số lần thử hiện tại (1 = lần đầu) – chỉ dùng để mô phỏng lỗi */
  attempt: number;
  idNumber: string;
  idHash: string;
  cif: { mode: "NEW" | "EXISTING" | "UPGRADE"; cif_no: string | null };
  customer: { full_name: string; dob: string };
  accountNo: string | null;
  product: string;
  cutoffHour: number;
};

/** Hỏi lại CBS theo idempotency key – bắt buộc gọi trước khi tạo lại sau timeout */
export function cbsInquiry(db: Db, idempotencyKey: string) {
  return db.get<CbsAccount>("SELECT * FROM cbs_accounts WHERE idempotency_key = ?", idempotencyKey) ?? null;
}

/** Mở tài khoản (kèm tạo/cập nhật CIF) trong một giao dịch CBS. Idempotent theo idempotencyKey. */
export function cbsOpenAccount(db: Db, r: CreateAccountReq): { account: CbsAccount; cif_no: string; vanity_used: boolean } {
  const existing = cbsInquiry(db, r.idempotencyKey);
  if (existing) return { account: existing, cif_no: existing.cif_no!, vanity_used: !!r.accountNo && existing.account_no === r.accountNo };
  // Lỗi mô phỏng theo từng khách nằm ngoài circuit breaker để không làm hỏng các hồ sơ test khác cùng lúc
  const f = SANDBOX[r.idNumber]?.cbs_open;
  if (f === "down" || (f === "fail_once" && r.attempt === 1)) throw new AdapterError("CBS", "UNAVAILABLE");
  const result = breakers.cbs.callSync(() => {
    const now = clock.now();
    return db.tx(() => {
      let cifNo = r.cif.cif_no;
      if (r.cif.mode === "NEW" || !cifNo) {
        cifNo = db.get<{ cif_no: string }>("SELECT cif_no FROM cbs_cif WHERE id_number_hash = ?", r.idHash)?.cif_no ?? nextCifNo(db);
        db.run(`INSERT INTO cbs_cif (cif_no, id_number_hash, full_name, dob, status, created_at) VALUES (?, ?, ?, ?, 'ACTIVE', ?)
          ON CONFLICT(cif_no) DO NOTHING`, cifNo, r.idHash, r.customer.full_name, r.customer.dob, now);
      } else if (r.cif.mode === "UPGRADE") {
        // CMND 9 số → CCCD 12 số: gắn số định danh mới vào CIF cũ, giữ số CMND làm legacy (C19 §3.2)
        db.run("UPDATE cbs_cif SET id_number_hash = ? WHERE cif_no = ? AND id_number_hash IS NULL", r.idHash, cifNo);
      }
      const free = r.accountNo && isAccountNoFree(db, r.accountNo, r.idempotencyKey);
      const accountNo = free ? r.accountNo! : nextAccountNo(db);
      db.run(`INSERT INTO cbs_accounts (idempotency_key, account_no, cif_no, status, product, business_date, created_at) VALUES (?, ?, ?, 'ACTIVE', ?, ?, ?)`,
        r.idempotencyKey, accountNo, cifNo, r.product, businessDate(now, r.cutoffHour), now);
      db.run("DELETE FROM account_reservations WHERE account_no = ?", accountNo);
      return { account: cbsInquiry(db, r.idempotencyKey)!, cif_no: cifNo!, vanity_used: !!free };
    });
  });
  // CBS đã ghi xong nhưng phản hồi không về kịp (TD-19): lần thử sau phải hỏi lại, không tạo tài khoản thứ hai
  if (f === "timeout_after_commit" && r.attempt === 1) throw new AdapterError("CBS", "TIMEOUT");
  return result;
}

/* ---------------- Số tài khoản theo yêu cầu (số đẹp) ---------------- */
/** Dãy ngân hàng giữ lại, không cấp cho khách (fixture) */
const BANK_RESERVED = new Set(["888888888", "999999999", "123456789", "1903000000"]);

export function isAccountNoFree(db: Db, no: string, sessionId: string | null) {
  if (BANK_RESERVED.has(no)) return false;
  if (db.get("SELECT 1 FROM cbs_accounts WHERE account_no = ?", no)) return false;
  const r = db.get<{ session_id: string; expires_at: number }>("SELECT session_id, expires_at FROM account_reservations WHERE account_no = ?", no);
  return !r || r.session_id === sessionId || r.expires_at < clock.now();
}

/** Phân loại số: số điện thoại của khách / số đẹp (lặp, tiến, đối xứng) / thường */
/** Bản ghi khách gửi CBS khi mở tài khoản */
export function toCbsCustomer(o: { full_name: string; dob: string; sex?: string | null; address?: string | null; origin?: string | null; nationality?: string | null }) {
  const addr = mapAddress(o.address ?? o.origin ?? "");
  return {
    full_name: o.full_name, name_ascii: asciiName(o.full_name), emboss_name: embossName(o.full_name),
    dob: o.dob, sex: o.sex ?? null, nationality: o.nationality ?? "VNM", address: addr,
  };
}

/** Băm số CMND cũ (DG13 trong chip có trường này) – cùng muối với số CCCD */
export const legacyHash = (salt: string, cmnd: string) => createHash("sha256").update(`${salt}:CMND:${cmnd.replace(/\D/g, "")}`).digest("hex");
