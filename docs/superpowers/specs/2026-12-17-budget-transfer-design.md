# Parent-to-Child Department Budget Transfer Design

**Date:** 2026-12-17
**Status:** Draft (Pending Spec Review)

## 1. Goal

Add a dedicated page `/budget-transfers` (**โอนงบให้หน่วยลูก**) that enables parent departments with active child departments (linked via `departments.deposit_unit = parent.id`) to distribute budget allocations to their child departments, recall previously transferred budget back from child departments, and void erroneous transfer records with full audit history.

All active transfers automatically synchronize into `budgets.transferred_amount` per `(department_id, fiscal_year, budget_code)` so `/budgets`, `/reports/budget`, and AI budget tools immediately reflect accurate net budgets (`allocated_amount + transferred_amount`).

## 2. Parent–Child Hierarchy & Access Policy

### 2.1 Hierarchy Source of Truth
- A department `C` is a child of parent department `P` if `C.deposit_unit = P.id`.
- A department `P` is considered a parent department if there exists at least one active child department (`C.deposit_unit = P.id AND C.is_active = TRUE`).
- Note: `departments.disbursing_unit` stores the department category text (`"หน่วยเบิกจ่าย"` / `"หน่วยฝากเบิก"`), not the parent ID.

### 2.2 Role & Visibility Rules
- **Central / Finance Roles (`admin`, `strategy_finance`, `central_staff`):**
  - Always see the **"โอนงบให้หน่วยลูก"** menu in the sidebar and can access `/budget-transfers`.
  - Can select any parent department (that has child departments) via a parent selector dropdown and execute allocations, recalls, and voids on its behalf.
- **Department Roles (all other roles, e.g. `user`, `regional_staff`, `auditor`):**
  - See the **"โอนงบให้หน่วยลูก"** menu and can access `/budget-transfers` **only if** their assigned department has at least one active child (`user.hasChildDepartments === true`).
  - Departments without child departments do **not** see the menu in the sidebar and receive `403 Forbidden` on backend API calls (and an unauthorized guard on direct route access).
  - Backend strictly derives `parentDepartmentId` from the authenticated user's `department_id` in the database; any request attempting to target another parent department returns `403 Forbidden`.

### 2.3 Auth Profile Extension
- Add `hasChildDepartments: boolean` to `UserDTO` in both:
  - `frontend/src/app/api/auth/me/route.ts`
  - `backend/internal/handlers/auth.go`
- Computed via:
  ```sql
  EXISTS (
      SELECT 1 FROM departments c
      WHERE c.deposit_unit = u.department_id AND c.is_active = TRUE
  )
  ```
- Register `/budget-transfers` in `frontend/src/lib/permissions.ts` (`PERMISSION_GROUPS` under Management & Settings) and extend `hasPageAccess` to accept `hasChildDepartments?: boolean`:
  - Evaluate `/budget-transfers` **before** the generic `userPerms.includes(path)` check:
    - Always allow `admin`, `strategy_finance`, `central_staff` (or wildcard `*`).
    - For all other roles, allow **only when** `user.hasChildDepartments === true` (so non-parent departments never see or enter `/budget-transfers` even if a shared role includes the route).
- Forward `hasChildDepartments` in `frontend/src/app/(dashboard)/layout.tsx` (`userProp`) and read it in `frontend/src/components/app-sidebar.tsx`.

## 3. Database Schema (`00024_create_budget_transfers.sql`)

Also ensure idempotent creation in `BudgetTransferService.EnsureSchema(ctx)` and mirror in `backend/db/schema.sql`.

### 3.1 `budget_transfers`
Single ledger table storing every transfer and recall with Soft Void audit trail:

