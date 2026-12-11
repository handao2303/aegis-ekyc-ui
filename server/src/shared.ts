/* Quy tắc dùng chung cho cả backend và app (không import gì để Next.js và Node cùng dùng được).
   App kiểm tra ngay khi khách gõ; backend kiểm tra lại – nguồn sự thật là backend. */

/* ---------- C19 §7 · Số tài khoản theo yêu cầu ---------- */
export function validateAccountNo(no: string): string | null {
  if (!/^\d+$/.test(no)) return "Số tài khoản chỉ gồm chữ số";
  if (no.length < 9 || no.length > 12) return "Số tài khoản dài từ 9 đến 12 chữ số";
  return null;
}

/** Phân loại số: số điện thoại của khách / số đẹp (lặp ≥ 4, đuôi tiến/lùi, đối xứng) / thường */
export function classifyAccountNo(no: string, phone: string | null): { tier: "PHONE" | "VIP" | "STANDARD"; reasons: string[] } {
  const reasons: string[] = [];
  if (phone && no === phone) return { tier: "PHONE", reasons: ["PHONE_NUMBER"] };
  if (/(\d)\1{3,}/.test(no)) reasons.push("REPEAT_4");
  const tail = no.slice(-4);
  if ("0123456789".includes(tail) || "9876543210".includes(tail)) reasons.push("SEQUENCE_TAIL");
  if (no.length >= 6 && no === [...no].reverse().join("")) reasons.push("PALINDROME");
  return { tier: reasons.length ? "VIP" : "STANDARD", reasons };
}
/** Giả định chờ PO chốt (C19 §7): số đẹp thu phí khi tài khoản có số dư lần đầu; số theo SĐT và số thường miễn phí */
export const VANITY_FEE_VND = 1_100_000;

/* ---------- C21 · Tên đăng nhập, mật khẩu, PIN Smart OTP ---------- */
export const USERNAME_RE = /^[a-z][a-z0-9._]{5,19}$/;

export type PasswordRule = "USERNAME_FORMAT" | "PASSWORD_WEAK" | "PASSWORD_PERSONAL";
/** dob dạng YYYY-MM-DD; phone dạng 0xxxxxxxxx */
export function credentialIssues(username: string, pw: string, ctx: { dob?: string | null; phone?: string | null }): PasswordRule[] {
  const u = username.trim().toLowerCase();
  const errs: PasswordRule[] = [];
  if (!USERNAME_RE.test(u)) errs.push("USERNAME_FORMAT");
  if (pw.length < 8 || !/[a-zA-Z]/.test(pw) || !/\d/.test(pw)) errs.push("PASSWORD_WEAK");
  const dob = ctx.dob ?? "", ddmmyyyy = dob ? dob.slice(8, 10) + dob.slice(5, 7) + dob.slice(0, 4) : "";
  if ((u && pw.toLowerCase().includes(u)) || (ctx.phone && pw.includes(ctx.phone.slice(-6))) || (ddmmyyyy && (pw.includes(ddmmyyyy) || pw.includes(dob.slice(0, 4)))))
    errs.push("PASSWORD_PERSONAL");
  return errs;
}

export type PinRule = "PIN_FORMAT" | "PIN_REPEAT" | "PIN_SEQUENCE" | "PIN_PERSONAL";
export function pinIssues(pin: string, ctx: { dob?: string | null; phone?: string | null }): PinRule[] {
  if (!/^\d{6}$/.test(pin)) return ["PIN_FORMAT"];
  const errs: PinRule[] = [];
  const dob = ctx.dob ?? "", ddmmyy = dob ? dob.slice(8, 10) + dob.slice(5, 7) + dob.slice(2, 4) : "";
  if (/^(\d)\1{5}$/.test(pin)) errs.push("PIN_REPEAT");
  if ("0123456789".includes(pin) || "9876543210".includes(pin)) errs.push("PIN_SEQUENCE");
  if (pin === ddmmyy || (ctx.phone && ctx.phone.endsWith(pin))) errs.push("PIN_PERSONAL");
  return errs;
}

/* ---------- C20 · KYC bổ sung ---------- */
export const OCCUPATIONS = ["EMPLOYEE", "CIVIL_SERVANT", "BUSINESS_OWNER", "FREELANCER", "STUDENT", "RETIRED", "HOMEMAKER", "UNEMPLOYED", "OTHER"] as const;
export const PURPOSES = ["SALARY", "SPENDING", "SAVING", "BUSINESS", "OTHER"] as const;
export const INCOME_BANDS = ["UNDER_10M", "10_30M", "30_100M", "OVER_100M", "NONE"] as const;

/* ---------- C19 §4 · Chuẩn hoá dữ liệu gửi CBS ---------- */
/** Bỏ dấu tiếng Việt, viết hoa, gộp khoảng trắng – trường tên không dấu của CBS và tên in thẻ */
export function asciiName(s: string) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D")
    .toUpperCase().replace(/[^A-Z ]/g, " ").replace(/\s+/g, " ").trim();
}
/** Tên in nổi trên thẻ: tối đa 26 ký tự (ISO/IEC 7813 track 1 – C19 §4.2). Dài thì viết tắt tên đệm, giữ họ và tên. */
export function embossName(full: string, max = 26) {
  const parts = asciiName(full).split(" ");
  let name = parts.join(" ");
  if (name.length <= max) return name;
  const [last, ...rest] = [parts[parts.length - 1], ...parts.slice(0, -1)];
  const family = rest[0], middle = rest.slice(1);
  name = [family, ...middle.map((m) => m[0]), last].join(" ");
  if (name.length <= max) return name;
  return [family, last].join(" ").slice(0, max);
}

