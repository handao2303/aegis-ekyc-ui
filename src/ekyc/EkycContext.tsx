/* Điều phối luồng eKYC của khách.
   Mỗi lần chuyển màn đi qua transition(from, to):
   - có backend (live): gọi ekyc-service và chọn màn tiếp theo theo phản hồi;
   - không có backend (demo, GitHub Pages): mô phỏng theo hồ sơ mẫu TD-xx (src/ekyc/demo.ts). */
import { ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiErr, backendAvailable, type AccountOptions, type AccountOption, type SessionResult } from "./api";
import { DEFAULT_PROFILE, PERSONAS, findPersona, type Persona, type PersonaProfile } from "../../server/src/personas";
import { classifyAccountNo, credentialIssues, pinIssues, validateAccountNo, VANITY_FEE_VND } from "../../server/src/shared";
import { demoOf, demoOtp } from "./demo";
import type { Outcome, ScreenKey } from "../mobile/screens";

type Sess = { id: string; token: string; terms: string };
type CifInfo = { mode: "NEW" | "EXISTING" | "UPGRADE_CANDIDATE"; has_loan?: boolean; since_year?: number };
type DocResp = { next: string; reason?: { code: string; message: string }; expiry?: string; warnings?: string[]; resume_session_id?: string; resume_token?: string | null; cif?: CifInfo };
type Resumable = { session_id: string; token: string; status: string; last_step: string; resume_screen: string; reconsent_required: boolean; expires_at: number } | null;
export type OtpState = { phone_masked: string; expires_at: number; resend_at: number; dev_code?: string; remaining?: number; locked_until?: number | null } | null;
export type LivenessState = { attempts: number; remaining: number; locked_until: number | null; last: string | null; counted: boolean };

export type DocKind = "CCCD" | "PASSPORT";
type Ctx = {
  live: boolean | null;
  docType: DocKind;
  chooseDocType: (t: DocKind) => void;
  persona: Persona;
  setPersona: (code: string) => void;
  session: Sess | null;
  result: SessionResult | null;
  doc: DocResp | null;
  /** Chip DG13 khớp CIF cũ theo CMND (C19 §3.2) */
  cifUpgraded: { legacy_id_masked: string | null } | null;
  resumable: Resumable;
  busy: boolean;
  error: string | null;
  clearError: () => void;
  chipRead: React.MutableRefObject<boolean>;
  marketing: React.MutableRefObject<boolean>;
  /** Màn KYC bổ sung ghi câu trả lời vào đây trước khi go("accountNumber") */
  profile: React.MutableRefObject<PersonaProfile>;
  /** Màn chọn số ghi số đã chọn (null = để ngân hàng cấp) trước khi go("liveness") */
  accountNo: React.MutableRefObject<string | null>;
  otp: OtpState;
  sendOtp: () => Promise<void>;
  verifyOtp: (code: string) => Promise<boolean>;
  accountOptions: (q?: string) => Promise<AccountOptions | null>;
  liveness: LivenessState;
  livenessFailure: (reason: "NO_FACE" | "MULTIPLE_FACES" | "TOO_DARK" | "OCCLUDED" | "INTERRUPTED") => Promise<LivenessState>;
  setupLogin: (username: string, password: string) => Promise<{ ok: boolean; rules?: string[]; message?: string }>;
  activateSmartOtp: (pin: string) => Promise<{ ok: boolean; rules?: string[]; message?: string; device?: string }>;
  withdraw: (scope: "identity" | "screening" | "marketing") => Promise<{ result: string; message: string } | null>;
  outcome: Outcome | null;
  transition: (from: ScreenKey, to: ScreenKey) => Promise<ScreenKey | null>;
  refreshResult: () => Promise<ScreenKey | null>;
  newDevice: () => void;
};

const EkycCtx = createContext<Ctx | null>(null);
export const useEkyc = () => useContext(EkycCtx);

const LS = { persona: "aegis.persona", install: "aegis.install", session: "aegis.session" };
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string | null) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* bỏ qua */ } };
const rand = () => Math.random().toString(36).slice(2, 8);
const INITIAL_LIVENESS: LivenessState = { attempts: 0, remaining: 3, locked_until: null, last: null, counted: false };

