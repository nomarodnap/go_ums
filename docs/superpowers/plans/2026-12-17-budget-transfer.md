# Parent-to-Child Department Budget Transfer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a dedicated `/budget-transfers` (**โอนงบให้หน่วยลูก**) page and backend ledger service allowing parent departments (with active children via `departments.deposit_unit`) and central finance roles to batch-allocate budgets to child departments, recall funds back, and soft-void transfers while atomically syncing `budgets.transferred_amount`.

**Architecture:** A single PostgreSQL ledger table (`budget_transfers`) stores all `ALLOCATE_TO_CHILD` and `RECALL_FROM_CHILD` entries with `ACTIVE` / `VOIDED` status and `batch_id` grouping. Every write acquires a transaction-scoped `pg_advisory_xact_lock`, validates balance invariants (including void safety), and recomputes `budgets.transferred_amount` from `ACTIVE` ledger rows. Sidebar visibility and route guards use a new `hasChildDepartments` flag returned by `/api/auth/me`.

**Tech Stack:** Go 1.24 + Huma v2 + Chi + pgx/v5 + PostgreSQL (Backend), Next.js 16 + React 19 + TypeScript + TanStack Query + shadcn/Base UI + Vitest + Testing Library (Frontend).

**Spec:** [2026-12-17-budget-transfer-design.md](file:///c:/Users/Kongkiat/Desktop/finalUMS/go_ums/docs/superpowers/specs/2026-12-17-budget-transfer-design.md)

## Global Constraints

- Parent-child link MUST use `departments.deposit_unit = parent.id` (NOT `departments.disbursing_unit`, which stores `"หน่วยเบิกจ่าย"` / `"หน่วยฝากเบิก"`).
- Central roles allowed to select any parent department: `admin`, `strategy_finance`, `central_staff`. All other roles are strictly locked to their own `department_id` and require `hasChildDepartments === true` (at least one active child with `deposit_unit = user.department_id`).
- Fiscal years in `budget_transfers` use Thai Buddhist Era (BE, e.g., `2570`); `budgets.fiscal_year` uses Common Era (`fyBE - 543`, e.g., `2027`).
- Monetary rounding MUST use 2 decimal places (`roundMoney`).
- All Thai UI copy and backend validation errors MUST be clear, polite Thai.
- Shell environment is Windows PowerShell 5.1 (use `;` instead of `&&`).
- Do NOT run `git commit` or `git push` unless explicitly requested by the user (the branch currently holds uncommitted session work).
- Before implementing frontend UI components in Task 6, run `modern-web-guidance` searches for data tables and confirmation dialogs.

---

## File Structure

| File | Action | Responsibility |
|---|---|---|
| `backend/db/migrations/00024_create_budget_transfers.sql` | Create | DDL for `budget_transfers` table and indexes |
| `backend/db/schema.sql` | Modify | Mirror `budget_transfers` schema |
| `backend/internal/service/budget_allocation.go` | Modify | Preserve `budgets` rows with `transferred_amount != 0` inside `syncDepartmentBudgetsTx` |
| `backend/internal/service/budget_allocation_test.go` | Modify | Unit tests verifying preservation of transferred budget rows |
| `backend/internal/service/budget_transfer.go` | Create | Pure validation/recompute helpers + `BudgetTransferService` transactional DB operations |
| `backend/internal/service/budget_transfer_test.go` | Create | Comprehensive unit tests for allocation, recall, soft-void, and recompute math |
| `backend/internal/handlers/budget_transfers.go` | Create | 6 Huma HTTP endpoints + role/parent ownership guards + error mapping |
| `backend/internal/handlers/budget_transfers_test.go` | Create | Handler authorization & error-mapping tests |
| `backend/internal/handlers/auth.go` | Modify | Add `HasChildDepartments bool` to `UserDTO` and populate in `/api/auth/login` and `/api/auth/me` |
| `backend/cmd/server/main.go` | Modify | Register `handlers.RegisterBudgetTransferRoutes(api, pool)` |
| `backend/cmd/openapi/main.go` | Modify | Register `handlers.RegisterBudgetTransferRoutes(api, nil)` |
| `frontend/src/app/api/auth/me/route.ts` | Modify | Query `has_child_departments` and return `hasChildDepartments` |
| `frontend/src/lib/permissions.ts` | Modify | Add `/budget-transfers` permission item + `hasPageAccess` rule using `hasChildDepartments` |
| `frontend/src/lib/permissions.test.ts` | Create | Vitest tests for `/budget-transfers` access control |
| `frontend/src/app/(dashboard)/layout.tsx` | Modify | Forward `hasChildDepartments` to `AppSidebar` |
| `frontend/src/components/app-sidebar.tsx` | Modify | Add **"โอนงบให้หน่วยลูก"** (`/budget-transfers`) menu item gated on central roles or `hasChildDepartments` |
| `frontend/src/lib/api/budget-transfer-hooks.ts` | Create | Typed DTOs, amount parser, and React Query hooks for all 6 endpoints |
| `frontend/src/app/(dashboard)/budget-transfers/child-distribution-table.tsx` | Create | Batch allocation table with live parent remaining preview, search, confirm dialog, and per-child recall trigger |
| `frontend/src/app/(dashboard)/budget-transfers/child-distribution-table.test.tsx` | Create | Vitest tests for live sum, over-budget warning, and recall button gating |
| `frontend/src/app/(dashboard)/budget-transfers/recall-budget-dialog.tsx` | Create | Recall modal (`ลูก → แม่`) with max ceiling and "ดึงคืนทั้งหมด" helper |
| `frontend/src/app/(dashboard)/budget-transfers/transfer-history-table.tsx` | Create | Filterable audit trail table with Excel export and void trigger |
| `frontend/src/app/(dashboard)/budget-transfers/void-transfer-dialog.tsx` | Create | Soft-void confirmation modal with reason input and conflict error handling |
| `frontend/src/app/(dashboard)/budget-transfers/page.tsx` | Create | Standalone page combining Context Bar, 4 KPI cards, and 2 tabs |

---

### Task 1: Database Schema & `syncDepartmentBudgetsTx` Preservation

**Files:**
- Create: `backend/db/migrations/00024_create_budget_transfers.sql`
- Modify: `backend/db/schema.sql:318-325`
- Modify: `backend/internal/service/budget_allocation.go:1318-1372`
- Test: `backend/internal/service/budget_allocation_test.go`

**Interfaces:**
- Consumes: `budgets` table (`id, budget_code, allocated_amount, transferred_amount, fund_source, department_id, fiscal_year`)
- Produces:
  - Migration `00024_create_budget_transfers.sql` defining `budget_transfers`
  - Pure helper `classifyStaleSyncedBudget(allocatedKeep bool, dup bool, transferredAmount float64) (action string)` in `service` package returning `"keep"`, `"delete"`, or `"zero_allocated"`

- [ ] **Step 1: Write the failing test in `backend/internal/service/budget_allocation_test.go`**

Append to `backend/internal/service/budget_allocation_test.go`:
```go
func TestClassifyStaleSyncedBudget(t *testing.T) {
	tests := []struct {
		name        string
		keep        bool
		dup         bool
		transferred float64
		want        string
	}{
		{name: "keep primary matched row", keep: true, dup: false, transferred: 0, want: "keep"},
		{name: "delete duplicate row with zero transfer", keep: true, dup: true, transferred: 0, want: "delete"},
		{name: "zero allocated duplicate row with non-zero transfer", keep: true, dup: true, transferred: 5000, want: "zero_allocated"},
		{name: "delete stale row with zero transfer", keep: false, dup: false, transferred: 0, want: "delete"},
		{name: "preserve stale row with positive transfer by zeroing allocated", keep: false, dup: false, transferred: 12000, want: "zero_allocated"},
		{name: "preserve stale row with negative transfer by zeroing allocated", keep: false, dup: false, transferred: -8000, want: "zero_allocated"},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := classifyStaleSyncedBudget(tc.keep, tc.dup, tc.transferred)
			if got != tc.want {
				t.Fatalf("classifyStaleSyncedBudget(%v, %v, %.2f) = %q, want %q", tc.keep, tc.dup, tc.transferred, got, tc.want)
			}
		})
	}
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `Set-Location backend; go test ./internal/service -run TestClassifyStaleSyncedBudget -v`
Expected: FAIL with `undefined: classifyStaleSyncedBudget`

- [ ] **Step 3: Create migration `backend/db/migrations/00024_create_budget_transfers.sql` and update `backend/db/schema.sql`**

Create `backend/db/migrations/00024_create_budget_transfers.sql`:
```sql
CREATE TABLE IF NOT EXISTS budget_transfers (
    id TEXT PRIMARY KEY,
    batch_id TEXT NOT NULL,
    fiscal_year INTEGER NOT NULL,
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

Append the exact same `budget_transfers` DDL block to the end of `backend/db/schema.sql`.

- [ ] **Step 4: Implement `classifyStaleSyncedBudget` and update `syncDepartmentBudgetsTx` in `backend/internal/service/budget_allocation.go`**

Add helper and update lines 1318–1351 in `backend/internal/service/budget_allocation.go`:
```go
func classifyStaleSyncedBudget(keep bool, dup bool, transferredAmount float64) string {
	if keep && !dup {
		return "keep"
	}
	if roundMoney(transferredAmount) != 0 {
		return "zero_allocated"
	}
	return "delete"
}
```

In `syncDepartmentBudgetsTx`, query `SELECT id, department_id, budget_code, COALESCE(transferred_amount, 0)::float8 FROM budgets WHERE fund_source = $1 AND fiscal_year = $2`, collect `staleDeleteIDs` and `staleZeroIDs` using `classifyStaleSyncedBudget`, delete `staleDeleteIDs`, and for `staleZeroIDs` execute `UPDATE budgets SET allocated_amount = 0, updated_at = NOW() WHERE id = $1`.

- [ ] **Step 5: Run tests to verify they pass**

Run: `Set-Location backend; go test ./internal/service -v`
Expected: PASS (all existing allocation tests + `TestClassifyStaleSyncedBudget`)

---

### Task 2: Backend `BudgetTransferService` (Validation, Recompute Math & Transactions)

**Files:**
- Create: `backend/internal/service/budget_transfer.go`
- Create: `backend/internal/service/budget_transfer_test.go`

**Interfaces:**
- Consumes: `NormalizeFiscalYearBE`, `roundMoney` from `backend/internal/service/budget_allocation.go`; `budget_transfers`, `budgets`, `departments`, `budget_codes`, `"user"` tables.
- Produces in package `service`:
  - Sentinel errors: `ErrTransferDBUnavailable`, `ErrTransferInvalidInput`, `ErrTransferForbidden`, `ErrTransferNotFound`, `ErrTransferConflict`, `ErrTransferInsufficientFunds`
  - Constants: `TransferDirAllocate = "ALLOCATE_TO_CHILD"`, `TransferDirRecall = "RECALL_FROM_CHILD"`, `TransferStatusActive = "ACTIVE"`, `TransferStatusVoided = "VOIDED"`
  - DTOs: `TransferParentDepartment`, `TransferParentsResult`, `TransferBudgetCodeSummary`, `TransferChildRow`, `TransferChildState`, `TransferLedgerEntry`, `TransferWorkspaceResult`, `AllocateToChildItemInput`, `BatchAllocateInput`, `BatchAllocateResult`, `RecallFromChildInput`, `TransferRecordDTO`, `TransferHistoryFilter`, `TransferHistoryResult`, `VoidTransferInput`
  - Pure helpers: `ValidateBatchAllocation(...)`, `ValidateRecall(...)`, `ValidateVoid(...)`, `ComputeTransferredByDept(...)`
  - `NewBudgetTransferService(pool *pgxpool.Pool) *BudgetTransferService`
  - Methods: `EnsureSchema`, `UserHasChildDepartments`, `ListParentDepartments`, `GetWorkspace`, `AllocateToChildren`, `RecallFromChild`, `ListHistory`, `VoidTransfer`

- [ ] **Step 1: Write failing unit tests in `backend/internal/service/budget_transfer_test.go`**

```go
package service

import (
	"errors"
	"testing"
)

func TestValidateBatchAllocation(t *testing.T) {
	children := map[string]TransferChildState{
		"child-1": {ID: "child-1", ParentID: "parent-1", IsActive: true},
		"child-2": {ID: "child-2", ParentID: "parent-1", IsActive: true},
		"child-inactive": {ID: "child-inactive", ParentID: "parent-1", IsActive: false},
		"other-dept": {ID: "other-dept", ParentID: "parent-2", IsActive: true},
	}

	t.Run("valid multi-child allocation within net budget", func(t *testing.T) {
		total, err := ValidateBatchAllocation("parent-1", 100000, []AllocateToChildItemInput{
			{ChildDepartmentID: "child-1", Amount: 40000.50},
			{ChildDepartmentID: "child-2", Amount: 59999.50},
		}, children)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if total != 100000 {
			t.Fatalf("total = %.2f, want 100000.00", total)
		}
	})

	t.Run("rejects over parent net budget", func(t *testing.T) {
		_, err := ValidateBatchAllocation("parent-1", 50000, []AllocateToChildItemInput{
			{ChildDepartmentID: "child-1", Amount: 30000},
			{ChildDepartmentID: "child-2", Amount: 20000.01},
		}, children)
		if !errors.Is(err, ErrTransferInsufficientFunds) {
			t.Fatalf("expected ErrTransferInsufficientFunds, got %v", err)
		}
	})

	t.Run("rejects duplicate child in same batch", func(t *testing.T) {
		_, err := ValidateBatchAllocation("parent-1", 50000, []AllocateToChildItemInput{
			{ChildDepartmentID: "child-1", Amount: 1000},
			{ChildDepartmentID: "child-1", Amount: 2000},
		}, children)
		if !errors.Is(err, ErrTransferInvalidInput) {
			t.Fatalf("expected ErrTransferInvalidInput, got %v", err)
		}
	})

	t.Run("rejects non-child and inactive child", func(t *testing.T) {
		_, err := ValidateBatchAllocation("parent-1", 50000, []AllocateToChildItemInput{
			{ChildDepartmentID: "other-dept", Amount: 1000},
		}, children)
		if !errors.Is(err, ErrTransferForbidden) {
			t.Fatalf("expected ErrTransferForbidden for non-child, got %v", err)
		}

		_, err = ValidateBatchAllocation("parent-1", 50000, []AllocateToChildItemInput{
			{ChildDepartmentID: "child-inactive", Amount: 1000},
		}, children)
		if !errors.Is(err, ErrTransferInvalidInput) {
			t.Fatalf("expected ErrTransferInvalidInput for inactive child, got %v", err)
		}
	})

	t.Run("rejects empty or non-positive amount", func(t *testing.T) {
		if _, err := ValidateBatchAllocation("parent-1", 50000, nil, children); !errors.Is(err, ErrTransferInvalidInput) {
			t.Fatalf("expected ErrTransferInvalidInput for empty items, got %v", err)
		}
		if _, err := ValidateBatchAllocation("parent-1", 50000, []AllocateToChildItemInput{{ChildDepartmentID: "child-1", Amount: 0}}, children); !errors.Is(err, ErrTransferInvalidInput) {
			t.Fatalf("expected ErrTransferInvalidInput for 0 amount, got %v", err)
		}
	})
}

func TestValidateRecall(t *testing.T) {
	t.Run("allows recall up to net transferred from parent", func(t *testing.T) {
		err := ValidateRecall(15000, 15000, 115000)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
	})

	t.Run("blocks recalling into child own direct allocation", func(t *testing.T) {
		// Child has 100,000 own allocation + 15,000 transferred from parent = 115,000 net.
		// Parent tries to recall 20,000 (> 15,000 transferred from parent).
		err := ValidateRecall(20000, 15000, 115000)
		if !errors.Is(err, ErrTransferInsufficientFunds) {
			t.Fatalf("expected ErrTransferInsufficientFunds, got %v", err)
		}
	})

	t.Run("blocks recalling when child net budget would go negative", func(t *testing.T) {
		err := ValidateRecall(10000, 15000, 5000)
		if !errors.Is(err, ErrTransferInsufficientFunds) {
			t.Fatalf("expected ErrTransferInsufficientFunds, got %v", err)
		}
	})
}

func TestValidateVoid(t *testing.T) {
	t.Run("rejects already voided record", func(t *testing.T) {
		err := ValidateVoid(TransferStatusVoided, TransferDirAllocate, 1000, 50000, 5000, 5000)
		if !errors.Is(err, ErrTransferConflict) {
			t.Fatalf("expected ErrTransferConflict, got %v", err)
		}
	})

	t.Run("allows voiding allocation when pair net and child net stay non-negative", func(t *testing.T) {
		err := ValidateVoid(TransferStatusActive, TransferDirAllocate, 10000, 40000, 15000, 15000)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
	})

	t.Run("blocks voiding allocation if funds were already partially recalled", func(t *testing.T) {
		// Allocated 10,000, then recalled 6,000 -> pair net = 4,000. Voiding the 10,000 would make pair net -6,000.
		err := ValidateVoid(TransferStatusActive, TransferDirAllocate, 10000, 46000, 4000, 4000)
		if !errors.Is(err, ErrTransferConflict) {
			t.Fatalf("expected ErrTransferConflict, got %v", err)
		}
	})

	t.Run("blocks voiding recall if parent already re-allocated the recalled funds", func(t *testing.T) {
		// Parent net budget is only 2,000 left; voiding a 5,000 recall would push parent net to -3,000.
		err := ValidateVoid(TransferStatusActive, TransferDirRecall, 5000, 2000, 5000, 5000)
		if !errors.Is(err, ErrTransferConflict) {
			t.Fatalf("expected ErrTransferConflict, got %v", err)
		}
	})
}

func TestComputeTransferredByDept(t *testing.T) {
	entries := []TransferLedgerEntry{
		{ParentDepartmentID: "p1", ChildDepartmentID: "c1", Direction: TransferDirAllocate, Amount: 30000, Status: TransferStatusActive},
		{ParentDepartmentID: "p1", ChildDepartmentID: "c2", Direction: TransferDirAllocate, Amount: 20000, Status: TransferStatusActive},
		{ParentDepartmentID: "p1", ChildDepartmentID: "c1", Direction: TransferDirRecall, Amount: 5000, Status: TransferStatusActive},
		{ParentDepartmentID: "p1", ChildDepartmentID: "c2", Direction: TransferDirAllocate, Amount: 9999, Status: TransferStatusVoided},
	}

	got := ComputeTransferredByDept(entries)
	if got["p1"] != -45000 {
		t.Fatalf("parent p1 transferred = %.2f, want -45000.00", got["p1"])
	}
	if got["c1"] != 25000 {
		t.Fatalf("child c1 transferred = %.2f, want 25000.00", got["c1"])
	}
	if got["c2"] != 20000 {
		t.Fatalf("child c2 transferred = %.2f, want 20000.00", got["c2"])
	}
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `Set-Location backend; go test ./internal/service -run "TestValidateBatchAllocation|TestValidateRecall|TestValidateVoid|TestComputeTransferredByDept" -v`
Expected: FAIL (undefined symbols)

- [ ] **Step 3: Implement `backend/internal/service/budget_transfer.go`**

Implement all types, sentinel errors, pure helpers (`ValidateBatchAllocation`, `ValidateRecall`, `ValidateVoid`, `ComputeTransferredByDept`), `EnsureSchema`, `UserHasChildDepartments`, `ListParentDepartments`, `GetWorkspace`, `AllocateToChildren`, `RecallFromChild`, `ListHistory`, `VoidTransfer`, and transactional `syncTransferredBudgetsTx` (with `pg_advisory_xact_lock`, budget code name resolution from `budgets`/`budget_codes`, and empty-row cleanup when both `allocated_amount == 0` and `transferred_amount == 0`).

Key SQL details to include verbatim:
- Parent list query:
  ```sql
  SELECT p.id, COALESCE(p.short_name, ''), p.full_name, COUNT(c.id)::int AS child_count
  FROM departments p
  JOIN departments c ON c.deposit_unit = p.id AND c.is_active = TRUE
  WHERE p.is_active = TRUE
  GROUP BY p.id, p.short_name, p.full_name
  ORDER BY p.full_name ASC
  ```
- Advisory lock per write transaction:
  ```sql
  SELECT pg_advisory_xact_lock(hashtext($1))
  ```
  with key `fmt.Sprintf("budget_transfer:%d:%s:%s", fyBE, parentID, budgetCode)`.
- Budget code discovery in `GetWorkspace`: union distinct `budget_code`s where the parent has a row in `budgets` for `fiscal_year IN (fyCE, fyBE)` OR has any row in `budget_transfers` for `fiscal_year = fyBE AND parent_department_id = parentID`, joining `budget_codes` for canonical `name`.
- Recompute query in `syncTransferredBudgetsTx`: query all `ACTIVE` rows in `budget_transfers` for `fiscal_year = fyBE AND budget_code = budgetCode` involving any affected department ID, compute exact net `transferred_amount` via `ComputeTransferredByDept`, update or insert into `budgets` (`fiscal_year = fyCE`, `fund_source = 'งบประมาณจัดสรรรายงวด'`), and delete synced rows that become `(allocated_amount = 0 AND transferred_amount = 0)`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `Set-Location backend; go test ./internal/service -v`
Expected: PASS

---

### Task 3: Backend HTTP Handlers, `/api/auth/me` `hasChildDepartments` & Wiring

**Files:**
- Create: `backend/internal/handlers/budget_transfers.go`
- Create: `backend/internal/handlers/budget_transfers_test.go`
- Modify: `backend/internal/handlers/auth.go:20-35,100-145,185-232`
- Modify: `backend/cmd/server/main.go:153-157`
- Modify: `backend/cmd/openapi/main.go:35-38`

**Interfaces:**
- Consumes: `service.BudgetTransferService`, `auth.UserFromContext`, `auth.Claims`
- Produces:
  - `handlers.RegisterBudgetTransferRoutes(api huma.API, pool *pgxpool.Pool)`
  - Pure helper `handlers.IsBudgetTransferCentralRole(role string) bool`
  - Pure helper `handlers.ResolveAuthorizedTransferParentID(claims *auth.Claims, requestedParentID string, userHasChildren bool) (string, error)`
  - `UserDTO.HasChildDepartments bool` (`json:"hasChildDepartments"`)

- [ ] **Step 1: Write failing handler tests in `backend/internal/handlers/budget_transfers_test.go`**

```go
package handlers

import (
	"errors"
	"net/http"
	"testing"

	"github.com/danielgtaylor/huma/v2"
	"github.com/dof/ums-backend/internal/auth"
	"github.com/dof/ums-backend/internal/service"
)

func TestResolveAuthorizedTransferParentID(t *testing.T) {
	t.Run("central role can target requested parent", func(t *testing.T) {
		claims := &auth.Claims{UserID: "u1", Role: "admin", DepartmentID: "dept-a"}
		got, err := ResolveAuthorizedTransferParentID(claims, "dept-b", false)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if got != "dept-b" {
			t.Fatalf("got %q, want dept-b", got)
		}
	})

	t.Run("parent department user is locked to own department when having children", func(t *testing.T) {
		claims := &auth.Claims{UserID: "u2", Role: "user", DepartmentID: "parent-1"}
		got, err := ResolveAuthorizedTransferParentID(claims, "", true)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if got != "parent-1" {
			t.Fatalf("got %q, want parent-1", got)
		}
	})

	t.Run("parent department user cannot target another parent", func(t *testing.T) {
		claims := &auth.Claims{UserID: "u2", Role: "user", DepartmentID: "parent-1"}
		_, err := ResolveAuthorizedTransferParentID(claims, "parent-2", true)
		if !errors.Is(err, service.ErrTransferForbidden) {
			t.Fatalf("expected ErrTransferForbidden, got %v", err)
		}
	})

	t.Run("non-parent user is rejected even for own department", func(t *testing.T) {
		claims := &auth.Claims{UserID: "u3", Role: "user", DepartmentID: "leaf-1"}
		_, err := ResolveAuthorizedTransferParentID(claims, "leaf-1", false)
		if !errors.Is(err, service.ErrTransferForbidden) {
			t.Fatalf("expected ErrTransferForbidden, got %v", err)
		}
	})
}

func TestMapTransferError(t *testing.T) {
	cases := []struct {
		err        error
		wantStatus int
	}{
		{service.ErrTransferInvalidInput, http.StatusBadRequest},
		{service.ErrTransferInsufficientFunds, http.StatusBadRequest},
		{service.ErrTransferForbidden, http.StatusForbidden},
		{service.ErrTransferNotFound, http.StatusNotFound},
		{service.ErrTransferConflict, http.StatusConflict},
		{service.ErrTransferDBUnavailable, http.StatusServiceUnavailable},
	}

	for _, tc := range cases {
		mapped := mapTransferError(tc.err)
		var statusErr huma.StatusError
		if !errors.As(mapped, &statusErr) {
			t.Fatalf("expected huma.StatusError for %v, got %T", tc.err, mapped)
		}
		if statusErr.GetStatus() != tc.wantStatus {
			t.Fatalf("status for %v = %d, want %d", tc.err, statusErr.GetStatus(), tc.wantStatus)
		}
	}
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `Set-Location backend; go test ./internal/handlers -run "TestResolveAuthorizedTransferParentID|TestMapTransferError" -v`
Expected: FAIL (undefined symbols)

- [ ] **Step 3: Implement `backend/internal/handlers/budget_transfers.go`**

Register all 6 routes under tag `"Budget Transfers"` with `Security: []map[string][]string{{"bearerAuth": {}}}`:
- `GET /api/budget-transfers/parents`
- `GET /api/budget-transfers/workspace`
- `POST /api/budget-transfers/allocate`
- `POST /api/budget-transfers/recall`
- `GET /api/budget-transfers/history`
- `POST /api/budget-transfers/{id}/void`

For non-central users, verify `svc.UserHasChildDepartments(ctx, claims.DepartmentID)` before resolving parent ID; for `POST /{id}/void`, fetch the transfer's `parent_department_id` inside `svc.VoidTransfer` and enforce caller authorization.

- [ ] **Step 4: Add `HasChildDepartments` to `backend/internal/handlers/auth.go` and wire routes in `main.go` & `openapi/main.go`**

In `backend/internal/handlers/auth.go`:
- Add `HasChildDepartments bool` (`json:"hasChildDepartments"`) to `UserDTO`.
- Add `EXISTS (SELECT 1 FROM departments c WHERE c.deposit_unit = u.department_id AND c.is_active = TRUE) AS has_child_departments` to both `/api/auth/login` and `/api/auth/me` SQL queries and scan into `hasChildDepartments`.

In `backend/cmd/server/main.go` (right after `handlers.RegisterBudgetAllocationRoutes(api, pool)`):
```go
handlers.RegisterBudgetTransferRoutes(api, pool)
```
In `backend/cmd/openapi/main.go` (right after `handlers.RegisterBudgetAllocationRoutes(api, nil)`):
```go
handlers.RegisterBudgetTransferRoutes(api, nil)
```

- [ ] **Step 5: Run backend tests and `go vet`**

Run: `Set-Location backend; go vet ./...; go test ./internal/service/... ./internal/handlers/... -v`
Expected: PASS and exit 0

---

### Task 4: Frontend Auth (`hasChildDepartments`), Permissions & Sidebar Gating

**Files:**
- Modify: `frontend/src/app/api/auth/me/route.ts:90-175`
- Modify: `frontend/src/lib/permissions.ts:160-245`
- Create: `frontend/src/lib/permissions.test.ts`
- Modify: `frontend/src/app/(dashboard)/layout.tsx:148-165`
- Modify: `frontend/src/components/app-sidebar.tsx:4-25,130-140,163-185,227-247,358-380`

**Interfaces:**
- Consumes: `GET /api/auth/me` response `user.hasChildDepartments: boolean`
- Produces:
  - `hasPageAccess(user: { role?: string; permissions?: string[] | null; hasChildDepartments?: boolean } | null | undefined, path: string): boolean`
  - Sidebar item `{ title: "โอนงบให้หน่วยลูก", url: "/budget-transfers", icon: ArrowLeftRight }`

- [ ] **Step 1: Write failing Vitest tests in `frontend/src/lib/permissions.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { hasPageAccess } from "./permissions";

describe("hasPageAccess for /budget-transfers", () => {
  it("allows admin, strategy_finance, and central_staff even without child departments", () => {
    expect(hasPageAccess({ role: "admin", permissions: ["*"], hasChildDepartments: false }, "/budget-transfers")).toBe(true);
    expect(hasPageAccess({ role: "strategy_finance", permissions: ["/budgets"], hasChildDepartments: false }, "/budget-transfers")).toBe(true);
    expect(hasPageAccess({ role: "central_staff", permissions: ["/budgets"], hasChildDepartments: false }, "/budget-transfers")).toBe(true);
  });

  it("allows department user when hasChildDepartments is true", () => {
    expect(
      hasPageAccess({ role: "user", permissions: ["/dashboard", "/bills"], hasChildDepartments: true }, "/budget-transfers"),
    ).toBe(true);
  });

  it("denies non-central user when hasChildDepartments is false even if role permissions include /budget-transfers", () => {
    expect(
      hasPageAccess(
        { role: "user", permissions: ["/dashboard", "/budget-transfers"], hasChildDepartments: false },
        "/budget-transfers",
      ),
    ).toBe(false);
    expect(
      hasPageAccess(
        { role: "regional_staff", permissions: ["/dashboard", "/budget-transfers"], hasChildDepartments: false },
        "/budget-transfers",
      ),
    ).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `Set-Location frontend; npx vitest run src/lib/permissions.test.ts`
Expected: FAIL

- [ ] **Step 3: Update `frontend/src/app/api/auth/me/route.ts`, `permissions.ts`, `layout.tsx`, and `app-sidebar.tsx`**

1. In `frontend/src/app/api/auth/me/route.ts`:
   - Add to `SELECT`:
     ```sql
     EXISTS (
       SELECT 1 FROM departments c
       WHERE c.deposit_unit = u.department_id AND c.is_active = TRUE
     ) AS has_child_departments,
     ```
   - Add `hasChildDepartments: Boolean(u.has_child_departments),` to returned `user` JSON.
2. In `frontend/src/lib/permissions.ts`:
   - Add `/budget-transfers` item right after `/budgets` in `PERMISSION_GROUPS`:
     ```ts
     {
       id: "/budget-transfers",
       title: "โอนงบให้หน่วยลูก",
       description: "โอนแบ่งงบประมาณและดึงงบคืนระหว่างหน่วยงานแม่กับหน่วยงานลูก (หน่วยฝากเบิก)",
     },
     ```
   - Update `hasPageAccess` signature to include `hasChildDepartments?: boolean`.
   - Right after checking `if (!user) return false;` and `if (user.role === "admin" || user.permissions?.includes("*")) return true;`, add:
     ```ts
     if (path === "/budget-transfers") {
       if (["strategy_finance", "central_staff"].includes(user.role || "")) {
         return true;
       }
       return Boolean(user.hasChildDepartments);
     }
     ```
3. In `frontend/src/app/(dashboard)/layout.tsx`:
   - Add `hasChildDepartments: Boolean((user as any).hasChildDepartments),` to `userProp`.
4. In `frontend/src/components/app-sidebar.tsx`:
   - Import `ArrowLeftRight` from `lucide-react`.
   - Add nav item right after `/budgets`:
     ```ts
     {
       title: "โอนงบให้หน่วยลูก",
       url: "/budget-transfers",
       icon: ArrowLeftRight,
     },
     ```
   - Add `hasChildDepartments?: boolean;` to `AppSidebarProps["user"]` and populate `hasChildDepartments: Boolean((apiUser as any)?.hasChildDepartments ?? initialUser?.hasChildDepartments)`.
   - In the `navMain.map` fallback branch (`else` when `!hasDynamicPerms && user?.role !== "admin"`), ensure `if (item.url === "/budget-transfers" && !hasPageAccess(user, "/budget-transfers")) return null;`.

- [ ] **Step 4: Run Vitest & TypeScript check**

Run: `Set-Location frontend; npx vitest run src/lib/permissions.test.ts; npx tsc --noEmit`
Expected: PASS and exit 0

---

### Task 5: Frontend Typed API Hooks (`budget-transfer-hooks.ts`)

**Files:**
- Create: `frontend/src/lib/api/budget-transfer-hooks.ts`

**Interfaces:**
- Consumes: `customInstance` from `./custom-instance`, backend routes `/api/budget-transfers/*`
- Produces:
  - Types: `TransferDirection`, `TransferStatus`, `TransferParentDepartment`, `TransferParentsResult`, `TransferBudgetCodeSummary`, `TransferChildRow`, `TransferWorkspaceResult`, `TransferRecordDTO`, `TransferHistoryResult`, `BatchAllocatePayload`, `RecallFromChildPayload`, `VoidTransferPayload`
  - Helpers: `parseTransferAmountInput(raw: string): number`, `extractTransferErrorMessage(err: unknown): string`
  - Hooks: `useTransferParents`, `useTransferWorkspace`, `useTransferHistory`, `useAllocateToChildren`, `useRecallFromChild`, `useVoidTransfer`

- [ ] **Step 1: Create `frontend/src/lib/api/budget-transfer-hooks.ts`**

Implement typed query keys (`["budget-transfers", "parents"]`, `["budget-transfers", "workspace", ...]`, `["budget-transfers", "history", ...]`), all 6 hooks using `customInstance`, and mutation `onSuccess` invalidation of:
- `["budget-transfers"]`
- `["/api/budgets"]`
- `["/api/reports/budget"]`

Include `parseTransferAmountInput(raw: string): number` (strips spaces and `,`, parses finite positive float rounded to 2 decimals, returns `NaN` if non-empty invalid text or `<= 0`, returns `0` if blank) and `extractTransferErrorMessage(err: unknown): string`.

- [ ] **Step 2: Run TypeScript check**

Run: `Set-Location frontend; npx tsc --noEmit`
Expected: Exit 0

---

### Task 6: Frontend Transfer Components & Unit Tests

**Files:**
- Create: `frontend/src/app/(dashboard)/budget-transfers/child-distribution-table.tsx`
- Create: `frontend/src/app/(dashboard)/budget-transfers/child-distribution-table.test.tsx`
- Create: `frontend/src/app/(dashboard)/budget-transfers/recall-budget-dialog.tsx`
- Create: `frontend/src/app/(dashboard)/budget-transfers/transfer-history-table.tsx`
- Create: `frontend/src/app/(dashboard)/budget-transfers/void-transfer-dialog.tsx`

**Interfaces:**
- Consumes: DTOs and hooks from `@/lib/api/budget-transfer-hooks`, UI primitives from `@/components/ui/*`, `exportToExcel` from `@/lib/excel-export`
- Produces:
  - `ChildDistributionTable({ fiscalYear, parentDepartmentId, budgetCode, budgetCodeName, parentNetBudget, childrenRows, isSubmitting, onSubmitBatch, onOpenRecall })`
  - `RecallBudgetDialog({ open, onOpenChange, fiscalYear, parentDepartmentId, budgetCode, budgetCodeName, child })`
  - `TransferHistoryTable({ fiscalYear, parentDepartmentId, budgetCode, onOpenVoid })`
  - `VoidTransferDialog({ open, onOpenChange, transfer })`

- [ ] **Step 1: Run `modern-web-guidance` searches for data table and confirmation modal patterns**

Run:
- `npx.cmd -y modern-web-guidance@latest search "responsive data table"`
- `npx.cmd -y modern-web-guidance@latest search "confirmation modal dialog"`
Retrieve matching guide(s) and apply applicable accessibility/semantic patterns (e.g., proper `scope="col"`, tabular numerals `tabular-nums`, keyboard-accessible dialogs, `aria-live="polite"` on live balance summary, `<div role="search">` for jsdom-safe search wrapper).

- [ ] **Step 2: Write failing Vitest test in `frontend/src/app/(dashboard)/budget-transfers/child-distribution-table.test.tsx`**

```tsx
import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ChildDistributionTable } from "./child-distribution-table";
import type { TransferChildRow } from "@/lib/api/budget-transfer-hooks";

const mockChildren: TransferChildRow[] = [
  {
    id: "child-1",
    shortName: "ด่านภูเก็ต",
    fullName: "ด่านตรวจประมงภูเก็ต",
    province: "ภูเก็ต",
    isActive: true,
    allocatedAmount: 0,
    transferredFromParent: 15000,
    otherTransferredAmount: 0,
    netAmount: 15000,
  },
  {
    id: "child-2",
    shortName: "วิทยุร้อยเอ็ด",
    fullName: "สถานีวิทยุกระจายเสียงกรมประมงจังหวัดร้อยเอ็ด",
    province: "ร้อยเอ็ด",
    isActive: true,
    allocatedAmount: 5000,
    transferredFromParent: 0,
    otherTransferredAmount: 0,
    netAmount: 5000,
  },
];

describe("ChildDistributionTable", () => {
  it("calculates live batch total and parent remaining balance, and blocks over-budget submission", () => {
    const onSubmitBatch = vi.fn();
    const onOpenRecall = vi.fn();

    render(
      <ChildDistributionTable
        fiscalYear={2570}
        parentDepartmentId="parent-1"
        budgetCode="07005302001002000000"
        budgetCodeName="งบดำเนินงาน"
        parentNetBudget={50000}
        childrenRows={mockChildren}
        isSubmitting={false}
        onSubmitBatch={onSubmitBatch}
        onOpenRecall={onOpenRecall}
      />,
    );

    const submitBtn = screen.getByRole("button", { name: /ยืนยันแบ่งโอนงบประมาณ/i });
    expect(submitBtn).toBeDisabled();

    // Recall button only enabled for child-1 (transferredFromParent > 0)
    const recallButtons = screen.getAllByRole("button", { name: /ดึงคืน/i });
    expect(recallButtons[0]).toBeEnabled();
    expect(recallButtons[1]).toBeDisabled();

    // Enter amounts within budget (20,000 + 10,000 = 30,000 <= 50,000)
    const inputs = screen.getAllByPlaceholderText("0.00");
    fireEvent.change(inputs[0], { target: { value: "20000" } });
    fireEvent.change(inputs[1], { target: { value: "10000" } });

    expect(screen.getByText(/30,000\.00/)).toBeInTheDocument();
    expect(submitBtn).toBeEnabled();

    // Enter amount exceeding parent net budget (45,000 + 10,000 = 55,000 > 50,000)
    fireEvent.change(inputs[0], { target: { value: "45000" } });
    expect(screen.getByText(/ยอดโอนรวมเกินงบสุทธิคงเหลือของหน่วยแม่/i)).toBeInTheDocument();
    expect(submitBtn).toBeDisabled();
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `Set-Location frontend; npx vitest run "src/app/(dashboard)/budget-transfers/child-distribution-table.test.tsx"`
Expected: FAIL (module not found)

- [ ] **Step 4: Implement all 4 components**

1. `child-distribution-table.tsx`:
   - Search filter (`<div role="search">`), responsive table with `tabular-nums`, inline numeric input per child, live preview of child's new net budget (`netAmount + inputAmount`), recall button disabled unless `child.transferredFromParent > 0`.
   - Footer summary bar (`aria-live="polite"`) displaying total batch transfer, projected parent remaining balance, red warning when exceeding `parentNetBudget` or invalid number, optional note input, clear button, and confirmation `Dialog` summarizing all non-zero rows before calling `onSubmitBatch`.
2. `recall-budget-dialog.tsx`:
   - Uses `useRecallFromChild()`. Displays child name, budget code, max recallable amount (`child.transferredFromParent`), "ดึงคืนทั้งหมด" quick-fill button, amount input with inline validation (`> 0` and `<= max`), note textarea, submit with toast feedback.
3. `transfer-history-table.tsx`:
   - Uses `useTransferHistory(...)`. Status filter (`ALL` / `ACTIVE` / `VOIDED`), direction filter (`ALL` / `ALLOCATE_TO_CHILD` / `RECALL_FROM_CHILD`), search input, `ExportExcelButton` using `exportToExcel`, badges for direction & status, void metadata (`voidedByName`, `voidedAt`, `voidReason`), and "ยกเลิกรายการ" button for `ACTIVE` rows.
4. `void-transfer-dialog.tsx`:
   - Uses `useVoidTransfer()`. Displays transfer summary (direction, child, amount, date), reason textarea, warning notice that balances will be recalculated, and surfaces clear 409 conflict messages from backend if voiding is disallowed.

- [ ] **Step 5: Run Vitest tests**

Run: `Set-Location frontend; npx vitest run "src/app/(dashboard)/budget-transfers/child-distribution-table.test.tsx"`
Expected: PASS

---

### Task 7: Standalone Page (`/budget-transfers/page.tsx`) & Full Verification

**Files:**
- Create: `frontend/src/app/(dashboard)/budget-transfers/page.tsx`

**Interfaces:**
- Consumes: `useGetCurrentUser`, `useTransferParents`, `useTransferWorkspace`, `useAllocateToChildren`, `getCurrentThaiFiscalYearBE`, `ChildDistributionTable`, `RecallBudgetDialog`, `TransferHistoryTable`, `VoidTransferDialog`

- [ ] **Step 1: Implement `frontend/src/app/(dashboard)/budget-transfers/page.tsx`**

Implement the complete standalone page:
- Header (`ArrowLeftRight` icon + **"โอนงบให้หน่วยลูก"** + subtitle).
- Context Bar:
  - Fiscal Year Select (BE, default `getCurrentThaiFiscalYearBE()`, dynamic range `[currentFY+1 ... currentFY-4]`).
  - Parent Department selector: dropdown for `canSelectAnyParent` showing `shortName · fullName (N หน่วยลูก)`, or locked badge for non-central parent staff.
  - Budget Code selector: dropdown of `workspace.budgetCodes` showing code + name + net remaining balance.
- Empty / Loading / No-Budget States:
  - If `parents.length === 0`, show clear empty state explaining no parent departments currently have active child units (`deposit_unit`).
  - If parent has no budget codes in the selected fiscal year, show empty state linking to `/budgets` to import budget allocations first.
- 4 KPI Cards (`tabular-nums`):
  1. งบจัดสรรของหน่วยแม่ (`allocatedAmount`)
  2. โอนเปลี่ยนแปลงสุทธิ (`transferredAmount`)
  3. งบสุทธิคงเหลือของหน่วยแม่ (`netAmount`)
  4. หน่วยลูกในสังกัด (`children.length หน่วยงาน`)
- 2 Tabs (`Tabs` matching `/budgets`):
  - `distribute`: `ChildDistributionTable` (controlled reset key after successful batch allocation)
  - `history`: `TransferHistoryTable`
- Controlled `RecallBudgetDialog` and `VoidTransferDialog` mounted at page level.

- [ ] **Step 2: Run full automated verification suite**

Run Backend checks:
`Set-Location backend; go vet ./...; go test ./...`
Expected: Exit 0, all Go tests pass.

Run Frontend checks:
`Set-Location frontend; npx tsc --noEmit; npx vitest run src/lib/permissions.test.ts "src/app/(dashboard)/budget-transfers/child-distribution-table.test.tsx" "src/app/(dashboard)/budgets/budget-allocation-tab.test.tsx" src/lib/budget-excel-parser.test.ts "src/app/(dashboard)/departments/departments-table.test.tsx"`
Expected: Exit 0, all TypeScript checks & Vitest tests pass.

- [ ] **Step 3: Start Dev Servers & Run Live Database Verification**

1. Start Go Backend (`http://localhost:8080`) and Next.js Frontend (`http://localhost:3000`) as background daemons.
2. Verify schema migration (`budget_transfers` created automatically via `EnsureSchema`).
3. Verify live end-to-end behavior via authenticated API or UI check (without leaving test junk in the DB — clean up any test transfers afterwards).
