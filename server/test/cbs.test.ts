/* C19 Core Banking, C20 OTP + KYC bổ sung, C21 thiết lập ngân hàng số – UAT-CBS-01 → 08 và các ngoại lệ mới (UAT-EKYC-30 → 33) */
import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, run, staff, verifyPhone, T0 } from "./helpers.ts";
import { clock, D, H } from "../src/db.ts";
import { runJobs } from "../src/jobs.ts";
import { DEFAULT_PROFILE, findPersona } from "../src/personas.ts";
import { asciiName, businessDate, classifyAccountNo, embossName, mapAddress, vnDate } from "../src/cbs.ts";
import { checkDocument, ageOn } from "../src/rules.ts";
import { DEFAULT_CONFIG } from "../src/config.ts";
import type { EkycService } from "../src/service.ts";

const reasons = (svc: EkycService, id: string): string[] => JSON.parse(svc.db.get("SELECT reasons_json FROM sessions WHERE id = ?", id)!.reasons_json);
const events = (svc: EkycService, id: string) => svc.db.all("SELECT type FROM events WHERE session_id = ?", id).map((e) => e.type);
const accountsFor = (svc: EkycService, key: string) => svc.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM cbs_accounts WHERE idempotency_key = ?", key)!.n;

/* ---------------- Mở tài khoản bất đồng bộ ---------------- */

test("UAT-CBS-01 · TD-17 CBS lỗi lần đầu → APPROVED nhưng 'Đang mở TK', job thử lại sau 10 giây → ACTIVE", async () => {
  const svc = setup();
  const { s, res } = await run(svc, "TD-17");
  assert.equal(res!.status, "STP_APPROVED");
  assert.equal(res!.account_status, "OPENING");
  assert.equal(res!.account_no, null, "chưa có số tài khoản khi CBS chưa trả lời");
  assert.ok(!svc.db.get("SELECT 1 FROM notifications WHERE session_id = ? AND template = 'ACCOUNT_OPENED'", s.session_id), "chưa gửi SMS số tài khoản");
  clock.advance(5_000);
  assert.equal(runJobs(svc)["account-opening-retry"], 0, "chưa tới hạn thử lại");
  clock.advance(5_000);
  assert.equal(runJobs(svc)["account-opening-retry"], 1);
  const r = svc.result(s.session_id);
  assert.equal(r.account_status, "ACTIVE");
  assert.match(r.account_no!, /^1903\d{8}$/);
  assert.equal(r.account_attempts, 2);
  assert.equal(svc.db.all("SELECT 1 FROM notifications WHERE session_id = ? AND template = 'ACCOUNT_OPENED'", s.session_id).length, 1);
});

test("UAT-CBS-02 · TD-18 CBS lỗi kéo dài → 5 lần thử rồi dead-letter, báo khách + vận hành, đối soát cảnh báo 1 lần", async () => {
  const svc = setup();
  const { s } = await run(svc, "TD-18");
  for (const sec of [10, 30, 120, 600, 1800]) { clock.advance(sec * 1000); runJobs(svc); }
  const r = svc.result(s.session_id);
  assert.equal(r.outcome, "approved", "quyết định KYC không bị huỷ vì lỗi CBS");
  assert.equal(r.account_status, "FAILED");
  assert.equal(r.account_attempts, 5);
  assert.ok(events(svc, s.session_id).includes("ops.account.dead_letter"));
  assert.ok(svc.db.get("SELECT 1 FROM notifications WHERE session_id = ? AND template = 'ACCOUNT_OPEN_DELAYED'", s.session_id));
  assert.ok(events(svc, s.session_id).includes("ops.account.stuck"), "đối soát bắt hồ sơ quá 15 phút");
  runJobs(svc);
  assert.equal(events(svc, s.session_id).filter((e) => e === "ops.account.stuck").length, 1, "chỉ cảnh báo một lần");
  const list = svc.accountOpenings(staff(svc, "u-huy"));
  assert.ok(list.some((x) => x.id === s.session_id && x.account_status === "FAILED" && x.stuck));
  assert.throws(() => svc.accountOpenings(staff(svc, "u-trang")), /Không đủ quyền/);
  // Vận hành thử lại tay khi CBS vẫn lỗi → quay về OPENING với lịch thử lại mới
  assert.equal(svc.retryAccountOpening(s.session_id, staff(svc, "u-huy")).account_status, "OPENING");
  assert.ok(svc.history(s.session_id).some((h: any) => h.action === "ACCOUNT_OPEN_MANUAL_RETRY"));
});