/** Mỗi trình duyệt là một "thiết bị" riêng để velocity (C13) không chặn nhau; TD-13 cố ý dùng chung máy */
function deviceFor(p: Persona, install: string) {
  if (p.code === "TD-13") return { id: p.device.id, phone: p.phone };
  let h = 0;
  for (const ch of install + p.code) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return { id: `${p.device.id}-${install}`, phone: p.phone.slice(0, 6) + String(h % 10000).padStart(4, "0") };
}

/** Màn kết quả theo trạng thái backend: quyết định KYC + trạng thái tài khoản CBS (C19) */
export const outcomeScreen = (r: SessionResult): ScreenKey => {
  if (r.status === "PENDING_CUSTOMER_INFO") return "requestInfo";
  if (r.outcome === "approved") return r.account_status === "OPENING" ? "accountOpening" : r.account_status === "FAILED" ? "openingDelayed" : "approved";
  return r.outcome === "rejected" ? "rejected" : "refer";
};

/** Lỗi API có màn riêng */
const errorScreen = (code: string): ScreenKey | null =>
  code === "SESSION_EXPIRED" ? "sessionExpired" : code === "LIVENESS_LOCKED" ? "livenessRetry" : code === "DEVICE_NOT_SUPPORTED" ? "deviceBlocked" : null;

const vnToday = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

