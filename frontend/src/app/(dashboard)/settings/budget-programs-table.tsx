"use client";

import { useState } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
  CheckCircle2,
  Edit2,
  FolderKanban,
  Loader2,
  PlusCircle,
  Search,
  Trash2,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import {
  type BudgetProgram,
  useBudgetPrograms,
  useDeleteBudgetProgram,
  useUpdateBudgetProgram,
} from "@/lib/api/budget-allocation-hooks";
import { BudgetProgramDialog } from "./budget-program-dialog";

const TYPE_BADGE_STYLES: Record<string, string> = {
  แผนงาน: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/25",
  ผลผลิต: "bg-purple-500/10 text-purple-700 dark:text-purple-300 border-purple-500/25",
  โครงการ: "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25",
  กิจกรรม: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25",
};

function extractErrorMessage(err: unknown): string {
  if (err && typeof err === "object") {
    const rec = err as Record<string, unknown>;
    if (rec.data && typeof rec.data === "object") {
      const data = rec.data as Record<string, unknown>;
      if (typeof data.detail === "string" && data.detail.trim()) return data.detail;
    }
    if (typeof rec.detail === "string" && rec.detail.trim()) return rec.detail;
    if (typeof rec.message === "string" && rec.message.trim()) return rec.message;
  }
  return err instanceof Error && err.message ? err.message : "ดำเนินการไม่สำเร็จ";
}

