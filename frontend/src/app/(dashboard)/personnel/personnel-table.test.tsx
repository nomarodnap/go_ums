import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PersonnelTable } from "./personnel-table";
import type { PersonnelDTO } from "@/lib/api/personnel-hooks";
import type { DepartmentDTO } from "@/lib/api/generated/model";

const mockUpdateMutateAsync = vi.fn();
const mockResetMutateAsync = vi.fn();

vi.mock("@/lib/api/personnel-hooks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/personnel-hooks")>();
  return {
    ...actual,
    useUpdatePersonnel: () => ({ mutateAsync: mockUpdateMutateAsync, isPending: false }),
    useSendPersonnelPasswordReset: () => ({ mutateAsync: mockResetMutateAsync, isPending: false }),
  };
});

const mockDepartments: DepartmentDTO[] = [
  {
    id: "dept-1",
    fullName: "ศูนย์เทคโนโลยีสารสนเทศและการสื่อสาร",
    shortName: "ศทส.",
    isActive: true,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  },
  {
    id: "dept-2",
    fullName: "กองบริหารการคลัง",
    shortName: "กค.",
    isActive: true,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  },
];

const mockPersonnel: PersonnelDTO[] = [
  {
    id: "u-admin",
    name: "สมชาย ผู้ดูแล",
    email: "admin@fisheries.go.th",
    emailVerified: true,
    role: "admin",
    roleName: "ผู้ดูแลระบบ",
    banned: false,
    departmentId: "dept-1",
    departmentName: "ศูนย์เทคโนโลยีสารสนเทศและการสื่อสาร",
    departmentShortName: "ศทส.",
    position: "ผู้อำนวยการศูนย์",
    phone: "0811111111",
    hasPassword: true,
    createdAt: "2026-01-01T00:00:00Z",
  },
  {
    id: "u-staff",
    name: "สมหญิง การคลัง",
    email: "finance@fisheries.go.th",
    emailVerified: false,
    role: "strategy_finance",
    roleName: "กองยุทธศาสตร์ฯ / การคลัง",
    banned: false,
    departmentId: "dept-2",
    departmentName: "กองบริหารการคลัง",
    departmentShortName: "กค.",
    position: "นักวิชาการเงินและบัญชีปฏิบัติการ",
    phone: "0822222222",
    hasPassword: false,
    createdAt: "2026-01-02T00:00:00Z",
  },
  {
    id: "u-banned",
    name: "สมศักดิ์ ระงับบัญชี",
    email: "banned@fisheries.go.th",
    emailVerified: true,
    role: "user",
    roleName: "ผู้ใช้งานทั่วไป",
    banned: true,
    departmentId: "dept-2",
    departmentName: "กองบริหารการคลัง",
    departmentShortName: "กค.",
    position: "เจ้าพนักงานธุรการ",
    phone: "0833333333",
    hasPassword: true,
    createdAt: "2026-01-03T00:00:00Z",
  },
];

describe("PersonnelTable", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("filters personnel by name, position, and department short name", () => {
    render(
      <PersonnelTable
        personnel={mockPersonnel}
        departments={mockDepartments}
        roles={[]}
        currentUserId="u-admin"
        canManage={true}
        onEdit={vi.fn()}
      />,
    );

    expect(screen.getByText("สมชาย ผู้ดูแล")).toBeInTheDocument();
    expect(screen.getByText("สมหญิง การคลัง")).toBeInTheDocument();
    expect(screen.getByText("สมศักดิ์ ระงับบัญชี")).toBeInTheDocument();

    const searchInput = screen.getByRole("searchbox", { name: /ค้นหาบุคลากร/i });
    fireEvent.change(searchInput, { target: { value: "นักวิชาการเงิน" } });

    expect(screen.queryByText("สมชาย ผู้ดูแล")).not.toBeInTheDocument();
    expect(screen.getByText("สมหญิง การคลัง")).toBeInTheDocument();
    expect(screen.queryByText("สมศักดิ์ ระงับบัญชี")).not.toBeInTheDocument();
  });

  it("hides management action column when canManage is false (read-only role)", () => {
    render(
      <PersonnelTable
        personnel={mockPersonnel}
        departments={mockDepartments}
        roles={[]}
        currentUserId="u-staff"
        canManage={false}
        onEdit={vi.fn()}
      />,
    );

    expect(screen.queryByText("จัดการ")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /เปิดเมนูจัดการ/i })).not.toBeInTheDocument();
  });
});
