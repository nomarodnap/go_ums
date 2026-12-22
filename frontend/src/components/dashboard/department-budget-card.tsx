"use client";

import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  Info,
  Wallet,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";

export interface DashboardBudgetCodeItemDTO {
  budgetCode: string;
  budgetCodeName: string;
  allocatedAmount: number;
  transferredAmount: number;
  netAmount: number;
  spentAmount: number;
  remainingAmount: number;
}

export type DashboardBudgetStatus =
  | "HEALTHY"
  | "WARNING"
  | "OVER_BUDGET"
  | "NO_BUDGET";

export interface DashboardBudgetSummaryDTO {
  fiscalYearBE: number;
  allocatedAmount: number;
  transferredAmount: number;
  netBudget: number;
  paidAmount: number;
  pendingAmount: number;
  spentAmount: number;
  remainingAmount: number;
  utilizationPct: number;
  status: DashboardBudgetStatus;
  items: DashboardBudgetCodeItemDTO[];
}

function formatMoney(amount: number): string {
  return new Intl.NumberFormat("th-TH", {
    style: "currency",
    currency: "THB",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(amount) ? amount : 0);
}

function formatSignedMoney(amount: number): string {
  if (!Number.isFinite(amount) || amount === 0) return formatMoney(0);
  const sign = amount > 0 ? "+" : "-";
  return `${sign}${formatMoney(Math.abs(amount))}`;
}

const STATUS_META: Record<
  DashboardBudgetStatus,
  {
    label: string;
    badgeClass: string;
    barClass: string;
    icon: typeof CheckCircle2;
  }
> = {
  HEALTHY: {
    label: "งบประมาณอยู่ในเกณฑ์ปกติ",
    badgeClass:
      "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
    barClass: "bg-emerald-500",
    icon: CheckCircle2,
  },
  WARNING: {
    label: "งบใกล้หมด (ใช้ไป ≥ 80%)",
    badgeClass:
      "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
    barClass: "bg-amber-500",
    icon: AlertTriangle,
  },
  OVER_BUDGET: {
    label: "เกินงบประมาณ",
    badgeClass:
      "border-destructive/30 bg-destructive/10 text-destructive",
    barClass: "bg-destructive",
    icon: AlertTriangle,
  },
  NO_BUDGET: {
    label: "ยังไม่ได้รับจัดสรรงบประมาณ",
    badgeClass:
      "border-muted-foreground/30 bg-muted text-muted-foreground",
    barClass: "bg-muted-foreground/40",
    icon: Info,
  },
};

export interface DepartmentBudgetCardProps {
  summary?: DashboardBudgetSummaryDTO | null;
  canTransferToChildren?: boolean;
  canViewBudgets?: boolean;
}

export function DepartmentBudgetCard({
  summary,
  canTransferToChildren = false,
  canViewBudgets = false,
}: DepartmentBudgetCardProps) {
  if (!summary) return null;

  const meta = STATUS_META[summary.status] ?? STATUS_META.NO_BUDGET;
  const StatusIcon = meta.icon;
  const barWidth = Math.min(100, Math.max(0, summary.utilizationPct || 0));

  return (
    <Card className="border-black/[0.06] dark:border-white/[0.08] shadow-sm">
      <CardHeader className="pb-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Wallet className="size-4" />
              </div>
              <CardTitle className="text-base sm:text-lg font-semibold tracking-tight">
                สถานะงบประมาณของหน่วยงาน
              </CardTitle>
              <Badge variant="secondary" className="text-xs font-medium">
                ปีงบประมาณ พ.ศ. {summary.fiscalYearBE}
              </Badge>
              <Badge
                variant="outline"
                className={cn("text-xs font-medium gap-1", meta.badgeClass)}
              >
                <StatusIcon className="size-3.5" />
                <span>{meta.label}</span>
              </Badge>
            </div>
            <CardDescription className="text-xs sm:text-sm">
              เปรียบเทียบงบประมาณสุทธิ (งบจัดสรร + โอนเปลี่ยนแปลง) กับภาระค่าสาธารณูปโภคสะสมในปีงบประมาณ พ.ศ. {summary.fiscalYearBE} (ต.ค. {summary.fiscalYearBE - 1} – ก.ย. {summary.fiscalYearBE})
            </CardDescription>
          </div>

          {(canTransferToChildren || canViewBudgets) && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {canTransferToChildren && (
                <Link
                  href="/budget-transfers"
                  className={cn(
                    buttonVariants({ variant: "outline", size: "sm" }),
                    "h-8 gap-1.5 text-xs",
                  )}
                >
                  <ArrowLeftRight className="size-3.5" />
                  <span>โอนงบให้หน่วยลูก</span>
                </Link>
              )}
              {canViewBudgets && (
                <Link
                  href="/budgets"
                  className={cn(
                    buttonVariants({ variant: "ghost", size: "sm" }),
                    "h-8 gap-1 text-xs text-primary",
                  )}
                >
                  <span>ดูรายละเอียดงบ</span>
                  <ArrowRight className="size-3.5" />
                </Link>
              )}
            </div>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        {summary.status === "NO_BUDGET" ? (
          <div className="rounded-xl border border-dashed bg-muted/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-sm">
              <Info className="size-4.5 text-muted-foreground mt-0.5 shrink-0" />
              <div className="space-y-0.5">
                <p className="font-medium text-foreground">
                  ยังไม่ได้รับจัดสรรงบประมาณในปีงบประมาณ พ.ศ. {summary.fiscalYearBE}
                </p>
                <p className="text-xs text-muted-foreground">
                  เมื่อหน่วยงานได้รับจัดสรรงบประมาณหรือรับโอนงบจากหน่วยแม่ ระบบจะแสดงวงเงินและสัดส่วนการเบิกจ่ายที่นี่โดยอัตโนมัติ
                </p>
              </div>
            </div>
            {summary.spentAmount > 0 && (
              <div className="text-left sm:text-right shrink-0">
                <div className="text-xs text-muted-foreground">ภาระค่าใช้จ่ายสะสมปีงบนี้</div>
                <div className="text-base font-bold tabular-nums text-foreground">
                  {formatMoney(summary.spentAmount)}
                </div>
              </div>
            )}
          </div>
        ) : (
          <>
            {/* 5 Budget KPI Metrics */}
            <div className="grid gap-3 grid-cols-2 lg:grid-cols-5">
              <div className="rounded-xl border border-border/60 bg-muted/20 p-3.5">
                <div className="text-xs text-muted-foreground">งบจัดสรร</div>
                <div className="mt-1 text-base sm:text-lg font-bold tabular-nums text-foreground">
                  {formatMoney(summary.allocatedAmount)}
                </div>
              </div>

              <div className="rounded-xl border border-border/60 bg-muted/20 p-3.5">
                <div className="text-xs text-muted-foreground">โอนเปลี่ยนแปลง</div>
                <div
                  className={cn(
                    "mt-1 text-base sm:text-lg font-bold tabular-nums",
                    summary.transferredAmount > 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : summary.transferredAmount < 0
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-muted-foreground",
                  )}
                >
                  {formatSignedMoney(summary.transferredAmount)}
                </div>
              </div>

              <div className="rounded-xl border border-primary/20 bg-primary/[0.04] p-3.5">
                <div className="text-xs text-muted-foreground">งบประมาณสุทธิ</div>
                <div className="mt-1 text-base sm:text-lg font-bold tabular-nums text-primary">
                  {formatMoney(summary.netBudget)}
                </div>
              </div>

              <div className="rounded-xl border border-border/60 bg-muted/20 p-3.5">
                <div className="text-xs text-muted-foreground">ใช้จ่ายสะสมปีงบ</div>
                <div className="mt-1 text-base sm:text-lg font-bold tabular-nums text-foreground">
                  {formatMoney(summary.spentAmount)}
                </div>
                <div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                  จ่ายแล้ว {formatMoney(summary.paidAmount)}
                  {summary.pendingAmount > 0
                    ? ` · รอเบิก ${formatMoney(summary.pendingAmount)}`
                    : ""}
                </div>
              </div>

              <div className="rounded-xl border border-border/60 bg-muted/20 p-3.5 col-span-2 lg:col-span-1">
                <div className="text-xs text-muted-foreground">งบประมาณคงเหลือ</div>
                <div
                  className={cn(
                    "mt-1 text-base sm:text-lg font-bold tabular-nums",
                    summary.remainingAmount < 0
                      ? "text-destructive"
                      : summary.status === "WARNING"
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-emerald-600 dark:text-emerald-400",
                  )}
                >
                  {formatMoney(summary.remainingAmount)}
                </div>
              </div>
            </div>

            {/* Utilization Progress Bar */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-muted-foreground">
                  สัดส่วนการใช้งบประมาณสะสมประจำปีงบประมาณ พ.ศ. {summary.fiscalYearBE}
                </span>
                <span
                  className={cn(
                    "font-bold tabular-nums",
                    summary.status === "OVER_BUDGET"
                      ? "text-destructive"
                      : summary.status === "WARNING"
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-emerald-600 dark:text-emerald-400",
                  )}
                >
                  {summary.utilizationPct.toFixed(1)}%
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="สัดส่วนการใช้งบประมาณของหน่วยงาน"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(barWidth)}
                className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
              >
                <div
                  className={cn("h-full rounded-full transition-all duration-500", meta.barClass)}
                  style={{ width: `${barWidth}%` }}
                />
              </div>

              {summary.status === "OVER_BUDGET" && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                >
                  <AlertTriangle className="size-4 shrink-0" />
                  <span>
                    ค่าสาธารณูปโภคสะสมเกินงบประมาณสุทธิแล้ว {formatMoney(Math.abs(summary.remainingAmount))} กรุณาพิจารณาขอโอนเปลี่ยนแปลงงบประมาณหรือจัดสรรเพิ่มเติม
                  </span>
                </div>
              )}

              {summary.status === "WARNING" && (
                <div
                  role="status"
                  className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300"
                >
                  <AlertTriangle className="size-4 shrink-0" />
                  <span>
                    งบประมาณถูกใช้ไปแล้ว {summary.utilizationPct.toFixed(1)}% คงเหลือ {formatMoney(summary.remainingAmount)} ควรติดตามการใช้จ่ายและวางแผนขอรับจัดสรรเพิ่มหากไม่เพียงพอถึงสิ้นปีงบ
                  </span>
                </div>
              )}
            </div>

            {/* Per Budget Code Breakdown */}
            {summary.items.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-muted-foreground">
                  รายละเอียดแยกรายรหัสงบประมาณ ({summary.items.length} รหัส)
                </div>
                <div
                  tabIndex={0}
                  role="region"
                  aria-label="รายละเอียดงบประมาณแยกรายรหัสงบประมาณ"
                  className="rounded-xl border overflow-x-auto"
                >
                  <table className="w-full text-xs">
                    <thead className="bg-muted/50 text-muted-foreground">
                      <tr>
                        <th scope="col" className="text-left font-medium px-3 py-2">
                          รหัสงบประมาณ
                        </th>
                        <th scope="col" className="text-right font-medium px-3 py-2">
                          งบจัดสรร
                        </th>
                        <th scope="col" className="text-right font-medium px-3 py-2">
                          โอนเปลี่ยนแปลง
                        </th>
                        <th scope="col" className="text-right font-medium px-3 py-2">
                          งบสุทธิ
                        </th>
                        <th scope="col" className="text-right font-medium px-3 py-2">
                          เบิกจ่ายตามรหัสนี้
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {summary.items.map((item) => (
                        <tr key={item.budgetCode} className="hover:bg-muted/20">
                          <td className="px-3 py-2">
                            <div className="font-mono font-medium text-foreground">
                              {item.budgetCode}
                            </div>
                            {item.budgetCodeName && (
                              <div className="text-[11px] text-muted-foreground">
                                {item.budgetCodeName}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                            {formatMoney(item.allocatedAmount)}
                          </td>
                          <td
                            className={cn(
                              "px-3 py-2 text-right tabular-nums font-medium",
                              item.transferredAmount > 0
                                ? "text-emerald-600 dark:text-emerald-400"
                                : item.transferredAmount < 0
                                  ? "text-amber-600 dark:text-amber-400"
                                  : "text-muted-foreground",
                            )}
                          >
                            {formatSignedMoney(item.transferredAmount)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums font-semibold text-foreground">
                            {formatMoney(item.netAmount)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                            {formatMoney(item.spentAmount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
