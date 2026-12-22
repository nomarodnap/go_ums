# Utility Bill Split Disbursements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable multi-source disbursement splitting (1–4 fund types: `งบประมาณ`, `เงินทุนหมุนเวียน`, `เงินนอกงบประมาณอื่นๆ`, `เงินสมทบ`) in `/bills/new` and `/bills/[id]/edit`, with uniform per-fund fields + attachments and strict satang-exact sum reconciliation (`SUM(paidAmount) === invoiceAmount`).

**Architecture:** Store per-fund disbursements in a normalized child table `utility_bill_disbursements` (1..4 rows per `utility_bill`, unique per `(bill_id, fund_source)`) while projecting summary totals back onto `utility_bills` inside the same PostgreSQL transaction for full backward compatibility. Share a single React component `BillDisbursementSection` + pure calculation helpers between `CreateBillForm` and `EditBillForm`.

**Tech Stack:** Go 1.24 + Huma v2 + pgx/v5 + PostgreSQL (Backend), Next.js 16 + React 19 + Zod Server Actions + TypeScript + Vitest + Testing Library (Frontend).

**Spec:** [2026-12-21-bill-split-disbursements-design.md](file:///c:/Users/Kongkiat/Desktop/finalUMS/go_ums/docs/superpowers/specs/2026-12-21-bill-split-disbursements-design.md)

## Global Constraints

- Canonical fund sources (ordered, min 1, max 4, unique per bill): `"งบประมาณ"`, `"เงินทุนหมุนเวียน"`, `"เงินนอกงบประมาณอื่นๆ"`, `"เงินสมทบ"`.
- Default selection when `paymentStatus === "PAID"` is `["งบประมาณ"]`; the last remaining selected option cannot be unchecked.
- Exact-sum rule: when `paymentStatus === "PAID"`, integer satang sum `SUM(round(paidAmount * 100))` MUST equal `round(invoiceAmount * 100)` across all cases.
- Phone reimbursement ceiling warning checks `nonContributionTotal` (sum of all fund types EXCEPT `"เงินสมทบ"`), allowing users to split excess into `"เงินสมทบ"` while keeping total equal to `invoiceAmount`.
- Every selected fund type has its own required `รายงานจ่ายตรง / รายงาน KTB` attachment (new file or preserved existing attachment URL in edit mode).
- Shell is Windows PowerShell 5.1 (use `;` instead of `&&`).
- Do NOT run `git commit` or `git push` unless explicitly requested by the user.

---

## File Structure

| File | Action | Responsibility |
|---|---|---|
| `backend/db/migrations/00026_create_utility_bill_disbursements.sql` | Create | DDL for `utility_bill_disbursements` and indexes |
| `backend/db/schema.sql` | Modify | Mirror `utility_bill_disbursements` DDL |
| `backend/internal/handlers/bill_disbursements.go` | Create | `BillDisbursementDTO`, `ValidateBillDisbursements`, `SummarizeDisbursements`, `BuildLegacyFallbackDisbursement`, DB ensure/load/replace helpers |
| `backend/internal/handlers/bill_disbursements_test.go` | Create | Unit tests for validation, exact-sum satang rule, summary projection, legacy fallback |
| `backend/internal/handlers/bills.go` | Modify | Add `Disbursements` to `BillDTO`/`CreateBillInput`/`UpdateBillInput`, wire transactional save & batch hydrate |
| `backend/internal/handlers/dashboard.go` | Modify | Attribute per-code spent amounts from `utility_bill_disbursements` when present, falling back to `utility_bills.budget_code` |
| `frontend/src/components/bills/bill-disbursement-utils.ts` | Create | Canonical constants, `DisbursementDraft` type, initial normalizer, satang-exact sum & remaining helpers |
| `frontend/src/components/bills/bill-disbursement-section.tsx` | Create | Shared multi-select fund picker, uniform per-fund cards, "เติมยอดคงเหลือ" shortcut, per-fund file upload, live reconciliation banner |
| `frontend/src/components/bills/bill-disbursement-section.test.tsx` | Create | Vitest tests for default lock, multi-select cards, fill-remaining, exact-match/shortfall/excess states, phone ceiling excluding `เงินสมทบ` |
| `frontend/src/server/actions/bills.ts` | Modify | Parse/validate `disbursementsJson` + per-index attachments (`attachmentDirectPayment_<idx>`), parallel upload, exact-sum Zod validation |
| `frontend/src/components/bills/create-bill-form.tsx` | Modify | Replace Group 4 fields with `<BillDisbursementSection />`, serialize `disbursementsJson` + files, wire AI OCR to primary selected fund |
| `frontend/src/components/bills/edit-bill-form.tsx` | Modify | Replace Group 4 fields with `<BillDisbursementSection />`, initialize from `initialData.disbursements` (or legacy fields), preserve existing attachments |
| `frontend/src/components/bills/bill-detail-dialog.tsx` | Modify | Render split disbursements list (badges, fields, amounts, per-item attachment links) with legacy fallback |
| `frontend/src/components/bills/bill-quick-view-drawer.tsx` | Modify | Render split disbursement badges and per-fund breakdown with legacy fallback |

---

### Task 1: Database Migration & Backend `bill_disbursements.go` Pure Helpers (TDD)

**Files:**
- Create: `backend/db/migrations/00026_create_utility_bill_disbursements.sql`
- Modify: `backend/db/schema.sql:176-182`
- Create: `backend/internal/handlers/bill_disbursements.go`
- Create: `backend/internal/handlers/bill_disbursements_test.go`

**Interfaces:**
- Produces in package `handlers`:
  - `CanonicalFundSources = []string{"งบประมาณ", "เงินทุนหมุนเวียน", "เงินนอกงบประมาณอื่นๆ", "เงินสมทบ"}`
  - `BillDisbursementDTO` struct
  - `BillDisbursementSummary` struct (`PaidAmount float64`, `FundSource string`, `PaymentDate *time.Time`, `BudgetCode *string`, `PaymentDocNumber *string`, `DocType *string`, `AccountCode *string`, `AttachmentDirectPayment *string`, `AttachmentKtbReport *string`)
  - `ValidateBillDisbursements(paymentStatus string, invoiceAmount *float64, items []BillDisbursementDTO) ([]BillDisbursementDTO, error)`
  - `SummarizeDisbursements(items []BillDisbursementDTO) BillDisbursementSummary`
  - `BuildLegacyFallbackDisbursement(b *BillDTO) []BillDisbursementDTO`
  - `ensureBillDisbursementsSchema(ctx context.Context, pool *pgxpool.Pool)`
  - `replaceBillDisbursementsTx(ctx context.Context, tx pgx.Tx, billID string, items []BillDisbursementDTO) error`
  - `hydrateBillDisbursements(ctx context.Context, pool *pgxpool.Pool, bills []BillDTO)`

- [ ] **Step 1: Write failing Go unit tests in `backend/internal/handlers/bill_disbursements_test.go`**

```go
package handlers_test

import (
	"testing"
	"time"

	"github.com/dof/ums-backend/internal/handlers"
)

func strPtr(s string) *string { return &s }
func f64Ptr(v float64) *float64 { return &v }
func timePtr(t time.Time) *time.Time { return &t }

func TestValidateBillDisbursements(t *testing.T) {
	now := time.Date(2026, 12, 21, 0, 0, 0, 0, time.UTC)

	makeItem := func(fund string, amt float64) handlers.BillDisbursementDTO {
		return handlers.BillDisbursementDTO{
			FundSource:              fund,
			PaymentDate:             timePtr(now),
			BudgetCode:              strPtr("07005302001002000000"),
			PaymentDocNumber:        strPtr("3100011102"),
			DocType:                 strPtr("KC"),
			AccountCode:             strPtr("5104020101"),
			PaidAmount:              amt,
			AttachmentDirectPayment: strPtr("/uploads/pay.pdf"),
		}
	}

	t.Run("accepts split across multiple fund sources matching invoice amount exactly", func(t *testing.T) {
		items := []handlers.BillDisbursementDTO{
			makeItem("เงินทุนหมุนเวียน", 3000.25),
			makeItem("งบประมาณ", 6999.75),
		}
		got, err := handlers.ValidateBillDisbursements("PAID", f64Ptr(10000.00), items)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		// Ordered canonically: งบประมาณ first, เงินทุนหมุนเวียน second
		if len(got) != 2 || got[0].FundSource != "งบประมาณ" || got[1].FundSource != "เงินทุนหมุนเวียน" {
			t.Fatalf("unexpected canonical ordering: %+v", got)
		}
		sum := handlers.SummarizeDisbursements(got)
		if sum.PaidAmount != 10000.00 || sum.FundSource != "งบประมาณ, เงินทุนหมุนเวียน" {
			t.Fatalf("unexpected summary: %+v", sum)
		}
	})

	t.Run("rejects when sum differs by 0.01 baht from invoiceAmount", func(t *testing.T) {
		items := []handlers.BillDisbursementDTO{
			makeItem("งบประมาณ", 6999.74),
			makeItem("เงินทุนหมุนเวียน", 3000.25),
		}
		if _, err := handlers.ValidateBillDisbursements("PAID", f64Ptr(10000.00), items); err == nil {
			t.Fatalf("expected error for 0.01 baht shortfall")
		}
	})

	t.Run("rejects empty items, duplicate fund source, or invalid fund source when PAID", func(t *testing.T) {
		if _, err := handlers.ValidateBillDisbursements("PAID", f64Ptr(1000), nil); err == nil {
			t.Fatalf("expected error for empty disbursements")
		}
		dup := []handlers.BillDisbursementDTO{makeItem("งบประมาณ", 500), makeItem("งบประมาณ", 500)}
		if _, err := handlers.ValidateBillDisbursements("PAID", f64Ptr(1000), dup); err == nil {
			t.Fatalf("expected error for duplicate fund source")
		}
		bad := []handlers.BillDisbursementDTO{makeItem("เงินบริจาค", 1000)}
		if _, err := handlers.ValidateBillDisbursements("PAID", f64Ptr(1000), bad); err == nil {
			t.Fatalf("expected error for invalid fund source")
		}
	})

	t.Run("rejects missing required fields or missing attachment", func(t *testing.T) {
		noAtt := makeItem("งบประมาณ", 1000)
		noAtt.AttachmentDirectPayment = nil
		if _, err := handlers.ValidateBillDisbursements("PAID", f64Ptr(1000), []handlers.BillDisbursementDTO{noAtt}); err == nil {
			t.Fatalf("expected error for missing attachment")
		}
		noDoc := makeItem("งบประมาณ", 1000)
		noDoc.PaymentDocNumber = strPtr("   ")
		if _, err := handlers.ValidateBillDisbursements("PAID", f64Ptr(1000), []handlers.BillDisbursementDTO{noDoc}); err == nil {
			t.Fatalf("expected error for missing paymentDocNumber")
		}
	})

	t.Run("clears items when status is PENDING", func(t *testing.T) {
		got, err := handlers.ValidateBillDisbursements("PENDING", f64Ptr(1000), []handlers.BillDisbursementDTO{makeItem("งบประมาณ", 1000)})
		if err != nil || len(got) != 0 {
			t.Fatalf("expected empty slice for PENDING, got (%+v, %v)", got, err)
		}
	})
}

func TestBuildLegacyFallbackDisbursement(t *testing.T) {
	b := &handlers.BillDTO{
		PaymentStatus:    "PAID",
		BudgetCode:       strPtr("07005302001002000000"),
		PaymentDocNumber: strPtr("DOC-1"),
		DocType:          strPtr("KC"),
		AccountCode:      strPtr("5104020101"),
		PaidAmount:       f64Ptr(4500),
	}
	fallback := handlers.BuildLegacyFallbackDisbursement(b)
	if len(fallback) != 1 || fallback[0].FundSource != "งบประมาณ" || fallback[0].PaidAmount != 4500 {
		t.Fatalf("unexpected fallback: %+v", fallback)
	}
}
```

- [ ] **Step 2: Run Go test to confirm RED**

Run: `Set-Location backend; go test ./internal/handlers -run "TestValidateBillDisbursements|TestBuildLegacyFallbackDisbursement" -v`
Expected: FAIL (undefined symbols)

- [ ] **Step 3: Create migration `00026_create_utility_bill_disbursements.sql`, update `schema.sql`, and implement `backend/internal/handlers/bill_disbursements.go`**

Implement all pure helpers and transactional DB helpers (`ensureBillDisbursementsSchema`, `replaceBillDisbursementsTx`, `hydrateBillDisbursements`) with satang-exact comparison (`int64(math.Round(v * 100))`).

- [ ] **Step 4: Run Go test to confirm GREEN**

Run: `Set-Location backend; go test ./internal/handlers -run "TestValidateBillDisbursements|TestBuildLegacyFallbackDisbursement" -v`
Expected: PASS

---

### Task 2: Wire `utility_bill_disbursements` into `bills.go` & `dashboard.go`

**Files:**
- Modify: `backend/internal/handlers/bills.go:75-185,205-225,345-355,440-515,585-655`
- Modify: `backend/internal/handlers/dashboard.go:650-680`

**Interfaces:**
- Consumes: `ValidateBillDisbursements`, `SummarizeDisbursements`, `ensureBillDisbursementsSchema`, `replaceBillDisbursementsTx`, `hydrateBillDisbursements` from `bill_disbursements.go`
- Produces: `BillDTO.Disbursements`, `CreateBillInput.Body.Disbursements`, `UpdateBillInput.Body.Disbursements`

- [ ] **Step 1: Update `bills.go` structs & `RegisterBillRoutes`**

- Call `ensureBillDisbursementsSchema(context.Background(), pool)` at top of `RegisterBillRoutes`.
- Add `Disbursements []BillDisbursementDTO` to `BillDTO`, `CreateBillInput.Body`, and `UpdateBillInput.Body`.
- In `createBill` and `updateBill`:
  - Resolve disbursements (from `input.Body.Disbursements`, or legacy fallback synthesis when `paymentStatus == "PAID"` and `len(Disbursements) == 0` for backward compatibility with older API callers).
  - Run `ValidateBillDisbursements`; on error return `huma.Error400BadRequest(err.Error())`.
  - When `PAID`, project `SummarizeDisbursements` onto the `utility_bills` columns (`paid_amount`, `fund_source`, `payment_date`, `budget_code`, `payment_doc_number`, `doc_type`, `account_code`, `attachment_direct_payment`, `attachment_ktb_report`).
  - Wrap `utility_bills` INSERT/UPDATE + `replaceBillDisbursementsTx` inside a single `pgx.Tx` transaction (`pool.Begin(ctx)` -> `tx.Commit(ctx)`).
  - Return `Disbursements` in `SingleBillOutput`.
- In `listBills` and `getBill`: call `hydrateBillDisbursements(ctx, pool, results)`.
- In `dashboard.go` (`spentByCode` query): use a UNION/CTE that sums `d.paid_amount` grouped by `TRIM(d.budget_code)` from `utility_bill_disbursements` for bills that have disbursement rows, plus legacy `utility_bills` rows that have no child disbursement rows (`NOT EXISTS (SELECT 1 FROM utility_bill_disbursements d WHERE d.bill_id = b.id)`).

- [ ] **Step 2: Run full Go vet & test suite**

Run: `Set-Location backend; go vet ./...; go test ./...`
Expected: PASS and exit 0

---

### Task 3: Frontend `bill-disbursement-utils.ts` & `BillDisbursementSection` Component (TDD)

**Files:**
- Create: `frontend/src/components/bills/bill-disbursement-utils.ts`
- Create: `frontend/src/components/bills/bill-disbursement-section.tsx`
- Create: `frontend/src/components/bills/bill-disbursement-section.test.tsx`

**Interfaces:**
- Produces in `bill-disbursement-utils.ts`:
  - `DisbursementFundSource = "งบประมาณ" | "เงินทุนหมุนเวียน" | "เงินนอกงบประมาณอื่นๆ" | "เงินสมทบ"`
  - `DISBURSEMENT_FUND_OPTIONS: readonly DisbursementFundSource[]`
  - `DisbursementDraft` interface (`fundSource`, `paymentDate`, `budgetCode`, `paymentDocNumber`, `docType`, `paidAmount`, `file?: File | null`, `existingAttachmentUrl?: string | null`)
  - `BillDisbursementRecord` interface (wire DTO matching Go `BillDisbursementDTO`)
  - `createEmptyDisbursementDraft(fundSource, defaults?)`
  - `normalizeInitialDisbursements(bill)`
  - `computeDisbursementTotals(drafts, invoiceAmount)`
  - `computeRemainingForItem(drafts, targetFundSource, invoiceAmount)`
- Produces in `bill-disbursement-section.tsx`:
  - `BillDisbursementSection` component

- [ ] **Step 1: Write failing Vitest tests in `frontend/src/components/bills/bill-disbursement-section.test.tsx`**

Test cases:
1. Default selection includes `งบประมาณ` and prevents unchecking the last remaining fund type.
2. Checking `เงินทุนหมุนเวียน` renders a second uniform card with its own fields and upload dropzone.
3. Entering `6000` in `งบประมาณ` against `invoiceAmount = 10000` shows shortfall `4,000.00`; clicking "เติมยอดคงเหลือ" in `เงินทุนหมุนเวียน` fills `4000.00` and displays exact-match confirmation ("ยอดเบิกจ่ายรวมตรงกับยอดใบแจ้งหนี้พอดี").
4. Entering an excess total shows excess warning ("เกินยอดใบแจ้งหนี้").
5. Phone reimbursement ceiling warning triggers when non-`เงินสมทบ` sum exceeds `maxReimbursableAmount`, and clears when excess is shifted into `เงินสมทบ`.

- [ ] **Step 2: Run Vitest to confirm RED**

Run: `Set-Location frontend; npx vitest run src/components/bills/bill-disbursement-section.test.tsx`
Expected: FAIL (module not found)

- [ ] **Step 3: Implement `bill-disbursement-utils.ts` and `bill-disbursement-section.tsx`**

Apply clean accessible markup (semantic buttons/checkbox cards with `aria-pressed`, `aria-live="polite"` reconciliation banner, `tabular-nums`, inline `ErrorSpeechBubble` per card field key `disbursements.<idx>.<field>`).

- [ ] **Step 4: Run Vitest to confirm GREEN**

Run: `Set-Location frontend; npx vitest run src/components/bills/bill-disbursement-section.test.tsx`
Expected: PASS

---

### Task 4: Server Actions (`frontend/src/server/actions/bills.ts`) Multi-Disbursement Validation & Uploads

**Files:**
- Modify: `frontend/src/server/actions/bills.ts:60-260,355-580`

**Interfaces:**
- Consumes: `disbursementsJson` + `attachmentDirectPayment_<index>` from `FormData`, `DISBURSEMENT_FUND_OPTIONS`
- Produces: Validated `disbursements` array uploaded and forwarded in `POST /api/bills` and `PUT /api/bills/{id}`

- [ ] **Step 1: Update `createBill` and `updateBill` in `frontend/src/server/actions/bills.ts`**

- Parse `disbursementsJson` from `formData` when `paymentStatus === "PAID"` (with graceful legacy fallback if absent).
- Validate in `createBill` & `updateBill`:
  - `1 <= items.length <= 4`, unique valid `fundSource`.
  - Per-item required fields (`paymentDate`, `budgetCode`, `paymentDocNumber`, `docType`, `accountCode`, `paidAmount > 0`) returning indexed field error keys `disbursements.<idx>.<field>`.
  - Per-item attachment required: either uploaded `File` at `attachmentDirectPayment_<idx>` (size > 0) OR preserved `existingAttachmentUrl` (in edit mode matching an existing attachment URL on `existingBill`) -> else `disbursements.<idx>.attachmentDirectPayment`.
  - Exact satang sum check: `Math.round(sum * 100) === Math.round(invoiceAmount * 100)` -> else error at `disbursementsTotal` stating exact shortfall/excess.
- Upload all newly attached disbursement files in parallel via `Promise.all(items.map(...))` using `saveFile`.
- Forward `disbursements: [...]` alongside computed summary fields (`paidAmount`, `fundSource`, `paymentDate`, `budgetCode`, `paymentDocNumber`, `docType`, `accountCode`, `attachmentDirectPayment`) to Go backend.
- Also `revalidatePath("/dashboard")` and `revalidatePath("/budgets")` on success so the dashboard budget card refreshes immediately!

- [ ] **Step 2: Run TypeScript check**

Run: `Set-Location frontend; npx tsc --noEmit`
Expected: Exit 0

---

### Task 5: Integrate `<BillDisbursementSection />` into `CreateBillForm` & `EditBillForm`

**Files:**
- Modify: `frontend/src/components/bills/create-bill-form.tsx`
- Modify: `frontend/src/components/bills/edit-bill-form.tsx`
- Test: `frontend/src/components/bills/create-bill-form.test.tsx`

**Interfaces:**
- Consumes: `BillDisbursementSection`, `DisbursementDraft`, `normalizeInitialDisbursements`, `createEmptyDisbursementDraft`

- [ ] **Step 1: Update `create-bill-form.tsx`**

- Replace single disbursement state (`paymentDate`, `budgetCode`, `paymentDocNumber`, `docType`, `paidAmountVal`, `selectedDirectPaymentFile`) with `selectedFunds` (default `["งบประมาณ"]`) and `draftsByFund` map (`Record<DisbursementFundSource, DisbursementDraft>`).
- In `handleApplyOCRResult` & AI smart-categorize: update the first selected fund's draft (`selectedFunds[0]`).
- In `handleFormSubmit`: serialize active drafts into `formData.set("disbursementsJson", ...)` and attach each draft's `File` at `formData.set(\`attachmentDirectPayment_${idx}\`, draft.file)`.
- Replace Group 4 `paymentStatus === "PAID"` JSX block with `<BillDisbursementSection />`.

- [ ] **Step 2: Update `edit-bill-form.tsx`**

- Initialize `selectedFunds` and `draftsByFund` from `normalizeInitialDisbursements(initialData)` (preserving `existingAttachmentUrl` per fund source).
- Serialize `disbursementsJson` (including `existingAttachmentUrl`) + per-index uploaded files on submit.
- Replace Group 4 `paymentStatus === "PAID"` JSX block with `<BillDisbursementSection />`.

- [ ] **Step 3: Run Vitest on bill form tests + TypeScript check**

Run: `Set-Location frontend; npx tsc --noEmit; npx vitest run src/components/bills/bill-disbursement-section.test.tsx src/components/bills/create-bill-form.test.tsx`
Expected: PASS and exit 0

---

### Task 6: Update Bill Detail Views (`bill-detail-dialog.tsx`, `bill-quick-view-drawer.tsx`) & Full Live Verification

**Files:**
- Modify: `frontend/src/components/bills/bill-detail-dialog.tsx`
- Modify: `frontend/src/components/bills/bill-quick-view-drawer.tsx`

- [ ] **Step 1: Update Group 4 display in `bill-detail-dialog.tsx` and `bill-quick-view-drawer.tsx`**

- Normalize disbursements from `bill.disbursements` (with legacy single-field fallback if empty).
- Render fund source badges + one card per disbursement showing `วันที่เอกสาร`, `รหัสงบประมาณ`, `เลขเอกสาร`, `ประเภทเอกสาร`, `รหัสแยกประเภท`, `จำนวนเงินที่เบิกจ่าย`, and per-item `รายงานจ่ายตรง / รายงาน KTB` attachment link, plus total summary matching `รวมเป็นจำนวนเงิน`.

- [ ] **Step 2: Apply migration `00026_create_utility_bill_disbursements.sql` to PostgreSQL, regenerate `backend/openapi.json`, and restart Go Backend**

- Apply `00026_create_utility_bill_disbursements.sql` and verify `utility_bill_disbursements` exists in PostgreSQL.
- Run `Set-Location backend; go vet ./...; go test ./...; go run cmd/openapi/main.go`.
- Restart Go Backend daemon on `:8080`.

- [ ] **Step 3: Run full Frontend verification & live smoke checks**

- Run `Set-Location frontend; npx tsc --noEmit; npx vitest run src/components/bills/bill-disbursement-section.test.tsx src/components/bills/create-bill-form.test.tsx src/components/dashboard/department-budget-card.test.tsx src/lib/permissions.test.ts`.
- Verify live `http://localhost:8080/openapi.json` has `disbursements` on `BillDTO` and `http://localhost:3000/bills/new` + `http://localhost:3000/bills` return `200 OK`.
