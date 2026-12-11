import { useCallback, useState, ComponentType } from "react";
import { EkycProvider, useEkyc, useFlowGo } from "../ekyc/EkycContext";
import { EkycOverlay, PersonaPicker } from "../ekyc/Overlay";
import { RotateCcw } from "lucide-react";
import { Badge, Card, cx } from "../components/ui";
import { PhoneFrame } from "./MobileShell";
import * as S from "./screens";
import * as C from "./cardScreens";
import * as X from "./coreScreens";
import type { Outcome, ScreenKey, ScreenProps } from "./screens";

type Meta = {
  key: ScreenKey;
  code: string;
  name: string;
  group: "Luồng chính" | "Kết quả" | "Ngân hàng số" | "Core Banking" | "Ngoại lệ" | "Hạn mức thẻ";
  comp: ComponentType<ScreenProps>;
  dark?: boolean;
  purpose: string;
  rules: string[];
  refs: string[];
};

const ReConsent = (p: ScreenProps) => <S.Consent {...p} reconsent />;

export const SCREENS: Meta[] = [
  { key: "intro", code: "eKYC-00", name: "Giới thiệu", group: "Luồng chính", comp: S.Intro, purpose: "Đặt kỳ vọng: cần chuẩn bị gì, mất bao lâu, dữ liệu được bảo vệ ra sao.", rules: ["Nêu rõ thời gian ~3 phút để giảm bỏ ngang", "Nhắc NFC ngay từ đầu vì ảnh hưởng tới duyệt tự động"], refs: ["SCRUM-47"] },
  { key: "consent", code: "eKYC-01", name: "Đồng ý điều khoản", group: "Luồng chính", comp: S.Consent, purpose: "Thu thập đồng ý theo từng phạm vi (consent_scope), ghi lại terms_version.", rules: ["2 mục bắt buộc, 1 mục tuỳ chọn — không chọn sẵn", "Nút chính bị khoá kèm lý do cho đến khi đủ mục bắt buộc", "Nhắc quyền rút lại đồng ý"], refs: ["SCRUM-17", "SCRUM-81 (C12)"] },
  { key: "phoneOtp", code: "eKYC-01b", name: "Xác minh số điện thoại", group: "Luồng chính", comp: X.PhoneOtp, purpose: "OTP 6 số qua SMS trước khi chụp giấy tờ; số này nhận SMS số tài khoản và biến động số dư.", rules: ["Hết hạn 5 phút, gửi lại sau 60 giây, tối đa 5 lần gửi", "Sai 5 lần → khoá 15 phút; đã khoá thì mã đúng cũng không nhận", "Chỉ lưu băm của mã; nhật ký thông báo không chứa mã", "autocomplete=one-time-code để iOS/Android tự điền"], refs: ["C20 §2", "UAT-EKYC-34"] },
  { key: "docType", code: "eKYC-02", name: "Chọn giấy tờ", group: "Luồng chính", comp: S.DocType, purpose: "Chọn loại giấy tờ hợp lệ, chặn sớm loại không hỗ trợ.", rules: ["Chỉ giấy tờ gắn chip (quyết định G-02)", "Nói rõ loại không hỗ trợ và cách khác để mở tài khoản"], refs: ["SCRUM-47", "SCRUM-74 (C05)"] },
  { key: "captureFront", code: "eKYC-03", name: "Chụp mặt trước", group: "Luồng chính", comp: S.CaptureFront, dark: true, purpose: "Chụp ảnh giấy tờ có hướng dẫn căn chỉnh theo thời gian thực.", rules: ["Nút chụp chỉ bật khi đã căn chỉnh", "Khung đổi màu khi giấy tờ nằm đúng vị trí", "Nền tối giúp ảnh tương phản tốt"], refs: ["SCRUM-18"] },
  { key: "reviewFront", code: "eKYC-04", name: "Kiểm tra ảnh", group: "Luồng chính", comp: S.ReviewFront, purpose: "Cho khách tự xác nhận chất lượng ảnh trước khi gửi.", rules: ["Hai lựa chọn ngang hàng: Chụp lại / Ảnh đã rõ", "Checklist chất lượng tự động"], refs: ["SCRUM-18", "G-04"] },
  { key: "captureBack", code: "eKYC-03b", name: "Chụp mặt sau", group: "Luồng chính", comp: S.CaptureBack, dark: true, purpose: "Chụp mặt sau để đọc mã MRZ.", rules: ["Cùng mẫu với mặt trước để giảm thời gian học"], refs: ["SCRUM-18"] },
  { key: "ocrReview", code: "eKYC-05", name: "Kiểm tra thông tin", group: "Luồng chính", comp: S.OcrReview, purpose: "Hiển thị dữ liệu OCR để khách xác nhận.", rules: ["Không cho sửa tay — sai thì chụp lại (tránh gian lận)", "Số hiển thị bằng font mono, chia nhóm 4 số"], refs: ["SCRUM-18", "SCRUM-74 (C05)"] },
  { key: "nfc", code: "eKYC-03B", name: "Quét chip NFC", group: "Luồng chính", comp: S.NfcScan, purpose: "Đọc chip & xác thực chữ ký số; nguồn ảnh gốc để so khớp khuôn mặt.", rules: ["Bỏ qua NFC được phép nhưng báo trước hệ quả: duyệt thủ công", "Trạng thái: chờ → đang đọc (%) → thành công"], refs: ["SCRUM-18", "SCRUM-58", "SCRUM-80 (C11)"] },
  { key: "kycProfile", code: "eKYC-05b", name: "Thông tin bổ sung KYC", group: "Luồng chính", comp: X.KycProfile, purpose: "Nghề nghiệp, mục đích, thu nhập, FATCA và chủ sở hữu hưởng lợi theo Luật Phòng, chống rửa tiền 2022.", rules: ["Mặc định đã chọn sẵn đáp án phổ biến nhất để giảm thao tác", "FATCA = Có hoặc mở hộ người khác → không duyệt tự động", "Nghề “Khác” bắt buộc ghi rõ"], refs: ["C20 §3", "UAT-EKYC-33"] },
  { key: "accountNumber", code: "eKYC-05c", name: "Chọn số tài khoản", group: "Luồng chính", comp: X.AccountNumber, purpose: "Ngẫu nhiên, theo số điện thoại hoặc tự chọn; giữ số 30 phút (hoặc tới khi có kết quả xét duyệt).", rules: ["Kiểm tra trống ngay khi nhập", "Số đẹp báo phí trước, thu khi tài khoản có số dư", "Mất số do hết hạn giữ → vẫn mở tài khoản với số khác và báo rõ"], refs: ["C19 §7"] },
  { key: "liveness", code: "eKYC-06", name: "Xác thực khuôn mặt", group: "Luồng chính", comp: S.Liveness, dark: true, purpose: "Liveness chủ động với thử thách ngẫu nhiên.", rules: ["Thông báo hướng dẫn qua aria-live cho trình đọc màn hình", "Vòng tiến trình quanh khung mặt"], refs: ["SCRUM-19", "SCRUM-43", "SCRUM-83 (C14)"] },
  { key: "verifying", code: "eKYC-06b", name: "Đang xác minh", group: "Luồng chính", comp: S.Verifying, purpose: "Màn chờ có tiến trình từng bước thay cho spinner vô định.", rules: ["Không nhắc AML/PEP với khách — dùng “Kiểm tra hồ sơ theo quy định”"], refs: ["SCRUM-40", "SCRUM-47"] },
  { key: "approved", code: "eKYC-07", name: "Thành công", group: "Kết quả", comp: S.Approved, purpose: "STP_APPROVED: xác nhận và dẫn sang bước tiếp theo.", rules: ["Hiển thị số tài khoản bằng font mono", "Gợi ý 2 bước kế tiếp"], refs: ["SCRUM-39", "SCRUM-37"] },
  { key: "refer", code: "eKYC-09", name: "Đang xem xét", group: "Kết quả", comp: S.Refer, purpose: "REFER: cam kết 24 giờ, timeline rõ ràng, mời bật thông báo.", rules: ["Không tiết lộ lý do nhạy cảm", "Hiển thị mã hồ sơ để tra cứu"], refs: ["SCRUM-39", "SCRUM-77 (C08)", "SCRUM-78 (C09)"] },
  { key: "rejected", code: "eKYC-08", name: "Từ chối", group: "Kết quả", comp: S.Rejected, purpose: "REJECTED: lý do chung chung, luôn có lối đi tiếp.", rules: ["Lý do qua toCustomerSafeReasons()", "Đưa phương án thay thế: quầy giao dịch, tổng đài"], refs: ["SCRUM-39", "SCRUM-40"] },
  { key: "accountOpening", code: "eKYC-07a", name: "Đang mở tài khoản", group: "Core Banking", comp: X.AccountOpening, purpose: "KYC đã duyệt nhưng CBS chưa trả số tài khoản (eventual consistency).", rules: ["Không báo lỗi, không màn trống", "Tự hỏi lại mỗi 3 giây, tối đa 60 giây", "Quá 60 giây → hứa báo qua SMS"], refs: ["C19 §6", "UAT-CBS-01"] },
  { key: "openingDelayed", code: "eKYC-07b", name: "Đã duyệt, đang hoàn tất", group: "Core Banking", comp: X.OpeningDelayed, purpose: "CBS lỗi kéo dài (dead-letter): khách không phải làm lại, vận hành xử lý.", rules: ["Không huỷ quyết định KYC", "Hứa thời gian cụ thể (2 giờ làm việc)", "Vận hành thấy hồ sơ ở màn Mở tài khoản CBS"], refs: ["C19 §6", "UAT-CBS-02"] },
  { key: "existingCif", code: "eKYC-12b", name: "Khách hàng hiện hữu", group: "Core Banking", comp: X.ExistingCif, purpose: "Đã có CIF (vay, tiết kiệm) nhưng chưa có tài khoản thanh toán → mở thêm trên CIF cũ.", rules: ["Không dừng như trùng khách", "Vẫn bắt buộc chip + khuôn mặt", "CIF lệch thông tin → nhân viên cập nhật (REFER)"], refs: ["C19 §3", "UAT-CBS-04", "UAT-CBS-08"] },
  { key: "cmndUpgrade", code: "eKYC-12d", name: "Nối hồ sơ CMND cũ", group: "Core Banking", comp: X.CmndUpgrade, purpose: "CIF cũ mở bằng CMND 9 số; DG13 trong chip có số CMND cũ khớp → nối CIF, cập nhật số CCCD.", rules: ["Chỉ nối khi chữ ký số chip hợp lệ", "Không có chip / không khớp → REFER POSSIBLE_DUPLICATE_CIF"], refs: ["C19 §3.2", "UAT-CBS-05", "UAT-CBS-06"] },
  { key: "dormant", code: "eKYC-12c", name: "Tài khoản ngủ đông", group: "Core Banking", comp: X.Dormant, purpose: "Đã có tài khoản thanh toán DORMANT → gợi ý kích hoạt lại thay vì mở mới.", rules: ["Dừng trước Liveness/CIC để không tốn phí tra cứu", "Kích hoạt lại giữ nguyên số tài khoản"], refs: ["C19 §3", "UAT-CBS-07"] },
  { key: "setupLogin", code: "eKYC-15", name: "Tạo tên đăng nhập", group: "Ngân hàng số", comp: X.SetupLogin, purpose: "Tạo thông tin đăng nhập sau khi tài khoản ACTIVE.", rules: ["Kiểm tra quy tắc ngay khi gõ, backend kiểm tra lại", "Cấm chứa ngày sinh, số điện thoại, tên đăng nhập", "Mật khẩu băm scrypt, không lưu bản rõ"], refs: ["C21 §2"] },
  { key: "smartOtp", code: "eKYC-16", name: "Kích hoạt Smart OTP", group: "Ngân hàng số", comp: X.SmartOtp, purpose: "PIN 6 số, gắn đúng 1 thiết bị để xác thực giao dịch.", rules: ["Cấm PIN lặp, dãy liên tiếp, ngày sinh", "Kích hoạt máy mới → gỡ máy cũ và SMS báo khách"], refs: ["C21 §3", "QĐ 2345/QĐ-NHNN"] },
  { key: "unreadable", code: "eKYC-03C", name: "Không đọc được giấy tờ", group: "Ngoại lệ", comp: S.Unreadable, purpose: "Lỗi OCR/NFC có hướng dẫn khắc phục và đếm số lần thử.", rules: ["Hiện retry_count (2/3)", "Lần 3 thất bại → chuyển REFER (RULE-EKYC-07)"], refs: ["SCRUM-41"] },
  { key: "reconsent", code: "eKYC-01R", name: "Đồng ý lại điều khoản", group: "Ngoại lệ", comp: ReConsent, purpose: "terms_version mới hơn bản khách đã đồng ý.", rules: ["Banner cảnh báo ở đầu màn", "Sau khi đồng ý, quay về đúng bước đang dở"], refs: ["SCRUM-46"] },
  { key: "resume", code: "eKYC-10", name: "Tiếp tục phiên", group: "Ngoại lệ", comp: S.Resume, purpose: "Khách quay lại phiên dở trong 7 ngày.", rules: ["Liveness luôn phải làm lại", "Cho phép làm lại từ đầu"], refs: ["SCRUM-75 (C06)"] },
  { key: "requestInfo", code: "eKYC-11", name: "Yêu cầu bổ sung", group: "Ngoại lệ", comp: S.RequestInfo, purpose: "Compliance yêu cầu bổ sung; deep link mở thẳng màn này.", rules: ["Chỉ yêu cầu đúng hạng mục cần bổ sung", "Hiển thị hạn chót và hệ quả khi quá hạn"], refs: ["SCRUM-76 (C07)"] },
  { key: "duplicate", code: "eKYC-12", name: "Đã có tài khoản", group: "Ngoại lệ", comp: S.Duplicate, purpose: "CCCD đã có tài khoản active.", rules: ["Dừng trước Liveness/CIC để không tốn chi phí", "Có lối báo cáo mạo danh"], refs: ["SCRUM-73 (C04)"] },
  { key: "expiredDoc", code: "eKYC-13", name: "Giấy tờ hết hạn", group: "Ngoại lệ", comp: S.ExpiredDoc, purpose: "Giấy tờ quá hạn hiệu lực.", rules: ["Nêu ngày hết hạn cụ thể", "Gợi ý cách xử lý"], refs: ["SCRUM-74 (C05)"] },
  { key: "docRevoked", code: "eKYC-13b", name: "Giấy tờ đã báo mất", group: "Ngoại lệ", comp: X.DocRevoked, purpose: "CSDL quốc gia về dân cư báo giấy tờ mất / thu hồi → từ chối, phát sự kiện gian lận.", rules: ["Thông điệp trung tính, không buộc tội", "Hướng dẫn khôi phục qua Công an cấp xã / VNeID"], refs: ["C05", "UAT-EKYC-30"] },
  { key: "activeElsewhere", code: "eKYC-10b", name: "Đang làm trên máy khác", group: "Ngoại lệ", comp: X.ActiveElsewhere, purpose: "Cùng giấy tờ đang có phiên hoạt động trên thiết bị khác trong 30 phút.", rules: ["Dừng phiên mới, báo push cho phiên cũ", "Có lối báo mạo danh"], refs: ["C13", "UAT-EKYC-31"] },
  { key: "cameraDenied", code: "eKYC-03D", name: "Chưa cấp quyền camera", group: "Ngoại lệ", comp: X.CameraDenied, purpose: "Khách từ chối quyền camera.", rules: ["Hướng dẫn riêng iPhone / Android", "Có lối ra quầy"], refs: ["U01"] },
  { key: "nfcOff", code: "eKYC-03E", name: "NFC đang tắt", group: "Ngoại lệ", comp: X.NfcOff, purpose: "Quét chip thất bại do NFC tắt, ốp lưng, sai vị trí.", rules: ["4 nguyên nhân phổ biến kèm cách sửa"], refs: ["U01", "A02"] },
  { key: "interrupted", code: "eKYC-06c", name: "Bị gián đoạn", group: "Ngoại lệ", comp: X.Interrupted, purpose: "App xuống nền giữa liveness (cuộc gọi, chuyển app).", rules: ["Làm lại bước khuôn mặt", "Không tính vào số lần thử"], refs: ["C14"] },
  { key: "livenessRetry", code: "eKYC-06d", name: "Không nhận diện được mặt", group: "Ngoại lệ", comp: X.LivenessRetry, purpose: "SDK không thấy khuôn mặt (kính, thiếu sáng…): 3 lần rồi khoá 24 giờ.", rules: ["Mẹo theo đúng nguyên nhân", "Hiện số lần còn lại", "Khoá 24 giờ + lối ra quầy"], refs: ["C14", "C13 velocity"] },
  { key: "sessionExpired", code: "eKYC-10c", name: "Phiên đã hết hạn", group: "Ngoại lệ", comp: X.SessionExpired, purpose: "Phiên bỏ dở quá 7 ngày đã bị xoá dữ liệu (API 410).", rules: ["Nói rõ dữ liệu đã xoá", "Bắt đầu lại một chạm"], refs: ["C06"] },
  { key: "deviceBlocked", code: "eKYC-00b", name: "Thiết bị không hỗ trợ", group: "Ngoại lệ", comp: X.DeviceBlocked, purpose: "Máy giả lập, camera ảo, công cụ hook → chặn trước khi tạo phiên.", rules: ["Không nói cơ chế phát hiện", "Gợi ý máy khác hoặc quầy"], refs: ["C13", "UAT-EKYC-32"] },
  { key: "privacy", code: "eKYC-14", name: "Quyền riêng tư", group: "Ngoại lệ", comp: S.Privacy, purpose: "Khách xem phạm vi đã đồng ý và rút lại đồng ý (C12).", rules: ["Mục bắt buộc 'tra cứu tuân thủ' không rút riêng được", "Rút đồng ý định danh khi chưa có TK → huỷ hồ sơ, xoá trong 24 giờ", "Đã có TK → giải thích nghĩa vụ lưu trữ, không xoá"], refs: ["SCRUM-81 (C12)", "UAT-EKYC-21"] },
  { key: "cardHome", code: "LIM-M1", name: "Hạn mức thẻ", group: "Hạn mức thẻ", comp: C.CardHome, purpose: "Hạn mức khả dụng / tổng, % đã dùng, Boost đang có, Smart Fallback sang CASA.", rules: ["Số dư khả dụng = hạn mức − đã dùng − tạm giữ", "Boost hiển thị đếm ngược tới lúc hết hạn", "Bật/tắt Smart Fallback ngay trên thẻ"], refs: ["SCRUM-51", "SCRUM-29"] },
  { key: "boostOffer", code: "LIM-M2", name: "Ưu đãi Boost", group: "Hạn mức thẻ", comp: C.BoostOffer, purpose: "Đề xuất nâng hạn mức tạm thời theo behavioral score, có thời hạn.", rules: ["Nói rõ hạn mức mới, thời hạn, tự trở về, phí", "Phải tick hiểu điều kiện khoá trước khi nhận", "Có lựa chọn Để sau ngang hàng"], refs: ["SCRUM-51", "SCRUM-30", "UAT-LIM-06"] },
  { key: "boostLocked", code: "LIM-M3", name: "Thông báo khoá Boost", group: "Hạn mức thẻ", comp: C.BoostLocked, purpose: "Boost bị tạm khoá do nghi gian lận; khách xác nhận hoặc khoá thẻ.", rules: ["Không dùng từ 'gian lận' với khách – nói 'giao dịch khác thường'", "Nhấn mạnh hạn mức gốc vẫn dùng được", "Khoá thẻ là lựa chọn đỏ, có tổng đài"], refs: ["SCRUM-51", "SCRUM-54", "BR-LIM-07", "UAT-LIM-07"] },
];