```sql
CREATE TABLE IF NOT EXISTS budget_transfers (
    id TEXT PRIMARY KEY,
    batch_id TEXT NOT NULL,
    fiscal_year INTEGER NOT NULL, -- Buddhist Era (BE), e.g., 2570
    budget_code TEXT NOT NULL,
    budget_code_name TEXT NOT NULL DEFAULT '',
    parent_department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
    child_department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
    direction TEXT NOT NULL CHECK (direction IN ('ALLOCATE_TO_CHILD', 'RECALL_FROM_CHILD')),
    amount NUMERIC(15, 2) NOT NULL CHECK (amount > 0),
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'VOIDED')),
    created_by TEXT REFERENCES "user"(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    voided_by TEXT REFERENCES "user"(id) ON DELETE SET NULL,
    voided_at TIMESTAMPTZ,
    void_reason TEXT NOT NULL DEFAULT '',
    CHECK (parent_department_id <> child_department_id)
);

CREATE INDEX IF NOT EXISTS budget_transfers_parent_scope_idx
    ON budget_transfers (fiscal_year, parent_department_id, budget_code, status);

CREATE INDEX IF NOT EXISTS budget_transfers_child_scope_idx
    ON budget_transfers (fiscal_year, child_department_id, budget_code, status);

CREATE INDEX IF NOT EXISTS budget_transfers_batch_idx
    ON budget_transfers (batch_id);
```

## 4. Business Rules, Concurrency & Sync to `budgets`

### 4.1 Concurrency Control
Every write (`AllocateToChildren`, `RecallFromChild`, `VoidTransfer`) runs inside a single PostgreSQL transaction and acquires a transaction-scoped advisory lock:
```sql
SELECT pg_advisory_xact_lock(hashtext($1))
```
where `$1` is `fmt.Sprintf("budget_transfer:%d:%s:%s", fiscalYearBE, parentDeptID, budgetCode)`. This prevents double-spend race conditions from concurrent requests.

### 4.2 Validation Invariants
All monetary comparisons round to 2 decimal places (`roundMoney`).

1. **Batch Allocation (`ALLOCATE_TO_CHILD`):**
   - `items` must be non-empty; no duplicate `childDepartmentId` within a single batch; each `amount > 0`.
   - Every `childDepartmentId` must satisfy `child.deposit_unit = parentDepartmentId` and `child.is_active = TRUE`.
   - `SUM(items.amount) <= parentNetBudget`, where `parentNetBudget = parent.allocated_amount + parent.transferred_amount` for `(fiscalYear, budgetCode)`.
2. **Recall (`RECALL_FROM_CHILD`):**
   - `amount > 0`.
   - `childDepartmentId` must be a child of `parentDepartmentId` (`child.deposit_unit = parentDepartmentId`) or have a positive net transfer balance received from `parentDepartmentId` in `(fiscalYear, budgetCode)`.
   - `amount <= netTransferredFromParentToChild`, where:
     `netTransferredFromParentToChild = SUM(ALLOCATE_TO_CHILD) - SUM(RECALL_FROM_CHILD)` across `ACTIVE` rows for `(fiscalYear, budgetCode, parentDepartmentId, childDepartmentId)`.
   - Also require `childNetBudget - amount >= 0` (safety invariant so child net budget never goes negative).
   - This guarantees a parent can never recall funds beyond what it actually transferred to the child (protecting any direct allocation the child received independently).
3. **Soft Void (`status = 'VOIDED'`):**
   - Target row must currently have `status = 'ACTIVE'` (otherwise return `409 Conflict`).
   - Caller must be authorized for the row's `parent_department_id`.
   - If voiding an `ALLOCATE_TO_CHILD` row: after excluding this row, `netTransferredFromParentToChild >= 0` AND `childNetBudget - row.amount >= 0` must hold (otherwise return `409 Conflict`, e.g., when funds were already recalled).
   - If voiding a `RECALL_FROM_CHILD` row: after excluding this row, `parentNetBudget - row.amount >= 0` must hold (otherwise return `409 Conflict`, e.g., when recalled funds were already re-allocated to other children).

### 4.3 Transactional Recompute Sync (`syncTransferredBudgetsTx`)
After inserting or voiding transfer rows, within the same transaction, recompute `transferred_amount` from scratch across all `ACTIVE` rows in `budget_transfers` for every affected department in `(fiscalYearBE, budgetCode)`:
- For any department `D`:
  ```sql
  net_transferred(D) =
      COALESCE(SUM(CASE WHEN child_department_id = D AND direction = 'ALLOCATE_TO_CHILD' THEN amount
                        WHEN child_department_id = D AND direction = 'RECALL_FROM_CHILD' THEN -amount
                        WHEN parent_department_id = D AND direction = 'RECALL_FROM_CHILD' THEN amount
                        WHEN parent_department_id = D AND direction = 'ALLOCATE_TO_CHILD' THEN -amount
                        ELSE 0 END), 0)
  ```
