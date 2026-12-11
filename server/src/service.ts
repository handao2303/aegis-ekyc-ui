/* ekyc-service: nghiệp vụ phiên eKYC (khách) và xét duyệt (Compliance).
   Mỗi phương thức ghi rõ tài liệu nguồn. Lỗi nghiệp vụ ném ApiError → HTTP status tương ứng. */
import { createHash, randomBytes, randomInt, scryptSync, timingSafeEqual } from "node:crypto";
import { clock, D, H, type Db, type Row } from "./db.ts";
import { ACCOUNT_BACKOFF_SECONDS, DEFAULT_CONFIG, CONFIG_BOUNDS, type Config, type ConfigKey } from "./config.ts";
import {
  checkDocument, customerSafeReason, decide, dedup, FORBIDDEN_MESSAGE, hashIdNumber, INFO_ITEMS, maskIdNumber, maskName,
  maskPassportNo, needsChecker, normalizeIdNumber, normalizePassportNo, ocrChipMismatch, slaElapsedMs, slaState, type Flag, type InfoItem, type ReferReason,
} from "./rules.ts";
import { AdapterError, amlScreen, cicLookup, nationalIdCheck, riskScore, sendNotification, type CicResult } from "./adapters.ts";
import {
  asciiName, cbsFindCustomer, cbsFindLegacyCandidates, cbsOpenAccount, isAccountNoFree, legacyHash, toCbsCustomer, type CifRecord,
} from "./cbs.ts";
import { classifyAccountNo, credentialIssues, INCOME_BANDS, OCCUPATIONS, pinIssues, PURPOSES, validateAccountNo, VANITY_FEE_VND } from "./shared.ts";

export class ApiError extends Error {
  status: number; code: string; extra?: Row;
  constructor(status: number, code: string, message: string, extra?: Row) { super(message); this.status = status; this.code = code; this.extra = extra; }
}

export type Staff = { id: string; name: string; role: "OFFICER" | "LEAD" | "CS" };
type Actor = { id: string; role: string };
const SYSTEM: Actor = { id: "system", role: "SYSTEM" };
const CUSTOMER: Actor = { id: "customer", role: "CUSTOMER" };

/** Trạng thái phiên (C03 §1) */
export const ACTIVE = ["CREATED", "CONSENTED", "DOC_CAPTURED", "LIVENESS_DONE"] as const;
export const IN_QUEUE = ["REFER", "REFER_RESUBMITTED", "PENDING_CHECKER", "PENDING_CUSTOMER_INFO"] as const;
const FINAL = ["STP_APPROVED", "APPROVED", "REJECTED", "STOPPED_DUPLICATE", "EXPIRED", "CANCELLED"];

/** Khoá tra CIC/AML: số định danh, hoặc quốc tịch + số hộ chiếu với người nước ngoài */
const screeningKey = (ocr: Row): string => ocr.id_number ?? `${ocr.nationality}:${ocr.passport_no}`;
const j = <T>(s: string | null | undefined, d: T): T => (s ? (JSON.parse(s) as T) : d);
const inList = (v: string, list: readonly string[]) => list.includes(v);

export class EkycService {
  db: Db;
  private salt: string;
  constructor(db: Db, salt = "aegis-dev-salt") { this.db = db; this.salt = salt; }

