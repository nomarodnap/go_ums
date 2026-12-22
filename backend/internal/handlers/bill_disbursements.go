package handlers

import (
	"context"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/dof/ums-backend/internal/service"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var CanonicalFundSources = []string{
	"งบประมาณ",
	"เงินทุนหมุนเวียน",
	"เงินนอกงบประมาณอื่นๆ",
	"เงินสมทบ",
}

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

type BillDisbursementSummary struct {
	PaidAmount              float64
	FundSource              string
	PaymentDate             *time.Time
	BudgetCode              *string
	PaymentDocNumber        *string
	DocType                 *string
	AccountCode             *string
	AttachmentDirectPayment *string
	AttachmentKtbReport     *string
}

func fundSourceRank(fundSource string) (int, bool) {
	trimmed := strings.TrimSpace(fundSource)
	for i, fs := range CanonicalFundSources {
		if trimmed == fs {
			return i, true
		}
	}
	return -1, false
}

func nonEmptyStrPtr(p *string) bool {
	return p != nil && strings.TrimSpace(*p) != ""
}

func trimStrPtr(p *string) *string {
	if p == nil {
		return nil
	}
	t := strings.TrimSpace(*p)
	if t == "" {
		return nil
	}
	return &t
}

func toSatang(v float64) int64 {
	return int64(math.Round(v * 100))
}

func fromSatang(s int64) float64 {
	return float64(s) / 100.0
}

// ValidateBillDisbursements validates 1..4 unique canonical disbursement items and enforces
// satang-exact equality with invoiceAmount when paymentStatus == "PAID".
func ValidateBillDisbursements(
	paymentStatus string,
	invoiceAmount *float64,
	items []BillDisbursementDTO,
) ([]BillDisbursementDTO, error) {
	if strings.ToUpper(strings.TrimSpace(paymentStatus)) != "PAID" {
		return []BillDisbursementDTO{}, nil
	}

	if len(items) == 0 {
		return nil, fmt.Errorf("กรุณาเลือกประเภทการเบิกจ่ายอย่างน้อย 1 ประเภท")
	}
	if len(items) > len(CanonicalFundSources) {
		return nil, fmt.Errorf("เลือกประเภทการเบิกจ่ายได้ไม่เกิน %d ประเภท", len(CanonicalFundSources))
	}

	seen := make(map[string]struct{}, len(items))
	cleaned := make([]BillDisbursementDTO, 0, len(items))
	var sumSatang int64

	for _, raw := range items {
		fs := strings.TrimSpace(raw.FundSource)
		if _, ok := fundSourceRank(fs); !ok {
			return nil, fmt.Errorf("ประเภทการเบิกจ่าย %q ไม่ถูกต้อง (ต้องเป็น งบประมาณ, เงินทุนหมุนเวียน, เงินนอกงบประมาณอื่นๆ หรือ เงินสมทบ)", fs)
		}
		if _, dup := seen[fs]; dup {
			return nil, fmt.Errorf("ประเภทการเบิกจ่าย %q ซ้ำกัน", fs)
		}
		seen[fs] = struct{}{}

		if raw.PaymentDate == nil {
			return nil, fmt.Errorf("กรุณาระบุวันที่เอกสารสำหรับประเภท %s", fs)
		}
		if !nonEmptyStrPtr(raw.BudgetCode) {
			return nil, fmt.Errorf("กรุณาระบุรหัสงบประมาณสำหรับประเภท %s", fs)
		}
		if !nonEmptyStrPtr(raw.PaymentDocNumber) {
			return nil, fmt.Errorf("กรุณาระบุเลขเอกสารสำหรับประเภท %s", fs)
		}
		if !nonEmptyStrPtr(raw.DocType) {
			return nil, fmt.Errorf("กรุณาระบุประเภทเอกสารสำหรับประเภท %s", fs)
		}
		if !nonEmptyStrPtr(raw.AccountCode) {
			return nil, fmt.Errorf("กรุณาระบุรหัสแยกประเภทสำหรับประเภท %s", fs)
		}
		if math.IsNaN(raw.PaidAmount) || math.IsInf(raw.PaidAmount, 0) || toSatang(raw.PaidAmount) <= 0 {
			return nil, fmt.Errorf("จำนวนเงินที่เบิกจ่ายสำหรับประเภท %s ต้องมากกว่า 0 บาท", fs)
		}
		if !nonEmptyStrPtr(raw.AttachmentDirectPayment) && !nonEmptyStrPtr(raw.AttachmentKtbReport) {
			return nil, fmt.Errorf("กรุณาแนบไฟล์รายงานจ่ายตรง / รายงาน KTB สำหรับประเภท %s", fs)
		}

		amtSatang := toSatang(raw.PaidAmount)
		sumSatang += amtSatang

		cleaned = append(cleaned, BillDisbursementDTO{
			ID:                      strings.TrimSpace(raw.ID),
			FundSource:              fs,
			PaymentDate:             raw.PaymentDate,
			CostCenterCode:          trimStrPtr(raw.CostCenterCode),
			BudgetCode:              trimStrPtr(raw.BudgetCode),
			PaymentDocNumber:        trimStrPtr(raw.PaymentDocNumber),
			DocType:                 trimStrPtr(raw.DocType),
			AccountCode:             trimStrPtr(raw.AccountCode),
			PaidAmount:              fromSatang(amtSatang),
			AttachmentDirectPayment: trimStrPtr(raw.AttachmentDirectPayment),
			AttachmentKtbReport:     trimStrPtr(raw.AttachmentKtbReport),
		})
	}

	sort.SliceStable(cleaned, func(i, j int) bool {
		ri, _ := fundSourceRank(cleaned[i].FundSource)
		rj, _ := fundSourceRank(cleaned[j].FundSource)
		return ri < rj
	})
	for i := range cleaned {
		cleaned[i].SortOrder = i
	}

	if invoiceAmount != nil {
		invSatang := toSatang(*invoiceAmount)
		if sumSatang != invSatang {
			diff := invSatang - sumSatang
			if diff > 0 {
				return nil, fmt.Errorf(
					"ผลรวมจำนวนเงินที่เบิกจ่าย (%.2f บาท) น้อยกว่ายอดรวมในใบแจ้งหนี้ (%.2f บาท) ขาดอีก %.2f บาท",
					fromSatang(sumSatang), fromSatang(invSatang), fromSatang(diff),
				)
			}
			return nil, fmt.Errorf(
				"ผลรวมจำนวนเงินที่เบิกจ่าย (%.2f บาท) มากกว่ายอดรวมในใบแจ้งหนี้ (%.2f บาท) เกินอยู่ %.2f บาท",
				fromSatang(sumSatang), fromSatang(invSatang), fromSatang(-diff),
			)
		}
	}

	return cleaned, nil
}