export function BudgetProgramsTable() {
  const { data: programs = [], isLoading, error } = useBudgetPrograms();
  const deleteMutation = useDeleteBudgetProgram();
  const updateMutation = useUpdateBudgetProgram();
  const isMutating = deleteMutation.isPending || updateMutation.isPending;

  const [searchTerm, setSearchTerm] = useState("");
  const [yearFilter, setYearFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<BudgetProgram | null>(null);
  const [itemToDelete, setItemToDelete] = useState<BudgetProgram | null>(null);

  const availableYears = Array.from(
    new Set(programs.map((p) => p.fiscalYear).filter((y) => y > 0)),
  ).sort((a, b) => b - a);

  const filteredData = programs.filter((item) => {
    const q = searchTerm.trim().toLowerCase();
    const matchesSearch =
      q === "" ||
      item.name.toLowerCase().includes(q) ||
      (item.description || "").toLowerCase().includes(q);
    const matchesYear = yearFilter === "all" || String(item.fiscalYear) === yearFilter;
    const matchesType = typeFilter === "all" || item.programType === typeFilter;
    const matchesStatus =
      statusFilter === "all" ||
      (statusFilter === "active" ? item.isActive : !item.isActive);
    return matchesSearch && matchesYear && matchesType && matchesStatus;
  });

  const handleToggleStatus = async (item: BudgetProgram) => {
    try {
      await updateMutation.mutateAsync({
        id: item.id,
        data: { isActive: !item.isActive },
      });
      toast.success(item.isActive ? "ปิดใช้งานรายการแล้ว" : "เปิดใช้งานรายการแล้ว");
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const handleConfirmDelete = async () => {
    if (!itemToDelete) return;
    try {
      await deleteMutation.mutateAsync(itemToDelete.id);
      toast.success(`ลบ "${itemToDelete.name}" เรียบร้อยแล้ว`);
      setItemToDelete(null);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div role="search" className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Input
              type="search"
              name="programSearch"
              aria-label="ค้นหาชื่อแผนงาน ผลผลิต โครงการ หรือกิจกรรม"
              placeholder="ค้นหาชื่อแผนงาน, ผลผลิต, โครงการ, กิจกรรม..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-9 h-9"
            />
          </div>

          <div className="w-[155px]">
            <Select
              value={yearFilter}
              onValueChange={(val) => {
                if (val) setYearFilter(val);
              }}
            >
              <SelectTrigger className="h-9" aria-label="กรองตามปีงบประมาณ">
                <SelectValue placeholder="ทุกปีงบประมาณ">
                  {yearFilter === "all" ? "ทุกปีงบประมาณ" : `ปี พ.ศ. ${yearFilter}`}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">ทุกปีงบประมาณ</SelectItem>
                {availableYears.map((yr) => (
                  <SelectItem key={yr} value={String(yr)}>
                    ปี พ.ศ. {yr}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="w-[150px]">
            <Select
              value={typeFilter}
              onValueChange={(val) => {
                if (val) setTypeFilter(val);
              }}
            >
              <SelectTrigger className="h-9" aria-label="กรองตามประเภท">
                <SelectValue placeholder="ทุกประเภท">
                  {typeFilter === "all" ? "ทุกประเภท" : typeFilter}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">ทุกประเภท</SelectItem>
                <SelectItem value="แผนงาน">แผนงาน</SelectItem>
                <SelectItem value="ผลผลิต">ผลผลิต</SelectItem>
                <SelectItem value="โครงการ">โครงการ</SelectItem>
                <SelectItem value="กิจกรรม">กิจกรรม</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="w-[140px]">
            <Select
              value={statusFilter}
              onValueChange={(val) => {
                if (val) setStatusFilter(val);
              }}
            >
              <SelectTrigger className="h-9" aria-label="กรองตามสถานะ">
                <SelectValue placeholder="ทุกสถานะ">
                  {statusFilter === "all"
                    ? "ทุกสถานะ"
                    : statusFilter === "active"
                      ? "เปิดใช้งาน"
                      : "ปิดใช้งาน"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">ทุกสถานะ</SelectItem>
                <SelectItem value="active">เปิดใช้งาน</SelectItem>
                <SelectItem value="inactive">ปิดใช้งาน</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <Button
          type="button"
          onClick={() => {
            setEditingItem(null);
            setDialogOpen(true);
          }}
          className="shrink-0 h-9 gap-1.5 shadow-sm"
        >
          <PlusCircle className="h-4 w-4" />
          เพิ่มแผนงาน/ผลผลิต/โครงการ/กิจกรรม
        </Button>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/25 bg-rose-50/50 dark:bg-rose-950/20 p-6 text-center text-sm text-rose-600 dark:text-rose-400"
        >
          ไม่สามารถโหลดข้อมูลแผนงาน/ผลผลิต/โครงการ/กิจกรรมได้ กรุณาลองใหม่อีกครั้ง
        </div>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-label="ตารางทะเบียนแผนงาน ผลผลิต โครงการ และกิจกรรม"
          className="rounded-xl border border-border/70 bg-card shadow-xs overflow-x-auto"
        >
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/40 hover:bg-muted/40 border-b border-border/70">
                <TableHead className="w-[115px] font-semibold">ปีงบประมาณ</TableHead>
                <TableHead className="w-[110px] font-semibold">ประเภท</TableHead>
                <TableHead className="font-semibold min-w-[260px]">ชื่อแผนงาน / ผลผลิต / โครงการ / กิจกรรม</TableHead>
                <TableHead className="font-semibold">คำอธิบาย / หมายเหตุ</TableHead>
                <TableHead className="w-[130px] text-center font-semibold">สถานะ</TableHead>
                <TableHead className="w-[110px] text-right font-semibold">จัดการ</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow>
                  <TableCell colSpan={6} className="h-36 text-center text-muted-foreground">
                    <div className="inline-flex items-center gap-2 text-sm">
                      <Loader2 className="h-4 w-4 animate-spin text-primary" />
                      <span>กำลังโหลดข้อมูล...</span>
                    </div>
                  </TableCell>
                </TableRow>
              ) : filteredData.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="h-40 text-center text-muted-foreground">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <FolderKanban className="h-8 w-8 text-muted-foreground/40" />
                      <span className="text-sm">ยังไม่มีข้อมูลแผนงาน/ผลผลิต/โครงการ/กิจกรรมในระบบ</span>
                      <span className="text-xs">
                        กดปุ่ม &quot;เพิ่มแผนงาน/ผลผลิต/โครงการ/กิจกรรม&quot; เพื่อลงทะเบียนชื่อที่ใช้จับคู่กับไฟล์ Excel
                      </span>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                filteredData.map((item) => (
                  <TableRow key={item.id} className="hover:bg-muted/30 transition-colors">
                    <TableCell>
                      <Badge variant="outline" className="font-semibold text-xs border-border/80">
                        พ.ศ. {item.fiscalYear}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={`font-medium text-xs ${TYPE_BADGE_STYLES[item.programType] ?? ""}`}
                      >
                        {item.programType}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-medium text-sm text-foreground">
                      {item.name}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {item.description || "-"}
                    </TableCell>
                    <TableCell className="text-center">
                      <button
                        type="button"
                        onClick={() => handleToggleStatus(item)}
                        disabled={isMutating}
                        className="cursor-pointer transition-opacity hover:opacity-80 inline-block"
                      >
                        {item.isActive ? (
                          <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25 gap-1">
                            <CheckCircle2 className="h-3 w-3" />
                            เปิดใช้งาน
                          </Badge>
                        ) : (
                          <Badge variant="secondary" className="gap-1 text-muted-foreground">
                            <XCircle className="h-3 w-3" />
                            ปิดใช้งาน
                          </Badge>
                        )}
                      </button>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-primary"
                          aria-label={`แก้ไข ${item.name}`}
                          onClick={() => {
                            setEditingItem(item);
                            setDialogOpen(true);
                          }}
                        >
                          <Edit2 className="h-4 w-4" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                          aria-label={`ลบ ${item.name}`}
                          onClick={() => setItemToDelete(item)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      )}

      <BudgetProgramDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        programToEdit={editingItem}
        defaultFiscalYear={yearFilter !== "all" ? parseInt(yearFilter, 10) : undefined}
      />

      <AlertDialog
        open={Boolean(itemToDelete)}
        onOpenChange={(open) => {
          if (!open) setItemToDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>ยืนยันการลบแผนงาน/ผลผลิต/โครงการ/กิจกรรม</AlertDialogTitle>
            <AlertDialogDescription>
              ต้องการลบรายการ <strong>{itemToDelete?.name}</strong> ออกจากฐานข้อมูลใช่หรือไม่?
              (หากรายการนี้ถูกใช้จัดสรรงบประมาณแล้ว ระบบจะป้องกันไม่ให้ลบเพื่อรักษาประวัติ)
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>ยกเลิก</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmDelete}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              ยืนยันการลบ
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
