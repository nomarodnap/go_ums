import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { DepartmentsTable } from "./departments-table";
import type { DepartmentDTO } from "@/lib/api/generated/model";

vi.mock("@/lib/api/generated/departments/departments", () => ({
  useToggleDepartmentStatus: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useCreateDepartment: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateDepartment: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

describe("DepartmentsTable deposit unit column", () => {
  it("displays the deposit unit column using the referenced department's shortName", () => {
    const queryClient = new QueryClient();
    const departments: DepartmentDTO[] = [
      {
        id: "dept-fin",
        costCenterCode: "0700500005",
        fullName: "กองบริหารการคลัง",
        shortName: "กค.",
        type: "central",
        isActive: true,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      },
      {
        id: "dept-ict",
        costCenterCode: "0700500009",
        fullName: "ศูนย์เทคโนโลยีสารสนเทศและการสื่อสาร",
        shortName: "ศทส.",
        depositUnit: "dept-fin",
        type: "central",
        isActive: true,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      },
      {
        id: "dept-no-short",
        fullName: "ด่านตรวจประมงมุกดาหาร",
        type: "regional",
        isActive: true,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      },
      {
        id: "dept-fallback",
        fullName: "หน่วยย่อยทดสอบ",
        depositUnit: "dept-no-short",
        type: "regional",
        isActive: true,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      },
    ];

    render(
      <QueryClientProvider client={queryClient}>
        <DepartmentsTable initialData={departments} users={[]} services={[]} />
      </QueryClientProvider>,
    );

    expect(screen.getByText("ฝากเบิกกับหน่วยงาน")).toBeInTheDocument();
    // Target with shortName displays its shortName ("กค.") with fullName tooltip
    const shortBadge = screen.getByTitle("กองบริหารการคลัง");
    expect(shortBadge).toHaveTextContent("กค.");
    // Target without shortName falls back cleanly to fullName
    const fallbackBadge = screen.getByTitle("ด่านตรวจประมงมุกดาหาร");
    expect(fallbackBadge).toHaveTextContent("ด่านตรวจประมงมุกดาหาร");
  });
});
