package service

import (
	"context"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const BudgetFundSource = "งบประมาณ"

var ErrInsufficientBudget = errors.New("งบประมาณสุทธิคงเหลือไม่เพียงพอ")

type BudgetCodeBalanceDTO struct {
	BudgetCode        string  `json:"budgetCode"`
	BudgetCodeName    string  `json:"budgetCodeName"`
	AllocatedAmount   float64 `json:"allocatedAmount"`
	TransferredAmount float64 `json:"transferredAmount"`
	NetAmount         float64 `json:"netAmount"`
	SpentAmount       float64 `json:"spentAmount"`
	RemainingAmount   float64 `json:"remainingAmount"`
}

type DepartmentBudgetBalancesDTO struct {
	DepartmentID     string                 `json:"departmentId"`
	FiscalYearBE     int                    `json:"fiscalYearBE"`
	TotalAllocated   float64                `json:"totalAllocated"`
	TotalTransferred float64                `json:"totalTransferred"`
	TotalNetBudget   float64                `json:"totalNetBudget"`
	TotalSpent       float64                `json:"totalSpent"`
	TotalRemaining   float64                `json:"totalRemaining"`
	Items            []BudgetCodeBalanceDTO `json:"items"`
}

func moneyToSatang(v float64) int64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return int64(math.Round(v * 100))
}

func satangToMoney(s int64) float64 {
	return float64(s) / 100.0
}

func formatBahtAmount(v float64) string {
	neg := v < 0
	absVal := math.Abs(roundMoney(v))
	whole := int64(math.Floor(absVal))
	frac := int64(math.Round((absVal - float64(whole)) * 100))
	if frac >= 100 {
		whole++
		frac -= 100
	}
	s := fmt.Sprintf("%d", whole)
	var b strings.Builder
	if neg {
		b.WriteByte('-')
	}
	rem := len(s) % 3
	if rem > 0 {
		b.WriteString(s[:rem])
		if len(s) > rem {
			b.WriteByte(',')
		}
	}
	for i := rem; i < len(s); i += 3 {
		if i > rem {
			b.WriteByte(',')
		}
		b.WriteString(s[i : i+3])
	}
	b.WriteString(fmt.Sprintf(".%02d", frac))
	return b.String()
}

// FiscalYearBEFromBillingPeriod converts a bill's (year, month) into the Thai fiscal year (BE).
// Months Oct-Dec (10-12) belong to the following fiscal year.
func FiscalYearBEFromBillingPeriod(billingYear int, billingMonth int) int {
	if billingYear <= 0 {
		now := time.Now()
		be := now.Year() + 543
		if now.Month() >= time.October {
			return be + 1
		}
		return be
	}
	be := billingYear
	if be < 2400 {
		be += 543
	}
	if billingMonth >= 10 {
		return be + 1
	}
	return be
}

// FiscalYearBillingRange returns the inclusive (startYM, endYM) CE year*12+month bounds for a Thai fiscal year BE.
func FiscalYearBillingRange(fyBE int) (int, int) {
	normBE := NormalizeFiscalYearBE(fyBE)
	if normBE <= 0 {
		normBE = FiscalYearBEFromBillingPeriod(0, 0)
	}
	fyCE := normBE - 543
	return (fyCE-1)*12 + 10, fyCE*12 + 9
}

// ValidateBudgetSufficiency checks satang-exact sufficiency of remaining budget for a "งบประมาณ" disbursement.
func ValidateBudgetSufficiency(
	budgetCode string,
	fyBE int,
	requested float64,
	balance BudgetCodeBalanceDTO,
) error {
	reqSatang := moneyToSatang(requested)
	if reqSatang <= 0 {
		return nil
	}
	netSatang := moneyToSatang(balance.NetAmount)
	remSatang := moneyToSatang(balance.RemainingAmount)
	code := strings.TrimSpace(budgetCode)

	if netSatang <= 0 {
		return fmt.Errorf(
			"%w: หน่วยงานยังไม่ได้รับจัดสรรหรือรับโอนงบประมาณสำหรับรหัส %s ปีงบประมาณ พ.ศ. %d (คงเหลือ ฿0.00, ต้องการเบิก ฿%s)",
			ErrInsufficientBudget,
			code,
			fyBE,
			formatBahtAmount(satangToMoney(reqSatang)),
		)
	}
	if reqSatang > remSatang {
		shortfallSatang := reqSatang - remSatang
		return fmt.Errorf(
			"%wสำหรับรหัส %s ปีงบประมาณ พ.ศ. %d (คงเหลือ ฿%s, ต้องการเบิก ฿%s, ขาดอีก ฿%s)",
			ErrInsufficientBudget,
			code,
			fyBE,
			formatBahtAmount(satangToMoney(remSatang)),
			formatBahtAmount(satangToMoney(reqSatang)),
			formatBahtAmount(satangToMoney(shortfallSatang)),
		)
	}
	return nil
}

