# Personnel Management Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a standalone `/personnel` (**จัดการบุคลากร**) page for viewing, searching, filtering, exporting, and managing system personnel across all 292 departments, with a new `position` (**ตำแหน่ง**) column and editable `name` shared between `/personnel` and the `/departments` user sheet.

**Architecture:** Extend the existing `"user"` table with `position TEXT` (refreshing the `users` view), enhance `/api/users` and `/api/auth/me` to carry `position`, `departmentShortName`, `image`, and editable `name` with a self-ban guard, and build `/personnel` using a focused typed hook module (`personnel-hooks.ts`) while sharing the create/edit sheets with `/departments`.

**Tech Stack:** Go 1.24 + Huma v2 + pgx/v5 + PostgreSQL (Backend), Next.js 16 + React 19 + TypeScript + TanStack Query + shadcn/Base UI + Vitest + Testing Library (Frontend).

**Spec:** [2026-12-21-personnel-management-design.md](file:///c:/Users/Kongkiat/Desktop/finalUMS/go_ums/docs/superpowers/specs/2026-12-21-personnel-management-design.md)

## Global Constraints

- `GET /api/users` allows roles: `admin`, `central_staff`, `regional_staff`, `strategy_finance`, `auditor`.
- `POST /api/users`, `PUT /api/users/{id}`, and `POST /api/users/{id}/reset-password` remain strictly `admin`-only.
- Updating `name` MUST reject blank values (`400`); updating `position` with blank text stores `NULL`; banning one's own active admin account MUST be rejected (`400`).
- Use Base UI `render={<Button ... />}` for `DropdownMenuTrigger` (matching existing repo components) and `AlertDialog` for ban/unban confirmation (never `window.confirm`).
- Shell is Windows PowerShell 5.1 (use `;` instead of `&&`).
- Do NOT run `git commit` or `git push` unless explicitly requested by the user.

---

## File Structure

| File | Action | Responsibility |
|---|---|---|
| `backend/db/migrations/00025_add_position_to_user.sql` | Create | Add `position TEXT` to `"user"` and refresh `users` view |
| `backend/db/schema.sql` | Modify | Add `position TEXT` to `"user"` DDL |
| `backend/internal/handlers/users.go` | Modify | Add `position`, `departmentShortName`, `image`, editable `name`, self-ban guard, expanded `GET /api/users` roles, idempotent DDL |
| `backend/internal/handlers/users_test.go` | Create | Unit & `humatest` RBAC/validation tests for user management endpoints |
| `backend/internal/handlers/auth.go` | Modify | Expose `Position *string` in `UserDTO` (`/api/auth/login` & `/api/auth/me`) |
| `frontend/src/app/api/auth/me/route.ts` | Modify | Expose `position` in Next.js `/api/auth/me` `GET` and `PATCH` |
| `frontend/src/lib/permissions.ts` | Modify | Add `/personnel` permission item & fallback access for central/finance/auditor roles |
| `frontend/src/lib/permissions.test.ts` | Modify | Add Vitest coverage for `/personnel` RBAC rules |
| `frontend/src/components/app-sidebar.tsx` | Modify | Add **"จัดการบุคลากร"** (`/personnel`, `Users` icon) next to **"จัดการหน่วยงาน"** |
| `frontend/src/lib/api/personnel-hooks.ts` | Create | Typed `PersonnelDTO` and React Query hooks syncing `["personnel"]` & `["/api/users"]` |
| `frontend/src/app/(dashboard)/departments/create-user-sheet.tsx` | Modify | Optional `department`, add `position` input, use `useCreatePersonnel` |
| `frontend/src/app/(dashboard)/departments/user-form-sheet.tsx` | Modify | Optional `department`, add editable `name` & `position`, use `useUpdatePersonnel` |
| `frontend/src/app/(dashboard)/departments/department-users-sheet.tsx` | Modify | Display `position` beneath user name, accept `PersonnelDTO` |
| `frontend/src/app/(dashboard)/departments/page.tsx` | Modify | Fetch users via `usePersonnelList()` so `PersonnelDTO` flows cleanly |
| `frontend/src/app/(dashboard)/departments/departments-table.tsx` | Modify | Accept `PersonnelDTO` (compatible superset of `ManageUserDTO`) |
| `frontend/src/app/(dashboard)/personnel/personnel-table.tsx` | Create | Full-directory searchable, filterable, sortable table with Excel export & admin actions |
| `frontend/src/app/(dashboard)/personnel/personnel-table.test.tsx` | Create | Vitest tests for search, filters, read-only role gating, and self-ban protection |
| `frontend/src/app/(dashboard)/personnel/page.tsx` | Create | Standalone `/personnel` page with header, 4 KPI cards, table, and create/edit sheets |

---

### Task 1: Database Migration & Backend `/api/users` + `/api/auth/me` Extensions (TDD)

**Files:**
- Create: `backend/db/migrations/00025_add_position_to_user.sql`
- Modify: `backend/db/schema.sql:26-44`
- Modify: `backend/internal/handlers/users.go:20-298`
- Create: `backend/internal/handlers/users_test.go`
- Modify: `backend/internal/handlers/auth.go:20-35,100-158,190-232`

**Interfaces:**
- Produces in package `handlers`:
  - Pure helpers: `NormalizeOptionalText(v *string) *string`, `ValidateUserUpdateGuard(callerUserID, targetUserID string, name *string, banned *bool) error`
  - Extended `ManageUserDTO` with `Image *string`, `DepartmentShortName *string`, `Position *string`
  - Extended `CreateUserInput.Body.Position *string`
  - Extended `UpdateUserInput.Body.Name *string`, `UpdateUserInput.Body.Position *string`
  - Extended `UserDTO.Position *string`

- [ ] **Step 1: Write failing tests in `backend/internal/handlers/users_test.go`**

```go
package handlers_test

import (
	"context"
	"net/http"
	"testing"

	"github.com/danielgtaylor/huma/v2/humatest"
	"github.com/dof/ums-backend/internal/auth"
	"github.com/dof/ums-backend/internal/config"
	"github.com/dof/ums-backend/internal/handlers"
)

func TestNormalizeOptionalText(t *testing.T) {
	empty := "   "
	if got := handlers.NormalizeOptionalText(&empty); got != nil {
		t.Fatalf("expected nil for whitespace-only input, got %q", *got)
	}
	val := "  นักวิชาการคอมพิวเตอร์ชำนาญการ  "
	got := handlers.NormalizeOptionalText(&val)
	if got == nil || *got != "นักวิชาการคอมพิวเตอร์ชำนาญการ" {
		t.Fatalf("unexpected trimmed value: %v", got)
	}
	if handlers.NormalizeOptionalText(nil) != nil {
		t.Fatalf("expected nil for nil input")
	}
}

func TestValidateUserUpdateGuard(t *testing.T) {
	blank := "   "
	if err := handlers.ValidateUserUpdateGuard("admin-1", "user-2", &blank, nil); err == nil {
		t.Fatalf("expected error for blank name")
	}

	banTrue := true
	if err := handlers.ValidateUserUpdateGuard("admin-1", "admin-1", nil, &banTrue); err == nil {
		t.Fatalf("expected error when admin attempts to ban self")
	}

	if err := handlers.ValidateUserUpdateGuard("admin-1", "user-2", nil, &banTrue); err != nil {
		t.Fatalf("expected banning another user to pass guard, got %v", err)
	}

	validName := "สมชาย ประมงดี"
	if err := handlers.ValidateUserUpdateGuard("admin-1", "admin-1", &validName, nil); err != nil {
		t.Fatalf("expected updating own name to pass guard, got %v", err)
	}
}

func TestUserRoutesRBACAndValidation(t *testing.T) {
	_, api := humatest.New(t)
	handlers.RegisterUserRoutes(api, nil, &config.Config{}, nil)

	userCtx := context.WithValue(context.Background(), auth.UserContextKey, &auth.Claims{
		UserID: "u-1", Role: "user", DepartmentID: "dept-1",
	})
	financeCtx := context.WithValue(context.Background(), auth.UserContextKey, &auth.Claims{
		UserID: "u-fin", Role: "strategy_finance", DepartmentID: "dept-1",
	})
	auditorCtx := context.WithValue(context.Background(), auth.UserContextKey, &auth.Claims{
		UserID: "u-aud", Role: "auditor", DepartmentID: "dept-1",
	})
	adminCtx := context.WithValue(context.Background(), auth.UserContextKey, &auth.Claims{
		UserID: "u-admin", Role: "admin", DepartmentID: "dept-1",
	})

	// Regular user denied GET /api/users
	if resp := api.GetCtx(userCtx, "/api/users"); resp.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for user on GET /api/users, got %d", resp.Code)
	}

	// strategy_finance and auditor allowed on GET /api/users (returns 200 empty when pool is nil)
	if resp := api.GetCtx(financeCtx, "/api/users"); resp.Code != http.StatusOK {
		t.Fatalf("expected 200 for strategy_finance on GET /api/users, got %d (%s)", resp.Code, resp.Body.String())
	}
	if resp := api.GetCtx(auditorCtx, "/api/users"); resp.Code != http.StatusOK {
		t.Fatalf("expected 200 for auditor on GET /api/users, got %d (%s)", resp.Code, resp.Body.String())
	}

	// Non-admin denied POST and PUT
	if resp := api.PostCtx(financeCtx, "/api/users", map[string]any{
		"name": "Test", "email": "t@fisheries.go.th", "role": "user", "departmentId": "dept-1",
	}); resp.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for non-admin POST /api/users, got %d", resp.Code)
	}
	if resp := api.PutCtx(financeCtx, "/api/users/u-1", map[string]any{"name": "New"}); resp.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for non-admin PUT /api/users/u-1, got %d", resp.Code)
	}

	// Admin self-ban rejected with 400 before touching DB
	if resp := api.PutCtx(adminCtx, "/api/users/u-admin", map[string]any{"banned": true}); resp.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for admin self-ban, got %d (%s)", resp.Code, resp.Body.String())
	}

	// Blank name rejected with 400
	if resp := api.PutCtx(adminCtx, "/api/users/u-1", map[string]any{"name": "   "}); resp.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for blank name update, got %d (%s)", resp.Code, resp.Body.String())
	}
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `Set-Location backend; go test ./internal/handlers -run "TestNormalizeOptionalText|TestValidateUserUpdateGuard|TestUserRoutesRBACAndValidation" -v`
Expected: FAIL (undefined helpers)

- [ ] **Step 3: Create migration `00025_add_position_to_user.sql` and update `schema.sql`**

Create `backend/db/migrations/00025_add_position_to_user.sql`:
```sql
ALTER TABLE "user"
    ADD COLUMN IF NOT EXISTS position TEXT;

CREATE OR REPLACE VIEW users AS SELECT * FROM "user";
```
Add `position TEXT,` to `"user"` DDL in `backend/db/schema.sql`.

- [ ] **Step 4: Implement changes in `backend/internal/handlers/users.go` and `backend/internal/handlers/auth.go`**

In `backend/internal/handlers/users.go`:
- Run idempotent `ALTER TABLE "user" ADD COLUMN IF NOT EXISTS position TEXT; CREATE OR REPLACE VIEW users AS SELECT * FROM "user";` when `pool != nil` inside `RegisterUserRoutes`.
- Export `NormalizeOptionalText` and `ValidateUserUpdateGuard`.
- Add `Image`, `DepartmentShortName`, `Position` to `ManageUserDTO`.
- Allow `admin`, `central_staff`, `regional_staff`, `strategy_finance`, `auditor` on `GET /api/users` (and handle `pool == nil` safely returning empty slice `[]ManageUserDTO{}` for `humatest`).
- Add `Position` handling in `POST /api/users` (validate non-empty `Name`/`Email`, fetch `d.short_name` and `r.name`).
- Add `Name` and `Position` updates + `ValidateUserUpdateGuard` in `PUT /api/users/{id}`.

In `backend/internal/handlers/auth.go`:
- Add `Position *string` (`json:"position,omitempty"`) to `UserDTO` and select `u.position` in `/api/auth/login` and `/api/auth/me`.

- [ ] **Step 5: Run Go vet & tests**

Run: `Set-Location backend; go vet ./...; go test ./internal/handlers -run "TestNormalizeOptionalText|TestValidateUserUpdateGuard|TestUserRoutesRBACAndValidation" -v`
Expected: PASS and exit 0

---

### Task 2: Frontend Auth (`position`), RBAC Permissions (`/personnel`) & Sidebar Menu

**Files:**
- Modify: `frontend/src/app/api/auth/me/route.ts:90-175,277-325`
- Modify: `frontend/src/lib/permissions.ts:140-255`
- Modify: `frontend/src/lib/permissions.test.ts`
- Modify: `frontend/src/components/app-sidebar.tsx:10-25,148-162`

**Interfaces:**
- Consumes: `hasPageAccess` in `permissions.ts`
- Produces:
  - `/personnel` permission ID in `PERMISSION_GROUPS` / `ALL_PERMISSION_IDS`
  - `hasPageAccess(user, "/personnel")` fallback for `admin`, `central_staff`, `strategy_finance`, `auditor`
  - Sidebar nav item `{ title: "จัดการบุคลากร", url: "/personnel", icon: Users, staffOnly: true }`

- [ ] **Step 1: Write failing tests in `frontend/src/lib/permissions.test.ts`**

Append to `frontend/src/lib/permissions.test.ts`:
```ts
describe("hasPageAccess for /personnel", () => {
  it("registers /personnel in ALL_PERMISSION_IDS with Thai title", () => {
    expect(ALL_PERMISSION_IDS).toContain("/personnel");
    expect(getPermissionTitle("/personnel")).toBe("จัดการบุคลากร");
  });

  it("allows admin, central_staff, strategy_finance, and auditor by role fallback", () => {
    expect(hasPageAccess({ role: "admin", permissions: [] }, "/personnel")).toBe(true);
    expect(hasPageAccess({ role: "central_staff", permissions: ["/departments"] }, "/personnel")).toBe(true);
    expect(hasPageAccess({ role: "strategy_finance", permissions: ["/budgets"] }, "/personnel")).toBe(true);
    expect(hasPageAccess({ role: "auditor", permissions: ["/audits"] }, "/personnel")).toBe(true);
  });

  it("denies regular department user unless explicitly granted in permissions", () => {
    expect(hasPageAccess({ role: "user", permissions: ["/dashboard", "/bills"] }, "/personnel")).toBe(false);
    expect(hasPageAccess({ role: "user", permissions: ["/dashboard", "/personnel"] }, "/personnel")).toBe(true);
  });
});
```

- [ ] **Step 2: Run Vitest to verify it fails**

Run: `Set-Location frontend; npx vitest run src/lib/permissions.test.ts`
Expected: FAIL

- [ ] **Step 3: Update `me/route.ts`, `permissions.ts`, and `app-sidebar.tsx`**

1. In `frontend/src/app/api/auth/me/route.ts`: select `u.position` and return `position: u.position || null` in both `GET` and `PATCH`.
2. In `frontend/src/lib/permissions.ts`:
   - Add `/personnel` item right after `/departments` in `PERMISSION_GROUPS`:
     ```ts
     {
       id: "/personnel",
       title: "จัดการบุคลากร",
       description: "ดูรายชื่อ ค้นหา กรอง และจัดการบัญชีบุคลากรทั้งกรมประมง",
     },
     ```
   - Add fallback in `hasPageAccess`:
     ```ts
     if (
       path === "/personnel" &&
       ["admin", "central_staff", "strategy_finance", "auditor"].includes(user.role || "")
     ) {
       return true;
     }
     ```
3. In `frontend/src/components/app-sidebar.tsx`: import `Users` from `lucide-react` and add right after `/departments`:
   ```ts
   {
     title: "จัดการบุคลากร",
     url: "/personnel",
     icon: Users,
     staffOnly: true,
   },
   ```

- [ ] **Step 4: Run Vitest to verify it passes**

Run: `Set-Location frontend; npx vitest run src/lib/permissions.test.ts`
Expected: PASS

---

### Task 3: Frontend Personnel Hooks & Shared User Sheets (`/departments` + `/personnel`)

**Files:**
- Create: `frontend/src/lib/api/personnel-hooks.ts`
- Modify: `frontend/src/app/(dashboard)/departments/create-user-sheet.tsx`
- Modify: `frontend/src/app/(dashboard)/departments/user-form-sheet.tsx`
- Modify: `frontend/src/app/(dashboard)/departments/department-users-sheet.tsx`
- Modify: `frontend/src/app/(dashboard)/departments/page.tsx`
- Modify: `frontend/src/app/(dashboard)/departments/departments-table.tsx`

**Interfaces:**
- Produces in `frontend/src/lib/api/personnel-hooks.ts`:
  - `PersonnelDTO`, `CreatePersonnelPayload`, `UpdatePersonnelPayload`
  - `usePersonnelList(departmentId?: string)`, `useCreatePersonnel()`, `useUpdatePersonnel()`, `useSendPersonnelPasswordReset()`, `extractPersonnelErrorMessage(err: unknown): string`
- Updates `CreateUserSheet` and `UserFormSheet` to accept `department?: DepartmentDTO | null` (optional), render **ตำแหน่ง (`position`)** in both and **ชื่อ-นามสกุล (`name`)** in `UserFormSheet`, and invalidate `["personnel"]` and `["/api/users"]`.

- [ ] **Step 1: Create `frontend/src/lib/api/personnel-hooks.ts`**

Implement `PersonnelDTO` (strict superset of `ManageUserDTO` adding `image?: string | null`, `departmentShortName?: string | null`, `position?: string | null`), `usePersonnelList`, `useCreatePersonnel`, `useUpdatePersonnel`, `useSendPersonnelPasswordReset`, and `extractPersonnelErrorMessage`.

- [ ] **Step 2: Update `create-user-sheet.tsx`, `user-form-sheet.tsx`, `department-users-sheet.tsx`, `departments/page.tsx`, and `departments-table.tsx`**

- `CreateUserSheet`: make `department?: DepartmentDTO | null`, reset state on `open`, require `selectedDepartmentId` (show inline validation error if empty when opened from `/personnel`), add `ตำแหน่ง` (`position`) input, call `useCreatePersonnel()`.
- `UserFormSheet`: accept `user: PersonnelDTO`, make `department?: DepartmentDTO | null`, add editable `ชื่อ-นามสกุล` (`name`, required) and `ตำแหน่ง` (`position`, optional — send empty string `""` when cleared so backend clears to `NULL`), call `useUpdatePersonnel()`.
- `DepartmentUsersSheet`: accept `users: PersonnelDTO[]`, display `u.position` below `u.name` when present, use `useUpdatePersonnel` and `useSendPersonnelPasswordReset`.
- `departments/page.tsx` & `departments-table.tsx`: fetch via `usePersonnelList()` and widen `users` prop type to `PersonnelDTO[]`.

- [ ] **Step 3: Run TypeScript check and existing departments test**

Run: `Set-Location frontend; npx tsc --noEmit; npx vitest run "src/app/(dashboard)/departments/departments-table.test.tsx"`
Expected: PASS and exit 0

---

### Task 4: Frontend `PersonnelTable` Component & Vitest Tests (TDD)

**Files:**
- Create: `frontend/src/app/(dashboard)/personnel/personnel-table.tsx`
- Create: `frontend/src/app/(dashboard)/personnel/personnel-table.test.tsx`

**Interfaces:**
- Consumes: `PersonnelDTO`, `DepartmentDTO`, `DepartmentCombobox`, `SortableHeader`, `ExportExcelButton`, `exportToExcel`, `AlertDialog`, `useUpdatePersonnel`, `useSendPersonnelPasswordReset`
- Produces: `PersonnelTable({ personnel, departments, roles, currentUserId, canManage, onEdit })`

- [ ] **Step 1: Write failing Vitest test in `frontend/src/app/(dashboard)/personnel/personnel-table.test.tsx`**

```tsx
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PersonnelTable } from "./personnel-table";
import type { PersonnelDTO } from "@/lib/api/personnel-hooks";
import type { DepartmentDTO } from "@/lib/api/generated/model";

