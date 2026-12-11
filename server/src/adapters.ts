/* Adapter tới hệ thống ngoài (A01 §2). Bản này là mock theo fixture sandbox;
   thay phần thân hàm bằng HTTP client thật khi có DEP-01→04, giữ nguyên chữ ký. */
import { SANDBOX } from "./personas.ts";
import { clock } from "./db.ts";

/** Ngắt mạch đơn giản (SCRUM-42): lỗi liên tiếp ≥ threshold → OPEN trong cooldownMs */
export class CircuitBreaker {
  state: "CLOSED" | "OPEN" | "HALF_OPEN" = "CLOSED";
  failures = 0;
  openedAt = 0;
  name: string; threshold: number; cooldownMs: number;
  constructor(name: string, threshold = 3, cooldownMs = 30_000) { this.name = name; this.threshold = threshold; this.cooldownMs = cooldownMs; }
  /** Bản đồng bộ cho adapter mock ghi DB tại chỗ (CBS) – cùng logic ngắt mạch */
  callSync<T>(fn: () => T): T {
    if (this.state === "OPEN") {
      if (clock.now() - this.openedAt < this.cooldownMs) throw new AdapterError(this.name, "CIRCUIT_OPEN");
      this.state = "HALF_OPEN";
    }
    try {
      const r = fn();
      this.state = "CLOSED"; this.failures = 0;
      return r;
    } catch (e) {
      this.failures++;
      if (this.state === "HALF_OPEN" || this.failures >= this.threshold) { this.state = "OPEN"; this.openedAt = clock.now(); }
      throw e;
    }
  }
  async call<T>(fn: () => Promise<T>): Promise<T> {
    if (this.state === "OPEN") {
      if (clock.now() - this.openedAt < this.cooldownMs) throw new AdapterError(this.name, "CIRCUIT_OPEN");
      this.state = "HALF_OPEN";
    }
    try {
      const r = await fn();
      this.state = "CLOSED"; this.failures = 0;
      return r;
    } catch (e) {
      this.failures++;
      if (this.state === "HALF_OPEN" || this.failures >= this.threshold) { this.state = "OPEN"; this.openedAt = clock.now(); }
      throw e;
    }
  }
}

export class AdapterError extends Error {
  system: string; code: "TIMEOUT" | "CIRCUIT_OPEN" | "UNAVAILABLE";
  constructor(system: string, code: "TIMEOUT" | "CIRCUIT_OPEN" | "UNAVAILABLE") { super(`${system}: ${code}`); this.system = system; this.code = code; }
}

export const breakers = { cic: new CircuitBreaker("CIC"), aml: new CircuitBreaker("AML"), cbs: new CircuitBreaker("CBS"), national: new CircuitBreaker("NATIONAL_DB") };

export type CicResult = { group: number; score: number };
export async function cicLookup(idNumber: string): Promise<CicResult> {
  return breakers.cic.call(async () => {
    const f = SANDBOX[idNumber];
    if (f?.cic_timeout) throw new AdapterError("CIC", "TIMEOUT");
    const group = f?.cic_group ?? 1;
    return { group, score: [0, 10, 30, 55, 80, 95][group] };
  });
}

export type AmlResult = { pep: boolean; sanction: boolean; hits: number };
export async function amlScreen(idNumber: string): Promise<AmlResult> {
  return breakers.aml.call(async () => {
    const f = SANDBOX[idNumber];
    return { pep: !!f?.pep, sanction: !!f?.sanction, hits: Number(!!f?.pep) + Number(!!f?.sanction) };
  });
}

/** Điểm rủi ro tổng hợp 0–100 (thay bằng risk engine thật) */
export function riskScore(idNumber: string, cic: CicResult | null, aml: AmlResult): number {
  const f = SANDBOX[idNumber];
  if (f?.risk != null) return f.risk;
  let r = 18 + (cic ? cic.score * 0.6 : 15);
  if (aml.pep) r += 20;
  if (aml.sanction) r += 40;
  return Math.min(100, Math.round(r * 10) / 10);
}

/** Tra trạng thái giấy tờ trong CSDL quốc gia về dân cư (C05, qua C06/VNeID khi có DEP-06).
 *  LOST / REVOKED: giấy tờ đã khai báo mất hoặc bị thu hồi – dấu hiệu mạo danh mạnh. */
export async function nationalIdCheck(idNumber: string): Promise<"VALID" | "LOST" | "REVOKED"> {
  return breakers.national.call(async () => {
    const f = SANDBOX[idNumber]?.id_status;
    if (f === "UNAVAILABLE") throw new AdapterError("NATIONAL_DB", "UNAVAILABLE");
    return f ?? "VALID";
  });
}

/** Notification Service mock: số 0900000000 luôn gửi lỗi để test retry / dead-letter (C08) */
export function sendNotification(recipient: string | null): boolean {
  return recipient !== "0900000000";
}
