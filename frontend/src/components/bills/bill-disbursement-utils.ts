import type { DepartmentBudgetBalancesDTO } from "@/lib/api/budget-balance-hooks";

export const DISBURSEMENT_FUND_OPTIONS = [
  "งบประมาณ",
  "เงินทุนหมุนเวียน",
  "เงินนอกงบประมาณอื่นๆ",
  "เงินสมทบ",
] as const;

export type DisbursementFundSource = (typeof DISBURSEMENT_FUND_OPTIONS)[number];

export interface BillDisbursementRecord {
  id?: string;
  fundSource: string;
  paymentDate?: string | null;
  costCenterCode?: string | null;
  budgetCode?: string | null;
  paymentDocNumber?: string | null;
  docType?: string | null;
  accountCode?: string | null;
  paidAmount: number;
  attachmentDirectPayment?: string | null;
  attachmentKtbReport?: string | null;
  sortOrder?: number;
}

export interface DisbursementDraft {
  id?: string;
  fundSource: DisbursementFundSource;
  paymentDate: string;
  budgetCode: string;
  paymentDocNumber: string;
  docType: string;
  paidAmount: string;
  file: File | null;
  existingAttachmentUrl: string | null;
}

export function isCanonicalFundSource(val: unknown): val is DisbursementFundSource {
  return (
    typeof val === "string" &&
    (DISBURSEMENT_FUND_OPTIONS as readonly string[]).includes(val.trim())
  );
}

export function toSatang(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100);
}

export function fromSatang(satang: number): number {
  return satang / 100;
}

export function parseAmountInput(raw: string | number | null | undefined): number {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : 0;
  }
  if (!raw) return 0;
  const cleaned = String(raw).replace(/[\s,]/g, "").trim();
  if (!cleaned) return 0;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function createEmptyDisbursementDraft(
  fundSource: DisbursementFundSource,
  defaults?: Partial<DisbursementDraft>,
): DisbursementDraft {
  return {
    id: defaults?.id,
    fundSource,
    paymentDate: defaults?.paymentDate ?? "",
    budgetCode: defaults?.budgetCode ?? "",
    paymentDocNumber: defaults?.paymentDocNumber ?? "",
    docType: defaults?.docType ?? "",
    paidAmount: defaults?.paidAmount ?? "",
    file: defaults?.file ?? null,
    existingAttachmentUrl: defaults?.existingAttachmentUrl ?? null,
  };
}

export function createInitialDraftsMap(
  initialItems?: DisbursementDraft[],
): Record<DisbursementFundSource, DisbursementDraft> {
  const map: Record<DisbursementFundSource, DisbursementDraft> = {
    งบประมาณ: createEmptyDisbursementDraft("งบประมาณ"),
    เงินทุนหมุนเวียน: createEmptyDisbursementDraft("เงินทุนหมุนเวียน"),
    เงินนอกงบประมาณอื่นๆ: createEmptyDisbursementDraft("เงินนอกงบประมาณอื่นๆ"),
    เงินสมทบ: createEmptyDisbursementDraft("เงินสมทบ"),
  };
  if (initialItems) {
    for (const item of initialItems) {
      map[item.fundSource] = item;
    }
  }
  return map;
}

function toDateInputString(isoOrDate?: string | Date | null): string {
  if (!isoOrDate) return "";
  if (typeof isoOrDate === "string") {
    const trimmed = isoOrDate.trim();
    if (!trimmed) return "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? "" : d.toISOString().split("T")[0];
  }
  return Number.isNaN(isoOrDate.getTime()) ? "" : isoOrDate.toISOString().split("T")[0];
}

export function orderSelectedFunds(
  selected: DisbursementFundSource[],
): DisbursementFundSource[] {
  return DISBURSEMENT_FUND_OPTIONS.filter((f) => selected.includes(f));
}