// SummarizeDisbursements computes summary columns for utility_bills from validated disbursements.
func SummarizeDisbursements(items []BillDisbursementDTO) BillDisbursementSummary {
	var out BillDisbursementSummary
	if len(items) == 0 {
		return out
	}

	var totalSatang int64
	sources := make([]string, 0, len(items))
	for _, it := range items {
		totalSatang += toSatang(it.PaidAmount)
		sources = append(sources, it.FundSource)
	}

	primary := items[0]
	out.PaidAmount = fromSatang(totalSatang)
	out.FundSource = strings.Join(sources, ", ")
	out.PaymentDate = primary.PaymentDate
	out.BudgetCode = primary.BudgetCode
	out.PaymentDocNumber = primary.PaymentDocNumber
	out.DocType = primary.DocType
	out.AccountCode = primary.AccountCode
	out.AttachmentDirectPayment = primary.AttachmentDirectPayment
	out.AttachmentKtbReport = primary.AttachmentKtbReport
	return out
}

// BuildLegacyFallbackDisbursement maps a legacy PAID utility_bills row with no child rows
// into a single canonical BillDisbursementDTO.
func BuildLegacyFallbackDisbursement(b *BillDTO) []BillDisbursementDTO {
	if b == nil || strings.ToUpper(strings.TrimSpace(b.PaymentStatus)) != "PAID" {
		return []BillDisbursementDTO{}
	}
	fund := CanonicalFundSources[0]
	if b.FundSource != nil {
		if _, ok := fundSourceRank(*b.FundSource); ok {
			fund = strings.TrimSpace(*b.FundSource)
		}
	}
	paid := 0.0
	if b.PaidAmount != nil {
		paid = fromSatang(toSatang(*b.PaidAmount))
	} else if b.InvoiceAmount != nil {
		paid = fromSatang(toSatang(*b.InvoiceAmount))
	}
	return []BillDisbursementDTO{
		{
			FundSource:              fund,
			PaymentDate:             b.PaymentDate,
			CostCenterCode:          b.DepartmentCostCenter,
			BudgetCode:              b.BudgetCode,
			PaymentDocNumber:        b.PaymentDocNumber,
			DocType:                 b.DocType,
			AccountCode:             b.AccountCode,
			PaidAmount:              paid,
			AttachmentDirectPayment: b.AttachmentDirectPayment,
			AttachmentKtbReport:     b.AttachmentKtbReport,
			SortOrder:               0,
		},
	}
}

func resolveInputDisbursements(
	paymentStatus string,
	invoiceAmount *float64,
	inputItems []BillDisbursementDTO,
	legacy BillDisbursementDTO,
) ([]BillDisbursementDTO, error) {
	if strings.ToUpper(strings.TrimSpace(paymentStatus)) != "PAID" {
		return []BillDisbursementDTO{}, nil
	}
	items := inputItems
	if len(items) == 0 {
		// Backward compatibility for legacy single-disbursement callers
		if strings.TrimSpace(legacy.FundSource) == "" {
			legacy.FundSource = CanonicalFundSources[0]
		}
		if _, ok := fundSourceRank(legacy.FundSource); !ok {
			legacy.FundSource = CanonicalFundSources[0]
		}
		items = []BillDisbursementDTO{legacy}
	}
	return ValidateBillDisbursements(paymentStatus, invoiceAmount, items)
}