// AcquireBudgetLockTx acquires a transaction-scoped PostgreSQL advisory lock for (departmentID, fyBE, budgetCode).
func AcquireBudgetLockTx(ctx context.Context, tx pgx.Tx, departmentID string, fyBE int, budgetCode string) error {
	normBE := NormalizeFiscalYearBE(fyBE)
	lockKey := fmt.Sprintf("budget_balance:%s:%d:%s", strings.TrimSpace(departmentID), normBE, strings.TrimSpace(budgetCode))
	_, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, lockKey)
	if err != nil {
		return fmt.Errorf("acquire budget balance lock: %w", err)
	}
	return nil
}

// GetDeptCodeSpentTx computes total PAID "งบประมาณ" spending for one (departmentID, fyBE, budgetCode) inside a transaction.
func GetDeptCodeSpentTx(
	ctx context.Context,
	tx pgx.Tx,
	departmentID string,
	fyBE int,
	budgetCode string,
	excludeBillID string,
) (float64, error) {
	deptID := strings.TrimSpace(departmentID)
	code := strings.TrimSpace(budgetCode)
	if deptID == "" || code == "" {
		return 0, nil
	}
	fyStartYM, fyEndYM := FiscalYearBillingRange(fyBE)
	var spent float64
	err := tx.QueryRow(ctx, `
		WITH split_spent AS (
			SELECT COALESCE(d.paid_amount, 0)::float8 AS amount
			FROM utility_bill_disbursements d
			JOIN utility_bills b ON b.id = d.bill_id
			WHERE b.department_id = $1
			  AND b.payment_status = 'PAID'
			  AND ($6::text = '' OR b.id <> $6)
			  AND b.billing_year > 0 AND b.billing_month BETWEEN 1 AND 12
			  AND ((CASE WHEN b.billing_year > 2400 THEN b.billing_year - 543 ELSE b.billing_year END) * 12 + b.billing_month) BETWEEN $2 AND $3
			  AND TRIM(COALESCE(d.fund_source, '')) = $4
			  AND TRIM(COALESCE(d.budget_code, '')) = $5
		),
		legacy_spent AS (
			SELECT COALESCE(b.paid_amount, b.invoice_amount, 0)::float8 AS amount
			FROM utility_bills b
			WHERE b.department_id = $1
			  AND b.payment_status = 'PAID'
			  AND ($6::text = '' OR b.id <> $6)
			  AND b.billing_year > 0 AND b.billing_month BETWEEN 1 AND 12
			  AND ((CASE WHEN b.billing_year > 2400 THEN b.billing_year - 543 ELSE b.billing_year END) * 12 + b.billing_month) BETWEEN $2 AND $3
			  AND TRIM(COALESCE(b.budget_code, '')) = $5
			  AND (b.fund_source IS NULL OR TRIM(b.fund_source) = '' OR TRIM(b.fund_source) = $4)
			  AND NOT EXISTS (SELECT 1 FROM utility_bill_disbursements d WHERE d.bill_id = b.id)
		)
		SELECT COALESCE(SUM(amount), 0)::float8
		FROM (
			SELECT amount FROM split_spent
			UNION ALL
			SELECT amount FROM legacy_spent
		) combined
	`, deptID, fyStartYM, fyEndYM, BudgetFundSource, code, strings.TrimSpace(excludeBillID)).Scan(&spent)
	if err != nil {
		return 0, fmt.Errorf("query department code spent: %w", err)
	}
	return roundMoney(spent), nil
}

