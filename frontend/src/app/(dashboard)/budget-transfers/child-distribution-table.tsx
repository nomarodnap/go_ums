"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertTriangle,
  ArrowRightLeft,
  Loader2,
  RotateCcw,
  Search,
  Send,
  Undo2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  parseTransferAmountInput,
  type TransferChildRow,
} from "@/lib/api/budget-transfer-hooks";

function formatMoney(val: number): string {
  return new Intl.NumberFormat("th-TH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(val) ? val : 0);
}

export interface ChildDistributionTableProps {
  fiscalYear: number;
  parentDepartmentId: string;
  budgetCode: string;
  budgetCodeName?: string;
  parentNetBudget: number;
  childrenRows: TransferChildRow[];
  isSubmitting: boolean;
  resetTrigger?: number;
  onSubmitBatch: (payload: {
    items: Array<{ childDepartmentId: string; amount: number }>;
    note: string;
  }) => Promise<void> | void;
  onOpenRecall: (child: TransferChildRow) => void;
}

export function ChildDistributionTable({
  fiscalYear,
  parentDepartmentId,
  budgetCode,
  budgetCodeName,
  parentNetBudget,
  childrenRows,
  isSubmitting,
  resetTrigger = 0,
  onSubmitBatch,
  onOpenRecall,
}: ChildDistributionTableProps) {
  const [searchTerm, setSearchTerm] = useState("");
  const [amountsByChild, setAmountsByChild] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);

  // Reset draft inputs when context or resetTrigger changes
  useEffect(() => {
    setAmountsByChild({});
    setNote("");
    setConfirmOpen(false);
  }, [fiscalYear, parentDepartmentId, budgetCode, resetTrigger]);

  const parsedMap = useMemo(() => {
    const map: Record<string, { value: number; isInvalid: boolean }> = {};
    for (const child of childrenRows) {
      const raw = amountsByChild[child.id] ?? "";
      const parsed = parseTransferAmountInput(raw);
      if (Number.isNaN(parsed)) {
        map[child.id] = { value: 0, isInvalid: true };
      } else {
        map[child.id] = { value: parsed, isInvalid: false };
      }
    }
    return map;
  }, [amountsByChild, childrenRows]);

  const summary = useMemo(() => {
    let totalTransfer = 0;
    let selectedCount = 0;
    let hasInvalidInput = false;
    const validItems: Array<{ child: TransferChildRow; amount: number }> = [];

    for (const child of childrenRows) {
      const entry = parsedMap[child.id];
      if (!entry) continue;
      if (entry.isInvalid) {
        hasInvalidInput = true;
        continue;
      }
      if (entry.value > 0) {
        totalTransfer = Math.round((totalTransfer + entry.value) * 100) / 100;
        selectedCount += 1;
        validItems.push({ child, amount: entry.value });
      }
    }

    const remainingParent = Math.round((parentNetBudget - totalTransfer) * 100) / 100;
    const isOverBudget = totalTransfer > parentNetBudget + 0.0001;

    return {
      totalTransfer,
      selectedCount,
      hasInvalidInput,
      remainingParent,
      isOverBudget,
      validItems,
    };
  }, [childrenRows, parsedMap, parentNetBudget]);

  const filteredChildren = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return childrenRows;
    return childrenRows.filter(
      (c) =>
        c.fullName.toLowerCase().includes(term) ||
        c.shortName.toLowerCase().includes(term) ||
        c.province.toLowerCase().includes(term),
    );
  }, [childrenRows, searchTerm]);

  const canSubmit =
    !isSubmitting &&
    summary.selectedCount > 0 &&
    !summary.hasInvalidInput &&
    !summary.isOverBudget &&
    Boolean(budgetCode);

  const handleClear = () => {
    setAmountsByChild({});
    setNote("");
  };

  const handleConfirmSubmit = async () => {
    if (!canSubmit) return;
    await onSubmitBatch({
      items: summary.validItems.map((it) => ({
        childDepartmentId: it.child.id,
        amount: it.amount,
      })),
      note: note.trim(),
    });
    setConfirmOpen(false);
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div role="search" className="relative w-full sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
          <Input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="ค้นหาหน่วยลูก (ชื่อหน่วยงาน, ชื่อย่อ, จังหวัด)..."
            aria-label="ค้นหาหน่วยงานลูก"
            className="pl-9"
          />
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span>
            แสดง {filteredChildren.length} จาก {childrenRows.length} หน่วยลูก
          </span>
          {summary.selectedCount > 0 && (
            <Badge variant="secondary" className="font-medium">
              กรอกยอดแล้ว {summary.selectedCount} หน่วย
            </Badge>
          )}
        </div>
      </div>

      {/* Distribution Table */}
      <div
        tabIndex={0}
        role="region"
        aria-label={`ตารางแบ่งโอนงบประมาณให้หน่วยลูก ปี พ.ศ. ${fiscalYear}`}
        className="rounded-xl border bg-card shadow-sm overflow-x-auto"
      >
        <Table>
          <TableHeader className="bg-muted/60 sticky top-0 z-10">
            <TableRow>
              <TableHead scope="col" className="min-w-[240px]">
                หน่วยงานลูก (หน่วยฝากเบิก)
              </TableHead>
              <TableHead scope="col" className="text-right min-w-[130px]">
                งบจัดสรรเดิม
              </TableHead>
              <TableHead scope="col" className="text-right min-w-[140px]">
                รับโอนสุทธิจากแม่
              </TableHead>
              <TableHead scope="col" className="text-right min-w-[135px]">
                งบสุทธิปัจจุบัน
              </TableHead>
              <TableHead scope="col" className="text-right min-w-[175px]">
                ยอดโอนเพิ่ม (บาท)
              </TableHead>
              <TableHead scope="col" className="text-right min-w-[140px]">
                งบสุทธิหลังโอน
              </TableHead>
              <TableHead scope="col" className="text-center min-w-[100px]">
                ดึงงบคืน
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredChildren.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="h-28 text-center text-muted-foreground">
                  ไม่พบหน่วยงานลูกที่ตรงกับเงื่อนไขการค้นหา
                </TableCell>
              </TableRow>
            ) : (
              filteredChildren.map((child) => {
                const rawVal = amountsByChild[child.id] ?? "";
                const parsed = parsedMap[child.id] ?? { value: 0, isInvalid: false };
                const projectedNet =
                  Math.round((child.netAmount + parsed.value) * 100) / 100;
                const canRecall = child.transferredFromParent > 0;

                return (
                  <TableRow
                    key={child.id}
                    className={cn(
                      parsed.value > 0 && "bg-primary/[0.03]",
                      !child.isActive && "opacity-75 bg-muted/20",
                    )}
                  >
                    <TableCell>
                      <div className="flex flex-col gap-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-medium text-foreground">{child.fullName}</span>
                          {!child.isActive && (
                            <Badge variant="outline" className="text-[10px] text-amber-700 border-amber-300">
                              ระงับใช้งาน
                            </Badge>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          {child.shortName && <span>{child.shortName}</span>}
                          {child.shortName && child.province && <span>·</span>}
                          {child.province && <span>จ.{child.province}</span>}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {formatMoney(child.allocatedAmount)}
                    </TableCell>
                    <TableCell
                      className={cn(
                        "text-right tabular-nums font-medium",
                        child.transferredFromParent > 0
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-muted-foreground",
                      )}
                    >
                      {child.transferredFromParent > 0
                        ? `+${formatMoney(child.transferredFromParent)}`
                        : formatMoney(0)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums font-medium">
                      {formatMoney(child.netAmount)}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex flex-col items-end gap-1">
                        <Input
                          type="text"
                          inputMode="decimal"
                          value={rawVal}
                          disabled={!child.isActive || isSubmitting || !budgetCode}
                          onChange={(e) =>
                            setAmountsByChild((prev) => ({
                              ...prev,
                              [child.id]: e.target.value,
                            }))
                          }
                          placeholder="0.00"
                          aria-label={`จำนวนเงินโอนให้ ${child.fullName}`}
                          aria-invalid={parsed.isInvalid}
                          className={cn(
                            "w-36 text-right tabular-nums h-8",
                            parsed.isInvalid && "border-destructive focus-visible:ring-destructive",
                          )}
                        />
                        {parsed.isInvalid && (
                          <span className="text-[11px] text-destructive">
                            ระบุตัวเลขมากกว่า 0 (ทศนิยมไม่เกิน 2 ตำแหน่ง)
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell
                      className={cn(
                        "text-right tabular-nums font-semibold",
                        parsed.value > 0
                          ? "text-primary"
                          : "text-muted-foreground",
                      )}
                    >
                      {formatMoney(projectedNet)}
                    </TableCell>
                    <TableCell className="text-center">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!canRecall || isSubmitting || !budgetCode}
                        onClick={() => onOpenRecall(child)}
                        className="h-8 gap-1.5 text-xs"
                      >
                        <Undo2 className="h-3.5 w-3.5" />
                        <span>ดึงคืน</span>
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      {/* Live Batch Summary & Actions */}
      <div
        aria-live="polite"
        className="rounded-xl border bg-card p-4 shadow-sm space-y-4"
      >
        <div className="grid gap-4 md:grid-cols-12 items-end">
          <div className="md:col-span-5 space-y-1.5">
            <Label htmlFor="batch-transfer-note" className="text-xs font-medium">
              หมายเหตุการโอน (ไม่บังคับ)
            </Label>
            <Input
              id="batch-transfer-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              disabled={isSubmitting || !budgetCode}
              placeholder="เช่น แบ่งจัดสรรค่าสาธารณูปโภคไตรมาสที่ 1"
              maxLength={300}
            />
          </div>

          <div className="md:col-span-7 flex flex-col sm:flex-row sm:items-center sm:justify-end gap-4">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
              <div>
                <div className="text-xs text-muted-foreground">ยอดโอนรวมรอบนี้</div>
                <div className="font-bold text-lg tabular-nums text-primary">
                  ฿{formatMoney(summary.totalTransfer)}
                </div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">คงเหลือหน่วยแม่หลังโอน</div>
                <div
                  className={cn(
                    "font-bold text-lg tabular-nums",
                    summary.isOverBudget
                      ? "text-destructive"
                      : "text-emerald-600 dark:text-emerald-400",
                  )}
                >
                  ฿{formatMoney(summary.remainingParent)}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="outline"
                onClick={handleClear}
                disabled={isSubmitting || (summary.selectedCount === 0 && !note)}
                className="gap-1.5"
              >
                <RotateCcw className="h-4 w-4" />
                <span>ล้างค่า</span>
              </Button>
              <Button
                type="button"
                disabled={!canSubmit}
                onClick={() => setConfirmOpen(true)}
                className="gap-1.5"
              >
                {isSubmitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                <span>ยืนยันแบ่งโอนงบประมาณ</span>
              </Button>
            </div>
          </div>
        </div>

        {summary.isOverBudget && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              ยอดโอนรวมเกินงบสุทธิคงเหลือของหน่วยแม่ (฿{formatMoney(parentNetBudget)}) กรุณาปรับลดจำนวนเงินก่อนยืนยัน
            </span>
          </div>
        )}
      </div>

      {/* Batch Confirmation Dialog */}
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ArrowRightLeft className="h-5 w-5 text-primary" />
              ยืนยันการแบ่งโอนงบประมาณให้หน่วยลูก
            </DialogTitle>
            <DialogDescription>
              ปีงบประมาณ พ.ศ. {fiscalYear} · รหัสงบประมาณ {budgetCode}
              {budgetCodeName ? ` (${budgetCodeName})` : ""}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            <div className="max-h-56 overflow-y-auto rounded-lg border divide-y">
              {summary.validItems.map(({ child, amount }) => (
                <div
                  key={child.id}
                  className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
                >
                  <div className="min-w-0">
                    <div className="font-medium truncate">{child.fullName}</div>
                    {child.shortName && (
                      <div className="text-xs text-muted-foreground">{child.shortName}</div>
                    )}
                  </div>
                  <div className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400 shrink-0">
                    +฿{formatMoney(amount)}
                  </div>
                </div>
              ))}
            </div>

            <div className="rounded-lg bg-muted/50 p-3 space-y-1 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">จำนวนหน่วยลูกที่รับโอน</span>
                <span className="font-medium">{summary.selectedCount} หน่วยงาน</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">ยอดโอนรวมทั้งหมด</span>
                <span className="font-bold tabular-nums text-primary">
                  ฿{formatMoney(summary.totalTransfer)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">งบสุทธิคงเหลือหน่วยแม่หลังโอน</span>
                <span className="font-semibold tabular-nums">
                  ฿{formatMoney(summary.remainingParent)}
                </span>
              </div>
              {note.trim() && (
                <div className="pt-1 border-t text-xs text-muted-foreground">
                  หมายเหตุ: {note.trim()}
                </div>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmOpen(false)}
              disabled={isSubmitting}
            >
              ยกเลิก
            </Button>
            <Button
              type="button"
              onClick={handleConfirmSubmit}
              disabled={isSubmitting}
              className="gap-1.5"
            >
              {isSubmitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              <span>ยืนยันการโอน</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