const mockUpdateMutateAsync = vi.fn();
const mockResetMutateAsync = vi.fn();

vi.mock("@/lib/api/personnel-hooks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/personnel-hooks")>();
  return {
    ...actual,
    useUpdatePersonnel: () => ({ mutateAsync: mockUpdateMutateAsync, isPending: false }),
    useSendPersonnelPasswordReset: () => ({ mutateAsync: mockResetMutateAsync, isPending: false }),
  };
});

const mockDepartments: DepartmentDTO[] = [
  {
    id: "dept-1",
    fullName: "ศูนย์เทคโนโลยีสารสนเทศและการสื่อสาร",
    shortName: "ศทส.",
    isActive: true,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  },
  {
    id: "dept-2",
    fullName: "กองบริหารการคลัง",
    shortName: "กค.",
    isActive: true,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  },
];

const mockPersonnel: PersonnelDTO[] = [
  {
    id: "u-admin",
    name: "สมชาย ผู้ดูแล",
    email: "admin@fisheries.go.th",
    emailVerified: true,
    role: "admin",
    roleName: "ผู้ดูแลระบบ",
    banned: false,
    departmentId: "dept-1",
    departmentName: "ศูนย์เทคโนโลยีสารสนเทศและการสื่อสาร",
    departmentShortName: "ศทส.",
    position: "ผู้อำนวยการศูนย์",
    phone: "0811111111",
    hasPassword: true,
    createdAt: "2026-01-01T00:00:00Z",
  },
  {
    id: "u-staff",
    name: "สมหญิง การคลัง",
    email: "finance@fisheries.go.th",
    emailVerified: false,
    role: "strategy_finance",
    roleName: "กองยุทธศาสตร์ฯ / การคลัง",
    banned: false,
    departmentId: "dept-2",
    departmentName: "กองบริหารการคลัง",
    departmentShortName: "กค.",
    position: "นักวิชาการเงินและบัญชีปฏิบัติการ",
    phone: "0822222222",
    hasPassword: false,
    createdAt: "2026-01-02T00:00:00Z",
  },
  {
    id: "u-banned",
    name: "สมศักดิ์ ระงับบัญชี",
    email: "banned@fisheries.go.th",
    emailVerified: true,
    role: "user",
    roleName: "ผู้ใช้งานทั่วไป",
    banned: true,
    departmentId: "dept-2",
    departmentName: "กองบริหารการคลัง",
    departmentShortName: "กค.",
    position: "เจ้าพนักงานธุรการ",
    phone: "0833333333",
    hasPassword: true,
    createdAt: "2026-01-03T00:00:00Z",
  },
];

