# Bill Budget Deduction & Net Remaining Balance Enforcement Design

**Date:** 2026-12-21  
**Status:** Draft for Review  
**Scope:** Utility bill disbursement budget checking, live remaining balance display on bill forms, transactional deduction enforcement for `"งบประมาณ"` disbursements, and cross-module budget consistency (`/budgets`, `/budget-transfers`, `/dashboard`).

---

## 1. Problem Statement & Business Rules

When recording or editing a utility bill with status **เบิกจ่ายแล้ว (`PAID`)**, users can select 1–4 disbursement fund sources (`งบประมาณ`, `เงินทุนหมุนเวียน`, `เงินนอกงบประมาณอื่นๆ`, `เงินสมทบ`). Previously, the system did not verify whether the owning department had enough net remaining budget for the `"งบประมาณ"` portion, nor did the bill form display the department's remaining budget balance.

### Confirmed Domain Rules
1. **Fund-Source Filter:** Budget balance checking and deduction apply **ONLY** to disbursement items with `fund_source = 'งบประมาณ'` on bills with `payment_status = 'PAID'`.
   - Other fund sources (`เงินทุนหมุนเวียน`, `เงินนอกงบประมาณอื่นๆ`, `เงินสมทบ`) do **not** consume and are **not** blocked by the department's `budgets` balance.
   - Bills with `payment_status = 'PENDING'` (not yet paid) do **not** deduct from or trigger budget sufficiency blocking.
2. **Granularity (Scope):** Checked and deducted per **`(department_id, fiscal_year_be, budget_code)`**.
   - `department_id` is always the **owning department** of the bill (`utility_bills.department_id`), including for deposit units (`หน่วยฝากเบิก`), because parent departments allocate budget to child departments via `/budget-transfers`.
   - `fiscal_year_be` is computed from the bill's `(billing_year, billing_month)` using the Thai government fiscal year (October–September):
     - `billing_month >= 10` → `fiscal_year_be = billing_year_ce + 543 + 1`
     - `billing_month <= 9` → `fiscal_year_be = billing_year_ce + 543`
   - Billing-month range for a fiscal year `fyBE` (`fyCE = fyBE - 543`) is `[(fyCE - 1) * 12 + 10, fyCE * 12 + 9]`.
3. **Hard Block on Insufficient Funds:** If the requested `"งบประมาณ"` `paidAmount` exceeds the department's net remaining budget for that `(department_id, fiscal_year_be, budget_code)` — or if the department has no allocated/transferred budget (`netAmount <= 0`) for that budget code and fiscal year — saving the bill MUST be rejected both in the UI and atomically in the backend transaction.
4. **Edit & Delete Semantics:**
   - **Edit (`PUT /api/bills/{id}`):** The bill's own existing `"งบประมาณ"` amount is excluded (`excludeBillId = id`) before computing available remaining balance, so lowering the amount, changing budget code, switching to `PENDING`, or unchecking `"งบประมาณ"` automatically releases prior usage.
   - **Delete (`DELETE /api/bills/{id}`):** Because spent amounts are derived from `utility_bill_disbursements` (cascaded on bill delete) and legacy `utility_bills`, deleting a bill automatically restores remaining balance with zero drift.

---

## 2. Architecture: Derived Ledger + Single Source of Truth Service

We use a **Derived Ledger** architecture backed by a shared backend service (`BudgetBalanceService`) rather than mutating `budgets.allocated_amount` or adding a denormalized `spent_amount` column.

### 2.1 Balance Formula (Satang Precision)
For a given `(department_id, fiscal_year_be, budget_code)`:

