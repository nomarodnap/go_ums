"use client";

import { useState, useMemo, useEffect } from "react";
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
  useCreatePersonnel,
} from "@/lib/api/personnel-hooks";
import { Loader2 } from "lucide-react";

export function CreateUserSheet({
  department,
  departments = [],
  open,
  onOpenChange,
}: {
  department?: DepartmentDTO | null;
  departments?: DepartmentDTO[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const createMutation = useCreatePersonnel();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [position, setPosition] = useState("");
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<string>(
    department?.id || "",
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
  const [role, setRole] = useState("user");
  const [phone, setPhone] = useState("");

  const [errors, setErrors] = useState<{
    name?: string;
    email?: string;
    departmentId?: string;
  }>({});

  useEffect(() => {
    if (open) {
      setName("");
      setEmail("");
      setPosition("");
      setSelectedDepartmentId(department?.id || "");
      setRole("user");
      setPhone("");
      setErrors({});
    }
  }, [open, department?.id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const newErrors: { name?: string; email?: string; departmentId?: string } = {};

    if (!name.trim()) newErrors.name = "กรุณาระบุชื่อ-นามสกุล";
    if (!email.trim()) {
      newErrors.email = "กรุณาระบุอีเมล";
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      newErrors.email = "รูปแบบอีเมลไม่ถูกต้อง (เช่น example@fisheries.go.th)";
    }
    const targetDeptId = selectedDepartmentId || department?.id || "";
    if (!targetDeptId) {
      newErrors.departmentId = "กรุณาเลือกสังกัดหน่วยงาน";
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }
    setErrors({});

    try {
      await createMutation.mutateAsync({
        name: name.trim(),
        email: email.trim().toLowerCase(),
        departmentId: targetDeptId,
        role,
        position: position.trim() || undefined,
        phone: phone.trim() || undefined,
      });

      toast.success(
        "เพิ่มบุคลากรสำเร็จ! ระบบได้ส่งลิงก์สำหรับตั้งรหัสผ่านไปยังอีเมลเรียบร้อยแล้ว",
      );
      onOpenChange(false);
    } catch (err: unknown) {
      toast.error(extractPersonnelErrorMessage(err));
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto w-full sm:max-w-xl md:max-w-2xl">
        <SheetHeader>
          <SheetTitle className="text-foreground">เพิ่มบุคลากรใหม่</SheetTitle>
          <SheetDescription>
            {department?.fullName
              ? `สร้างบัญชีผู้ใช้งานสำหรับ ${department.fullName}`
              : "สร้างบัญชีบุคลากรและกำหนดสังกัดหน่วยงาน พร้อมส่งลิงก์ตั้งรหัสผ่านทางอีเมล"}
          </SheetDescription>
        </SheetHeader>

        <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="create-user-name">
              ชื่อ-นามสกุล <span className="text-destructive">*</span>
            </Label>
            <Input
              id="create-user-name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (e.target.value.trim()) setErrors((prev) => ({ ...prev, name: undefined }));
              }}
              required
              placeholder="เช่น นายประมง รักษ์น้ำ"
              className={errors.name ? "border-rose-500 ring-2 ring-rose-500/20" : ""}
            />
            {errors.name && (
              <span className="text-xs text-destructive">{errors.name}</span>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="create-user-position">ตำแหน่ง</Label>
            <Input
              id="create-user-position"
              value={position}
              onChange={(e) => setPosition(e.target.value)}
              placeholder="เช่น นักวิชาการประมงชำนาญการ, เจ้าพนักงานธุรการ"
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="create-user-email">
              อีเมล (ใช้สำหรับเข้าสู่ระบบ) <span className="text-destructive">*</span>
            </Label>
            <Input
              id="create-user-email"
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (e.target.value.trim()) setErrors((prev) => ({ ...prev, email: undefined }));
              }}
              required
              placeholder="email@fisheries.go.th"
              className={errors.email ? "border-rose-500 ring-2 ring-rose-500/20" : ""}
            />
            {errors.email && (
              <span className="text-xs text-destructive">{errors.email}</span>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <Label>
              สังกัดหน่วยงาน <span className="text-destructive">*</span>
            </Label>
            <DepartmentCombobox
              departments={departments}
              name="departmentId"
              value={selectedDepartmentId}
              onValueChange={(val) => {
                setSelectedDepartmentId(val);
                if (val) setErrors((prev) => ({ ...prev, departmentId: undefined }));
              }}
              placeholder="เลือกสังกัดหน่วยงาน..."
            />
            {errors.departmentId && (
              <span className="text-xs text-destructive">{errors.departmentId}</span>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="create-user-role">
              สิทธิ์การใช้งาน (Role) <span className="text-destructive">*</span>
            </Label>
            <Select value={role} onValueChange={(val) => val && setRole(val)}>
              <SelectTrigger id="create-user-role">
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
            <Label htmlFor="create-user-phone">เบอร์โทรศัพท์</Label>
            <Input
              id="create-user-phone"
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
              disabled={createMutation.isPending}
            >
              ยกเลิก
            </Button>
            <Button
              type="submit"
              disabled={createMutation.isPending}
              className="gap-2 shadow-xs"
            >
              {createMutation.isPending && (
                <Loader2 className="size-4 animate-spin" />
              )}
              {createMutation.isPending ? "กำลังบันทึก..." : "เพิ่มบุคลากร"}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
