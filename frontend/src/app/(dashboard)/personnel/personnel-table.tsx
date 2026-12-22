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
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { DepartmentCombobox } from "@/components/ui/department-combobox";
import { SortableHeader, useTableSort } from "@/components/ui/sortable-header";
import { ExportExcelButton } from "@/components/ui/export-excel-button";
import { exportToExcel } from "@/lib/excel-export";
import {
  Ban,
  CheckCircle,
  Edit,
  Loader2,
  Mail,
  MoreHorizontal,
  Phone,
  RotateCcw,
  Search,
} from "lucide-react";
import { toast } from "sonner";
import type { DepartmentDTO, RoleDTO } from "@/lib/api/generated/model";
import {
  extractPersonnelErrorMessage,
  useSendPersonnelPasswordReset,
  useUpdatePersonnel,
  type PersonnelDTO,
} from "@/lib/api/personnel-hooks";

function getRoleDisplayName(
  user: PersonnelDTO,
  roleMap: Map<string, string>,
): string {
  if (user.roleName && user.roleName.trim()) return user.roleName;
  if (roleMap.has(user.role)) return roleMap.get(user.role)!;
  switch (user.role) {
    case "admin":
      return "ผู้ดูแลระบบ";
    case "central_staff":
      return "จนท.ส่วนกลาง";
    case "regional_staff":
      return "จนท.ภูมิภาค";
    case "strategy_finance":
      return "กองยุทธศาสตร์ฯ / การคลัง";
    case "auditor":
      return "ผู้ตรวจสอบภายใน (กตน.)";
    default:
      return "ผู้ใช้งานทั่วไป";
  }
}

function getAccountStatusKey(user: PersonnelDTO): "active" | "pending" | "banned" {
  if (user.banned) return "banned";
  if (!user.hasPassword) return "pending";
  return "active";
}

function getAccountStatusLabel(user: PersonnelDTO): string {
  const status = getAccountStatusKey(user);
  if (status === "banned") return "ถูกระงับ";
  if (status === "pending") return "รอตั้งรหัสผ่าน";
  return "ใช้งานปกติ";
}

export interface PersonnelTableProps {
  personnel: PersonnelDTO[];
  departments: DepartmentDTO[];
  roles: RoleDTO[];
  currentUserId: string;
  canManage: boolean;
  onEdit: (user: PersonnelDTO) => void;
}