- `allocatedAmount = SUM(budgets.allocated_amount)` where `department_id = $1 AND fiscal_year IN (fyCE, fyBE) AND TRIM(budget_code) = code`
- `transferredAmount = SUM(budgets.transferred_amount)` with the same filter
- `netAmount = allocatedAmount + transferredAmount`
- `spentAmount = SUM(split_budget_spent + legacy_budget_spent)` across bills with `payment_status = 'PAID'`, matching `department_id`, billing period inside `[fyStartYM, fyEndYM]`, and `bill.id <> excludeBillID`:
  - **`split_budget_spent`:** rows in `utility_bill_disbursements d` joined to `utility_bills b` where `TRIM(d.fund_source) = 'งบประมาณ'` and `TRIM(COALESCE(d.budget_code, '')) = code`.
  - **`legacy_budget_spent`:** rows in `utility_bills b` with `NOT EXISTS (SELECT 1 FROM utility_bill_disbursements d WHERE d.bill_id = b.id)`, `TRIM(COALESCE(b.budget_code, '')) = code`, and `(b.fund_source IS NULL OR TRIM(b.fund_source) = '' OR TRIM(b.fund_source) = 'งบประมาณ')`, using `COALESCE(b.paid_amount, b.invoice_amount, 0)`.
- `remainingAmount = netAmount - spentAmount`

All sufficiency comparisons are performed in integer satang (`int64(math.Round(v * 100))`) so floating-point precision issues never cause false rejections or leaks.

### 2.2 Concurrency Safety (`pg_advisory_xact_lock`)
Inside the `createBill` and `updateBill` database transactions (after input & exact-sum validation, before committing):
1. Extract all `"งบประมาณ"` items from the resolved disbursements (at most 1 per bill because `fund_source` is unique per bill).
2. Derive `fyBE` from the bill's `billingYear` & `billingMonth`.
3. Acquire `pg_advisory_xact_lock(hashtext('budget_balance:' || deptID || ':' || fyBE || ':' || budgetCode))` inside the active `pgx.Tx`.
4. Query current balance via `GetCodeBalanceTx(ctx, tx, deptID, fyBE, budgetCode, excludeBillID)`.
5. Validate via pure function `ValidateBudgetSufficiency(budgetCode, fyBE, requestedAmount, balance)`:
   - Reject with `ErrInsufficientBudget` (mapped to HTTP `400 Bad Request`) if `requestedSatang > remainingSatang` or `netSatang <= 0`.
   - Error message explicitly includes budget code, fiscal year BE, remaining balance, requested amount, and shortfall (all formatted with 2 decimals).
6. If sufficient, proceed with `INSERT/UPDATE utility_bills` + `replaceBillDisbursementsTx` and `tx.Commit(ctx)` (automatically releasing the advisory lock).

### 2.3 Database Migration (`00027`)
File: `backend/db/migrations/00027_add_bill_budget_balance_index.sql` (and mirrored in `backend/db/schema.sql`):
```sql
CREATE INDEX IF NOT EXISTS utility_bills_dept_status_period_idx
    ON utility_bills (department_id, payment_status, billing_year, billing_month);
```

---

## 3. Backend API & Cross-Module Updates

### 3.1 New Service: `backend/internal/service/budget_balance.go`
- Pure helpers (unit-tested without DB):
  - `FiscalYearBEFromBillingPeriod(billingYear int, billingMonth int) int`
  - `FiscalYearBillingRange(fyBE int) (startYM int, endYM int)`
  - `ValidateBudgetSufficiency(budgetCode string, fyBE int, requested float64, balance BudgetCodeBalanceDTO) error`
- DB methods (`*BudgetBalanceService`):
  - `GetDepartmentBalances(ctx, departmentID, fyBE, excludeBillID) (*DepartmentBudgetBalancesDTO, error)`
  - `GetCodeBalanceTx(ctx, tx, departmentID, fyBE, budgetCode, excludeBillID) (*BudgetCodeBalanceDTO, error)`
  - `AcquireBudgetLockTx(ctx, tx, departmentID, fyBE, budgetCode) error`
  - `GetSpentByDepartmentAndCode(ctx, fyBE, departmentID) (map[string]float64, error)` (keyed by `deptID + "|" + budgetCode` for enriching `GET /api/budgets`)

### 3.2 New Endpoint: `GET /api/budgets/balances`
Registered in `backend/internal/handlers/budgets.go`:
- Query params:
  - `departmentId` (string, required)
  - `fiscalYear` (int, accepts BE or CE; defaults to current Thai fiscal year BE)
  - `excludeBillId` (string, optional — used by edit bill form)