func ensureBillDisbursementsSchema(ctx context.Context, pool *pgxpool.Pool) {
	if pool == nil {
		return
	}
	ddlCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	_, _ = pool.Exec(ddlCtx, `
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
		CREATE INDEX IF NOT EXISTS utility_bills_dept_status_period_idx
			ON utility_bills (department_id, payment_status, billing_year, billing_month);
	`)
}

// enforceBudgetSufficiencyTx locks and validates net remaining budget inside tx ONLY for "งบประมาณ" disbursements on PAID bills.
func enforceBudgetSufficiencyTx(
	ctx context.Context,
	tx pgx.Tx,
	balanceSvc *service.BudgetBalanceService,
	departmentID string,
	billingYear int,
	billingMonth int,
	paymentStatus string,
	items []BillDisbursementDTO,
	excludeBillID string,
) error {
	if strings.ToUpper(strings.TrimSpace(paymentStatus)) != "PAID" || len(items) == 0 {
		return nil
	}
	fyBE := service.FiscalYearBEFromBillingPeriod(billingYear, billingMonth)
	for _, item := range items {
		if strings.TrimSpace(item.FundSource) != service.BudgetFundSource {
			continue
		}
		code := ""
		if item.BudgetCode != nil {
			code = strings.TrimSpace(*item.BudgetCode)
		}
		if code == "" {
			return fmt.Errorf("%w: กรุณาระบุรหัสงบประมาณสำหรับประเภทงบประมาณ", service.ErrInsufficientBudget)
		}
		if err := service.AcquireBudgetLockTx(ctx, tx, departmentID, fyBE, code); err != nil {
			return err
		}
		bal, err := balanceSvc.GetCodeBalanceTx(ctx, tx, departmentID, fyBE, code, excludeBillID)
		if err != nil {
			return err
		}
		if err := service.ValidateBudgetSufficiency(code, fyBE, item.PaidAmount, *bal); err != nil {
			return err
		}
	}
	return nil
}

func replaceBillDisbursementsTx(ctx context.Context, tx pgx.Tx, billID string, items []BillDisbursementDTO) error {
	if _, err := tx.Exec(ctx, `DELETE FROM utility_bill_disbursements WHERE bill_id = $1`, billID); err != nil {
		return fmt.Errorf("clear bill disbursements: %w", err)
	}
	for i, item := range items {
		id := item.ID
		if id == "" {
			id = uuid.New().String()
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO utility_bill_disbursements (
				id, bill_id, fund_source, payment_date, cost_center_code,
				budget_code, payment_doc_number, doc_type, account_code,
				paid_amount, attachment_direct_payment, attachment_ktb_report,
				sort_order, created_at, updated_at
			) VALUES (
				$1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NOW(), NOW()
			)
		`, id, billID, item.FundSource, item.PaymentDate, item.CostCenterCode,
			item.BudgetCode, item.PaymentDocNumber, item.DocType, item.AccountCode,
			item.PaidAmount, item.AttachmentDirectPayment, item.AttachmentKtbReport, i,
		); err != nil {
			return fmt.Errorf("insert bill disbursement (%s): %w", item.FundSource, err)
		}
	}
	return nil
}

func hydrateBillDisbursements(ctx context.Context, pool *pgxpool.Pool, bills []BillDTO) {
	if pool == nil || len(bills) == 0 {
		return
	}
	billIDs := make([]string, 0, len(bills))
	for _, b := range bills {
		billIDs = append(billIDs, b.ID)
	}

	rows, err := pool.Query(ctx, `
		SELECT
			id, bill_id, fund_source, payment_date, cost_center_code,
			budget_code, payment_doc_number, doc_type, account_code,
			paid_amount::float8, attachment_direct_payment, attachment_ktb_report, sort_order
		FROM utility_bill_disbursements
		WHERE bill_id = ANY($1)
		ORDER BY bill_id ASC, sort_order ASC, created_at ASC
	`, billIDs)
	byBill := make(map[string][]BillDisbursementDTO)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var billID string
			var d BillDisbursementDTO
			if scanErr := rows.Scan(
				&d.ID, &billID, &d.FundSource, &d.PaymentDate, &d.CostCenterCode,
				&d.BudgetCode, &d.PaymentDocNumber, &d.DocType, &d.AccountCode,
				&d.PaidAmount, &d.AttachmentDirectPayment, &d.AttachmentKtbReport, &d.SortOrder,
			); scanErr == nil {
				d.PaidAmount = fromSatang(toSatang(d.PaidAmount))
				byBill[billID] = append(byBill[billID], d)
			}
		}
	}

	for i := range bills {
		if list, ok := byBill[bills[i].ID]; ok && len(list) > 0 {
			bills[i].Disbursements = list
		} else if strings.ToUpper(strings.TrimSpace(bills[i].PaymentStatus)) == "PAID" {
			bills[i].Disbursements = BuildLegacyFallbackDisbursement(&bills[i])
		} else {
			bills[i].Disbursements = []BillDisbursementDTO{}
		}
	}
}
