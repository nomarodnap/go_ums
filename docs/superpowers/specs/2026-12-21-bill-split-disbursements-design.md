# Utility Bill Split Disbursements Design

**Date:** 2026-12-21
**Status:** Draft (Pending Spec Review)

## 1. Goal

Redesign Section 4 (**การเบิกจ่ายค่าสาธารณูปโภค**) of the utility bill create (`/bills/new`) and edit (`/bills/[id]/edit`) forms so users can select **1 to 4 disbursement fund types** (`งบประมาณ`, `เงินทุนหมุนเวียน`, `เงินนอกงบประมาณอื่นๆ`, `เงินสมทบ`) for a single bill, fill identical disbursement fields + direct-payment/KTB attachment per selected fund type, and enforce that the **sum of `paidAmount` across all selected types exactly equals `invoiceAmount` (รวมเป็นจำนวนเงิน)** to the satang (2 decimal places).

## 2. Allowed Disbursement Fund Types

Ordered canonical list (minimum 1, maximum 4, no duplicates per bill):
1. `งบประมาณ` (selected by default when `paymentStatus === "PAID"`)
2. `เงินทุนหมุนเวียน`
3. `เงินนอกงบประมาณอื่นๆ`
4. `เงินสมทบ`

## 3. Database Schema (`00026_create_utility_bill_disbursements.sql`)

Also mirror in `backend/db/schema.sql` and ensure idempotent DDL creation on `RegisterBillRoutes` startup.

```sql
CREATE TABLE IF NOT EXISTS utility_bill_disbursements (
    id TEXT PRIMARY KEY,
    bill_id TEXT NOT NULL REFERENCES utility_bills(id) ON DELETE CASCADE,
    fund_source TEXT NOT NULL CHECK (
        fund_source IN ('งบประมาณ', 'เงินทุนหมุนเวียน', 'เงินนอกงบประมาณอื่นๆ', 'เงินสมทบ')
    ),
    payment_date TIMESTAMPTZ,
    cost_center_code TEXT,
    budget_code TEXT,
    payment_doc_number TEXT,
    doc_type TEXT,
    account_code TEXT,
    paid_amount NUMERIC(15, 2) NOT NULL CHECK (paid_amount > 0),
    attachment_direct_payment TEXT,
    attachment_ktb_report TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (bill_id, fund_source)
);

CREATE INDEX IF NOT EXISTS utility_bill_disbursements_bill_idx
    ON utility_bill_disbursements (bill_id, sort_order);

CREATE INDEX IF NOT EXISTS utility_bill_disbursements_budget_idx
    ON utility_bill_disbursements (budget_code, fund_source);
```

## 4. Backend Validation, Storage & Backward Compatibility

New dedicated module: `backend/internal/handlers/bill_disbursements.go` (+ `bill_disbursements_test.go`).

### 4.1 `BillDisbursementDTO` / `BillDisbursementInput`
```go
type BillDisbursementDTO struct {
    ID                      string     `json:"id,omitempty"`
    FundSource              string     `json:"fundSource"`
    PaymentDate             *time.Time `json:"paymentDate,omitempty"`
    CostCenterCode          *string    `json:"costCenterCode,omitempty"`
    BudgetCode              *string    `json:"budgetCode,omitempty"`
    PaymentDocNumber        *string    `json:"paymentDocNumber,omitempty"`
    DocType                 *string    `json:"docType,omitempty"`
    AccountCode             *string    `json:"accountCode,omitempty"`
    PaidAmount              float64    `json:"paidAmount"`
    AttachmentDirectPayment *string    `json:"attachmentDirectPayment,omitempty"`
    AttachmentKtbReport     *string    `json:"attachmentKtbReport,omitempty"`
    SortOrder               int        `json:"sortOrder"`
}
```
Add `Disbursements []BillDisbursementDTO` (`json:"disbursements,omitempty"`) to `BillDTO`, `CreateBillInput.Body`, and `UpdateBillInput.Body`.

### 4.2 Validation Rules (`ValidateBillDisbursements`)
When `paymentStatus == "PAID"`:
- If `disbursements` is omitted by legacy API clients, synthesize 1 disbursement from legacy top-level fields (`fundSource` defaulting to `"งบประมาณ"`).
- Require `1 <= len(disbursements) <= 4`.
- Each `fundSource` must be one of the 4 canonical values and appear at most once.
- Each item must have: `paymentDate != nil`, non-empty `budgetCode`, non-empty `paymentDocNumber`, non-empty `docType`, non-empty `accountCode`, `paidAmount > 0`, and non-empty `attachmentDirectPayment` (or `attachmentKtbReport`).
- **Exact Sum Invariant:** Compare in integer satang (`math.Round(x * 100)`):
  `SUM(items[i].PaidAmount) == invoiceAmount` (required whenever `invoiceAmount != nil`). If mismatched, return `400 Bad Request` with Thai message stating the exact shortfall/excess.

When `paymentStatus != "PAID"` (`PENDING`):
- Ignore/clear `disbursements` and remove any existing rows in `utility_bill_disbursements` for that `bill_id`.

### 4.3 Transactional Sync & Summary Projection (`SummarizeDisbursements`)
Inside the same PostgreSQL transaction for `POST /api/bills` and `PUT /api/bills/{id}`:
1. Insert/update `utility_bills` with synchronized summary columns derived from `disbursements` (ordered by canonical order):
   - `paid_amount = SUM(d.paid_amount)`
   - `fund_source = strings.Join(fundSources, ", ")`
   - `payment_date`, `budget_code`, `payment_doc_number`, `doc_type`, `account_code`, `attachment_direct_payment`, `attachment_ktb_report` = primary item's values (first canonical item).
