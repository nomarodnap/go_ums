import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { customInstance } from "./custom-instance";

export type TransferDirection = "ALLOCATE_TO_CHILD" | "RECALL_FROM_CHILD";
export type TransferStatus = "ACTIVE" | "VOIDED";

export interface TransferParentDepartment {
  id: string;
  shortName: string;
  fullName: string;
  childCount: number;
}

export interface TransferParentsResult {
  canSelectAnyParent: boolean;
  parents: TransferParentDepartment[];
}

export interface TransferBudgetCodeSummary {
  budgetCode: string;
  budgetCodeName: string;
  allocatedAmount: number;
  transferredAmount: number;
  netAmount: number;
}

export interface TransferChildRow {
  id: string;
  shortName: string;
  fullName: string;
  province: string;
  isActive: boolean;
  allocatedAmount: number;
  transferredFromParent: number;
  otherTransferredAmount: number;
  netAmount: number;
}

export interface TransferWorkspaceResult {
  fiscalYear: number;
  parent: TransferParentDepartment;
  budgetCodes: TransferBudgetCodeSummary[];
  selectedBudgetCode: string;
  summary?: TransferBudgetCodeSummary | null;
  children: TransferChildRow[];
}

export interface TransferRecordDTO {
  id: string;
  batchId: string;
  fiscalYear: number;
  budgetCode: string;
  budgetCodeName: string;
  parentDepartmentId: string;
  parentDepartmentName: string;
  parentShortName: string;
  childDepartmentId: string;
  childDepartmentName: string;
  childShortName: string;
  direction: TransferDirection;
  amount: number;
  note: string;
  status: TransferStatus;
  createdBy?: string | null;
  createdByName: string;
  createdAt: string;
  voidedBy?: string | null;
  voidedByName: string;
  voidedAt?: string | null;
  voidReason: string;
}

export interface BatchAllocateResult {
  batchId: string;
  createdCount: number;
  totalAmount: number;
  transfers: TransferRecordDTO[];
}

export interface TransferHistoryResult {
  items: TransferRecordDTO[];
}

export interface BatchAllocatePayload {
  fiscalYear: number;
  parentDepartmentId?: string;
  budgetCode: string;
  note?: string;
  items: Array<{
    childDepartmentId: string;
    amount: number;
  }>;
}

export interface RecallFromChildPayload {
  fiscalYear: number;
  parentDepartmentId?: string;
  budgetCode: string;
  childDepartmentId: string;
  amount: number;
  note?: string;
}

export interface VoidTransferPayload {
  id: string;
  reason?: string;
}

/**
 * Parses a numeric transfer input string (supporting commas and spaces).
 * Returns 0 when blank, NaN when invalid or <= 0, or a number rounded to 2 decimals.
 */
export function parseTransferAmountInput(raw: string): number {
  const trimmed = raw.trim();
  if (trimmed === "") return 0;
  const cleaned = trimmed.replace(/[\s,]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    return Number.NaN;
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) {
    return Number.NaN;
  }
  return Math.round(num * 100) / 100;
}

export function extractTransferErrorMessage(err: unknown): string {
  if (err && typeof err === "object") {
    const rec = err as Record<string, unknown>;
    if (rec.data && typeof rec.data === "object") {
      const data = rec.data as Record<string, unknown>;
      if (typeof data.detail === "string" && data.detail.trim()) return data.detail;
      if (typeof data.message === "string" && data.message.trim()) return data.message;
    }
    if (typeof rec.detail === "string" && rec.detail.trim()) return rec.detail;
    if (typeof rec.message === "string" && rec.message.trim()) return rec.message;
  }
  return err instanceof Error && err.message
    ? err.message
    : "เกิดข้อผิดพลาดในการทำรายการโอนงบประมาณ";
}

export const budgetTransferRootKey = ["budget-transfers"] as const;

export const budgetTransferParentsKey = [...budgetTransferRootKey, "parents"] as const;

export const budgetTransferWorkspaceKey = (params: {
  fiscalYear: number;
  parentDepartmentId?: string;
  budgetCode?: string;
}) =>
  [
    ...budgetTransferRootKey,
    "workspace",
    params.fiscalYear,
    params.parentDepartmentId || "",
    params.budgetCode || "",
  ] as const;

