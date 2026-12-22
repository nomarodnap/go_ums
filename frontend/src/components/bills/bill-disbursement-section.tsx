"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ExternalLink,
  FileText,
  Info,
  Loader2,
  UploadCloud,
  Wallet,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DatePickerBE } from "@/components/ui/date-picker-be";
import { ErrorSpeechBubble } from "@/components/ui/error-speech-bubble";
import { FileUploadDropzone } from "@/components/ui/file-upload-dropzone";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  DISBURSEMENT_FUND_OPTIONS,
  computeDisbursementTotals,
  computeRemainingForItem,
  evaluateBudgetSufficiency,
  orderSelectedFunds,
  type DisbursementDraft,
  type DisbursementFundSource,
} from "./bill-disbursement-utils";
import type { DepartmentBudgetBalancesDTO } from "@/lib/api/budget-balance-hooks";

export interface DisbursementBudgetCodeOption {
  id: string;
  code: string;
  name?: string;
  fiscalYear: number;
  description?: string | null;
}

export interface BillDisbursementSectionProps {
  selectedFunds: DisbursementFundSource[];
  draftsByFund: Record<DisbursementFundSource, DisbursementDraft>;
  onToggleFund: (fund: DisbursementFundSource) => void;
  onUpdateDraft: (
    fund: DisbursementFundSource,
    patch: Partial<DisbursementDraft>,
  ) => void;
  invoiceAmount: number;
  costCenterCode: string;
  accountCode: string;
  sortedBudgetCodes: DisbursementBudgetCodeOption[];
  maxReimbursableAmount?: number | null;
  budgetBalances?: DepartmentBudgetBalancesDTO | null;
  isLoadingBudgetBalances?: boolean;
  isEditMode?: boolean;
  fieldErrors?: Record<string, string[] | undefined>;
}

const DOC_TYPES = ["KC", "KE", "KI", "KL", "KN"] as const;

