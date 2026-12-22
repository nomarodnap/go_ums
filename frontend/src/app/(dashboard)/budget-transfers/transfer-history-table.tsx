"use client";

import { useMemo, useState } from "react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ExportExcelButton } from "@/components/ui/export-excel-button";
import { exportToExcel } from "@/lib/excel-export";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Ban,
  Loader2,
  Search,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  useTransferHistory,
  type TransferRecordDTO,
} from "@/lib/api/budget-transfer-hooks";

function formatMoney(val: number): string {
  return new Intl.NumberFormat("th-TH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(val) ? val : 0);
}

function formatThaiDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(d);
}

export interface TransferHistoryTableProps {
  fiscalYear: number;
  parentDepartmentId: string;
  budgetCode?: string;
  onOpenVoid: (record: TransferRecordDTO) => void;
}

export function TransferHistoryTable({
  fiscalYear,
  parentDepartmentId,
  budgetCode,
  onOpenVoid,
}: TransferHistoryTableProps) {
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "VOIDED">("ALL");
  const [directionFilter, setDirectionFilter] = useState<
    "ALL" | "ALLOCATE_TO_CHILD" | "RECALL_FROM_CHILD"
  >("ALL");
  const [searchTerm, setSearchTerm] = useState("");

  const { data, isLoading } = useTransferHistory(
    {
      fiscalYear,
      parentDepartmentId,
      budgetCode: budgetCode || undefined,
      status: statusFilter,
      direction: directionFilter,
    },
    Boolean(parentDepartmentId),
  );

  const items = data?.items ?? [];

  const filteredItems = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return items;
    return items.filter(
      (item) =>
        item.childDepartmentName.toLowerCase().includes(term) ||
        item.childShortName.toLowerCase().includes(term) ||
        item.budgetCode.toLowerCase().includes(term) ||
        item.note.toLowerCase().includes(term) ||
        item.createdByName.toLowerCase().includes(term) ||
        item.voidReason.toLowerCase().includes(term),
    );
  }, [items, searchTerm]);

  const handleExportExcel = () => {
    exportToExcel({
      filename: `ประวัติโอนงบให้หน่วยลูก_${fiscalYear}`,
      sheetName: `ประวัติโอนงบ ${fiscalYear}`,
      data: filteredItems,
      columns: [
        { header: "ลำดับ", transform: (_, i) => i + 1, width: 8 },
        {
          header: "วันเวลา",
          transform: (r) => formatThaiDateTime(r.createdAt),
          width: 22,
        },
        {
          header: "ทิศทาง",
          transform: (r) =>
            r.direction === "ALLOCATE_TO_CHILD" ? "โอนให้หน่วยลูก" : "ดึงคืนหน่วยแม่",
          width: 18,
        },
        { header: "หน่วยงานแม่", key: "parentDepartmentName", width: 28 },
        { header: "หน่วยงานลูก", key: "childDepartmentName", width: 28 },
        { header: "รหัสงบประมาณ", key: "budgetCode", width: 22 },
        { header: "จำนวนเงิน (บาท)", transform: (r) => Number(r.amount || 0), width: 18 },
        { header: "หมายเหตุ", key: "note", width: 28 },
        { header: "ผู้ทำรายการ", key: "createdByName", width: 20 },
        {
          header: "สถานะ",
          transform: (r) => (r.status === "ACTIVE" ? "ใช้งานอยู่" : "ยกเลิกแล้ว"),
          width: 14,
        },
        { header: "ผู้ยกเลิก", key: "voidedByName", width: 20 },
        { header: "เหตุผลที่ยกเลิก", key: "voidReason", width: 26 },
      ],
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div role="search" className="relative w-full lg:max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
          <Input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="ค้นหาหน่วยลูก, รหัสงบ, หมายเหตุ, ผู้ทำรายการ..."
            aria-label="ค้นหาประวัติการโอน"
            className="pl-9"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={directionFilter}
            onValueChange={(val) => {
              if (val) setDirectionFilter(val as typeof directionFilter);
            }}
          >
            <SelectTrigger className="w-[165px]">
              <SelectValue>
                {directionFilter === "ALL"
                  ? "ทุกทิศทาง"
                  : directionFilter === "ALLOCATE_TO_CHILD"
                    ? "โอนให้หน่วยลูก"
                    : "ดึงคืนหน่วยแม่"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">ทุกทิศทาง</SelectItem>
              <SelectItem value="ALLOCATE_TO_CHILD">โอนให้หน่วยลูก</SelectItem>
              <SelectItem value="RECALL_FROM_CHILD">ดึงคืนหน่วยแม่</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={statusFilter}
            onValueChange={(val) => {
              if (val) setStatusFilter(val as typeof statusFilter);
            }}
          >
            <SelectTrigger className="w-[140px]">
              <SelectValue>
                {statusFilter === "ALL"
                  ? "ทุกสถานะ"
                  : statusFilter === "ACTIVE"
                    ? "ใช้งานอยู่"
                    : "ยกเลิกแล้ว"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">ทุกสถานะ</SelectItem>
              <SelectItem value="ACTIVE">ใช้งานอยู่</SelectItem>
              <SelectItem value="VOIDED">ยกเลิกแล้ว</SelectItem>
            </SelectContent>
          </Select>

          <ExportExcelButton
            onExport={handleExportExcel}
            disabled={filteredItems.length === 0}
          />
        </div>
      </div>

      <div
        tabIndex={0}
        role="region"
        aria-label={`ตารางประวัติการโอนงบประมาณ ปี พ.ศ. ${fiscalYear}`}
        className="rounded-xl border bg-card shadow-sm overflow-x-auto"
      >
        <Table>
          <TableHeader className="bg-muted/60 sticky top-0 z-10">
            <TableRow>
              <TableHead scope="col" className="min-w-[145px]">
                วันเวลา
              </TableHead>
              <TableHead scope="col" className="min-w-[140px]">
                ทิศทาง
              </TableHead>
              <TableHead scope="col" className="min-w-[210px]">
                หน่วยงานลูก
              </TableHead>
              <TableHead scope="col" className="min-w-[155px]">
                รหัสงบประมาณ
              </TableHead>
              <TableHead scope="col" className="text-right min-w-[130px]">
                จำนวนเงิน (บาท)
              </TableHead>
              <TableHead scope="col" className="min-w-[170px]">
                หมายเหตุ / ผู้ทำรายการ
              </TableHead>
              <TableHead scope="col" className="min-w-[160px]">
                สถานะ
              </TableHead>
              <TableHead scope="col" className="text-center min-w-[115px]">
                จัดการ
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={8} className="h-28 text-center text-muted-foreground">
                  <div className="inline-flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>กำลังโหลดประวัติการโอน...</span>
                  </div>
                </TableCell>
              </TableRow>
            ) : filteredItems.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="h-28 text-center text-muted-foreground">
                  ยังไม่มีประวัติการโอนงบประมาณตามเงื่อนไขที่เลือก
                </TableCell>
              </TableRow>
            ) : (
              filteredItems.map((record) => {
                const isVoided = record.status === "VOIDED";
                const isAllocate = record.direction === "ALLOCATE_TO_CHILD";

                return (
                  <TableRow
                    key={record.id}
                    className={cn(isVoided && "opacity-65 bg-muted/20")}
                  >
                    <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                      {formatThaiDateTime(record.createdAt)}
                    </TableCell>
                    <TableCell>
                      {isAllocate ? (
                        <Badge
                          variant="secondary"
                          className="gap-1 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20"
                        >
                          <ArrowUpRight className="h-3.5 w-3.5" />
                          <span>โอนให้หน่วยลูก</span>
                        </Badge>
                      ) : (
                        <Badge
                          variant="secondary"
                          className="gap-1 bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20"
                        >
                          <ArrowDownLeft className="h-3.5 w-3.5" />
                          <span>ดึงคืนหน่วยแม่</span>
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="font-medium">{record.childDepartmentName}</div>
                      {record.childShortName && (
                        <div className="text-xs text-muted-foreground">
                          {record.childShortName}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="font-mono text-xs">{record.budgetCode}</div>
                      {record.budgetCodeName && (
                        <div className="text-xs text-muted-foreground truncate max-w-[190px]">
                          {record.budgetCodeName}
                        </div>
                      )}
                    </TableCell>
                    <TableCell
                      className={cn(
                        "text-right tabular-nums font-semibold",
                        isVoided && "line-through text-muted-foreground",
                      )}
                    >
                      ฿{formatMoney(record.amount)}
                    </TableCell>
                    <TableCell>
                      <div className="text-xs text-foreground">
                        {record.note || "-"}
                      </div>
                      {record.createdByName && (
                        <div className="text-[11px] text-muted-foreground mt-0.5">
                          โดย: {record.createdByName}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      {isVoided ? (
                        <div className="space-y-0.5">
                          <Badge variant="destructive" className="text-[11px]">
                            ยกเลิกแล้ว
                          </Badge>
                          {record.voidedByName && (
                            <div className="text-[11px] text-muted-foreground">
                              ผู้ยกเลิก: {record.voidedByName}
                            </div>
                          )}
                          {record.voidReason && (
                            <div className="text-[11px] text-muted-foreground">
                              เหตุผล: {record.voidReason}
                            </div>
                          )}
                        </div>
                      ) : (
                        <Badge
                          variant="outline"
                          className="text-[11px] border-emerald-500/30 text-emerald-700 dark:text-emerald-400"
                        >
                          ใช้งานอยู่
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-center">
                      {!isVoided ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => onOpenVoid(record)}
                          className="h-8 gap-1 text-xs text-destructive hover:text-destructive hover:bg-destructive/10"
                        >
                          <Ban className="h-3.5 w-3.5" />
                          <span>ยกเลิกรายการ</span>
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">-</span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