- Look up the matching row in `budgets` for `(department_id = D, fiscal_year IN (fyCE, fyBE), budget_code = budgetCode)` (preferring `fiscal_year = fyCE` to match existing convention):
  - If a row exists:
    - Update `transferred_amount = net_transferred(D), updated_at = NOW()`.
    - If after update `allocated_amount = 0 AND transferred_amount = 0 AND fund_source = 'งบประมาณจัดสรรรายงวด'`, delete the empty row to keep `budgets` clean.
  - If no row exists and `net_transferred(D) != 0`:
    - Insert a new row in `budgets` with `fiscal_year = fyCE`, `budget_code = budgetCode`, `name = budgetCodeName` (fallback `งบประมาณจัดสรรรวม ปีงบประมาณ พ.ศ. <fyBE>`), `fund_source = 'งบประมาณจัดสรรรายงวด'`, `allocated_amount = 0`, `transferred_amount = net_transferred(D)`.

### 4.4 Coexistence with `syncDepartmentBudgetsTx` (`budget_allocation.go`)
Update `syncDepartmentBudgetsTx` in `backend/internal/service/budget_allocation.go` so that when Excel allocation rounds are created or deleted:
- Load `transferred_amount` alongside `id, department_id, budget_code` for existing synced rows (`fund_source = 'งบประมาณจัดสรรรายงวด'`).
- If a department's cumulative Excel allocation drops to `0`, only delete the `budgets` row if `transferred_amount == 0`; if `transferred_amount != 0`, update `allocated_amount = 0` instead of deleting the row so transfer balances are never lost.

## 5. Backend API Design

New files:
- `backend/internal/service/budget_transfer.go` (+ `budget_transfer_test.go`)
- `backend/internal/handlers/budget_transfers.go` (+ `budget_transfers_test.go`)
- Registered in `backend/cmd/server/main.go` and `backend/cmd/openapi/main.go`.

All endpoints require Bearer JWT / session authentication (`Security: [{"bearerAuth": []}]`).

| Method & Path | Purpose | Key Request / Query | Key Response |
|---|---|---|---|
| `GET /api/budget-transfers/parents` | List eligible parent departments | — | `{ canSelectAnyParent, parents: [{ id, shortName, fullName, childCount }] }` |
| `GET /api/budget-transfers/workspace` | Load parent budget summary & child rows | `fiscalYear` (BE), `parentDepartmentId` (optional for non-central), `budgetCode` (optional; defaults to first available code) | `{ fiscalYear, parent, budgetCodes: [{ budgetCode, budgetCodeName, allocatedAmount, transferredAmount, netAmount }], selectedBudgetCode, summary, children: [{ id, shortName, fullName, province, isActive, allocatedAmount, transferredFromParent, otherTransferredAmount, netAmount }] }` |
| `POST /api/budget-transfers/allocate` | Batch allocate parent → 1..N children | `{ fiscalYear, parentDepartmentId, budgetCode, note, items: [{ childDepartmentId, amount }] }` | `{ batchId, createdCount, totalAmount, transfers: [...] }` |
| `POST /api/budget-transfers/recall` | Recall child → parent | `{ fiscalYear, parentDepartmentId, budgetCode, childDepartmentId, amount, note }` | `{ transfer: {...} }` |
| `GET /api/budget-transfers/history` | List transfer ledger records | `fiscalYear`, `parentDepartmentId`, `budgetCode` (optional), `status` (`ALL`\|`ACTIVE`\|`VOIDED`), `direction` (`ALL`\|`ALLOCATE_TO_CHILD`\|`RECALL_FROM_CHILD`) | `{ items: [{ id, batchId, fiscalYear, budgetCode, budgetCodeName, parentDepartmentId, parentDepartmentName, childDepartmentId, childDepartmentName, childShortName, direction, amount, note, status, createdByName, createdAt, voidedByName, voidedAt, voidReason }] }` |
| `POST /api/budget-transfers/{id}/void` | Soft-void an active transfer | `{ reason }` | `{ transfer: {...} }` |

