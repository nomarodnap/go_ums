import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { customInstance } from "./custom-instance";

export interface PersonnelDTO {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image?: string | null;
  role: string;
  roleName?: string | null;
  banned: boolean;
  departmentId?: string | null;
  departmentName?: string | null;
  departmentShortName?: string | null;
  position?: string | null;
  phone?: string | null;
  hasPassword: boolean;
  createdAt: string;
}

export interface CreatePersonnelPayload {
  name: string;
  email: string;
  role: string;
  departmentId: string;
  position?: string;
  phone?: string;
  password?: string;
}

export interface UpdatePersonnelPayload {
  name?: string;
  email?: string;
  role?: string;
  departmentId?: string;
  position?: string;
  phone?: string;
  banned?: boolean;
}

export function extractPersonnelErrorMessage(err: unknown): string {
  if (err && typeof err === "object") {
    const rec = err as Record<string, unknown>;
    if (rec.data && typeof rec.data === "object") {
      const data = rec.data as Record<string, unknown>;
      if (typeof data.detail === "string" && data.detail.trim()) return data.detail;
      if (typeof data.message === "string" && data.message.trim()) return data.message;
    }
    if (typeof rec.detail === "string" && rec.detail.trim()) return rec.detail;
    if (typeof rec.message === "string" && rec.message.trim()) return rec.message;
  }
  return err instanceof Error && err.message
    ? err.message
    : "เกิดข้อผิดพลาดในการจัดการข้อมูลบุคลากร";
}

export const personnelRootKey = ["personnel"] as const;

export const personnelListKey = (departmentId?: string) =>
  [...personnelRootKey, "list", departmentId || "all"] as const;

function invalidatePersonnelCaches(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: personnelRootKey });
  queryClient.invalidateQueries({ queryKey: ["/api/users"] });
}

export function usePersonnelList(departmentId?: string, enabled = true) {
  return useQuery({
    queryKey: personnelListKey(departmentId),
    queryFn: async ({ signal }) => {
      const res = await customInstance<PersonnelDTO[]>({
        url: "/api/users",
        method: "GET",
        params: departmentId ? { departmentId } : undefined,
        signal,
      });
      return Array.isArray(res.data) ? res.data : [];
    },
    enabled,
  });
}

export function useCreatePersonnel() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreatePersonnelPayload) => {
      const res = await customInstance<PersonnelDTO>({
        url: "/api/users",
        method: "POST",
        data: payload,
      });
      return res.data;
    },
    onSuccess: () => {
      invalidatePersonnelCaches(queryClient);
    },
  });
}

export function useUpdatePersonnel() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: UpdatePersonnelPayload }) => {
      const res = await customInstance<PersonnelDTO>({
        url: `/api/users/${id}`,
        method: "PUT",
        data,
      });
      return res.data;
    },
    onSuccess: () => {
      invalidatePersonnelCaches(queryClient);
    },
  });
}

export function useSendPersonnelPasswordReset() {
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await customInstance<{ success: boolean; message: string }>({
        url: `/api/users/${id}/reset-password`,
        method: "POST",
      });
      return res.data;
    },
  });
}