const GROUPS = ["Luồng chính", "Kết quả", "Core Banking", "Ngân hàng số", "Ngoại lệ", "Hạn mức thẻ"] as const;

export default function MobileFlowPage() {
  return (
    <EkycProvider>
      <MobileFlow />
    </EkycProvider>
  );
}

function MobileFlow() {
  const [key, setKey] = useState<ScreenKey>("intro");
  const [outcome, setOutcome] = useState<Outcome>("approved");
  const [nonce, setNonce] = useState(0);
  const meta = SCREENS.find((s) => s.key === key)!;
  const Comp = meta.comp;
  const rawGo = useCallback((k: ScreenKey) => {
    setKey(k);
    setNonce((n) => n + 1);
  }, []);
  const go = useFlowGo(key, rawGo);
  const ek = useEkyc();

  return (
    <div className="grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)_300px]">
      {/* Danh sách màn hình */}
      <aside className="order-2 lg:order-1 min-w-0">
        <p className="eyebrow">Màn hình · {SCREENS.length}</p>
        <nav className="mt-3 flex flex-col gap-5" aria-label="Danh sách màn hình">
          {GROUPS.map((g) => (
            <div key={g}>
              <p className="mb-1 text-caption font-semibold text-fg-secondary">{g}</p>
              <ul className="flex flex-col">
                {SCREENS.filter((s) => s.group === g).map((s) => (
                  <li key={s.key}>
                    <button
                      onClick={() => go(s.key)}
                      aria-current={s.key === key ? "true" : undefined}
                      className={cx("interactive flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-body-sm", s.key === key ? "bg-action-subtle text-action-subtle-fg font-semibold" : "text-fg-secondary")}
                    >
                      <span className={cx("w-[68px] shrink-0 font-mono text-caption", s.key !== key && "text-fg-tertiary")}>{s.code}</span>
                      <span className="truncate">{s.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </aside>

      {/* Thiết bị */}
      <section className="order-1 lg:order-2 min-w-0" aria-label="Bản mẫu tương tác">
        <PhoneFrame dark={meta.dark}>
          <EkycOverlay />
          <Comp key={`${key}-${nonce}`} go={go} outcome={ek?.outcome ?? outcome} />
        </PhoneFrame>
        <div className="mt-4 flex justify-center">
          <button onClick={() => go("intro")} className="interactive inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-body-sm text-fg-secondary">
            <RotateCcw className="size-4" /> Chạy lại từ đầu
          </button>
        </div>
      </section>

      {/* Ghi chú UX */}
      <aside className="order-3 min-w-0 flex flex-col gap-4">
        <Card className="p-4">
          <p className="eyebrow">Đang xem</p>
          <h2 className="mt-1 text-title">{meta.name}</h2>
          <p className="font-mono text-caption text-fg-tertiary">{meta.code}</p>
          <p className="mt-3 text-body-sm text-fg-secondary">{meta.purpose}</p>
          <p className="mt-4 eyebrow">Quyết định UX</p>
          <ul className="mt-2 flex flex-col gap-2">
            {meta.rules.map((r) => (
              <li key={r} className="flex gap-2 text-body-sm">
                <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-action" />
                <span>{r}</span>
              </li>
            ))}
          </ul>
          <p className="mt-4 eyebrow">Truy vết Jira</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {meta.refs.map((r) => (
              <Badge key={r} tone={r.includes("(C") ? "brand" : "neutral"}>{r}</Badge>
            ))}
          </div>
        </Card>

        {ek?.live ? (
          <Card className="p-4">
            <p className="eyebrow">Đang nối ekyc-service</p>
            <p className="mt-1 text-body-sm text-fg-secondary">Kết quả do backend quyết định theo hồ sơ mẫu (C17 §4).</p>
            <PersonaPicker compact />
            {ek.session && <p className="mt-3 text-caption text-fg-tertiary tabular">Phiên: {ek.session.id}{ek.result ? ` · ${ek.result.status}` : ""}</p>}
          </Card>
        ) : (
        <>
        <Card className="p-4">
          <p className="eyebrow">Tình huống test</p>
          <p className="mt-1 text-body-sm text-fg-secondary">Chọn hồ sơ mẫu rồi bấm “Chạy lại từ đầu”. Bản này mô phỏng phản hồi máy chủ.</p>
          <div className="mt-3"><PersonaPicker compact /></div>
        </Card>
        <Card className="p-4">
          <p className="eyebrow">Kịch bản demo (TD-01)</p>
          <p className="mt-1 text-body-sm text-fg-secondary">Kết quả trả về sau màn “Đang xác minh”.</p>
          <div className="mt-3 flex flex-col gap-1.5" role="radiogroup" aria-label="Kết quả mô phỏng">
            {([
              ["approved", "STP_APPROVED", "success"],
              ["refer", "REFER", "warning"],
              ["rejected", "REJECTED", "danger"],
            ] as const).map(([v, label, tone]) => (
              <button key={v} role="radio" aria-checked={outcome === v} onClick={() => setOutcome(v)}
                className={cx("interactive flex items-center justify-between rounded-md border px-3 py-2 text-left", outcome === v ? "border-action" : "border-line-subtle")}
              >
                <Badge tone={tone} dot>{label}</Badge>
                <span className={cx("grid size-4 place-items-center rounded-full border-2", outcome === v ? "border-action" : "border-line-strong")}>
                  {outcome === v && <span className="size-2 rounded-full bg-action" />}
                </span>
              </button>
            ))}
          </div>
        </Card>
        </>
        )}
      </aside>
    </div>
  );
}
