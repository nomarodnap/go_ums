# Personnel Management Page Design

**Date:** 2026-12-21
**Status:** Draft (Pending Spec Review)

## 1. Goal

Add a dedicated standalone page `/personnel` (**จัดการบุคลากร**) that displays, searches, filters, exports, and manages system personnel accounts (`"user"` table) across all 292 departments, while adding a `position` (**ตำแหน่ง**) field and allowing full-name (`name`) editing across both `/personnel` and the existing department quick-sheet in `/departments`.

## 2. Database Schema (`00025_add_position_to_user.sql`)

Also mirror in `backend/db/schema.sql` and execute idempotently on `RegisterUserRoutes` startup (`ALTER TABLE "user" ADD COLUMN IF NOT EXISTS position TEXT`).

```sql
ALTER TABLE "user"
    ADD COLUMN IF NOT EXISTS position TEXT;

CREATE OR REPLACE VIEW users AS SELECT * FROM "user";
```

## 3. Backend API Changes (`/api/users` & `/api/auth/me`)

### 3.1 `ManageUserDTO` (`backend/internal/handlers/users.go`)
Extend `ManageUserDTO` with:
- `Image *string` (`json:"image,omitempty"`)
- `DepartmentShortName *string` (`json:"departmentShortName,omitempty"`)
- `Position *string` (`json:"position,omitempty"`)

### 3.2 Endpoint Updates
1. **`GET /api/users`**
   - Allowed roles: `admin`, `central_staff`, `regional_staff`, `strategy_finance`, `auditor`.
   - Select `u.image`, `u.position`, and `d.short_name` in addition to existing columns.
   - Keep optional `?departmentId=` query filter.
2. **`POST /api/users`** (Admin only)
   - Accept optional `Position *string` in `CreateUserInput.Body`.
   - Validate non-empty `Name`, valid `Email`, non-empty `DepartmentID`; normalize `Position` (trimmed string, or `NULL` when empty).
   - Return complete `ManageUserDTO` including `Position`, `DepartmentShortName`, `RoleName`.
3. **`PUT /api/users/{id}`** (Admin only)
   - Accept `Name *string` and `Position *string` in `UpdateUserInput.Body`.
   - Validate `Name`: if provided, trimmed length must be non-empty (else `400 Bad Request: กรุณาระบุชื่อ-นามสกุล`).
   - Normalize `Position`: if provided, empty trimmed string sets `position = NULL`; non-empty sets trimmed value.
   - **Self-Ban Guard:** If `input.Body.Banned != nil && *input.Body.Banned` and `input.ID == callerClaims.UserID`, reject with `400 Bad Request: ไม่สามารถระงับบัญชีผู้ใช้งานของตนเองได้`.
   - Keep existing email edit rule (editable only while `!hasPassword`) and duplicate email check.
4. **`POST /api/users/{id}/reset-password`** (Admin only)
   - Keep existing behavior unchanged.
5. **`/api/auth/me` & `/api/auth/login`**
   - Expose `position` in `UserDTO` (`backend/internal/handlers/auth.go`) and in Next.js `frontend/src/app/api/auth/me/route.ts` (`GET` and `PATCH`).

## 4. Access Control & Navigation

- **RBAC (`frontend/src/lib/permissions.ts`):**
  - Add `/personnel` (**จัดการบุคลากร**) under Management & Settings right next to `/departments`.
  - Add fallback in `hasPageAccess` allowing `admin`, `central_staff`, `strategy_finance`, `auditor` (still configurable via RBAC role settings; regular department `user` roles are denied unless explicitly granted).
- **Sidebar (`frontend/src/components/app-sidebar.tsx`):**
  - Add menu item **"จัดการบุคลากร"** (`/personnel`, `Users` icon, `staffOnly: true`) placed right after **"จัดการหน่วยงาน"**.
- **Read-Only vs Admin Controls on `/personnel`:**
  - `admin`: full access — Add Personnel button, Edit sheet, Send password setup/reset link, Ban/Unban with `AlertDialog` confirmation (ban disabled on self).
  - `central_staff`, `strategy_finance`, `auditor` (and any non-admin granted `/personnel` via RBAC): read-only directory — view KPI cards, search/filter across departments, sort, and export Excel.

## 5. Frontend Architecture & Shared Forms

