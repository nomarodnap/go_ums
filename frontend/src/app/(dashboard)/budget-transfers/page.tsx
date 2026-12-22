"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  ArrowLeftRight,
  Building2,
  History,
  Info,
  Loader2,
  Send,
  TrendingDown,
  Users,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { getCurrentThaiFiscalYearBE } from "@/lib/budget-excel-parser";
import {
  extractTransferErrorMessage,
  useAllocateToChildren,
  useTransferParents,
  useTransferWorkspace,
  type TransferChildRow,
  type TransferRecordDTO,
} from "@/lib/api/budget-transfer-hooks";
import { ChildDistributionTable } from "./child-distribution-table";
import { RecallBudgetDialog } from "./recall-budget-dialog";
import { TransferHistoryTable } from "./transfer-history-table";
import { VoidTransferDialog } from "./void-transfer-dialog";

function formatCurrency(val: number | undefined): string {
  const num = typeof val === "number" && Number.isFinite(val) ? val : 0;
  return new Intl.NumberFormat("th-TH", {
    style: "currency",
    currency: "THB",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export default function BudgetTransfersPage() {
  const currentFiscalYearBE = useMemo(() => getCurrentThaiFiscalYearBE(), []);
  const fiscalYearOptions = useMemo(
    () => [
      currentFiscalYearBE + 1,
      currentFiscalYearBE,
      currentFiscalYearBE - 1,
      currentFiscalYearBE - 2,
      currentFiscalYearBE - 3,
      currentFiscalYearBE - 4,
    ],
    [currentFiscalYearBE],
  );

  const [fiscalYear, setFiscalYear] = useState<number>(currentFiscalYearBE);
  const [selectedParentId, setSelectedParentId] = useState<string>("");
  const [selectedBudgetCode, setSelectedBudgetCode] = useState<string>("");
  const [resetTrigger, setResetTrigger] = useState(0);

  const [recallTarget, setRecallTarget] = useState<TransferChildRow | null>(null);
  const [voidTarget, setVoidTarget] = useState<TransferRecordDTO | null>(null);

  const { data: parentsData, isLoading: parentsLoading } = useTransferParents(true);
  const parents = parentsData?.parents ?? [];
  const canSelectAnyParent = Boolean(parentsData?.canSelectAnyParent);

  // Auto-select first eligible parent department
  useEffect(() => {
    if (parents.length === 0) {
      if (selectedParentId) setSelectedParentId("");
      return;
    }
    const stillValid = parents.some((p) => p.id === selectedParentId);
    if (!stillValid) {
      setSelectedParentId(parents[0].id);
      setSelectedBudgetCode("");
    }
  }, [parents, selectedParentId]);

  const {
    data: workspace,
    isLoading: workspaceLoading,
    isFetching: workspaceFetching,
  } = useTransferWorkspace(
    {
      fiscalYear,
      parentDepartmentId: selectedParentId,
      budgetCode: selectedBudgetCode || undefined,
    },
    Boolean(selectedParentId),
  );

  // Sync selected budget code to what the server resolved for this parent/year
  useEffect(() => {
    if (!workspace) return;
    if (workspace.selectedBudgetCode && workspace.selectedBudgetCode !== selectedBudgetCode) {
      setSelectedBudgetCode(workspace.selectedBudgetCode);
    } else if (!workspace.selectedBudgetCode && selectedBudgetCode) {
      setSelectedBudgetCode("");
    }
  }, [workspace, selectedBudgetCode]);

  const allocateMutation = useAllocateToChildren();

  const activeParent =
    parents.find((p) => p.id === selectedParentId) ?? workspace?.parent ?? null;
  const activeBudgetCodeSummary = workspace?.summary ?? null;
  const budgetCodes = workspace?.budgetCodes ?? [];
  const childrenRows = workspace?.children ?? [];

  const handleSubmitBatch = async (payload: {
    items: Array<{ childDepartmentId: string; amount: number }>;
    note: string;
  }) => {
    if (!selectedParentId || !selectedBudgetCode) return;
    try {
      const res = await allocateMutation.mutateAsync({
        fiscalYear,
        parentDepartmentId: selectedParentId,
        budgetCode: selectedBudgetCode,
        note: payload.note,
        items: payload.items,
      });
      setResetTrigger((prev) => prev + 1);
      toast.success(`แบ่งโอนงบประมาณให้ ${res.createdCount} หน่วยลูกสำเร็จ`, {
        description: `ยอดโอนรวม ${formatCurrency(res.totalAmount)} · อัปเดตยอดงบสุทธิแล้ว`,
      });
    } catch (err) {
      toast.error(extractTransferErrorMessage(err));
    }
  };

  return (
    <div className="flex-1 space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ArrowLeftRight className="h-7 w-7 text-primary" />
            <h1 className="text-3xl font-bold tracking-tight">โอนงบให้หน่วยลูก</h1>
          </div>
          <p className="text-muted-foreground mt-1">
            แบ่งโอนงบประมาณจากหน่วยงานแม่ไปยังหน่วยงานลูก (หน่วยฝากเบิก) ดึงงบคืน และตรวจสอบประวัติการโอนย้อนหลัง
          </p>
        </div>
        {workspaceFetching && !workspaceLoading && (
          <div className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>กำลังซิงก์ข้อมูลล่าสุด...</span>
          </div>
        )}
      </div>

      {/* Context Bar */}
      <Card className="border-border/60 shadow-sm">
        <CardContent className="pt-5">
          {parentsLoading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground py-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>กำลังโหลดข้อมูลหน่วยงานแม่...</span>
            </div>
          ) : parents.length === 0 ? (
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 py-2">
              <div className="flex items-start gap-3">
                <Info className="h-5 w-5 text-muted-foreground mt-0.5 shrink-0" />
                <div className="space-y-1">
                  <p className="font-medium text-foreground">
                    ไม่พบหน่วยงานแม่ที่มีหน่วยลูก (หน่วยฝากเบิก) ในระบบ
                  </p>
                  <p className="text-sm text-muted-foreground">
                    เฉพาะหน่วยงานที่มีหน่วยลูกผูกอยู่ในคอลัมน์ฝากเบิกกับหน่วยงานเท่านั้นจึงจะสามารถแบ่งโอนงบประมาณในหน้านี้ได้
                  </p>
                </div>
              </div>
              <Link href="/departments">
                <Button variant="outline" size="sm">
                  ไปหน้าจัดการหน่วยงาน
                </Button>
              </Link>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-12">
              {/* Fiscal Year */}
              <div className="md:col-span-3 space-y-1.5">
                <Label htmlFor="transfer-fy" className="text-xs font-medium text-muted-foreground">
                  ปีงบประมาณ (พ.ศ.)
                </Label>
                <Select
                  value={String(fiscalYear)}
                  onValueChange={(val) => {
                    if (val) {
                      setFiscalYear(parseInt(val, 10));
                      setSelectedBudgetCode("");
                    }
                  }}
                >
                  <SelectTrigger id="transfer-fy" className="w-full">
                    <SelectValue>{`ปีงบประมาณ พ.ศ. ${fiscalYear}`}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {fiscalYearOptions.map((yr) => (
                      <SelectItem key={yr} value={String(yr)}>
                        ปีงบประมาณ พ.ศ. {yr}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Parent Department */}
              <div className="md:col-span-4 space-y-1.5">
                <Label htmlFor="transfer-parent" className="text-xs font-medium text-muted-foreground">
                  หน่วยงานแม่ (เจ้าของงบประมาณ)
                </Label>
                {canSelectAnyParent ? (
                  <Select
                    value={selectedParentId}
                    onValueChange={(val) => {
                      if (val) {
                        setSelectedParentId(val);
                        setSelectedBudgetCode("");
                      }
                    }}
                  >
                    <SelectTrigger id="transfer-parent" className="w-full">
                      <SelectValue>
                        {activeParent
                          ? `${activeParent.shortName ? `${activeParent.shortName} · ` : ""}${activeParent.fullName} (${activeParent.childCount} หน่วยลูก)`
                          : "เลือกหน่วยงานแม่"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {parents.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.shortName ? `${p.shortName} · ` : ""}
                          {p.fullName} ({p.childCount} หน่วยลูก)
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <div className="flex items-center gap-2 h-9 px-3 rounded-md border bg-muted/40 text-sm">
                    <Building2 className="h-4 w-4 text-primary shrink-0" />
                    <span className="truncate font-medium">
                      {activeParent?.shortName ? `${activeParent.shortName} · ` : ""}
                      {activeParent?.fullName || "-"}
                    </span>
                    {activeParent && (
                      <Badge variant="secondary" className="ml-auto text-[11px] shrink-0">
                        {activeParent.childCount} หน่วยลูก
                      </Badge>
                    )}
                  </div>
                )}
              </div>

              {/* Budget Code */}
              <div className="md:col-span-5 space-y-1.5">
                <Label htmlFor="transfer-code" className="text-xs font-medium text-muted-foreground">
                  รหัสงบประมาณที่จะแบ่งโอน
                </Label>
                {budgetCodes.length === 0 ? (
                  <div className="flex items-center h-9 px-3 rounded-md border border-dashed text-xs text-muted-foreground">
                    {workspaceLoading
                      ? "กำลังโหลดรหัสงบประมาณ..."
                      : `ยังไม่มีงบประมาณจัดสรรของหน่วยงานนี้ในปี พ.ศ. ${fiscalYear}`}
                  </div>
                ) : (
                  <Select
                    value={selectedBudgetCode}
                    onValueChange={(val) => {
                      if (val) setSelectedBudgetCode(val);
                    }}
                  >
                    <SelectTrigger id="transfer-code" className="w-full">
                      <SelectValue>
                        {activeBudgetCodeSummary
                          ? `${activeBudgetCodeSummary.budgetCode}${activeBudgetCodeSummary.budgetCodeName ? ` — ${activeBudgetCodeSummary.budgetCodeName}` : ""} (คงเหลือ ${formatCurrency(activeBudgetCodeSummary.netAmount)})`
                          : "เลือกรหัสงบประมาณ"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {budgetCodes.map((bc) => (
                        <SelectItem key={bc.budgetCode} value={bc.budgetCode}>
                          {bc.budgetCode}
                          {bc.budgetCodeName ? ` — ${bc.budgetCodeName}` : ""} (คงเหลือ{" "}
                          {formatCurrency(bc.netAmount)})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Main Content */}
      {selectedParentId && (
        <>
          {workspaceLoading ? (
            <div className="flex items-center justify-center py-16 text-muted-foreground gap-2">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span>กำลังโหลดข้อมูลงบประมาณและรายชื่อหน่วยลูก...</span>
            </div>
          ) : (
            <>
              {/* 4 KPI Summary Cards */}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Card className="border-border/60 shadow-sm">
                  <CardHeader className="flex flex-row items-center justify-between pb-2">
                    <CardTitle className="text-xs font-medium text-muted-foreground">
                      งบจัดสรรของหน่วยแม่
                    </CardTitle>
                    <Wallet className="h-4 w-4 text-primary" />
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-bold tabular-nums">
                      {formatCurrency(activeBudgetCodeSummary?.allocatedAmount)}
                    </div>
                    <p className="text-xs text-muted-foreground mt-1 truncate">
                      {selectedBudgetCode
                        ? `รหัสงบ ${selectedBudgetCode}`
                        : `ปีงบประมาณ พ.ศ. ${fiscalYear}`}
                    </p>
                  </CardContent>
                </Card>

                <Card className="border-border/60 shadow-sm">
                  <CardHeader className="flex flex-row items-center justify-between pb-2">
                    <CardTitle className="text-xs font-medium text-muted-foreground">
                      โอนเปลี่ยนแปลงสุทธิ
                    </CardTitle>
                    <TrendingDown className="h-4 w-4 text-amber-600" />
                  </CardHeader>
                  <CardContent>
                    <div
                      className={cn(
                        "text-2xl font-bold tabular-nums",
                        (activeBudgetCodeSummary?.transferredAmount ?? 0) < 0
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-foreground",
                      )}
                    >
                      {formatCurrency(activeBudgetCodeSummary?.transferredAmount)}
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                      ยอดโอนให้หน่วยลูกหักลบยอดดึงคืน
                    </p>
                  </CardContent>
                </Card>

                <Card className="border-border/60 shadow-sm">
                  <CardHeader className="flex flex-row items-center justify-between pb-2">
                    <CardTitle className="text-xs font-medium text-muted-foreground">
                      งบสุทธิคงเหลือของหน่วยแม่
                    </CardTitle>
                    <ArrowLeftRight className="h-4 w-4 text-emerald-600" />
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                      {formatCurrency(activeBudgetCodeSummary?.netAmount)}
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                      วงเงินสูงสุดที่สามารถแบ่งโอนให้ลูกได้
                    </p>
                  </CardContent>
                </Card>

                <Card className="border-border/60 shadow-sm">
                  <CardHeader className="flex flex-row items-center justify-between pb-2">
                    <CardTitle className="text-xs font-medium text-muted-foreground">
                      หน่วยลูกในสังกัด
                    </CardTitle>
                    <Users className="h-4 w-4 text-blue-600" />
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-bold tabular-nums">
                      {childrenRows.length} หน่วยงาน
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                      เชื่อมโยงผ่านหน่วยฝากเบิก (deposit_unit)
                    </p>
                  </CardContent>
                </Card>
              </div>

              {/* Empty Budget Code Warning */}
              {budgetCodes.length === 0 ? (
                <Card className="border-dashed">
                  <CardContent className="py-10 flex flex-col items-center text-center gap-3">
                    <Wallet className="h-10 w-10 text-muted-foreground/50" />
                    <div className="space-y-1 max-w-md">
                      <p className="font-semibold text-foreground">
                        หน่วยงานนี้ยังไม่ได้รับจัดสรรงบประมาณในปีงบประมาณ พ.ศ. {fiscalYear}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        กรุณานำเข้างบประมาณจัดสรรรายงวดที่หน้า &ldquo;การจัดสรรงบประมาณ&rdquo; ก่อนเริ่มแบ่งโอนงบให้หน่วยลูก
                      </p>
                    </div>
                    {canSelectAnyParent && (
                      <Link href="/budgets">
                        <Button variant="outline" size="sm">
                          ไปหน้าการจัดสรรงบประมาณ
                        </Button>
                      </Link>
                    )}
                  </CardContent>
                </Card>
              ) : (
                <Tabs defaultValue="distribute" className="w-full">
                  <TabsList className="flex w-full sm:w-auto max-w-full overflow-x-auto justify-start h-auto p-1 gap-1">
                    <TabsTrigger value="distribute" className="gap-2 shrink-0 px-3 py-1.5">
                      <Send className="h-4 w-4" />
                      <span>แบ่งโอนงบให้หน่วยลูก</span>
                    </TabsTrigger>
                    <TabsTrigger value="history" className="gap-2 shrink-0 px-3 py-1.5">
                      <History className="h-4 w-4" />
                      <span>ประวัติการโอน</span>
                    </TabsTrigger>
                  </TabsList>

                  <TabsContent value="distribute" className="mt-5">
                    <ChildDistributionTable
                      fiscalYear={fiscalYear}
                      parentDepartmentId={selectedParentId}
                      budgetCode={selectedBudgetCode}
                      budgetCodeName={activeBudgetCodeSummary?.budgetCodeName}
                      parentNetBudget={activeBudgetCodeSummary?.netAmount ?? 0}
                      childrenRows={childrenRows}
                      isSubmitting={allocateMutation.isPending}
                      resetTrigger={resetTrigger}
                      onSubmitBatch={handleSubmitBatch}
                      onOpenRecall={(child) => setRecallTarget(child)}
                    />
                  </TabsContent>

                  <TabsContent value="history" className="mt-5">
                    <TransferHistoryTable
                      fiscalYear={fiscalYear}
                      parentDepartmentId={selectedParentId}
                      budgetCode={selectedBudgetCode}
                      onOpenVoid={(record) => setVoidTarget(record)}
                    />
                  </TabsContent>
                </Tabs>
              )}
            </>
          )}
        </>
      )}

      {/* Recall Dialog */}
      <RecallBudgetDialog
        open={Boolean(recallTarget)}
        onOpenChange={(open) => {
          if (!open) setRecallTarget(null);
        }}
        fiscalYear={fiscalYear}
        parentDepartmentId={selectedParentId}
        budgetCode={selectedBudgetCode}
        budgetCodeName={activeBudgetCodeSummary?.budgetCodeName}
        child={recallTarget}
      />

      {/* Void Dialog */}
      <VoidTransferDialog
        open={Boolean(voidTarget)}
        onOpenChange={(open) => {
          if (!open) setVoidTarget(null);
        }}
        transfer={voidTarget}
      />
    </div>
  );
}
