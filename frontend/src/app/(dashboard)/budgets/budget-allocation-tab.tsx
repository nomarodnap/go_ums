"use client";

import * as React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  FileSpreadsheet,
  FolderKanban,
  History,
  Layers,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
  Wallet,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  getCurrentThaiFiscalYearBE,
  parseBudgetWorkbook,
  type ParsedBudgetWorkbook,
} from "@/lib/budget-excel-parser";
import {
  type AllocationPreviewResult,
  type AllocationRoundDTO,
  useBudgetAllocationRoundDetail,
  useBudgetAllocationRounds,
  useBudgetAllocationSummary,
  useCreateBudgetAllocationRound,
  useDeleteBudgetAllocationRound,
  usePreviewBudgetAllocation,
} from "@/lib/api/budget-allocation-hooks";
import { useListBudgetCodes } from "@/lib/api/generated/budgets/budgets";

function formatBaht(val: number): string {
  return new Intl.NumberFormat("th-TH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(val || 0);
}

function formatThaiDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("th-TH", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function extractErrorMessage(err: unknown): string {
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
  return err instanceof Error && err.message ? err.message : "เกิดข้อผิดพลาดในการดำเนินการ";
}

export function BudgetAllocationTab() {
  const defaultFiscalYear = useMemo(() => getCurrentThaiFiscalYearBE(), []);
  const yearOptions = useMemo(
    () => [
      defaultFiscalYear + 1,
      defaultFiscalYear,
      defaultFiscalYear - 1,
      defaultFiscalYear - 2,
      defaultFiscalYear - 3,
      defaultFiscalYear - 4,
    ],
    [defaultFiscalYear],
  );

  const [fiscalYear, setFiscalYear] = useState<number>(defaultFiscalYear);
  const [historyView, setHistoryView] = useState<"rounds" | "summary">("rounds");
  const [selectedRoundId, setSelectedRoundId] = useState<string | null>(null);
  const [roundToDelete, setRoundToDelete] = useState<AllocationRoundDTO | null>(null);

  // Excel import state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [fileName, setFileName] = useState<string>("");
  const [workbook, setWorkbook] = useState<ParsedBudgetWorkbook | null>(null);
  const [selectedSheet, setSelectedSheet] = useState<string>("");
  const [selectedBudgetCodeId, setSelectedBudgetCodeId] = useState<string>("");
  const [roundName, setRoundName] = useState<string>("");
  const [roundNameTouched, setRoundNameTouched] = useState(false);
  const [preview, setPreview] = useState<AllocationPreviewResult | null>(null);
  const [matchedFilter, setMatchedFilter] = useState<"all" | "department" | "program">("all");
  const [showSkipped, setShowSkipped] = useState(false);
  const [confirmPartialOpen, setConfirmPartialOpen] = useState(false);

  const { data: roundsData, isLoading: isRoundsLoading } = useBudgetAllocationRounds(fiscalYear);
  const { data: budgetCodesRes, isLoading: isBudgetCodesLoading } = useListBudgetCodes({
    fiscalYear,
  });
  const activeBudgetCodes = useMemo(() => {
    const list =
      budgetCodesRes?.status === 200 && Array.isArray(budgetCodesRes.data)
        ? budgetCodesRes.data
        : [];
    return list.filter((bc) => bc.isActive !== false && bc.fiscalYear === fiscalYear);
  }, [budgetCodesRes, fiscalYear]);

  const selectedBudgetCodeObj = useMemo(
    () => activeBudgetCodes.find((bc) => bc.id === selectedBudgetCodeId) ?? null,
    [activeBudgetCodes, selectedBudgetCodeId],
  );
  const hasActiveBudgetCode = activeBudgetCodes.length > 0;

  // Sync selected budget code automatically with chosen fiscal year
  useEffect(() => {
    if (activeBudgetCodes.length === 0) {
      setSelectedBudgetCodeId("");
      return;
    }
    const stillValid = activeBudgetCodes.some((bc) => bc.id === selectedBudgetCodeId);
    if (!stillValid) {
      setSelectedBudgetCodeId(activeBudgetCodes[0].id);
    }
  }, [activeBudgetCodes, selectedBudgetCodeId]);

  const { data: summaryData, isLoading: isSummaryLoading } = useBudgetAllocationSummary(
    fiscalYear,
    historyView === "summary",
  );
  const { data: roundDetail, isLoading: isDetailLoading } =
    useBudgetAllocationRoundDetail(selectedRoundId);

  const previewMutation = usePreviewBudgetAllocation();
  const createRoundMutation = useCreateBudgetAllocationRound();
  const deleteRoundMutation = useDeleteBudgetAllocationRound();

  // Auto-suggest next round name when fiscal year or rounds change (unless user typed a custom name)
  useEffect(() => {
    if (!roundNameTouched && roundsData?.suggestedNextRound) {
      setRoundName(roundsData.suggestedNextRound);
    }
  }, [roundsData?.suggestedNextRound, roundNameTouched]);

  // Re-run preview whenever fiscalYear or selectedSheet changes while a workbook is loaded
  const runPreview = React.useCallback(
    async (fy: number, wb: ParsedBudgetWorkbook, sheetName: string) => {
      const rows = wb.sheets[sheetName] ?? [];
      if (rows.length === 0) {
        setPreview({
          matched: [],
          unmatchedDepartments: [],
          unmatchedPrograms: [],
          skipped: [],
          summary: {
            fiscalYear: fy,
            matchedCount: 0,
            matchedDeptCount: 0,
            matchedProgramCount: 0,
            newProgramCount: 0,
            unmatchedDeptCount: 0,
            unmatchedProgramCount: 0,
            skippedCount: 0,
            importTotalAmount: 0,
            importDeptAmount: 0,
            importProgramAmount: 0,
            unmatchedTotalAmount: 0,
            previousYearTotal: roundsData?.totalAccumulated ?? 0,
            newYearTotal: roundsData?.totalAccumulated ?? 0,
          },
        });
        return;
      }
      try {
        const res = await previewMutation.mutateAsync({ fiscalYear: fy, rows });
        setPreview(res);
      } catch (err) {
        toast.error(extractErrorMessage(err));
      }
    },
    [previewMutation, roundsData?.totalAccumulated],
  );

  const handleFiscalYearChange = (nextYearStr: string | null) => {
    if (!nextYearStr) return;
    const nextYear = parseInt(nextYearStr, 10);
    if (Number.isNaN(nextYear)) return;
    setFiscalYear(nextYear);
    setRoundNameTouched(false);
    if (workbook && selectedSheet) {
      void runPreview(nextYear, workbook, selectedSheet);
    }
  };

  const processFile = async (file: File) => {
    if (!file.name.match(/\.(xlsx|xls|csv)$/i)) {
      toast.error("รองรับเฉพาะไฟล์ Excel (.xlsx, .xls) หรือ .csv เท่านั้น");
      return;
    }
    try {
      const buffer = await file.arrayBuffer();
      const parsed = parseBudgetWorkbook(buffer);
      if (parsed.sheetNames.length === 0) {
        toast.error("ไม่พบชีตข้อมูลในไฟล์ Excel ที่เลือก");
        return;
      }
      const initialSheet = parsed.sheetNames[0];
      setFileName(file.name);
      setWorkbook(parsed);
      setSelectedSheet(initialSheet);
      setShowSkipped(false);
      await runPreview(fiscalYear, parsed, initialSheet);
      toast.success(`อ่านไฟล์ "${file.name}" เรียบร้อยแล้ว`);
    } catch (err) {
      toast.error(`ไม่สามารถอ่านไฟล์ Excel ได้: ${extractErrorMessage(err)}`);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void processFile(file);
    }
  };

  const handleSheetChange = (sheetName: string | null) => {
    if (!sheetName || !workbook) return;
    setSelectedSheet(sheetName);
    void runPreview(fiscalYear, workbook, sheetName);
  };

  const handleClearFile = () => {
    setFileName("");
    setWorkbook(null);
    setSelectedSheet("");
    setPreview(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const duplicateRoundName = useMemo(() => {
    const clean = roundName.trim().toLowerCase();
    if (!clean || !roundsData?.rounds) return false;
    return roundsData.rounds.some((r) => r.roundName.trim().toLowerCase() === clean);
  }, [roundName, roundsData?.rounds]);

  const executeCommit = async () => {
    if (!preview || preview.matched.length === 0) return;
    if (!selectedBudgetCodeObj) {
      toast.error(
        `ยังไม่ได้ตั้งรหัสงบประมาณสำหรับปีงบประมาณ พ.ศ. ${fiscalYear} กรุณาเพิ่มที่แท็บรหัสงบประมาณก่อน`,
      );
      return;
    }
    try {
      await createRoundMutation.mutateAsync({
        fiscalYear,
        roundName: roundName.trim(),
        budgetCodeId: selectedBudgetCodeObj.id,
        budgetCode: selectedBudgetCodeObj.code,
        sourceFilename: fileName,
        items: preview.matched.map((item) => ({
          targetType: item.targetType,
          targetId: item.targetId || undefined,
          programType: item.programType || undefined,
          sourceLabel: item.sourceLabel,
          amount: item.amount,
        })),
      });
      toast.success(
        `บันทึก "${roundName.trim()}" (${selectedBudgetCodeObj.code}) ปีงบประมาณ พ.ศ. ${fiscalYear} เรียบร้อยแล้ว (${preview.matched.length} รายการ)`,
      );
      handleClearFile();
      setRoundNameTouched(false);
      setConfirmPartialOpen(false);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const handleSubmitImport = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!hasActiveBudgetCode || !selectedBudgetCodeObj) {
      toast.error(
        `ไม่พบรหัสงบประมาณสำหรับปีงบประมาณ พ.ศ. ${fiscalYear} กรุณาเพิ่มรหัสงบประมาณที่แท็บ "รหัสงบประมาณ" ก่อน`,
      );
      return;
    }
    if (!preview || preview.matched.length === 0) {
      toast.error("ไม่มีรายการที่จับคู่ได้สำหรับนำเข้า");
      return;
    }
    if (!roundName.trim()) {
      toast.error("กรุณาระบุชื่องวดจัดสรรงบประมาณ");
      return;
    }
    if (duplicateRoundName) {
      toast.error(`ชื่องวด "${roundName.trim()}" มีอยู่แล้วในปีงบประมาณ พ.ศ. ${fiscalYear}`);
      return;
    }
    const unmatchedCount = preview.unmatchedDepartments.length;
    if (unmatchedCount > 0) {
      setConfirmPartialOpen(true);
      return;
    }
    void executeCommit();
  };

  const handleConfirmDeleteRound = async () => {
    if (!roundToDelete) return;
    try {
      await deleteRoundMutation.mutateAsync({
        id: roundToDelete.id,
        fiscalYear: roundToDelete.fiscalYear,
      });
      toast.success(`ลบ "${roundToDelete.roundName}" และคำนวณยอดสะสมใหม่เรียบร้อยแล้ว`);
      setRoundToDelete(null);
      if (workbook && selectedSheet) {
        void runPreview(fiscalYear, workbook, selectedSheet);
      }
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const filteredMatched = useMemo(() => {
    if (!preview) return [];
    if (matchedFilter === "all") return preview.matched;
    return preview.matched.filter((m) => m.targetType === matchedFilter);
  }, [preview, matchedFilter]);

  const rounds = roundsData?.rounds ?? [];
  const totalAcc = roundsData?.totalAccumulated ?? 0;
  const deptAcc = roundsData?.departmentAccumulated ?? 0;
  const progAcc = roundsData?.programAccumulated ?? 0;

  return (
    <div className="space-y-6">
      {/* Section 1: Fiscal Year Header & Accumulated KPI Cards */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-border/70 bg-card p-4 shadow-xs">
        <div className="space-y-1">
          <h3 className="text-base font-semibold text-foreground flex items-center gap-2">
            <Wallet className="h-4 w-4 text-primary" />
            การจัดสรรงบประมาณรายงวด (สะสมตามปีงบประมาณ)
          </h3>
          <p className="text-xs text-muted-foreground">
            เลือกปีงบประมาณเพื่อดูงวดที่จัดสรรไปแล้วและยอดสะสม เมื่อเริ่มปีงบประมาณใหม่ยอดสะสมจะเริ่มต้นที่ 0.00 บาท
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <Label htmlFor="allocation-fiscal-year" className="text-xs font-medium whitespace-nowrap">
            ปีงบประมาณ:
          </Label>
          <Select value={String(fiscalYear)} onValueChange={handleFiscalYearChange}>
            <SelectTrigger id="allocation-fiscal-year" className="w-[155px] h-9">
              <SelectValue>{`พ.ศ. ${fiscalYear}`}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {yearOptions.map((yr) => (
                <SelectItem key={yr} value={String(yr)}>
                  พ.ศ. {yr}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="border-border/70 shadow-xs">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              งบจัดสรรสะสมรวม (พ.ศ. {fiscalYear})
            </CardTitle>
            <Layers className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums text-foreground">
              ฿{formatBaht(totalAcc)}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              สะสมแล้ว {rounds.length} งวด
            </p>
          </CardContent>
        </Card>

        <Card className="border-border/70 shadow-xs">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              ส่วนของหน่วยงาน (ซิงก์เข้าหน้า budgets)
            </CardTitle>
            <Building2 className="h-4 w-4 text-sky-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums text-sky-700 dark:text-sky-400">
              ฿{formatBaht(deptAcc)}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              จับคู่ผ่านอักษรย่อของหน่วยงาน
            </p>
          </CardContent>
        </Card>

        <Card className="border-border/70 shadow-xs">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              ส่วนของแผนงาน / ผลผลิต / โครงการ / กิจกรรม
            </CardTitle>
            <FolderKanban className="h-4 w-4 text-emerald-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
              ฿{formatBaht(progAcc)}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              จับคู่ผ่านทะเบียนแผนงาน/ผลผลิต/โครงการ/กิจกรรม
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Section 2: Past Rounds & Accumulated Summary */}
      <Card className="border-border/70 shadow-xs">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3">
          <div>
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <History className="h-4 w-4 text-primary" />
              งวดจัดสรรงบประมาณที่ผ่านมา (ปีงบประมาณ พ.ศ. {fiscalYear})
            </CardTitle>
            <CardDescription className="text-xs mt-0.5">
              ตรวจสอบงวดที่ได้รับจัดสรรไปแล้วในปีงบประมาณนี้ หรือสลับดูยอดสะสมรวมรายหน่วยงาน/แผนงาน
            </CardDescription>
          </div>
          <div className="inline-flex rounded-lg border border-border/70 bg-muted/40 p-0.5 self-start">
            <Button
              type="button"
              size="sm"
              variant={historyView === "rounds" ? "default" : "ghost"}
              className="h-7 text-xs px-3"
              onClick={() => setHistoryView("rounds")}
            >
              รายการงวด ({rounds.length})
            </Button>
            <Button
              type="button"
              size="sm"
              variant={historyView === "summary" ? "default" : "ghost"}
              className="h-7 text-xs px-3"
              onClick={() => setHistoryView("summary")}
            >
              ยอดสะสมรวมทุกงวด
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {historyView === "rounds" ? (
            <div
              tabIndex={0}
              role="region"
              aria-label={`ตารางงวดจัดสรรงบประมาณปี พ.ศ. ${fiscalYear}`}
              className="rounded-lg border border-border/70 overflow-x-auto"
            >
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40">
                    <TableHead className="font-semibold">ชื่องวด</TableHead>
                    <TableHead className="font-semibold">รหัสงบประมาณ</TableHead>
                    <TableHead className="font-semibold">ไฟล์ต้นทาง</TableHead>
                    <TableHead className="font-semibold text-center">รายการ (หน่วยงาน / แผนงาน)</TableHead>
                    <TableHead className="font-semibold text-right">ยอดงวดนี้ (บาท)</TableHead>
                    <TableHead className="font-semibold">วันที่นำเข้า</TableHead>
                    <TableHead className="font-semibold text-right w-[100px]">จัดการ</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isRoundsLoading ? (
                    <TableRow>
                      <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">
                        <div className="inline-flex items-center gap-2 text-xs">
                          <Loader2 className="h-4 w-4 animate-spin text-primary" />
                          <span>กำลังโหลดข้อมูลงวดที่ผ่านมา...</span>
                        </div>
                      </TableCell>
                    </TableRow>
                  ) : rounds.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="h-24 text-center text-muted-foreground text-xs">
                        ยังไม่มีงวดการจัดสรรในปีงบประมาณ พ.ศ. {fiscalYear} — ยอดสะสมเริ่มต้นที่ 0.00 บาท
                      </TableCell>
                    </TableRow>
                  ) : (
                    rounds.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell className="font-semibold text-sm">{r.roundName}</TableCell>
                        <TableCell>
                          <Badge variant="secondary" className="font-mono text-xs">
                            {r.budgetCode || "-"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground max-w-[200px] truncate">
                          {r.sourceFilename || "-"}
                        </TableCell>
                        <TableCell className="text-center text-xs">
                          <Badge variant="outline" className="font-normal">
                            {r.itemCount} รายการ ({r.deptItemCount} หน่วยงาน / {r.programItemCount} แผนงานฯ)
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right font-semibold tabular-nums text-sm">
                          {formatBaht(r.totalAmount)}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                          {formatThaiDateTime(r.createdAt)}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-muted-foreground hover:text-primary"
                              aria-label={`ดูรายละเอียด ${r.roundName}`}
                              onClick={() => setSelectedRoundId(r.id)}
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-muted-foreground hover:text-destructive"
                              aria-label={`ลบ ${r.roundName}`}
                              onClick={() => setRoundToDelete(r)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-label={`สรุปยอดจัดสรรสะสมปี พ.ศ. ${fiscalYear}`}
              className="rounded-lg border border-border/70 overflow-auto max-h-[340px]"
            >
              <Table>
                <TableHeader className="sticky top-0 bg-muted/90 backdrop-blur-xs z-10">
                  <TableRow>
                    <TableHead className="font-semibold w-[130px]">กลุ่ม</TableHead>
                    <TableHead className="font-semibold">หน่วยงาน / แผนงาน-โครงการ-กิจกรรม</TableHead>
                    <TableHead className="font-semibold text-center w-[100px]">จำนวนงวด</TableHead>
                    <TableHead className="font-semibold text-right w-[180px]">ยอดสะสมรวม (บาท)</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isSummaryLoading ? (
                    <TableRow>
                      <TableCell colSpan={4} className="h-24 text-center text-muted-foreground text-xs">
                        กำลังโหลดยอดสะสม...
                      </TableCell>
                    </TableRow>
                  ) : !summaryData || summaryData.items.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={4} className="h-24 text-center text-muted-foreground text-xs">
                        ยังไม่มีข้อมูลจัดสรรงบประมาณในปีงบประมาณ พ.ศ. {fiscalYear}
                      </TableCell>
                    </TableRow>
                  ) : (
                    summaryData.items.map((item) => (
                      <TableRow key={`${item.targetType}-${item.targetId}`}>
                        <TableCell>
                          <Badge variant="outline" className="text-xs">
                            {item.targetType === "department" ? "หน่วยงาน" : item.programType || "แผนงานฯ"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-sm">
                          {item.targetCode ? (
                            <span>
                              <strong className="text-primary mr-1.5">{item.targetCode}</strong>
                              <span className="text-muted-foreground">{item.targetName}</span>
                            </span>
                          ) : (
                            <span className="font-medium">{item.targetName}</span>
                          )}
                        </TableCell>
                        <TableCell className="text-center text-xs text-muted-foreground">
                          {item.roundCount} งวด
                        </TableCell>
                        <TableCell className="text-right font-semibold tabular-nums text-sm">
                          {formatBaht(item.totalAmount)}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Section 3: Import Excel Form & Preview */}
      <Card className="border-border/70 shadow-xs">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
            นำเข้าไฟล์ Excel เพื่อเพิ่มงวดจัดสรรงบประมาณ
          </CardTitle>
          <CardDescription className="text-xs">
            คอลัมน์ A = อักษรย่อหน่วยงานลงท้ายด้วย &quot;.&quot; (เช่น ศทส.) หรือชื่อขึ้นต้นด้วย แผนงาน / ผลผลิต / โครงการ / กิจกรรม • คอลัมน์ B = จำนวนเงินตัวเลข (มี &quot;,&quot; ได้; หากว่างหรือเป็น &quot;-&quot; ระบบจะข้ามอัตโนมัติ)
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmitImport} className="space-y-5">
            {/* File Dropzone + Budget Code & Round Settings */}
            <div className="grid gap-4 lg:grid-cols-12">
              <div className="lg:col-span-6">
                <Label htmlFor="budget-excel-input" className="text-xs font-medium mb-1.5 block">
                  ไฟล์ Excel จัดสรรงบประมาณ (.xlsx, .xls, .csv)
                </Label>
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) void processFile(file);
                  }}
                  className={`relative flex flex-col sm:flex-row items-center justify-between gap-3 rounded-xl border-2 border-dashed p-4 transition-colors ${
                    isDragging
                      ? "border-primary bg-primary/5"
                      : "border-border/80 bg-muted/20 hover:border-primary/50"
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    id="budget-excel-input"
                    name="excelFile"
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleFileChange}
                    className="sr-only"
                  />
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600">
                      <Upload className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">
                        {fileName || "ลากไฟล์ Excel มาวางที่นี่ หรือกดเลือกไฟล์"}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {workbook
                          ? `พบ ${workbook.sheetNames.length} ชีต • ${workbook.sheets[selectedSheet]?.length ?? 0} แถวข้อมูลในชีต "${selectedSheet}"`
                          : "ระบบจะแสดงพรีวิวตรวจสอบหน่วยงานและแผนงานก่อนบันทึกจริงเสมอ"}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      {fileName ? "เปลี่ยนไฟล์" : "เลือกไฟล์"}
                    </Button>
                    {fileName && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-destructive"
                        aria-label="ล้างไฟล์ที่เลือก"
                        onClick={handleClearFile}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              <div className="lg:col-span-6 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="allocation-budget-code" className="text-xs font-medium">
                      รหัสงบประมาณ (พ.ศ. {fiscalYear}){" "}
                      <span className="text-destructive" aria-hidden="true">*</span>
                    </Label>
                    <Select
                      value={selectedBudgetCodeId}
                      onValueChange={(val) => {
                        if (val) setSelectedBudgetCodeId(val);
                      }}
                      disabled={isBudgetCodesLoading || !hasActiveBudgetCode}
                    >
                      <SelectTrigger
                        id="allocation-budget-code"
                        aria-invalid={!isBudgetCodesLoading && !hasActiveBudgetCode}
                        className={`w-full h-9 ${
                          !isBudgetCodesLoading && !hasActiveBudgetCode
                            ? "border-rose-500 text-rose-600"
                            : ""
                        }`}
                      >
                        <SelectValue placeholder="เลือกรหัสงบประมาณ">
                          {isBudgetCodesLoading
                            ? "กำลังโหลดรหัสงบ..."
                            : selectedBudgetCodeObj
                              ? selectedBudgetCodeObj.code
                              : `ยังไม่มีรหัสงบปี ${fiscalYear}`}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {activeBudgetCodes.map((bc) => (
                          <SelectItem key={bc.id} value={bc.id}>
                            <span className="font-mono">{bc.code}</span>
                            {bc.description ? ` — ${bc.description}` : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="allocation-round-name" className="text-xs font-medium">
                      ชื่องวดจัดสรร{" "}
                      <span className="text-destructive" aria-hidden="true">*</span>
                    </Label>
                    <Input
                      id="allocation-round-name"
                      name="roundName"
                      required
                      value={roundName}
                      aria-invalid={duplicateRoundName}
                      aria-describedby={duplicateRoundName ? "round-name-error" : undefined}
                      onChange={(e) => {
                        setRoundNameTouched(true);
                        setRoundName(e.target.value);
                      }}
                      placeholder="เช่น งวดที่ 1"
                      className={duplicateRoundName ? "border-rose-500" : ""}
                    />
                  </div>
                </div>

                {!isBudgetCodesLoading && !hasActiveBudgetCode && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-50/70 dark:bg-rose-950/20 px-3 py-2 text-xs text-rose-700 dark:text-rose-400"
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>
                      ยังไม่ได้ตั้งรหัสงบประมาณสำหรับปีงบประมาณ <strong>พ.ศ. {fiscalYear}</strong>{" "}
                      กรุณาไปเพิ่มที่เมนู{" "}
                      <Link href="/settings" className="underline font-semibold hover:opacity-80">
                        ตั้งค่าระบบ → แท็บ &quot;รหัสงบประมาณ&quot;
                      </Link>{" "}
                      ก่อนจึงจะสามารถบันทึกงวดได้
                    </span>
                  </div>
                )}

                {duplicateRoundName && (
                  <p id="round-name-error" role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                    ชื่องวดนี้มีอยู่แล้วในปีงบประมาณ พ.ศ. {fiscalYear} กรุณาตั้งชื่ออื่น
                  </p>
                )}

                {workbook && workbook.sheetNames.length > 1 && (
                  <div className="space-y-1.5">
                    <Label htmlFor="excel-sheet-select" className="text-xs font-medium">
                      เลือกชีต (Sheet) จากไฟล์ Excel
                    </Label>
                    <Select value={selectedSheet} onValueChange={handleSheetChange}>
                      <SelectTrigger id="excel-sheet-select" className="h-9">
                        <SelectValue>{selectedSheet}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {workbook.sheetNames.map((sn) => (
                          <SelectItem key={sn} value={sn}>
                            {sn} ({workbook.sheets[sn]?.length ?? 0} แถว)
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
            </div>

            {/* Preview Loading */}
            {previewMutation.isPending && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center justify-center gap-2 rounded-xl border border-border/70 bg-muted/30 py-8 text-sm text-muted-foreground"
              >
                <Loader2 className="h-4 w-4 animate-spin text-primary" />
                <span>กำลังตรวจสอบรายชื่อหน่วยงานและแผนงาน/ผลผลิต/โครงการ/กิจกรรมกับฐานข้อมูล...</span>
              </div>
            )}

            {/* Preview Results */}
            {preview && !previewMutation.isPending && (
              <div className="space-y-4" role="status" aria-live="polite">
                {/* 4 Status Summary Pills */}
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3">
                    <div className="flex items-center justify-between text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      <span>พร้อมนำเข้า</span>
                      <CheckCircle2 className="h-4 w-4" />
                    </div>
                    <div className="mt-1 text-lg font-bold tabular-nums">
                      {preview.summary.matchedCount} รายการ
                    </div>
                    <div className="text-xs text-muted-foreground tabular-nums">
                      รวม ฿{formatBaht(preview.summary.importTotalAmount)}
                    </div>
                  </div>

                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3">
                    <div className="flex items-center justify-between text-xs font-medium text-rose-700 dark:text-rose-400">
                      <span>อักษรย่อไม่พบในระบบ</span>
                      <AlertTriangle className="h-4 w-4" />
                    </div>
                    <div className="mt-1 text-lg font-bold tabular-nums">
                      {preview.summary.unmatchedDeptCount} รายการ
                    </div>
                    <div className="text-xs text-muted-foreground">
                      ไม่พบใน departments.short_name
                    </div>
                  </div>

                  <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/5 p-3">
                    <div className="flex items-center justify-between text-xs font-medium text-indigo-700 dark:text-indigo-400">
                      <span>แผนงานฯ สร้างใหม่อัตโนมัติ</span>
                      <Sparkles className="h-4 w-4" />
                    </div>
                    <div className="mt-1 text-lg font-bold tabular-nums">
                      {preview.summary.newProgramCount} รายการ
                    </div>
                    <div className="text-xs text-muted-foreground">
                      บันทึกเพิ่มเข้าฐานข้อมูลปี {fiscalYear} ตอนยืนยัน
                    </div>
                  </div>

                  <div className="rounded-xl border border-border/70 bg-muted/30 p-3">
                    <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                      <span>ข้าม (ว่าง / - / หัวตาราง)</span>
                      <FileSpreadsheet className="h-4 w-4" />
                    </div>
                    <div className="mt-1 text-lg font-bold tabular-nums">
                      {preview.summary.skippedCount} แถว
                    </div>
                    <div className="text-xs text-muted-foreground">
                      ไม่ถูกนำเข้าโดยอัตโนมัติ
                    </div>
                  </div>
                </div>

                {/* Unmatched Departments */}
                {preview.unmatchedDepartments.length > 0 && (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-50/40 dark:bg-rose-950/15 p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-rose-700 dark:text-rose-400 font-semibold text-sm">
                        <AlertTriangle className="h-4 w-4 shrink-0" />
                        <span>
                          พบอักษรย่อหน่วยงานที่ไม่มีในฐานข้อมูล ({preview.unmatchedDepartments.length} รายการ)
                        </span>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        ตรวจสอบ/แก้ไขอักษรย่อได้ที่เมนู &quot;จัดการหน่วยงาน&quot; (departments.short_name)
                      </span>
                    </div>
                    <div className="rounded-lg border border-rose-500/20 bg-background overflow-x-auto max-h-[200px]">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="w-[80px] text-xs">แถว Excel</TableHead>
                            <TableHead className="text-xs">อักษรย่อที่ไม่พบ</TableHead>
                            <TableHead className="text-xs text-right">จำนวนเงิน (บาท)</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {preview.unmatchedDepartments.map((u) => (
                            <TableRow key={`ud-${u.rowNumber}-${u.label}`}>
                              <TableCell className="text-xs font-mono text-muted-foreground">
                                #{u.rowNumber}
                              </TableCell>
                              <TableCell className="text-sm font-semibold text-rose-700 dark:text-rose-400">
                                {u.label}
                              </TableCell>
                              <TableCell className="text-right text-sm tabular-nums">
                                {formatBaht(u.amount)}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                )}

                {/* Matched Items Table */}
                <div className="space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-foreground">
                      รายการที่จะนำเข้า ({preview.summary.matchedCount} รายการ — ยอดรวมงวดนี้ ฿
                      {formatBaht(preview.summary.importTotalAmount)})
                    </h4>
                    <div className="inline-flex rounded-lg border border-border/70 bg-muted/40 p-0.5 self-start">
                      <Button
                        type="button"
                        size="sm"
                        variant={matchedFilter === "all" ? "default" : "ghost"}
                        className="h-7 text-xs px-2.5"
                        onClick={() => setMatchedFilter("all")}
                      >
                        ทั้งหมด ({preview.summary.matchedCount})
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={matchedFilter === "department" ? "default" : "ghost"}
                        className="h-7 text-xs px-2.5"
                        onClick={() => setMatchedFilter("department")}
                      >
                        หน่วยงาน ({preview.summary.matchedDeptCount})
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={matchedFilter === "program" ? "default" : "ghost"}
                        className="h-7 text-xs px-2.5"
                        onClick={() => setMatchedFilter("program")}
                      >
                        แผนงานฯ ({preview.summary.matchedProgramCount})
                      </Button>
                    </div>
                  </div>

                  <div
                    tabIndex={0}
                    role="region"
                    aria-label="ตารางพรีวิวรายการงบประมาณที่จะนำเข้า"
                    className="rounded-xl border border-border/70 overflow-auto max-h-[380px]"
                  >
                    <Table>
                      <TableHeader className="sticky top-0 bg-muted/90 backdrop-blur-xs z-10">
                        <TableRow>
                          <TableHead className="w-[115px] text-xs font-semibold">ประเภท</TableHead>
                          <TableHead className="text-xs font-semibold min-w-[240px]">
                            หน่วยงาน / แผนงาน-โครงการ-กิจกรรม
                          </TableHead>
                          <TableHead className="text-xs font-semibold text-right">
                            ยอดสะสมเดิม (บาท)
                          </TableHead>
                          <TableHead className="text-xs font-semibold text-right">
                            + งวดนี้ (บาท)
                          </TableHead>
                          <TableHead className="text-xs font-semibold text-right">
                            = สะสมใหม่ (บาท)
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filteredMatched.length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={5} className="h-24 text-center text-xs text-muted-foreground">
                              ไม่มีรายการที่จับคู่ได้ในกลุ่มนี้
                            </TableCell>
                          </TableRow>
                        ) : (
                          filteredMatched.map((m) => (
                            <TableRow key={`${m.targetType}-${m.targetId || m.sourceLabel}`}>
                              <TableCell>
                                {m.targetType === "department" ? (
                                  <Badge
                                    variant="outline"
                                    className="text-xs bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25"
                                  >
                                    หน่วยงาน
                                  </Badge>
                                ) : (
                                  <Badge
                                    variant="outline"
                                    className="text-xs bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25"
                                  >
                                    {m.programType || "แผนงานฯ"}
                                  </Badge>
                                )}
                              </TableCell>
                              <TableCell className="text-sm">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {m.targetCode && (
                                    <span className="font-semibold text-primary">{m.targetCode}</span>
                                  )}
                                  <span className={m.targetCode ? "text-muted-foreground text-xs" : "font-medium"}>
                                    {m.targetName}
                                  </span>
                                  {m.isNewProgram && (
                                    <Badge
                                      variant="outline"
                                      className="text-[10px] bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/30"
                                    >
                                      สร้างใหม่อัตโนมัติ
                                    </Badge>
                                  )}
                                  {m.rowNumbers.length > 1 && (
                                    <Badge variant="secondary" className="text-[10px]">
                                      รวม {m.rowNumbers.length} แถว (#{m.rowNumbers.join(", #")})
                                    </Badge>
                                  )}
                                </div>
                              </TableCell>
                              <TableCell className="text-right text-xs tabular-nums text-muted-foreground">
                                {formatBaht(m.previousAccumulated)}
                              </TableCell>
                              <TableCell className="text-right text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                                +{formatBaht(m.amount)}
                              </TableCell>
                              <TableCell className="text-right text-sm font-bold tabular-nums">
                                {formatBaht(m.newAccumulated)}
                              </TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </div>
                </div>

                {/* Collapsible Skipped Rows */}
                {preview.skipped.length > 0 && (
                  <div className="rounded-xl border border-border/70 bg-muted/20">
                    <button
                      type="button"
                      aria-expanded={showSkipped}
                      onClick={() => setShowSkipped((prev) => !prev)}
                      className="flex w-full items-center justify-between px-4 py-2.5 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      <span>ดูรายการที่ถูกข้ามโดยอัตโนมัติ ({preview.skipped.length} แถว)</span>
                      {showSkipped ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    </button>
                    {showSkipped && (
                      <div className="border-t border-border/60 max-h-[200px] overflow-auto">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead className="w-[70px] text-xs">แถว</TableHead>
                              <TableHead className="text-xs">คอลัมน์ A</TableHead>
                              <TableHead className="text-xs">คอลัมน์ B</TableHead>
                              <TableHead className="text-xs">เหตุผลที่ข้าม</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {preview.skipped.map((s) => (
                              <TableRow key={`sk-${s.rowNumber}-${s.label}`}>
                                <TableCell className="text-xs font-mono text-muted-foreground">
                                  #{s.rowNumber}
                                </TableCell>
                                <TableCell className="text-xs">{s.label || "(ว่าง)"}</TableCell>
                                <TableCell className="text-xs font-mono">{s.amountRaw || "(ว่าง)"}</TableCell>
                                <TableCell className="text-xs text-muted-foreground">{s.reason}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    )}
                  </div>
                )}

                {/* Submit Footer */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-primary/25 bg-primary/5 p-4">
                  <div className="space-y-0.5 text-xs">
                    <p className="font-semibold text-sm text-foreground">
                      พร้อมบันทึก &quot;{roundName.trim() || "(ยังไม่ได้ตั้งชื่องวด)"}&quot; • ปีงบประมาณ พ.ศ. {fiscalYear}
                      {selectedBudgetCodeObj ? ` • รหัสงบ ${selectedBudgetCodeObj.code}` : ""}
                    </p>
                    <p className="text-muted-foreground tabular-nums">
                      ยอดสะสมทั้งปีจะเพิ่มจาก ฿{formatBaht(preview.summary.previousYearTotal)} →{" "}
                      <strong className="text-foreground">฿{formatBaht(preview.summary.newYearTotal)}</strong>
                    </p>
                  </div>
                  <Button
                    type="submit"
                    disabled={
                      createRoundMutation.isPending ||
                      !hasActiveBudgetCode ||
                      !selectedBudgetCodeObj ||
                      preview.matched.length === 0 ||
                      !roundName.trim() ||
                      duplicateRoundName
                    }
                    className="gap-2 shrink-0"
                  >
                    {createRoundMutation.isPending ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        กำลังบันทึก...
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="h-4 w-4" />
                        ยืนยันนำเข้างวด ({preview.matched.length} รายการ)
                      </>
                    )}
                  </Button>
                </div>
              </div>
            )}
          </form>
        </CardContent>
      </Card>

      {/* Round Detail Dialog */}
      <Dialog
        open={Boolean(selectedRoundId)}
        onOpenChange={(open) => {
          if (!open) setSelectedRoundId(null);
        }}
      >
        <DialogContent className="sm:max-w-[700px] max-h-[85vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>
              {roundDetail?.round.roundName || "รายละเอียดงวดจัดสรรงบประมาณ"}
            </DialogTitle>
            <DialogDescription>
              {roundDetail
                ? `ปีงบประมาณ พ.ศ. ${roundDetail.round.fiscalYear}${roundDetail.round.budgetCode ? ` • รหัสงบ ${roundDetail.round.budgetCode}` : ""} • รวม ${roundDetail.round.itemCount} รายการ • ยอดรวม ฿${formatBaht(roundDetail.round.totalAmount)}`
                : "กำลังโหลดรายละเอียด..."}
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 overflow-auto rounded-lg border border-border/70">
            <Table>
              <TableHeader className="sticky top-0 bg-muted/90 z-10">
                <TableRow>
                  <TableHead className="w-[110px] text-xs">ประเภท</TableHead>
                  <TableHead className="text-xs">หน่วยงาน / แผนงาน-โครงการ-กิจกรรม</TableHead>
                  <TableHead className="text-xs text-right">จำนวนเงิน (บาท)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isDetailLoading ? (
                  <TableRow>
                    <TableCell colSpan={3} className="h-24 text-center text-xs text-muted-foreground">
                      กำลังโหลด...
                    </TableCell>
                  </TableRow>
                ) : (
                  (roundDetail?.items ?? []).map((it) => (
                    <TableRow key={it.id}>
                      <TableCell>
                        <Badge variant="outline" className="text-xs">
                          {it.targetType === "department" ? "หน่วยงาน" : it.programType || "แผนงานฯ"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-sm">
                        {it.targetCode ? (
                          <span>
                            <strong className="text-primary mr-1.5">{it.targetCode}</strong>
                            <span className="text-muted-foreground text-xs">{it.targetName}</span>
                          </span>
                        ) : (
                          <span>{it.targetName}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums text-sm">
                        {formatBaht(it.amount)}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </DialogContent>
      </Dialog>

      {/* Confirm Submit with Unmatched Warning */}
      <AlertDialog open={confirmPartialOpen} onOpenChange={setConfirmPartialOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>ยืนยันนำเข้าเฉพาะรายการที่จับคู่พบในระบบ?</AlertDialogTitle>
            <AlertDialogDescription>
              ยังมีอักษรย่อหน่วยงานที่ไม่พบในระบบอยู่{" "}
              <strong>{preview?.unmatchedDepartments.length ?? 0} รายการ</strong>{" "}
              (รวม ฿{formatBaht(preview?.summary.unmatchedTotalAmount ?? 0)}) ซึ่งจะถูกข้ามไม่อิมพอร์ต
              ต้องการดำเนินการนำเข้าเฉพาะ{" "}
              <strong>{preview?.matched.length ?? 0} รายการที่พร้อมนำเข้า</strong> (รวม ฿
              {formatBaht(preview?.summary.importTotalAmount ?? 0)}) หรือไม่?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>กลับไปตรวจสอบก่อน</AlertDialogCancel>
            <AlertDialogAction onClick={() => void executeCommit()}>
              ยืนยันนำเข้าเฉพาะรายการที่พบ
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirm Delete Round */}
      <AlertDialog
        open={Boolean(roundToDelete)}
        onOpenChange={(open) => {
          if (!open) setRoundToDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>ยืนยันการลบงวดจัดสรรงบประมาณ</AlertDialogTitle>
            <AlertDialogDescription>
              ต้องการลบ <strong>{roundToDelete?.roundName}</strong> (ปีงบประมาณ พ.ศ.{" "}
              {roundToDelete?.fiscalYear} ยอดรวม ฿{formatBaht(roundToDelete?.totalAmount ?? 0)})
              ใช่หรือไม่? ระบบจะคำนวณยอดสะสมใหม่และซิงก์ตารางงบประมาณให้อัตโนมัติทันที
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>ยกเลิก</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void handleConfirmDeleteRound()}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              ยืนยันการลบงวด
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
