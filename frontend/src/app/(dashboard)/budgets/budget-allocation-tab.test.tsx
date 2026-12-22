import * as XLSX from "xlsx";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BudgetAllocationTab } from "./budget-allocation-tab";
import { BudgetProgramsTable } from "../settings/budget-programs-table";

const mockPreviewMutateAsync = vi.fn();
const mockCreateRoundMutateAsync = vi.fn();
const mockCreateProgramMutateAsync = vi.fn();
const mockUseListBudgetCodes = vi.fn();

vi.mock("@/lib/api/generated/budgets/budgets", () => ({
  useListBudgetCodes: (params?: { fiscalYear?: number }) => mockUseListBudgetCodes(params),
}));

vi.mock("@/lib/api/budget-allocation-hooks", () => ({
  useBudgetAllocationRounds: vi.fn(),
  useBudgetAllocationSummary: vi.fn(() => ({ data: { items: [] }, isLoading: false })),
  useBudgetAllocationRoundDetail: vi.fn(() => ({ data: undefined, isLoading: false })),
  usePreviewBudgetAllocation: () => ({
    mutateAsync: mockPreviewMutateAsync,
    isPending: false,
  }),
  useCreateBudgetAllocationRound: () => ({
    mutateAsync: mockCreateRoundMutateAsync,
    isPending: false,
  }),
  useDeleteBudgetAllocationRound: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useBudgetPrograms: vi.fn(),
  useCreateBudgetProgram: () => ({
    mutateAsync: mockCreateProgramMutateAsync,
    isPending: false,
  }),
  useUpdateBudgetProgram: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useDeleteBudgetProgram: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
}));