test("UAT-CBS-03 · TD-19 CBS timeout sau khi đã ghi → lần sau hỏi lại theo idempotency key, chỉ 1 tài khoản", async () => {
  const svc = setup();
  const { s, res } = await run(svc, "TD-19");
  assert.equal(res!.account_status, "OPENING");
  assert.equal(accountsFor(svc, s.session_id), 1, "CBS đã ghi dù phản hồi bị timeout");
  const created = svc.db.get<{ account_no: string }>("SELECT account_no FROM cbs_accounts WHERE idempotency_key = ?", s.session_id)!.account_no;
  clock.advance(10_000); runJobs(svc);
  const r = svc.result(s.session_id);
  assert.equal(r.account_status, "ACTIVE");
  assert.equal(r.account_no, created);
  assert.equal(accountsFor(svc, s.session_id), 1);
});

test("C19 §4.1 · tài khoản mở với địa chỉ đã chuyển 2 cấp vào danh sách đối chiếu xã/phường", async () => {
  const svc = setup();
  const { s } = await run(svc, "TD-21");
  const list = svc.addressReviews(staff(svc, "u-huy"));
  const row = list.find((r) => r.id === s.session_id)!;
  assert.equal(row.address.new_province, "Ninh Bình");
  assert.equal(row.address.ward_verified, false);
  assert.throws(() => svc.addressReviews(staff(svc, "u-trang")), /Không đủ quyền/);
});

test("C19 · khách duyệt sau giờ cut-off 22:00 → business date là ngày làm việc kế tiếp", async () => {
  const svc = setup();
  clock.set(Date.parse("2026-11-22T15:30:00Z")); // 22:30 giờ Việt Nam
  const { res } = await run(svc, "TD-01");
  assert.equal(res!.account_business_date, "2026-11-23");
  assert.equal(businessDate(Date.parse("2026-11-22T14:59:00Z"), 22), "2026-11-22", "21:59 vẫn là ngày hôm nay");
});

test("C19 · Compliance duyệt hồ sơ REFER → tài khoản mở trên CIF mới, địa chỉ đã chuyển sang 2 cấp", async () => {
  const svc = setup();
  const { s } = await run(svc, "TD-02");
  const anh = staff(svc, "u-anh");
  svc.claim(s.session_id, anh);
  svc.makerDecision(s.session_id, anh, { decision: "APPROVE" });
  const r = svc.result(s.session_id);
  assert.equal(r.account_status, "ACTIVE");
  const row = svc.db.get("SELECT cif_no, cbs_payload_json FROM sessions WHERE id = ?", s.session_id)!;
  assert.match(row.cif_no, /^CIF/);
  assert.equal(JSON.parse(row.cbs_payload_json).name_ascii, "TRAN VAN NAM");
});

/* ---------------- CIF hiện hữu ---------------- */

