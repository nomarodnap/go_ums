import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  DepartmentBudgetCard,
  type DashboardBudgetSummaryDTO,
} from "./department-budget-card";

const healthySummary: DashboardBudgetSummaryDTO = {
  fiscalYearBE: 2570,
  allocatedAmount: 150000,
  transferredAmount: -20000,
  netBudget: 130000,
  paidAmount: 42000,
  pendingAmount: 10000,
  spentAmount: 52000,
  remainingAmount: 78000,
  utilizationPct: 40,
  status: "HEALTHY",
  items: [
    {
      budgetCode: "07005302001002000000",
      budgetCodeName: "งบดำเนินงาน",
      allocatedAmount: 100000,
      transferredAmount: -20000,
      netAmount: 80000,
      spentAmount: 32000,
      remainingAmount: 48000,
    },
    {
      budgetCode: "เงินทุนหมุนเวียน",
      budgetCodeName: "เงินทุนหมุนเวียน",
      allocatedAmount: 50000,
      transferredAmount: 0,
      netAmount: 50000,
      spentAmount: 20000,
      remainingAmount: 30000,
    },
  ],
};

describe("DepartmentBudgetCard", () => {
  it("displays budget totals, utilization percent, per-code items, and transfer shortcut for parent dept", () => {
    render(
      <DepartmentBudgetCard
        summary={healthySummary}
        canTransferToChildren={true}
        canViewBudgets={true}
      />,
    );

    expect(screen.getByText("ปีงบประมาณ พ.ศ. 2570")).toBeInTheDocument();
    expect(screen.getByText("งบประมาณอยู่ในเกณฑ์ปกติ")).toBeInTheDocument();
    expect(screen.getByText("40.0%")).toBeInTheDocument();
    expect(screen.getByText("07005302001002000000")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /โอนงบให้หน่วยลูก/i })).toHaveAttribute(
      "href",
      "/budget-transfers",
    );
  });

  it("shows over-budget warning and hides transfer shortcut when user has no child departments", () => {
    const overSummary: DashboardBudgetSummaryDTO = {
      ...healthySummary,
      spentAmount: 145000,
      remainingAmount: -15000,
      utilizationPct: 111.5,
      status: "OVER_BUDGET",
    };

    render(
      <DepartmentBudgetCard
        summary={overSummary}
        canTransferToChildren={false}
        canViewBudgets={false}
      />,
    );

    expect(screen.getByText("เกินงบประมาณ")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/ค่าสาธารณูปโภคสะสมเกินงบประมาณสุทธิแล้ว/);
    expect(screen.queryByRole("link", { name: /โอนงบให้หน่วยลูก/i })).not.toBeInTheDocument();
  });

  it("renders empty state clearly when NO_BUDGET", () => {
    render(
      <DepartmentBudgetCard
        summary={{
          ...healthySummary,
          allocatedAmount: 0,
          transferredAmount: 0,
          netBudget: 0,
          spentAmount: 0,
          paidAmount: 0,
          pendingAmount: 0,
          remainingAmount: 0,
          utilizationPct: 0,
          status: "NO_BUDGET",
          items: [],
        }}
        canTransferToChildren={false}
        canViewBudgets={false}
      />,
    );

    expect(screen.getByText("ยังไม่ได้รับจัดสรรงบประมาณ")).toBeInTheDocument();
    expect(
      screen.getByText("ยังไม่ได้รับจัดสรรงบประมาณในปีงบประมาณ พ.ศ. 2570"),
    ).toBeInTheDocument();
  });
});