describe("BudgetAllocationTab & BudgetProgramsTable", () => {
  let queryClient: QueryClient;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    mockUseListBudgetCodes.mockReturnValue({
      data: {
        status: 200,
        data: [
          {
            id: "bc-2570",
            code: "เงินทุนหมุนเวียน",
            name: "เงินทุนหมุนเวียน",
            fiscalYear: 2570,
            description: "งบค่าสาธารณูปโภค",
            isActive: true,
          },
        ],
      },
      isLoading: false,
    });

    const hooks = await import("@/lib/api/budget-allocation-hooks");
    vi.mocked(hooks.useBudgetAllocationRounds).mockReturnValue({
      data: {
        fiscalYear: 2570,
        rounds: [
          {
            id: "round-1",
            fiscalYear: 2570,
            roundName: "งวดที่ 1",
            budgetCodeId: "bc-2570",
            budgetCode: "เงินทุนหมุนเวียน",
            sourceFilename: "round1.xlsx",
            totalAmount: 100000,
            itemCount: 2,
            deptItemCount: 1,
            programItemCount: 1,
            createdAt: "2026-10-15T08:00:00Z",
          },
        ],
        totalAccumulated: 100000,
        departmentAccumulated: 60000,
        programAccumulated: 40000,
        suggestedNextRound: "งวดที่ 2",
      },
      isLoading: false,
    } as any);

    vi.mocked(hooks.useBudgetPrograms).mockReturnValue({
      data: [
        {
          id: "prog-1",
          fiscalYear: 2570,
          programType: "โครงการ",
          name: "โครงการพัฒนาเกษตรกรรมยั่งยืน",
          description: "งบโครงการหลัก",
          isActive: true,
          createdAt: "2026-10-01T00:00:00Z",
          updatedAt: "2026-10-01T00:00:00Z",
        },
      ],
      isLoading: false,
      error: null,
    } as any);
  });

  it("displays historical rounds, suggested next round name, and Excel preview with auto-add programs", async () => {
    const user = userEvent.setup();

    mockPreviewMutateAsync.mockResolvedValue({
      matched: [
        {
          targetType: "department",
          targetId: "dept-ict",
          targetCode: "ศทส.",
          targetName: "ศูนย์เทคโนโลยีสารสนเทศและการสื่อสาร",
          sourceLabel: "ศทส.",
          amount: 34005,
          previousAccumulated: 60000,
          newAccumulated: 94005,
          rowNumbers: [1],
        },
        {
          targetType: "program",
          targetId: "",
          targetName: "โครงการพัฒนาเกษตรกรรมยั่งยืน",
          programType: "โครงการ",
          sourceLabel: "โครงการพัฒนาเกษตรกรรมยั่งยืน",
          amount: 345679,
          previousAccumulated: 0,
          newAccumulated: 345679,
          rowNumbers: [4],
          isNewProgram: true,
        },
      ],
      unmatchedDepartments: [
        { rowNumber: 5, label: "ผปง.", amount: 25000 },
      ],
      unmatchedPrograms: [],
      skipped: [
        {
          rowNumber: 2,
          label: "กิจกรรมพัฒนาเกษตรทฤษฎีใหม่",
          amountRaw: "-",
          reason: "ไม่มีจำนวนเงินหรือเป็นสัญลักษณ์ขีด (-)",
        },
      ],
      summary: {
        fiscalYear: 2570,
        matchedCount: 2,
        matchedDeptCount: 1,
        matchedProgramCount: 1,
        newProgramCount: 1,
        unmatchedDeptCount: 1,
        unmatchedProgramCount: 0,
        skippedCount: 1,
        importTotalAmount: 379684,
        importDeptAmount: 34005,
        importProgramAmount: 345679,
        unmatchedTotalAmount: 25000,
        previousYearTotal: 100000,
        newYearTotal: 479684,
      },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <BudgetAllocationTab />
      </QueryClientProvider>,
    );

    // Past round visible & next round auto-suggested
    expect(screen.getByText("งวดที่ 1")).toBeInTheDocument();
    const roundInput = screen.getByLabelText(/ชื่องวดจัดสรร/);
    expect(roundInput).toHaveValue("งวดที่ 2");

    // Upload an Excel workbook
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ["ศทส.", "34,005"],
      ["กิจกรรมพัฒนาเกษตรทฤษฎีใหม่", "-"],
      ["กตน.", ""],
      ["โครงการพัฒนาเกษตรกรรมยั่งยืน", "345679"],
      ["ผปง.", "25,000"],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
    const arr = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    const file = new File([arr], "alloc_r2.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    Object.defineProperty(file, "arrayBuffer", {
      value: () => Promise.resolve(arr),
    });

    const fileInput = document.getElementById("budget-excel-input") as HTMLInputElement;
    await user.upload(fileInput, file);

    await waitFor(() => {
      expect(mockPreviewMutateAsync).toHaveBeenCalledTimes(1);
    });

    // Shows matched dept, auto-add program badge, unmatched department, and skipped summary
    expect(screen.getByText("ศทส.")).toBeInTheDocument();
    expect(screen.getByText("ผปง.")).toBeInTheDocument();
    expect(screen.getByText("โครงการพัฒนาเกษตรกรรมยั่งยืน")).toBeInTheDocument();
    expect(screen.getByText("สร้างใหม่อัตโนมัติ")).toBeInTheDocument();
    expect(screen.getByText(/ดูรายการที่ถูกข้ามโดยอัตโนมัติ \(1 แถว\)/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^เพิ่มลงฐานข้อมูล$/ })).not.toBeInTheDocument();
  });

  it("renders BudgetProgramsTable with existing programs and opens add dialog", async () => {
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={queryClient}>
        <BudgetProgramsTable />
      </QueryClientProvider>,
    );

    expect(screen.getByText("โครงการพัฒนาเกษตรกรรมยั่งยืน")).toBeInTheDocument();
    expect(screen.getByText("พ.ศ. 2570")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /เพิ่มแผนงาน\/ผลผลิต\/โครงการ\/กิจกรรม/ }));
    expect(screen.getByText(/ลงทะเบียนชื่อแผนงาน ผลผลิต โครงการ หรือกิจกรรมไว้ในฐานข้อมูล/)).toBeInTheDocument();
    expect(screen.getByLabelText("ผลผลิต")).toBeInTheDocument();
  });

  it("blocks submission and displays warning when selected fiscal year has no active budget code", async () => {
    const user = userEvent.setup();
    mockUseListBudgetCodes.mockReturnValue({
      data: { status: 200, data: [] },
      isLoading: false,
    });
    mockPreviewMutateAsync.mockResolvedValue({
      matched: [
        {
          targetType: "department",
          targetId: "dept-ict",
          targetCode: "ศทส.",
          targetName: "ศูนย์เทคโนโลยีสารสนเทศและการสื่อสาร",
          sourceLabel: "ศทส.",
          amount: 34005,
          previousAccumulated: 0,
          newAccumulated: 34005,
          rowNumbers: [1],
        },
      ],
      unmatchedDepartments: [],
      unmatchedPrograms: [],
      skipped: [],
      summary: {
        fiscalYear: 2570,
        matchedCount: 1,
        matchedDeptCount: 1,
        matchedProgramCount: 0,
        newProgramCount: 0,
        unmatchedDeptCount: 0,
        unmatchedProgramCount: 0,
        skippedCount: 0,
        importTotalAmount: 34005,
        importDeptAmount: 34005,
        importProgramAmount: 0,
        unmatchedTotalAmount: 0,
        previousYearTotal: 0,
        newYearTotal: 34005,
      },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <BudgetAllocationTab />
      </QueryClientProvider>,
    );

    expect(screen.getByText(/ยังไม่ได้ตั้งรหัสงบประมาณสำหรับปีงบประมาณ/)).toBeInTheDocument();

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([["ศทส.", "34,005"]]);
    XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
    const arr = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    const file = new File([arr], "alloc.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    Object.defineProperty(file, "arrayBuffer", {
      value: () => Promise.resolve(arr),
    });

    const fileInput = document.getElementById("budget-excel-input") as HTMLInputElement;
    await user.upload(fileInput, file);

    await waitFor(() => {
      expect(mockPreviewMutateAsync).toHaveBeenCalledTimes(1);
    });

    const submitBtn = screen.getByRole("button", { name: /ยืนยันนำเข้างวด/ });
    expect(submitBtn).toBeDisabled();
  });
});
