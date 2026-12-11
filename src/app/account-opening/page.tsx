import type { Metadata } from "next";
import { AccountOpeningApp } from "../ClientOnly";

export const metadata: Metadata = { title: "Mở tài khoản" };

export default function Page() {
  return <AccountOpeningApp />;
}