type BudgetBalanceService struct {
	pool *pgxpool.Pool
}

func NewBudgetBalanceService(pool *pgxpool.Pool) *BudgetBalanceService {
	return &BudgetBalanceService{pool: pool}
}

// GetCodeBalanceTx loads net budget, spent amount, and remaining balance for one (dept, fyBE, budgetCode) inside tx.
func (s *BudgetBalanceService) GetCodeBalanceTx(
	ctx context.Context,
	tx pgx.Tx,
	departmentID string,
	fyBE int,
	budgetCode string,
	excludeBillID string,
) (*BudgetCodeBalanceDTO, error) {
	deptID := strings.TrimSpace(departmentID)
	code := strings.TrimSpace(budgetCode)
	normBE := NormalizeFiscalYearBE(fyBE)
	if normBE <= 0 {
		normBE = FiscalYearBEFromBillingPeriod(0, 0)
	}
	fyCE := normBE - 543

	var alloc, trans float64
	var name string
	err := tx.QueryRow(ctx, `
		SELECT
			COALESCE(SUM(b.allocated_amount), 0)::float8,
			COALESCE(SUM(b.transferred_amount), 0)::float8,
			COALESCE(MAX(NULLIF(TRIM(bc.name), '')), MAX(NULLIF(TRIM(b.name), '')), '')
		FROM budgets b
		LEFT JOIN budget_codes bc ON TRIM(bc.code) = TRIM(b.budget_code) AND bc.fiscal_year = $3
		WHERE b.department_id = $1
		  AND b.fiscal_year IN ($2, $3)
		  AND TRIM(b.budget_code) = $4
	`, deptID, fyCE, normBE, code).Scan(&alloc, &trans, &name)
	if err != nil {
		return nil, fmt.Errorf("load code budget totals: %w", err)
	}

	spent, err := GetDeptCodeSpentTx(ctx, tx, deptID, normBE, code, excludeBillID)
	if err != nil {
		return nil, err
	}

	allocSat := moneyToSatang(alloc)
	transSat := moneyToSatang(trans)
	netSat := allocSat + transSat
	spentSat := moneyToSatang(spent)
	remSat := netSat - spentSat

	return &BudgetCodeBalanceDTO{
		BudgetCode:        code,
		BudgetCodeName:    strings.TrimSpace(name),
		AllocatedAmount:   satangToMoney(allocSat),
		TransferredAmount: satangToMoney(transSat),
		NetAmount:         satangToMoney(netSat),
		SpentAmount:       satangToMoney(spentSat),
		RemainingAmount:   satangToMoney(remSat),
	}, nil
}

