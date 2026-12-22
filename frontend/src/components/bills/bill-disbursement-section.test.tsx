import { useState } from "react";
import { describe, expect, it } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { BillDisbursementSection } from "./bill-disbursement-section";
import {
  createEmptyDisbursementDraft,
  type DisbursementDraft,
  type DisbursementFundSource,
} from "./bill-disbursement-utils";

function StatefulWrapper({
  invoiceAmount = 10000,
  maxReimbursableAmount = null,
  initialSelected = ["งบประมาณ"] as DisbursementFundSource[],
  initialBudgetCode = "",
  budgetBalances = null,
}: {
  invoiceAmount?: number;
  maxReimbursableAmount?: number | null;
  initialSelected?: DisbursementFundSource[];
  initialBudgetCode?: string;
  budgetBalances?: any;
}) {
  const [selectedFunds, setSelectedFunds] =
    useState<DisbursementFundSource[]>(initialSelected);
  const [draftsByFund, setDraftsByFund] = useState<
    Record<DisbursementFundSource, DisbursementDraft>
  >(() => ({
    งบประมาณ: createEmptyDisbursementDraft("งบประมาณ", {
      budgetCode: initialBudgetCode,
    }),
    เงินทุนหมุนเวียน: createEmptyDisbursementDraft("เงินทุนหมุนเวียน", {
      budgetCode: initialBudgetCode,
    }),
    เงินนอกงบประมาณอื่นๆ: createEmptyDisbursementDraft("เงินนอกงบประมาณอื่นๆ"),
    เงินสมทบ: createEmptyDisbursementDraft("เงินสมทบ"),
  }));

  return (
    <BillDisbursementSection
      selectedFunds={selectedFunds}
      draftsByFund={draftsByFund}
      onToggleFund={(fund) => {
        setSelectedFunds((prev) => {
          if (prev.includes(fund)) {
            if (prev.length <= 1) return prev;
            return prev.filter((f) => f !== fund);
          }
          return [...prev, fund];
        });
      }}
      onUpdateDraft={(fund, patch) => {
        setDraftsByFund((prev) => ({
          ...prev,
          [fund]: { ...prev[fund], ...patch },
        }));
      }}
      invoiceAmount={invoiceAmount}
      costCenterCode="0700500001"
      accountCode="5104020101"
      sortedBudgetCodes={[
        { id: "bc-1", code: "07005302001002000000", fiscalYear: 2570, description: "งบดำเนินงาน" },
      ]}
      maxReimbursableAmount={maxReimbursableAmount}
      budgetBalances={budgetBalances}
      fieldErrors={{}}
    />
  );
}