- Response (`DepartmentBudgetBalancesDTO`):
  ```json
  {
    "departmentId": "dept-1",
    "fiscalYearBE": 2570,
    "totalAllocated": 100000,
    "totalTransferred": 20000,
    "totalNetBudget": 120000,
    "totalSpent": 45000,
    "totalRemaining": 75000,
    "items": [
      {
        "budgetCode": "07005302001002000000",
        "budgetCodeName": "งบดำเนินงาน",
        "allocatedAmount": 100000,
        "transferredAmount": 20000,
        "netAmount": 120000,
        "spentAmount": 45000,
        "remainingAmount": 75000
      }
    ]
  }
  ```

### 3.3 Updated Endpoints & Services
1. **`POST /api/bills` and `PUT /api/bills/{id}` (`backend/internal/handlers/bills.go`):**
   - Enforce transactional budget lock + sufficiency check whenever `paymentStatus == "PAID"` and any disbursement has `fundSource == "งบประมาณ"`.
   - Return structured Thai `400 Bad Request` error when insufficient.
2. **`GET /api/budgets` (`backend/internal/handlers/budgets.go`):**
   - Extend `BudgetDTO` with `spentAmount`, `netAmount`, and `remainingAmount` (computed from `"งบประมาณ"` paid bills in that fiscal year).
3. **`GET /api/dashboard/summary` (`backend/internal/handlers/dashboard.go`):**
   - Align `fyPaid` and `spentByCode` queries to count only `"งบประมาณ"` disbursements (and legacy bills with empty/`'งบประมาณ'` fund source) so Dashboard "งบประมาณคงเหลือ" matches bill deduction 100%.
4. **`BudgetTransferService` (`backend/internal/service/budget_transfer.go`):**
   - Include `spentAmount` and `remainingAmount` on workspace summaries/rows and enforce parent/child remaining balance (net minus `"งบประมาณ"` bill spending) during `AllocateToChildren`, `RecallFromChild`, and `VoidTransfer` so spent funds cannot be transferred away.

---

## 4. Frontend UI & Interaction Design

### 4.1 Data Fetching Hook (`frontend/src/lib/api/budget-balance-hooks.ts`)
- `useDepartmentBudgetBalances({ departmentId, fiscalYear, excludeBillId })` using React Query (`queryKey: ["/api/budgets/balances", departmentId, fiscalYear, excludeBillId]`).
- Uses `customInstance` from `@/lib/api/custom-instance` (the same authenticated fetch wrapper used by all generated and custom API hooks in this repo) to call `GET /api/budgets/balances?departmentId=...&fiscalYear=...&excludeBillId=...`.

### 4.2 Bill Form Remaining Budget Display (`CreateBillForm`, `EditBillForm`, `BillDisbursementSection`)
1. **Department Budget Balance Strip (top of Section 4 — การเบิกจ่ายค่าสาธารณูปโภค):**
   - Always visible once department & billing month are set (even before selecting `เบิกจ่ายแล้ว`).
   - Shows:
     - Fiscal year badge (`ปีงบประมาณ พ.ศ. XXXX`)
     - `งบสุทธิทั้งปี`, `เบิกจ่ายแล้ว (งบประมาณ)`, and **`งบสุทธิคงเหลือรวม`** (color-coded green / amber / red)
     - Compact per-code balance chips for codes belonging to this department
     - In edit mode: subtle note `"ยอดคงเหลือพร้อมเบิกสำหรับบิลนี้ (ไม่รวมยอดเดิมของบิลนี้)"`
2. **Per-Code Remaining Budget Indicator inside the `"งบประมาณ"` Card (`BillDisbursementSection`):**
   - Rendered **only** inside the `"งบประมาณ"` fund card (never inside `เงินทุนหมุนเวียน`, `เงินนอกงบประมาณอื่นๆ`, or `เงินสมทบ`).
   - Behavior:
     - Before choosing a `budgetCode`: prompts user to choose a budget code to check its remaining balance.
     - Once a `budgetCode` is selected:
       - Displays `งบสุทธิคงเหลือ (รหัส <code>): ฿X,XXX.XX` (or `฿0.00 — ไม่พบวงเงินจัดสรร/รับโอนในรหัสนี้`).
       - Live projected remaining calculation as the user types `paidAmount`:
         - **Sufficient (`paid <= remaining` and `remaining > 0`):** emerald box showing `"หลังหักบิลนี้จะคงเหลือ ฿Y,YYY.YY"`.
         - **Insufficient (`paid > remaining` or `netAmount <= 0`):** destructive alert box showing `"งบสุทธิคงเหลือไม่เพียงพอ (คงเหลือ ฿X / ต้องการเบิก ฿Z / ขาดอีก ฿W)"`, guidance suggesting splitting the excess into another fund source (`เงินทุนหมุนเวียน`, `เงินนอกงบประมาณอื่นๆ`, `เงินสมทบ`), and a quick-fill button **"ใช้ยอดตามงบคงเหลือ (฿X)"** when `remaining > 0`.
