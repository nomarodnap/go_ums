"use client";

import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import {
  extractTransferErrorMessage,
  parseTransferAmountInput,
  useRecallFromChild,
  type TransferChildRow,
} from "@/lib/api/budget-transfer-hooks";

function formatMoney(val: number): string {
  return new Intl.NumberFormat("th-TH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(val) ? val : 0);
}

export interface RecallBudgetDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fiscalYear: number;
  parentDepartmentId: string;
  budgetCode: string;
  budgetCodeName?: string;
  child: TransferChildRow | null;
}

export function RecallBudgetDialog({
  open,
  onOpenChange,
  fiscalYear,
  parentDepartmentId,
  budgetCode,
  budgetCodeName,
  child,
}: RecallBudgetDialogProps) {
  const [amountRaw, setAmountRaw] = useState("");
  const [note, setNote] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const recallMutation = useRecallFromChild();

  useEffect(() => {
    if (open) {
      setAmountRaw("");
      setNote("");
      setFormError(null);
    }
  }, [open, child?.id]);

  const maxRecallable = child ? Math.max(0, child.transferredFromParent) : 0;
  const parsedAmount = parseTransferAmountInput(amountRaw);
  const isInvalidNumber = amountRaw.trim() !== "" && Number.isNaN(parsedAmount);
  const isExceeding = !isInvalidNumber && parsedAmount > maxRecallable + 0.0001;

  const canSubmit =
    Boolean(child) &&
    !recallMutation.isPending &&
    !isInvalidNumber &&
    parsedAmount > 0 &&
    !isExceeding;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!child) return;

    if (Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      setFormError("กรุณาระบุจำนวนเงินดึงคืนที่มากกว่า 0 บาท");
      return;
    }
    if (parsedAmount > maxRecallable + 0.0001) {
      setFormError(
        `จำนวนเงินดึงคืนต้องไม่เกินยอดที่หน่วยแม่เคยโอนให้ลูกสุทธิ (฿${formatMoney(maxRecallable)})`,
      );
      return;
    }

    setFormError(null);
    try {
      await recallMutation.mutateAsync({
        fiscalYear,
        parentDepartmentId,
        budgetCode,
        childDepartmentId: child.id,
        amount: parsedAmount,
        note: note.trim(),
      });
      toast.success(`ดึงงบคืนจาก ${child.shortName || child.fullName} สำเร็จ`, {
        description: `จำนวน ฿${formatMoney(parsedAmount)}`,
      });
      onOpenChange(false);
    } catch (err) {
      const msg = extractTransferErrorMessage(err);
      setFormError(msg);
      toast.error(msg);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Undo2 className="h-5 w-5 text-amber-600" />
            ดึงงบประมาณคืนจากหน่วยลูก
          </DialogTitle>
          <DialogDescription>
            {child ? (
              <>
                {child.fullName} · รหัสงบ {budgetCode}
                {budgetCodeName ? ` (${budgetCodeName})` : ""}
              </>
            ) : (
              "ระบุจำนวนเงินที่ต้องการดึงคืนกลับสู่หน่วยแม่"
            )}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="rounded-lg bg-muted/50 p-3 text-sm space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">ยอดสูงสุดที่ดึงคืนได้</span>
              <span className="font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                ฿{formatMoney(maxRecallable)}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              ดึงคืนได้เฉพาะยอดที่หน่วยแม่เคยโอนให้ลูกสุทธิเท่านั้น (ไม่กระทบงบจัดสรรเดิมของลูก)
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="recall-amount">จำนวนเงินที่ต้องการดึงคืน (บาท)</Label>
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto p-0 text-xs"
                onClick={() => {
                  setAmountRaw(maxRecallable.toFixed(2));
                  setFormError(null);
                }}
                disabled={maxRecallable <= 0 || recallMutation.isPending}
              >
                ดึงคืนทั้งหมด
              </Button>
            </div>
            <Input
              id="recall-amount"
              type="text"
              inputMode="decimal"
              value={amountRaw}
              onChange={(e) => {
                setAmountRaw(e.target.value);
                setFormError(null);
              }}
              placeholder="0.00"
              disabled={recallMutation.isPending}
              autoFocus
              className="text-right tabular-nums"
            />
            {isInvalidNumber && (
              <p className="text-xs text-destructive">
                กรุณาระบุตัวเลขมากกว่า 0 (ทศนิยมไม่เกิน 2 ตำแหน่ง)
              </p>
            )}
            {isExceeding && (
              <p className="text-xs text-destructive">
                เกินยอดสูงสุดที่ดึงคืนได้ (฿{formatMoney(maxRecallable)})
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="recall-note">หมายเหตุ / เหตุผลการดึงคืน (ไม่บังคับ)</Label>
            <Textarea
              id="recall-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="เช่น ปรับเกลี่ยงบประมาณระหว่างหน่วยงานลูก"
              rows={2}
              maxLength={300}
              disabled={recallMutation.isPending}
            />
          </div>

          {formError && (
            <div
              role="alert"
              className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {formError}
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={recallMutation.isPending}
            >
              ยกเลิก
            </Button>
            <Button
              type="submit"
              disabled={!canSubmit}
              className="gap-1.5"
            >
              {recallMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Undo2 className="h-4 w-4" />
              )}
              <span>ยืนยันดึงงบคืน</span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