export function normalizeInitialDisbursements(bill?: {
  paymentStatus?: string | null;
  fundSource?: string | null;
  paymentDate?: string | Date | null;
  budgetCode?: string | null;
  paymentDocNumber?: string | null;
  docType?: string | null;
  paidAmount?: number | string | null;
  invoiceAmount?: number | string | null;
  attachmentDirectPayment?: string | null;
  attachmentKtbReport?: string | null;
  disbursements?: BillDisbursementRecord[] | null;
}): {
  selectedFunds: DisbursementFundSource[];
  draftsByFund: Record<DisbursementFundSource, DisbursementDraft>;
} {
  const drafts: DisbursementDraft[] = [];

  if (bill?.disbursements && bill.disbursements.length > 0) {
    for (const d of bill.disbursements) {
      const fs: DisbursementFundSource = isCanonicalFundSource(d.fundSource)
        ? (d.fundSource.trim() as DisbursementFundSource)
        : "งบประมาณ";
      if (drafts.some((existing) => existing.fundSource === fs)) continue;
      drafts.push(
        createEmptyDisbursementDraft(fs, {
          id: d.id,
          paymentDate: toDateInputString(d.paymentDate),
          budgetCode: d.budgetCode || "",
          paymentDocNumber: d.paymentDocNumber || "",
          docType: d.docType || "",
          paidAmount:
            d.paidAmount != null && Number.isFinite(Number(d.paidAmount))
              ? String(d.paidAmount)
              : "",
          existingAttachmentUrl:
            d.attachmentDirectPayment || d.attachmentKtbReport || null,
        }),
      );
    }
  } else if (bill?.paymentStatus === "PAID") {
    const fs: DisbursementFundSource = isCanonicalFundSource(bill.fundSource)
      ? (bill.fundSource.trim() as DisbursementFundSource)
      : "งบประมาณ";
    const paidNum =
      bill.paidAmount != null && bill.paidAmount !== ""
        ? Number(bill.paidAmount)
        : bill.invoiceAmount != null && bill.invoiceAmount !== ""
          ? Number(bill.invoiceAmount)
          : NaN;
    drafts.push(
      createEmptyDisbursementDraft(fs, {
        paymentDate: toDateInputString(bill.paymentDate),
        budgetCode: bill.budgetCode || "",
        paymentDocNumber: bill.paymentDocNumber || "",
        docType: bill.docType || "",
        paidAmount: Number.isFinite(paidNum) && paidNum > 0 ? String(paidNum) : "",
        existingAttachmentUrl:
          bill.attachmentDirectPayment || bill.attachmentKtbReport || null,
      }),
    );
  }

  const selectedFunds =
    drafts.length > 0
      ? orderSelectedFunds(drafts.map((d) => d.fundSource))
      : (["งบประมาณ"] as DisbursementFundSource[]);

  return {
    selectedFunds,
    draftsByFund: createInitialDraftsMap(drafts),
  };
}

export function computeDisbursementTotals(
  activeDrafts: DisbursementDraft[],
  invoiceAmount: number,
) {
  const invoiceSatang = toSatang(invoiceAmount);
  let totalPaidSatang = 0;
  let nonContributionSatang = 0;

  for (const d of activeDrafts) {
    const amt = parseAmountInput(d.paidAmount);
    const s = toSatang(amt);
    totalPaidSatang += s;
    if (d.fundSource !== "เงินสมทบ") {
      nonContributionSatang += s;
    }
  }

  const diffSatang = invoiceSatang - totalPaidSatang;
  return {
    invoiceAmount: fromSatang(invoiceSatang),
    totalPaid: fromSatang(totalPaidSatang),
    nonContributionTotal: fromSatang(nonContributionSatang),
    diffSatang,
    isExactMatch: invoiceSatang > 0 && diffSatang === 0,
    shortfall: diffSatang > 0 ? fromSatang(diffSatang) : 0,
    excess: diffSatang < 0 ? fromSatang(-diffSatang) : 0,
  };
}