/** 63 tỉnh cũ → 34 đơn vị hành chính cấp tỉnh từ 01/07/2025 (Nghị quyết 202/2025/QH15) */
export const PROVINCE_MERGE_2025: Record<string, string> = {
  "Hà Giang": "Tuyên Quang", "Tuyên Quang": "Tuyên Quang", "Cao Bằng": "Cao Bằng", "Lai Châu": "Lai Châu",
  "Yên Bái": "Lào Cai", "Lào Cai": "Lào Cai", "Bắc Kạn": "Thái Nguyên", "Thái Nguyên": "Thái Nguyên",
  "Điện Biên": "Điện Biên", "Lạng Sơn": "Lạng Sơn", "Sơn La": "Sơn La",
  "Vĩnh Phúc": "Phú Thọ", "Hoà Bình": "Phú Thọ", "Phú Thọ": "Phú Thọ", "Bắc Giang": "Bắc Ninh", "Bắc Ninh": "Bắc Ninh",
  "Quảng Ninh": "Quảng Ninh", "Hà Nội": "Hà Nội", "Hải Dương": "Hải Phòng", "Hải Phòng": "Hải Phòng",
  "Thái Bình": "Hưng Yên", "Hưng Yên": "Hưng Yên", "Hà Nam": "Ninh Bình", "Nam Định": "Ninh Bình", "Ninh Bình": "Ninh Bình",
  "Thanh Hoá": "Thanh Hoá", "Nghệ An": "Nghệ An", "Hà Tĩnh": "Hà Tĩnh", "Quảng Bình": "Quảng Trị", "Quảng Trị": "Quảng Trị",
  "Huế": "Huế", "Thừa Thiên Huế": "Huế", "Quảng Nam": "Đà Nẵng", "Đà Nẵng": "Đà Nẵng", "Kon Tum": "Quảng Ngãi", "Quảng Ngãi": "Quảng Ngãi",
  "Bình Định": "Gia Lai", "Gia Lai": "Gia Lai", "Ninh Thuận": "Khánh Hoà", "Khánh Hoà": "Khánh Hoà",
  "Đắk Nông": "Lâm Đồng", "Bình Thuận": "Lâm Đồng", "Lâm Đồng": "Lâm Đồng", "Phú Yên": "Đắk Lắk", "Đắk Lắk": "Đắk Lắk",
  "Bình Dương": "Hồ Chí Minh", "Bà Rịa - Vũng Tàu": "Hồ Chí Minh", "Hồ Chí Minh": "Hồ Chí Minh", "Bình Phước": "Đồng Nai", "Đồng Nai": "Đồng Nai",
  "Long An": "Tây Ninh", "Tây Ninh": "Tây Ninh", "Sóc Trăng": "Cần Thơ", "Hậu Giang": "Cần Thơ", "Cần Thơ": "Cần Thơ",
  "Bến Tre": "Vĩnh Long", "Trà Vinh": "Vĩnh Long", "Vĩnh Long": "Vĩnh Long", "Tiền Giang": "Đồng Tháp", "Đồng Tháp": "Đồng Tháp",
  "Bạc Liêu": "Cà Mau", "Cà Mau": "Cà Mau", "Kiên Giang": "An Giang", "An Giang": "An Giang",
};
const CITY = new Set(["Hà Nội", "Hải Phòng", "Huế", "Đà Nẵng", "Hồ Chí Minh", "Cần Thơ"]);
const key = (s: string) => asciiName(s.replace(/hòa/gi, "hoà").replace(/[-–]/g, " "));
const PROVINCE_INDEX = new Map(Object.keys(PROVINCE_MERGE_2025).map((k) => [key(k), k]));
const LEVEL = /^(tỉnh|thành phố|tp\.?|phường|xã|thị trấn|đặc khu|quận|huyện|thị xã)\s+/i;

export type AddressMapping = {
  input: string; old_province: string | null; new_province: string | null; ward: string | null; removed_district: string | null;
  line: string; status: "MAPPED" | "UNCHANGED" | "UNKNOWN_PROVINCE"; ward_verified: false;
};
/** Địa chỉ trên giấy tờ (3 cấp, trước 01/07/2025) → địa chỉ 2 cấp gửi CBS.
 *  Cấp huyện bị bỏ; cấp tỉnh map theo bảng trên; cấp xã giữ tên cũ và đánh dấu chờ đối chiếu danh mục 3.321 xã mới. */
export function mapAddress(input: string): AddressMapping {
  const parts = input.split(",").map((p) => p.trim()).filter(Boolean);
  const last = parts[parts.length - 1] ?? "";
  const provName = last.replace(LEVEL, "").replace(/^TP\.?\s*/i, "").trim();
  const old = PROVINCE_INDEX.get(key(provName)) ?? null;
  if (!old) return { input, old_province: null, new_province: null, ward: null, removed_district: null, line: input, status: "UNKNOWN_PROVINCE", ward_verified: false };
  const next = PROVINCE_MERGE_2025[old];
  const mid = parts.slice(0, -1);
  const isDistrict = (p: string) => /^(quận|huyện|thị xã|tp\.?|thành phố)\s/i.test(p);
  const district = mid.find(isDistrict) ?? null;
  const ward = mid.find((p) => /^(phường|xã|thị trấn)\s/i.test(p)) ?? null;
  const street = mid.filter((p) => p !== ward && p !== district);
  const prov = (CITY.has(next) ? "Thành phố " : "Tỉnh ") + next;
  return {
    input, old_province: old, new_province: next, ward, removed_district: district,
    line: [...street, ward, prov].filter(Boolean).join(", "),
    status: old === next && !district ? "UNCHANGED" : "MAPPED", ward_verified: false,
  };
}

