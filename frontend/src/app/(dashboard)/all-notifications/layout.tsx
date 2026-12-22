import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "การแจ้งเตือนทุกหน่วยงานในระบบ | UMS",
  description: "ระบบบริหารจัดการค่าสาธารณูปโภค กรมประมง",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