2. Replace `utility_bill_disbursements` rows for `bill_id` (`DELETE` old rows + `INSERT` new rows with `sort_order`).
3. On `GET /api/bills` and `GET /api/bills/{id}`: hydrate `Disbursements` from `utility_bill_disbursements` in a single batch query (`WHERE bill_id = ANY($1) ORDER BY bill_id, sort_order`). For legacy `PAID` bills with zero child rows, synthesize 1 fallback item via `BuildLegacyFallbackDisbursement`.
4. Update `spentByCode` in `backend/internal/handlers/dashboard.go` so bills with `utility_bill_disbursements` attribute each split amount to its own `budget_code`, while legacy bills continue using `utility_bills.budget_code`.

## 5. Frontend Architecture

### 5.1 Shared Pure Module & Component
- `frontend/src/components/bills/bill-disbursement-utils.ts`:
  - Canonical `DISBURSEMENT_FUND_OPTIONS` (`["งบประมาณ", "เงินทุนหมุนเวียน", "เงินนอกงบประมาณอื่นๆ", "เงินสมทบ"]`).
  - `DisbursementDraft` type (form state per fund type, including `file?: File | null` and `existingAttachmentUrl?: string | null`).
  - Pure helpers: `normalizeInitialDisbursements(bill)`, `computeDisbursementTotals(drafts, invoiceAmount)` returning `{ totalPaid, invoiceAmount, diffSatang, isExactMatch, shortfall, excess, nonContributionTotal }`, `computeRemainingForItem(drafts, targetFundSource, invoiceAmount)`.
- `frontend/src/components/bills/bill-disbursement-section.tsx`:
  - Multi-select option grid (4 options; min 1 locked so user cannot uncheck last option; preserves draft values in memory if toggled off and back on).
  - One uniform card per selected fund type containing:
    - `วันที่เอกสาร *` (`DatePickerBE`)
    - `รหัสศูนย์ต้นทุน *` (readOnly)
    - `รหัสงบประมาณ *` (`Select` / `Input`)
    - `เลขเอกสาร *` (`Input`)
    - `ประเภทเอกสาร *` (`Select`: KC, KE, KI, KL, KN)
    - `รหัสแยกประเภท *` (readOnly)
    - `จำนวนเงินที่เบิกจ่าย (บาท) *` (`Input` + quick button **"เติมยอดคงเหลือ"**; plus mobile-phone limit warning for `nonContributionTotal > maxReimbursableAmount` suggesting `เงินสมทบ` for the remainder)
    - `รายงานจ่ายตรง / รายงาน KTB *` (`FileUploadDropzone` per fund type, supporting existing file preview/keep in edit mode)
  - Live reconciliation banner (`aria-live="polite"`) showing invoice total, disbursements sum, and exact-match / shortfall / excess status.

### 5.2 Form & Server Action Integration
- Replace Group 4 fields in both `frontend/src/components/bills/create-bill-form.tsx` and `frontend/src/components/bills/edit-bill-form.tsx` with `<BillDisbursementSection />`.
- Serialize selected drafts into `disbursementsJson` + per-index file entries `attachmentDirectPayment_<idx>` on `FormData`.
- Keep AI OCR (`BillAIAssistant`) writing extracted disbursement fields into the first selected fund type.
- Update `frontend/src/server/actions/bills.ts` (`createBill` & `updateBill`):
  - Validate `disbursements` array (1..4 unique valid fund types, all required fields, exact satang sum === `amountBaht`, and attachment file or existing URL per item).
  - Return per-field error keys (`disbursements.<index>.<field>`, `disbursementsTotal`) for inline speech bubbles.
  - Upload per-item files in parallel via `/api/upload` and forward `disbursements` array + summary fields to Go backend.
- Update `frontend/src/components/bills/bill-detail-dialog.tsx` and `frontend/src/components/bills/bill-quick-view-drawer.tsx` to render all disbursement items (badges, fields, amounts, and per-item attachments), with automatic fallback for legacy bills.

## 6. Testing Strategy

1. **Backend Go (`backend/internal/handlers/bill_disbursements_test.go`):**
   - Valid 1-type and 2..4-type exact-sum disbursements.
   - Rejections (`400`): 0 items, duplicate fund type, invalid fund type, sum off by ±0.01 baht, missing required fields, missing attachment.
   - `SummarizeDisbursements` summary projection and `BuildLegacyFallbackDisbursement` legacy fallback.
2. **Frontend Vitest (`bill-disbursement-section.test.tsx` + `create-bill-form.test.tsx`):**
   - Default selection (`งบประมาณ`) and inability to uncheck last remaining option.
   - Multi-selecting 2+ types renders uniform field cards and per-type upload dropzones.
   - "เติมยอดคงเหลือ" fills exact remaining satang and switches live reconciliation banner to exact match.
   - Shortfall / excess live validation states and mobile phone ceiling check excluding `เงินสมทบ`.
3. **End-to-End Verification:**
   - `go vet ./...`, `go test ./...`, `npx tsc --noEmit`, `npx vitest run`.
   - Apply migration `00026_create_utility_bill_disbursements.sql` to PostgreSQL, regenerate `backend/openapi.json`, restart Go Backend, verify `/bills/new` and `/bills` (`200 OK`) and `BillDTO.disbursements` on OpenAPI.