export function EkycProvider({ children }: { children: ReactNode }) {
  const [live, setLive] = useState<boolean | null>(null);
  const [personaCode, setPersonaCode] = useState<string>(() => {
    if (typeof window === "undefined") return "TD-01";
    const q = new URLSearchParams(window.location.search).get("td");
    return (q && PERSONAS.some((p) => p.code === q.toUpperCase()) ? q.toUpperCase() : read(LS.persona)) ?? "TD-01";
  });
  const persona = findPersona(personaCode);
  const behavior = demoOf(persona.code);
  const [install, setInstall] = useState(() => (typeof window === "undefined" ? "x" : read(LS.install) ?? (() => { const v = rand(); write(LS.install, v); return v; })()));
  const [session, setSession] = useState<Sess | null>(() => { const s = typeof window === "undefined" ? null : read(LS.session); return s ? JSON.parse(s) : null; });
  const [result, setResult] = useState<SessionResult | null>(null);
  const [doc, setDoc] = useState<DocResp | null>(null);
  const [cifUpgraded, setCifUpgraded] = useState<{ legacy_id_masked: string | null } | null>(null);
  const [resumable, setResumable] = useState<Resumable>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [otp, setOtp] = useState<OtpState>(null);
  const [liveness, setLiveness] = useState<LivenessState>(INITIAL_LIVENESS);
  const chipRead = useRef(true);
  const marketing = useRef(false);
  const profile = useRef<PersonaProfile>({ ...DEFAULT_PROFILE });
  const accountNo = useRef<string | null>(null);
  const demo = useRef({ openedAt: 0, polls: 0, otpFails: 0, login: false, smart: false, seq: 1 });
  const [demoDoc, setDemoDoc] = useState<DocKind>("CCCD");
  const docType: DocKind = live ? persona.ocr.doc_type ?? "CCCD" : demoDoc;
  const chooseDocType = (t: DocKind) => {
    setDemoDoc(t);
    if (live && (persona.ocr.doc_type ?? "CCCD") !== t) {
      const code = t === "PASSPORT" ? "TD-14" : "TD-01";
      setPersonaCode(code); write(LS.persona, code);
    }
  };
  const pending = useRef<Promise<SessionResult> | null>(null);
  const dev = deviceFor(persona, install);
  const phone = live ? dev.phone : persona.phone;

  useEffect(() => { backendAvailable().then(setLive); }, []);
  useEffect(() => { write(LS.session, session ? JSON.stringify(session) : null); }, [session]);
  useEffect(() => {
    if (!live || !session) return;
    api<SessionResult>("GET", `/api/sessions/${session.id}`, undefined, { "x-session-token": session.token }).then(setResult).catch(() => setSession(null));
  }, [live]); // eslint-disable-line react-hooks/exhaustive-deps

  const resetFlow = () => {
    setSession(null); setResult(null); setDoc(null); setCifUpgraded(null); setOtp(null); setLiveness(INITIAL_LIVENESS);
    profile.current = { ...DEFAULT_PROFILE, ...persona.profile }; accountNo.current = null;
    demo.current = { ...demo.current, openedAt: 0, polls: 0, otpFails: 0, login: false, smart: false };
  };
  const setPersona = (code: string) => { setPersonaCode(code); write(LS.persona, code); resetFlow(); profile.current = { ...DEFAULT_PROFILE, ...findPersona(code).profile }; };
  useEffect(() => { profile.current = { ...DEFAULT_PROFILE, ...persona.profile }; }, [persona.code]); // eslint-disable-line react-hooks/exhaustive-deps
  const newDevice = () => { const v = rand(); write(LS.install, v); setInstall(v); setSession(null); setResult(null); };
  const h = (s: Sess) => ({ "x-session-token": s.token });

  /* ---------------- Bản demo: dựng kết quả giống backend ---------------- */
  const demoResult = (patch: Partial<SessionResult>): SessionResult => {
    const base: SessionResult = {
      session_id: `EKS-2612-${String(4100 + demo.current.seq).padStart(4, "0")}`, status: "STP_APPROVED", outcome: "approved", last_step: null,
      account_no: null, holder: persona.ocr.full_name, reason: null, queued_at: null, decided_at: Date.now(), info_request: null,
      account_status: "ACTIVE", account_business_date: new Date().getHours() >= 22 ? new Date(Date.now() + 86_400_000 + 7 * 3_600_000).toISOString().slice(0, 10) : vnToday(),
      account_attempts: 1, vanity_lost: false, requested_account_no: accountNo.current, cif_mode: behavior.cif === "EXISTING" ? "EXISTING" : behavior.cif === "UPGRADE" ? "UPGRADE" : "NEW",
      setup: { login: demo.current.login, smart_otp: demo.current.smart },
    };
    return { ...base, ...(result ?? {}), ...patch, setup: { login: demo.current.login, smart_otp: demo.current.smart } };
  };
  const demoAccount = () => accountNo.current ?? "1903" + String(66880000 + ((persona.code.charCodeAt(3) * 37 + persona.code.charCodeAt(4) * 11) % 9999));

  const createAndConsent = async (): Promise<{ s: Sess; next: string }> => {
    const created = await api<{ session_id: string; token: string; terms_version: string }>("POST", "/api/sessions", {
      device_id: dev.id, device_model: persona.device.model, device_rooted: persona.device.rooted, device_integrity: persona.device.integrity, phone: dev.phone, product: persona.product,
    });
    const s = { id: created.session_id, token: created.token, terms: created.terms_version };
    const c = await api<{ next: string }>("POST", `/api/sessions/${s.id}/consent`, { scopes: ["identity", "screening", ...(marketing.current ? ["marketing"] : [])], terms_version: s.terms }, h(s));
    setSession(s); setResult(null); setDoc(null); setCifUpgraded(null); setLiveness(INITIAL_LIVENESS);
    return { s, next: c.next };
  };

  const sendOtpFor = async (s: Sess) => {
    const r = await api<{ expires_at: number; resend_at: number; phone_masked: string; dev_code?: string; verified?: boolean }>("POST", `/api/sessions/${s.id}/otp/send`, {}, h(s));
    if (!r.verified) setOtp({ phone_masked: r.phone_masked, expires_at: r.expires_at, resend_at: r.resend_at, dev_code: r.dev_code, remaining: 5 });
  };

  /** TD-25: tự mở một phiên trên "máy B" với cùng CCCD (đi tới bước giấy tờ) để phiên hiện tại gặp ACTIVE_ELSEWHERE */
  const simulateOtherDevice = async () => {
    const other = await api<{ session_id: string; token: string; terms_version: string }>("POST", "/api/sessions", { device_id: `${dev.id}-B`, device_model: "Máy B", phone: dev.phone.slice(0, 9) + "9" });
    const hh = { "x-session-token": other.token };
    await api("POST", `/api/sessions/${other.session_id}/consent`, { scopes: ["identity", "screening"], terms_version: other.terms_version }, hh);
    const code = await api<{ dev_code?: string }>("POST", `/api/sessions/${other.session_id}/otp/send`, {}, hh);
    if (code.dev_code) await api("POST", `/api/sessions/${other.session_id}/otp/verify`, { code: code.dev_code }, hh);
    await api("POST", `/api/sessions/${other.session_id}/document`, persona.ocr, hh).catch(() => {});
  };

  /* ---------------- Chuyển màn ---------------- */
  const demoTransition = (from: ScreenKey, to: ScreenKey): ScreenKey => {
    if (from === "intro" && to === "consent") { resetFlow(); return to; }
    if (from === "consent" && (to === "phoneOtp" || to === "docType")) {
      if (behavior.device === "BLOCKED") return "deviceBlocked";
      const code = demoOtp();
      setOtp({ phone_masked: persona.phone.slice(0, 3) + "••••" + persona.phone.slice(-3), expires_at: Date.now() + 300_000, resend_at: Date.now() + 60_000, dev_code: code, remaining: 5 });
      return "phoneOtp";
    }
    if (from === "ocrReview" && to === "nfc") {
      const d = behavior.doc;
      if (d === "DUPLICATE") return "duplicate";
      if (d === "DORMANT") return "dormant";
      if (d === "DOC_REVOKED") return "docRevoked";
      if (d === "ACTIVE_ELSEWHERE") return "activeElsewhere";
      if (d === "EXPIRED_DOC") return "expiredDoc";
      if (d === "REJECTED") { setResult(demoResult({ status: "REJECTED", outcome: "rejected", account_status: null, reason: { code: "UNDER_AGE", message: "Chưa đủ điều kiện độ tuổi cho sản phẩm này." } })); return "rejected"; }
      if (behavior.cif === "EXISTING") { setDoc({ next: "NFC", cif: { mode: "EXISTING", has_loan: persona.code === "TD-20", since_year: persona.code === "TD-20" ? 2024 : 2022 } }); return "existingCif"; }
      setDoc({ next: "NFC", cif: { mode: behavior.cif === "UPGRADE" ? "UPGRADE_CANDIDATE" : "NEW" } });
      return "nfc";
    }
    if (from === "nfc" && to === "kycProfile") {
      if (behavior.cif === "UPGRADE" && chipRead.current) { setCifUpgraded({ legacy_id_masked: "162•••678" }); return "cmndUpgrade"; }
      return to;
    }
    if (from === "verifying") {
      const flagged = profile.current.fatca_us_person || !profile.current.acting_for_self || (behavior.cif === "UPGRADE" && !chipRead.current);
      let out: Outcome = persona.code === "TD-01" && !flagged ? (to as Outcome) : flagged ? "refer" : behavior.outcome;
      if (behavior.noChip === undefined && !chipRead.current && out === "approved") out = "refer";
      demo.current.seq++;
      if (out === "refer") { setResult(demoResult({ status: "REFER", outcome: "refer", account_status: null, queued_at: Date.now(), decided_at: null })); return "refer"; }
      if (out === "rejected") { setResult(demoResult({ status: "REJECTED", outcome: "rejected", account_status: null })); return "rejected"; }
      if (behavior.opening) {
        demo.current.openedAt = Date.now(); demo.current.polls = 0;
        setResult(demoResult({ account_status: "OPENING", account_no: null, account_attempts: 1 }));
        return "accountOpening";
      }
      setResult(demoResult({ account_no: demoAccount(), account_status: "ACTIVE" }));
      return "approved";
    }
    if (from === "setupLogin" && to === "smartOtp") { setResult((r) => (r ? { ...r, setup: { login: true, smart_otp: !!r.setup?.smart_otp } } : r)); }
    return to;
  };

  const transition = useCallback(async (from: ScreenKey, to: ScreenKey): Promise<ScreenKey | null> => {
    if (!live) return demoTransition(from, to);
    setError(null);
    const s = session;
    try {
      setBusy(true);
      if (from === "intro" && to === "consent") { resetFlow(); return to; }
      if (from === "consent" && (to === "phoneOtp" || to === "docType")) {
        const { s: ns, next } = await createAndConsent();
        if (next === "PHONE_OTP") { await sendOtpFor(ns); return "phoneOtp"; }
        return "docType";
      }
      if (["expiredDoc", "duplicate", "rejected", "dormant", "docRevoked", "activeElsewhere", "sessionExpired"].includes(from) && (to === "docType" || to === "consent")) { resetFlow(); return "consent"; }

      if (from === "intro" && to === "resume") {
        const r = await api<Resumable & { session_id: string | null }>("GET", `/api/sessions/resume?device_id=${encodeURIComponent(dev.id)}`);
        if (!r.session_id) { setError("Không có hồ sơ đang làm dở trên máy này."); return null; }
        setResumable(r); setSession({ id: r.session_id, token: r.token, terms: "" });
        return to;
      }
      const resumeScreen = (next: string): ScreenKey => next === "LIVENESS" ? "liveness" : next === "PROFILE" ? "kycProfile" : next === "PHONE_OTP" ? "phoneOtp" : next === "DOC" ? "docType" : "consent";
      if (from === "resume" && s) {
        if (to === "intro") { await api("POST", `/api/sessions/${s.id}/cancel`, {}, h(s)); setSession(null); return to; }
        if (resumable?.reconsent_required) return "reconsent";
        const r = await api<{ next: string }>("POST", `/api/sessions/${s.id}/resume`, {}, h(s));
        if (r.next === "PHONE_OTP") await sendOtpFor(s);
        return resumeScreen(r.next);
      }
      if (from === "reconsent" && s) {
        const meta = await api<{ terms_version: string }>("GET", "/api/meta");
        await api("POST", `/api/sessions/${s.id}/consent`, { scopes: ["identity", "screening"], terms_version: meta.terms_version }, h(s));
        const r = await api<{ next: string }>("POST", `/api/sessions/${s.id}/resume`, {}, h(s));
        setResumable(null);
        if (r.next === "PHONE_OTP") await sendOtpFor(s);
        return resumeScreen(r.next);
      }

      if (!s) return to;

      if (to === "unreadable" || (from === "unreadable" && to === "refer")) {
        let r = await api<{ next: string; status?: string }>("POST", `/api/sessions/${s.id}/capture-failures`, {}, h(s));
        if (to === "refer") while (r.next !== "REFER") r = await api("POST", `/api/sessions/${s.id}/capture-failures`, {}, h(s));
        if (r.next === "REFER") { setResult(await api("GET", `/api/sessions/${s.id}`, undefined, h(s))); return "refer"; }
        return "unreadable";
      }
      if (from === "captureBack" && result?.status === "PENDING_CUSTOMER_INFO") {
        const r = await api<SessionResult>("POST", `/api/sessions/${s.id}/info-request/submit`, { items: result.info_request?.items ?? [] }, h(s));
        setResult(r);
        return "refer";
      }
      if (from === "ocrReview" && to === "nfc") {
        if (persona.simulate === "OTHER_DEVICE_ACTIVE") await simulateOtherDevice();
        const r = await api<DocResp>("POST", `/api/sessions/${s.id}/document`, persona.ocr, h(s));
        setDoc(r);
        const stop: Record<string, ScreenKey> = { DUPLICATE: "duplicate", EXPIRED_DOC: "expiredDoc", DORMANT: "dormant", DOC_REVOKED: "docRevoked", ACTIVE_ELSEWHERE: "activeElsewhere" };
        if (stop[r.next]) return stop[r.next];
        if (r.next === "REJECTED") { setResult(await api("GET", `/api/sessions/${s.id}`, undefined, h(s))); return "rejected"; }
        if (r.next === "RESUME") {
          if (r.resume_session_id && r.resume_token) setSession({ id: r.resume_session_id, token: r.resume_token, terms: s.terms });
          setResumable({ session_id: r.resume_session_id!, token: r.resume_token ?? "", status: "ABANDONED", last_step: "", resume_screen: "", reconsent_required: false, expires_at: 0 });
          return "resume";
        }
        return r.cif?.mode === "EXISTING" ? "existingCif" : "nfc";
      }
      if (from === "nfc" && (to === "kycProfile" || to === "liveness")) {
        const body = chipRead.current && persona.chip ? persona.chip : { skipped: true };
        const r = await api<{ next: string; cif_upgraded: { legacy_id_masked: string | null } | null }>("POST", `/api/sessions/${s.id}/chip`, body, h(s));
        if (r.cif_upgraded) { setCifUpgraded(r.cif_upgraded); return "cmndUpgrade"; }
        return r.next === "PROFILE" ? "kycProfile" : "accountNumber";
      }
      if (from === "kycProfile" && to === "accountNumber") {
        await api("POST", `/api/sessions/${s.id}/profile`, profile.current, h(s));
        return to;
      }
      if (from === "accountNumber" && to === "liveness") {
        await api("POST", `/api/sessions/${s.id}/account-number`, { account_no: accountNo.current }, h(s));
        return to;
      }
      if (from === "liveness" && to === "verifying") {
        pending.current = api<SessionResult>("POST", `/api/sessions/${s.id}/liveness`, { liveness: persona.liveness, face_match: persona.face_match }, h(s));
        pending.current.catch(() => {});
        return to;
      }
      if (from === "verifying") {
        const r = await (pending.current ?? api<SessionResult>("GET", `/api/sessions/${s.id}`, undefined, h(s)));
        pending.current = null;
        setResult(r);
        return outcomeScreen(r);
      }
      return to;
    } catch (e) {
      pending.current = null;
      const err = e as ApiErr;
      const screen = errorScreen(err.code);
      if (screen) { if (err.code === "LIVENESS_LOCKED") setLiveness((l) => ({ ...l, remaining: 0, locked_until: Number(err.extra.locked_until) || null })); return screen; }
      if (err.code === "TRY_LATER") setError("Vui lòng thử lại sau.");
      else if (err.code === "TERMS_OUTDATED") return "reconsent";
      else setError(err.message);
      return null;
    } finally {
      setBusy(false);
    }
  }, [live, session, persona, dev.id, dev.phone, result, resumable, behavior]); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshResult = useCallback(async (): Promise<ScreenKey | null> => {
    if (!live) {
      if (!result) return null;
      // Bản demo: TD-17/19 có tài khoản sau ~5 giây; TD-18 báo lỗi kéo dài sau 2 lần kiểm tra
      if (result.account_status === "OPENING") {
        demo.current.polls++;
        if (behavior.opening === "DELAYED" && Date.now() - demo.current.openedAt > 4500) { const r = demoResult({ account_status: "ACTIVE", account_no: demoAccount(), account_attempts: 2 }); setResult(r); return "approved"; }
        if (behavior.opening === "FAILED" && demo.current.polls >= 3) { setResult(demoResult({ account_status: "FAILED", account_attempts: 5 })); return "openingDelayed"; }
        return "accountOpening";
      }
      return outcomeScreen(result);
    }
    if (!session) return null;
    try {
      const r = await api<SessionResult>("GET", `/api/sessions/${session.id}`, undefined, h(session));
      setResult(r);
      return outcomeScreen(r);
    } catch (e) {
      const err = e as ApiErr;
      return errorScreen(err.code) ?? (setError(err.message), null);
    }
  }, [live, session, result, behavior]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------- OTP (C20) ---------------- */
  const sendOtp = useCallback(async () => {
    setError(null);
    if (!live) {
      const code = demoOtp();
      demo.current.otpFails = 0;
      setOtp((o) => ({ phone_masked: o?.phone_masked ?? persona.phone.slice(0, 3) + "••••" + persona.phone.slice(-3), expires_at: Date.now() + 300_000, resend_at: Date.now() + 60_000, dev_code: code, remaining: 5 }));
      return;
    }
    if (!session) return;
    try { setBusy(true); await sendOtpFor(session); }
    catch (e) { setError((e as ApiErr).message); }
    finally { setBusy(false); }
  }, [live, session, persona]); // eslint-disable-line react-hooks/exhaustive-deps

  const verifyOtp = useCallback(async (code: string) => {
    setError(null);
    if (!live) {
      if (otp?.locked_until && otp.locked_until > Date.now()) { setError("Nhập sai quá số lần cho phép. Vui lòng thử lại sau."); return false; }
      if (otp && otp.expires_at < Date.now()) { setError("Mã đã hết hạn, vui lòng gửi lại mã mới"); return false; }
      if (code === otp?.dev_code) return true;
      demo.current.otpFails++;
      const remaining = 5 - demo.current.otpFails;
      setOtp((o) => (o ? { ...o, remaining, locked_until: remaining <= 0 ? Date.now() + 15 * 60_000 : null } : o));
      setError(remaining <= 0 ? "Nhập sai quá số lần cho phép. Vui lòng thử lại sau 15 phút." : `Mã OTP không đúng. Còn ${remaining} lần thử.`);
      return false;
    }
    if (!session) return false;
    try {
      setBusy(true);
      await api("POST", `/api/sessions/${session.id}/otp/verify`, { code }, h(session));
      return true;
    } catch (e) {
      const err = e as ApiErr;
      if (err.code === "OTP_INVALID") { const remaining = Number(err.extra.remaining); setOtp((o) => (o ? { ...o, remaining } : o)); setError(`Mã OTP không đúng. Còn ${remaining} lần thử.`); }
      else if (err.code === "OTP_LOCKED") { setOtp((o) => (o ? { ...o, remaining: 0, locked_until: Number(err.extra.locked_until) } : o)); setError("Nhập sai quá số lần cho phép. Vui lòng thử lại sau 15 phút."); }
      else setError(err.message);
      return false;
    } finally { setBusy(false); }
  }, [live, session, otp]);

  /* ---------------- Số tài khoản (C19 §7) ---------------- */
  const accountOptions = useCallback(async (q?: string): Promise<AccountOptions | null> => {
    if (!live) {
      const opt = (no: string): AccountOption => {
        const err = validateAccountNo(no), cls = classifyAccountNo(no, persona.phone);
        // Bản demo: một vài số giả định đã có người dùng
        const taken = ["190388888888", "0912345678", "888888888", "999999999", "123456789"].includes(no);
        return { account_no: no, valid: !err, error: err, available: !err && !taken, tier: cls.tier, reasons: cls.reasons, fee_vnd: cls.tier === "VIP" ? VANITY_FEE_VND : 0 };
      };
      return { phone: opt(persona.phone), query: q ? opt(q.replace(/\s/g, "")) : null, suggestions: ["190366823417", "190371945208", "190358260934"].map(opt) };
    }
    if (!session) return null;
    try { return await api<AccountOptions>("GET", `/api/sessions/${session.id}/account-numbers${q ? `?q=${encodeURIComponent(q.replace(/\s/g, ""))}` : ""}`, undefined, h(session)); }
    catch (e) { setError((e as Error).message); return null; }
  }, [live, session, persona]);

  /* ---------------- Liveness không chụp được (C14) ---------------- */
  const livenessFailure = useCallback(async (reason: "NO_FACE" | "MULTIPLE_FACES" | "TOO_DARK" | "OCCLUDED" | "INTERRUPTED"): Promise<LivenessState> => {
    const counted = reason !== "INTERRUPTED";
    if (!live || !session) {
      const attempts = liveness.attempts + (counted ? 1 : 0);
      const next = { attempts, remaining: Math.max(0, 3 - attempts), locked_until: attempts >= 3 ? Date.now() + 24 * 3_600_000 : null, last: reason, counted };
      setLiveness(next);
      return next;
    }
    try {
      const r = await api<{ counted: boolean; attempts: number; remaining: number; locked_until?: number | null }>("POST", `/api/sessions/${session.id}/liveness-failures`, { reason }, h(session));
      const next = { attempts: r.attempts, remaining: r.remaining, locked_until: r.locked_until ?? null, last: reason, counted: r.counted };
      setLiveness(next);
      return next;
    } catch (e) {
      const err = e as ApiErr;
      const next = { ...liveness, remaining: 0, locked_until: Number(err.extra.locked_until) || liveness.locked_until, last: reason, counted };
      setLiveness(next);
      return next;
    }
  }, [live, session, liveness]);

  /* ---------------- Ngân hàng số (C21) ---------------- */
  const setupLogin = useCallback(async (username: string, password: string) => {
    if (!live || !session) {
      const rules = credentialIssues(username, password, { dob: persona.ocr.dob, phone: persona.phone });
      if (rules.length) return { ok: false, rules };
      demo.current.login = true;
      setResult((r) => (r ? { ...r, setup: { login: true, smart_otp: !!r.setup?.smart_otp } } : r));
      return { ok: true };
    }
    try {
      setBusy(true);
      await api("POST", `/api/sessions/${session.id}/login-setup`, { username, password }, h(session));
      setResult((r) => (r ? { ...r, setup: { login: true, smart_otp: !!r.setup?.smart_otp } } : r));
      return { ok: true };
    } catch (e) {
      const err = e as ApiErr;
      return { ok: false, rules: (err.extra.rules as string[]) ?? [], message: err.code === "USERNAME_TAKEN" ? err.message : err.code === "VALIDATION" ? undefined : err.message };
    } finally { setBusy(false); }
  }, [live, session, persona]);

  const activateSmartOtp = useCallback(async (pin: string) => {
    if (!live || !session) {
      const rules = pinIssues(pin, { dob: persona.ocr.dob, phone: persona.phone });
      if (rules.length) return { ok: false, rules };
      demo.current.smart = true;
      setResult((r) => (r ? { ...r, setup: { login: true, smart_otp: true } } : r));
      return { ok: true, device: persona.device.model };
    }
    try {
      setBusy(true);
      const r = await api<{ device_bound: string }>("POST", `/api/sessions/${session.id}/smart-otp`, { pin }, h(session));
      setResult((x) => (x ? { ...x, setup: { login: true, smart_otp: true } } : x));
      return { ok: true, device: r.device_bound };
    } catch (e) {
      const err = e as ApiErr;
      return { ok: false, rules: (err.extra.rules as string[]) ?? [], message: err.code === "VALIDATION" ? undefined : err.message };
    } finally { setBusy(false); }
  }, [live, session, persona]);

  const withdraw = useCallback(async (scope: "identity" | "screening" | "marketing") => {
    if (!live || !session) return null;
    try {
      const r = await api<{ result: string; message: string }>("POST", `/api/sessions/${session.id}/consents/withdraw`, { scope }, h(session));
      if (r.result === "CANCELLED") { setSession(null); setResult(null); }
      return r;
    } catch (e) { setError((e as Error).message); return null; }
  }, [live, session]);

  const value = useMemo<Ctx>(() => ({
    live, docType, chooseDocType, persona, setPersona, session, result, doc, cifUpgraded, resumable, busy, error, clearError: () => setError(null),
    chipRead, marketing, profile, accountNo, otp, sendOtp, verifyOtp, accountOptions, liveness, livenessFailure, setupLogin, activateSmartOtp, withdraw,
    outcome: result?.outcome ?? null, transition, refreshResult, newDevice,
  }), [live, docType, persona, session, result, doc, cifUpgraded, resumable, busy, error, otp, liveness, transition, refreshResult, withdraw, sendOtp, verifyOtp, accountOptions, livenessFailure, setupLogin, activateSmartOtp]); // eslint-disable-line react-hooks/exhaustive-deps

  void phone;
  return <EkycCtx.Provider value={value}>{children}</EkycCtx.Provider>;
}

/** Bọc hàm go của màn hình: mọi lần chuyển màn đi qua transition() – cả bản demo lẫn bản có backend */
export function useFlowGo(current: ScreenKey, rawGo: (k: ScreenKey) => void) {
  const ek = useEkyc();
  return useCallback((to: ScreenKey) => {
    if (!ek || ek.live === null) return rawGo(to);
    ek.transition(current, to).then((next) => { if (next) rawGo(next); });
  }, [ek, current, rawGo]);
}
