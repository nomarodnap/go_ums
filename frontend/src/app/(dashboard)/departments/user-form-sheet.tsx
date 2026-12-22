"use client";

import { useState, useEffect, useMemo } from "react";
import { useListRoles } from "@/lib/api/generated/roles/roles";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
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
import { DepartmentCombobox } from "@/components/ui/department-combobox";
import { toast } from "sonner";
import type { DepartmentDTO } from "@/lib/api/generated/model";
import {
  extractPersonnelErrorMessage,
  useUpdatePersonnel,
  type PersonnelDTO,
} from "@/lib/api/personnel-hooks";
import { Loader2 } from "lucide-react";

export function UserFormSheet({
  user,
  department,
  departments = [],
  open,
  onOpenChange,
}: {
  user: PersonnelDTO;
  department?: DepartmentDTO | null;
  departments?: DepartmentDTO[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const updateMutation = useUpdatePersonnel();

  const [name, setName] = useState(user.name || "");
  const [position, setPosition] = useState(user.position || "");
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<string>(
    user.departmentId || department?.id || "",
  );
  const { data: rolesRes } = useListRoles();
  const availableRoles = useMemo(() => {
    if (Array.isArray(rolesRes?.data) && rolesRes.data.length > 0) {
      return rolesRes.data;
    }
    return [
      { id: "user", name: "ผู้ใช้งานทั่วไป" },
      { id: "admin", name: "ผู้ดูแลระบบ" },
      { id: "central_staff", name: "เจ้าหน้าที่ส่วนกลาง" },
      { id: "regional_staff", name: "เจ้าหน้าที่ภูมิภาค" },
      { id: "strategy_finance", name: "กองยุทธศาสตร์ฯ / การคลัง" },
      { id: "auditor", name: "ผู้ตรวจสอบภายใน (กตน.)" },
    ];
  }, [rolesRes]);
  const [role, setRole] = useState(user.role || "user");
  const [phone, setPhone] = useState(user.phone || "");
  const [email, setEmail] = useState(user.email || "");
  const [errorName, setErrorName] = useState("");
  const [errorEmail, setErrorEmail] = useState("");

  const isPendingVerification = !user.hasPassword && !user.banned;

  useEffect(() => {
    if (open) {
      setName(user.name || "");
      setPosition(user.position || "");
      setSelectedDepartmentId(user.departmentId || department?.id || "");
      setRole(user.role || "user");
      setPhone(user.phone || "");
      setEmail(user.email || "");
      setErrorName("");
      setErrorEmail("");
    }
  }, [open, user, department]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorName("กรุณาระบุชื่อ-นามสกุล");
      return;
    }
    setErrorName("");

    if (isPendingVerification) {
      const trimmedEmail = email.trim();
      if (!trimmedEmail) {
        setErrorEmail("กรุณาระบุอีเมล");
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        setErrorEmail("รูปแบบอีเมลไม่ถูกต้อง (เช่น example@fisheries.go.th)");
        return;
      }
    }

    try {
      await updateMutation.mutateAsync({
        id: user.id,
        data: {
          name: trimmedName,
          position: position.trim(),
          email: isPendingVerification ? email.trim() : undefined,
          role,
          departmentId: selectedDepartmentId,
          phone: phone.trim(),
        },
      });

      toast.success("อัปเดตข้อมูลบุคลากรสำเร็จ");
      onOpenChange(false);
    } catch (err: unknown) {
      toast.error(extractPersonnelErrorMessage(err));
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto w-full sm:max-w-xl md:max-w-2xl">
        <SheetHeader>
          <SheetTitle className="text-foreground">แก้ไขข้อมูลบุคลากร</SheetTitle>
          <SheetDescription>
            แก้ไขข้อมูลสำหรับ {user.name} ({user.email})
          </SheetDescription>
        </SheetHeader>

        <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="edit-user-name" className="text-foreground">
              ชื่อ-นามสกุล <span className="text-destructive">*</span>
            </Label>
            <Input
              id="edit-user-name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (e.target.value.trim()) setErrorName("");
              }}
              placeholder="เช่น นายประมง รักษ์น้ำ"
              className={errorName ? "border-rose-500 ring-2 ring-rose-500/20" : ""}
            />
            {errorName && (
              <span className="text-xs text-destructive">{errorName}</span>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="edit-user-position" className="text-foreground">
              ตำแหน่ง
            </Label>
            <Input
              id="edit-user-position"
              value={position}
              onChange={(e) => setPosition(e.target.value)}
              placeholder="เช่น นักวิชาการประมงชำนาญการ, เจ้าพนักงานธุรการ"
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label className="text-foreground">
              สังกัดหน่วยงาน <span className="text-destructive">*</span>
            </Label>
            <DepartmentCombobox
              departments={departments}
              name="departmentId"
              value={selectedDepartmentId}
              onValueChange={setSelectedDepartmentId}
              placeholder="เลือกสังกัดหน่วยงาน..."
            />
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="edit-user-email" className="text-foreground">
                อีเมล {isPendingVerification && <span className="text-destructive">*</span>}
              </Label>
              {isPendingVerification ? (
                <Badge
                  variant="outline"
                  className="bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20 text-[10px] font-medium"
                >
                  รอยืนยันอีเมล (แก้ไขได้)
                </Badge>
              ) : user.hasPassword ? (
                <Badge
                  variant="outline"
                  className="bg-emerald-600/10 text-emerald-600 dark:text-emerald-400 border-emerald-600/20 text-[10px] font-medium"
                >
                  ตั้งรหัสผ่านแล้ว
                </Badge>
              ) : null}
            </div>
            <Input
              id="edit-user-email"
              type="email"
              inputMode="email"
              value={email}
              disabled={!isPendingVerification}
              onChange={(e) => {
                setEmail(e.target.value);
                if (
                  errorEmail &&
                  (!e.target.value.trim() ||
                    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.target.value.trim()))
                ) {
                  setErrorEmail("");
                }
              }}
              onBlur={() => {
                if (isPendingVerification) {
                  const val = email.trim();
                  if (!val) {
                    setErrorEmail("กรุณาระบุอีเมล");
                  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) {
                    setErrorEmail("รูปแบบอีเมลไม่ถูกต้อง (เช่น example@fisheries.go.th)");
                  } else {
                    setErrorEmail("");
                  }
                }
              }}
              placeholder="เช่น user@fisheries.go.th"
              className={
                !isPendingVerification
                  ? "bg-muted text-muted-foreground cursor-not-allowed opacity-80"
                  : errorEmail
                    ? "border-rose-500 ring-2 ring-rose-500/20"
                    : ""
              }
            />
            {errorEmail ? (
              <span className="text-xs text-destructive">{errorEmail}</span>
            ) : isPendingVerification ? (
              <span className="text-xs text-muted-foreground">
                สามารถแก้ไขอีเมลได้เนื่องจากผู้ใช้งานยังไม่ได้ตั้งรหัสผ่าน
              </span>
            ) : (
              <span className="text-xs text-muted-foreground">
                ไม่สามารถแก้ไขอีเมลได้หลังจากผู้ใช้งานตั้งรหัสผ่านเรียบร้อยแล้ว
              </span>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="edit-user-role" className="text-foreground">
              สิทธิ์การใช้งาน (Role)
            </Label>
            <Select value={role} onValueChange={(val) => val && setRole(val)}>
              <SelectTrigger id="edit-user-role">
                <SelectValue placeholder="เลือกสิทธิ์">
                  {availableRoles.find((r) => r.id === role)?.name || role}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {availableRoles.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="edit-user-phone" className="text-foreground">
              เบอร์โทรศัพท์
            </Label>
            <Input
              id="edit-user-phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="02-XXX-XXXX หรือ 08X-XXX-XXXX"
            />
          </div>

          <div className="flex justify-end gap-2 mt-4 pt-4 border-t border-border/40">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={updateMutation.isPending}
            >
              ยกเลิก
            </Button>
            <Button
              type="submit"
              disabled={updateMutation.isPending}
              className="gap-2 shadow-xs"
            >
              {updateMutation.isPending && (
                <Loader2 className="size-4 animate-spin" />
              )}
              {updateMutation.isPending ? "กำลังบันทึก..." : "บันทึกการเปลี่ยนแปลง"}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