3. **Submit Guard & Error Mapping:**
   - **Client-side:** In `CreateBillForm` & `EditBillForm`, compute `hasInsufficientBudget`:
     - True when `paymentStatus === "PAID"` AND `"งบประมาณ"` is selected AND balance data is loaded AND `budgetCode` is selected AND (`requestedBudgetSatang > codeRemainingSatang` OR `codeNetSatang <= 0`).
     - When `hasInsufficientBudget` is true, disable submit button with clear label (`ไม่อนุญาตให้บันทึก (งบสุทธิคงเหลือไม่เพียงพอ)`) and surface inline validation feedback on the `"งบประมาณ"` card.
     - Selecting other fund sources or reducing the `"งบประมาณ"` amount to `<= remaining` immediately re-enables submission (once exact sum matches invoice).
   - **Server Action (`frontend/src/server/actions/bills.ts`):**
     - When Go returns `400` with insufficient-budget error, map it to `disbursements.<budgetIdx>.paidAmount` (or top-level error banner) so the red speech bubble points directly at the `"งบประมาณ"` amount input.
   - **Cache Invalidation:** On successful create/update, invalidate `"/api/bills"`, `"/api/budgets/balances"`, `"/api/budgets"`, and `"/api/dashboard/summary"`.

### 4.3 Budgets Overview Page (`frontend/src/app/(dashboard)/budgets/page.tsx`)
- Add 3rd summary card **"งบสุทธิคงเหลือรวม"** (next to งบจัดสรรรวม & โอนเปลี่ยนแปลงรวม).
- Add columns **`เบิกจ่ายแล้ว (งบประมาณ)`** and **`งบสุทธิคงเหลือ`** to the table and Excel export.

---

## 5. Testing & Verification Strategy

1. **Backend Unit Tests (`backend/internal/service/budget_balance_test.go`):**
   - `FiscalYearBEFromBillingPeriod` across Oct–Dec (next FY) and Jan–Sep (same FY) for both CE and BE input years.
   - `ValidateBudgetSufficiency`: exact boundary match (`requested == remaining`), insufficient by 0.01 baht (1 satang), zero net budget (`NO_BUDGET`), negative remaining, and zero/skip cases.
   - Verify existing `bill_disbursements_test.go` and `budget_transfer_test.go` continue passing alongside new tests for spent-aware transfer validation.
2. **Frontend Unit Tests:**
   - `bill-disbursement-section.test.tsx`:
     - Shows remaining balance & post-deduction projection inside `"งบประมาณ"` card only.
     - Shows insufficient alert + quick-fill `"ใช้ยอดตามงบคงเหลือ"` button when exceeding remaining balance.
     - Does NOT show budget warning or block when disbursing solely via `เงินทุนหมุนเวียน` / `เงินนอกงบประมาณอื่นๆ` / `เงินสมทบ`.
   - `create-bill-form.test.tsx`:
     - Displays department remaining budget strip and disables submit button when `"งบประมาณ"` amount exceeds remaining balance; re-enables when split to stay within remaining budget.
3. **End-to-End Verification:**
   - `go vet ./...`, `go test -count=1 ./...`, regenerate `backend/openapi.json`, apply migration `00027` to PostgreSQL, restart Go Backend.
   - `npx tsc --noEmit`, run Vitest suites.
   - Live HTTP smoke check against `GET /api/budgets/balances`, `GET /api/budgets`, `GET /openapi.json`, `/bills/new`, and `/budgets`.