// GetDepartmentBalances returns full fiscal-year budget balances (totals + per budget code) for one department.
func (s *BudgetBalanceService) GetDepartmentBalances(
	ctx context.Context,
	departmentID string,
	fiscalYear int,
	excludeBillID string,
) (*DepartmentBudgetBalancesDTO, error) {
	deptID := strings.TrimSpace(departmentID)
	normBE := NormalizeFiscalYearBE(fiscalYear)
	if normBE <= 0 {
		normBE = FiscalYearBEFromBillingPeriod(0, 0)
	}
	fyCE := normBE - 543
	fyStartYM, fyEndYM := FiscalYearBillingRange(normBE)

	out := &DepartmentBudgetBalancesDTO{
		DepartmentID: deptID,
		FiscalYearBE: normBE,
		Items:        make([]BudgetCodeBalanceDTO, 0),
	}
	if s == nil || s.pool == nil || deptID == "" {
		return out, nil
	}

	itemMap := make(map[string]*BudgetCodeBalanceDTO)

	// 1. Allocated + Transferred per budget code
	rows, err := s.pool.Query(ctx, `
		SELECT
			TRIM(b.budget_code) AS budget_code,
			COALESCE(MAX(NULLIF(TRIM(bc.name), '')), MAX(NULLIF(TRIM(b.name), '')), '') AS budget_name,
			COALESCE(SUM(b.allocated_amount), 0)::float8,
			COALESCE(SUM(b.transferred_amount), 0)::float8
		FROM budgets b
		LEFT JOIN budget_codes bc ON TRIM(bc.code) = TRIM(b.budget_code) AND bc.fiscal_year = $3
		WHERE b.department_id = $1
		  AND b.fiscal_year IN ($2, $3)
		  AND TRIM(b.budget_code) <> ''
		GROUP BY TRIM(b.budget_code)
	`, deptID, fyCE, normBE)
	if err != nil {
		return nil, fmt.Errorf("load department budgets: %w", err)
	}
	for rows.Next() {
		var code, name string
		var alloc, trans float64
		if scanErr := rows.Scan(&code, &name, &alloc, &trans); scanErr == nil && code != "" {
			allocSat := moneyToSatang(alloc)
			transSat := moneyToSatang(trans)
			netSat := allocSat + transSat
			itemMap[code] = &BudgetCodeBalanceDTO{
				BudgetCode:        code,
				BudgetCodeName:    strings.TrimSpace(name),
				AllocatedAmount:   satangToMoney(allocSat),
				TransferredAmount: satangToMoney(transSat),
				NetAmount:         satangToMoney(netSat),
				RemainingAmount:   satangToMoney(netSat),
			}
		}
	}
	rows.Close()

	// 2. PAID "งบประมาณ" spending per budget code (split + legacy fallback)
	spentRows, err := s.pool.Query(ctx, `
		WITH split_spent AS (
			SELECT
				TRIM(COALESCE(d.budget_code, '')) AS budget_code,
				COALESCE(d.paid_amount, 0)::float8 AS amount
			FROM utility_bill_disbursements d
			JOIN utility_bills b ON b.id = d.bill_id
			WHERE b.department_id = $1
			  AND b.payment_status = 'PAID'
			  AND ($5::text = '' OR b.id <> $5)
			  AND b.billing_year > 0 AND b.billing_month BETWEEN 1 AND 12
			  AND ((CASE WHEN b.billing_year > 2400 THEN b.billing_year - 543 ELSE b.billing_year END) * 12 + b.billing_month) BETWEEN $2 AND $3
			  AND TRIM(COALESCE(d.fund_source, '')) = $4
			  AND TRIM(COALESCE(d.budget_code, '')) <> ''
		),
		legacy_spent AS (
			SELECT
				TRIM(COALESCE(b.budget_code, '')) AS budget_code,
				COALESCE(b.paid_amount, b.invoice_amount, 0)::float8 AS amount
			FROM utility_bills b
			WHERE b.department_id = $1
			  AND b.payment_status = 'PAID'
			  AND ($5::text = '' OR b.id <> $5)
			  AND b.billing_year > 0 AND b.billing_month BETWEEN 1 AND 12
			  AND ((CASE WHEN b.billing_year > 2400 THEN b.billing_year - 543 ELSE b.billing_year END) * 12 + b.billing_month) BETWEEN $2 AND $3
			  AND TRIM(COALESCE(b.budget_code, '')) <> ''
			  AND (b.fund_source IS NULL OR TRIM(b.fund_source) = '' OR TRIM(b.fund_source) = $4)
			  AND NOT EXISTS (SELECT 1 FROM utility_bill_disbursements d WHERE d.bill_id = b.id)
		)
		SELECT budget_code, COALESCE(SUM(amount), 0)::float8
		FROM (
			SELECT budget_code, amount FROM split_spent
			UNION ALL
			SELECT budget_code, amount FROM legacy_spent
		) combined
		GROUP BY budget_code
	`, deptID, fyStartYM, fyEndYM, BudgetFundSource, strings.TrimSpace(excludeBillID))
	if err != nil {
		return nil, fmt.Errorf("load department spent by code: %w", err)
	}
	for spentRows.Next() {
		var code string
		var spent float64
		if scanErr := spentRows.Scan(&code, &spent); scanErr == nil && code != "" {
			it, exists := itemMap[code]
			if !exists {
				it = &BudgetCodeBalanceDTO{BudgetCode: code}
				itemMap[code] = it
			}
			spentSat := moneyToSatang(spent)
			netSat := moneyToSatang(it.NetAmount)
			it.SpentAmount = satangToMoney(spentSat)
			it.RemainingAmount = satangToMoney(netSat - spentSat)
		}
	}
	spentRows.Close()

	var totalAllocSat, totalTransSat, totalNetSat, totalSpentSat int64
	for _, it := range itemMap {
		out.Items = append(out.Items, *it)
		totalAllocSat += moneyToSatang(it.AllocatedAmount)
		totalTransSat += moneyToSatang(it.TransferredAmount)
		totalNetSat += moneyToSatang(it.NetAmount)
		totalSpentSat += moneyToSatang(it.SpentAmount)
	}
	sort.Slice(out.Items, func(i, j int) bool {
		return out.Items[i].BudgetCode < out.Items[j].BudgetCode
	})

	out.TotalAllocated = satangToMoney(totalAllocSat)
	out.TotalTransferred = satangToMoney(totalTransSat)
	out.TotalNetBudget = satangToMoney(totalNetSat)
	out.TotalSpent = satangToMoney(totalSpentSat)
	out.TotalRemaining = satangToMoney(totalNetSat - totalSpentSat)

	return out, nil
}

