"use client";

import { useQuery } from "@tanstack/react-query";
import { customInstance } from "./custom-instance";

export interface BudgetCodeBalanceDTO {
  budgetCode: string;
  budgetCodeName: string;
  allocatedAmount: number;
  transferredAmount: number;
  netAmount: number;
  spentAmount: number;
  remainingAmount: number;
}

export interface DepartmentBudgetBalancesDTO {
  departmentId: string;
  fiscalYearBE: number;
  totalAllocated: number;
  totalTransferred: number;
  totalNetBudget: number;
  totalSpent: number;
  totalRemaining: number;
  items: BudgetCodeBalanceDTO[];
}

export function useDepartmentBudgetBalances(params: {
  departmentId?: string;
  fiscalYear?: number;
  excludeBillId?: string;
}) {
  const departmentId = params.departmentId?.trim() || "";
  const fiscalYear = params.fiscalYear || 0;
  const excludeBillId = params.excludeBillId?.trim() || "";

  return useQuery<DepartmentBudgetBalancesDTO | null>({
    queryKey: [
      "/api/budgets/balances",
      departmentId,
      fiscalYear,
      excludeBillId,
    ],
    enabled: Boolean(departmentId),
    staleTime: 15_000,
    queryFn: async ({ signal }) => {
      const queryParams: Record<string, string | number> = {
        departmentId,
      };
      if (fiscalYear > 0) {
        queryParams.fiscalYear = fiscalYear;
      }
      if (excludeBillId) {
        queryParams.excludeBillId = excludeBillId;
      }
      const res = await customInstance<DepartmentBudgetBalancesDTO>({
        url: "/api/budgets/balances",
        method: "GET",
        params: queryParams,
        signal,
      });
      return res.data ?? null;
    },
  });
}