### 5.1 Typed API Hooks (`frontend/src/lib/api/personnel-hooks.ts`)
- Define `PersonnelDTO`, `CreatePersonnelPayload`, `UpdatePersonnelPayload`.
- Hooks: `usePersonnelList(departmentId?)`, `useCreatePersonnel()`, `useUpdatePersonnel()`, `useSendPersonnelPasswordReset()`.
- Call `/api/users` via `customInstance` and invalidate both `["personnel"]` and `["/api/users"]` on mutations so `/personnel` and `/departments` stay synchronized.

### 5.2 Standalone Page (`frontend/src/app/(dashboard)/personnel/`)
- `page.tsx`:
  - Header (`Users` icon + **"จัดการบุคลากร"**) + Admin-only **"เพิ่มบุคลากร"** button.
  - 4 KPI summary cards (`tabular-nums`): บุคลากรทั้งหมด, ใช้งานปกติ (`!banned && hasPassword`), รอตั้งรหัสผ่าน (`!banned && !hasPassword`), ถูกระงับบัญชี (`banned`).
  - Mounts `PersonnelTable`, `CreateUserSheet`, and `UserFormSheet`.
- `personnel-table.tsx`:
  - Search bar (`<div role="search">`): matches name, position, email, phone, department fullName/shortName.
  - Filters: Department (`DepartmentCombobox` with "ทุกหน่วยงาน" clear option), Role select, Account Status select (`all` | `active` | `pending` | `banned`), Clear Filters button, and `ExportExcelButton` (exports currently filtered/sorted rows).
  - Responsive sortable table (`<div tabIndex={0} role="region">`, sticky header, `SortableHeader`, `tabular-nums`):
    - Columns: บุคลากร (Avatar + Name + Email), ตำแหน่ง, สังกัดหน่วยงาน (Full Name + Short Name badge), เบอร์โทรศัพท์, บทบาท, สถานะบัญชี, and Admin-only จัดการ dropdown.
  - Ban/Unban confirmation uses accessible `AlertDialog` (never `window.confirm`).

### 5.3 Shared Forms with `/departments`
- Update `frontend/src/app/(dashboard)/departments/create-user-sheet.tsx`:
  - Make `department?: DepartmentDTO | null` optional (prefills when opened from `/departments`, requires user selection when opened from `/personnel`).
  - Add **ตำแหน่ง (`position`)** input.
  - Use `useCreatePersonnel()`.
- Update `frontend/src/app/(dashboard)/departments/user-form-sheet.tsx`:
  - Make `department?: DepartmentDTO | null` optional.
  - Add editable **ชื่อ-นามสกุล (`name`)** input (required) and **ตำแหน่ง (`position`)** input.
  - Use `useUpdatePersonnel()`.
- Update `frontend/src/app/(dashboard)/departments/department-users-sheet.tsx` (and `departments/page.tsx` / `departments-table.tsx` type prop):
  - Load users via `usePersonnelList()` so `PersonnelDTO` (with `position` and `departmentShortName`) flows cleanly without type casts, and display `position` beneath each user's name in the sheet table.

## 6. Testing Strategy

1. **Backend Go Tests (`backend/internal/handlers/users_test.go`):**
   - Pure validation helpers for create/update user inputs (empty name rejected, position normalized to nil when blank, self-ban rejected with `400`).
   - RBAC route checks via `humatest`: `GET /api/users` permits `admin`, `central_staff`, `regional_staff`, `strategy_finance`, `auditor` and denies `user` (`403`); `POST /api/users` and `PUT /api/users/{id}` deny non-admin (`403`).
2. **Frontend Vitest Tests:**
   - `frontend/src/app/(dashboard)/personnel/personnel-table.test.tsx`: search across name/position/department, department/role/status filters, read-only mode hides add/manage controls for non-admin, admin sees controls and self-ban is disabled.
   - Extend `frontend/src/lib/permissions.test.ts` with `/personnel` cases.
3. **End-to-End Verification:**
   - `go vet ./...`, `go test ./...`, `npx tsc --noEmit`, `npx vitest run`.
   - Apply migration `00025_add_position_to_user.sql` to PostgreSQL, verify `position` column on `"user"` and `users` view, restart Go backend, and verify `/personnel` compiles cleanly (`200 OK`) and `/api/users` OpenAPI schema exposes `position` and `departmentShortName`.
