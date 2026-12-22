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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AlertTriangle, Ban, Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  extractTransferErrorMessage,
  useVoidTransfer,
  type TransferRecordDTO,
} from "@/lib/api/budget-transfer-hooks";

function formatMoney(val: number): string {
  return new Intl.NumberFormat("th-TH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(val) ? val : 0);
}

export interface VoidTransferDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  transfer: TransferRecordDTO | null;
}

export function VoidTransferDialog({
  open,
  onOpenChange,
  transfer,
}: VoidTransferDialogProps) {
  const [reason, setReason] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const voidMutation = useVoidTransfer();

  useEffect(() => {
    if (open) {
      setReason("");
      setErrorMsg(null);
    }
  }, [open, transfer?.id]);

  const handleConfirmVoid = async () => {
    if (!transfer) return;
    setErrorMsg(null);
    try {
      await voidMutation.mutateAsync({
        id: transfer.id,
        reason: reason.trim(),
      });
      toast.success("ยกเลิกรายการโอนงบประมาณเรียบร้อยแล้ว", {
        description: "ระบบปรับปรุงยอดงบโอนเปลี่ยนแปลงของหน่วยแม่และหน่วยลูกแล้ว",
      });
      onOpenChange(false);
    } catch (err) {
      const msg = extractTransferErrorMessage(err);
      setErrorMsg(msg);
      toast.error(msg);
    }
  };

  const isAllocate = transfer?.direction === "ALLOCATE_TO_CHILD";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <Ban className="h-5 w-5" />
            ยืนยันการยกเลิกรายการโอนงบประมาณ
          </DialogTitle>
          <DialogDescription>
            รายการจะถูกเปลี่ยนสถานะเป็น &ldquo;ยกเลิกแล้ว&rdquo; (ยังคงเก็บประวัติไว้ตรวจสอบย้อนหลัง) และระบบจะคำนวณยอดงบประมาณสุทธิใหม่ให้ทันที
          </DialogDescription>
        </DialogHeader>

        {transfer && (
          <div className="space-y-4">
            <div className="rounded-lg bg-muted/50 p-3 text-sm space-y-1.5">
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">ประเภท</span>
                <span className="font-medium">
                  {isAllocate ? "โอนให้หน่วยลูก" : "ดึงคืนหน่วยแม่"}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">หน่วยงานลูก</span>
                <span className="font-medium text-right">{transfer.childDepartmentName}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">รหัสงบประมาณ</span>
                <span className="font-mono text-xs">{transfer.budgetCode}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">จำนวนเงิน</span>
                <span className="font-bold tabular-nums">
                  ฿{formatMoney(transfer.amount)}
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="void-transfer-reason">เหตุผลการยกเลิก (ไม่บังคับ)</Label>
              <Textarea
                id="void-transfer-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="เช่น กรอกจำนวนเงินผิดพลาด หรือเลือกหน่วยลูกผิด"
                rows={2}
                maxLength={300}
                disabled={voidMutation.isPending}
              />
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            autoFocus
            onClick={() => onOpenChange(false)}
            disabled={voidMutation.isPending}
          >
            ปิดหน้าต่าง
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={handleConfirmVoid}
            disabled={voidMutation.isPending || !transfer}
            className="gap-1.5"
          >
            {voidMutation.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Ban className="h-4 w-4" />
            )}
            <span>ยืนยันยกเลิกรายการ</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