Error mapping:
- `400 Bad Request`: invalid fiscal year, missing budget code, empty items, duplicate child in batch, non-positive amount, amount exceeds parent net budget or child recallable balance.
- `403 Forbidden`: user has no child departments or attempts to act on another parent department without central role.
- `404 Not Found`: transfer ID or parent/child department not found.
- `409 Conflict`: transfer already voided, or voiding would cause parent or child net balance to become negative.

## 6. Frontend UX Design (`/budget-transfers`)

New files:
- `frontend/src/lib/api/budget-transfer-hooks.ts` — typed API functions & React Query hooks invalidating `["budget-transfers"]` and `["/api/budgets"]` on mutations.
- `frontend/src/app/(dashboard)/budget-transfers/page.tsx` — page header, Context Bar (Fiscal Year, Parent selector for central / locked badge for parent staff, Budget Code selector), 4 KPI summary cards, and 2 tabs.
- `frontend/src/app/(dashboard)/budget-transfers/child-distribution-table.tsx` — searchable child table with inline amount inputs, live row & parent remaining balance preview, over-budget warning, batch note field, confirmation dialog, and per-child "ดึงคืน" button.
- `frontend/src/app/(dashboard)/budget-transfers/recall-budget-dialog.tsx` — modal to recall funds from a single child (displays max recallable amount, "ดึงคืนทั้งหมด" quick-fill button, amount input, note).
- `frontend/src/app/(dashboard)/budget-transfers/transfer-history-table.tsx` — filterable history table (status + direction + search), Excel export button, status/void metadata display, and "ยกเลิกรายการ" action.
- `frontend/src/app/(dashboard)/budget-transfers/void-transfer-dialog.tsx` — confirmation modal with reason input and clear server error display.

Modified files:
- `frontend/src/app/api/auth/me/route.ts` — expose `hasChildDepartments`.
- `frontend/src/app/(dashboard)/layout.tsx` — forward `hasChildDepartments` to `AppSidebar`.
- `frontend/src/lib/permissions.ts` — add `/budget-transfers` permission definition and `hasPageAccess` rule enforcing `hasChildDepartments` for non-central roles.
- `frontend/src/components/app-sidebar.tsx` — add **"โอนงบให้หน่วยลูก"** menu item (`ArrowLeftRight` icon) right below **"การจัดสรรงบประมาณ"**, visible only for central roles or `user.hasChildDepartments === true`.

## 7. Testing Strategy

1. **Backend Unit Tests (`backend/internal/service/budget_transfer_test.go`):**
   - Batch allocation validation (single child, multi-child, exact ceiling, over parent net budget, duplicate child, non-child department, inactive child, zero/negative amount).
   - Recall validation (within `netTransferredFromParentToChild`, exceeding transferred amount even when child has independent `allocatedAmount`, zero/negative amount).
   - Soft void validation (voiding active allocation, blocking void when partial recall would go negative, voiding active recall, blocking void when parent already re-allocated recalled funds, blocking double-void).
   - Recompute transferred net amounts across mixed allocate + recall + voided rows.
2. **Backend Handler Tests (`backend/internal/handlers/budget_transfers_test.go`):**
   - Role & parent ownership resolution (`admin`/`strategy_finance`/`central_staff` vs parent department user vs non-parent user returning `403`).
   - Validation error status codes (`400`, `403`, `404`, `409`).
3. **Frontend Component & Permission Tests (Vitest):**
   - `frontend/src/app/(dashboard)/budget-transfers/child-distribution-table.test.tsx`: real-time batch total calculation, parent remaining balance preview, over-budget error & disabled submit, recall button visibility (`transferredFromParent > 0`).
   - `frontend/src/lib/permissions.test.ts`: `hasPageAccess("/budget-transfers")` for central roles, parent department (`hasChildDepartments: true`), and non-parent department (`hasChildDepartments: false`).
4. **End-to-End Verification:**
   - `go vet ./...`, `go test ./...`, `npx tsc --noEmit`, and `npx vitest run`.
   - Start dev servers and verify live flow against PostgreSQL (parent allocation → `/budgets` updated → child recall → soft void → `/budgets` restored).
