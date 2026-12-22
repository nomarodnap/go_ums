"use client";

import { useState } from "react";
import { useListBudgets } from "@/lib/api/generated/budgets/budgets";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Wallet, Banknote, FileSpreadsheet, Loader2, CheckCircle2 } from "lucide-react";
import { SortableHeader, useTableSort } from "@/components/ui/sortable-header";
import { ExportExcelButton } from "@/components/ui/export-excel-button";
import { exportToExcel } from "@/lib/excel-export";
import { getCurrentThaiFiscalYearBE } from "@/lib/budget-excel-parser";
import { cn } from "@/lib/utils";
import type { BudgetDTO } from "@/lib/api/generated/model";
import { BudgetAllocationTab } from "./budget-allocation-tab";

type BudgetWithBalance = BudgetDTO & {
  netAmount?: number;
  spentAmount?: number;
  remainingAmount?: number;
};

export default function BudgetsPage() {
  const currentFiscalYearCE = getCurrentThaiFiscalYearBE() - 543;
  const fiscalYearOptions = [
    currentFiscalYearCE + 1,
    currentFiscalYearCE,
    currentFiscalYearCE - 1,
    currentFiscalYearCE - 2,
    currentFiscalYearCE - 3,
    currentFiscalYearCE - 4,
  ];
  const [selectedYear, setSelectedYear] = useState(currentFiscalYearCE);

  const { data: budgetsResponse, isLoading } = useListBudgets({
    fiscalYear: selectedYear,
  });
  const budgets: BudgetWithBalance[] =
    budgetsResponse?.status === 200 && Array.isArray(budgetsResponse.data)
      ? (budgetsResponse.data as BudgetWithBalance[])
      : [];

  const getNetAmount = (b: BudgetWithBalance) =>
    b.netAmount !== undefined
      ? Number(b.netAmount)
      : (b.allocatedAmount || 0) + (b.transferredAmount || 0);
  const getSpentAmount = (b: BudgetWithBalance) => Number(b.spentAmount || 0);
  const getRemainingAmount = (b: BudgetWithBalance) =>
    b.remainingAmount !== undefined
      ? Number(b.remainingAmount)
      : getNetAmount(b) - getSpentAmount(b);

  const formatCurrency = (val: number | undefined) => {
    if (val === undefined || isNaN(val)) return "฿0.00";
    return new Intl.NumberFormat("th-TH", {
      style: "currency",
      currency: "THB",
      minimumFractionDigits: 2,
    }).format(val);
  };

  const totalAllocated = budgets.reduce((acc, b) => acc + (b.allocatedAmount || 0), 0);
  const totalTransferred = budgets.reduce((acc, b) => acc + (b.transferredAmount || 0), 0);
  const totalSpent = budgets.reduce((acc, b) => acc + getSpentAmount(b), 0);
  const totalRemaining = budgets.reduce((acc, b) => acc + getRemainingAmount(b), 0);

  const { sortKey, sortOrder, handleSort, sortedData } = useTableSort(budgets, {
    comparators: {
      budgetCode: (a, b) =>
        (a.budgetCode || "").localeCompare(b.budgetCode || "", "th", { numeric: true }),
      name: (a, b) => (a.name || "").localeCompare(b.name || "", "th"),
      departmentName: (a, b) =>
        (a.departmentName || "").localeCompare(b.departmentName || "", "th"),
      allocatedAmount: (a, b) => (a.allocatedAmount || 0) - (b.allocatedAmount || 0),
      transferredAmount: (a, b) => (a.transferredAmount || 0) - (b.transferredAmount || 0),
      netAmount: (a, b) => getNetAmount(a) - getNetAmount(b),
      spentAmount: (a, b) => getSpentAmount(a) - getSpentAmount(b),
      remainingAmount: (a, b) => getRemainingAmount(a) - getRemainingAmount(b),
    },
  });

  const handleExportExcel = () => {
    exportToExcel({
      filename: `การจัดสรรงบประมาณ_${selectedYear + 543}`,
      sheetName: `งบประมาณ ${selectedYear + 543}`,
      data: sortedData,
      columns: [
        { header: "ลำดับ", transform: (_, i) => i + 1, width: 8 },
        { header: "รหัสงบประมาณ", key: "budgetCode", width: 20 },
        { header: "รายการงบประมาณ", key: "name", width: 35 },
        { header: "หน่วยงาน", transform: (b) => b.departmentName || "-", width: 30 },
        {
          header: "ปีงบประมาณ",
          transform: (b) => (b.fiscalYear ? b.fiscalYear + 543 : selectedYear + 543),
          width: 15,
        },
        {
          header: "งบประมาณจัดสรร (บาท)",
          transform: (b) => Number(b.allocatedAmount || 0),
          width: 24,
        },
        {
          header: "โอนเปลี่ยนแปลง/ถัวจ่าย (บาท)",
          transform: (b) => Number(b.transferredAmount || 0),
          width: 24,
        },
        {
          header: "งบประมาณสุทธิ (บาท)",
          transform: (b) => getNetAmount(b),
          width: 24,
        },
        {
          header: "เบิกจ่ายแล้วจากงบประมาณ (บาท)",
          transform: (b) => getSpentAmount(b),
          width: 26,
        },
        {
          header: "งบสุทธิคงเหลือ (บาท)",
          transform: (b) => getRemainingAmount(b),
          width: 24,
        },
      ],
    });
  };

  return (
    <div className="flex-1 space-y-6">
      {/* Page Header */}
      <div>
        <div className="flex items-center gap-2">
          <Wallet className="h-7 w-7 text-primary" />
          <h1 className="text-3xl font-bold tracking-tight">การจัดสรรงบประมาณ</h1>
        </div>
        <p className="text-muted-foreground mt-1">
          ตรวจสอบภาพรวมงบประมาณรายหน่วยงาน และนำเข้าสะสมงบประมาณรายงวดจากไฟล์ Excel
        </p>
      </div>

      {/* Unified Tabs (single horizontal scrollable row on small screens) */}
      <Tabs defaultValue="overview" className="w-full">
        <TabsList className="flex w-full sm:w-auto max-w-full overflow-x-auto justify-start h-auto p-1 gap-1">
          <TabsTrigger value="overview" className="gap-2 shrink-0 px-3 py-1.5">
            <Wallet className="h-4 w-4" />
            <span>ภาพรวมงบรายหน่วยงาน</span>
          </TabsTrigger>
          <TabsTrigger value="allocations" className="gap-2 shrink-0 px-3 py-1.5">
            <FileSpreadsheet className="h-4 w-4" />
            <span>นำเข้าจัดสรรงบรายงวด</span>
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Department Budgets Overview */}
        <TabsContent value="overview" className="mt-6 space-y-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <p className="text-sm text-muted-foreground">
              ยอดงบประมาณจัดสรรสะสม การโอนเปลี่ยนแปลง และงบประมาณสุทธิรายหน่วยงาน
            </p>
            <div className="flex items-center gap-2.5">
              <ExportExcelButton
                onExport={handleExportExcel}
                disabled={sortedData.length === 0}
              />
              <Select
                value={selectedYear.toString()}
                onValueChange={(val) => {
                  if (val) setSelectedYear(parseInt(val, 10));
                }}
              >
                <SelectTrigger className="w-[140px]">
                  <SelectValue>{`พ.ศ. ${selectedYear + 543}`}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {fiscalYearOptions.map((yr) => (
                    <SelectItem key={yr} value={String(yr)}>
                      พ.ศ. {yr + 543}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Summary Cards */}
          <div className="grid gap-4 sm:grid-cols-3">
            <Card className="border-border/60 shadow-sm">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  งบประมาณที่ได้รับจัดสรรรวม
                </CardTitle>
                <Wallet className="h-4 w-4 text-primary" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-foreground tabular-nums">
                  {formatCurrency(totalAllocated)}
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  ปีงบประมาณ พ.ศ. {selectedYear + 543}
                </p>
              </CardContent>
            </Card>

            <Card className="border-border/60 shadow-sm">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  งบประมาณโอนเปลี่ยนแปลงรวม
                </CardTitle>
                <Banknote className="h-4 w-4 text-blue-600" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-blue-600 tabular-nums">
                  {formatCurrency(totalTransferred)}
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  ยอดโอนเปลี่ยนแปลง/ถัวจ่าย
                </p>
              </CardContent>
            </Card>

            <Card className="border-border/60 shadow-sm">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  งบสุทธิคงเหลือรวม
                </CardTitle>
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              </CardHeader>
              <CardContent>
                <div
                  className={cn(
                    "text-2xl font-bold tabular-nums",
                    totalRemaining < 0
                      ? "text-destructive"
                      : "text-emerald-600 dark:text-emerald-400",
                  )}
                >
                  {formatCurrency(totalRemaining)}
                </div>
                <p className="text-xs text-muted-foreground mt-1 tabular-nums">
                  เบิกจ่ายแล้ว (งบประมาณ) {formatCurrency(totalSpent)}
                </p>
              </CardContent>
            </Card>
          </div>

          <div
            tabIndex={0}
            role="region"
            aria-label={`ตารางภาพรวมงบประมาณรายหน่วยงานปี พ.ศ. ${selectedYear + 543}`}
            className="rounded-xl border bg-card shadow-sm overflow-x-auto"
          >
            <Table>
              <TableHeader className="bg-muted/50">
                <TableRow>
                  <SortableHeader
                    sortKey="budgetCode"
                    currentSortKey={sortKey}
                    currentSortOrder={sortOrder}
                    onSort={handleSort}
                  >
                    รหัสงบประมาณ
                  </SortableHeader>
                  <SortableHeader
                    sortKey="name"
                    currentSortKey={sortKey}
                    currentSortOrder={sortOrder}
                    onSort={handleSort}
                  >
                    รายการงบประมาณ
                  </SortableHeader>
                  <SortableHeader
                    sortKey="departmentName"
                    currentSortKey={sortKey}
                    currentSortOrder={sortOrder}
                    onSort={handleSort}
                  >
                    หน่วยงาน
                  </SortableHeader>
                  <SortableHeader
                    align="right"
                    sortKey="allocatedAmount"
                    currentSortKey={sortKey}
                    currentSortOrder={sortOrder}
                    onSort={handleSort}
                  >
                    งบจัดสรร (บาท)
                  </SortableHeader>
                  <SortableHeader
                    align="right"
                    sortKey="transferredAmount"
                    currentSortKey={sortKey}
                    currentSortOrder={sortOrder}
                    onSort={handleSort}
                  >
                    งบโอนเปลี่ยนแปลง (บาท)
                  </SortableHeader>
                  <SortableHeader
                    align="right"
                    sortKey="netAmount"
                    currentSortKey={sortKey}
                    currentSortOrder={sortOrder}
                    onSort={handleSort}
                  >
                    งบรวมสุทธิ (บาท)
                  </SortableHeader>
                  <SortableHeader
                    align="right"
                    sortKey="spentAmount"
                    currentSortKey={sortKey}
                    currentSortOrder={sortOrder}
                    onSort={handleSort}
                  >
                    เบิกจ่ายแล้ว (บาท)
                  </SortableHeader>
                  <SortableHeader
                    align="right"
                    sortKey="remainingAmount"
                    currentSortKey={sortKey}
                    currentSortOrder={sortOrder}
                    onSort={handleSort}
                  >
                    งบสุทธิคงเหลือ (บาท)
                  </SortableHeader>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow>
                    <TableCell colSpan={8} className="h-32 text-center text-muted-foreground">
                      <div className="inline-flex items-center gap-2 text-sm">
                        <Loader2 className="h-4 w-4 animate-spin text-primary" />
                        <span>กำลังโหลดข้อมูลการจัดสรรงบประมาณ...</span>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : sortedData.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="h-36 text-center text-muted-foreground">
                      <div className="flex flex-col items-center justify-center gap-1.5">
                        <Wallet className="h-7 w-7 text-muted-foreground/40" />
                        <span className="text-sm">
                          ยังไม่มีข้อมูลการจัดสรรงบประมาณสำหรับปีงบประมาณ พ.ศ. {selectedYear + 543}
                        </span>
                        <span className="text-xs">
                          สามารถนำเข้าไฟล์ Excel ได้ที่แท็บ &quot;นำเข้าจัดสรรงบรายงวด&quot; ด้านบน
                        </span>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : (
                  sortedData.map((b) => {
                    const net = getNetAmount(b);
                    const spent = getSpentAmount(b);
                    const remaining = getRemainingAmount(b);
                    return (
                      <TableRow key={b.id} className="hover:bg-muted/40 transition-colors">
                        <TableCell className="font-mono font-medium text-xs">{b.budgetCode}</TableCell>
                        <TableCell className="font-medium text-sm">{b.name}</TableCell>
                        <TableCell className="text-sm">{b.departmentName || "-"}</TableCell>
                        <TableCell className="text-right font-semibold text-sm tabular-nums">
                          {formatCurrency(b.allocatedAmount)}
                        </TableCell>
                        <TableCell className="text-right text-sm text-muted-foreground tabular-nums">
                          {formatCurrency(b.transferredAmount)}
                        </TableCell>
                        <TableCell className="text-right font-semibold text-sm text-primary tabular-nums">
                          {formatCurrency(net)}
                        </TableCell>
                        <TableCell className="text-right text-sm text-muted-foreground tabular-nums">
                          {formatCurrency(spent)}
                        </TableCell>
                        <TableCell
                          className={cn(
                            "text-right font-bold text-sm tabular-nums",
                            remaining < 0
                              ? "text-destructive"
                              : remaining <= net * 0.2 && net > 0
                                ? "text-amber-600 dark:text-amber-400"
                                : "text-emerald-600 dark:text-emerald-400",
                          )}
                        >
                          {formatCurrency(remaining)}
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </TabsContent>

        {/* Tab 2: Multi-round Excel Allocation Import */}
        <TabsContent value="allocations" className="mt-6 space-y-4">
          <BudgetAllocationTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