export function PersonnelTable({
  personnel,
  departments,
  roles,
  currentUserId,
  canManage,
  onEdit,
}: PersonnelTableProps) {
  const updateMutation = useUpdatePersonnel();
  const sendResetMutation = useSendPersonnelPasswordReset();

  const [searchTerm, setSearchTerm] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "pending" | "banned">("all");
  const [sendingEmailFor, setSendingEmailFor] = useState<string | null>(null);
  const [userToToggleBan, setUserToToggleBan] = useState<PersonnelDTO | null>(null);

  const roleMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of roles) {
      m.set(r.id, r.name);
    }
    return m;
  }, [roles]);

  const roleOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of roles) {
      seen.set(r.id, r.name);
    }
    for (const u of personnel) {
      if (u.role && !seen.has(u.role)) {
        seen.set(u.role, getRoleDisplayName(u, roleMap));
      }
    }
    return Array.from(seen.entries()).map(([id, name]) => ({ id, name }));
  }, [roles, personnel, roleMap]);

  const hasActiveFilters =
    searchTerm.trim() !== "" ||
    departmentFilter !== "" ||
    roleFilter !== "all" ||
    statusFilter !== "all";

  const filteredData = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return personnel.filter((u) => {
      if (departmentFilter && u.departmentId !== departmentFilter) {
        return false;
      }
      if (roleFilter !== "all" && u.role !== roleFilter) {
        return false;
      }
      if (statusFilter !== "all" && getAccountStatusKey(u) !== statusFilter) {
        return false;
      }
      if (!term) return true;
      const roleLabel = getRoleDisplayName(u, roleMap).toLowerCase();
      return (
        u.name.toLowerCase().includes(term) ||
        u.email.toLowerCase().includes(term) ||
        (u.position && u.position.toLowerCase().includes(term)) ||
        (u.phone && u.phone.toLowerCase().includes(term)) ||
        (u.departmentName && u.departmentName.toLowerCase().includes(term)) ||
        (u.departmentShortName && u.departmentShortName.toLowerCase().includes(term)) ||
        roleLabel.includes(term)
      );
    });
  }, [personnel, searchTerm, departmentFilter, roleFilter, statusFilter, roleMap]);

  const { sortKey, sortOrder, handleSort, sortedData } = useTableSort(filteredData, {
    comparators: {
      name: (a, b) => a.name.localeCompare(b.name, "th"),
      position: (a, b) => (a.position || "").localeCompare(b.position || "", "th"),
      departmentName: (a, b) =>
        (a.departmentName || "").localeCompare(b.departmentName || "", "th"),
      role: (a, b) =>
        getRoleDisplayName(a, roleMap).localeCompare(getRoleDisplayName(b, roleMap), "th"),
      status: (a, b) =>
        getAccountStatusLabel(a).localeCompare(getAccountStatusLabel(b), "th"),
    },
  });

  const handleClearFilters = () => {
    setSearchTerm("");
    setDepartmentFilter("");
    setRoleFilter("all");
    setStatusFilter("all");
  };

  const handleExportExcel = () => {
    exportToExcel({
      filename: `รายชื่อบุคลากร_กรมประมง`,
      sheetName: "บุคลากร",
      data: sortedData,
      columns: [
        { header: "ลำดับ", transform: (_, i) => i + 1, width: 8 },
        { header: "ชื่อ-นามสกุล", key: "name", width: 28 },
        { header: "ตำแหน่ง", transform: (u) => u.position || "-", width: 28 },
        { header: "อีเมล", key: "email", width: 30 },
        { header: "เบอร์โทรศัพท์", transform: (u) => u.phone || "-", width: 18 },
        { header: "สังกัดหน่วยงาน", transform: (u) => u.departmentName || "-", width: 34 },
        { header: "ชื่อย่อหน่วยงาน", transform: (u) => u.departmentShortName || "-", width: 16 },
        { header: "บทบาท", transform: (u) => getRoleDisplayName(u, roleMap), width: 22 },
        { header: "สถานะบัญชี", transform: (u) => getAccountStatusLabel(u), width: 16 },
      ],
    });
  };

  const handleSendResetEmail = async (u: PersonnelDTO) => {
    setSendingEmailFor(u.id);
    try {
      const res = await sendResetMutation.mutateAsync(u.id);
      toast.success(
        res?.message || `ระบบได้ส่งลิงก์สำหรับตั้งรหัสผ่านไปยัง ${u.email} เรียบร้อยแล้ว`,
      );
    } catch (err) {
      toast.error(extractPersonnelErrorMessage(err));
    } finally {
      setSendingEmailFor(null);
    }
  };

  const handleConfirmToggleBan = async () => {
    if (!userToToggleBan) return;
    const actionText = userToToggleBan.banned ? "ปลดระงับ" : "ระงับ";
    try {
      await updateMutation.mutateAsync({
        id: userToToggleBan.id,
        data: { banned: !userToToggleBan.banned },
      });
      toast.success(`${actionText}บัญชี ${userToToggleBan.name} เรียบร้อยแล้ว`);
      setUserToToggleBan(null);
    } catch (err) {
      toast.error(extractPersonnelErrorMessage(err));
    }
  };

  const colCount = canManage ? 7 : 6;

  return (
    <div className="space-y-4">
      {/* Search & Filter Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-sm">
        <div className="grid gap-3 md:grid-cols-12 items-center">
          <div role="search" className="relative md:col-span-4">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
            <Input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="ค้นหาชื่อ, ตำแหน่ง, อีเมล, เบอร์โทร, หน่วยงาน..."
              aria-label="ค้นหาบุคลากร"
              className="pl-9"
            />
          </div>

          <div className="md:col-span-3">
            <DepartmentCombobox
              departments={departments}
              value={departmentFilter}
              onValueChange={setDepartmentFilter}
              placeholder="ทุกหน่วยงาน..."
            />
          </div>

          <div className="md:col-span-2">
            <Select
              value={roleFilter}
              onValueChange={(val) => {
                if (val) setRoleFilter(val);
              }}
            >
              <SelectTrigger className="w-full" aria-label="กรองตามบทบาท">
                <SelectValue>
                  {roleFilter === "all"
                    ? "ทุกบทบาท"
                    : roleOptions.find((r) => r.id === roleFilter)?.name || roleFilter}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">ทุกบทบาท</SelectItem>
                {roleOptions.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="md:col-span-3 flex items-center gap-2">
            <Select
              value={statusFilter}
              onValueChange={(val) => {
                if (val) setStatusFilter(val as typeof statusFilter);
              }}
            >
              <SelectTrigger className="flex-1" aria-label="กรองตามสถานะบัญชี">
                <SelectValue>
                  {statusFilter === "all"
                    ? "ทุกสถานะ"
                    : statusFilter === "active"
                      ? "ใช้งานปกติ"
                      : statusFilter === "pending"
                        ? "รอตั้งรหัสผ่าน"
                        : "ถูกระงับ"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">ทุกสถานะ</SelectItem>
                <SelectItem value="active">ใช้งานปกติ</SelectItem>
                <SelectItem value="pending">รอตั้งรหัสผ่าน</SelectItem>
                <SelectItem value="banned">ถูกระงับ</SelectItem>
              </SelectContent>
            </Select>

            <ExportExcelButton
              onExport={handleExportExcel}
              disabled={sortedData.length === 0}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>
            แสดง <strong className="text-foreground tabular-nums">{sortedData.length}</strong> จาก{" "}
            <strong className="text-foreground tabular-nums">{personnel.length}</strong> รายการ
          </span>
          {hasActiveFilters && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleClearFilters}
              className="h-7 px-2 text-xs gap-1"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>ล้างตัวกรอง</span>
            </Button>
          )}
        </div>
      </div>

      {/* Responsive Personnel Table */}
      <div
        tabIndex={0}
        role="region"
        aria-label="ตารางรายชื่อบุคลากร"
        className="rounded-xl border bg-card shadow-sm overflow-x-auto"
      >
        <Table>
          <TableHeader className="bg-muted/60 sticky top-0 z-10">
            <TableRow>
              <SortableHeader
                sortKey="name"
                currentSortKey={sortKey}
                currentSortOrder={sortOrder}
                onSort={handleSort}
                className="min-w-[230px]"
              >
                บุคลากร
              </SortableHeader>
              <SortableHeader
                sortKey="position"
                currentSortKey={sortKey}
                currentSortOrder={sortOrder}
                onSort={handleSort}
                className="min-w-[180px]"
              >
                ตำแหน่ง
              </SortableHeader>
              <SortableHeader
                sortKey="departmentName"
                currentSortKey={sortKey}
                currentSortOrder={sortOrder}
                onSort={handleSort}
                className="min-w-[230px]"
              >
                สังกัดหน่วยงาน
              </SortableHeader>
              <TableHead scope="col" className="min-w-[130px]">
                เบอร์โทรศัพท์
              </TableHead>
              <SortableHeader
                sortKey="role"
                currentSortKey={sortKey}
                currentSortOrder={sortOrder}
                onSort={handleSort}
                className="min-w-[155px]"
              >
                บทบาท
              </SortableHeader>
              <SortableHeader
                sortKey="status"
                currentSortKey={sortKey}
                currentSortOrder={sortOrder}
                onSort={handleSort}
                className="min-w-[130px]"
              >
                สถานะบัญชี
              </SortableHeader>
              {canManage && (
                <TableHead scope="col" className="text-right w-[88px]">
                  จัดการ
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {sortedData.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={colCount}
                  className="h-32 text-center text-muted-foreground"
                >
                  ไม่พบข้อมูลบุคลากรที่ตรงกับเงื่อนไขการค้นหา
                </TableCell>
              </TableRow>
            ) : (
              sortedData.map((u) => {
                const isSelf = u.id === currentUserId;
                const statusKey = getAccountStatusKey(u);

                return (
                  <TableRow
                    key={u.id}
                    className={
                      u.banned
                        ? "opacity-70 bg-muted/20"
                        : "hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
                    }
                  >
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <Avatar className="size-9 shrink-0">
                          <AvatarImage
                            src={
                              u.image ||
                              `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(u.name)}`
                            }
                          />
                          <AvatarFallback className="text-xs">
                            {u.name.substring(0, 2)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-sm text-foreground truncate">
                              {u.name}
                            </span>
                            {isSelf && (
                              <Badge
                                variant="secondary"
                                className="text-[10px] px-1.5 py-0 h-4 shrink-0"
                              >
                                คุณ
                              </Badge>
                            )}
                          </div>
                          <div className="text-xs text-muted-foreground truncate">
                            {u.email}
                          </div>
                        </div>
                      </div>
                    </TableCell>

                    <TableCell className="text-sm text-foreground">
                      {u.position?.trim() || (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </TableCell>

                    <TableCell>
                      {u.departmentName ? (
                        <div className="flex flex-col gap-0.5">
                          <span className="text-sm text-foreground">
                            {u.departmentName}
                          </span>
                          {u.departmentShortName && (
                            <Badge
                              variant="outline"
                              className="w-fit text-[11px] font-normal text-muted-foreground"
                            >
                              {u.departmentShortName}
                            </Badge>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">-</span>
                      )}
                    </TableCell>

                    <TableCell className="text-sm tabular-nums text-muted-foreground whitespace-nowrap">
                      {u.phone?.trim() ? (
                        <span className="inline-flex items-center gap-1.5 text-foreground">
                          <Phone className="h-3.5 w-3.5 text-muted-foreground" />
                          {u.phone}
                        </span>
                      ) : (
                        "-"
                      )}
                    </TableCell>

                    <TableCell>
                      <Badge variant="outline" className="text-xs font-normal">
                        {getRoleDisplayName(u, roleMap)}
                      </Badge>
                    </TableCell>

                    <TableCell>
                      {statusKey === "banned" ? (
                        <Badge
                          variant="secondary"
                          className="bg-destructive/10 text-destructive border-destructive/20 font-medium text-xs"
                        >
                          ถูกระงับ
                        </Badge>
                      ) : statusKey === "pending" ? (
                        <Badge
                          variant="outline"
                          className="bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20 font-medium text-xs"
                        >
                          รอตั้งรหัสผ่าน
                        </Badge>
                      ) : (
                        <Badge
                          variant="default"
                          className="bg-emerald-600 hover:bg-emerald-600 text-white font-medium text-xs shadow-xs"
                        >
                          ใช้งานปกติ
                        </Badge>
                      )}
                    </TableCell>

                    {canManage && (
                      <TableCell className="text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <Button
                                variant="ghost"
                                aria-label={`เปิดเมนูจัดการ ${u.name}`}
                                className="size-8 p-0 cursor-pointer rounded-lg hover:bg-black/5 dark:hover:bg-white/5"
                              />
                            }
                          >
                            <MoreHorizontal className="size-4" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuGroup>
                              <DropdownMenuLabel>การจัดการบุคลากร</DropdownMenuLabel>
                              <DropdownMenuItem
                                onClick={() => onEdit(u)}
                                className="cursor-pointer"
                              >
                                <Edit className="mr-2 size-4" /> แก้ไขข้อมูล / สิทธิ์
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onClick={() => handleSendResetEmail(u)}
                                disabled={sendingEmailFor === u.id}
                                className="cursor-pointer text-amber-600 dark:text-amber-400 focus:text-amber-600"
                              >
                                {sendingEmailFor === u.id ? (
                                  <Loader2 className="mr-2 size-4 animate-spin" />
                                ) : (
                                  <Mail className="mr-2 size-4" />
                                )}
                                {sendingEmailFor === u.id
                                  ? "กำลังส่งลิงก์..."
                                  : "ส่งลิงก์ตั้งรหัสผ่าน"}
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                disabled={isSelf && !u.banned}
                                className={`cursor-pointer ${
                                  !u.banned
                                    ? "text-destructive focus:text-destructive focus:bg-destructive/10"
                                    : "text-emerald-600 focus:text-emerald-600 focus:bg-emerald-600/10"
                                }`}
                                onClick={() => setUserToToggleBan(u)}
                              >
                                {!u.banned ? (
                                  <>
                                    <Ban className="mr-2 size-4" />
                                    {isSelf ? "ไม่สามารถระงับตนเอง" : "ระงับบัญชี"}
                                  </>
                                ) : (
                                  <>
                                    <CheckCircle className="mr-2 size-4" /> ปลดระงับบัญชี
                                  </>
                                )}
                              </DropdownMenuItem>
                            </DropdownMenuGroup>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      {/* Accessible Ban/Unban Confirmation AlertDialog */}
      <AlertDialog
        open={Boolean(userToToggleBan)}
        onOpenChange={(open) => {
          if (!open) setUserToToggleBan(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {userToToggleBan?.banned
                ? "ยืนยันการปลดระงับบัญชีบุคลากร"
                : "ยืนยันการระงับบัญชีบุคลากร"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {userToToggleBan?.banned
                ? `ต้องการเปิดใช้งานบัญชีของ ${userToToggleBan.name} (${userToToggleBan.email}) ให้กลับมาเข้าสู่ระบบได้อีกครั้งใช่หรือไม่?`
                : `ต้องการระงับบัญชีของ ${userToToggleBan?.name} (${userToToggleBan?.email}) ใช่หรือไม่? บุคลากรจะไม่สามารถเข้าสู่ระบบได้จนกว่าจะปลดระงับ`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel autoFocus disabled={updateMutation.isPending}>
              ยกเลิก
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmToggleBan}
              disabled={updateMutation.isPending}
              className={
                userToToggleBan?.banned
                  ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                  : "bg-destructive hover:bg-destructive/90 text-destructive-foreground"
              }
            >
              {updateMutation.isPending && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              {userToToggleBan?.banned ? "ยืนยันปลดระงับ" : "ยืนยันระงับบัญชี"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