describe("PersonnelTable", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("filters personnel by name, position, and department short name", () => {
    render(
      <PersonnelTable
        personnel={mockPersonnel}
        departments={mockDepartments}
        roles={[]}
        currentUserId="u-admin"
        canManage={true}
        onEdit={vi.fn()}
      />,
    );

    expect(screen.getByText("สมชาย ผู้ดูแล")).toBeInTheDocument();
    expect(screen.getByText("สมหญิง การคลัง")).toBeInTheDocument();
    expect(screen.getByText("สมศักดิ์ ระงับบัญชี")).toBeInTheDocument();

    const searchInput = screen.getByRole("searchbox", { name: /ค้นหาบุคลากร/i });
    fireEvent.change(searchInput, { target: { value: "นักวิชาการเงิน" } });

    expect(screen.queryByText("สมชาย ผู้ดูแล")).not.toBeInTheDocument();
    expect(screen.getByText("สมหญิง การคลัง")).toBeInTheDocument();
    expect(screen.queryByText("สมศักดิ์ ระงับบัญชี")).not.toBeInTheDocument();
  });

  it("hides management action column when canManage is false (read-only role)", () => {
    render(
      <PersonnelTable
        personnel={mockPersonnel}
        departments={mockDepartments}
        roles={[]}
        currentUserId="u-staff"
        canManage={false}
        onEdit={vi.fn()}
      />,
    );

    expect(screen.queryByText("จัดการ")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /เปิดเมนูจัดการ/i })).not.toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run Vitest to verify it fails**

Run: `Set-Location frontend; npx vitest run "src/app/(dashboard)/personnel/personnel-table.test.tsx"`
Expected: FAIL (module not found)

- [ ] **Step 3: Implement `frontend/src/app/(dashboard)/personnel/personnel-table.tsx`**

Implement:
- Search input (`<div role="search">`), `DepartmentCombobox` filter ("ทุกหน่วยงาน"), Role Select, Status Select (`all` | `active` | `pending` | `banned`), Clear Filters button, `ExportExcelButton`.
- Responsive sortable table (`<div tabIndex={0} role="region" aria-label="ตารางรายชื่อบุคลากร">`, sticky header, `SortableHeader`, `tabular-nums`):
  - บุคลากร (Avatar + Name + Email)
  - ตำแหน่ง
  - สังกัดหน่วยงาน (fullName + shortName badge)
  - เบอร์โทรศัพท์
  - บทบาท
  - สถานะบัญชี (`ใช้งานปกติ` / `รอตั้งรหัสผ่าน` / `ถูกระงับ`)
  - จัดการ (rendered only when `canManage === true`): Base UI `DropdownMenuTrigger` (`render={<Button ... />}`) with แก้ไขข้อมูล, ส่งลิงก์ตั้ง/รีเซ็ตรหัสผ่าน, ระงับ/ปลดระงับ (disabled when `u.id === currentUserId && !u.banned`).
- Accessible `AlertDialog` for Ban/Unban confirmation.

- [ ] **Step 4: Run Vitest to verify it passes**

Run: `Set-Location frontend; npx vitest run "src/app/(dashboard)/personnel/personnel-table.test.tsx"`
Expected: PASS

---

### Task 5: Standalone `/personnel/page.tsx` & Full Live Verification

**Files:**
- Create: `frontend/src/app/(dashboard)/personnel/page.tsx`

**Interfaces:**
- Consumes: `usePersonnelList`, `useListDepartments`, `useListRoles`, `useGetCurrentUser`, `PersonnelTable`, `CreateUserSheet`, `UserFormSheet`

- [ ] **Step 1: Implement `frontend/src/app/(dashboard)/personnel/page.tsx`**

Implement:
- Page Header (`Users` icon + **"จัดการบุคลากร"** + subtitle) + Admin-only **"เพิ่มบุคลากร"** button.
- 4 KPI Cards (`tabular-nums`): บุคลากรทั้งหมด, ใช้งานปกติ, รอตั้งรหัสผ่าน, ถูกระงับบัญชี.
- `PersonnelTable` passing `canManage={userRole === "admin"}` and `currentUserId={user?.id || ""}`.
- Controlled `CreateUserSheet` (no fixed department) and `UserFormSheet` (when `editingUser` is set).

- [ ] **Step 2: Apply migration `00025_add_position_to_user.sql` to PostgreSQL & regenerate `backend/openapi.json`**

Apply `00025_add_position_to_user.sql` cleanly, verify `position` column exists on `"user"` and `users` view, and run `Set-Location backend; go run cmd/openapi/main.go`.

- [ ] **Step 3: Restart Go Backend server & run full verification suite**

- Restart Go Backend daemon so updated `/api/users` and `/api/auth/me` are live.
- Run Backend: `Set-Location backend; go vet ./...; go test ./...`
- Run Frontend: `Set-Location frontend; npx tsc --noEmit; npx vitest run src/lib/permissions.test.ts "src/app/(dashboard)/personnel/personnel-table.test.tsx" "src/app/(dashboard)/departments/departments-table.test.tsx" "src/app/(dashboard)/budget-transfers/child-distribution-table.test.tsx"`
- Run Live smoke checks: verify `http://localhost:8080/openapi.json` has `position` on `ManageUserDTO` and `http://localhost:3000/personnel` returns `200 OK`.
