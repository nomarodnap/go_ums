import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { customInstance } from "./custom-instance";
import type { ExcelImportRowInput } from "@/lib/budget-excel-parser";

export type BudgetProgramType = "แผนงาน" | "ผลผลิต" | "โครงการ" | "กิจกรรม";

export interface BudgetProgram {
  id: string;
  fiscalYear: number;
  programType: BudgetProgramType;
  name: string;
  description?: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AllocationPreviewMatchedItem {
  targetType: "department" | "program";
  targetId: string;
  targetCode?: string;
  targetName: string;
  programType?: string;
  sourceLabel: string;
  amount: number;
  previousAccumulated: number;
  newAccumulated: number;
  rowNumbers: number[];
  isNewProgram?: boolean;
}

export interface AllocationPreviewUnmatchedItem {
  rowNumber: number;
  label: string;
  amount: number;
  programType?: BudgetProgramType | "";
}

export interface AllocationPreviewSkippedItem {
  rowNumber: number;
  label: string;
  amountRaw: string;
  reason: string;
}

export interface AllocationPreviewSummary {
  fiscalYear: number;
  matchedCount: number;
  matchedDeptCount: number;
  matchedProgramCount: number;
  newProgramCount: number;
  unmatchedDeptCount: number;
  unmatchedProgramCount: number;
  skippedCount: number;
  importTotalAmount: number;
  importDeptAmount: number;
  importProgramAmount: number;
  unmatchedTotalAmount: number;
  previousYearTotal: number;
  newYearTotal: number;
}

export interface AllocationPreviewResult {
  matched: AllocationPreviewMatchedItem[];
  unmatchedDepartments: AllocationPreviewUnmatchedItem[];
  unmatchedPrograms: AllocationPreviewUnmatchedItem[];
  skipped: AllocationPreviewSkippedItem[];
  summary: AllocationPreviewSummary;
}

export interface AllocationRoundDTO {
  id: string;
  fiscalYear: number;
  roundName: string;
  budgetCodeId?: string | null;
  budgetCode?: string;
  budgetCodeName?: string;
  sourceFilename: string;
  totalAmount: number;
  itemCount: number;
  deptItemCount: number;
  programItemCount: number;
  createdBy?: string | null;
  createdByName?: string;
  createdAt: string;
}

export interface AllocationRoundItemDTO {
  id: string;
  roundId: string;
  fiscalYear: number;
  targetType: "department" | "program";
  targetId: string;
  targetCode?: string;
  targetName: string;
  programType?: string;
  sourceLabel: string;
  amount: number;
  createdAt: string;
}

export interface AllocationRoundDetail {
  round: AllocationRoundDTO;
  items: AllocationRoundItemDTO[];
}

export interface AllocationRoundsListResult {
  fiscalYear: number;
  rounds: AllocationRoundDTO[];
  totalAccumulated: number;
  departmentAccumulated: number;
  programAccumulated: number;
  suggestedNextRound: string;
}

export interface AllocationSummaryRow {
  targetType: "department" | "program";
  targetId: string;
  targetCode?: string;
  targetName: string;
  programType?: string;
  roundCount: number;
  totalAmount: number;
}

export interface AllocationFiscalSummary {
  fiscalYear: number;
  roundCount: number;
  totalAccumulated: number;
  departmentAccumulated: number;
  programAccumulated: number;
  items: AllocationSummaryRow[];
}

export interface CommitAllocationItemInput {
  targetType: "department" | "program";
  targetId?: string;
  programType?: string;
  sourceLabel: string;
  amount: number;
}

export const budgetProgramsQueryKey = ["/api/budgets/programs"] as const;
export const budgetAllocationRoundsQueryKey = (fiscalYear: number) =>
  ["/api/budgets/allocations/rounds", fiscalYear] as const;
export const budgetAllocationSummaryQueryKey = (fiscalYear: number) =>
  ["/api/budgets/allocations/summary", fiscalYear] as const;

export function useBudgetPrograms(params?: {
  fiscalYear?: number;
  programType?: string;
  activeOnly?: boolean;
}) {
  return useQuery({
    queryKey: [
      ...budgetProgramsQueryKey,
      params?.fiscalYear ?? 0,
      params?.programType ?? "",
      params?.activeOnly ?? false,
    ],
    queryFn: async ({ signal }) => {
      const res = await customInstance<BudgetProgram[]>({
        url: "/api/budgets/programs",
        method: "GET",
        params: {
          ...(params?.fiscalYear ? { fiscalYear: params.fiscalYear } : {}),
          ...(params?.programType ? { programType: params.programType } : {}),
          ...(params?.activeOnly ? { activeOnly: true } : {}),
        },
        signal,
      });
      return Array.isArray(res.data) ? res.data : [];
    },
  });
}

export function useCreateBudgetProgram() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      fiscalYear: number;
      programType?: BudgetProgramType;
      name: string;
      description?: string;
      isActive?: boolean;
    }) => {
      const res = await customInstance<BudgetProgram>({
        url: "/api/budgets/programs",
        method: "POST",
        data: payload,
      });
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: budgetProgramsQueryKey });
    },
  });
}

