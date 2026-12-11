/* Aegis Mở tài khoản – màn vận hành Core Banking (C19). Cùng bộ khung OpsShell với Đối soát và Hạn mức.
   Có ekyc-service: đọc /api/ops/*; không có: dữ liệu mẫu hư cấu, tên luôn che. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Clock, Hourglass, Landmark, MapPin, RefreshCw, RotateCcw, ServerCrash, Timer } from "lucide-react";
import { LangProvider, useLang } from "../i18n";
import { GhostButton, GradientButton, OpsShell, Panel, Pill, RuleTag, SearchBox, StatCard, Table } from "./kit";
import { api, backendAvailable } from "../ekyc/api";
import { mapAddress, type AddressMapping } from "../../server/src/shared";

const ME = "Lê Quang Huy";
const STAFF = { "x-staff-id": "u-huy" };
type View = "pending" | "addresses";

type Opening = { id: string; decision: string; name_masked: string; account_status: "OPENING" | "FAILED"; attempts: number; next_retry_at: number | null; error: string | null; decided_at: number; minutes: number; stuck: boolean; alerted: boolean };
type Review = { id: string; name_masked: string; account_no: string; opened_at: number; address: AddressMapping };

const t0 = Date.now();
const DEMO_OPENINGS: Opening[] = [
  { id: "EKS-2612-0061", decision: "STP_APPROVED", name_masked: "L** T** N*** H**", account_status: "FAILED", attempts: 5, next_retry_at: null, error: "UNAVAILABLE", decided_at: t0 - 47 * 60_000, minutes: 47, stuck: true, alerted: true },
  { id: "EKS-2612-0064", decision: "APPROVED", name_masked: "Tr**** Q*** V***", account_status: "OPENING", attempts: 3, next_retry_at: t0 + 8 * 60_000, error: "TIMEOUT", decided_at: t0 - 18 * 60_000, minutes: 18, stuck: true, alerted: true },
  { id: "EKS-2612-0066", decision: "STP_APPROVED", name_masked: "Qu*** Th*** S**", account_status: "OPENING", attempts: 1, next_retry_at: t0 + 10_000, error: "TIMEOUT", decided_at: t0 - 60_000, minutes: 1, stuck: false, alerted: false },
];
const DEMO_REVIEWS: Review[] = [
  { id: "EKS-2612-0058", name_masked: "Ng***n V** H***", account_no: "190366880058", opened_at: t0 - 3 * 3_600_000, address: mapAddress("Xóm 3, Xã Nam Thanh, Huyện Nam Trực, Tỉnh Nam Định") },
  { id: "EKS-2612-0055", name_masked: "Ng***n Th* M*** Th*", account_no: "0901000001", opened_at: t0 - 5 * 3_600_000, address: mapAddress("Khóm Long Thạnh A, Phường Long Thạnh, Thị xã Tân Châu, Tỉnh An Giang") },
  { id: "EKS-2612-0051", name_masked: "Qu*** Th*** S**", account_no: "190366880051", opened_at: t0 - 26 * 3_600_000, address: mapAddress("8 Yersin, Phường Phú Cường, TP. Thủ Dầu Một, Tỉnh Bình Dương") },
  { id: "EKS-2612-0047", name_masked: "J*** M****** S****", account_no: "190366880047", opened_at: t0 - 30 * 3_600_000, address: mapAddress("221B Baker Street, London") },
];

function useLive() {
  const [live, setLive] = useState<boolean | null>(null);
  useEffect(() => { backendAvailable().then(setLive); }, []);
  return live;
}

function App() {
  const { tr } = useLang();
  const live = useLive();
  const [view, setView] = useState<View>("pending");
  const [period, setPeriod] = useState("today");
  const [rows, setRows] = useState<Opening[]>(DEMO_OPENINGS);
  const [reviews, setReviews] = useState<Review[]>(DEMO_REVIEWS);
  const load = useCallback(async () => {
    if (!live) return;
    setRows(await api<Opening[]>("GET", "/api/ops/account-openings", undefined, STAFF));
    setReviews(await api<Review[]>("GET", "/api/ops/address-reviews", undefined, STAFF));
  }, [live]);
  useEffect(() => { load().catch(() => {}); }, [load]);
  // Hàng chờ đổi theo job thử lại (10 giây) – tự làm mới mỗi 10 giây
  useEffect(() => { if (!live) return; const t = setInterval(() => load().catch(() => {}), 10_000); return () => clearInterval(t); }, [live, load]);

  const nav = [
    { id: "pending" as View, label: tr("Chờ Core Banking", "Waiting on CBS"), icon: Hourglass, count: rows.length || undefined },
    { id: "addresses" as View, label: tr("Địa chỉ sau sáp nhập", "Addresses after merger"), icon: MapPin, count: reviews.length || undefined },
  ];
  const failed = rows.filter((r) => r.account_status === "FAILED");
  return (
    <OpsShell module="account-opening" nav={nav} view={view} onView={setView} user={ME} role={tr("Trưởng nhóm vận hành", "Operations lead")}
      greeting={tr("Chào buổi sáng, Huy", "Good morning, Huy")}
      subtitle={live ? tr("Đang nối ekyc-service · dữ liệu thật của môi trường test.", "Connected to ekyc-service · live test data.") : tr("Hồ sơ đã duyệt KYC nhưng chưa có tài khoản, và dữ liệu gửi Core Banking cần đối chiếu.", "Approved applications still waiting on Core Banking, and data sent to CBS that needs checking.")}
      period={period} onPeriod={setPeriod} onExport={() => {}}
      alerts={[
        ...failed.map((r) => ({ title: tr(`${r.id}: mở tài khoản thất bại 5 lần, đã vào dead-letter`, `${r.id}: account opening failed 5 times, dead-lettered`), time: `${r.minutes}′`, tone: "error" as const })),
        { title: tr("Circuit breaker CBS về CLOSED", "CBS circuit breaker back to CLOSED"), time: "08:15", tone: "success" },
      ]}>
      {view === "pending" ? <Pending rows={rows} live={!!live} reload={load} setRows={setRows} /> : <Addresses rows={reviews} />}
    </OpsShell>
  );
}

/* ---------------- Chờ Core Banking ---------------- */
function Pending({ rows, live, reload, setRows }: { rows: Opening[]; live: boolean; reload: () => Promise<void>; setRows: (f: (r: Opening[]) => Opening[]) => void }) {
  const { tr } = useLang();
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [q, setQ] = useState("");
  const retrying = rows.filter((r) => r.account_status === "OPENING").length;
  const failed = rows.filter((r) => r.account_status === "FAILED").length;
  const stuck = rows.filter((r) => r.stuck).length;
  const shown = rows.filter((r) => !q || r.id.toLowerCase().includes(q.toLowerCase()));
  const retry = async (r: Opening) => {
    setMsg(null);
    if (!live) {
      setRows((xs) => xs.map((x) => (x.id === r.id ? { ...x, account_status: "OPENING", attempts: 0, next_retry_at: Date.now() + 10_000, error: null } : x)));
      setMsg({ tone: "success", text: tr(`${r.id} đã đưa lại vào hàng thử (dữ liệu mẫu)`, `${r.id} re-queued (sample data)`) });
      return;
    }
    try {
      const res = await api<{ account_status: string; account_no: string | null }>("POST", `/api/ops/account-openings/${r.id}/retry`, {}, STAFF);
      setMsg(res.account_status === "ACTIVE" ? { tone: "success", text: tr(`Đã mở tài khoản ${res.account_no}`, `Account ${res.account_no} opened`) } : { tone: "error", text: tr("CBS vẫn lỗi, hệ thống sẽ tự thử lại theo lịch", "CBS still failing; automatic retries continue") });
      await reload();
    } catch (e) { setMsg({ tone: "error", text: (e as Error).message }); }
  };
  const time = (ms: number | null) => (ms ? new Date(ms).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—");
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard featured icon={Timer} value="3,8 s" caption={tr("Mục tiêu ≤ 5 s · số liệu mẫu", "Target ≤ 5 s · sample figure")} label={tr("p95 duyệt → có tài khoản", "p95 approved → account")} delta={{ text: tr("Đạt", "Met"), good: true }} />
        <StatCard icon={RefreshCw} value={String(retrying)} caption={tr("Backoff 10s → 30′", "Backoff 10s → 30′")} label={tr("Đang thử lại", "Retrying")} />
        <StatCard icon={ServerCrash} value={String(failed)} caption={tr("Hết 5 lần thử", "5 attempts used")} label="Dead-letter" />
        <StatCard icon={AlertTriangle} value={String(stuck)} caption={tr("Đã cảnh báo vận hành", "Ops alerted")} label={tr("Quá 15 phút", "Over 15 min")} />
      </div>
      {msg && <div role="status" className={msg.tone === "success" ? "rounded-[14px] bg-[#e8f7ef] px-4 py-3 text-body-sm text-[#157347]" : "rounded-[14px] bg-[#fdf0ee] px-4 py-3 text-body-sm text-[#b42318]"}>{msg.text}</div>}
      <Panel pad={false} title={tr("Hồ sơ chờ Core Banking", "Waiting on Core Banking")}
        action={<><SearchBox value={q} onChange={setQ} placeholder={tr("Mã hồ sơ", "Case ID")} /><GhostButton icon={RefreshCw} onClick={() => reload()}>{tr("Làm mới", "Refresh")}</GhostButton></>}>
        <div className="px-5 pb-5">
          <Table label={tr("Hồ sơ chờ Core Banking", "Waiting on Core Banking")} minWidth={860} empty={shown.length === 0}
            head={[tr("Hồ sơ", "Case"), tr("Quyết định KYC", "KYC decision"), tr("Tài khoản", "Account"), tr("Lần thử", "Attempts"), tr("Lỗi gần nhất", "Last error"), tr("Thử lại lúc", "Next retry"), tr("Đã chờ", "Waiting"), ""]}>
            {shown.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap"><p className="font-semibold">{r.name_masked}</p><p className="text-caption text-fg-tertiary tabular">{r.id}</p></td>
                <td><Pill tone="success">{r.decision === "STP_APPROVED" ? tr("Duyệt tự động", "Auto-approved") : tr("Nhân viên duyệt", "Staff-approved")}</Pill></td>
                <td>{r.account_status === "FAILED" ? <Pill tone="error">Dead-letter</Pill> : <Pill tone="warning">{tr("Đang thử lại", "Retrying")}</Pill>}</td>
                <td className="tabular">{r.attempts}/5</td>
                <td className="font-mono text-caption">{r.error ?? "—"}</td>
                <td className="tabular text-fg-secondary">{time(r.next_retry_at)}</td>
                <td className="tabular">{r.minutes} {tr("phút", "min")}{r.stuck && <Pill tone="error" className="ml-2">{tr("Đã cảnh báo", "Alerted")}</Pill>}</td>
                <td className="text-right">{r.account_status === "FAILED" ? <GradientButton icon={RotateCcw} onClick={() => retry(r)}>{tr("Thử lại ngay", "Retry now")}</GradientButton> : <GhostButton icon={RotateCcw} onClick={() => retry(r)}>{tr("Thử lại ngay", "Retry now")}</GhostButton>}</td>
              </tr>
            ))}
          </Table>
        </div>
      </Panel>
      <Panel title={tr("Quy tắc xử lý", "Handling rules")}>
        <ul className="grid gap-3 text-body-sm text-fg-secondary md:grid-cols-2">
          <li className="flex gap-2"><span className="shrink-0 whitespace-nowrap"><RuleTag>RULE-CBS-05</RuleTag></span><span>{tr("Mọi lần thử dùng cùng idempotency key và hỏi lại CBS trước, nên không tạo tài khoản thứ hai.", "Every attempt reuses the idempotency key and queries CBS first – no second account.")}</span></li>
          <li className="flex gap-2"><span className="shrink-0 whitespace-nowrap"><RuleTag>RULE-CBS-06</RuleTag></span><span>{tr("Lỗi CBS không đổi quyết định KYC. Khách nhận SMS khi tài khoản mở xong.", "A CBS failure never changes the KYC decision. The customer gets an SMS once the account is open.")}</span></li>
        </ul>
      </Panel>
    </div>
  );
}