export const budgetTransferHistoryKey = (params: {
  fiscalYear?: number;
  parentDepartmentId?: string;
  budgetCode?: string;
  status?: string;
  direction?: string;
}) =>
  [
    ...budgetTransferRootKey,
    "history",
    params.fiscalYear ?? 0,
    params.parentDepartmentId || "",
    params.budgetCode || "",
    params.status || "ALL",
    params.direction || "ALL",
  ] as const;

export function useTransferParents(enabled = true) {
  return useQuery({
    queryKey: budgetTransferParentsKey,
    queryFn: async ({ signal }) => {
      const res = await customInstance<TransferParentsResult>({
        url: "/api/budget-transfers/parents",
        method: "GET",
        signal,
      });
      return res.data;
    },
    enabled,
  });
}

export function useTransferWorkspace(
  params: {
    fiscalYear: number;
    parentDepartmentId?: string;
    budgetCode?: string;
  },
  enabled = true,
) {
  return useQuery({
    queryKey: budgetTransferWorkspaceKey(params),
    queryFn: async ({ signal }) => {
      const res = await customInstance<TransferWorkspaceResult>({
        url: "/api/budget-transfers/workspace",
        method: "GET",
        params: {
          fiscalYear: params.fiscalYear,
          ...(params.parentDepartmentId
            ? { parentDepartmentId: params.parentDepartmentId }
            : {}),
          ...(params.budgetCode ? { budgetCode: params.budgetCode } : {}),
        },
        signal,
      });
      return res.data;
    },
    enabled: enabled && params.fiscalYear > 0 && Boolean(params.parentDepartmentId),
  });
}

export function useTransferHistory(
  params: {
    fiscalYear?: number;
    parentDepartmentId?: string;
    budgetCode?: string;
    status?: string;
    direction?: string;
  },
  enabled = true,
) {
  return useQuery({
    queryKey: budgetTransferHistoryKey(params),
    queryFn: async ({ signal }) => {
      const res = await customInstance<TransferHistoryResult>({
        url: "/api/budget-transfers/history",
        method: "GET",
        params: {
          ...(params.fiscalYear ? { fiscalYear: params.fiscalYear } : {}),
          ...(params.parentDepartmentId
            ? { parentDepartmentId: params.parentDepartmentId }
            : {}),
          ...(params.budgetCode ? { budgetCode: params.budgetCode } : {}),
          ...(params.status && params.status !== "ALL" ? { status: params.status } : {}),
          ...(params.direction && params.direction !== "ALL"
            ? { direction: params.direction }
            : {}),
        },
        signal,
      });
      return res.data;
    },
    enabled: enabled && Boolean(params.parentDepartmentId),
  });
}

function invalidateBudgetTransferCaches(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: budgetTransferRootKey });
  queryClient.invalidateQueries({ queryKey: ["/api/budgets"] });
  queryClient.invalidateQueries({ queryKey: ["/api/reports/budget"] });
}

export function useAllocateToChildren() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: BatchAllocatePayload) => {
      const res = await customInstance<BatchAllocateResult>({
        url: "/api/budget-transfers/allocate",
        method: "POST",
        data: payload,
      });
      return res.data;
    },
    onSuccess: () => {
      invalidateBudgetTransferCaches(queryClient);
    },
  });
}

export function useRecallFromChild() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: RecallFromChildPayload) => {
      const res = await customInstance<TransferRecordDTO>({
        url: "/api/budget-transfers/recall",
        method: "POST",
        data: payload,
      });
      return res.data;
    },
    onSuccess: () => {
      invalidateBudgetTransferCaches(queryClient);
    },
  });
}

export function useVoidTransfer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason }: VoidTransferPayload) => {
      const res = await customInstance<TransferRecordDTO>({
        url: `/api/budget-transfers/${id}/void`,
        method: "POST",
        data: { reason: reason || "" },
      });
      return res.data;
    },
    onSuccess: () => {
      invalidateBudgetTransferCaches(queryClient);
    },
  });
}
