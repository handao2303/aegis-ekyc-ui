/* Màn hình mới cho C19 (Core Banking), C20 (OTP, KYC bổ sung), C21 (ngân hàng số) và các ngoại lệ hiếm.
   Cùng bố cục Aurora với screens.tsx; chạy được cả bản demo (không backend) lẫn bản nối ekyc-service. */
import { ReactNode, useEffect, useState } from "react";
import {
  ArrowRight, Ban, Building2, Camera, Check, CheckCircle2, CircleAlert, Clock, Eye, EyeOff, Fingerprint, Hash, Headphones,
  Hourglass, KeyRound, Link2, Lock, MessageSquareText, Nfc, PauseCircle, RefreshCw, ScanFace, Search, ServerCrash, Settings,
  ShieldCheck, Smartphone, Sun, UserRoundCheck, X,
} from "lucide-react";
import { Alert, Button, TextField, cx } from "../components/ui";
import { IconTile, PageTitle, Screen } from "./MobileShell";
import { Receipt, Row, Section, StatusMark, maskId, type ScreenProps } from "./screens";
import { useLang } from "../i18n";
import { useEkyc } from "../ekyc/EkycContext";
import type { AccountOption, AccountOptions } from "../ekyc/api";
import { DEFAULT_PROFILE, type PersonaProfile } from "../../server/src/personas";
import { credentialIssues, pinIssues, VANITY_FEE_VND } from "../../server/src/shared";

const vnd = (n: number) => n.toLocaleString("vi-VN") + " ₫";
const groupNo = (no: string) => no.replace(/(\d{4})(?=\d)/g, "$1 ");
function useCountdown(until: number | null | undefined) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!until || until <= Date.now()) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  return until ? Math.max(0, Math.ceil((until - now) / 1000)) : 0;
}
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** Khung "Bản test" – hiện dữ liệu chỉ có ở môi trường thử nghiệm (mã OTP sandbox) */
function TestNote({ children }: { children: ReactNode }) {
  return <div className="mt-4 rounded-lg border border-dashed border-line-strong p-3 text-caption text-fg-secondary">{children}</div>;
}

/** Danh sách lựa chọn dạng nút radio lớn */
function Choice<T extends string>({ name, value, onChange, items, columns = 1 }: { name: string; value: T | null; onChange: (v: T) => void; items: { v: T; label: string; desc?: string }[]; columns?: 1 | 2 }) {
  return (
    <div role="radiogroup" aria-label={name} className={cx("grid gap-2", columns === 2 && "grid-cols-2")}>
      {items.map((it) => (
        <button key={it.v} role="radio" aria-checked={value === it.v} onClick={() => onChange(it.v)}
          className={cx("interactive flex min-h-11 items-center gap-3 rounded-[14px] border px-3 py-2.5 text-left", value === it.v ? "border-action bg-action-subtle" : "border-line-subtle bg-bg-surface")}>
          <span className={cx("grid size-5 shrink-0 place-items-center rounded-full border-2", value === it.v ? "border-action" : "border-line-strong")}>{value === it.v && <span className="size-2.5 rounded-full bg-action" />}</span>
          <span className="min-w-0">
            <span className="block text-body-sm font-medium">{it.label}</span>
            {it.desc && <span className="block text-caption text-fg-tertiary">{it.desc}</span>}
          </span>
        </button>
      ))}
    </div>
  );
}

function RuleList({ items }: { items: { ok: boolean; label: string }[] }) {
  return (
    <ul className="mt-2 flex flex-col gap-1.5" aria-live="polite">
      {items.map((r) => (
        <li key={r.label} className={cx("flex items-center gap-2 text-caption", r.ok ? "text-success" : "text-fg-tertiary")}>
          {r.ok ? <Check className="size-3.5 shrink-0" /> : <span className="size-3.5 shrink-0 rounded-full border border-line-strong" />}
          <span>{r.label}</span><span className="sr-only">{r.ok ? "(đạt)" : "(chưa đạt)"}</span>
        </li>
      ))}
    </ul>
  );
}

/* ================= eKYC-01b · Xác minh số điện thoại ================= */
export function PhoneOtp({ go }: ScreenProps) {
  const { tr } = useLang();
  const ek = useEkyc();
  const otp = ek?.otp;
  const [code, setCode] = useState("");
  const resendIn = useCountdown(otp?.resend_at);
  const expiresIn = useCountdown(otp?.expires_at);
  const lockedIn = useCountdown(otp?.locked_until ?? null);
  const locked = lockedIn > 0;
  const submit = async () => {
    if (!ek) return go("docType");
    if (await ek.verifyOtp(code)) go("docType");
    else setCode("");
  };
  return (
    <Screen title={tr("Xác minh số điện thoại", "Verify your phone")} step={0} onBack={() => go("consent")}
      footer={<>
        <Button size="lg" block disabled={code.length !== 6 || locked} loading={ek?.busy} onClick={submit}>{tr("Xác nhận", "Verify")}</Button>
        <Button variant="ghost" block disabled={resendIn > 0 || locked} onClick={() => { setCode(""); void ek?.sendOtp(); }}>
          {resendIn > 0 ? tr(`Gửi lại mã sau ${mmss(resendIn)}`, `Resend code in ${mmss(resendIn)}`) : tr("Gửi lại mã", "Resend code")}
        </Button>
      </>}>
      <PageTitle title={tr("Nhập mã OTP", "Enter the code")} desc={tr(`Mã 6 số đã gửi qua SMS tới ${otp?.phone_masked ?? "090••••001"}. Số điện thoại này sẽ nhận thông báo tài khoản.`, `We texted a 6-digit code to ${otp?.phone_masked ?? "090••••001"}. Account alerts will go to this number.`)} />
      <label htmlFor="otp" className="text-body-sm font-medium">{tr("Mã OTP", "Verification code")}</label>
      <input id="otp" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} disabled={locked}
        aria-describedby="otp-hint"
        className="mt-1.5 h-14 w-full rounded-[14px] border border-line-strong bg-bg-surface text-center text-[28px] font-semibold tracking-[0.5em] tabular outline-none focus:border-action focus:ring-4 focus:ring-focus disabled:bg-bg-sunken" />
      <p id="otp-hint" className="mt-2 flex items-center gap-1.5 text-caption text-fg-tertiary tabular">
        <Clock className="size-3.5" />{!otp ? tr("Mã có hiệu lực trong 5 phút", "The code is valid for 5 minutes") : expiresIn > 0 ? tr(`Mã hết hạn sau ${mmss(expiresIn)}`, `Code expires in ${mmss(expiresIn)}`) : tr("Mã đã hết hạn – bấm Gửi lại mã", "Code expired – tap Resend code")}
        {otp?.remaining !== undefined && otp.remaining < 5 && !locked && <span className="ml-auto text-danger">{tr(`Còn ${otp.remaining} lần thử`, `${otp.remaining} tries left`)}</span>}
      </p>
      {locked && <Alert tone="danger" className="mt-4" title={tr("Tạm khoá nhập mã", "Code entry locked")}>{tr(`Bạn đã nhập sai 5 lần. Thử lại sau ${mmss(lockedIn)}.`, `Five wrong codes. Try again in ${mmss(lockedIn)}.`)}</Alert>}
      <p className="mt-5 flex gap-2 text-caption text-fg-tertiary"><ShieldCheck className="size-4 shrink-0" />{tr("Aegis không bao giờ gọi điện hỏi mã OTP. Không chia sẻ mã cho bất kỳ ai.", "Aegis will never call to ask for this code. Don't share it with anyone.")}</p>
      {otp?.dev_code && <TestNote>{tr("Bản test · mã OTP sandbox: ", "Test build · sandbox code: ")}<button className="font-mono font-semibold text-action-subtle-fg underline" onClick={() => setCode(otp.dev_code!)}>{otp.dev_code}</button></TestNote>}
    </Screen>
  );
}