describe("BillDisbursementSection", () => {
  it("defaults to งบประมาณ and prevents unchecking the last remaining option", () => {
    render(<StatefulWrapper />);

    const budgetToggle = screen.getByRole("button", { name: /^งบประมาณ$/ });
    expect(budgetToggle).toHaveAttribute("aria-pressed", "true");

    // Clicking the only selected fund must keep it selected
    fireEvent.click(budgetToggle);
    expect(budgetToggle).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/ต้องเลือกประเภทการเบิกจ่ายอย่างน้อย 1 ประเภท/i)).toBeInTheDocument();
  });

  it("supports selecting multiple fund types, filling remaining amount, and validating exact sum", () => {
    render(<StatefulWrapper invoiceAmount={10000} />);

    // Add second fund type: เงินทุนหมุนเวียน
    fireEvent.click(screen.getByRole("button", { name: /^เงินทุนหมุนเวียน$/ }));
    expect(screen.getByRole("button", { name: /^เงินทุนหมุนเวียน$/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    const amountInputs = screen.getAllByPlaceholderText("0.00");
    expect(amountInputs).toHaveLength(2);

    // Fill 6000 in first card -> shortfall 4,000.00
    fireEvent.change(amountInputs[0], { target: { value: "6000" } });
    expect(screen.getByText(/ยังขาดอีก ฿4,000\.00/)).toBeInTheDocument();

    // Click "เติมยอดคงเหลือ" on second card -> exact match!
    const fillButtons = screen.getAllByRole("button", { name: /เติมยอดคงเหลือ/i });
    fireEvent.click(fillButtons[1]);
    expect(screen.getByText(/ยอดเบิกจ่ายรวมตรงกับยอดใบแจ้งหนี้พอดี/i)).toBeInTheDocument();

    // Push excess -> shows over-invoice warning
    fireEvent.change(amountInputs[1], { target: { value: "4500" } });
    expect(screen.getByText(/เกินยอดใบแจ้งหนี้/)).toBeInTheDocument();
  });

  it("checks mobile phone reimbursement ceiling only against non-เงินสมทบ funds", () => {
    render(<StatefulWrapper invoiceAmount={1500} maxReimbursableAmount={1000} />);

    fireEvent.click(screen.getByRole("button", { name: /^เงินสมทบ$/ }));
    const amountInputs = screen.getAllByPlaceholderText("0.00");

    // 1200 in งบประมาณ > 1000 ceiling -> shows phone limit warning
    fireEvent.change(amountInputs[0], { target: { value: "1200" } });
    fireEvent.change(amountInputs[1], { target: { value: "300" } });
    expect(screen.getByText(/เกินสิทธิที่เบิกจ่ายได้จริง/)).toBeInTheDocument();

    // Adjust to 1000 งบประมาณ + 500 เงินสมทบ = 1500 exact -> warning clears!
    fireEvent.change(amountInputs[0], { target: { value: "1000" } });
    fireEvent.change(amountInputs[1], { target: { value: "500" } });
    expect(screen.queryByText(/เกินสิทธิที่เบิกจ่ายได้จริง/)).not.toBeInTheDocument();
    expect(screen.getByText(/ยอดเบิกจ่ายรวมตรงกับยอดใบแจ้งหนี้พอดี/i)).toBeInTheDocument();
  });

  it("shows net remaining budget only inside งบประมาณ card, warns on insufficient balance, and supports quick-fill", () => {
    const balances = {
      departmentId: "dept-1",
      fiscalYearBE: 2570,
      totalAllocated: 10000,
      totalTransferred: 0,
      totalNetBudget: 10000,
      totalSpent: 7000,
      totalRemaining: 3000,
      items: [
        {
          budgetCode: "07005302001002000000",
          budgetCodeName: "งบดำเนินงาน",
          allocatedAmount: 10000,
          transferredAmount: 0,
          netAmount: 10000,
          spentAmount: 7000,
          remainingAmount: 3000,
        },
      ],
    };

    render(
      <StatefulWrapper
        invoiceAmount={5000}
        initialSelected={["งบประมาณ", "เงินทุนหมุนเวียน"]}
        initialBudgetCode="07005302001002000000"
        budgetBalances={balances}
      />,
    );

    // Remaining balance panel appears once (only inside งบประมาณ card)
    expect(screen.getAllByText(/งบสุทธิคงเหลือ \(รหัส 07005302001002000000\)/)).toHaveLength(1);
    expect(screen.getByText(/฿3,000\.00/)).toBeInTheDocument();

    const amountInputs = screen.getAllByPlaceholderText("0.00");
    // Enter 4500 in งบประมาณ (> 3000 remaining) -> insufficient alert & quick-fill button
    fireEvent.change(amountInputs[0], { target: { value: "4500" } });
    expect(screen.getByText(/งบสุทธิคงเหลือไม่เพียงพอ/)).toBeInTheDocument();
    expect(screen.getByText(/ขาดอีก ฿1,500\.00/)).toBeInTheDocument();

    // Click quick-fill button -> sets งบประมาณ to 3000.00 -> alert clears & projected remaining is 0.00
    fireEvent.click(screen.getByRole("button", { name: /ใช้ยอดตามงบคงเหลือ/ }));
    expect(screen.queryByText(/งบสุทธิคงเหลือไม่เพียงพอ/)).not.toBeInTheDocument();
    expect(screen.getByText(/หลังหักบิลนี้จะคงเหลือ ฿0\.00/)).toBeInTheDocument();
  });

  it("does not show budget insufficiency warning when งบประมาณ is not selected", () => {
    const balances = {
      departmentId: "dept-1",
      fiscalYearBE: 2570,
      totalAllocated: 0,
      totalTransferred: 0,
      totalNetBudget: 0,
      totalSpent: 0,
      totalRemaining: 0,
      items: [],
    };

    render(
      <StatefulWrapper
        invoiceAmount={5000}
        initialSelected={["เงินทุนหมุนเวียน"]}
        initialBudgetCode="07005302001002000000"
        budgetBalances={balances}
      />,
    );

    const amountInputs = screen.getAllByPlaceholderText("0.00");
    fireEvent.change(amountInputs[0], { target: { value: "5000" } });
    expect(screen.queryByText(/งบสุทธิคงเหลือไม่เพียงพอ/)).not.toBeInTheDocument();
  });
});