  /* ================= Hạ tầng chung ================= */
  cfg(): Config {
    const c: Row = { ...DEFAULT_CONFIG };
    for (const r of this.db.all<{ key: string; value: string }>("SELECT key, value FROM config")) {
      const v = JSON.parse(r.value);
      const b = CONFIG_BOUNDS[r.key as ConfigKey];
      // Giá trị đã duyệt trước đây nhưng nay nằm ngoài giới hạn (vd. min_age_payment = 15) → dùng mặc định
      if (b && typeof v === "number" && (v < b[0] || v > b[1])) continue;
      c[r.key] = v;
    }
    return c as Config;
  }
  audit(sessionId: string | null, actor: Actor, action: string, opts: { before?: unknown; after?: unknown; reason?: string; ip?: string } = {}) {
    const ba = opts.before !== undefined || opts.after !== undefined ? JSON.stringify({ before: opts.before ?? null, after: opts.after ?? null }) : null;
    this.db.run("INSERT INTO audit_event (session_id, actor_id, role, action, before_after, reason, ip_device, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      sessionId, actor.id, actor.role, action, ba, opts.reason ?? null, opts.ip ?? null, clock.now());
  }
  event(type: string, sessionId: string | null, payload: Row = {}) {
    this.db.run("INSERT INTO events (type, session_id, payload, created_at) VALUES (?, ?, ?, ?)", type, sessionId, JSON.stringify(payload), clock.now());
  }
  /** C08: retry 3 lần, thất bại → DEAD_LETTER; không rollback quyết định KYC */
  notify(sessionId: string | null, template: string, channels: ("PUSH" | "SMS" | "INTERNAL")[], recipient: string | null, payload: Row = {}) {
    let attempts = 0, ok = false;
    while (attempts < 3 && !ok) { attempts++; ok = sendNotification(recipient); }
    this.db.run("INSERT INTO notifications (session_id, template, channels, recipient, payload, status, attempts, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      sessionId, template, channels.join("+"), recipient, JSON.stringify(payload), ok ? "SENT" : "DEAD_LETTER", attempts, clock.now());
    if (!ok) this.event("ops.notification.dead_letter", sessionId, { template });
  }
  staff(id: string | undefined): Staff {
    const s = id ? this.db.get<Staff>("SELECT id, name, role FROM staff WHERE id = ?", id) : undefined;
    if (!s) throw new ApiError(401, "UNAUTHENTICATED", "Cần đăng nhập nhân viên (x-staff-id)");
    return s;
  }
  private session(id: string): Row {
    const s = this.db.get("SELECT * FROM sessions WHERE id = ?", id);
    if (!s) throw new ApiError(404, "NOT_FOUND", "Không tìm thấy hồ sơ");
    return s;
  }
  /** Khách chỉ thao tác được phiên của mình (token cấp khi tạo phiên) */
  sessionForToken(id: string, token: string | undefined): Row {
    const s = this.session(id);
    if (!token || s.token !== token) throw new ApiError(403, "FORBIDDEN", "Phiên không hợp lệ");
    // C06 T2: phiên bỏ dở quá hạn đã bị xoá dữ liệu – app chuyển sang màn "Phiên đã hết hạn"
    if (s.status === "EXPIRED") throw new ApiError(410, "SESSION_EXPIRED", "Hồ sơ đã hết hạn do lâu không thao tác. Vui lòng bắt đầu lại.");
    return s;
  }
  private nextId(): string {
    const d = new Date(clock.now());
    const prefix = `EKS-${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, "0")}-`;
    const n = (this.db.get<{ n: number | null }>("SELECT MAX(CAST(substr(id, 10) AS INTEGER)) AS n FROM sessions WHERE id LIKE ?", prefix + "%")?.n ?? 0) + 1;
    return prefix + String(n).padStart(4, "0");
  }
  hashId(idNumber: string) { return hashIdNumber(idNumber, this.salt); }
  hashLegacyId(cmnd: string) { return legacyHash(this.salt, cmnd); }
  private touch(id: string, patch: Row = {}) { this.db.patchSession(id, { ...patch, last_activity_at: clock.now() }); }
  private velocityCount(kind: string, key: string, sinceMs: number, distinct = false) {
    const col = distinct ? "COUNT(DISTINCT value)" : "COUNT(*)";
    return this.db.get<{ n: number }>(`SELECT ${col} AS n FROM velocity_events WHERE kind = ? AND key = ? AND created_at >= ?`, kind, key, clock.now() - sinceMs)?.n ?? 0;
  }
  private velocity(kind: string, key: string, value: string | null = null) {
    this.db.run("INSERT INTO velocity_events (kind, key, value, created_at) VALUES (?, ?, ?, ?)", kind, key, value, clock.now());
  }

  /* ================= Khách hàng: vòng đời phiên ================= */

  /** POST /sessions – C13 velocity trước khi tạo (RULE-EKYC-16) */
  createSession(input: { device_id: string; device_model?: string; device_rooted?: boolean; device_integrity?: string; phone?: string; product?: "payment" | "credit" }) {
    if (!input?.device_id) throw new ApiError(422, "VALIDATION", "Thiếu device_id");
    const cfg = this.cfg();
    // C13: máy giả lập, camera ảo, công cụ hook – chặn ngay, không tạo phiên (Play Integrity / App Attest)
    if (input.device_integrity && ["EMULATOR", "VIRTUAL_CAMERA", "HOOKING"].includes(input.device_integrity)) {
      this.event("ekyc.fraud.device_blocked", null, { device_id: input.device_id, integrity: input.device_integrity });
      throw new ApiError(403, "DEVICE_NOT_SUPPORTED", "Thiết bị này chưa được hỗ trợ để mở tài khoản");
    }
    const devSessions = this.velocityCount("device_session", input.device_id, D);
    const phoneSessions = input.phone ? this.velocityCount("phone_session", input.phone, D) : 0;
    const livenessFails = this.velocityCount("liveness_fail", input.device_id, D);
    const rule = devSessions >= cfg.velocity_device_sessions_24h ? "DEVICE_VELOCITY"
      : phoneSessions >= cfg.velocity_phone_sessions_24h ? "PHONE_VELOCITY"
      : livenessFails >= cfg.velocity_liveness_failures_24h ? "LIVENESS_ABUSE" : null;
    if (rule) {
      this.event("ekyc.fraud.velocity_hit", null, { rule, device_id: input.device_id });
      // Khách chỉ thấy thông điệp chung, không biết quy tắc nào (C13)
      throw new ApiError(429, "TRY_LATER", "Vui lòng thử lại sau");
    }
    const id = this.nextId(), token = randomBytes(18).toString("base64url"), now = clock.now();
    this.db.run(`INSERT INTO sessions (id, token, status, last_step, product, device_id, device_model, device_rooted, device_integrity, phone, created_at, updated_at, last_activity_at)
      VALUES (?, ?, 'CREATED', 'CREATED', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, token, input.product === "credit" ? "credit" : "payment", input.device_id, input.device_model ?? null, input.device_rooted ? 1 : 0,
      input.device_integrity ?? (input.device_rooted ? "ROOTED" : "OK"), input.phone ?? null, now, now, now);
    this.velocity("device_session", input.device_id);
    if (input.phone) this.velocity("phone_session", input.phone);
    this.event("ekyc.session.created", id);
    return { session_id: id, token, terms_version: cfg.terms_version };
  }

  /** POST /sessions/:id/consent – SCRUM-17, re-consent SCRUM-46 */
  consent(id: string, token: string, input: { scopes: string[]; terms_version: string }) {
    const s = this.sessionForToken(id, token), cfg = this.cfg();
    if (input?.terms_version !== cfg.terms_version) throw new ApiError(409, "TERMS_OUTDATED", "Điều khoản đã thay đổi, vui lòng đọc lại", { terms_version: cfg.terms_version });
    const scopes = new Set(input.scopes ?? []);
    if (!scopes.has("identity") || !scopes.has("screening")) throw new ApiError(422, "CONSENT_REQUIRED", "Cần đồng ý 2 mục bắt buộc");
    if (inList(s.status, FINAL)) throw new ApiError(409, "SESSION_CLOSED", "Phiên đã kết thúc");
    for (const sc of scopes) this.db.run("INSERT INTO consents (session_id, scope, status, terms_version, created_at) VALUES (?, ?, 'GRANTED', ?, ?)", id, sc, cfg.terms_version, clock.now());
    const patch: Row = { terms_version: cfg.terms_version };
    if (s.status === "CREATED") Object.assign(patch, { status: "CONSENTED", last_step: "CONSENTED" });
    this.touch(id, patch);
    const otp = cfg.require_phone_otp && !!s.phone && !s.phone_verified_at;
    return { status: patch.status ?? s.status, next: s.status === "CREATED" ? (otp ? "PHONE_OTP" : "DOC") : this.stepToScreen(s.last_step, s) };
  }

  /* ---------- C20 · OTP xác minh số điện thoại ---------- */
  private otpHash(sessionId: string, code: string) { return createHash("sha256").update(`${this.salt}:otp:${sessionId}:${code}`).digest("hex"); }
  /** Môi trường sandbox trả mã OTP trong phản hồi để test; production gửi qua SMS Gateway */
  sandbox = true;

  /** POST /sessions/:id/otp/send */
  sendOtp(id: string, token: string) {
    const s = this.sessionForToken(id, token), cfg = this.cfg(), now = clock.now();
    if (!s.phone) throw new ApiError(422, "VALIDATION", "Phiên chưa có số điện thoại");
    if (s.phone_verified_at) return { verified: true };
    if (inList(s.status, FINAL) || inList(s.status, IN_QUEUE)) throw new ApiError(409, "SESSION_CLOSED", "Phiên đã kết thúc");
    const ch = this.db.get("SELECT * FROM otp_challenges WHERE session_id = ?", id);
    if (ch?.locked_until && ch.locked_until > now) throw new ApiError(423, "OTP_LOCKED", "Nhập sai quá số lần cho phép. Vui lòng thử lại sau.", { locked_until: ch.locked_until });
    if (ch && now - ch.sent_at < cfg.otp_resend_seconds * 1000) throw new ApiError(429, "OTP_TOO_SOON", "Vui lòng đợi trước khi gửi lại mã", { retry_after: ch.sent_at + cfg.otp_resend_seconds * 1000 });
    if (ch && ch.send_count >= cfg.otp_max_sends) throw new ApiError(429, "OTP_SEND_LIMIT", "Đã gửi mã quá số lần cho phép trong phiên này");
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    this.db.run(`INSERT INTO otp_challenges (session_id, code_hash, expires_at, attempts, send_count, sent_at, locked_until) VALUES (?, ?, ?, 0, 1, ?, NULL)
      ON CONFLICT(session_id) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, send_count = otp_challenges.send_count + 1, sent_at = excluded.sent_at, locked_until = NULL`,
      id, this.otpHash(id, code), now + cfg.otp_ttl_seconds * 1000, now);
    // Không bao giờ lưu mã OTP vào nhật ký thông báo
    this.notify(id, "OTP_PHONE_VERIFY", ["SMS"], s.phone, {});
    this.touch(id);
    return { sent: true, expires_at: now + cfg.otp_ttl_seconds * 1000, resend_at: now + cfg.otp_resend_seconds * 1000, phone_masked: s.phone.slice(0, 3) + "••••" + s.phone.slice(-3), ...(this.sandbox ? { dev_code: code } : {}) };
  }

  /** POST /sessions/:id/otp/verify */
  verifyOtp(id: string, token: string, code: string) {
    const s = this.sessionForToken(id, token), cfg = this.cfg(), now = clock.now();
    if (s.phone_verified_at) return { verified: true, next: "DOC" };
    const ch = this.db.get("SELECT * FROM otp_challenges WHERE session_id = ?", id);
    if (!ch) throw new ApiError(409, "OTP_NOT_SENT", "Chưa gửi mã OTP");
    if (ch.locked_until && ch.locked_until > now) throw new ApiError(423, "OTP_LOCKED", "Nhập sai quá số lần cho phép. Vui lòng thử lại sau.", { locked_until: ch.locked_until });
    if (ch.expires_at < now) throw new ApiError(410, "OTP_EXPIRED", "Mã đã hết hạn, vui lòng gửi lại mã mới");
    const ok = /^\d{6}$/.test(String(code ?? "")) && timingSafeEqual(Buffer.from(this.otpHash(id, String(code))), Buffer.from(ch.code_hash));
    if (!ok) {
      const attempts = ch.attempts + 1;
      const locked = attempts >= cfg.otp_max_attempts ? now + cfg.otp_lock_minutes * 60_000 : null;
      this.db.run("UPDATE otp_challenges SET attempts = ?, locked_until = ? WHERE session_id = ?", attempts, locked, id);
      if (locked) { this.event("ekyc.fraud.otp_locked", id); throw new ApiError(423, "OTP_LOCKED", "Nhập sai quá số lần cho phép. Vui lòng thử lại sau.", { locked_until: locked }); }
      throw new ApiError(422, "OTP_INVALID", "Mã OTP không đúng", { remaining: cfg.otp_max_attempts - attempts });
    }
    this.db.run("DELETE FROM otp_challenges WHERE session_id = ?", id);
    this.touch(id, { phone_verified_at: now });
    this.audit(id, CUSTOMER, "PHONE_VERIFIED");
    return { verified: true, next: "DOC" };
  }

  /** POST /sessions/:id/capture-failures – RULE-EKYC-07: lần 3 thất bại → REFER */
  captureFailure(id: string, token: string) {
    const s = this.sessionForToken(id, token), cfg = this.cfg();
    const n = s.capture_failures + 1;
    if (n >= cfg.max_capture_failures) {
      this.touch(id, { capture_failures: n });
      this.toRefer(id, ["OCR_UNREADABLE"], s.phone);
      return { capture_failures: n, remaining: 0, status: "REFER", next: "REFER" };
    }
    this.touch(id, { capture_failures: n });
    return { capture_failures: n, remaining: cfg.max_capture_failures - n, next: "RETRY" };
  }

  /** POST /sessions/:id/document – OCR xong: C05 (hạn, tuổi) rồi C04 (trùng), trước Liveness.
   *  Giấy tờ: CCCD/thẻ Căn cước (số định danh 12 số) hoặc hộ chiếu (số hộ chiếu + quốc tịch).
   *  Hộ chiếu Việt Nam có in số định danh → tra trùng như CCCD; hộ chiếu nước ngoài tra theo quốc tịch + số hộ chiếu và luôn REFER. */
  async submitDocument(id: string, token: string, ocr: { doc_type?: "CCCD" | "PASSPORT"; full_name: string; id_number?: string; passport_no?: string; nationality?: string; dob: string; sex?: string; expiry: string; issued?: string; origin?: string; address?: string }) {
    const s = this.sessionForToken(id, token), cfg = this.cfg(), now = clock.now();
    if (!inList(s.status, ["CONSENTED", "DOC_CAPTURED"])) throw new ApiError(409, "INVALID_STATE", `Không gửi giấy tờ được ở trạng thái ${s.status}`);
    if (cfg.require_phone_otp && s.phone && !s.phone_verified_at) throw new ApiError(409, "PHONE_NOT_VERIFIED", "Cần xác minh số điện thoại trước");
    const docType = ocr?.doc_type === "PASSPORT" ? "PASSPORT" : "CCCD";
    const nationality = docType === "PASSPORT" ? String(ocr.nationality ?? "").toUpperCase() : "VNM";
    const passportNo = docType === "PASSPORT" ? normalizePassportNo(ocr.passport_no) : null;
    const idNumber = ocr?.id_number ? normalizeIdNumber(ocr.id_number) : null;
    const datesOk = /^\d{4}-\d{2}-\d{2}$/.test(ocr?.dob ?? "") && /^\d{4}-\d{2}-\d{2}$/.test(ocr?.expiry ?? "");
    if (!ocr?.full_name || !datesOk) throw new ApiError(422, "VALIDATION", "Dữ liệu OCR không hợp lệ");
    if (docType === "CCCD" && !idNumber) throw new ApiError(422, "VALIDATION", "Số CCCD phải đủ 12 chữ số");
    if (docType === "PASSPORT") {
      if (!passportNo || !/^[A-Z]{3}$/.test(nationality)) throw new ApiError(422, "VALIDATION", "Số hộ chiếu hoặc quốc tịch không hợp lệ");
      if (nationality === "VNM" && !idNumber) throw new ApiError(422, "VALIDATION", "Hộ chiếu Việt Nam cần số định danh cá nhân 12 số");
    }
    const foreign = docType === "PASSPORT" && nationality !== "VNM";
    // Khoá tra trùng: số định danh nếu có, không thì quốc tịch + số hộ chiếu
    const lookupKey = idNumber ?? `P:${nationality}:${passportNo}`;
    const idHash = hashIdNumber(lookupKey, this.salt);
    const base = {
      doc_type: docType, nationality, passport_masked: passportNo ? maskPassportNo(passportNo) : null,
      id_number_hash: idHash, id_number_masked: idNumber ? maskIdNumber(idNumber) : null, full_name: ocr.full_name, dob: ocr.dob, sex: ocr.sex ?? null,
      doc_expiry: ocr.expiry, address: ocr.address ?? null,
      ocr_json: JSON.stringify({ ...ocr, doc_type: docType, nationality, id_number: idNumber ?? undefined, passport_no: passportNo ?? undefined }),
    };

    // RULE-EKYC-10
    const dc = checkDocument({ dob: ocr.dob, expiry: ocr.expiry }, s.product, cfg, now);
    if (!dc.ok) {
      this.touch(id, base);
      this.finalReject(id, dc.reject, SYSTEM, s.phone);
      return { status: "REJECTED", next: dc.reject === "DOC_EXPIRED" ? "EXPIRED_DOC" : "REJECTED", reason: customerSafeReason(dc.reject), expiry: ocr.expiry };
    }

    // C05: giấy tờ đã khai báo mất / bị thu hồi trong CSDL quốc gia về dân cư (chỉ áp dụng khi có số định danh)
    const flags0: Flag[] = [];
    if (idNumber) {
      try {
        const st = await nationalIdCheck(idNumber);
        if (st !== "VALID") {
          const reason = st === "LOST" ? "DOC_REPORTED_LOST" : "DOC_REVOKED";
          this.touch(id, base);
          this.event("ekyc.fraud.document_not_valid", id, { status: st });
          this.finalReject(id, reason, SYSTEM, s.phone);
          return { status: "REJECTED", next: "DOC_REVOKED", reason: customerSafeReason(reason) };
        }
      } catch (e) { if (e instanceof AdapterError) flags0.push("NATIONAL_DB_UNAVAILABLE"); else throw e; }
    }

    // RULE-EKYC-09 + C19 §3: tra CIF ở Core Banking
    let found: { cif: CifRecord | null; accounts: { status: string; product: string }[] } | null = null, lookupFailed = false;
    try { found = await cbsFindCustomer(this.db, idHash, idNumber ?? ""); } catch (e) { if (e instanceof AdapterError) lookupFailed = true; else throw e; }
    const cif = found?.cif ?? null;
    // Chỉ tài khoản thanh toán mới tính là trùng; khoản vay / tiết kiệm thì mở thêm tài khoản trên CIF cũ
    const activeAccount = found?.accounts.find((a) => a.status === "ACTIVE" && a.product === "payment");
    const dormantAccount = !activeAccount && found?.accounts.find((a) => a.status === "DORMANT" && a.product === "payment");

    // Phiên khác cùng giấy tờ đang chạy trên thiết bị khác (chưa bỏ dở) → dừng, nghi mạo danh (C13)
    const busyElsewhere = this.db.get<{ id: string }>(`SELECT id FROM sessions WHERE id_number_hash = ? AND id <> ? AND device_id <> ?
      AND status IN ('CREATED','CONSENTED','DOC_CAPTURED','LIVENESS_DONE') AND last_activity_at >= ? LIMIT 1`, idHash, id, s.device_id, now - cfg.abandon_after_minutes * 60_000);
    if (busyElsewhere && !activeAccount) {
      this.touch(id, { ...base, status: "CANCELLED", decided_at: now, customer_reason: "ACTIVE_ELSEWHERE", retention_until: now + cfg.retention_withdrawn_hours * H });
      this.velocity("device_ids", s.device_id, idHash);
      this.event("ekyc.fraud.concurrent_session", id, { other: busyElsewhere.id });
      this.notify(busyElsewhere.id, "EKYC_CONCURRENT_ATTEMPT", ["PUSH"], s.phone, {});
      return { status: "CANCELLED", next: "ACTIVE_ELSEWHERE", reason: customerSafeReason("ACTIVE_ELSEWHERE") };
    }
    if (dormantAccount) {
      this.touch(id, { ...base, status: "STOPPED_DUPLICATE", last_step: "DOC_CAPTURED", decided_at: now, customer_reason: "DORMANT_ACCOUNT", cif_no: cif!.cif_no, retention_until: now + cfg.expire_after_days * D });
      this.event("ekyc.session.stopped_dormant", id);
      return { status: "STOPPED_DUPLICATE", next: "DORMANT", reason: customerSafeReason("DORMANT_ACCOUNT") };
    }

    const open = this.db.get<{ id: string }>(`SELECT id FROM sessions WHERE id_number_hash = ? AND id <> ? AND status IN ('ABANDONED','CREATED','CONSENTED','DOC_CAPTURED','LIVENESS_DONE') ORDER BY last_activity_at DESC LIMIT 1`, idHash, id);
    const prior = this.db.get(`SELECT id FROM sessions WHERE id_number_hash = ? AND id <> ? AND status = 'REJECTED' AND decided_at >= ?`, idHash, id, now - cfg.prior_rejection_days * D);
    const others = this.db.all<{ full_name: string | null; dob: string | null }>("SELECT full_name, dob FROM sessions WHERE id_number_hash = ? AND id <> ? AND purged_at IS NULL", idHash, id);
    const dd = dedup({ full_name: ocr.full_name, dob: ocr.dob }, {
      activeCustomer: cif && activeAccount ? cif : null,
      openSessionId: open?.id ?? null, rejectedWithinWindow: !!prior, otherRecords: others, lookupFailed,
    });
    if (dd.action === "STOP_DUPLICATE") {
      this.touch(id, { ...base, status: "STOPPED_DUPLICATE", last_step: "DOC_CAPTURED", decided_at: now, customer_reason: "STOPPED_DUPLICATE", retention_until: now + cfg.expire_after_days * D });
      this.event("ekyc.session.stopped_duplicate", id);
      return { status: "STOPPED_DUPLICATE", next: "DUPLICATE", reason: customerSafeReason("STOPPED_DUPLICATE") };
    }
    if (dd.action === "RESUME") {
      // Mở lại phiên cũ (C06); phiên hiện tại huỷ, tăng velocity nếu khác thiết bị
      const old = this.session(dd.sessionId);
      if (old.device_id !== s.device_id) this.velocity("device_ids", s.device_id, idHash);
      this.touch(id, { status: "CANCELLED", decided_at: now, retention_until: now });
      return { status: "CANCELLED", next: "RESUME", resume_session_id: dd.sessionId, resume_token: old.device_id === s.device_id ? old.token : null };
    }

    // C19 §3: xác định CIF dùng để mở tài khoản
    const cifFlags: Flag[] = [];
    let cifMode: "NEW" | "EXISTING" | "UPGRADE_CANDIDATE" = "NEW", cifNo: string | null = null, candidate: string | null = null;
    if (cif) {
      cifMode = "EXISTING"; cifNo = cif.cif_no;
      // CIF có sẵn nhưng họ tên / ngày sinh khác giấy tờ (đổi tên, nhập sai) – nhân viên phải cập nhật CIF trước
      if (asciiName(cif.full_name) !== asciiName(ocr.full_name) || cif.dob !== ocr.dob) cifFlags.push("CIF_DATA_MISMATCH");
    } else if (!lookupFailed && docType === "CCCD") {
      // CIF cũ mở bằng CMND 9 số: số CCCD mới không tìm thấy, phải dò theo họ tên + ngày sinh
      const cands = cbsFindLegacyCandidates(this.db, ocr.full_name, ocr.dob);
      if (cands.length) { cifMode = "UPGRADE_CANDIDATE"; candidate = cands.map((c) => c.cif_no).join(","); cifFlags.push("POSSIBLE_DUPLICATE_CIF"); }
    }

    // C13: số CCCD khác nhau trên cùng thiết bị trong 30 ngày
    this.velocity("device_ids", s.device_id, idHash);
    const flags: Flag[] = [...dd.flags, ...flags0, ...cifFlags];
    if (this.velocityCount("device_ids", s.device_id, 30 * D, true) >= cfg.velocity_device_ids_30d) flags.push("DEVICE_MULTI_IDENTITY");
    if (s.device_rooted) flags.push("DEVICE_RISK");
    // Người nước ngoài: cần kiểm tra thị thực/thẻ tạm trú và mục đích mở tài khoản – không STP
    if (foreign) flags.push("FOREIGN_NATIONAL");
    this.touch(id, { ...base, status: "DOC_CAPTURED", last_step: "DOC_CAPTURED", flags_json: JSON.stringify(flags), warnings_json: JSON.stringify(dc.warnings), cif_mode: cifMode, cif_no: cifNo, cif_candidate: candidate });
    const cifView = cif ? { mode: cifMode, has_loan: cif.segment === "LOAN", since_year: new Date(cif.created_at).getUTCFullYear() } : { mode: cifMode };
    return { status: "DOC_CAPTURED", next: "NFC", warnings: dc.warnings, cif: cifView };
  }

  /** POST /sessions/:id/chip – C11: chip hợp lệ ⇒ nguồn so khớp CHIP_DG2; OCR ≠ chip ⇒ cờ */
  submitChip(id: string, token: string, input: { skipped?: boolean; dg1?: { full_name: string; id_number?: string; passport_no?: string; nationality?: string; dob: string; expiry: string }; dg13?: { old_id_number?: string }; sod_valid?: boolean; chip_auth?: boolean }) {
    const s = this.sessionForToken(id, token);
    if (s.status !== "DOC_CAPTURED") throw new ApiError(409, "INVALID_STATE", `Không đọc chip được ở trạng thái ${s.status}`);
    const flags = new Set<Flag>(j<Flag[]>(s.flags_json, []));
    flags.delete("NFC_SKIPPED"); flags.delete("CHIP_AUTH_FAILED"); flags.delete("DOC_DATA_MISMATCH");
    let matchSource: "CHIP_DG2" | "OCR_FRONT" = "OCR_FRONT", verified = 0, diff: string[] = [];
    if (input?.skipped || !input?.dg1) flags.add("NFC_SKIPPED");
    else if (!input.sod_valid) flags.add("CHIP_AUTH_FAILED");
    else {
      verified = 1; matchSource = "CHIP_DG2";
      diff = ocrChipMismatch(j(s.ocr_json, {} as any), input.dg1);
      if (diff.length) flags.add("DOC_DATA_MISMATCH");
    }
    // C19 §3.2: số CMND cũ trong DG13 (chip đã xác thực chữ ký số) khớp CIF cũ → nối CIF, không cần nhân viên
    let cifUpgraded: null | { legacy_id_masked: string | null } = null;
    const patch: Row = {};
    if (s.cif_mode === "UPGRADE_CANDIDATE" && s.cif_candidate) {
      const old = verified && input.dg13?.old_id_number ? legacyHash(this.salt, input.dg13.old_id_number) : null;
      const hit = old ? this.db.get<CifRecord>(`SELECT * FROM cbs_cif WHERE legacy_id_hash = ? AND cif_no IN (${s.cif_candidate.split(",").map(() => "?").join(",")})`, old, ...s.cif_candidate.split(",")) : null;
      if (hit) {
        flags.delete("POSSIBLE_DUPLICATE_CIF");
        Object.assign(patch, { cif_mode: "UPGRADE", cif_no: hit.cif_no });
        cifUpgraded = { legacy_id_masked: hit.legacy_id_masked };
        this.audit(id, SYSTEM, "CIF_MATCHED_BY_LEGACY_ID", { after: { cif_no: hit.cif_no } });
      } else flags.add("POSSIBLE_DUPLICATE_CIF");
    }
    this.touch(id, { chip_json: input?.dg1 ? JSON.stringify(input) : null, chip_verified: verified, match_source: matchSource, flags_json: JSON.stringify([...flags]), ...patch });
    const profileNeeded = this.cfg().require_kyc_profile && !s.profile_json;
    return { chip_verified: !!verified, match_source: matchSource, mismatch: diff, cif_upgraded: cifUpgraded, next: profileNeeded ? "PROFILE" : "LIVENESS" };
  }

  /* ---------- C20 · Thông tin KYC bổ sung ---------- */
  /** POST /sessions/:id/profile – nghề nghiệp, mục đích, thu nhập, FATCA, chủ sở hữu hưởng lợi (Luật PCRT – C20) */
  submitProfile(id: string, token: string, p: { occupation: string; purpose: string; income_band: string; fatca_us_person: boolean; acting_for_self: boolean; occupation_other?: string }) {
    const s = this.sessionForToken(id, token);
    if (s.status !== "DOC_CAPTURED") throw new ApiError(409, "INVALID_STATE", "Cần hoàn tất bước giấy tờ trước");
    if (!(OCCUPATIONS as readonly string[]).includes(p?.occupation) || !(PURPOSES as readonly string[]).includes(p?.purpose) || !(INCOME_BANDS as readonly string[]).includes(p?.income_band))
      throw new ApiError(422, "VALIDATION", "Thông tin nghề nghiệp, mục đích hoặc thu nhập không hợp lệ");
    if (typeof p.fatca_us_person !== "boolean" || typeof p.acting_for_self !== "boolean") throw new ApiError(422, "VALIDATION", "Cần trả lời câu hỏi FATCA và chủ sở hữu hưởng lợi");
    if (p.occupation === "OTHER" && !p.occupation_other?.trim()) throw new ApiError(422, "VALIDATION", "Vui lòng ghi rõ nghề nghiệp");
    const flags = new Set<Flag>(j<Flag[]>(s.flags_json, []));
    flags.delete("FATCA_US_PERSON"); flags.delete("BENEFICIAL_OWNER_DECLARED");
    // FATCA: US person cần mẫu W-9 do nhân viên thu; mở hộ người khác: phải nhận biết chủ sở hữu hưởng lợi → không STP
    if (p.fatca_us_person) flags.add("FATCA_US_PERSON");
    if (!p.acting_for_self) flags.add("BENEFICIAL_OWNER_DECLARED");
    const profile = { occupation: p.occupation, occupation_other: p.occupation_other?.trim() || null, purpose: p.purpose, income_band: p.income_band, fatca_us_person: p.fatca_us_person, acting_for_self: p.acting_for_self };
    this.touch(id, { profile_json: JSON.stringify(profile), flags_json: JSON.stringify([...flags]) });
    this.audit(id, CUSTOMER, "KYC_PROFILE_SUBMITTED", { after: profile });
    return { ok: true, next: "ACCOUNT_NUMBER", review_required: p.fatca_us_person || !p.acting_for_self };
  }

  /* ---------- C19 §7 · Chọn số tài khoản ---------- */
  /** GET /sessions/:id/account-numbers?q= – gợi ý số theo SĐT, số khách nhập và vài số ngẫu nhiên */
  accountNumberOptions(id: string, token: string, q?: string | null) {
    const s = this.sessionForToken(id, token);
    const opt = (no: string) => {
      const err = validateAccountNo(no), cls = classifyAccountNo(no, s.phone);
      // Giả định chờ PO chốt (C19 §7): số đẹp thu phí khi tài khoản có số dư lần đầu; số theo SĐT và số thường miễn phí
      return { account_no: no, valid: !err, error: err, available: !err && isAccountNoFree(this.db, no, id), tier: cls.tier, reasons: cls.reasons, fee_vnd: cls.tier === "VIP" ? VANITY_FEE_VND : 0 };
    };
    const random = Array.from({ length: 3 }, () => "1903" + String(randomInt(10_000_000, 99_999_999)));
    return {
      phone: s.phone ? opt(s.phone) : null,
      query: q ? opt(String(q).replace(/\s/g, "")) : null,
      suggestions: random.map(opt).filter((o) => o.available),
      current: this.db.get("SELECT account_no, tier, expires_at FROM account_reservations WHERE session_id = ?", id) ?? null,
    };
  }
  /** POST /sessions/:id/account-number – giữ số trong account_reservation_minutes; null = để ngân hàng cấp ngẫu nhiên */
  reserveAccountNumber(id: string, token: string, accountNo: string | null) {
    const s = this.sessionForToken(id, token), cfg = this.cfg(), now = clock.now();
    if (s.status !== "DOC_CAPTURED") throw new ApiError(409, "INVALID_STATE", "Chỉ chọn số trước bước xác thực khuôn mặt");
    this.db.run("DELETE FROM account_reservations WHERE session_id = ?", id);
    if (!accountNo) { this.touch(id, { requested_account_no: null }); return { reserved: null, next: "LIVENESS" }; }
    const no = String(accountNo).replace(/\s/g, "");
    const err = validateAccountNo(no);
    if (err) throw new ApiError(422, "VALIDATION", err);
    if (!isAccountNoFree(this.db, no, id)) throw new ApiError(409, "ACCOUNT_NO_TAKEN", "Số tài khoản này đã có người dùng hoặc đang được giữ");
    const tier = classifyAccountNo(no, s.phone).tier;
    const expires = now + cfg.account_reservation_minutes * 60_000;
    this.db.run("INSERT INTO account_reservations (account_no, session_id, tier, expires_at) VALUES (?, ?, ?, ?) ON CONFLICT(account_no) DO UPDATE SET session_id = excluded.session_id, tier = excluded.tier, expires_at = excluded.expires_at", no, id, tier, expires);
    this.touch(id, { requested_account_no: no });
    this.audit(id, CUSTOMER, "ACCOUNT_NO_RESERVED", { after: { account_no: no, tier } });
    return { reserved: { account_no: no, tier, expires_at: expires }, next: "LIVENESS" };
  }

  /* ---------- C14 · SDK không chụp được khuôn mặt ---------- */
  /** POST /sessions/:id/liveness-failures – NO_FACE, MULTIPLE_FACES, TOO_DARK, OCCLUDED (kính, khẩu trang) tính lượt; INTERRUPTED (cuộc gọi, ẩn app) không tính */
  livenessFailure(id: string, token: string, reason: string) {
    const s = this.sessionForToken(id, token), cfg = this.cfg(), now = clock.now();
    if (s.status !== "DOC_CAPTURED") throw new ApiError(409, "INVALID_STATE", "Không ở bước xác thực khuôn mặt");
    const valid = ["NO_FACE", "MULTIPLE_FACES", "TOO_DARK", "OCCLUDED", "INTERRUPTED"];
    if (!valid.includes(reason)) throw new ApiError(422, "VALIDATION", "Lý do không hợp lệ");
    if (s.liveness_locked_until && s.liveness_locked_until > now) throw new ApiError(423, "LIVENESS_LOCKED", "Tạm khoá xác thực khuôn mặt", { locked_until: s.liveness_locked_until });
    if (reason === "INTERRUPTED") { this.touch(id); return { counted: false, attempts: s.liveness_attempts, remaining: cfg.liveness_max_attempts - s.liveness_attempts }; }
    const attempts = s.liveness_attempts + 1;
    this.velocity("liveness_fail", s.device_id);
    const locked = attempts >= cfg.liveness_max_attempts ? now + cfg.liveness_lock_hours * H : null;
    this.touch(id, { liveness_attempts: attempts, liveness_locked_until: locked });
    this.audit(id, CUSTOMER, "LIVENESS_CAPTURE_FAILED", { reason });
    return { counted: true, attempts, remaining: Math.max(0, cfg.liveness_max_attempts - attempts), locked_until: locked };
  }

  /** POST /sessions/:id/liveness – nhận kết quả SDK, sàng lọc CIC/AML, ra quyết định (A01 §3–4) */
  async submitLiveness(id: string, token: string, input: { liveness: number; face_match: number }) {
    const s = this.sessionForToken(id, token), cfg = this.cfg();
    if (s.status !== "DOC_CAPTURED" || !s.match_source) throw new ApiError(409, "INVALID_STATE", "Cần hoàn tất bước giấy tờ và chip trước");
    if (cfg.require_kyc_profile && !s.profile_json) throw new ApiError(409, "PROFILE_REQUIRED", "Cần khai thông tin bổ sung trước");
    if (s.liveness_locked_until && s.liveness_locked_until > clock.now()) throw new ApiError(423, "LIVENESS_LOCKED", "Tạm khoá xác thực khuôn mặt", { locked_until: s.liveness_locked_until });
    const liveness = Number(input?.liveness), face = Number(input?.face_match);
    if (!(liveness >= 0 && liveness <= 1) || !(face >= 0 && face <= 1)) throw new ApiError(422, "VALIDATION", "Điểm liveness / face_match phải trong 0–1");
    if (liveness < cfg.liveness_fail) this.velocity("liveness_fail", s.device_id);
    this.touch(id, { status: "LIVENESS_DONE", last_step: "LIVENESS_DONE", liveness, face_match: face });

    // SCREENING
    this.db.patchSession(id, { status: "SCREENING" });
    const idNumber = screeningKey(j<Row>(s.ocr_json, {}));
    let cic: CicResult | null = null, cicTimeout = false;
    try { cic = await cicLookup(idNumber); } catch (e) { if (e instanceof AdapterError) cicTimeout = true; else throw e; }
    const aml = await amlScreen(idNumber);
    const risk = riskScore(idNumber, cic, aml);
    this.db.patchSession(id, { cic_json: JSON.stringify(cic ?? { timeout: true }), pep: aml.pep ? 1 : 0, sanction: aml.sanction ? 1 : 0, risk_score: risk });

    const d = decide({ flags: j<Flag[]>(s.flags_json, []), matchSource: s.match_source, liveness, faceMatch: face, riskScore: risk, pep: aml.pep, sanction: aml.sanction, cicTimeout }, cfg);
    if (d.outcome === "REJECTED") { this.finalReject(id, d.reason, SYSTEM, s.phone); return this.result(id); }
    if (d.outcome === "REFER") { this.toRefer(id, d.reasons, s.phone); return this.result(id); }
    this.approve(id, "STP_APPROVED", SYSTEM, null, null);
    return this.result(id);
  }

  /** GET /sessions/:id – trạng thái cho app (không lộ lý do nội bộ) */
  result(id: string) {
    const s = this.session(id);
    const outcome = inList(s.status, ["STP_APPROVED", "APPROVED"]) ? "approved" : s.status === "REJECTED" ? "rejected" : inList(s.status, IN_QUEUE) ? "refer" : null;
    const ir = s.status === "PENDING_CUSTOMER_INFO" ? this.openInfoRequest(id) : null;
    return {
      session_id: id, status: s.status, outcome, last_step: s.last_step,
      account_no: s.account_no ?? null, holder: s.account_no ? s.full_name : null,
      // C19: quyết định KYC và việc mở tài khoản ở CBS là hai bước tách rời (eventual consistency)
      account_status: s.account_status ?? null, account_business_date: s.account_business_date ?? null,
      account_attempts: s.account_attempts ?? 0, vanity_lost: !!s.vanity_lost, requested_account_no: s.requested_account_no ?? null,
      cif_mode: s.cif_mode ?? null,
      setup: s.cif_no ? this.setupState(s.cif_no) : { login: false, smart_otp: false },
      reason: s.status === "REJECTED" ? customerSafeReason(s.customer_reason) : null,
      queued_at: s.queued_at, decided_at: s.decided_at,
      info_request: ir ? { id: ir.id, items: j<string[]>(ir.items_json, []), message: ir.message, deadline_at: ir.deadline_at } : null,
    };
  }

  /** GET /sessions/resume?device_id – phiên dở gần nhất của thiết bị (C06) */
  findResumable(deviceId: string) {
    const cfg = this.cfg();
    const s = this.db.get(`SELECT * FROM sessions WHERE device_id = ? AND status IN ('ABANDONED','CREATED','CONSENTED','DOC_CAPTURED','LIVENESS_DONE') ORDER BY last_activity_at DESC LIMIT 1`, deviceId);
    if (!s) return null;
    return {
      session_id: s.id, token: s.token, status: s.status, last_step: s.last_step,
      resume_screen: this.stepToScreen(s.last_step, s), reconsent_required: !!s.terms_version && s.terms_version !== cfg.terms_version,
      expires_at: s.last_activity_at + cfg.expire_after_days * D,
    };
  }
  private stepToScreen(step: string | null, s?: Row) {
    // Liveness luôn làm lại (RULE-EKYC-11) nên LIVENESS_DONE quay về bước khuôn mặt; chưa khai KYC bổ sung thì về bước đó
    if (step === "DOC_CAPTURED" || step === "LIVENESS_DONE") return s && this.cfg().require_kyc_profile && !s.profile_json ? "PROFILE" : "LIVENESS";
    if (step === "CONSENTED") return s && this.cfg().require_phone_otp && s.phone && !s.phone_verified_at ? "PHONE_OTP" : "DOC";
    return "CONSENT";
  }

  /** POST /sessions/:id/resume */
  resume(id: string, token: string) {
    const s = this.sessionForToken(id, token), cfg = this.cfg();
    if (!inList(s.status, ["ABANDONED", ...ACTIVE])) throw new ApiError(409, "INVALID_STATE", "Không thể tiếp tục phiên này");
    if (s.terms_version && s.terms_version !== cfg.terms_version) throw new ApiError(409, "TERMS_OUTDATED", "Cần đồng ý lại điều khoản", { terms_version: cfg.terms_version });
    const back = s.last_step === "LIVENESS_DONE" ? "DOC_CAPTURED" : s.last_step ?? "CREATED";
    this.touch(id, { status: back, last_step: back, liveness: null, face_match: null });
    this.audit(id, CUSTOMER, "SESSION_RESUMED", { before: s.status, after: back });
    return { status: back, next: this.stepToScreen(back, s) };
  }

  /** POST /sessions/:id/cancel – Làm lại từ đầu: xoá dữ liệu tạm */
  cancel(id: string, token: string) {
    const s = this.sessionForToken(id, token);
    if (inList(s.status, FINAL) || inList(s.status, IN_QUEUE)) throw new ApiError(409, "INVALID_STATE", "Không huỷ được hồ sơ đã gửi");
    this.purgePersonalData(id);
    this.touch(id, { status: "CANCELLED", decided_at: clock.now() });
    return { status: "CANCELLED" };
  }

  /** POST /sessions/:id/consents/withdraw – RULE-EKYC-15 (C12) */
  withdrawConsent(id: string, token: string, scope: string) {
    const s = this.sessionForToken(id, token), cfg = this.cfg(), now = clock.now();
    if (!["identity", "screening", "marketing"].includes(scope)) throw new ApiError(422, "VALIDATION", "Phạm vi không hợp lệ");
    this.db.run("INSERT INTO consents (session_id, scope, status, terms_version, created_at) VALUES (?, ?, 'WITHDRAWN', ?, ?)", id, scope, s.terms_version ?? cfg.terms_version, now);
    this.audit(id, CUSTOMER, "CONSENT_WITHDRAWN", { reason: scope });
    if (scope === "marketing") return { result: "WITHDRAWN", message: "Đã ngừng gửi ưu đãi." };
    if (s.account_no) return { result: "RETAINED", message: "Bạn đã có tài khoản nên dữ liệu định danh phải được lưu theo quy định phòng, chống rửa tiền. Chúng tôi ngừng mọi xử lý ngoài mục đích bắt buộc." };
    this.touch(id, { status: "CANCELLED", decided_at: now, retention_until: now + cfg.retention_withdrawn_hours * H });
    this.event("ekyc.consent.withdrawn", id);
    return { result: "CANCELLED", message: "Đã rút lại đồng ý. Dữ liệu sẽ được xoá trong 24 giờ.", delete_by: now + cfg.retention_withdrawn_hours * H };
  }

  /** GET /sessions/:id/notifications – hộp thư của khách (bản demo) */
  customerNotifications(id: string, token: string) {
    this.sessionForToken(id, token);
    return this.db.all("SELECT id, template, channels, status, payload, created_at FROM notifications WHERE session_id = ? AND channels <> 'INTERNAL' ORDER BY id DESC", id)
      .map((n) => ({ ...n, payload: j(n.payload, {}) }));
  }

  /** POST /sessions/:id/info-request/submit – khách gửi bổ sung (C07) */
  submitInfo(id: string, token: string, docs: { items: string[] }) {
    const s = this.sessionForToken(id, token), now = clock.now();
    if (s.status !== "PENDING_CUSTOMER_INFO") throw new ApiError(409, "INVALID_STATE", "Hồ sơ không chờ bổ sung");
    const ir = this.openInfoRequest(id)!;
    const need = j<string[]>(ir.items_json, []);
    const got = new Set(docs?.items ?? []);
    const missing = need.filter((x) => !got.has(x));
    if (missing.length) throw new ApiError(422, "MISSING_ITEMS", "Còn thiếu hạng mục cần bổ sung", { missing });
    this.db.run("UPDATE info_requests SET status = 'FULFILLED', fulfilled_at = ? WHERE id = ?", now, ir.id);
    this.touch(id, { status: "REFER_RESUBMITTED", resubmitted: 1, sla_paused_ms: s.sla_paused_ms + (now - (s.sla_paused_at ?? now)), sla_paused_at: null });
    this.audit(id, CUSTOMER, "INFO_RESUBMITTED", { after: need });
    this.event("ekyc.info.resubmitted", id);
    return this.result(id);
  }
  private openInfoRequest(id: string) {
    return this.db.get("SELECT * FROM info_requests WHERE session_id = ? AND status = 'OPEN' ORDER BY id DESC LIMIT 1", id);
  }

  /* ================= Chuyển trạng thái dùng chung ================= */
  private toRefer(id: string, reasons: ReferReason[], phone: string | null) {
    const now = clock.now();
    this.db.patchSession(id, { status: "REFER", reasons_json: JSON.stringify(reasons), queued_at: now, sla_paused_at: null, sla_paused_ms: 0 });
    // Số tài khoản khách chọn được giữ đến hết SLA xét duyệt + 1 giờ (C19 §7)
    const until = now + (this.cfg().sla_hours + 1) * H;
    this.db.run("UPDATE account_reservations SET expires_at = CASE WHEN expires_at > ? THEN expires_at ELSE ? END WHERE session_id = ?", until, until, id);
    this.audit(id, SYSTEM, "REFERRED", { after: reasons });
    this.event("ekyc.decision.referred", id, { reasons });
    this.notify(id, "EKYC_UNDER_REVIEW", ["PUSH"], phone, { hours: this.cfg().sla_hours });
  }
  private finalReject(id: string, reason: string, actor: Actor, phone: string | null, note?: string) {
    const now = clock.now(), cfg = this.cfg();
    this.db.patchSession(id, { status: "REJECTED", customer_reason: reason, decided_at: now, retention_until: now + cfg.retention_rejected_days * D, assignee_id: null });
    this.db.run("INSERT INTO kyc_decisions (session_id, decision, decided_by, maker_id, internal_reason, note, decided_at) VALUES (?, 'REJECTED', ?, ?, ?, ?, ?)",
      id, actor.id, actor.role === "SYSTEM" ? null : actor.id, reason, note ?? null, now);
    this.audit(id, actor, actor.role === "SYSTEM" ? "AUTO_REJECTED" : "DECISION_REJECT", { reason });
    this.event("ekyc.decision.completed", id, { decision: "REJECTED" });
    this.notify(id, "EKYC_REJECTED", ["PUSH", "SMS"], phone, customerSafeReason(reason));
  }
  /** Ghi quyết định duyệt rồi phát sự kiện; việc mở tài khoản ở CBS chạy tách rời (C19 §6 – eventual consistency).
   *  Bản dev gọi consumer ngay trong cùng request để mô phỏng Pub/Sub giao tức thì; lỗi thì job account-opening-retry thử lại. */
  private approve(id: string, status: "STP_APPROVED" | "APPROVED", actor: Actor, makerId: string | null, checkerId: string | null, note?: string) {
    const s = this.session(id), now = clock.now();
    this.db.patchSession(id, { status, decided_at: now, assignee_id: null, pending_maker_id: null, account_status: "OPENING", account_attempts: 0, account_next_at: now, account_error: null });
    this.db.run("INSERT INTO kyc_decisions (session_id, decision, decided_by, maker_id, checker_id, note, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      id, status, actor.id, makerId, checkerId, note ?? null, now);
    this.audit(id, actor, status === "STP_APPROVED" ? "AUTO_APPROVED" : checkerId ? "CHECKER_APPROVE" : "DECISION_APPROVE");
    this.event("ekyc.decision.completed", id, { decision: status, product: s.product });
    // Push đi qua APNs/FCM ở nước ngoài → không mang số tài khoản (P01 §4.1); số tài khoản chỉ gửi qua SMS khi CBS đã mở xong
    this.notify(id, "EKYC_APPROVED", ["PUSH"], s.phone, {});
    this.openAccount(id);
  }

  /** Consumer của ekyc.decision.completed: mở CIF + tài khoản ở CBS. Idempotent theo session id. */
  openAccount(id: string) {
    const s = this.session(id), cfg = this.cfg(), now = clock.now();
    if (s.account_status !== "OPENING" && s.account_status !== "FAILED") return this.result(id);
    const attempt = (s.account_attempts ?? 0) + 1;
    const ocr = j<Row>(s.ocr_json, {});
    const payload = toCbsCustomer({ full_name: ocr.full_name, dob: ocr.dob, sex: ocr.sex, origin: ocr.origin, address: s.address ?? ocr.address, nationality: s.nationality });
    try {
      const r = cbsOpenAccount(this.db, {
        idempotencyKey: id, attempt, idNumber: ocr.id_number ?? "", idHash: s.id_number_hash,
        cif: { mode: s.cif_mode === "UPGRADE" ? "UPGRADE" : s.cif_mode === "EXISTING" ? "EXISTING" : "NEW", cif_no: s.cif_no ?? null },
        customer: { full_name: ocr.full_name, dob: ocr.dob }, accountNo: s.requested_account_no ?? null, product: s.product, cutoffHour: cfg.cbs_cutoff_hour,
      });
      const vanityLost = !!s.requested_account_no && !r.vanity_used;
      this.db.patchSession(id, {
        account_status: "ACTIVE", account_no: r.account.account_no, cif_no: r.cif_no, account_attempts: attempt, account_next_at: null, account_error: null,
        account_business_date: r.account.business_date, account_opened_at: now, vanity_lost: vanityLost ? 1 : 0, cbs_payload_json: JSON.stringify(payload),
      });
      this.db.run("DELETE FROM account_reservations WHERE session_id = ?", id);
      if (s.cif_mode === "UPGRADE") this.audit(id, SYSTEM, "CIF_ID_UPGRADED", { after: { cif_no: r.cif_no } });
      this.audit(id, SYSTEM, "ACCOUNT_OPENED", { after: { account_no: r.account.account_no, cif_no: r.cif_no, attempt, business_date: r.account.business_date } });
      this.event("account.opened", id, { account_no: r.account.account_no, cif_no: r.cif_no, attempt });
      if (payload.address.status === "MAPPED") this.event("data.quality.address_ward_review", id, { new_province: payload.address.new_province });
      this.notify(id, "ACCOUNT_OPENED", ["SMS"], s.phone, { account_no: r.account.account_no });
    } catch (e) {
      if (!(e instanceof AdapterError)) throw e;
      const dead = attempt >= cfg.account_max_attempts;
      const wait = ACCOUNT_BACKOFF_SECONDS[Math.min(attempt - 1, ACCOUNT_BACKOFF_SECONDS.length - 1)] * 1000;
      this.db.patchSession(id, { account_status: dead ? "FAILED" : "OPENING", account_attempts: attempt, account_next_at: dead ? null : now + wait, account_error: e.code });
      this.audit(id, SYSTEM, dead ? "ACCOUNT_OPEN_DEAD_LETTER" : "ACCOUNT_OPEN_RETRY", { reason: `${e.code} · lần ${attempt}` });
      if (dead) {
        this.event("ops.account.dead_letter", id, { attempts: attempt, error: e.code });
        this.notify(id, "ACCOUNT_OPEN_DELAYED", ["PUSH", "SMS"], s.phone, {});
        this.notify(null, "OPS_ACCOUNT_DEAD_LETTER", ["INTERNAL"], null, { session_id: id });
      }
    }
    return this.result(id);
  }

  /* ---------- Vận hành: hồ sơ đã duyệt nhưng chưa có tài khoản ---------- */
  /** GET /ops/account-openings – hồ sơ OPENING / FAILED, cũ nhất trước */
  accountOpenings(viewer: Staff) {
    if (viewer.role === "CS") throw new ApiError(403, "FORBIDDEN", "Không đủ quyền");
    const now = clock.now(), cfg = this.cfg();
    return this.db.all("SELECT id, status, full_name, account_status, account_attempts, account_next_at, account_error, decided_at, stuck_alerted_at, product FROM sessions WHERE account_status IN ('OPENING','FAILED') ORDER BY decided_at")
      .map((r) => ({
        id: r.id, decision: r.status, name_masked: r.full_name ? maskName(r.full_name) : "—", account_status: r.account_status, attempts: r.account_attempts,
        next_retry_at: r.account_next_at, error: r.account_error, decided_at: r.decided_at, minutes: Math.round((now - r.decided_at) / 60_000),
        stuck: now - r.decided_at > cfg.account_stuck_minutes * 60_000, alerted: !!r.stuck_alerted_at,
      }));
  }
  /** GET /ops/address-reviews – tài khoản đã mở có địa chỉ chuyển sang 2 cấp, chờ đối chiếu tên xã/phường mới (C19 §4.1) */
  addressReviews(viewer: Staff) {
    if (viewer.role === "CS") throw new ApiError(403, "FORBIDDEN", "Không đủ quyền");
    return this.db.all("SELECT id, full_name, account_no, account_opened_at, cbs_payload_json FROM sessions WHERE account_status = 'ACTIVE' AND cbs_payload_json IS NOT NULL ORDER BY account_opened_at DESC LIMIT 200")
      .map((r) => ({ id: r.id, name_masked: r.full_name ? maskName(r.full_name) : "—", account_no: r.account_no, opened_at: r.account_opened_at, address: j<Row>(r.cbs_payload_json, {}).address }))
      .filter((r) => r.address && r.address.status !== "UNCHANGED");
  }
  /** POST /ops/account-openings/:id/retry – nhân viên vận hành thử lại sau khi CBS hồi phục */
  retryAccountOpening(id: string, viewer: Staff) {
    if (viewer.role === "CS") throw new ApiError(403, "FORBIDDEN", "Không đủ quyền");
    const s = this.session(id);
    if (!inList(s.account_status ?? "", ["OPENING", "FAILED"])) throw new ApiError(409, "INVALID_STATE", "Hồ sơ không chờ mở tài khoản");
    this.db.patchSession(id, { account_status: "OPENING", account_attempts: 0 });
    this.audit(id, viewer, "ACCOUNT_OPEN_MANUAL_RETRY");
    return this.openAccount(id);
  }

  /* ---------- C21 · Thiết lập ngân hàng số ---------- */
  private setupState(cifNo: string) {
    return { login: !!this.db.get("SELECT 1 FROM digital_users WHERE cif_no = ?", cifNo), smart_otp: !!this.db.get("SELECT 1 FROM smart_otp WHERE cif_no = ?", cifNo) };
  }
  private hashSecret(secret: string) { const salt = randomBytes(16); return `scrypt$${salt.toString("hex")}$${scryptSync(secret, salt, 32).toString("hex")}`; }
  private activeAccount(id: string, token: string) {
    const s = this.sessionForToken(id, token);
    if (s.account_status !== "ACTIVE" || !s.cif_no) throw new ApiError(409, "ACCOUNT_NOT_READY", "Tài khoản chưa mở xong");
    return s;
  }
  /** POST /sessions/:id/login-setup – tên đăng nhập + mật khẩu (băm scrypt, không lưu bản rõ) */
  setupLogin(id: string, token: string, input: { username: string; password: string }) {
    const s = this.activeAccount(id, token);
    if (this.setupState(s.cif_no).login) throw new ApiError(409, "ALREADY_SET", "Tài khoản đăng nhập đã được tạo");
    const username = String(input?.username ?? "").trim().toLowerCase(), pw = String(input?.password ?? "");
    const errs = credentialIssues(username, pw, { dob: s.dob, phone: s.phone });
    if (errs.length) throw new ApiError(422, "VALIDATION", "Tên đăng nhập hoặc mật khẩu chưa đạt yêu cầu", { rules: errs });
    if (this.db.get("SELECT 1 FROM digital_users WHERE username = ?", username)) throw new ApiError(409, "USERNAME_TAKEN", "Tên đăng nhập đã có người dùng");
    this.db.run("INSERT INTO digital_users (username, cif_no, session_id, password_hash, created_at) VALUES (?, ?, ?, ?, ?)", username, s.cif_no, id, this.hashSecret(pw), clock.now());
    this.audit(id, CUSTOMER, "DIGITAL_LOGIN_CREATED", { after: { username } });
    return { ok: true, username, next: "SMART_OTP" };
  }
  /** POST /sessions/:id/smart-otp – kích hoạt Smart OTP, gắn đúng 1 thiết bị (QĐ 2345: xác thực giao dịch trên thiết bị đã đăng ký) */
  activateSmartOtp(id: string, token: string, input: { pin: string }) {
    const s = this.activeAccount(id, token);
    if (!this.setupState(s.cif_no).login) throw new ApiError(409, "LOGIN_REQUIRED", "Cần tạo tài khoản đăng nhập trước");
    const pin = String(input?.pin ?? "");
    const errs = pinIssues(pin, { dob: s.dob, phone: s.phone });
    if (errs.length) throw new ApiError(422, "VALIDATION", "Mã PIN Smart OTP chưa đạt yêu cầu", { rules: errs });
    const prev = this.db.get<{ device_id: string }>("SELECT device_id FROM smart_otp WHERE cif_no = ?", s.cif_no);
    this.db.run(`INSERT INTO smart_otp (cif_no, device_id, pin_hash, activated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(cif_no) DO UPDATE SET device_id = excluded.device_id, pin_hash = excluded.pin_hash, activated_at = excluded.activated_at`, s.cif_no, s.device_id, this.hashSecret(pin), clock.now());
    const replaced = prev && prev.device_id !== s.device_id ? prev.device_id : null;
    this.audit(id, CUSTOMER, "SMART_OTP_ACTIVATED", { after: { device: s.device_model }, reason: replaced ? "REBOUND" : undefined });
    if (replaced) this.notify(id, "SMART_OTP_DEVICE_CHANGED", ["SMS"], s.phone, {});
    return { ok: true, device_bound: s.device_model ?? s.device_id, replaced_previous_device: !!replaced };
  }

  /** Xoá dữ liệu cá nhân của một hồ sơ (C12, D01 §5). Giữ device_id và id_number_hash cho chống gian lận lặp lại – chờ DPO chốt (D01 §7) */
  purgePersonalData(id: string) {
    this.db.patchSession(id, {
      ocr_json: null, chip_json: null, full_name: null, dob: null, sex: null, id_number_masked: null, passport_masked: null,
      phone: null, cic_json: null, liveness: null, face_match: null, purged_at: clock.now(),
    });
    this.db.run("UPDATE notifications SET recipient = NULL, payload = NULL WHERE session_id = ?", id);
  }

  /* ================= Compliance: hàng đợi & xét duyệt ================= */

  /** Dòng trong hàng đợi (PII che, không có dữ liệu sàng lọc) */
  private item(s: Row, viewer: Staff) {
    const cfg = this.cfg(), now = clock.now();
    const assignee = s.assignee_id ? this.db.get<Staff>("SELECT id, name, role FROM staff WHERE id = ?", s.assignee_id) : null;
    const maker = s.pending_maker_id ? this.db.get<Staff>("SELECT id, name, role FROM staff WHERE id = ?", s.pending_maker_id) : null;
    const decision = this.db.get("SELECT decision, decided_by, maker_id, checker_id, decided_at FROM kyc_decisions WHERE session_id = ? ORDER BY id DESC LIMIT 1", s.id);
    const decider = decision ? this.db.get<Staff>("SELECT id, name FROM staff WHERE id = ?", decision.checker_id ?? decision.decided_by) : null;
    return {
      id: s.id, status: s.status, doc_type: s.doc_type ?? "CCCD", nationality: s.nationality ?? null,
      name_masked: s.full_name ? maskName(s.full_name) : "—",
      dob_year: s.dob ? s.dob.slice(0, 4) : null,
      reasons: j<string[]>(s.reasons_json, []),
      risk_score: viewer.role === "CS" ? null : s.risk_score,
      sla: { state: slaState(s as any, cfg, now), elapsed_hours: Math.round((slaElapsedMs(s as any, now) / H) * 10) / 10, limit_hours: cfg.sla_hours, warning_hours: cfg.sla_warning_hours },
      assignee, pending_maker: maker, resubmitted: !!s.resubmitted, info_request_count: s.info_request_count,
      device: s.device_model, nfc: !!s.chip_verified, liveness: s.liveness, face_match: s.face_match, match_source: s.match_source,
      queued_at: s.queued_at, decided_at: s.decided_at,
      decision: decision ? { decision: decision.decision, by: decider?.name ?? decision.decided_by, at: decision.decided_at } : null,
    };
  }

  /** GET /cases?view=queue|checker|done|mine – thứ tự: Đã bổ sung → Sắp quá SLA → Cũ nhất (RULE-EKYC-12) */
  listCases(viewer: Staff, view = "queue") {
    let rows: Row[];
    if (view === "done") rows = this.db.all("SELECT s.* FROM sessions s WHERE s.queued_at IS NOT NULL AND s.status IN ('APPROVED','REJECTED') ORDER BY s.decided_at DESC LIMIT 200");
    else rows = this.db.all(`SELECT * FROM sessions WHERE status IN ('REFER','REFER_RESUBMITTED','PENDING_CHECKER','PENDING_CUSTOMER_INFO')`);
    let items = rows.map((r) => this.item(r, viewer));
    if (view === "checker") items = items.filter((i) => i.status === "PENDING_CHECKER");
    if (view === "mine") items = items.filter((i) => i.assignee?.id === viewer.id);
    if (view !== "done") {
      const rank = (i: (typeof items)[number]) => (i.status === "REFER_RESUBMITTED" ? 0 : i.sla.state === "BREACHED" || i.sla.state === "DUE_SOON" ? 1 : 2);
      items.sort((a, b) => rank(a) - rank(b) || b.sla.elapsed_hours - a.sla.elapsed_hours);
    }
    const open = items.filter((i) => i.status !== "PENDING_CUSTOMER_INFO");
    return {
      items,
      stats: view === "done" ? undefined : {
        open: open.length,
        due_soon: open.filter((i) => i.sla.state === "DUE_SOON").length,
        breached: open.filter((i) => i.sla.state === "BREACHED").length,
        checker: items.filter((i) => i.status === "PENDING_CHECKER").length,
      },
    };
  }

  /** GET /cases/:id – ghi CASE_VIEW; phần sàng lọc chỉ cho Compliance (VIEW_SENSITIVE) */
  caseDetail(id: string, viewer: Staff, opts: { pii?: boolean } = {}) {
    const s = this.session(id), cfg = this.cfg();
    if (s.queued_at == null) throw new ApiError(404, "NOT_FOUND", "Hồ sơ không thuộc hàng đợi xét duyệt");
    const canSensitive = viewer.role !== "CS";
    if (opts.pii && !canSensitive) throw new ApiError(403, "FORBIDDEN", "Vai trò không được xem dữ liệu cá nhân đầy đủ");
    // Mỗi lần mở đều ghi; tải lại trong cùng 1 phút (sau thao tác) không ghi trùng
    const recent = (action: string) => !!this.db.get("SELECT 1 FROM audit_event WHERE session_id = ? AND actor_id = ? AND action = ? AND created_at > ?", id, viewer.id, action, clock.now() - 60_000);
    if (opts.pii) this.audit(id, viewer, "VIEW_PII");
    else if (!recent("CASE_VIEW")) {
      this.audit(id, viewer, "CASE_VIEW");
      if (canSensitive) this.audit(id, viewer, "VIEW_SENSITIVE");
    }
    const ocr = j<Row | null>(s.ocr_json, null), chip = j<Row | null>(s.chip_json, null)?.dg1 ?? null;
    const show = (v: Row | null) => v && {
      full_name: opts.pii ? v.full_name : maskName(v.full_name),
      id_number: v.id_number ? (opts.pii ? v.id_number : maskIdNumber(v.id_number)) : null,
      passport_no: v.passport_no ? (opts.pii ? v.passport_no : maskPassportNo(v.passport_no)) : null,
      nationality: v.nationality ?? null, dob: v.dob, expiry: v.expiry,
    };
    const deviceIds = this.velocityCount("device_ids", s.device_id, 30 * D, true);
    return {
      ...this.item(s, viewer),
      full_name: opts.pii ? s.full_name : undefined,
      product: s.product,
      document: { ocr: show(ocr), chip: show(chip), chip_verified: !!s.chip_verified, mismatch: ocr && chip ? ocrChipMismatch(ocr as any, chip as any) : [], expiry: s.doc_expiry, purged: !!s.purged_at },
      biometric: { liveness: s.liveness, face_match: s.face_match, match_source: s.match_source, pass: cfg.liveness_pass, borderline: cfg.liveness_fail },
      screening: canSensitive ? { risk_score: s.risk_score, pep: !!s.pep, sanction: !!s.sanction, cic: j(s.cic_json, null) } : null,
      device: { model: s.device_model, rooted: !!s.device_rooted, other_ids_30d: Math.max(0, deviceIds - 1) },
      needs_checker: needsChecker({ pep: !!s.pep, sanction: !!s.sanction, riskScore: s.risk_score ?? 0 }, cfg),
      info_requests: this.db.all("SELECT id, items_json, message, requested_by, requested_at, deadline_at, status, fulfilled_at FROM info_requests WHERE session_id = ? ORDER BY id", id)
        .map((r) => ({ ...r, items: j(r.items_json, []), items_json: undefined })),
      history: this.history(id),
      limits: { max_info_requests: cfg.max_info_requests, info_deadline_days: cfg.info_deadline_days },
    };
  }
  history(id: string) {
    return this.db.all(`SELECT a.id, a.action, a.actor_id, a.role, a.reason, a.before_after, a.created_at, st.name AS actor_name
      FROM audit_event a LEFT JOIN staff st ON st.id = a.actor_id WHERE a.session_id = ? ORDER BY a.id DESC`, id)
      .map((a) => ({ ...a, before_after: j(a.before_after, null) }));
  }

  /** POST /cases/:id/claim – một hồ sơ chỉ một người giữ (RULE-EKYC-12) */
  claim(id: string, viewer: Staff) {
    if (viewer.role === "CS") throw new ApiError(403, "FORBIDDEN", "Vai trò CS không xử lý hồ sơ");
    const s = this.session(id), now = clock.now();
    if (!inList(s.status, ["REFER", "REFER_RESUBMITTED"])) throw new ApiError(409, "INVALID_STATE", "Hồ sơ không ở trạng thái chờ xử lý");
    if (s.assignee_id && s.assignee_id !== viewer.id) throw new ApiError(409, "ALREADY_CLAIMED", "Hồ sơ đang do người khác xử lý");
    this.db.patchSession(id, { assignee_id: viewer.id, claimed_at: now, staff_activity_at: now });
    this.audit(id, viewer, "CASE_CLAIM");
    return this.item(this.session(id), viewer);
  }
  release(id: string, viewer: Staff) {
    const s = this.session(id);
    if (s.assignee_id !== viewer.id && viewer.role !== "LEAD") throw new ApiError(403, "FORBIDDEN", "Chỉ người giữ hồ sơ hoặc trưởng nhóm mới nhả được");
    this.db.patchSession(id, { assignee_id: null, claimed_at: null });
    this.audit(id, viewer, "CASE_RELEASE");
    return this.item(this.session(id), viewer);
  }
  private requireAssignee(s: Row, viewer: Staff) {
    if (s.assignee_id !== viewer.id) throw new ApiError(403, "NOT_ASSIGNEE", "Cần nhận xử lý hồ sơ trước khi thao tác");
  }

  /** POST /cases/:id/info-requests – C07 */
  requestInfo(id: string, viewer: Staff, input: { items: string[]; message?: string }) {
    const s = this.session(id), cfg = this.cfg(), now = clock.now();
    this.requireAssignee(s, viewer);
    if (!inList(s.status, ["REFER", "REFER_RESUBMITTED"])) throw new ApiError(409, "INVALID_STATE", "Không yêu cầu bổ sung được ở trạng thái này");
    if (s.info_request_count >= cfg.max_info_requests) throw new ApiError(409, "LIMIT_REACHED", `Đã yêu cầu bổ sung tối đa ${cfg.max_info_requests} lần`);
    const items = (input?.items ?? []).filter((x): x is InfoItem => (INFO_ITEMS as readonly string[]).includes(x));
    if (!items.length) throw new ApiError(422, "VALIDATION", "Chọn ít nhất 1 hạng mục cần bổ sung");
    if (items.includes("OTHER") && !input.message?.trim()) throw new ApiError(422, "VALIDATION", "Hạng mục Khác cần lời nhắn");
    if (input.message && FORBIDDEN_MESSAGE.test(input.message)) throw new ApiError(422, "FORBIDDEN_CONTENT", "Lời nhắn không được nhắc PEP, AML, CIC");
    const deadline = now + cfg.info_deadline_days * D;
    const r = this.db.get<{ id: number }>("INSERT INTO info_requests (session_id, items_json, message, requested_by, requested_at, deadline_at, status) VALUES (?, ?, ?, ?, ?, ?, 'OPEN') RETURNING id",
      id, JSON.stringify(items), input.message ?? null, viewer.id, now, deadline);
    this.db.patchSession(id, { status: "PENDING_CUSTOMER_INFO", info_request_count: s.info_request_count + 1, sla_paused_at: now, staff_activity_at: now, assignee_id: null, resubmitted: 0 });
    this.audit(id, viewer, "INFO_REQUESTED", { after: { items, message: input.message ?? null } });
    this.event("ekyc.info.requested", id, { items });
    this.notify(id, "EKYC_INFO_REQUESTED", ["PUSH", "SMS"], s.phone, { items, deadline_at: deadline, deep_link: `aegis://ekyc/info-request/${r!.id}` });
    return this.item(this.session(id), viewer);
  }

  /** POST /cases/:id/decision – Maker (C10) */
  makerDecision(id: string, viewer: Staff, input: { decision: "APPROVE" | "REJECT"; reason?: string; note?: string }) {
    const s = this.session(id), cfg = this.cfg();
    this.requireAssignee(s, viewer);
    if (!inList(s.status, ["REFER", "REFER_RESUBMITTED"])) throw new ApiError(409, "INVALID_STATE", "Hồ sơ không chờ quyết định của Maker");
    if (input?.decision === "REJECT") {
      if (!input.reason?.trim()) throw new ApiError(422, "VALIDATION", "Từ chối cần lý do nội bộ");
      this.finalReject(id, "MANUAL_REJECT", viewer, s.phone, `${input.reason}${input.note ? " · " + input.note : ""}`);
      return this.item(this.session(id), viewer);
    }
    if (input?.decision !== "APPROVE") throw new ApiError(422, "VALIDATION", "decision phải là APPROVE hoặc REJECT");
    if (needsChecker({ pep: !!s.pep, sanction: !!s.sanction, riskScore: s.risk_score ?? 0 }, cfg)) {
      this.db.patchSession(id, { status: "PENDING_CHECKER", pending_maker_id: viewer.id, assignee_id: null, staff_activity_at: clock.now() });
      this.audit(id, viewer, "DECISION_APPROVE", { after: "PENDING_CHECKER", reason: input.note });
      this.notify(null, "CHECKER_REQUESTED", ["INTERNAL"], null, { session_id: id, maker: viewer.name });
      return this.item(this.session(id), viewer);
    }
    this.approve(id, "APPROVED", viewer, viewer.id, null, input.note);
    return this.item(this.session(id), viewer);
  }

  /** POST /cases/:id/checker – Checker khác Maker (RULE-EKYC-13) */
  checkerDecision(id: string, viewer: Staff, input: { decision: "APPROVE" | "RETURN"; reason?: string }) {
    const s = this.session(id);
    if (viewer.role === "CS") throw new ApiError(403, "FORBIDDEN", "Vai trò CS không phê duyệt");
    if (s.status !== "PENDING_CHECKER") throw new ApiError(409, "INVALID_STATE", "Hồ sơ không chờ Checker");
    if (s.pending_maker_id === viewer.id) {
      this.audit(id, viewer, "CHECKER_BLOCKED_SAME_PERSON");
      throw new ApiError(403, "MAKER_CHECKER_SAME", "Checker phải là người khác Maker");
    }
    if (input?.decision === "RETURN") {
      if (!input.reason?.trim()) throw new ApiError(422, "VALIDATION", "Trả lại cần lý do");
      this.db.patchSession(id, { status: "REFER", assignee_id: s.pending_maker_id, pending_maker_id: null, staff_activity_at: clock.now() });
      this.audit(id, viewer, "CHECKER_RETURN", { reason: input.reason });
      return this.item(this.session(id), viewer);
    }
    if (input?.decision !== "APPROVE") throw new ApiError(422, "VALIDATION", "decision phải là APPROVE hoặc RETURN");
    this.approve(id, "APPROVED", viewer, s.pending_maker_id, viewer.id);
    return this.item(this.session(id), viewer);
  }

  /** POST /cases/:id/cic-retry – tra cứu lại CIC khi lần đầu quá thời gian */
  async retryCic(id: string, viewer: Staff) {
    const s = this.session(id);
    if (viewer.role === "CS") throw new ApiError(403, "FORBIDDEN", "Không đủ quyền");
    const idNumber = screeningKey(j<Row>(s.ocr_json, {}));
    try {
      const cic = await cicLookup(idNumber);
      const aml = { pep: !!s.pep, sanction: !!s.sanction, hits: 0 };
      const risk = riskScore(idNumber, cic, aml);
      const reasons = j<string[]>(s.reasons_json, []).filter((r) => r !== "CIC_TIMEOUT");
      this.db.patchSession(id, { cic_json: JSON.stringify(cic), risk_score: risk, reasons_json: JSON.stringify(reasons) });
      this.audit(id, viewer, "CIC_RETRY", { after: cic });
      return { ok: true, cic, risk_score: risk };
    } catch (e) {
      if (!(e instanceof AdapterError)) throw e;
      this.audit(id, viewer, "CIC_RETRY", { reason: e.code });
      throw new ApiError(503, "CIC_UNAVAILABLE", "CIC vẫn chưa phản hồi, thử lại sau");
    }
  }

  /* ================= Cấu hình ngưỡng – hai người (NFR-SEC-05) ================= */
  configView() {
    const cfg = this.cfg();
    const pending = this.db.all(`SELECT c.*, st.name AS requested_by_name FROM config_changes c LEFT JOIN staff st ON st.id = c.requested_by WHERE c.status = 'PENDING' ORDER BY c.id DESC`);
    const recent = this.db.all(`SELECT c.*, a.name AS requested_by_name, b.name AS approved_by_name FROM config_changes c
      LEFT JOIN staff a ON a.id = c.requested_by LEFT JOIN staff b ON b.id = c.approved_by WHERE c.status <> 'PENDING' ORDER BY c.id DESC LIMIT 20`);
    return { values: cfg, bounds: CONFIG_BOUNDS, pending, recent };
  }
  requestConfigChange(viewer: Staff, input: { key: string; value: unknown; reason?: string }) {
    if (viewer.role === "CS") throw new ApiError(403, "FORBIDDEN", "Không đủ quyền");
    const cfg = this.cfg();
    if (!(input?.key in DEFAULT_CONFIG)) throw new ApiError(422, "VALIDATION", "Tham số không tồn tại");
    const key = input.key as ConfigKey, cur = cfg[key];
    let value: unknown = input.value;
    if (typeof cur === "number") {
      value = Number(value);
      const b = CONFIG_BOUNDS[key];
      if (!Number.isFinite(value) || (b && ((value as number) < b[0] || (value as number) > b[1]))) throw new ApiError(422, "OUT_OF_RANGE", `Giá trị phải trong khoảng ${b?.[0]}–${b?.[1]}`);
    }
    if (!input.reason || input.reason.trim().length < 10) throw new ApiError(422, "VALIDATION", "Lý do thay đổi tối thiểu 10 ký tự");
    if (JSON.stringify(value) === JSON.stringify(cur)) throw new ApiError(422, "VALIDATION", "Giá trị mới giống giá trị hiện tại");
    const r = this.db.get<{ id: number }>("INSERT INTO config_changes (key, old_value, new_value, reason, requested_by, status, created_at) VALUES (?, ?, ?, ?, ?, 'PENDING', ?) RETURNING id",
      key, JSON.stringify(cur), JSON.stringify(value), input.reason, viewer.id, clock.now());
    this.audit(null, viewer, "CONFIG_CHANGE_REQUESTED", { before: { [key]: cur }, after: { [key]: value }, reason: input.reason });
    return { id: Number(r!.id), status: "PENDING" };
  }
  decideConfigChange(viewer: Staff, changeId: number, approve: boolean) {
    const c = this.db.get("SELECT * FROM config_changes WHERE id = ?", changeId);
    if (!c || c.status !== "PENDING") throw new ApiError(404, "NOT_FOUND", "Không có đề xuất chờ duyệt");
    if (viewer.role !== "LEAD") throw new ApiError(403, "FORBIDDEN", "Chỉ trưởng nhóm Compliance phê duyệt cấu hình");
    if (c.requested_by === viewer.id) throw new ApiError(403, "MAKER_CHECKER_SAME", "Người đề xuất không được tự phê duyệt");
    this.db.tx(() => {
      this.db.run("UPDATE config_changes SET status = ?, approved_by = ?, decided_at = ? WHERE id = ?", approve ? "APPROVED" : "REJECTED", viewer.id, clock.now(), changeId);
      if (approve) this.db.run("INSERT INTO config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", c.key, c.new_value);
      this.audit(null, viewer, approve ? "CONFIG_CHANGE_APPROVED" : "CONFIG_CHANGE_REJECTED", { before: { [c.key]: JSON.parse(c.old_value) }, after: { [c.key]: JSON.parse(c.new_value) } });
    });
    return this.configView();
  }

  /* ================= Báo cáo (C09, C18) ================= */
  slaReport(days = 7) {
    const cfg = this.cfg(), now = clock.now(), since = now - days * D;
    const decided = this.db.all("SELECT * FROM sessions WHERE queued_at IS NOT NULL AND decided_at >= ? AND status IN ('APPROVED','REJECTED')", since);
    const hours = decided.map((s) => slaElapsedMs(s as any, now) / H).sort((a, b) => a - b);
    const median = hours.length ? (hours.length % 2 ? hours[(hours.length - 1) / 2] : (hours[hours.length / 2 - 1] + hours[hours.length / 2]) / 2) : null;
    const within = hours.filter((h) => h <= cfg.sla_hours).length;
    const byStaff = this.db.all(`SELECT st.name, COUNT(*) AS n FROM kyc_decisions d JOIN staff st ON st.id = COALESCE(d.checker_id, d.decided_by)
      WHERE d.decided_at >= ? GROUP BY st.name ORDER BY n DESC`, since);
    const open = this.listCases({ id: "system", name: "system", role: "LEAD" }).stats!;
    const perDay: { day: string; total: number; within: number }[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const start = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate()) - i * D;
      const ds = decided.filter((s) => s.decided_at >= start && s.decided_at < start + D);
      perDay.push({ day: new Date(start).toISOString().slice(0, 10), total: ds.length, within: ds.filter((s) => slaElapsedMs(s as any, now) / H <= cfg.sla_hours).length });
    }
    return {
      period_days: days, decided: decided.length, within_sla: within, sla_rate: decided.length ? within / decided.length : null,
      median_hours: median, breaches: decided.filter((s) => slaElapsedMs(s as any, now) / H > cfg.sla_hours).length + open.breached,
      escalated: this.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE escalated_at >= ?", since)?.n ?? 0,
      open, by_staff: byStaff, per_day: perDay,
    };
  }
  kpi(days = 30) {
    const since = clock.now() - days * D;
    const all = this.db.all("SELECT status, last_step, match_source, reasons_json, customer_reason, queued_at, info_request_count FROM sessions WHERE created_at >= ?", since);
    const decidedSt = ["STP_APPROVED", "APPROVED", "REJECTED"];
    const decided = all.filter((s) => decidedSt.includes(s.status) || inList(s.status, IN_QUEUE));
    const stp = all.filter((s) => s.status === "STP_APPROVED").length;
    const reached = (steps: string[]) => all.filter((s) => steps.includes(s.last_step ?? "") || decidedSt.includes(s.status) || inList(s.status, IN_QUEUE)).length;
    const reasons: Record<string, number> = {};
    for (const s of all) for (const r of j<string[]>(s.reasons_json, [])) reasons[r] = (reasons[r] ?? 0) + 1;
    const rejects: Record<string, number> = {};
    for (const s of all.filter((x) => x.status === "REJECTED")) rejects[s.customer_reason ?? "?"] = (rejects[s.customer_reason ?? "?"] ?? 0) + 1;
    const withMatch = all.filter((s) => s.match_source);
    const infoReq = all.filter((s) => s.info_request_count > 0);
    return {
      period_days: days,
      sessions: all.length,
      stp_rate: decided.length ? stp / decided.length : null,
      completion_rate: all.length ? decided.length / all.length : null,
      funnel: {
        CREATED: all.length,
        CONSENTED: reached(["CONSENTED", "DOC_CAPTURED", "LIVENESS_DONE"]),
        DOC_CAPTURED: reached(["DOC_CAPTURED", "LIVENESS_DONE"]),
        LIVENESS_DONE: reached(["LIVENESS_DONE"]),
        DECIDED: decided.length,
      },
      refer_reasons: reasons, reject_reasons: rejects,
      nfc_fallback_rate: withMatch.length ? withMatch.filter((s) => s.match_source === "OCR_FRONT").length / withMatch.length : null,
      rescue_rate: infoReq.length ? infoReq.filter((s) => s.status === "APPROVED").length / infoReq.length : null,
      velocity_hits: this.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM events WHERE type = 'ekyc.fraud.velocity_hit' AND created_at >= ?", since)?.n ?? 0,
    };
  }
}