test("UAT-CBS-04 · TD-20 đã có CIF vì khoản vay → không dừng như trùng, mở thêm tài khoản thanh toán trên CIF cũ", async () => {
  const svc = setup();
  const { s, doc, res } = await run(svc, "TD-20");
  assert.equal((doc as any).cif.mode, "EXISTING");
  assert.equal((doc as any).cif.has_loan, true);
  assert.equal(res!.status, "STP_APPROVED");
  assert.equal(svc.db.get("SELECT cif_no FROM cbs_accounts WHERE idempotency_key = ?", s.session_id)!.cif_no, "CIF001007733");
  assert.equal(svc.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM cbs_cif WHERE full_name = 'MAI XUÂN TRƯỜNG'")!.n, 1, "không tạo CIF thứ hai");
});

test("UAT-CBS-05 · TD-21 CIF cũ theo CMND 9 số → DG13 trong chip khớp → nối CIF cũ, cập nhật số CCCD, STP", async () => {
  const svc = setup();
  const { s, doc, chip, res } = await run(svc, "TD-21");
  assert.equal((doc as any).cif.mode, "UPGRADE_CANDIDATE");
  assert.equal((chip as any).cif_upgraded.legacy_id_masked, "162•••678");
  assert.equal(res!.status, "STP_APPROVED");
  assert.equal(svc.db.get("SELECT id_number_hash FROM cbs_cif WHERE cif_no = 'CIF000215502'")!.id_number_hash, svc.hashId("036078002121"));
  assert.ok(svc.history(s.session_id).some((h: any) => h.action === "CIF_ID_UPGRADED"));
  assert.equal(svc.result(s.session_id).cif_mode, "UPGRADE");
});

test("UAT-CBS-05b · TD-21 bỏ qua NFC → không xác nhận được CMND cũ → REFER POSSIBLE_DUPLICATE_CIF", async () => {
  const svc = setup();
  const { s, res } = await run(svc, "TD-21", { chip: null });
  assert.equal(res!.status, "REFER");
  assert.ok(reasons(svc, s.session_id).includes("POSSIBLE_DUPLICATE_CIF"));
});

test("UAT-CBS-06 · TD-22 trùng họ tên + ngày sinh với CIF của người khác (CMND khác) → REFER, không nối CIF", async () => {
  const svc = setup();
  const { s, res } = await run(svc, "TD-22");
  assert.equal(res!.status, "REFER");
  assert.ok(reasons(svc, s.session_id).includes("POSSIBLE_DUPLICATE_CIF"));
  assert.equal(svc.db.get("SELECT id_number_hash FROM cbs_cif WHERE cif_no = 'CIF000318840'")!.id_number_hash, null);
});

test("UAT-CBS-07 · TD-23 tài khoản ngủ đông → dừng trước Liveness, gợi ý kích hoạt lại", async () => {
  const svc = setup();
  const { doc } = await run(svc, "TD-23");
  assert.equal(doc!.next, "DORMANT");
  assert.equal(doc!.reason!.code, "DORMANT_ACCOUNT");
});

test("UAT-CBS-08 · TD-29 CIF ghi tên cũ (lệch CCCD) → REFER CIF_DATA_MISMATCH; TD-08 vẫn dừng như cũ", async () => {
  const svc = setup();
  const { s, res } = await run(svc, "TD-29");
  assert.equal(res!.status, "REFER");
  assert.ok(reasons(svc, s.session_id).includes("CIF_DATA_MISMATCH"));
  const td08 = await run(svc, "TD-08");
  assert.equal(td08.doc!.next, "DUPLICATE");
});

/* ---------------- Ngoại lệ giấy tờ & thiết bị ---------------- */

test("UAT-EKYC-30 · TD-24 CCCD đã báo mất trong CSDL dân cư → REJECTED, thông điệp chung, phát sự kiện gian lận", async () => {
  const svc = setup();
  const { s, doc } = await run(svc, "TD-24");
  assert.equal(doc!.next, "DOC_REVOKED");
  assert.equal(doc!.reason!.code, "DOC_NOT_VALID", "không nói 'bị nghi gian lận' với khách");
  assert.equal(svc.result(s.session_id).status, "REJECTED");
  assert.ok(events(svc, s.session_id).includes("ekyc.fraud.document_not_valid"));
});

test("UAT-EKYC-31 · TD-25 cùng CCCD đang làm trên máy khác → dừng ACTIVE_ELSEWHERE; máy kia bỏ dở quá 30 phút thì được tiếp tục", async () => {
  const svc = setup();
  const p = findPersona("TD-25");
  const a = await run(svc, "TD-25", { device: { id: "dev-A", model: "A" }, phone: "0905000001" }, "document");
  assert.equal(a.doc!.next, "NFC");
  const b = await run(svc, "TD-25", { device: { id: "dev-B", model: "B" }, phone: "0905000002" }, "document");
  assert.equal(b.doc!.next, "ACTIVE_ELSEWHERE");
  assert.ok(events(svc, b.s.session_id).includes("ekyc.fraud.concurrent_session"));
  clock.advance(31 * 60_000); runJobs(svc);
  const c = await run(svc, "TD-25", { device: { id: "dev-C", model: "C" }, phone: "0905000003" }, "document");
  assert.equal(c.doc!.next, "RESUME");
  assert.equal(p.simulate, "OTHER_DEVICE_ACTIVE");
});

test("UAT-EKYC-32 · TD-26 camera ảo / máy giả lập → 403 DEVICE_NOT_SUPPORTED, không tạo phiên", () => {
  const svc = setup();
  const before = svc.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sessions")!.n;
  assert.throws(() => svc.createSession({ device_id: "emu-1", device_integrity: "VIRTUAL_CAMERA" }), (e: any) => e.status === 403 && e.code === "DEVICE_NOT_SUPPORTED");
  assert.equal(svc.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sessions")!.n, before);
  assert.ok(svc.createSession({ device_id: "rooted-1", device_integrity: "ROOTED" }).session_id, "máy root vẫn cho làm, gắn cờ DEVICE_RISK");
});

test("UAT-EKYC-14 · giá trị biên tuổi và hạn giấy tờ tính theo giờ Việt Nam", async () => {
  const svc = setup();
  clock.set(Date.now()); // TD-27 có ngày sinh = hôm nay (giờ VN) trừ 16 năm theo đồng hồ thật
  const { res } = await run(svc, "TD-27");
  assert.equal(res!.status, "STP_APPROVED", "tròn 16 tuổi hôm nay là đủ tuổi");
  const cfg = DEFAULT_CONFIG;
  // 23/11 01:00 giờ VN = 22/11 18:00 UTC: sinh nhật 16 tuổi là 23/11 → đã đủ tuổi theo giờ VN
  const vn0100 = Date.parse("2026-11-22T18:00:00Z");
  assert.equal(vnDate(vn0100), "2026-11-23");
  assert.equal(ageOn("2010-11-23", vn0100), 16);
  assert.equal(checkDocument({ dob: "2010-11-24", expiry: "2030-01-01" }, "payment", cfg as any, vn0100).ok, false, "còn 1 ngày nữa mới đủ 16");
  // Hạn giấy tờ 22/11: còn hiệu lực đến 23:59 ngày 22/11 giờ VN, sang 23/11 là hết hạn
  assert.equal(checkDocument({ dob: "1990-01-01", expiry: "2026-11-22" }, "payment", cfg as any, Date.parse("2026-11-22T16:30:00Z")).ok, true);
  assert.equal(checkDocument({ dob: "1990-01-01", expiry: "2026-11-22" }, "payment", cfg as any, vn0100).ok, false);
});

/* ---------------- C20 · KYC bổ sung & OTP ---------------- */

test("UAT-EKYC-33 · TD-28 khai US person (FATCA) → REFER; mở hộ người khác → BENEFICIAL_OWNER_DECLARED", async () => {
  const svc = setup();
  const a = await run(svc, "TD-28");
  assert.equal(a.res!.status, "REFER");
  assert.deepEqual(reasons(svc, a.s.session_id), ["FATCA_US_PERSON"]);
  const b = await run(svc, "TD-01", { profile: { acting_for_self: false } });
  assert.deepEqual(reasons(svc, b.s.session_id), ["BENEFICIAL_OWNER_DECLARED"]);
});

test("C20 · KYC bổ sung: thiếu câu trả lời / nghề 'Khác' không ghi rõ → 422; chưa khai thì không cho Liveness", async () => {
  const svc = setup();
  const { s } = await run(svc, "TD-01", {}, "chip");
  assert.throws(() => svc.submitProfile(s.session_id, s.token, { ...DEFAULT_PROFILE, fatca_us_person: undefined as any }), /FATCA/);
  assert.throws(() => svc.submitProfile(s.session_id, s.token, { ...DEFAULT_PROFILE, occupation: "OTHER" }), /ghi rõ/);
  await assert.rejects(svc.submitLiveness(s.session_id, s.token, { liveness: 0.97, face_match: 0.93 }), (e: any) => e.code === "PROFILE_REQUIRED");
});

test("C20 · OTP: chưa xác minh thì chặn bước giấy tờ; sai 5 lần khoá 15 phút; gửi lại phải chờ 60 giây; mã hết hạn sau 5 phút; không lưu mã", async () => {
  const svc = setup();
  const p = findPersona("TD-01");
  const { s } = await run(svc, "TD-01", {}, "consent");
  await assert.rejects(svc.submitDocument(s.session_id, s.token, p.ocr), (e: any) => e.code === "PHONE_NOT_VERIFIED");
  const sent = svc.sendOtp(s.session_id, s.token) as any;
  assert.throws(() => svc.sendOtp(s.session_id, s.token), (e: any) => e.code === "OTP_TOO_SOON");
  const wrong = sent.dev_code === "000000" ? "111111" : "000000";
  for (let i = 1; i <= 4; i++) assert.throws(() => svc.verifyOtp(s.session_id, s.token, wrong), (e: any) => e.code === "OTP_INVALID" && e.extra.remaining === 5 - i);
  assert.throws(() => svc.verifyOtp(s.session_id, s.token, wrong), (e: any) => e.code === "OTP_LOCKED");
  assert.throws(() => svc.verifyOtp(s.session_id, s.token, sent.dev_code), (e: any) => e.code === "OTP_LOCKED", "đã khoá thì mã đúng cũng không nhận");
  clock.advance(16 * 60_000);
  const again = svc.sendOtp(s.session_id, s.token) as any;
  clock.advance(301_000);
  assert.throws(() => svc.verifyOtp(s.session_id, s.token, again.dev_code), (e: any) => e.code === "OTP_EXPIRED");
  const n = svc.db.all("SELECT payload FROM notifications WHERE template = 'OTP_PHONE_VERIFY' AND session_id = ?", s.session_id);
  assert.ok(n.length >= 2 && n.every((x) => !String(x.payload).includes(again.dev_code)), "nhật ký thông báo không chứa mã OTP");
  assert.ok(!JSON.stringify(svc.db.get("SELECT * FROM otp_challenges WHERE session_id = ?", s.session_id)).includes(again.dev_code), "chỉ lưu băm");
});

/* ---------------- C14 · Liveness không chụp được ---------------- */

test("C14 · SDK không thấy khuôn mặt 3 lần → tạm khoá 24 giờ; bị gián đoạn (cuộc gọi đến) không tính lượt", async () => {
  const svc = setup();
  const { s } = await run(svc, "TD-01", {}, "profile");
  assert.equal(svc.livenessFailure(s.session_id, s.token, "INTERRUPTED").counted, false);
  assert.equal(svc.livenessFailure(s.session_id, s.token, "OCCLUDED").remaining, 2);
  assert.equal(svc.livenessFailure(s.session_id, s.token, "TOO_DARK").remaining, 1);
  const third = svc.livenessFailure(s.session_id, s.token, "NO_FACE");
  assert.equal(third.remaining, 0);
  assert.equal(third.locked_until, T0 + 24 * H);
  await assert.rejects(svc.submitLiveness(s.session_id, s.token, { liveness: 0.97, face_match: 0.93 }), (e: any) => e.status === 423);
});

test("C06 · phiên đã hết hạn → API trả 410 SESSION_EXPIRED để app hiện màn riêng", async () => {
  const svc = setup();
  const { s } = await run(svc, "TD-01", {}, "chip");
  clock.advance(31 * 60_000); runJobs(svc);
  clock.advance(8 * D); runJobs(svc);
  assert.throws(() => svc.sessionForToken(s.session_id, s.token), (e: any) => e.status === 410 && e.code === "SESSION_EXPIRED");
});

/* ---------------- C19 §7 · Số tài khoản theo yêu cầu ---------------- */

test("C19 · chọn số theo SĐT → mở đúng số đó; số ngân hàng giữ lại không cấp; số đang được người khác giữ → 409", async () => {
  const svc = setup();
  const { s } = await run(svc, "TD-01", {}, "profile");
  const opts = svc.accountNumberOptions(s.session_id, s.token, "888888888");
  assert.equal(opts.phone!.tier, "PHONE");
  assert.equal(opts.query!.available, false, "dãy ngân hàng giữ lại");
  assert.ok(opts.suggestions.length >= 1);
  svc.reserveAccountNumber(s.session_id, s.token, "0901000001");
  const other = await run(svc, "TD-02", {}, "profile");
  assert.throws(() => svc.reserveAccountNumber(other.s.session_id, other.s.token, "0901000001"), (e: any) => e.code === "ACCOUNT_NO_TAKEN");
  const res = await svc.submitLiveness(s.session_id, s.token, { liveness: 0.97, face_match: 0.93 });
  assert.equal(res.account_no, "0901000001");
  assert.equal(svc.db.get("SELECT 1 FROM account_reservations WHERE account_no = '0901000001'"), undefined, "mở xong thì nhả bản giữ");
});

test("C19 · giữ số quá hạn rồi bị người khác lấy → vẫn mở tài khoản với số ngẫu nhiên, báo vanity_lost", async () => {
  const svc = setup();
  const a = await run(svc, "TD-01", {}, "profile");
  svc.reserveAccountNumber(a.s.session_id, a.s.token, "190399998888");
  clock.advance(31 * 60_000);
  assert.equal(runJobs(svc)["account-reservation-expire"], 1);
  const b = await run(svc, "TD-03", {}, "profile");
  svc.reserveAccountNumber(b.s.session_id, b.s.token, "190399998888");
  // Phiên A bị bỏ dở rồi tiếp tục
  svc.resume(a.s.session_id, a.s.token);
  const res = await svc.submitLiveness(a.s.session_id, a.s.token, { liveness: 0.97, face_match: 0.93 });
  assert.equal(res.account_status, "ACTIVE");
  assert.notEqual(res.account_no, "190399998888");
  assert.equal(res.vanity_lost, true);
});

test("C19 · REFER thì số đã chọn được giữ tới hết SLA + 1 giờ", async () => {
  const svc = setup();
  const { s } = await run(svc, "TD-02", {}, "profile");
  svc.reserveAccountNumber(s.session_id, s.token, "190377776666");
  await svc.submitLiveness(s.session_id, s.token, { liveness: 0.94, face_match: 0.88 });
  assert.equal(svc.db.get("SELECT expires_at FROM account_reservations WHERE session_id = ?", s.session_id)!.expires_at, clock.now() + 25 * H);
});

/* ---------------- C21 · Đăng nhập & Smart OTP ---------------- */

test("C21 · tạo đăng nhập: chưa có tài khoản → 409; mật khẩu yếu hoặc chứa ngày sinh → 422; trùng tên đăng nhập → 409", async () => {
  const svc = setup();
  const opening = await run(svc, "TD-17");
  assert.throws(() => svc.setupLogin(opening.s.session_id, opening.s.token, { username: "viet94", password: "Aegis2026x" }), (e: any) => e.code === "ACCOUNT_NOT_READY");
  const { s } = await run(svc, "TD-01");
  assert.throws(() => svc.setupLogin(s.session_id, s.token, { username: "minhthu", password: "abc" }), (e: any) => e.extra.rules.includes("PASSWORD_WEAK"));
  assert.throws(() => svc.setupLogin(s.session_id, s.token, { username: "minhthu", password: "Thu15031992" }), (e: any) => e.extra.rules.includes("PASSWORD_PERSONAL"));
  assert.equal(svc.setupLogin(s.session_id, s.token, { username: "MinhThu", password: "Hoa.Sen-2026" }).username, "minhthu");
  assert.ok(!JSON.stringify(svc.db.get("SELECT * FROM digital_users WHERE username = 'minhthu'")).includes("Hoa.Sen-2026"), "không lưu mật khẩu rõ");
  const t3 = await run(svc, "TD-14");
  assert.throws(() => svc.setupLogin(t3.s.session_id, t3.s.token, { username: "minhthu", password: "Linh.2026" }), (e: any) => e.code === "USERNAME_TAKEN");
});

test("C21 · Smart OTP: PIN lặp / dãy / ngày sinh bị chặn; kích hoạt máy mới thì máy cũ bị gỡ và khách được báo", async () => {
  const svc = setup();
  const { s } = await run(svc, "TD-01");
  assert.throws(() => svc.activateSmartOtp(s.session_id, s.token, { pin: "246810" }), (e: any) => e.code === "LOGIN_REQUIRED");
  svc.setupLogin(s.session_id, s.token, { username: "minhthu", password: "Hoa.Sen-2026" });
  for (const [pin, rule] of [["111111", "PIN_REPEAT"], ["123456", "PIN_SEQUENCE"], ["150392", "PIN_PERSONAL"], ["12a456", "PIN_FORMAT"]])
    assert.throws(() => svc.activateSmartOtp(s.session_id, s.token, { pin }), (e: any) => e.extra.rules.includes(rule), pin);
  assert.equal(svc.activateSmartOtp(s.session_id, s.token, { pin: "246810" }).replaced_previous_device, false);
  assert.deepEqual(svc.result(s.session_id).setup, { login: true, smart_otp: true });
  // Cùng CIF, thiết bị khác: mô phỏng khách đổi máy
  const cif = svc.db.get("SELECT cif_no FROM sessions WHERE id = ?", s.session_id)!.cif_no;
  svc.db.run("UPDATE smart_otp SET device_id = 'old-phone' WHERE cif_no = ?", cif);
  assert.equal(svc.activateSmartOtp(s.session_id, s.token, { pin: "246810" }).replaced_previous_device, true);
  assert.ok(svc.db.get("SELECT 1 FROM notifications WHERE session_id = ? AND template = 'SMART_OTP_DEVICE_CHANGED'", s.session_id));
});

/* ---------------- Chuẩn hoá dữ liệu gửi CBS ---------------- */

test("C19 §4 · địa chỉ 3 cấp cũ → 2 cấp theo Nghị quyết 202/2025/QH15; tên không dấu và tên in thẻ ≤ 26 ký tự", () => {
  const nd = mapAddress("Xóm 3, Xã Nam Thanh, Huyện Nam Trực, Tỉnh Nam Định");
  assert.equal(nd.new_province, "Ninh Bình");
  assert.equal(nd.removed_district, "Huyện Nam Trực");
  assert.equal(nd.line, "Xóm 3, Xã Nam Thanh, Tỉnh Ninh Bình");
  assert.equal(nd.status, "MAPPED");
  assert.equal(mapAddress("8 Yersin, Phường Phú Cường, TP. Thủ Dầu Một, Tỉnh Bình Dương").line, "8 Yersin, Phường Phú Cường, Thành phố Hồ Chí Minh");
  assert.equal(mapAddress("Phường Xuân Khánh, Quận Ninh Kiều, TP. Cần Thơ").new_province, "Cần Thơ");
  assert.equal(mapAddress("Thôn Đông, Xã Song Lãng, Huyện Vũ Thư, Tỉnh Thái Bình").new_province, "Hưng Yên");
  assert.equal(mapAddress("Thừa Thiên Huế").new_province, "Huế");
  assert.equal(mapAddress("12 Phạm Văn Thuận, Phường Tân Mai, TP. Biên Hoà, Tỉnh Đồng Nai").new_province, "Đồng Nai");
  assert.equal(mapAddress("London").status, "UNKNOWN_PROVINCE");
  assert.equal(asciiName("Đặng Thị Ánh Nguyệt"), "DANG THI ANH NGUYET");
  assert.equal(embossName("NGUYỄN THỊ MINH THƯ"), "NGUYEN THI MINH THU");
  assert.equal(embossName("TÔN THẤT NGUYỄN PHƯỚC HOÀNG LONG"), "TON T N P H LONG");
  assert.ok(embossName("TÔN THẤT NGUYỄN PHƯỚC HOÀNG LONG").length <= 26);
  assert.equal(classifyAccountNo("190366668888", null).tier, "VIP");
  assert.equal(classifyAccountNo("190366823417", null).tier, "STANDARD");
});
