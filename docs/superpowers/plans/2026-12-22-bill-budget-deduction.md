# Bill Budget Deduction & Net Remaining Balance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enforce net remaining budget checking and deduction whenever a utility bill is paid using fund source `"งบประมาณ"`, display live net remaining budget balances on bill create/edit forms and `/budgets`, and align `/dashboard` and `/budget-transfers` to the same single-source-of-truth balance calculation.

**Architecture:** Introduce a shared Go `BudgetBalanceService` implementing a Derived Ledger (`remaining = allocated + transferred - spent_from_budget_fund`) at `(department_id, fiscal_year_be, budget_code)` granularity with integer satang precision and `pg_advisory_xact_lock` concurrency safety. Expose `GET /api/budgets/balances` and enrich `GET /api/budgets`, enforce atomic sufficiency checks inside `POST /api/bills` and `PUT /api/bills/{id}` (excluding the edited bill's prior usage), and surface real-time balance banners, per-code warnings, quick-fill helpers, and submit guards on the frontend bill forms.

**Tech Stack:** Go (Huma v2, pgx/v5), PostgreSQL, Next.js App Router (React 19, TypeScript, TanStack Query, Vitest, Testing Library, Tailwind CSS).

**Spec:** `docs/superpowers/specs/2026-12-21-bill-budget-deduction-design.md`

## Global Constraints

- Deduct and enforce remaining budget **ONLY** when `payment_status = 'PAID'` AND `fund_source = 'งบประมาณ'` (never for `เงินทุนหมุนเวียน`, `เงินนอกงบประมาณอื่นๆ`, `เงินสมทบ`, or `PENDING` bills).
- Granularity is `(department_id, fiscal_year_be, budget_code)` using the bill's owning `department_id` (including deposit units `หน่วยฝากเบิก`).
- Thai fiscal year BE is derived from `(billing_year, billing_month)`: Oct–Dec belongs to next fiscal year (`ceYear + 544`), Jan–Sep belongs to `ceYear + 543`.
- All money comparisons use exact satang (`int64(math.Round(v * 100))` / `Math.round(v * 100)`).
- Shell is Windows PowerShell 5.1 (`;` instead of `&&`).
- Do **not** run `git commit` or `git push` unless explicitly requested by the user.

---

### Task 1: DB Index Migration & `BudgetBalanceService` Core (TDD)

**Files:**
- Create: `backend/db/migrations/00027_add_bill_budget_balance_index.sql`
- Modify: `backend/db/schema.sql`
- Create: `backend/internal/service/budget_balance.go`
- Test: `backend/internal/service/budget_balance_test.go`

**Interfaces:**
- Consumes: `NormalizeFiscalYearBE` and `roundMoney` in package `service` (`backend/internal/service/budget_transfer.go`), `pgxpool.Pool`, `pgx.Tx`.
- Produces (package `service`):
  - `const BudgetFundSource = "งบประมาณ"`
  - `var ErrInsufficientBudget`
  - `type BudgetCodeBalanceDTO struct { BudgetCode, BudgetCodeName string; AllocatedAmount, TransferredAmount, NetAmount, SpentAmount, RemainingAmount float64 }`
  - `type DepartmentBudgetBalancesDTO struct { DepartmentID string; FiscalYearBE int; TotalAllocated, TotalTransferred, TotalNetBudget, TotalSpent, TotalRemaining float64; Items []BudgetCodeBalanceDTO }`
  - `func FiscalYearBEFromBillingPeriod(billingYear int, billingMonth int) int`
  - `func FiscalYearBillingRange(fyBE int) (int, int)`
  - `func ValidateBudgetSufficiency(budgetCode string, fyBE int, requested float64, balance BudgetCodeBalanceDTO) error`
  - `type BudgetBalanceService` with `NewBudgetBalanceService(pool *pgxpool.Pool) *BudgetBalanceService`
  - `func AcquireBudgetLockTx(ctx context.Context, tx pgx.Tx, departmentID string, fyBE int, budgetCode string) error`
  - `func GetDeptCodeSpentTx(ctx context.Context, tx pgx.Tx, departmentID string, fyBE int, budgetCode string, excludeBillID string) (float64, error)`
  - `func (s *BudgetBalanceService) GetCodeBalanceTx(ctx context.Context, tx pgx.Tx, departmentID string, fyBE int, budgetCode string, excludeBillID string) (*BudgetCodeBalanceDTO, error)`
  - `func (s *BudgetBalanceService) GetDepartmentBalances(ctx context.Context, departmentID string, fiscalYear int, excludeBillID string) (*DepartmentBudgetBalancesDTO, error)`
  - `func (s *BudgetBalanceService) GetSpentByDepartmentAndCode(ctx context.Context, fiscalYear int, departmentID string) (map[string]float64, error)`

- [ ] **Step 1: Create migration `00027_add_bill_budget_balance_index.sql` and mirror in `backend/db/schema.sql`**

```sql
CREATE INDEX IF NOT EXISTS utility_bills_dept_status_period_idx
    ON utility_bills (department_id, payment_status, billing_year, billing_month);
```

- [ ] **Step 2: Write failing unit tests in `backend/internal/service/budget_balance_test.go`**

```go
package service

import (
	"errors"
	"strings"
	"testing"
)

func TestFiscalYearBEFromBillingPeriod(t *testing.T) {
	cases := []struct {
		year  int
		month int
		want  int
	}{
		{2026, 9, 2569},
		{2026, 10, 2570},
		{2026, 12, 2570},
		{2027, 1, 2570},
		{2569, 10, 2570},
		{2570, 3, 2570},
	}
	for _, tc := range cases {
		got := FiscalYearBEFromBillingPeriod(tc.year, tc.month)
		if got != tc.want {
			t.Errorf("FiscalYearBEFromBillingPeriod(%d, %d) = %d, want %d", tc.year, tc.month, got, tc.want)
		}
	}
}

func TestFiscalYearBillingRange(t *testing.T) {
	start, end := FiscalYearBillingRange(2570)
	// FY 2570 BE = 2027 CE -> Oct 2026 (2026*12+10=24322) to Sep 2027 (2027*12+9=24333)
	if start != 2026*12+10 || end != 2027*12+9 {
		t.Fatalf("got (%d, %d), want (%d, %d)", start, end, 2026*12+10, 2027*12+9)
	}
}

func TestValidateBudgetSufficiency(t *testing.T) {
	bal := BudgetCodeBalanceDTO{
		BudgetCode:      "07005302001002000000",
		AllocatedAmount: 10000,
		NetAmount:       10000,
		SpentAmount:     6000,
		RemainingAmount: 4000,
	}

	if err := ValidateBudgetSufficiency(bal.BudgetCode, 2570, 4000.00, bal); err != nil {
		t.Fatalf("expected exact remaining match to pass, got %v", err)
	}

	err := ValidateBudgetSufficiency(bal.BudgetCode, 2570, 4000.01, bal)
	if !errors.Is(err, ErrInsufficientBudget) {
		t.Fatalf("expected ErrInsufficientBudget for 0.01 over, got %v", err)
	}
	if !strings.Contains(err.Error(), "07005302001002000000") || !strings.Contains(err.Error(), "2570") {
		t.Fatalf("expected code and fiscal year in error message, got %q", err.Error())
	}

	noBudget := BudgetCodeBalanceDTO{BudgetCode: "07005302001002000000"}
	err = ValidateBudgetSufficiency(noBudget.BudgetCode, 2570, 100, noBudget)
	if !errors.Is(err, ErrInsufficientBudget) {
		t.Fatalf("expected ErrInsufficientBudget when netAmount is 0, got %v", err)
	}
}
```

- [ ] **Step 3: Run test to verify it fails**

Run: `Set-Location backend; go test ./internal/service -run "TestFiscalYear|TestValidateBudgetSufficiency"`
Expected: FAIL (undefined functions/types).

- [ ] **Step 4: Implement `backend/internal/service/budget_balance.go`**

Implement all exported constants, DTOs, pure satang-exact validation functions, `AcquireBudgetLockTx`, `GetDeptCodeSpentTx`, `GetCodeBalanceTx`, `GetDepartmentBalances`, and `GetSpentByDepartmentAndCode` using the exact derived-ledger SQL from the Spec (filtering `utility_bill_disbursements` by `TRIM(d.fund_source) = 'งบประมาณ'` and legacy fallback by `fund_source IS NULL OR TRIM(fund_source) = '' OR TRIM(fund_source) = 'งบประมาณ'`, only `payment_status = 'PAID'`, and `b.id <> $excludeBillID`).

- [ ] **Step 5: Run tests to verify PASS**

Run: `Set-Location backend; go vet ./internal/service/...; go test -count=1 ./internal/service/...`
Expected: PASS.

---

### Task 2: Backend Endpoints, Bill Transaction Enforcement, Dashboard & Transfer Alignment

**Files:**
- Modify: `backend/internal/handlers/budgets.go`
- Modify: `backend/internal/handlers/bills.go`
- Modify: `backend/internal/handlers/dashboard.go`
- Modify: `backend/internal/service/budget_transfer.go`
- Test: `backend/internal/handlers/bill_disbursements_test.go` and `backend/internal/service/budget_transfer_test.go`

**Interfaces:**
- Consumes: `service.BudgetBalanceService`, `service.FiscalYearBEFromBillingPeriod`, `service.ValidateBudgetSufficiency`, `service.AcquireBudgetLockTx`, `service.GetDeptCodeSpentTx`, `service.ErrInsufficientBudget`, `service.BudgetFundSource`.
- Produces:
  - HTTP `GET /api/budgets/balances?departmentId=&fiscalYear=&excludeBillId=` → `service.DepartmentBudgetBalancesDTO`
  - Extended `BudgetDTO` on `GET /api/budgets` adding `SpentAmount`, `NetAmount`, `RemainingAmount` (`float64`)
  - Transactional budget enforcement in `POST /api/bills` (`excludeBillID=""`) and `PUT /api/bills/{id}` (`excludeBillID=input.ID`) returning HTTP `400 Bad Request` on `ErrInsufficientBudget`
  - `dashboard.go` counting only `"งบประมาณ"` paid spending for budget consumption
  - `budget_transfer.go` checking `remaining = net - spent` (acquiring `AcquireBudgetLockTx` in sorted department order) on `AllocateToChildren`, `RecallFromChild`, and `VoidTransfer`, and adding `SpentAmount`/`RemainingAmount` to workspace DTOs.

- [ ] **Step 1: Add `GET /api/budgets/balances` and enrich `GET /api/budgets` in `backend/internal/handlers/budgets.go`**

In `BudgetDTO`, add:
```go
SpentAmount     float64 `json:"spentAmount"`
NetAmount       float64 `json:"netAmount"`
RemainingAmount float64 `json:"remainingAmount"`
```
In `listBudgets`, when `input.FiscalYear > 0`, fetch spent map via `balanceSvc.GetSpentByDepartmentAndCode(ctx, input.FiscalYear, input.DepartmentID)` (or per distinct fiscal year present in rows when `FiscalYear == 0`), populate `NetAmount = round(Allocated + Transferred)`, `SpentAmount`, and `RemainingAmount = round(Net - Spent)`.
Register `GET /api/budgets/balances` (`OperationID: "getDepartmentBudgetBalances"`) requiring non-empty `departmentId` and calling `balanceSvc.GetDepartmentBalances(ctx, input.DepartmentID, input.FiscalYear, input.ExcludeBillID)`.

- [ ] **Step 2: Enforce transactional budget lock & sufficiency in `backend/internal/handlers/bills.go`**

Create a helper `enforceBudgetSufficiencyTx(ctx, tx, balanceSvc, departmentID, billingYear, billingMonth, paymentStatus, disbursements, excludeBillID) error`:
- Return `nil` if `strings.ToUpper(strings.TrimSpace(paymentStatus)) != "PAID"`.
- Compute `fyBE := service.FiscalYearBEFromBillingPeriod(billingYear, billingMonth)`.
- Find disbursements where `strings.TrimSpace(d.FundSource) == service.BudgetFundSource`.
- For each matching item:
  1. `budgetCode := strings.TrimSpace(*d.BudgetCode)`
  2. Call `service.AcquireBudgetLockTx(ctx, tx, departmentID, fyBE, budgetCode)`.
  3. Call `bal, err := balanceSvc.GetCodeBalanceTx(ctx, tx, departmentID, fyBE, budgetCode, excludeBillID)`.
  4. Call `service.ValidateBudgetSufficiency(budgetCode, fyBE, d.PaidAmount, *bal)`.
- Invoke inside `createBill` transaction (with `excludeBillID = ""`) right before `INSERT INTO utility_bills`, and inside `updateBill` transaction (with `excludeBillID = input.ID`) right before `UPDATE utility_bills`. If `errors.Is(err, service.ErrInsufficientBudget)`, return `huma.Error400BadRequest(err.Error())`.

- [ ] **Step 3: Align `backend/internal/handlers/dashboard.go` to count only `"งบประมาณ"` for budget spending**

Update `fyPaid` and `spentByCode` queries in `RegisterDashboardRoutes` (lines 678–722) so:
- `split_spent` filters `AND TRIM(d.fund_source) = 'งบประมาณ'` and `AND b.payment_status = 'PAID'`.
- `legacy_spent` filters `AND b.payment_status = 'PAID'` and `(b.fund_source IS NULL OR TRIM(b.fund_source) = '' OR TRIM(b.fund_source) = 'งบประมาณ')`.
- `fyPaid` uses the same split + legacy `"งบประมาณ"` CTE sum so overall `RemainingAmount` on `/dashboard` matches `GET /api/budgets/balances` identically.

- [ ] **Step 4: Align `backend/internal/service/budget_transfer.go` to respect bill spending**

- Add `SpentAmount float64` and `RemainingAmount float64` to `TransferBudgetCodeSummary` and `TransferChildRow`.
- In `GetWorkspace`, load `"งบประมาณ"` spent amounts for parent (all codes in `fyBE`) and children (for `selectedCode`) and populate `SpentAmount` / `RemainingAmount`.
- In `AllocateToChildren`: acquire `AcquireBudgetLockTx(ctx, tx, parentID, fyBE, budgetCode)`, subtract `parentSpent` from `parentNet` to get `parentRemaining`, and pass `parentRemaining` into `ValidateBatchAllocation`.
- In `RecallFromChild` & `VoidTransfer`: acquire `AcquireBudgetLockTx` in sorted `(parentID, childID)` order, subtract `parentSpent` / `childSpent` from `parentNet` / `childNet` to compute `parentRemaining` / `childRemaining`, and pass those into `ValidateRecall` / `ValidateVoid`.

- [ ] **Step 5: Run all Go vet and uncached tests**

Run: `Set-Location backend; go vet ./...; go test -count=1 ./...`
Expected: PASS across all packages.

---

### Task 3: Frontend Budget Balance Hook & `BillDisbursementSection` Indicator (TDD)

**Files:**
- Create: `frontend/src/lib/api/budget-balance-hooks.ts`
- Modify: `frontend/src/components/bills/bill-disbursement-utils.ts`
- Modify: `frontend/src/components/bills/bill-disbursement-section.tsx`
- Test: `frontend/src/components/bills/bill-disbursement-section.test.tsx`

**Interfaces:**
- Consumes: `customInstance` from `@/lib/api/custom-instance`, `GET /api/budgets/balances`.
- Produces:
  - `frontend/src/lib/api/budget-balance-hooks.ts`:
    - `export interface BudgetCodeBalanceDTO { budgetCode: string; budgetCodeName: string; allocatedAmount: number; transferredAmount: number; netAmount: number; spentAmount: number; remainingAmount: number }`
    - `export interface DepartmentBudgetBalancesDTO { departmentId: string; fiscalYearBE: number; totalAllocated: number; totalTransferred: number; totalNetBudget: number; totalSpent: number; totalRemaining: number; items: BudgetCodeBalanceDTO[] }`
    - `export function useDepartmentBudgetBalances(params: { departmentId?: string; fiscalYear?: number; excludeBillId?: string })`
  - `frontend/src/components/bills/bill-disbursement-utils.ts`:
    - `export interface BudgetBalanceCheckResult { hasBudgetData: boolean; budgetCode: string; netAmount: number; spentAmount: number; remainingAmount: number; requestedAmount: number; projectedRemaining: number; shortfall: number; isInsufficient: boolean; hasNoAllocation: boolean }`
    - `export function evaluateBudgetSufficiency(params: { selectedFunds: DisbursementFundSource[]; budgetDraft?: DisbursementDraft; balances?: DepartmentBudgetBalancesDTO | null }): BudgetBalanceCheckResult | null`
  - `BillDisbursementSectionProps` gains optional props:
    - `budgetBalances?: DepartmentBudgetBalancesDTO | null`
    - `isLoadingBudgetBalances?: boolean`
    - `isEditMode?: boolean`

- [ ] **Step 1: Write failing unit tests in `frontend/src/components/bills/bill-disbursement-section.test.tsx`**

Add tests covering:
1. When `"งบประมาณ"` is selected and a `budgetCode` is chosen, displays `งบสุทธิคงเหลือ` and live projected remaining (`หลังหักบิลนี้จะคงเหลือ`) inside the `"งบประมาณ"` card ONLY (not inside `เงินทุนหมุนเวียน`).
2. When `"งบประมาณ"` `paidAmount` exceeds `remainingAmount`, displays `"งบสุทธิคงเหลือไม่เพียงพอ"` alert + quick-fill button `"ใช้ยอดตามงบคงเหลือ"` which fills `remainingAmount.toFixed(2)`.
3. When `"งบประมาณ"` is NOT selected (e.g., only `เงินทุนหมุนเวียน` is selected), no budget balance warning is displayed even when amount exceeds `budgets` remaining.

- [ ] **Step 2: Run test to verify it fails**

Run: `Set-Location frontend; npx vitest run src/components/bills/bill-disbursement-section.test.tsx`
Expected: FAIL (missing props / budget balance UI).

- [ ] **Step 3: Create `frontend/src/lib/api/budget-balance-hooks.ts`, add `evaluateBudgetSufficiency` in `bill-disbursement-utils.ts`, and update `bill-disbursement-section.tsx`**

- In `bill-disbursement-section.tsx`, inside the card loop, when `fund === "งบประมาณ"`:
  - Show a dedicated budget status panel right under the `budgetCode`/`paidAmount` fields:
    - Loading state: subtle spinner/text `"กำลังตรวจสอบงบสุทธิคงเหลือ..."`.
    - No `budgetCode` chosen yet: `"กรุณาเลือกรหัสงบประมาณเพื่อตรวจสอบงบสุทธิคงเหลือ"`.
    - `budgetCode` chosen:
      - Show `งบสุทธิคงเหลือ (รหัส <code>): ฿...` (and `งบสุทธิ ฿... · ใช้ไปแล้ว ฿...`).
      - If `isInsufficient`: destructive alert showing shortfall + guidance to split excess into another fund source + quick-fill button `ใช้ยอดตามงบคงเหลือ (฿...)` when `remainingAmount > 0`.
      - Else if `requestedAmount > 0`: emerald strip showing `หลังหักบิลนี้จะคงเหลือ ฿...`.

- [ ] **Step 4: Run Vitest + TypeScript check to verify PASS**

Run: `Set-Location frontend; npx vitest run src/components/bills/bill-disbursement-section.test.tsx; if ($LASTEXITCODE -eq 0) { npx tsc --noEmit }`
Expected: PASS.

---

### Task 4: Integrate Remaining Budget Strip, Submit Guard & Error Mapping in Create/Edit Bill Forms & Server Actions (TDD)

**Files:**
- Modify: `frontend/src/components/bills/create-bill-form.tsx`
- Modify: `frontend/src/components/bills/edit-bill-form.tsx`
- Modify: `frontend/src/server/actions/bills.ts`
- Test: `frontend/src/components/bills/create-bill-form.test.tsx`

**Interfaces:**
- Consumes: `useDepartmentBudgetBalances`, `evaluateBudgetSufficiency`, `BillDisbursementSection` (`budgetBalances`, `isLoadingBudgetBalances`, `isEditMode`).
- Produces:
  - Department Remaining Budget Strip at the top of Section 4 (`การเบิกจ่ายค่าสาธารณูปโภค`) in both `CreateBillForm` and `EditBillForm`.
  - `hasInsufficientBudget` guard disabling submit button and blocking `handleFormSubmit` with a toast when `"งบประมาณ"` exceeds remaining balance.
  - Server Action error mapping in `createBill` and `updateBill` (`frontend/src/server/actions/bills.ts`) mapping backend insufficient-budget messages onto `disbursements.<budgetIdx>.paidAmount`.
  - Query cache invalidation for `/api/budgets/balances`, `/api/budgets`, and `/api/dashboard/summary` on bill create/update success.

- [ ] **Step 1: Add failing test in `frontend/src/components/bills/create-bill-form.test.tsx`**

Mock `@/lib/api/budget-balance-hooks` with a configurable `mockBudgetBalances` object. Add a test that:
1. Renders `CreateBillForm` with `mockBudgetBalances` showing `งบสุทธิคงเหลือ` (`฿3,000.00` for code `BG-2026-001`).
2. Verifies the department remaining budget summary strip is visible in Section 4 even before selecting `"เบิกจ่ายแล้ว"`.
3. Switches to `"ได้รับใบแจ้งหนี้แล้ว"` + `"เบิกจ่ายแล้ว"`, enters `BG-2026-001` and `5000` in `"งบประมาณ"`, verifies submit button becomes disabled with `"ไม่อนุญาตให้บันทึก (งบสุทธิคงเหลือไม่เพียงพอ)"`.
4. Reduces `"งบประมาณ"` to `3000` (and puts `2000` in `เงินทุนหมุนเวียน`) -> verifies submit button re-enables!

- [ ] **Step 2: Run test to verify it fails**

Run: `Set-Location frontend; npx vitest run src/components/bills/create-bill-form.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Update `create-bill-form.tsx`, `edit-bill-form.tsx`, and `frontend/src/server/actions/bills.ts`**

- Add a compact shared `<DepartmentBudgetBalanceStrip />` (inline or in `bill-disbursement-section.tsx` so both `CreateBillForm` and `EditBillForm` reuse it cleanly without duplication!).
- Call `useDepartmentBudgetBalances({ departmentId: selectedDept, fiscalYear: currentFiscalYear })` in `CreateBillForm` and `{ departmentId: selectedDept, fiscalYear: currentFiscalYear, excludeBillId: initialData?.id }` in `EditBillForm`.
- Compute `budgetCheck = paymentStatus === "PAID" ? evaluateBudgetSufficiency({ selectedFunds, budgetDraft: draftsByFund["งบประมาณ"], balances: budgetBalances }) : null` and `hasInsufficientBudget = Boolean(budgetCheck?.isInsufficient)`.
- Disable submit button and block `handleFormSubmit` when `hasInsufficientBudget` is true.
- On `state?.success`, invalidate queries matching `/api/bills`, `/api/budgets`, and `/api/dashboard`.
- In `frontend/src/server/actions/bills.ts`, when Go returns `!res.ok` and `errMsg.includes("งบประมาณสุทธิคงเหลือไม่เพียงพอ")`, locate the index of `"งบประมาณ"` in `disbursementsPayload` and return `{ success: false, error: { [\`disbursements.${idx}.paidAmount\`]: [errMsg] } }` so the red speech bubble highlights the exact field.

- [ ] **Step 4: Run Vitest + TypeScript check to verify PASS**

Run: `Set-Location frontend; npx vitest run src/components/bills/bill-disbursement-section.test.tsx src/components/bills/create-bill-form.test.tsx; if ($LASTEXITCODE -eq 0) { npx tsc --noEmit }`
Expected: PASS.

---

### Task 5: Update `/budgets` Overview Page with Spent & Net Remaining Columns

**Files:**
- Modify: `frontend/src/app/(dashboard)/budgets/page.tsx`

**Interfaces:**
- Consumes: `spentAmount`, `netAmount`, `remainingAmount` from `GET /api/budgets` (with safe fallback `(b.allocatedAmount || 0) + (b.transferredAmount || 0) - (b.spentAmount || 0)`).
- Produces: 3rd summary KPI card `"งบสุทธิคงเหลือรวม"`, sortable columns `เบิกจ่ายแล้ว (งบประมาณ)` and `งบสุทธิคงเหลือ`, and updated Excel export columns.

- [ ] **Step 1: Update `frontend/src/app/(dashboard)/budgets/page.tsx`**

- Safely read `spentAmount` and `remainingAmount` (supporting both generated DTO and newly added fields cleanly).
- Expand summary cards grid from 2 to 3 cards (`sm:grid-cols-3`): งบจัดสรรรวม, โอนเปลี่ยนแปลงรวม, งบสุทธิคงเหลือรวม (with subtitle showing `เบิกจ่ายแล้ว ฿...`).
- Add sortable columns `เบิกจ่ายแล้ว (บาท)` and `งบสุทธิคงเหลือ (บาท)` (color-coded green/amber/red) to the table and Excel export (update `colSpan` on loading/empty rows from `6` to `8`).

- [ ] **Step 2: Run TypeScript check**

Run: `Set-Location frontend; npx tsc --noEmit`
Expected: PASS (0 errors).

---

### Task 6: Apply Migration `00027`, Regenerate OpenAPI, Restart Servers & Full Verification

**Files:**
- Scratch script: `C:\Users\Kongkiat\.gemini\antigravity\brain\bcfa576d-fb67-4c6e-845f-80ec6881b349\scratch\apply_00027_budget_balance_index.cjs`
- Regenerate: `backend/openapi.json`

- [ ] **Step 1: Apply migration `00027` to PostgreSQL and verify index exists**

Write and run `apply_00027_budget_balance_index.cjs` verifying `utility_bills_dept_status_period_idx` exists in `pg_indexes`.

- [ ] **Step 2: Run full backend verification and regenerate OpenAPI**

Run: `Set-Location backend; go vet ./...; if ($LASTEXITCODE -eq 0) { go test -count=1 ./... }; if ($LASTEXITCODE -eq 0) { go run cmd/openapi/main.go }`
Expected: Exit code 0, all Go packages PASS, `openapi.json` updated with `/api/budgets/balances`.

- [ ] **Step 3: Start fresh Go Backend (`:8080`) and Next.js Frontend (`:3000`) daemons**

Ensure ports 8080 and 3000 are free, then start both daemons and verify clean boot logs.

- [ ] **Step 4: Run full frontend verification suite**

Run: `Set-Location frontend; npx tsc --noEmit; if ($LASTEXITCODE -eq 0) { npx vitest run src/components/bills/bill-disbursement-section.test.tsx src/components/bills/create-bill-form.test.tsx src/components/dashboard/department-budget-card.test.tsx src/lib/permissions.test.ts }`
Expected: Exit code 0, all tests PASS.

- [ ] **Step 5: Live HTTP smoke checks**

Verify:
- `GET http://localhost:8080/openapi.json` includes `/api/budgets/balances` and `BudgetDTO.remainingAmount`.
- `GET http://localhost:8080/api/budgets/balances?departmentId=<existingDept>&fiscalYear=2570` returns `200 OK` with valid JSON structure.
- `GET http://localhost:3000/bills/new` and `GET http://localhost:3000/budgets` return `200 OK`.
