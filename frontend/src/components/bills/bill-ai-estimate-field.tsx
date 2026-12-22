"use client";

import { Loader2, RefreshCw, Sparkles, Info, AlertTriangle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import type { AIEstimateBillResponse } from "@/lib/api/ai-hooks";

function formatBaht(v: number): string {
  return new Intl.NumberFormat("th-TH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(v) ? v : 0);
}

const CONFIDENCE_META: Record<
  string,
  { label: string; className: string }
> = {
  HIGH: {
    label: "ความมั่นใจสูง",
    className:
      "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  },
  MEDIUM: {
    label: "ความมั่นใจปานกลาง",
    className:
      "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  },
  LOW: {
    label: "ความมั่นใจต่ำ",
    className:
      "border-muted-foreground/30 bg-muted text-muted-foreground",
  },
};

export interface BillAIEstimateFieldProps {
  value: number | string;
  estimateResult: AIEstimateBillResponse | null;
  isEstimating: boolean;
  estimateError: string | null;
  canEstimate: boolean;
  onRecalculate: () => void;
}

export function BillAIEstimateField({
  value,
  estimateResult,
  isEstimating,
  estimateError,
  canEstimate,
  onRecalculate,
}: BillAIEstimateFieldProps) {
  const displayValue =
    value === "" || value === null || value === undefined
      ? ""
      : typeof value === "number" && Number.isFinite(value)
        ? value.toFixed(2)
        : String(value);

  const confMeta =
    CONFIDENCE_META[estimateResult?.confidenceLevel || "LOW"] ||
    CONFIDENCE_META.LOW;

  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5">
          <Label htmlFor="estimatedAmount">ค่าใช้จ่ายโดยประมาณการ</Label>
          <Badge
            variant="secondary"
            className="text-[10px] h-4.5 px-1.5 gap-1 bg-primary/10 text-primary border-primary/20 font-medium"
          >
            <Sparkles className="size-2.5" />
            <span>
              {estimateResult?.method === "statistical"
                ? "สถิติย้อนหลัง"
                : "AI"}
            </span>
          </Badge>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!canEstimate || isEstimating}
          onClick={onRecalculate}
          className="h-6 px-2 text-[11px] text-primary hover:bg-primary/10 gap-1 cursor-pointer"
        >
          {isEstimating ? (
            <Loader2 className="size-3 animate-spin" />
          ) : (
            <RefreshCw className="size-3" />
          )}
          <span>คำนวณใหม่ (AI)</span>
        </Button>
      </div>

      <Input
        type="number"
        step="0.01"
        id="estimatedAmount"
        name="estimatedAmount"
        value={displayValue}
        readOnly
        className="bg-muted cursor-not-allowed font-medium tabular-nums"
        placeholder={
          isEstimating
            ? "AI กำลังวิเคราะห์ประวัติย้อนหลัง..."
            : "AI คำนวณอัตโนมัติเมื่อเลือกหมายเลขและรอบบิล"
        }
      />

      {isEstimating && (
        <div className="flex items-center gap-1.5 text-[11px] text-primary">
          <Loader2 className="size-3 animate-spin shrink-0" />
          <span>AI กำลังวิเคราะห์ประวัติบิลย้อนหลังและแนวโน้มฤดูกาล...</span>
        </div>
      )}

      {!isEstimating && estimateError && (
        <div className="flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">
          <AlertTriangle className="size-3.5 shrink-0 mt-0.5" />
          <span>{estimateError}</span>
        </div>
      )}

      {!isEstimating && !estimateError && estimateResult && (
        estimateResult.method === "no_history" ? (
          <div className="flex items-start gap-1.5 rounded-lg border border-dashed bg-muted/30 px-2.5 py-1.5 text-[11px] text-muted-foreground">
            <Info className="size-3.5 shrink-0 mt-0.5" />
            <span>{estimateResult.reasoning}</span>
          </div>
        ) : (
          <div className="rounded-xl border border-primary/20 bg-primary/[0.04] px-3 py-2 text-[11px] space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge
                variant="outline"
                className={cn("text-[10px] h-4.5 px-1.5 font-medium", confMeta.className)}
              >
                {confMeta.label}
              </Badge>
              <span className="text-muted-foreground">
                {estimateResult.sampleMonths > 0
                  ? `อ้างอิง ${estimateResult.sampleMonths} เดือน`
                  : "อ้างอิงค่าเฉลี่ยหน่วยงาน"}
              </span>
              {estimateResult.lowerBound != null &&
                estimateResult.upperBound != null && (
                  <span className="text-muted-foreground tabular-nums">
                    · ช่วงคาดการณ์{" "}
                    <strong className="text-foreground">
                      ฿{formatBaht(estimateResult.lowerBound)} – ฿
                      {formatBaht(estimateResult.upperBound)}
                    </strong>
                  </span>
                )}
            </div>
            {estimateResult.reasoning && (
              <p className="text-muted-foreground leading-relaxed">
                {estimateResult.reasoning}
              </p>
            )}
          </div>
        )
      )}
    </div>
  );
}
