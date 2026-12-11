/* Chế độ demo không có backend (GitHub Pages, link test): mô phỏng kết quả của ekyc-service theo hồ sơ mẫu TD-xx.
   Bảng này phải khớp kỳ vọng trong server/src/personas.ts và test server/test/*.test.ts. */
import type { Outcome } from "../mobile/screens";

export type DemoBehavior = {
  /** Chặn ngay khi tạo phiên (máy giả lập / camera ảo) */
  device?: "BLOCKED";
  /** Dừng ở bước gửi giấy tờ */
  doc?: "DUPLICATE" | "DORMANT" | "DOC_REVOKED" | "ACTIVE_ELSEWHERE" | "EXPIRED_DOC" | "REJECTED";
  /** Màn thông tin CIF: sau bước giấy tờ (EXISTING) hoặc sau chip (UPGRADE) */
  cif?: "EXISTING" | "UPGRADE";
  outcome: Outcome;
  /** Mở tài khoản ở CBS: mặc định có ngay; DELAYED = có sau vài giây; FAILED = lỗi kéo dài */
  opening?: "DELAYED" | "FAILED";
  /** Không có NFC */
  noChip?: boolean;
};

export const DEMO: Record<string, DemoBehavior> = {
  "TD-01": { outcome: "approved" },
  "TD-02": { outcome: "refer", noChip: true },
  "TD-03": { outcome: "refer" },
  "TD-04": { outcome: "refer" },
  "TD-05": { outcome: "rejected" },
  "TD-06": { outcome: "refer" },
  "TD-07": { outcome: "refer" },
  "TD-08": { doc: "DUPLICATE", outcome: "approved" },
  "TD-09": { doc: "EXPIRED_DOC", outcome: "rejected" },
  "TD-10": { doc: "REJECTED", outcome: "rejected" },
  "TD-12": { outcome: "refer" },
  "TD-13": { outcome: "refer" },
  "TD-14": { outcome: "approved" },
  "TD-16": { outcome: "approved" },
  "TD-15": { outcome: "refer" },
  "TD-17": { outcome: "approved", opening: "DELAYED" },
  "TD-18": { outcome: "approved", opening: "FAILED" },
  "TD-19": { outcome: "approved", opening: "DELAYED" },
  "TD-20": { cif: "EXISTING", outcome: "approved" },
  "TD-21": { cif: "UPGRADE", outcome: "approved" },
  "TD-22": { outcome: "refer" },
  "TD-23": { doc: "DORMANT", outcome: "approved" },
  "TD-29": { cif: "EXISTING", outcome: "refer" },
  "TD-24": { doc: "DOC_REVOKED", outcome: "rejected" },
  "TD-25": { doc: "ACTIVE_ELSEWHERE", outcome: "approved" },
  "TD-26": { device: "BLOCKED", outcome: "rejected" },
  "TD-27": { outcome: "approved" },
  "TD-28": { outcome: "refer" },
};
export const demoOf = (code: string): DemoBehavior => DEMO[code] ?? { outcome: "approved" };

/** Mã OTP ở bản demo – hiện trong khung "Bản test" để người test nhập */
export const demoOtp = () => String(Math.floor(100000 + Math.random() * 900000));