function formatBaht(v: number): string {
  return new Intl.NumberFormat("th-TH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(v) ? v : 0);
}

export interface DepartmentBudgetBalanceStripProps {
  balances?: DepartmentBudgetBalancesDTO | null;
  isLoading?: boolean;
  fiscalYearBE: number;
  isEditMode?: boolean;
}

export function DepartmentBudgetBalanceStrip({
  balances,
  isLoading = false,
  fiscalYearBE,
  isEditMode = false,
}: DepartmentBudgetBalanceStripProps) {
  if (isLoading && !balances) {
    return (
      <div className="flex items-center gap-2 rounded-xl border bg-muted/30 px-3.5 py-2.5 text-xs text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin text-primary shrink-0" />
        <span>กำลังโหลดข้อมูลงบสุทธิคงเหลือของหน่วยงาน (ปีงบประมาณ พ.ศ. {fiscalYearBE})...</span>
      </div>
    );
  }

  if (!balances) return null;

  const hasBudget = balances.totalNetBudget > 0;
  const isLow = hasBudget && balances.totalRemaining <= balances.totalNetBudget * 0.2;
  const isDepleted = !hasBudget || balances.totalRemaining <= 0;

  return (
    <div
      className={cn(
        "rounded-xl border px-4 py-3 space-y-2.5 text-xs",
        isDepleted
          ? "border-amber-500/35 bg-amber-500/[0.06]"
          : isLow
            ? "border-amber-500/35 bg-amber-500/[0.06]"
            : "border-primary/25 bg-primary/[0.04]",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Wallet className="size-4 text-primary shrink-0" />
          <span className="font-semibold text-foreground text-sm">
            งบสุทธิคงเหลือของหน่วยงาน
          </span>
          <Badge variant="secondary" className="text-[11px] font-medium">
            ปีงบประมาณ พ.ศ. {balances.fiscalYearBE || fiscalYearBE}
          </Badge>
          {isEditMode && (
            <span className="text-[11px] text-muted-foreground">
              (ยอดพร้อมเบิกสำหรับบิลนี้ — ไม่รวมยอดเดิมของบิลนี้)
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
          <span className="text-muted-foreground">
            งบสุทธิ:{" "}
            <strong className="text-foreground">
              ฿{formatBaht(balances.totalNetBudget)}
            </strong>
          </span>
          <span className="text-muted-foreground">
            เบิกแล้ว (งบประมาณ):{" "}
            <strong className="text-foreground">
              ฿{formatBaht(balances.totalSpent)}
            </strong>
          </span>
          <span
            className={cn(
              "font-bold text-sm",
              isDepleted
                ? "text-destructive"
                : isLow
                  ? "text-amber-700 dark:text-amber-300"
                  : "text-emerald-700 dark:text-emerald-400",
            )}
          >
            คงเหลือ: ฿{formatBaht(balances.totalRemaining)}
          </span>
        </div>
      </div>

      {balances.items.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-border/50">
          <span className="text-[11px] text-muted-foreground mr-1">
            รายรหัสงบประมาณ:
          </span>
          {balances.items.map((item) => (
            <span
              key={item.budgetCode}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-[11px] bg-background/80 tabular-nums",
                item.remainingAmount <= 0
                  ? "border-destructive/35 text-destructive"
                  : "border-border/70 text-foreground",
              )}
            >
              <span className="font-mono font-semibold">{item.budgetCode}</span>
              <span className="text-muted-foreground">คงเหลือ</span>
              <span className="font-semibold">
                ฿{formatBaht(item.remainingAmount)}
              </span>
            </span>
          ))}
        </div>
      ) : (
        <p className="text-[11px] text-amber-700 dark:text-amber-300">
          ยังไม่มีวงเงินจัดสรรหรือรับโอนสำหรับปีงบประมาณ พ.ศ.{" "}
          {balances.fiscalYearBE || fiscalYearBE} (หากเบิกจากประเภท &ldquo;งบประมาณ&rdquo; ระบบจะไม่อนุญาตให้บันทึก สามารถเบิกจากแหล่งเงินอื่นแทนได้)
        </p>
      )}
    </div>
  );
}

export function BillDisbursementSection({
  selectedFunds,
  draftsByFund,
  onToggleFund,
  onUpdateDraft,
  invoiceAmount,
  costCenterCode,
  accountCode,
  sortedBudgetCodes,
  maxReimbursableAmount = null,
  budgetBalances = null,
  isLoadingBudgetBalances = false,
  isEditMode = false,
  fieldErrors = {},
}: BillDisbursementSectionProps) {
  const [minOneHint, setMinOneHint] = useState(false);

  const orderedFunds = useMemo(
    () => orderSelectedFunds(selectedFunds),
    [selectedFunds],
  );

  const activeDrafts = useMemo(
    () => orderedFunds.map((f) => draftsByFund[f]),
    [orderedFunds, draftsByFund],
  );

  const totals = useMemo(
    () => computeDisbursementTotals(activeDrafts, invoiceAmount),
    [activeDrafts, invoiceAmount],
  );

  const isPhoneNonContribOverLimit =
    maxReimbursableAmount !== null &&
    maxReimbursableAmount > 0 &&
    totals.nonContributionTotal > maxReimbursableAmount + 0.001;

  const handleFundClick = (fund: DisbursementFundSource) => {
    const isSelected = orderedFunds.includes(fund);
    if (isSelected && orderedFunds.length <= 1) {
      setMinOneHint(true);
      return;
    }
    setMinOneHint(false);
    onToggleFund(fund);
  };

  const getFieldErr = (idx: number, field: string): string[] | undefined => {
    return (
      fieldErrors[`disbursements.${idx}.${field}`] ||
      (idx === 0 ? fieldErrors[field] : undefined)
    );
  };

  return (
    <div className="space-y-5 pt-4 border-t border-dashed mt-2">
      {/* Fund Type Multi-Select Picker */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label className="text-sm font-semibold text-foreground">
            ประเภทการเบิกจ่าย <span className="text-destructive">*</span>
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              (เลือกได้มากกว่า 1 ประเภท อย่างน้อย 1 ประเภท)
            </span>
          </Label>
          <Badge variant="secondary" className="text-xs font-medium">
            เลือกแล้ว {orderedFunds.length} ประเภท
          </Badge>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {DISBURSEMENT_FUND_OPTIONS.map((fund) => {
            const isSelected = orderedFunds.includes(fund);
            const isLastSelected = isSelected && orderedFunds.length === 1;
            return (
              <button
                key={fund}
                type="button"
                aria-pressed={isSelected}
                title={
                  isLastSelected
                    ? "ต้องเลือกประเภทการเบิกจ่ายอย่างน้อย 1 ประเภท"
                    : undefined
                }
                onClick={() => handleFundClick(fund)}
                className={cn(
                  "flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-left text-sm font-medium transition-all cursor-pointer select-none",
                  isSelected
                    ? "border-primary bg-primary/10 text-primary shadow-2xs ring-1 ring-primary/25"
                    : "border-border/80 bg-background hover:bg-muted/60 text-muted-foreground hover:text-foreground",
                )}
              >
                <span
                  className={cn(
                    "flex size-4.5 shrink-0 items-center justify-center rounded-md border transition-colors",
                    isSelected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-muted-foreground/40 bg-background",
                  )}
                >
                  {isSelected && <Check className="size-3 stroke-[3]" />}
                </span>
                <span className="truncate">{fund}</span>
              </button>
            );
          })}
        </div>

        {minOneHint && (
          <p className="text-xs text-amber-600 dark:text-amber-400">
            ต้องเลือกประเภทการเบิกจ่ายอย่างน้อย 1 ประเภท (หากต้องการเปลี่ยน ให้ติ๊กประเภทใหม่ก่อนแล้วค่อยเอาประเภทนี้ออก)
          </p>
        )}
        {fieldErrors.disbursements && (
          <p className="text-xs text-destructive font-medium">
            {fieldErrors.disbursements[0]}
          </p>
        )}
      </div>

      {/* Uniform Per-Fund Cards */}
      <div className="space-y-4">
        {orderedFunds.map((fund, idx) => {
          const draft = draftsByFund[fund];
          const remainingForThis = computeRemainingForItem(
            activeDrafts,
            fund,
            invoiceAmount,
          );
          const dateErr = getFieldErr(idx, "paymentDate");
          const costCenterErr = getFieldErr(idx, "costCenterCode");
          const budgetCodeErr = getFieldErr(idx, "budgetCode");
          const docNumErr = getFieldErr(idx, "paymentDocNumber");
          const docTypeErr = getFieldErr(idx, "docType");
          const accountCodeErr = getFieldErr(idx, "accountCode");
          const paidAmtErr = getFieldErr(idx, "paidAmount");
          const attachErr = getFieldErr(idx, "attachmentDirectPayment");
          const budgetCheck =
            fund === "งบประมาณ"
              ? evaluateBudgetSufficiency({
                  selectedFunds: orderedFunds,
                  budgetDraft: draft,
                  balances: budgetBalances,
                })
              : null;

          return (
            <div
              key={fund}
              data-fund-card={fund}
              className="rounded-xl border border-border/80 bg-background/80 p-4 shadow-2xs space-y-4"
            >
              {/* Card Header */}
              <div className="flex items-center justify-between gap-2 border-b pb-2.5">
                <div className="flex items-center gap-2">
                  <Badge
                    variant="default"
                    className="h-6 px-2.5 text-xs font-semibold gap-1"
                  >
                    <Wallet className="size-3.5" />
                    <span>
                      {idx + 1}. {fund}
                    </span>
                  </Badge>
                </div>
                {orderedFunds.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => handleFundClick(fund)}
                    className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive gap-1"
                  >
                    <X className="size-3.5" />
                    <span>นำออก</span>
                  </Button>
                )}
              </div>

              {/* 7 Uniform Fields */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div
                  className="grid gap-2 relative"
                  data-has-error={!!dateErr}
                >
                  <Label htmlFor={`disb-${idx}-paymentDate`}>
                    วันที่เอกสาร <span className="text-destructive">*</span>
                  </Label>
                  <DatePickerBE
                    id={`disb-${idx}-paymentDate`}
                    name={`disb_${idx}_paymentDate`}
                    required={true}
                    value={draft.paymentDate}
                    onChange={(_, str) =>
                      onUpdateDraft(fund, { paymentDate: str })
                    }
                    className={
                      dateErr ? "border-rose-500 ring-2 ring-rose-500/20" : ""
                    }
                  />
                  <ErrorSpeechBubble message={dateErr} />
                </div>

                <div
                  className="grid gap-2 relative"
                  data-has-error={!!costCenterErr}
                >
                  <Label htmlFor={`disb-${idx}-costCenterCode`}>
                    รหัสศูนย์ต้นทุน <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    type="text"
                    id={`disb-${idx}-costCenterCode`}
                    value={costCenterCode || ""}
                    readOnly
                    className={cn(
                      "bg-muted cursor-not-allowed font-mono",
                      costCenterErr
                        ? "border-rose-500 ring-2 ring-rose-500/20"
                        : "",
                    )}
                    placeholder="ดึงจากหน่วยงานอัตโนมัติ"
                  />
                  {!costCenterCode && (
                    <p className="text-xs text-destructive">
                      * ไม่พบรหัสศูนย์ต้นทุน กรุณาตรวจสอบข้อมูลหน่วยงานหรือระบุหน่วยงานที่รับฝากเบิก
                    </p>
                  )}
                  <ErrorSpeechBubble message={costCenterErr} />
                </div>

                <div
                  className="grid gap-2 relative"
                  data-has-error={!!budgetCodeErr}
                >
                  <Label htmlFor={`disb-${idx}-budgetCode`}>
                    รหัสงบประมาณ <span className="text-destructive">*</span>
                  </Label>
                  {sortedBudgetCodes.length > 0 ? (
                    <Select
                      value={draft.budgetCode}
                      onValueChange={(val) =>
                        onUpdateDraft(fund, { budgetCode: val || "" })
                      }
                    >
                      <SelectTrigger
                        id={`disb-${idx}-budgetCode`}
                        className={cn(
                          "w-full",
                          budgetCodeErr
                            ? "border-rose-500 ring-2 ring-rose-500/20"
                            : "",
                        )}
                      >
                        <SelectValue placeholder="-- เลือกรหัสงบประมาณ --">
                          {draft.budgetCode
                            ? (() => {
                                const match = sortedBudgetCodes.find(
                                  (b) => b.code === draft.budgetCode,
                                );
                                return match
                                  ? `${match.code} (พ.ศ. ${match.fiscalYear})${match.description ? ` - ${match.description}` : ""}`
                                  : draft.budgetCode;
                              })()
                            : "-- เลือกรหัสงบประมาณ --"}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {sortedBudgetCodes.map((b) => (
                          <SelectItem key={b.id} value={b.code}>
                            <span className="font-mono font-semibold mr-1.5">
                              {b.code}
                            </span>{" "}
                            (พ.ศ. {b.fiscalYear})
                            {b.description ? ` - ${b.description}` : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Input
                      type="text"
                      id={`disb-${idx}-budgetCode`}
                      value={draft.budgetCode}
                      onChange={(e) =>
                        onUpdateDraft(fund, { budgetCode: e.target.value })
                      }
                      placeholder="เช่น 2800100000000000"
                      required={true}
                      className={
                        budgetCodeErr
                          ? "border-rose-500 ring-2 ring-rose-500/20"
                          : ""
                      }
                    />
                  )}
                  <ErrorSpeechBubble message={budgetCodeErr} />
                </div>

                <div
                  className="grid gap-2 relative"
                  data-has-error={!!docNumErr}
                >
                  <Label htmlFor={`disb-${idx}-paymentDocNumber`}>
                    เลขเอกสาร <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    type="text"
                    id={`disb-${idx}-paymentDocNumber`}
                    value={draft.paymentDocNumber}
                    onChange={(e) =>
                      onUpdateDraft(fund, { paymentDocNumber: e.target.value })
                    }
                    placeholder="เช่น 3100011102"
                    required={true}
                    className={
                      docNumErr
                        ? "border-rose-500 ring-2 ring-rose-500/20"
                        : ""
                    }
                  />
                  <ErrorSpeechBubble message={docNumErr} />
                </div>

                <div
                  className="grid gap-2 relative"
                  data-has-error={!!docTypeErr}
                >
                  <Label htmlFor={idx === 0 ? "docType" : `disb-${idx}-docType`}>
                    ประเภทเอกสาร <span className="text-destructive">*</span>
                  </Label>
                  <Select
                    value={draft.docType}
                    onValueChange={(val) =>
                      onUpdateDraft(fund, { docType: val || "" })
                    }
                    required={true}
                  >
                    <SelectTrigger
                      id={idx === 0 ? "docType" : `disb-${idx}-docType`}
                      className={
                        docTypeErr
                          ? "border-rose-500 ring-2 ring-rose-500/20"
                          : ""
                      }
                    >
                      <SelectValue placeholder="เลือกประเภทเอกสาร..." />
                    </SelectTrigger>
                    <SelectContent>
                      {DOC_TYPES.map((dt) => (
                        <SelectItem key={dt} value={dt} label={dt}>
                          {dt}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <ErrorSpeechBubble message={docTypeErr} />
                </div>

                <div
                  className="grid gap-2 relative"
                  data-has-error={!!accountCodeErr}
                >
                  <Label htmlFor={`disb-${idx}-accountCode`}>
                    รหัสแยกประเภท <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    type="text"
                    id={`disb-${idx}-accountCode`}
                    placeholder="ขึ้นให้อัตโนมัติสอดคล้องกับประเภทสาธารณูปโภคที่เลือก"
                    required={true}
                    value={accountCode}
                    onChange={() => {}}
                    readOnly
                    className={cn(
                      "bg-muted cursor-not-allowed font-mono",
                      accountCodeErr
                        ? "border-rose-500 ring-2 ring-rose-500/20"
                        : "",
                    )}
                  />
                  <ErrorSpeechBubble message={accountCodeErr} />
                </div>

                <div
                  className="grid gap-2 relative md:col-span-2"
                  data-has-error={!!paidAmtErr}
                >
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <Label htmlFor={`disb-${idx}-paidAmount`}>
                      จำนวนเงินที่เบิกจ่าย ({fund}) (บาท){" "}
                      <span className="text-destructive">*</span>
                    </Label>
                    <div className="flex items-center gap-3">
                      {fund !== "เงินสมทบ" &&
                        maxReimbursableAmount !== null &&
                        maxReimbursableAmount > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateDraft(fund, {
                                paidAmount: maxReimbursableAmount.toFixed(2),
                              })
                            }
                            className="text-xs text-amber-600 dark:text-amber-400 hover:underline font-medium cursor-pointer"
                          >
                            ใช้ยอดสิทธิเบิกได้จริง (฿
                            {formatBaht(maxReimbursableAmount)})
                          </button>
                        )}
                      {invoiceAmount > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateDraft(fund, {
                              paidAmount: remainingForThis.toFixed(2),
                            })
                          }
                          className="text-xs text-primary hover:underline font-medium cursor-pointer"
                        >
                          เติมยอดคงเหลือ (฿{formatBaht(remainingForThis)})
                        </button>
                      )}
                    </div>
                  </div>
                  <Input
                    type="number"
                    step="0.01"
                    min="0.01"
                    id={`disb-${idx}-paidAmount`}
                    value={draft.paidAmount}
                    onChange={(e) =>
                      onUpdateDraft(fund, { paidAmount: e.target.value })
                    }
                    placeholder="0.00"
                    required={true}
                    className={cn(
                      "tabular-nums",
                      paidAmtErr || budgetCheck?.isInsufficient
                        ? "border-rose-500 ring-2 ring-rose-500/20"
                        : "",
                    )}
                  />
                  <ErrorSpeechBubble message={paidAmtErr} />

                  {/* Per-Code Net Remaining Budget Check (ONLY for งบประมาณ) */}
                  {fund === "งบประมาณ" && (
                    <div className="mt-1">
                      {isLoadingBudgetBalances && !budgetBalances ? (
                        <div className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                          <Loader2 className="size-3.5 animate-spin text-primary shrink-0" />
                          <span>กำลังตรวจสอบงบสุทธิคงเหลือ...</span>
                        </div>
                      ) : budgetBalances ? (
                        !draft.budgetCode?.trim() ? (
                          <div className="flex items-center gap-2 rounded-lg border border-dashed bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                            <Info className="size-3.5 shrink-0" />
                            <span>
                              กรุณาเลือกรหัสงบประมาณด้านบน เพื่อตรวจสอบงบสุทธิคงเหลือของหน่วยงาน
                            </span>
                          </div>
                        ) : budgetCheck ? (
                          <div
                            className={cn(
                              "rounded-xl border px-3.5 py-2.5 text-xs space-y-1.5",
                              budgetCheck.isInsufficient
                                ? "border-destructive/40 bg-destructive/10 text-destructive"
                                : "border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
                            )}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold">
                                งบสุทธิคงเหลือ (รหัส {budgetCheck.budgetCode})
                              </span>
                              <span className="font-bold tabular-nums text-sm">
                                ฿{formatBaht(budgetCheck.remainingAmount)}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] opacity-90 tabular-nums">
                              <span>
                                งบสุทธิ ฿{formatBaht(budgetCheck.netAmount)} · ใช้ไปแล้ว ฿{formatBaht(budgetCheck.spentAmount)}
                                {isEditMode ? " (ไม่รวมยอดเดิมของบิลนี้)" : ""}
                              </span>
                              {!budgetCheck.isInsufficient &&
                                budgetCheck.requestedAmount > 0 && (
                                  <span className="font-semibold">
                                    หลังหักบิลนี้จะคงเหลือ ฿
                                    {formatBaht(budgetCheck.projectedRemaining)}
                                  </span>
                                )}
                            </div>
                            {budgetCheck.isInsufficient && (
                              <div className="pt-1.5 border-t border-destructive/20 space-y-1.5">
                                <div className="flex items-start gap-1.5 font-medium">
                                  <AlertTriangle className="size-3.5 shrink-0 mt-0.5" />
                                  <span>
                                    {budgetCheck.hasNoAllocation
                                      ? `งบสุทธิคงเหลือไม่เพียงพอ: หน่วยงานยังไม่ได้รับจัดสรรหรือรับโอนงบประมาณในรหัสนี้ (ปีงบ พ.ศ. ${budgetBalances.fiscalYearBE})`
                                      : `งบสุทธิคงเหลือไม่เพียงพอ — ต้องการเบิก ฿${formatBaht(budgetCheck.requestedAmount)} แต่คงเหลือ ฿${formatBaht(budgetCheck.remainingAmount)} (ขาดอีก ฿${formatBaht(budgetCheck.shortfall)})`}
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-[11px] opacity-90">
                                    สามารถปรับลดยอดช่องงบประมาณ แล้วติ๊กเพิ่มแหล่งเงินอื่น (เช่น เงินทุนหมุนเวียน / เงินนอกงบประมาณอื่นๆ / เงินสมทบ) ให้ยอดรวมเท่าใบแจ้งหนี้ได้
                                  </span>
                                  {budgetCheck.remainingAmount > 0 && (
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      onClick={() =>
                                        onUpdateDraft("งบประมาณ", {
                                          paidAmount:
                                            budgetCheck.remainingAmount.toFixed(
                                              2,
                                            ),
                                        })
                                      }
                                      className="h-7 px-2.5 text-[11px] border-destructive/40 bg-background text-destructive hover:bg-destructive/10 shrink-0"
                                    >
                                      ใช้ยอดตามงบคงเหลือ (฿
                                      {formatBaht(budgetCheck.remainingAmount)})
                                    </Button>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        ) : null
                      ) : null}
                    </div>
                  )}
                </div>
              </div>

              {/* Per-Fund Evidence Attachment */}
              <div className="pt-3 border-t border-dashed space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <UploadCloud className="h-4 w-4 text-primary" />
                    <span className="text-sm font-medium">
                      ไฟล์แนบหลักฐาน ({fund})
                    </span>
                  </div>
                  {draft.existingAttachmentUrl && !draft.file && (
                    <a
                      href={draft.existingAttachmentUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      <FileText className="size-3.5" />
                      <span>ดูไฟล์ที่แนบไว้เดิม</span>
                      <ExternalLink className="size-3" />
                    </a>
                  )}
                </div>

                <FileUploadDropzone
                  id={`disb-${idx}-attachmentDirectPayment`}
                  name={`attachmentDirectPayment_${idx}`}
                  label={
                    draft.existingAttachmentUrl
                      ? `รายงานจ่ายตรง / รายงาน KTB (${fund}) — อัปโหลดใหม่เพื่อแทนไฟล์เดิม`
                      : `รายงานจ่ายตรง / รายงาน KTB (${fund})`
                  }
                  required={!draft.existingAttachmentUrl}
                  accept="image/*,.pdf"
                  value={draft.file}
                  onChange={(file) => onUpdateDraft(fund, { file })}
                  errorMessage={attachErr}
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* Live Reconciliation Summary Banner */}
      <div
        aria-live="polite"
        data-has-error={!!fieldErrors.disbursementsTotal}
        className={cn(
          "rounded-xl border p-4 space-y-2.5 transition-colors",
          totals.isExactMatch
            ? "border-emerald-500/40 bg-emerald-500/10"
            : totals.excess > 0 || fieldErrors.disbursementsTotal
              ? "border-destructive/40 bg-destructive/10"
              : "border-amber-500/40 bg-amber-500/10",
        )}
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
          <div>
            <div className="text-xs text-muted-foreground">
              รวมเป็นจำนวนเงิน (ใบแจ้งหนี้)
            </div>
            <div className="font-bold tabular-nums text-foreground">
              ฿{formatBaht(totals.invoiceAmount)}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">
              ผลรวมจำนวนเงินที่เบิกจ่าย ({orderedFunds.length} ประเภท)
            </div>
            <div className="font-bold tabular-nums text-foreground">
              ฿{formatBaht(totals.totalPaid)}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">สถานะยอดรวม</div>
            {totals.isExactMatch ? (
              <div className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="size-4 shrink-0" />
                <span>ยอดเบิกจ่ายรวมตรงกับยอดใบแจ้งหนี้พอดี</span>
              </div>
            ) : totals.shortfall > 0 ? (
              <div className="inline-flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-300 tabular-nums">
                <AlertTriangle className="size-4 shrink-0" />
                <span>ยังขาดอีก ฿{formatBaht(totals.shortfall)}</span>
              </div>
            ) : totals.excess > 0 ? (
              <div className="inline-flex items-center gap-1.5 font-semibold text-destructive tabular-nums">
                <AlertTriangle className="size-4 shrink-0" />
                <span>เกินยอดใบแจ้งหนี้ ฿{formatBaht(totals.excess)}</span>
              </div>
            ) : (
              <div className="text-xs text-muted-foreground">
                กรุณาระบุรวมเป็นจำนวนเงินในส่วนการรับใบแจ้งหนี้
              </div>
            )}
          </div>
        </div>

        {isPhoneNonContribOverLimit && (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-background/80 px-3 py-2 text-xs text-destructive">
            <AlertTriangle className="size-4 shrink-0 mt-0.5" />
            <span>
              ⚠️ ยอดเบิกจากแหล่งเงินราชการ (฿
              {formatBaht(totals.nonContributionTotal)}) เกินสิทธิที่เบิกจ่ายได้จริง
              (สูงสุด ฿{formatBaht(maxReimbursableAmount || 0)} บาท) —
              สามารถติ๊กเลือก &ldquo;เงินสมทบ&rdquo; เพื่อบันทึกยอดส่วนต่างให้รวมเท่ากับใบแจ้งหนี้พอดีได้
            </span>
          </div>
        )}

        {fieldErrors.disbursementsTotal && (
          <p className="text-xs text-destructive font-medium">
            {fieldErrors.disbursementsTotal[0]}
          </p>
        )}
      </div>
    </div>
  );
}