// GetSpentByDepartmentAndCode returns PAID "งบประมาณ" spending keyed by "deptID|budgetCode" for a fiscal year.
func (s *BudgetBalanceService) GetSpentByDepartmentAndCode(
	ctx context.Context,
	fiscalYear int,
	departmentID string,
) (map[string]float64, error) {
	result := make(map[string]float64)
	if s == nil || s.pool == nil {
		return result, nil
	}
	normBE := NormalizeFiscalYearBE(fiscalYear)
	if normBE <= 0 {
		normBE = FiscalYearBEFromBillingPeriod(0, 0)
	}
	fyStartYM, fyEndYM := FiscalYearBillingRange(normBE)

	rows, err := s.pool.Query(ctx, `
		WITH split_spent AS (
			SELECT
				b.department_id,
				TRIM(COALESCE(d.budget_code, '')) AS budget_code,
				COALESCE(d.paid_amount, 0)::float8 AS amount
			FROM utility_bill_disbursements d
			JOIN utility_bills b ON b.id = d.bill_id
			WHERE b.payment_status = 'PAID'
			  AND ($4::text = '' OR b.department_id = $4)
			  AND b.billing_year > 0 AND b.billing_month BETWEEN 1 AND 12
			  AND ((CASE WHEN b.billing_year > 2400 THEN b.billing_year - 543 ELSE b.billing_year END) * 12 + b.billing_month) BETWEEN $1 AND $2
			  AND TRIM(COALESCE(d.fund_source, '')) = $3
			  AND TRIM(COALESCE(d.budget_code, '')) <> ''
		),
		legacy_spent AS (
			SELECT
				b.department_id,
				TRIM(COALESCE(b.budget_code, '')) AS budget_code,
				COALESCE(b.paid_amount, b.invoice_amount, 0)::float8 AS amount
			FROM utility_bills b
			WHERE b.payment_status = 'PAID'
			  AND ($4::text = '' OR b.department_id = $4)
			  AND b.billing_year > 0 AND b.billing_month BETWEEN 1 AND 12
			  AND ((CASE WHEN b.billing_year > 2400 THEN b.billing_year - 543 ELSE b.billing_year END) * 12 + b.billing_month) BETWEEN $1 AND $2
			  AND TRIM(COALESCE(b.budget_code, '')) <> ''
			  AND (b.fund_source IS NULL OR TRIM(b.fund_source) = '' OR TRIM(b.fund_source) = $3)
			  AND NOT EXISTS (SELECT 1 FROM utility_bill_disbursements d WHERE d.bill_id = b.id)
		)
		SELECT department_id, budget_code, COALESCE(SUM(amount), 0)::float8
		FROM (
			SELECT department_id, budget_code, amount FROM split_spent
			UNION ALL
			SELECT department_id, budget_code, amount FROM legacy_spent
		) combined
		GROUP BY department_id, budget_code
	`, fyStartYM, fyEndYM, BudgetFundSource, strings.TrimSpace(departmentID))
	if err != nil {
		return nil, fmt.Errorf("load spent by department and code: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var deptID, code string
		var amt float64
		if scanErr := rows.Scan(&deptID, &code, &amt); scanErr == nil && deptID != "" && code != "" {
			result[deptID+"|"+code] = roundMoney(amt)
		}
	}
	return result, nil
}