export function useUpdateBudgetProgram() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      data,
    }: {
      id: string;
      data: {
        fiscalYear?: number;
        programType?: BudgetProgramType;
        name?: string;
        description?: string;
        isActive?: boolean;
      };
    }) => {
      const res = await customInstance<BudgetProgram>({
        url: `/api/budgets/programs/${id}`,
        method: "PUT",
        data,
      });
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: budgetProgramsQueryKey });
    },
  });
}

export function useDeleteBudgetProgram() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await customInstance<boolean>({
        url: `/api/budgets/programs/${id}`,
        method: "DELETE",
      });
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: budgetProgramsQueryKey });
    },
  });
}

export function usePreviewBudgetAllocation() {
  return useMutation({
    mutationFn: async (payload: { fiscalYear: number; rows: ExcelImportRowInput[] }) => {
      const res = await customInstance<AllocationPreviewResult>({
        url: "/api/budgets/allocations/preview",
        method: "POST",
        data: payload,
      });
      return res.data;
    },
  });
}

export function useBudgetAllocationRounds(fiscalYear: number) {
  return useQuery({
    queryKey: budgetAllocationRoundsQueryKey(fiscalYear),
    queryFn: async ({ signal }) => {
      const res = await customInstance<AllocationRoundsListResult>({
        url: "/api/budgets/allocations/rounds",
        method: "GET",
        params: { fiscalYear },
        signal,
      });
      return res.data;
    },
    enabled: fiscalYear > 0,
  });
}

export function useBudgetAllocationRoundDetail(roundId: string | null) {
  return useQuery({
    queryKey: ["/api/budgets/allocations/rounds/detail", roundId],
    queryFn: async ({ signal }) => {
      const res = await customInstance<AllocationRoundDetail>({
        url: `/api/budgets/allocations/rounds/${roundId}`,
        method: "GET",
        signal,
      });
      return res.data;
    },
    enabled: Boolean(roundId),
  });
}

export function useCreateBudgetAllocationRound() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      fiscalYear: number;
      roundName: string;
      budgetCodeId: string;
      budgetCode?: string;
      sourceFilename?: string;
      items: CommitAllocationItemInput[];
    }) => {
      const res = await customInstance<AllocationRoundDetail>({
        url: "/api/budgets/allocations/rounds",
        method: "POST",
        data: payload,
      });
      return res.data;
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: budgetAllocationRoundsQueryKey(variables.fiscalYear) });
      queryClient.invalidateQueries({ queryKey: budgetAllocationSummaryQueryKey(variables.fiscalYear) });
      queryClient.invalidateQueries({ queryKey: budgetProgramsQueryKey });
      queryClient.invalidateQueries({ queryKey: ["/api/budgets"] });
      queryClient.invalidateQueries({ queryKey: ["/api/reports/budget"] });
    },
  });
}

export function useDeleteBudgetAllocationRound() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { id: string; fiscalYear: number }) => {
      const res = await customInstance<boolean>({
        url: `/api/budgets/allocations/rounds/${payload.id}`,
        method: "DELETE",
      });
      return res.data;
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: budgetAllocationRoundsQueryKey(variables.fiscalYear) });
      queryClient.invalidateQueries({ queryKey: budgetAllocationSummaryQueryKey(variables.fiscalYear) });
      queryClient.invalidateQueries({ queryKey: budgetProgramsQueryKey });
      queryClient.invalidateQueries({ queryKey: ["/api/budgets"] });
      queryClient.invalidateQueries({ queryKey: ["/api/reports/budget"] });
    },
  });
}

export function useBudgetAllocationSummary(fiscalYear: number, enabled = true) {
  return useQuery({
    queryKey: budgetAllocationSummaryQueryKey(fiscalYear),
    queryFn: async ({ signal }) => {
      const res = await customInstance<AllocationFiscalSummary>({
        url: "/api/budgets/allocations/summary",
        method: "GET",
        params: { fiscalYear },
        signal,
      });
      return res.data;
    },
    enabled: enabled && fiscalYear > 0,
  });
}
