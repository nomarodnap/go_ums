# Budget Allocation Import & Plan/Project/Activity Management Design

**Date:** 2026-12-15
**Status:** Approved

## 1. Goal
Add a multi-round Excel budget allocation import workflow and a Plan/Project/Activity (`แผนงาน/โครงการ/กิจกรรม`) master data manager inside `/settings`. Each fiscal year supports multiple cumulative allocation rounds (summed across rounds), resetting naturally to 0 in any new fiscal year, and automatically syncing department cumulative totals to the existing `budgets` table.

## 2. Database Schema (`00020_create_budget_allocations_and_programs.sql`)

### 2.1 `budget_programs`
Master registry of independent Plans, Projects, and Activities (reusable across fiscal years):
- `id TEXT PRIMARY KEY`
- `program_type TEXT NOT NULL CHECK (program_type IN ('แผนงาน', 'โครงการ', 'กิจกรรม'))`
- `name TEXT NOT NULL UNIQUE`
- `description TEXT`
- `is_active BOOLEAN NOT NULL DEFAULT TRUE`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`

### 2.2 `budget_allocation_rounds`
Header record for each allocation round within a Thai fiscal year (BE, e.g., 2570):
- `id TEXT PRIMARY KEY`
- `fiscal_year INTEGER NOT NULL` (Buddhist Era, e.g., 2570)
- `round_name TEXT NOT NULL`
- `source_filename TEXT`
- `total_amount NUMERIC(15, 2) NOT NULL DEFAULT 0`
- `item_count INTEGER NOT NULL DEFAULT 0`
- `created_by TEXT REFERENCES "user"(id) ON DELETE SET NULL`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- `UNIQUE (fiscal_year, round_name)`

### 2.3 `budget_allocation_items`
Individual line items belonging to a round:
- `id TEXT PRIMARY KEY`
- `round_id TEXT NOT NULL REFERENCES budget_allocation_rounds(id) ON DELETE CASCADE`
- `fiscal_year INTEGER NOT NULL`
- `target_type TEXT NOT NULL CHECK (target_type IN ('department', 'program'))`
- `department_id TEXT REFERENCES departments(id) ON DELETE CASCADE`
- `program_id TEXT REFERENCES budget_programs(id) ON DELETE CASCADE`
- `source_label TEXT NOT NULL`
- `amount NUMERIC(15, 2) NOT NULL CHECK (amount > 0)`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- Target integrity `CHECK ((target_type = 'department' AND department_id IS NOT NULL AND program_id IS NULL) OR (target_type = 'program' AND program_id IS NOT NULL AND department_id IS NULL))`

### 2.4 Transactional Sync to `budgets`
When creating or deleting a round, within the same PostgreSQL transaction:
- Recompute `SUM(amount)` per `department_id` in `budget_allocation_items` for `fiscal_year`.
- Upsert into `budgets` with `fiscal_year = fiscalYearBE - 543` (CE, matching `/budgets` and `/reports/budget`), `budget_code = 'ALLOC-' || fiscalYearBE`, `name = 'งบประมาณจัดสรรรวม ปีงบประมาณ พ.ศ. ' || fiscalYearBE`, and `allocated_amount = total`.
- If a department's cumulative sum drops to `0` after round deletion, delete its synced `'ALLOC-' || fiscalYearBE` row in `budgets`.
- Also update `backend/internal/ai/tools.go` (`getBudgetStatus`) to match `b.fiscal_year IN ($1, $2)` (BE and CE, matching `ai/forecast.go`).

## 3. Excel Parsing & Matching Rules
- Client parses `.xlsx`/`.xls`/`.csv` via installed `xlsx` package with sheet selection support and sends raw `(rowNumber, label, amountRaw)` pairs from Col A & Col B to `POST /api/budgets/allocations/preview`.
- **Amount validation (Col B):** Strip whitespace and commas (`,`). Must parse as a finite number `> 0`. Blank, `-`, `–`, `—`, non-numeric text, `0`, or negative numbers are classified as `skipped`.
- **Label classification (Col A, for rows with valid amount > 0):**
  - Ends with `.` (e.g., `ศทส.`, `กตน.`) → `department`: match against `departments.short_name` (exact trimmed match first; single-match fallback stripping/adding trailing `.`). Unmatched goes to `unmatchedDepartments`.
  - Starts with `แผนงาน`, `โครงการ`, or `กิจกรรม` → `program`: match against `budget_programs.name` (normalized spaces). Unmatched goes to `unmatchedPrograms` with inferred `programType`.
  - Other labels (headers, totals, blank) → `skipped`.
- **Duplicate targets within the same sheet:** Merged (summed) in preview with `duplicateRows` metadata shown to the user.

## 4. API Endpoints (`admin`, `strategy_finance`, `central_staff`)
- `GET /api/budgets/programs`
- `POST /api/budgets/programs`
- `PUT /api/budgets/programs/{id}`
- `DELETE /api/budgets/programs/{id}`
- `POST /api/budgets/allocations/preview`
- `GET /api/budgets/allocations/rounds` (`?fiscalYear=2570`)
- `GET /api/budgets/allocations/rounds/{id}`
- `POST /api/budgets/allocations/rounds`
- `DELETE /api/budgets/allocations/rounds/{id}`
- `GET /api/budgets/allocations/summary` (`?fiscalYear=2570`)

## 5. Frontend UI (`/settings`)
Add two tabs to `frontend/src/app/(dashboard)/settings/page.tsx`:
1. **จัดสรรงบประมาณ (`budget-allocation-tab.tsx`):** Fiscal year selector (BE), past rounds history & accumulated totals summary, Excel file dropzone + sheet selector, round name input (auto-suggested), 4-bucket preview (Matched with Prev + This Round = New Accumulated, Unmatched Departments, Unmatched Programs with inline Quick-Add, Collapsible Skipped), confirmation when submitting with unmatched items.
2. **แผนงาน/โครงการ/กิจกรรม (`budget-programs-table.tsx` & `budget-program-dialog.tsx`):** CRUD table with search, program type filter (`แผนงาน` / `โครงการ` / `กิจกรรม`), active filter, prefix validation on create/edit.
3. Update `/budgets` fiscal year selector to include current Thai fiscal years dynamically.