/* ================= eKYC-05b · Thông tin bổ sung (KYC) ================= */
export function KycProfile({ go }: ScreenProps) {
  const { tr } = useLang();
  const ek = useEkyc();
  const init = ek?.profile.current ?? DEFAULT_PROFILE;
  const [p, setP] = useState<PersonaProfile & { occupation_other?: string }>({ ...init });
  const set = <K extends keyof PersonaProfile>(k: K, v: PersonaProfile[K]) => setP((x) => ({ ...x, [k]: v }));
  const occ: [string, string][] = [["EMPLOYEE", tr("Nhân viên văn phòng", "Office worker")], ["CIVIL_SERVANT", tr("Cán bộ, công chức", "Civil servant")], ["BUSINESS_OWNER", tr("Chủ doanh nghiệp / hộ kinh doanh", "Business owner")], ["FREELANCER", tr("Lao động tự do", "Freelancer")], ["STUDENT", tr("Học sinh, sinh viên", "Student")], ["RETIRED", tr("Nghỉ hưu", "Retired")], ["HOMEMAKER", tr("Nội trợ", "Homemaker")], ["UNEMPLOYED", tr("Chưa có việc làm", "Not working")], ["OTHER", tr("Khác", "Other")]];
  const needOther = p.occupation === "OTHER" && !p.occupation_other?.trim();
  const review = p.fatca_us_person || !p.acting_for_self;
  return (
    <Screen title={tr("Thông tin bổ sung", "A few more details")} step={2} onBack={() => go("nfc")}
      footer={<Button size="lg" block disabled={needOther} onClick={() => { if (ek) ek.profile.current = p; go("accountNumber"); }}>{tr("Tiếp tục", "Continue")}</Button>}>
      <PageTitle title={tr("Cho chúng tôi biết thêm về bạn", "Tell us a bit more")} desc={tr("Ngân hàng cần các thông tin này theo quy định phòng, chống rửa tiền.", "Banks are required to ask this under anti-money-laundering rules.")} />
      <label htmlFor="occ" className="text-body-sm font-semibold">{tr("Nghề nghiệp", "Occupation")}</label>
      <select id="occ" value={p.occupation} onChange={(e) => set("occupation", e.target.value)} className="mt-1.5 h-11 w-full rounded-md border border-line-strong bg-bg-surface px-3 text-body outline-none focus:border-action focus:ring-4 focus:ring-focus">
        {occ.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      {p.occupation === "OTHER" && <TextField id="occ-other" className="mt-3" label={tr("Ghi rõ nghề nghiệp", "Your occupation")} value={p.occupation_other ?? ""} onChange={(e) => setP((x) => ({ ...x, occupation_other: e.target.value }))} error={needOther ? tr("Vui lòng ghi rõ", "Please specify") : undefined} />}

      <p className="mt-5 text-body-sm font-semibold">{tr("Mục đích chính mở tài khoản", "Main purpose of the account")}</p>
      <div className="mt-1.5"><Choice name={tr("Mục đích", "Purpose")} columns={2} value={p.purpose} onChange={(v) => set("purpose", v)} items={[
        { v: "SALARY", label: tr("Nhận lương", "Salary") }, { v: "SPENDING", label: tr("Chi tiêu hằng ngày", "Daily spending") },
        { v: "SAVING", label: tr("Tiết kiệm", "Saving") }, { v: "BUSINESS", label: tr("Kinh doanh", "Business") },
      ]} /></div>

      <label htmlFor="inc" className="mt-5 block text-body-sm font-semibold">{tr("Thu nhập bình quân mỗi tháng", "Average monthly income")}</label>
      <select id="inc" value={p.income_band} onChange={(e) => set("income_band", e.target.value)} className="mt-1.5 h-11 w-full rounded-md border border-line-strong bg-bg-surface px-3 text-body outline-none focus:border-action focus:ring-4 focus:ring-focus">
        <option value="UNDER_10M">{tr("Dưới 10 triệu", "Under 10 million ₫")}</option>
        <option value="10_30M">{tr("10 – 30 triệu", "10 – 30 million ₫")}</option>
        <option value="30_100M">{tr("30 – 100 triệu", "30 – 100 million ₫")}</option>
        <option value="OVER_100M">{tr("Trên 100 triệu", "Over 100 million ₫")}</option>
        <option value="NONE">{tr("Chưa có thu nhập", "No income yet")}</option>
      </select>

      <p className="mt-5 text-body-sm font-semibold">{tr("Bạn có phải công dân hoặc cư dân thuế Hoa Kỳ (có thẻ xanh)?", "Are you a US citizen or US tax resident (green card holder)?")}</p>
      <p className="text-caption text-fg-tertiary">{tr("Theo Đạo luật FATCA mà Việt Nam đã cam kết thực hiện.", "Required under FATCA, which Vietnam has agreed to implement.")}</p>
      <div className="mt-1.5"><Choice name="FATCA" columns={2} value={p.fatca_us_person ? "Y" : "N"} onChange={(v) => set("fatca_us_person", v === "Y")} items={[{ v: "N", label: tr("Không", "No") }, { v: "Y", label: tr("Có", "Yes") }]} /></div>

      <p className="mt-5 text-body-sm font-semibold">{tr("Bạn mở tài khoản cho chính mình sử dụng?", "Is this account for your own use?")}</p>
      <p className="text-caption text-fg-tertiary">{tr("Chọn “Không” nếu tiền trong tài khoản thực chất thuộc về hoặc do người khác điều khiển.", "Choose “No” if the money really belongs to, or is controlled by, someone else.")}</p>
      <div className="mt-1.5"><Choice name={tr("Chủ sở hữu hưởng lợi", "Beneficial owner")} columns={2} value={p.acting_for_self ? "Y" : "N"} onChange={(v) => set("acting_for_self", v === "Y")} items={[{ v: "Y", label: tr("Có, của tôi", "Yes, mine") }, { v: "N", label: tr("Không", "No") }]} /></div>

      {review && <Alert tone="info" className="mt-5" title={tr("Hồ sơ sẽ được nhân viên xem xét", "A member of our team will review this")}>{p.fatca_us_person ? tr("Nhân viên sẽ liên hệ để bổ sung mẫu W-9 của Sở Thuế vụ Hoa Kỳ.", "We'll contact you to complete an IRS W-9 form.") : tr("Nhân viên sẽ liên hệ để xác minh người hưởng lợi thực sự của tài khoản.", "We'll contact you to verify who really owns the account.")}</Alert>}
    </Screen>
  );
}

/* ================= eKYC-05c · Chọn số tài khoản ================= */
export function AccountNumber({ go }: ScreenProps) {
  const { tr } = useLang();
  const ek = useEkyc();
  const [opts, setOpts] = useState<AccountOptions | null>(null);
  const [pick, setPick] = useState<string | null>(ek?.accountNo.current ?? null);
  const [q, setQ] = useState("");
  const [checked, setChecked] = useState<AccountOption | null>(null);
  useEffect(() => { void ek?.accountOptions().then(setOpts); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const phone = opts?.phone ?? { account_no: "0901000001", available: true, tier: "PHONE" as const, valid: true, error: null, reasons: [], fee_vnd: 0 };
  const check = async () => { const r = await ek?.accountOptions(q); setChecked(r?.query ?? null); };
  const tierLabel = (o: AccountOption) => o.tier === "PHONE" ? tr("Theo số điện thoại · miễn phí", "Your phone number · free") : o.tier === "VIP" ? tr(`Số đẹp · phí ${vnd(o.fee_vnd || VANITY_FEE_VND)}`, `Premium number · fee ${vnd(o.fee_vnd || VANITY_FEE_VND)}`) : tr("Số thường · miễn phí", "Standard · free");
  const items = [
    { v: "__AUTO__", label: tr("Ngân hàng cấp ngẫu nhiên", "Assign one for me"), desc: tr("Miễn phí · nhanh nhất", "Free · quickest") },
    ...(phone.available ? [{ v: phone.account_no, label: groupNo(phone.account_no), desc: tierLabel(phone) }] : []),
    ...(opts?.suggestions ?? []).slice(0, 2).map((o) => ({ v: o.account_no, label: groupNo(o.account_no), desc: tierLabel(o) })),
    ...(checked?.available && checked.account_no !== phone.account_no ? [{ v: checked.account_no, label: groupNo(checked.account_no), desc: tierLabel(checked) }] : []),
  ];
  const chosen = pick ?? "__AUTO__";
  return (
    <Screen title={tr("Số tài khoản", "Account number")} step={2} onBack={() => go("kycProfile")}
      footer={<Button size="lg" block loading={ek?.busy} onClick={() => { if (ek) ek.accountNo.current = chosen === "__AUTO__" ? null : chosen; go("liveness"); }}>{tr("Giữ số và tiếp tục", "Hold number and continue")}</Button>}>
      <PageTitle title={tr("Chọn số tài khoản", "Choose your account number")} desc={tr("Số được giữ 30 phút. Nếu hồ sơ cần nhân viên xem xét, số được giữ đến khi có kết quả.", "We hold it for 30 minutes – or until a decision if your application needs a manual review.")} />
      <Choice name={tr("Số tài khoản", "Account number")} value={chosen} onChange={setPick} items={items} />
      <div className="mt-5">
        <label htmlFor="acct-q" className="text-body-sm font-semibold">{tr("Hoặc tự chọn số (9–12 chữ số)", "Or pick your own (9–12 digits)")}</label>
        <div className="mt-1.5 flex gap-2">
          <input id="acct-q" value={q} onChange={(e) => { setQ(e.target.value.replace(/\D/g, "").slice(0, 12)); setChecked(null); }} inputMode="numeric" placeholder="1903 6868 8888"
            className="h-11 min-w-0 flex-1 rounded-md border border-line-strong bg-bg-surface px-3 text-body tabular outline-none focus:border-action focus:ring-4 focus:ring-focus" />
          <Button variant="secondary" icon={<Search className="size-4" />} disabled={q.length < 9} onClick={check}>{tr("Kiểm tra", "Check")}</Button>
        </div>
        <p className="mt-1.5 min-h-5 text-caption" aria-live="polite">
          {checked && (checked.error ? <span className="text-danger">{checked.error}</span>
            : checked.available ? <span className="text-success">{tr("Số còn trống – đã thêm vào danh sách ở trên", "Available – added to the list above")}</span>
            : <span className="text-danger">{tr("Số này đã có người dùng hoặc đang được giữ", "That number is taken or on hold")}</span>)}
        </p>
      </div>
      <p className="mt-2 flex gap-2 text-caption text-fg-tertiary"><Hash className="size-4 shrink-0" />{tr("Phí số đẹp chỉ thu khi tài khoản có số dư lần đầu. Không đổi được số sau khi mở.", "Premium-number fees are only charged once the account has money in it. The number can't be changed later.")}</p>
    </Screen>
  );
}

/* ================= eKYC-07a · Đang mở tài khoản (eventual consistency) ================= */
export function AccountOpening({ go }: ScreenProps) {
  const { tr } = useLang();
  const ek = useEkyc();
  const [elapsed, setElapsed] = useState(0);
  const [gaveUp, setGaveUp] = useState(false);
  // Hỏi lại mỗi 3 giây, tối đa 60 giây (C19 §6 – NFR p95 ≤ 5 giây, p99 ≤ 30 giây)
  useEffect(() => {
    if (gaveUp) return;
    const t = setInterval(async () => {
      setElapsed((e) => e + 3);
      const k = await ek?.refreshResult();
      if (k && k !== "accountOpening") go(k);
    }, 3000);
    return () => clearInterval(t);
  }, [gaveUp, ek, go]);
  useEffect(() => { if (elapsed >= 60) setGaveUp(true); }, [elapsed]);
  const steps = [
    { t: tr("Hồ sơ đã được duyệt", "Application approved"), s: "done" },
    { t: tr("Tạo hồ sơ khách hàng và tài khoản", "Creating your profile and account"), s: "doing" },
    { t: tr("Gửi số tài khoản qua SMS", "Texting you the account number"), s: "todo" },
  ];
  return (
    <Screen title={tr("Kết quả", "Result")} footer={gaveUp
      ? <Button size="lg" block onClick={() => go("openingDelayed")}>{tr("Đã hiểu, báo tôi qua SMS", "OK, text me when it's ready")}</Button>
      : <p className="text-center text-caption text-fg-tertiary tabular" aria-live="polite">{tr(`Tự cập nhật · ${elapsed} giây`, `Updating automatically · ${elapsed}s`)}</p>}>
      <StatusMark tone="success" icon={<Hourglass className="size-9" />} />
      <h2 className="mt-4 text-center text-[22px] font-bold">{tr("Đang mở tài khoản", "Opening your account")}</h2>
      <p className="mt-1 text-center text-body-sm text-fg-secondary">{tr("Hồ sơ của bạn đã được duyệt. Hệ thống lõi đang tạo tài khoản, thường chỉ vài giây.", "You're approved. Our core banking system is creating your account – usually a few seconds.")}</p>
      <Section className="mt-6 p-4">
        <ol className="flex flex-col gap-4">
          {steps.map((x) => (
            <li key={x.t} className="flex items-center gap-3">
              <span className={cx("grid size-7 shrink-0 place-items-center rounded-full", x.s === "done" ? "bg-success-subtle text-success" : x.s === "doing" ? "bg-action-subtle text-action-subtle-fg" : "bg-bg-sunken text-fg-tertiary")}>
                {x.s === "done" ? <Check className="size-4" /> : x.s === "doing" ? <RefreshCw className="size-4 animate-spin" /> : <MessageSquareText className="size-4" />}
              </span>
              <span className={cx("text-body-sm", x.s === "todo" ? "text-fg-tertiary" : "font-medium")}>{x.t}</span>
            </li>
          ))}
        </ol>
      </Section>
      {gaveUp && <Alert tone="info" className="mt-4" title={tr("Lâu hơn bình thường một chút", "Taking a little longer than usual")}>{tr("Bạn không cần làm lại. Chúng tôi sẽ nhắn tin ngay khi tài khoản sẵn sàng.", "No need to start again. We'll text you as soon as it's ready.")}</Alert>}
      <Receipt><Row label={tr("Mã hồ sơ", "Reference")} value={ek?.result?.session_id ?? "EKS-2612-4102"} strong /></Receipt>
    </Screen>
  );
}

/* ================= eKYC-07b · Đã duyệt, CBS lỗi kéo dài ================= */
export function OpeningDelayed({ go }: ScreenProps) {
  const { tr } = useLang();
  const ek = useEkyc();
  return (
    <Screen title={tr("Kết quả", "Result")} footer={<>
      <Button size="lg" block icon={<RefreshCw className="size-5" />} loading={ek?.busy} onClick={() => ek?.refreshResult().then((k) => k && k !== "openingDelayed" && go(k))}>{tr("Kiểm tra lại", "Check again")}</Button>
      <Button variant="ghost" block icon={<Headphones className="size-5" />}>{tr("Gọi 1900 6868", "Call 1900 6868")}</Button></>}>
      <StatusMark tone="warning" icon={<ServerCrash className="size-9" />} />
      <h2 className="mt-4 text-center text-[22px] font-bold">{tr("Hồ sơ đã duyệt, tài khoản đang được hoàn tất", "Approved – we're finishing your account")}</h2>
      <p className="mt-1 text-center text-body-sm text-fg-secondary">{tr("Hệ thống lõi đang chậm. Bạn không cần làm lại hồ sơ.", "Our core system is slow right now. You don't need to apply again.")}</p>
      <Section title={tr("Điều gì xảy ra tiếp theo", "What happens next")} className="mt-6">
        <ul className="flex flex-col gap-3 p-4 pt-3 text-body-sm text-fg-secondary">
          <li className="flex gap-2"><MessageSquareText className="mt-0.5 size-4 shrink-0" />{tr("Bạn nhận SMS có số tài khoản ngay khi mở xong, thường trong 2 giờ làm việc.", "We'll text your account number as soon as it's done, usually within 2 working hours.")}</li>
          <li className="flex gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0" />{tr("Bộ phận vận hành đã được báo và đang theo dõi hồ sơ của bạn.", "Our operations team has been alerted and is on it.")}</li>
        </ul>
      </Section>
      <Receipt><Row label={tr("Mã hồ sơ", "Reference")} value={ek?.result?.session_id ?? "EKS-2612-4103"} strong /></Receipt>
    </Screen>
  );
}

/* ================= eKYC-15 · Tạo tên đăng nhập ================= */
export function SetupLogin({ go }: ScreenProps) {
  const { tr } = useLang();
  const ek = useEkyc();
  const [u, setU] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [show, setShow] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ctx = { dob: ek?.persona.ocr.dob ?? "1992-03-15", phone: ek?.persona.phone ?? "0901000001" };
  const issues = credentialIssues(u, pw, ctx);
  const rules = [
    { ok: !issues.includes("USERNAME_FORMAT") && u.length > 0, label: tr("Tên đăng nhập 6–20 ký tự, bắt đầu bằng chữ, chỉ gồm a–z, 0–9, dấu chấm, gạch dưới", "Username: 6–20 characters, starts with a letter; a–z, 0–9, dot, underscore") },
    { ok: pw.length >= 8 && /[a-zA-Z]/.test(pw) && /\d/.test(pw), label: tr("Mật khẩu ít nhất 8 ký tự, có cả chữ và số", "Password: 8+ characters with letters and numbers") },
    { ok: pw.length > 0 && !issues.includes("PASSWORD_PERSONAL"), label: tr("Không chứa tên đăng nhập, năm sinh, ngày sinh hay số điện thoại", "Doesn't contain your username, birth date or phone number") },
    { ok: pw.length > 0 && pw === pw2, label: tr("Nhập lại khớp", "Passwords match") },
  ];
  const ok = rules.every((r) => r.ok);
  const submit = async () => {
    if (!ek) return go("smartOtp");
    setErr(null);
    const r = await ek.setupLogin(u.trim().toLowerCase(), pw);
    if (r.ok) go("smartOtp");
    else setErr(r.message ?? tr("Tên đăng nhập hoặc mật khẩu chưa đạt yêu cầu", "Username or password doesn't meet the rules"));
  };
  return (
    <Screen title={tr("Ngân hàng số", "Digital banking")} onBack={() => go("approved")}
      footer={<Button size="lg" block disabled={!ok} loading={ek?.busy} onClick={submit}>{tr("Tạo tài khoản đăng nhập", "Create login")}</Button>}>
      <PageTitle title={tr("Tạo tên đăng nhập", "Create your login")} desc={tr("Dùng để đăng nhập ứng dụng Aegis trên điện thoại này.", "You'll use it to sign in to Aegis on this phone.")} />
      <div className="flex flex-col gap-4">
        <TextField id="username" label={tr("Tên đăng nhập", "Username")} autoComplete="username" autoCapitalize="none" value={u} onChange={(e) => setU(e.target.value)} />
        <div className="relative">
          <TextField id="password" label={tr("Mật khẩu", "Password")} type={show ? "text" : "password"} autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
          <button onClick={() => setShow(!show)} aria-label={show ? tr("Ẩn mật khẩu", "Hide password") : tr("Hiện mật khẩu", "Show password")} aria-pressed={show} className="absolute right-1 top-[30px] grid size-10 place-items-center rounded-md text-fg-tertiary">
            {show ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
          </button>
        </div>
        <TextField id="password2" label={tr("Nhập lại mật khẩu", "Confirm password")} type={show ? "text" : "password"} autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
      </div>
      <RuleList items={rules} />
      {err && <Alert tone="danger" className="mt-4">{err}</Alert>}
    </Screen>
  );
}

/* ================= eKYC-16 · Kích hoạt Smart OTP ================= */
export function SmartOtp({ go }: ScreenProps) {
  const { tr } = useLang();
  const ek = useEkyc();
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const issues = pinIssues(pin, { dob: ek?.persona.ocr.dob ?? "1992-03-15", phone: ek?.persona.phone ?? "0901000001" });
  const rules = [
    { ok: /^\d{6}$/.test(pin), label: tr("Đúng 6 chữ số", "Exactly 6 digits") },
    { ok: /^\d{6}$/.test(pin) && !issues.includes("PIN_REPEAT") && !issues.includes("PIN_SEQUENCE"), label: tr("Không lặp (111111) hay liên tiếp (123456)", "Not repeated (111111) or sequential (123456)") },
    { ok: /^\d{6}$/.test(pin) && !issues.includes("PIN_PERSONAL"), label: tr("Không trùng ngày sinh hay đuôi số điện thoại", "Not your birth date or the end of your phone number") },
    { ok: pin.length === 6 && pin === pin2, label: tr("Nhập lại khớp", "PINs match") },
  ];
  const submit = async () => {
    if (!ek) return setDone("iPhone 13");
    setErr(null);
    const r = await ek.activateSmartOtp(pin);
    if (r.ok) setDone(r.device ?? ""); else setErr(r.message ?? tr("Mã PIN chưa đạt yêu cầu", "PIN doesn't meet the rules"));
  };
  const pinInput = (id: string, label: string, v: string, set: (s: string) => void) => (
    <div>
      <label htmlFor={id} className="text-body-sm font-medium">{label}</label>
      <input id={id} type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={v} onChange={(e) => set(e.target.value.replace(/\D/g, "").slice(0, 6))}
        className="mt-1.5 h-12 w-full rounded-[14px] border border-line-strong bg-bg-surface text-center text-[22px] tracking-[0.6em] outline-none focus:border-action focus:ring-4 focus:ring-focus" />
    </div>
  );
  if (done !== null)
    return (
      <Screen title={tr("Smart OTP", "Smart OTP")} footer={<Button size="lg" block onClick={() => go("cardHome")} iconRight={<ArrowRight className="size-5" />}>{tr("Vào trang chủ", "Go to home")}</Button>}>
        <StatusMark tone="success" icon={<CheckCircle2 className="size-9" />} />
        <h2 className="mt-4 text-center text-[22px] font-bold">{tr("Đã kích hoạt Smart OTP", "Smart OTP is on")}</h2>
        <p className="mt-1 text-center text-body-sm text-fg-secondary">{tr("Từ giờ bạn xác nhận giao dịch bằng mã PIN trên điện thoại này.", "You'll now approve payments with your PIN on this phone.")}</p>
        <Receipt>
          <Row label={tr("Thiết bị đã đăng ký", "Registered device")} value={done || "—"} strong />
          <Row label={tr("Số thiết bị tối đa", "Device limit")} value={tr("1 thiết bị", "1 device")} />
        </Receipt>
        <p className="mt-4 flex gap-2 text-caption text-fg-tertiary"><Smartphone className="size-4 shrink-0" />{tr("Kích hoạt trên máy khác sẽ tự gỡ máy này và gửi SMS báo cho bạn.", "Turning it on elsewhere removes this phone and texts you.")}</p>
      </Screen>
    );
  return (
    <Screen title={tr("Smart OTP", "Smart OTP")} onBack={() => go("approved")}
      footer={<Button size="lg" block disabled={!rules.every((r) => r.ok)} loading={ek?.busy} onClick={submit}>{tr("Kích hoạt", "Turn on")}</Button>}>
      <PageTitle title={tr("Kích hoạt Smart OTP", "Turn on Smart OTP")} desc={tr("Mã xác thực giao dịch tạo ngay trên máy, không cần chờ SMS. Gắn với đúng điện thoại này.", "Payment codes generated on this phone – no waiting for texts. Tied to this phone only.")} />
      <div className="flex flex-col gap-4">
        {pinInput("pin", tr("Mã PIN Smart OTP (6 số)", "Smart OTP PIN (6 digits)"), pin, setPin)}
        {pinInput("pin2", tr("Nhập lại mã PIN", "Confirm PIN"), pin2, setPin2)}
      </div>
      <RuleList items={rules} />
      {err && <Alert tone="danger" className="mt-4">{err}</Alert>}
      <p className="mt-4 flex gap-2 text-caption text-fg-tertiary"><Fingerprint className="size-4 shrink-0" />{tr("Giao dịch lớn vẫn cần xác thực khuôn mặt theo quy định của Ngân hàng Nhà nước.", "Large payments still need a face check under State Bank rules.")}</p>
    </Screen>
  );
}

/* ================= eKYC-12b · Khách hàng hiện hữu (đã có CIF) ================= */
export function ExistingCif({ go }: ScreenProps) {
  const { tr } = useLang();
  const ek = useEkyc();
  const cif = ek?.doc?.cif;
  return (
    <Screen title={tr("Mở tài khoản", "Open an account")} step={1} footer={<Button size="lg" block onClick={() => go("nfc")}>{tr("Tiếp tục", "Continue")}</Button>}>
      <StatusMark tone="success" icon={<UserRoundCheck className="size-9" />} />
      <h2 className="mt-4 text-center text-[22px] font-bold">{tr("Chào mừng bạn quay lại", "Welcome back")}</h2>
      <p className="mt-1 text-center text-body-sm text-fg-secondary">
        {cif?.has_loan === false ? tr(`Bạn đã là khách hàng Aegis từ năm ${cif?.since_year ?? 2022}.`, `You've been an Aegis customer since ${cif?.since_year ?? 2022}.`)
          : tr(`Bạn đã là khách hàng Aegis (khoản vay) từ năm ${cif?.since_year ?? 2024}, nhưng chưa có tài khoản thanh toán.`, `You've been an Aegis loan customer since ${cif?.since_year ?? 2024}, but don't have a current account yet.`)}
      </p>
      <Section className="mt-6">
        <ul className="flex flex-col gap-3 p-4 text-body-sm text-fg-secondary">
          <li className="flex gap-2"><Link2 className="mt-0.5 size-4 shrink-0 text-action-subtle-fg" />{tr("Tài khoản mới được gắn vào hồ sơ khách hàng bạn đã có, không tạo hồ sơ mới.", "The new account joins your existing customer profile – no duplicate profile.")}</li>
          <li className="flex gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-action-subtle-fg" />{tr("Bạn vẫn cần quét chip và xác thực khuôn mặt để chắc chắn đúng là bạn.", "You still need to scan the chip and do a face check so we know it's you.")}</li>
          <li className="flex gap-2"><CircleAlert className="mt-0.5 size-4 shrink-0 text-action-subtle-fg" />{tr("Nếu thông tin cũ khác giấy tờ (ví dụ đã đổi tên), nhân viên sẽ cập nhật giúp bạn.", "If your old details differ from your ID (e.g. a name change), our team will update them.")}</li>
        </ul>
      </Section>
    </Screen>
  );
}

/* ================= eKYC-12d · Nối hồ sơ CMND cũ sang CCCD ================= */
export function CmndUpgrade({ go }: ScreenProps) {
  const { tr } = useLang();
  const ek = useEkyc();
  const old = ek?.cifUpgraded?.legacy_id_masked ?? "162•••678";
  const cccd = ek?.persona.ocr.id_number ? maskId(ek.persona.ocr.id_number) : "036 •••• 2121";
  return (
    <Screen title={tr("Mở tài khoản", "Open an account")} step={2} footer={<Button size="lg" block onClick={() => go("kycProfile")}>{tr("Tiếp tục", "Continue")}</Button>}>
      <StatusMark tone="success" icon={<Link2 className="size-9" />} />
      <h2 className="mt-4 text-center text-[22px] font-bold">{tr("Đã tìm thấy hồ sơ cũ của bạn", "We found your old profile")}</h2>
      <p className="mt-1 text-center text-body-sm text-fg-secondary">{tr("Chip CCCD có ghi số CMND cũ trùng với hồ sơ bạn từng mở tại Aegis. Chúng tôi sẽ cập nhật hồ sơ sang số CCCD mới.", "Your chip ID records the old ID number you used at Aegis before. We'll update your profile to the new number.")}</p>
      <Receipt>
        <Row label={tr("CMND cũ (9 số)", "Old ID (9 digits)")} value={old} />
        <Row label={tr("CCCD mới (12 số)", "New chip ID (12 digits)")} value={cccd} strong />
      </Receipt>
      <p className="mt-4 flex gap-2 text-caption text-fg-tertiary"><ShieldCheck className="size-4 shrink-0" />{tr("Chỉ nối khi chữ ký số trên chip hợp lệ, nên không thể bị giả mạo bằng ảnh chụp.", "We only link profiles when the chip's digital signature is valid, so a photo can't fake it.")}</p>
    </Screen>
  );
}

/* ================= eKYC-12c · Tài khoản ngủ đông ================= */
export function Dormant({ go }: ScreenProps) {
  const { tr } = useLang();
  return (
    <Screen title={tr("Mở tài khoản", "Open an account")} footer={<><Button size="lg" block onClick={() => go("intro")}>{tr("Kích hoạt lại tài khoản", "Reactivate my account")}</Button><Button variant="ghost" block icon={<Headphones className="size-5" />}>{tr("Gọi 1900 6868", "Call 1900 6868")}</Button></>}>
      <StatusMark tone="warning" icon={<PauseCircle className="size-9" />} />
      <h2 className="mt-4 text-center text-[22px] font-bold">{tr("Bạn đã có tài khoản đang tạm ngừng", "You have an inactive account")}</h2>
      <p className="mt-1 text-center text-body-sm text-fg-secondary">{tr("Tài khoản thanh toán của bạn tạm ngừng vì không có giao dịch trong thời gian dài. Kích hoạt lại sẽ nhanh hơn mở mới và giữ nguyên số tài khoản.", "Your current account was paused after a long time without activity. Reactivating is quicker than opening a new one and keeps the same number.")}</p>
      <Section title={tr("Cách kích hoạt lại", "How to reactivate")} className="mt-6">
        <ul className="flex flex-col gap-3 p-4 pt-3 text-body-sm text-fg-secondary">
          <li className="flex gap-2"><ScanFace className="mt-0.5 size-4 shrink-0" />{tr("Trên ứng dụng: đăng nhập, xác thực khuôn mặt (khoảng 2 phút)", "In the app: sign in and do a face check (about 2 minutes)")}</li>
          <li className="flex gap-2"><Building2 className="mt-0.5 size-4 shrink-0" />{tr("Tại quầy: mang theo CCCD bản gốc", "At a branch: bring your original ID")}</li>
        </ul>
      </Section>
    </Screen>
  );
}

/* ================= eKYC-13b · Giấy tờ đã báo mất / thu hồi ================= */
export function DocRevoked({ go }: ScreenProps) {
  const { tr } = useLang();
  return (
    <Screen title={tr("Giấy tờ không hợp lệ", "Document not valid")} footer={<><Button size="lg" block onClick={() => go("docType")}>{tr("Dùng giấy tờ khác", "Use another document")}</Button><Button variant="ghost" block icon={<Headphones className="size-5" />}>{tr("Gọi 1900 6868", "Call 1900 6868")}</Button></>}>
      <Alert tone="danger" title={tr("Không thể dùng giấy tờ này", "This document can't be used")}>{tr("Theo Cơ sở dữ liệu quốc gia về dân cư, giấy tờ này đã được thông báo mất hoặc không còn hiệu lực.", "The national population database lists this document as reported lost or no longer valid.")}</Alert>
      <Section title={tr("Bạn có thể", "What you can do")} className="mt-4">
        <ul className="flex flex-col gap-3 p-4 pt-3 text-body-sm text-fg-secondary">
          <li className="flex gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0" />{tr("Nếu đã tìm lại giấy tờ: đến Công an cấp xã nơi cư trú để khôi phục trạng thái, rồi thử lại.", "Found it again? Ask your local police office to restore it, then try again.")}</li>
          <li className="flex gap-2"><Smartphone className="mt-0.5 size-4 shrink-0" />{tr("Kiểm tra trạng thái giấy tờ trên ứng dụng VNeID.", "Check your document's status in the VNeID app.")}</li>
          <li className="flex gap-2"><Building2 className="mt-0.5 size-4 shrink-0" />{tr("Đã được cấp giấy tờ mới: dùng giấy tờ mới để mở tài khoản.", "Got a replacement? Use the new one to apply.")}</li>
        </ul>
      </Section>
      <p className="mt-4 flex gap-2 text-caption text-fg-tertiary"><Lock className="size-4 shrink-0" />{tr("Ảnh giấy tờ của lần thử này không được dùng để mở tài khoản.", "Photos from this attempt won't be used to open an account.")}</p>
    </Screen>
  );
}

/* ================= eKYC-10b · Đang làm trên thiết bị khác ================= */
export function ActiveElsewhere({ go }: ScreenProps) {
  const { tr } = useLang();
  return (
    <Screen title={tr("Mở tài khoản", "Open an account")} footer={<><Button size="lg" block onClick={() => go("intro")}>{tr("Đã hiểu", "Got it")}</Button><Button variant="ghost" block icon={<Headphones className="size-5" />}>{tr("Không phải tôi – gọi 1900 6868", "Not me – call 1900 6868")}</Button></>}>
      <StatusMark tone="warning" icon={<Smartphone className="size-9" />} />
      <h2 className="mt-4 text-center text-[22px] font-bold">{tr("Giấy tờ đang được dùng trên máy khác", "This ID is in use on another phone")}</h2>
      <p className="mt-1 text-center text-body-sm text-fg-secondary">{tr("Một hồ sơ khác với cùng giấy tờ đang được làm trên thiết bị khác. Để bảo vệ bạn, mỗi lúc chỉ làm một hồ sơ.", "Another application with this ID is in progress on a different device. To protect you, only one can run at a time.")}</p>
      <Section className="mt-6">
        <ul className="flex flex-col gap-3 p-4 text-body-sm text-fg-secondary">
          <li className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0" />{tr("Nếu là bạn: tiếp tục trên máy kia, hoặc đợi 30 phút rồi làm lại trên máy này.", "If it's you: carry on on the other phone, or wait 30 minutes and start again here.")}</li>
          <li className="flex gap-2"><X className="mt-0.5 size-4 shrink-0" />{tr("Nếu không phải bạn: gọi ngay 1900 6868, giấy tờ của bạn có thể đang bị người khác sử dụng.", "If it isn't you: call 1900 6868 now – someone may be using your ID.")}</li>
        </ul>
      </Section>
    </Screen>
  );
}

/* ================= eKYC-03D · Chưa cấp quyền camera ================= */
export function CameraDenied({ go }: ScreenProps) {
  const { tr } = useLang();
  const ios = typeof navigator !== "undefined" && /iPhone|iPad/.test(navigator.userAgent);
  const [os, setOs] = useState<"ios" | "android">(ios ? "ios" : "android");
  const steps = os === "ios"
    ? [tr("Mở Cài đặt › Aegis (hoặc Safari nếu dùng web)", "Open Settings › Aegis (or Safari on the web)"), tr("Bật Camera", "Turn on Camera"), tr("Quay lại ứng dụng và bấm Thử lại", "Come back and tap Try again")]
    : [tr("Mở Cài đặt › Ứng dụng › Aegis › Quyền", "Open Settings › Apps › Aegis › Permissions"), tr("Chọn Camera › Chỉ cho phép khi dùng ứng dụng", "Camera › Allow only while using the app"), tr("Quay lại ứng dụng và bấm Thử lại", "Come back and tap Try again")];
  return (
    <Screen title={tr("Quyền camera", "Camera access")} step={1} onBack={() => go("docType")} footer={<><Button size="lg" block icon={<RefreshCw className="size-5" />} onClick={() => go("captureFront")}>{tr("Thử lại", "Try again")}</Button><Button variant="ghost" block icon={<Settings className="size-5" />}>{tr("Mở Cài đặt", "Open Settings")}</Button></>}>
      <PageTitle title={tr("Cho phép dùng camera", "Allow camera access")} desc={tr("Cần camera để chụp giấy tờ và xác thực khuôn mặt. Ảnh chỉ dùng cho hồ sơ mở tài khoản.", "We need the camera to photograph your ID and check your face. Photos are only used for this application.")} />
      <Choice name={tr("Hệ điều hành", "Phone type")} columns={2} value={os} onChange={setOs} items={[{ v: "ios", label: "iPhone" }, { v: "android", label: "Android" }]} />
      <Section className="mt-4">
        <ol className="flex flex-col gap-3 p-4">
          {steps.map((s, i) => (
            <li key={s} className="flex items-start gap-3 text-body-sm"><span className="grid size-6 shrink-0 place-items-center rounded-full bg-action-subtle text-caption font-bold text-action-subtle-fg">{i + 1}</span>{s}</li>
          ))}
        </ol>
      </Section>
      <p className="mt-4 flex gap-2 text-caption text-fg-tertiary"><Camera className="size-4 shrink-0" />{tr("Không có camera? Bạn có thể mở tài khoản tại quầy giao dịch.", "No camera? You can open an account at a branch.")}</p>
    </Screen>
  );
}

/* ================= eKYC-03E · NFC đang tắt ================= */
export function NfcOff({ go }: ScreenProps) {
  const { tr } = useLang();
  return (
    <Screen title={tr("Quét chip", "Scan chip")} step={2} onBack={() => go("nfc")} footer={<Button size="lg" block icon={<RefreshCw className="size-5" />} onClick={() => go("nfc")}>{tr("Quét lại", "Scan again")}</Button>}>
      <PageTitle title={tr("Kiểm tra NFC", "Check NFC")} desc={tr("Phần lớn lỗi quét chip đến từ NFC đang tắt hoặc đặt sai vị trí.", "Most chip-scan problems come from NFC being off or the card in the wrong spot.")} />
      <Section className="flex flex-col gap-4 p-4">
        {[
          [<Nfc key="a" className="size-5" />, "Android", tr("Kéo thanh thông báo xuống › bật NFC. Hoặc Cài đặt › Kết nối › NFC.", "Swipe down › turn on NFC. Or Settings › Connections › NFC.")],
          [<Smartphone key="i" className="size-5" />, "iPhone", tr("NFC luôn bật trên iPhone 7 trở lên. Ăng-ten nằm ở mép trên mặt lưng.", "NFC is always on from iPhone 7. The antenna is at the top of the back.")],
          [<Sun key="o" className="size-5" />, tr("Ốp lưng", "Phone case"), tr("Tháo ốp dày hoặc ốp có kim loại, nam châm.", "Remove thick cases or cases with metal or magnets.")],
          [<Clock key="h" className="size-5" />, tr("Giữ yên", "Hold still"), tr("Áp thẻ sát lưng máy 3–5 giây, đừng nhấc lên giữa chừng.", "Hold the card flat against the phone for 3–5 seconds without lifting it.")],
        ].map(([ic, t, d]) => (
          <div key={String(t)} className="flex items-start gap-3"><IconTile size={40}>{ic}</IconTile><div><p className="text-body-sm font-semibold">{t}</p><p className="text-caption text-fg-tertiary">{d}</p></div></div>
        ))}
      </Section>
    </Screen>
  );
}

/* ================= eKYC-06c · Bị gián đoạn ================= */
export function Interrupted({ go }: ScreenProps) {
  const { tr } = useLang();
  return (
    <Screen title={tr("Xác thực khuôn mặt", "Face verification")} step={3} footer={<Button size="lg" block onClick={() => go("liveness")}>{tr("Làm lại", "Start again")}</Button>}>
      <StatusMark tone="warning" icon={<PauseCircle className="size-9" />} />
      <h2 className="mt-4 text-center text-[22px] font-bold">{tr("Bước xác thực bị gián đoạn", "Face check was interrupted")}</h2>
      <p className="mt-1 text-center text-body-sm text-fg-secondary">{tr("Ứng dụng bị chuyển xuống nền (cuộc gọi đến hoặc mở ứng dụng khác). Để an toàn, cần làm lại từ đầu bước này.", "The app went into the background (a call or another app). For your security, this step starts again.")}</p>
      <Alert tone="info" className="mt-6" title={tr("Không tính vào số lần thử", "This doesn't count as a try")}>{tr("Các bước trước đã được lưu. Bạn chỉ làm lại phần khuôn mặt.", "Your earlier steps are saved. You only redo the face check.")}</Alert>
    </Screen>
  );
}

/* ================= eKYC-06d · Không nhận diện được khuôn mặt ================= */
export function LivenessRetry({ go }: ScreenProps) {
  const { tr } = useLang();
  const ek = useEkyc();
  // Mở thẳng màn (UI Kit) thì chưa có lượt nào – hiển thị ví dụ lần 1/3
  const l = ek?.liveness && ek.liveness.attempts > 0 ? ek.liveness : { attempts: 1, remaining: 2, locked_until: null, last: "OCCLUDED", counted: true };
  const locked = !!l.locked_until && l.locked_until > Date.now();
  const tip: Record<string, string> = {
    NO_FACE: tr("Đưa toàn bộ khuôn mặt vào khung, cầm máy ngang tầm mắt.", "Fit your whole face in the oval, phone at eye level."),
    OCCLUDED: tr("Bỏ kính, khẩu trang, mũ; vén tóc khỏi trán.", "Remove glasses, mask and hat; keep hair off your face."),
    TOO_DARK: tr("Đứng nơi đủ sáng, ánh sáng chiếu từ phía trước mặt.", "Find good light, coming from in front of you."),
    MULTIPLE_FACES: tr("Chỉ một người trong khung hình.", "Only one person in the frame."),
  };
  if (locked)
    return (
      <Screen title={tr("Xác thực khuôn mặt", "Face verification")} footer={<><Button size="lg" block icon={<Building2 className="size-5" />}>{tr("Tìm chi nhánh gần nhất", "Find a branch")}</Button><Button variant="ghost" block onClick={() => go("intro")}>{tr("Về trang chủ", "Back to home")}</Button></>}>
        <StatusMark tone="danger" icon={<Ban className="size-9" />} />
        <h2 className="mt-4 text-center text-[22px] font-bold">{tr("Tạm khoá xác thực khuôn mặt", "Face check paused")}</h2>
        <p className="mt-1 text-center text-body-sm text-fg-secondary">{tr("Chưa nhận diện được khuôn mặt sau 3 lần. Bạn có thể thử lại sau 24 giờ hoặc mở tài khoản tại quầy.", "We couldn't recognise your face after 3 tries. Try again in 24 hours or visit a branch.")}</p>
        <Receipt><Row label={tr("Thử lại từ", "Try again from")} value={new Date(l.locked_until!).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })} strong /></Receipt>
      </Screen>
    );
  return (
    <Screen title={tr("Xác thực khuôn mặt", "Face verification")} step={3} footer={<Button size="lg" block onClick={() => go("liveness")}>{tr(`Thử lại (còn ${l.remaining} lần)`, `Try again (${l.remaining} left)`)}</Button>}>
      <Alert tone="warning" title={tr(`Chưa nhận diện được khuôn mặt · lần ${l.attempts}/3`, `We couldn't see your face · try ${l.attempts} of 3`)}>{tip[l.last ?? "NO_FACE"] ?? tip.NO_FACE}</Alert>
      <Section title={tr("Mẹo để thành công", "Tips")} className="mt-4">
        <ul className="flex flex-col gap-3 p-4 pt-3 text-body-sm text-fg-secondary">
          {Object.entries(tip).filter(([k]) => k !== l.last).slice(0, 3).map(([k, v]) => <li key={k} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0" />{v}</li>)}
        </ul>
      </Section>
      <p className="mt-4 text-caption text-fg-tertiary">{tr("Sau 3 lần không thành công, bước này tạm khoá 24 giờ để bảo vệ tài khoản của bạn.", "After 3 unsuccessful tries this step pauses for 24 hours to protect you.")}</p>
    </Screen>
  );
}

/* ================= eKYC-10c · Phiên đã hết hạn ================= */
export function SessionExpired({ go }: ScreenProps) {
  const { tr } = useLang();
  return (
    <Screen title={tr("Mở tài khoản", "Open an account")} footer={<Button size="lg" block onClick={() => go("intro")}>{tr("Bắt đầu lại", "Start again")}</Button>}>
      <StatusMark tone="warning" icon={<Clock className="size-9" />} />
      <h2 className="mt-4 text-center text-[22px] font-bold">{tr("Hồ sơ đã hết hạn", "Your application expired")}</h2>
      <p className="mt-1 text-center text-body-sm text-fg-secondary">{tr("Hồ sơ không có thao tác trong 7 ngày nên đã được huỷ. Ảnh giấy tờ và dữ liệu chip đã được xoá.", "There was no activity for 7 days, so it was cancelled. Your ID photos and chip data have been deleted.")}</p>
      <p className="mt-6 flex gap-2 text-caption text-fg-tertiary"><ShieldCheck className="size-4 shrink-0" />{tr("Làm lại mất khoảng 3 phút.", "Starting again takes about 3 minutes.")}</p>
    </Screen>
  );
}

/* ================= eKYC-00b · Thiết bị không được hỗ trợ ================= */
export function DeviceBlocked({ go }: ScreenProps) {
  const { tr } = useLang();
  return (
    <Screen title="Aegis Bank" footer={<><Button size="lg" block icon={<Building2 className="size-5" />}>{tr("Tìm chi nhánh gần nhất", "Find a branch")}</Button><Button variant="ghost" block onClick={() => go("intro")}>{tr("Về trang chủ", "Back to home")}</Button></>}>
      <StatusMark tone="danger" icon={<ShieldCheck className="size-9" />} />
      <h2 className="mt-4 text-center text-[22px] font-bold">{tr("Thiết bị chưa được hỗ trợ", "This device isn't supported")}</h2>
      <p className="mt-1 text-center text-body-sm text-fg-secondary">{tr("Thiết bị này chưa đáp ứng yêu cầu an toàn để mở tài khoản trực tuyến.", "This device doesn't meet our security requirements for opening an account online.")}</p>
      <Section title={tr("Bạn có thể", "What you can do")} className="mt-6">
        <ul className="flex flex-col gap-3 p-4 pt-3 text-body-sm text-fg-secondary">
          <li className="flex gap-2"><Smartphone className="mt-0.5 size-4 shrink-0" />{tr("Dùng điện thoại khác, cài ứng dụng Aegis từ App Store hoặc Google Play", "Use another phone with Aegis from the App Store or Google Play")}</li>
          <li className="flex gap-2"><KeyRound className="mt-0.5 size-4 shrink-0" />{tr("Cập nhật hệ điều hành lên bản mới nhất", "Update to the latest operating system")}</li>
          <li className="flex gap-2"><Building2 className="mt-0.5 size-4 shrink-0" />{tr("Mở tài khoản tại quầy giao dịch", "Open an account at a branch")}</li>
        </ul>
      </Section>
    </Screen>
  );
}
