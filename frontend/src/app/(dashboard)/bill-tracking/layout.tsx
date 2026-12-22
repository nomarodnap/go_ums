import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "ติดตามความคืบหน้า | ระบบบริหารจัดการค่าสาธารณูปโภค กรมประมง",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