export function computeRemainingForItem(
  activeDrafts: DisbursementDraft[],
  targetFundSource: DisbursementFundSource,
  invoiceAmount: number,
): number {
  const invoiceSatang = toSatang(invoiceAmount);
  let othersSatang = 0;
  for (const d of activeDrafts) {
    if (d.fundSource === targetFundSource) continue;
    othersSatang += toSatang(parseAmountInput(d.paidAmount));
  }
  const remSatang = Math.max(0, invoiceSatang - othersSatang);
  return fromSatang(remSatang);
}

/**
 * Returns normalized display records for detail dialogs/drawers (handling legacy bills gracefully).
 */
export function getDisplayDisbursements(bill?: {
  paymentStatus?: string | null;
  fundSource?: string | null;
  paymentDate?: string | Date | null;
  departmentCostCenter?: string | null;
  budgetCode?: string | null;
  paymentDocNumber?: string | null;
  docType?: string | null;
  accountCode?: string | null;
  paidAmount?: number | string | null;
  invoiceAmount?: number | string | null;
  attachmentDirectPayment?: string | null;
  attachmentKtbReport?: string | null;
  disbursements?: BillDisbursementRecord[] | null;
}): BillDisbursementRecord[] {
  if (!bill || bill.paymentStatus !== "PAID") return [];
  if (Array.isArray(bill.disbursements) && bill.disbursements.length > 0) {
    return bill.disbursements;
  }
  const fs = isCanonicalFundSource(bill.fundSource)
    ? bill.fundSource.trim()
    : "งบประมาณ";
  return [
    {
      fundSource: fs,
      paymentDate:
        bill.paymentDate instanceof Date
          ? bill.paymentDate.toISOString()
          : (bill.paymentDate ?? null),
      costCenterCode: bill.departmentCostCenter ?? null,
      budgetCode: bill.budgetCode ?? null,
      paymentDocNumber: bill.paymentDocNumber ?? null,
      docType: bill.docType ?? null,
      accountCode: bill.accountCode ?? null,
      paidAmount: parseAmountInput(bill.paidAmount ?? bill.invoiceAmount),
      attachmentDirectPayment: bill.attachmentDirectPayment ?? null,
      attachmentKtbReport: bill.attachmentKtbReport ?? null,
      sortOrder: 0,
    },
  ];
}

export interface BudgetBalanceCheckResult {
  hasBudgetData: boolean;
  budgetCode: string;
  netAmount: number;
  spentAmount: number;
  remainingAmount: number;
  requestedAmount: number;
  projectedRemaining: number;
  shortfall: number;
  isInsufficient: boolean;
  hasNoAllocation: boolean;
}

export function evaluateBudgetSufficiency(params: {
  selectedFunds: DisbursementFundSource[];
  budgetDraft?: DisbursementDraft;
  balances?: DepartmentBudgetBalancesDTO | null;
}): BudgetBalanceCheckResult | null {
  const { selectedFunds, budgetDraft, balances } = params;
  if (!selectedFunds.includes("งบประมาณ")) return null;
  if (!budgetDraft || !balances) return null;

  const code = (budgetDraft.budgetCode || "").trim();
  if (!code) return null;

  const match = (balances.items || []).find(
    (item) => (item.budgetCode || "").trim() === code,
  );
  const netSat = toSatang(match?.netAmount ?? 0);
  const spentSat = toSatang(match?.spentAmount ?? 0);
  const remSat = toSatang(match?.remainingAmount ?? 0);
  const reqSat = toSatang(parseAmountInput(budgetDraft.paidAmount));
  const hasNoAllocation = netSat <= 0;
  const isInsufficient = hasNoAllocation || reqSat > remSat;
  const shortfallSat = reqSat > remSat ? reqSat - remSat : 0;

  return {
    hasBudgetData: true,
    budgetCode: code,
    netAmount: fromSatang(netSat),
    spentAmount: fromSatang(spentSat),
    remainingAmount: fromSatang(remSat),
    requestedAmount: fromSatang(reqSat),
    projectedRemaining: fromSatang(remSat - reqSat),
    shortfall: fromSatang(shortfallSat),
    isInsufficient,
    hasNoAllocation,
  };
}
