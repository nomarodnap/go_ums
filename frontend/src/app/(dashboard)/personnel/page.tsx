"use client";

import { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { LoadingEffect } from "@/components/ui/loading-effect";
import {
  Ban,
  Clock,
  PlusCircle,
  UserCheck,
  Users,
} from "lucide-react";
import { useGetCurrentUser } from "@/lib/api/generated/auth/auth";
import { useListDepartments } from "@/lib/api/generated/departments/departments";
import { useListRoles } from "@/lib/api/generated/roles/roles";
import {
  usePersonnelList,
  type PersonnelDTO,
} from "@/lib/api/personnel-hooks";
import { CreateUserSheet } from "../departments/create-user-sheet";
import { UserFormSheet } from "../departments/user-form-sheet";
import { PersonnelTable } from "./personnel-table";

export default function PersonnelPage() {
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<PersonnelDTO | null>(null);

  const { data: personnel = [], isLoading: isPersonnelLoading } = usePersonnelList();
  const { data: deptRes, isLoading: isDeptLoading } = useListDepartments();
  const { data: rolesRes } = useListRoles();
  const { data: userRes, isLoading: isUserLoading } = useGetCurrentUser();

  const isLoading = isPersonnelLoading || isDeptLoading || isUserLoading;

  const departments =
    deptRes?.status === 200 && Array.isArray(deptRes.data) ? deptRes.data : [];
  const roles =
    rolesRes?.status === 200 && Array.isArray(rolesRes.data) ? rolesRes.data : [];
  const currentUser = userRes?.status === 200 ? userRes.data.user : null;
  const canManage = currentUser?.role === "admin";

  const stats = useMemo(() => {
    let active = 0;
    let pending = 0;
    let banned = 0;
    for (const u of personnel) {
      if (u.banned) {
        banned += 1;
      } else if (!u.hasPassword) {
        pending += 1;
      } else {
        active += 1;
      }
    }
    return {
      total: personnel.length,
      active,
      pending,
      banned,
    };
  }, [personnel]);

  if (isLoading) {
    return (
      <LoadingEffect
        fullScreen
        message="กำลังโหลดข้อมูลบุคลากร..."
        subMessage="ระบบบริหารจัดการค่าสาธารณูปโภค 292 หน่วยงาน กรมประมง"
      />
    );
  }

  return (
    <div className="flex flex-col gap-6 w-full">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Users className="h-7 w-7 text-primary" />
            <h1 className="text-3xl font-bold tracking-tight text-foreground">
              จัดการบุคลากร
            </h1>
          </div>
          <p className="text-muted-foreground mt-1 text-sm">
            รายชื่อบุคลากร ตำแหน่ง สังกัดหน่วยงาน และสถานะบัญชีผู้ใช้งานทั้งกรมประมง
          </p>
        </div>

        {canManage && (
          <Button
            onClick={() => setIsCreateOpen(true)}
            className="gap-2 shadow-xs shrink-0"
          >
            <PlusCircle className="size-4" />
            <span>เพิ่มบุคลากร</span>
          </Button>
        )}
      </div>

      {/* 4 KPI Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-border/60 shadow-sm">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              บุคลากรทั้งหมด
            </CardTitle>
            <Users className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums">{stats.total}</div>
            <p className="text-xs text-muted-foreground mt-1">
              บัญชีบุคลากรในระบบทั้งหมด
            </p>
          </CardContent>
        </Card>

        <Card className="border-border/60 shadow-sm">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              ใช้งานปกติ
            </CardTitle>
            <UserCheck className="h-4 w-4 text-emerald-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              {stats.active}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              ตั้งรหัสผ่านและพร้อมใช้งานแล้ว
            </p>
          </CardContent>
        </Card>

        <Card className="border-border/60 shadow-sm">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              รอตั้งรหัสผ่าน
            </CardTitle>
            <Clock className="h-4 w-4 text-amber-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
              {stats.pending}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              รอผู้ใช้งานยืนยันอีเมลตั้งรหัสผ่าน
            </p>
          </CardContent>
        </Card>

        <Card className="border-border/60 shadow-sm">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              ถูกระงับบัญชี
            </CardTitle>
            <Ban className="h-4 w-4 text-destructive" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums text-destructive">
              {stats.banned}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              บัญชีที่ถูกปิดสิทธิ์เข้าสู่ระบบ
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Personnel Table */}
      <PersonnelTable
        personnel={personnel}
        departments={departments}
        roles={roles}
        currentUserId={currentUser?.id || ""}
        canManage={canManage}
        onEdit={(u) => setEditingUser(u)}
      />

      {/* Shared Create & Edit Sheets */}
      {canManage && (
        <CreateUserSheet
          departments={departments}
          open={isCreateOpen}
          onOpenChange={setIsCreateOpen}
        />
      )}

      {canManage && editingUser && (
        <UserFormSheet
          user={editingUser}
          departments={departments}
          open={Boolean(editingUser)}
          onOpenChange={(open) => {
            if (!open) setEditingUser(null);
          }}
        />
      )}
    </div>
  );
}