/* ---------------- Địa chỉ sau sáp nhập 2025 ---------------- */
function Addresses({ rows }: { rows: Review[] }) {
  const { tr } = useLang();
  const [input, setInput] = useState("Thôn Đông, Xã Song Lãng, Huyện Vũ Thư, Tỉnh Thái Bình");
  const preview = useMemo(() => mapAddress(input), [input]);
  const statusPill = (a: AddressMapping) => a.status === "UNKNOWN_PROVINCE" ? <Pill tone="error">{tr("Không nhận ra tỉnh", "Unknown province")}</Pill> : <Pill tone="warning">{tr("Chờ đối chiếu xã", "Ward to check")}</Pill>;
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard featured icon={MapPin} value={String(rows.length)} caption={tr("Tài khoản đã mở", "Accounts opened")} label={tr("Chờ đối chiếu xã/phường", "Ward check pending")} />
        <StatCard icon={Landmark} value="63 → 34" caption={tr("Nghị quyết 202/2025/QH15", "Resolution 202/2025/QH15")} label={tr("Cấp tỉnh map tự động", "Provinces mapped")} />
        <StatCard icon={Clock} value="3.321" caption={tr("Chưa có danh mục trong hệ thống", "List not loaded yet")} label={tr("Đơn vị cấp xã mới", "New communes")} />
      </div>
      <Panel title={tr("Thử chuyển địa chỉ", "Try an address")} action={<RuleTag>C19 §4.1</RuleTag>}>
        <label htmlFor="addr" className="text-body-sm font-medium">{tr("Địa chỉ trên giấy tờ (3 cấp, trước 01/07/2025)", "Address on the ID (3 levels, before 1 Jul 2025)")}</label>
        <input id="addr" value={input} onChange={(e) => setInput(e.target.value)}
          className="mt-1.5 h-11 w-full rounded-[12px] border border-line-subtle bg-bg-surface px-3 text-body-sm outline-none focus:ring-2 focus:ring-[#b46cf6]/50" />
        <dl className="mt-4 grid gap-3 text-body-sm sm:grid-cols-2" aria-live="polite">
          <div><dt className="text-caption text-fg-tertiary">{tr("Gửi Core Banking", "Sent to Core Banking")}</dt><dd className="font-semibold">{preview.line}</dd></div>
          <div><dt className="text-caption text-fg-tertiary">{tr("Tỉnh", "Province")}</dt><dd>{preview.old_province ? `${preview.old_province} → ${preview.new_province}` : tr("Không nhận ra", "Not recognised")}</dd></div>
          <div><dt className="text-caption text-fg-tertiary">{tr("Cấp huyện đã bỏ", "District removed")}</dt><dd>{preview.removed_district ?? "—"}</dd></div>
          <div><dt className="text-caption text-fg-tertiary">{tr("Xã/phường", "Ward")}</dt><dd>{preview.ward ? tr(`${preview.ward} · giữ tên cũ, chờ đối chiếu`, `${preview.ward} · old name kept, to check`) : "—"}</dd></div>
        </dl>
      </Panel>
      <Panel pad={false} title={tr("Tài khoản cần đối chiếu xã/phường", "Accounts with wards to check")}>
        <div className="px-5 pb-5">
          <Table label={tr("Tài khoản cần đối chiếu", "Accounts to check")} minWidth={860} empty={rows.length === 0}
            head={[tr("Hồ sơ", "Case"), tr("Số tài khoản", "Account"), tr("Địa chỉ trên giấy tờ", "Address on ID"), tr("Gửi CBS", "Sent to CBS"), tr("Trạng thái", "Status")]}>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap"><p className="font-semibold">{r.name_masked}</p><p className="text-caption text-fg-tertiary tabular">{r.id}</p></td>
                <td className="tabular">{r.account_no}</td>
                <td className="max-w-[260px] text-fg-secondary">{r.address.input}</td>
                <td className="max-w-[260px] font-medium">{r.address.line}</td>
                <td>{statusPill(r.address)}</td>
              </tr>
            ))}
          </Table>
        </div>
      </Panel>
    </div>
  );
}

export default function AccountOpeningPage() {
  return (
    <LangProvider>
      <App />
    </LangProvider>
  );
}
