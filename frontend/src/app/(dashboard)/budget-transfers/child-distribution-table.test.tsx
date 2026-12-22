import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ChildDistributionTable } from "./child-distribution-table";
import type { TransferChildRow } from "@/lib/api/budget-transfer-hooks";

const mockChildren: TransferChildRow[] = [
  {
    id: "child-1",
    shortName: "ด่านภูเก็ต",
    fullName: "ด่านตรวจประมงภูเก็ต",
    province: "ภูเก็ต",
    isActive: true,
    allocatedAmount: 0,
    transferredFromParent: 15000,
    otherTransferredAmount: 0,
    netAmount: 15000,
  },
  {
    id: "child-2",
    shortName: "วิทยุร้อยเอ็ด",
    fullName: "สถานีวิทยุกระจายเสียงกรมประมงจังหวัดร้อยเอ็ด",
    province: "ร้อยเอ็ด",
    isActive: true,
    allocatedAmount: 5000,
    transferredFromParent: 0,
    otherTransferredAmount: 0,
    netAmount: 5000,
  },
];

describe("ChildDistributionTable", () => {
  it("calculates live batch total and parent remaining balance, and blocks over-budget submission", () => {
    const onSubmitBatch = vi.fn();
    const onOpenRecall = vi.fn();

    render(
      <ChildDistributionTable
        fiscalYear={2570}
        parentDepartmentId="parent-1"
        budgetCode="07005302001002000000"
        budgetCodeName="งบดำเนินงาน"
        parentNetBudget={50000}
        childrenRows={mockChildren}
        isSubmitting={false}
        onSubmitBatch={onSubmitBatch}
        onOpenRecall={onOpenRecall}
      />,
    );

    const submitBtn = screen.getByRole("button", { name: /ยืนยันแบ่งโอนงบประมาณ/i });
    expect(submitBtn).toBeDisabled();

    // Recall button only enabled for child-1 (transferredFromParent > 0)
    const recallButtons = screen.getAllByRole("button", { name: /ดึงคืน/i });
    expect(recallButtons[0]).toBeEnabled();
    expect(recallButtons[1]).toBeDisabled();

    // Enter amounts within budget (20,000 + 10,000 = 30,000 <= 50,000)
    const inputs = screen.getAllByPlaceholderText("0.00");
    fireEvent.change(inputs[0], { target: { value: "20000" } });
    fireEvent.change(inputs[1], { target: { value: "10000" } });

    expect(screen.getByText(/30,000\.00/)).toBeInTheDocument();
    expect(submitBtn).toBeEnabled();

    // Enter amount exceeding parent net budget (45,000 + 10,000 = 55,000 > 50,000)
    fireEvent.change(inputs[0], { target: { value: "45000" } });
    expect(screen.getByText(/ยอดโอนรวมเกินงบสุทธิคงเหลือของหน่วยแม่/i)).toBeInTheDocument();
    expect(submitBtn).toBeDisabled();
  });
});
