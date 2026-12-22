package handlers

import (
	"context"
	"math"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/dof/ums-backend/internal/auth"
	"github.com/dof/ums-backend/internal/service"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type MonthlyExpenseDTO struct {
	Month int     `json:"month"`
	Name  string  `json:"name"`
	Total float64 `json:"total"`
	Paid  float64 `json:"paid"`
}

type UtilityBreakdownDTO struct {
	UtilityType string  `json:"utilityType"`
	Total       float64 `json:"total"`
	Count       int     `json:"count"`
}

type TrendDataPointDTO struct {
	Month       string  `json:"month"`
	Electricity float64 `json:"electricity"`
	Water       float64 `json:"water"`
	Phone       float64 `json:"phone"`
	Telecom     float64 `json:"telecom"`
	Postal      float64 `json:"postal"`
}

type StatusDataPointDTO struct {
	Name  string  `json:"name"`
	Value float64 `json:"value"`
	Color string  `json:"color"`
}

type RecentAnomalyDTO struct {
	ID                       string   `json:"id"`
	BillCode                 *string  `json:"billCode,omitempty"`
	DepartmentID             string   `json:"departmentId"`
	DepartmentName           *string  `json:"departmentName,omitempty"`
	DepartmentShortName      *string  `json:"departmentShortName,omitempty"`
	UtilityType              string   `json:"utilityType"`
	BillingMonth             int      `json:"billingMonth"`
	BillingYear              int      `json:"billingYear"`
	Provider                 *string  `json:"provider,omitempty"`
	ServiceNumber            *string  `json:"serviceNumber,omitempty"`
	InvoiceNumber            *string  `json:"invoiceNumber,omitempty"`
	UsageAmount              *float64 `json:"usageAmount,omitempty"`
	InvoiceAmount            *float64 `json:"invoiceAmount,omitempty"`
	PaidAmount               *float64 `json:"paidAmount,omitempty"`
	PaymentStatus            string   `json:"paymentStatus"`
	InvoiceStatus            string   `json:"invoiceStatus"`
	PaymentDocNumber         *string  `json:"paymentDocNumber,omitempty"`
	DocType                  *string  `json:"docType,omitempty"`
	AttachmentReceipt        *string  `json:"attachmentReceipt,omitempty"`
	AttachmentInvoice        *string  `json:"attachmentInvoice,omitempty"`
	IsPendingBillOnly        bool     `json:"isPendingBillOnly"`
	DepositUnitName          *string  `json:"depositUnitName,omitempty"`
	IsReviewed               *bool    `json:"isReviewed,omitempty"`
	AuditStatus              *string  `json:"auditStatus,omitempty"`
	IsManualAnomaly          *bool    `json:"isManualAnomaly,omitempty"`
	ManualAnomalyReason      *string  `json:"manualAnomalyReason,omitempty"`
	ManualAnomalyDetail      *string  `json:"manualAnomalyDetail,omitempty"`
	IsLateReceive            *bool    `json:"isLateReceive,omitempty"`
	IsLatePayment            *bool    `json:"isLatePayment,omitempty"`
	IsOverdueMoreThan2Months *bool    `json:"isOverdueMoreThan2Months,omitempty"`
	IsDisbursementOver2Months *bool   `json:"isDisbursementOver2Months,omitempty"`
	IsWrongMonth             *bool    `json:"isWrongMonth,omitempty"`
	IsPhoneOverLimit         *bool    `json:"isPhoneOverLimit,omitempty"`
	IsPhoneUsageOverLimit    *bool    `json:"isPhoneUsageOverLimit,omitempty"`
	IsWrongBudget            *bool    `json:"isWrongBudget,omitempty"`
	IsDuplicate              *bool    `json:"isDuplicate,omitempty"`
	IsAnomalyExpense         *bool    `json:"isAnomalyExpense,omitempty"`
}

type TopDepartmentDTO struct {
	Name   string  `json:"name"`
	Amount float64 `json:"amount"`
}

type DashboardBudgetCodeItemDTO struct {
	BudgetCode        string  `json:"budgetCode"`
	BudgetCodeName    string  `json:"budgetCodeName"`
	AllocatedAmount   float64 `json:"allocatedAmount"`
	TransferredAmount float64 `json:"transferredAmount"`
	NetAmount         float64 `json:"netAmount"`
	SpentAmount       float64 `json:"spentAmount"`
	RemainingAmount   float64 `json:"remainingAmount"`
}

type DashboardBudgetSummaryDTO struct {
	FiscalYearBE      int                          `json:"fiscalYearBE"`
	AllocatedAmount   float64                      `json:"allocatedAmount"`
	TransferredAmount float64                      `json:"transferredAmount"`
	NetBudget         float64                      `json:"netBudget"`
	PaidAmount        float64                      `json:"paidAmount"`
	PendingAmount     float64                      `json:"pendingAmount"`
	SpentAmount       float64                      `json:"spentAmount"`
	RemainingAmount   float64                      `json:"remainingAmount"`
	UtilizationPct    float64                      `json:"utilizationPct"`
	Status            string                       `json:"status"` // HEALTHY, WARNING, OVER_BUDGET, NO_BUDGET
	Items             []DashboardBudgetCodeItemDTO `json:"items"`
}

func roundDashboardMoney(v float64) float64 {
	return math.Round(v*100) / 100
}

// ComputeDashboardBudgetSummary computes fiscal-year budget totals, per-code balances, and alert status.
func ComputeDashboardBudgetSummary(
	fiscalYearBE int,
	rows []DashboardBudgetCodeItemDTO,
	paidAmount float64,
	pendingAmount float64,
	spentByCode map[string]float64,
) DashboardBudgetSummaryDTO {
	out := DashboardBudgetSummaryDTO{
		FiscalYearBE:  fiscalYearBE,
		PaidAmount:    roundDashboardMoney(paidAmount),
		PendingAmount: roundDashboardMoney(pendingAmount),
		SpentAmount:   roundDashboardMoney(paidAmount + pendingAmount),
		Items:         make([]DashboardBudgetCodeItemDTO, 0, len(rows)),
	}

	for _, r := range rows {
		alloc := roundDashboardMoney(r.AllocatedAmount)
		trans := roundDashboardMoney(r.TransferredAmount)
		net := roundDashboardMoney(alloc + trans)
		spent := 0.0
		if spentByCode != nil {
			spent = roundDashboardMoney(spentByCode[strings.TrimSpace(r.BudgetCode)])
		}
		item := DashboardBudgetCodeItemDTO{
			BudgetCode:        strings.TrimSpace(r.BudgetCode),
			BudgetCodeName:    strings.TrimSpace(r.BudgetCodeName),
			AllocatedAmount:   alloc,
			TransferredAmount: trans,
			NetAmount:         net,
			SpentAmount:       spent,
			RemainingAmount:   roundDashboardMoney(net - spent),
		}
		out.Items = append(out.Items, item)
		out.AllocatedAmount = roundDashboardMoney(out.AllocatedAmount + alloc)
		out.TransferredAmount = roundDashboardMoney(out.TransferredAmount + trans)
	}

	sort.Slice(out.Items, func(i, j int) bool {
		return out.Items[i].BudgetCode < out.Items[j].BudgetCode
	})

	out.NetBudget = roundDashboardMoney(out.AllocatedAmount + out.TransferredAmount)
	out.RemainingAmount = roundDashboardMoney(out.NetBudget - out.SpentAmount)

	if out.NetBudget <= 0 {
		out.Status = "NO_BUDGET"
		out.UtilizationPct = 0
		return out
	}

	pct := math.Round((out.SpentAmount/out.NetBudget)*1000) / 10
	out.UtilizationPct = pct
	switch {
	case out.SpentAmount >= out.NetBudget-0.0001 || pct >= 100:
		out.Status = "OVER_BUDGET"
	case pct >= 80:
		out.Status = "WARNING"
	default:
		out.Status = "HEALTHY"
	}
	return out
}

type DashboardSummaryOutput struct {
	Body struct {
		Scope                     string                `json:"scope"`
		Period                    string                `json:"period"`
		IsAdmin                   bool                  `json:"isAdmin"`
		DepartmentName            string                `json:"departmentName"`
		DepartmentShortName       string                `json:"departmentShortName"`
		TotalInvoicesCurrentMonth int                   `json:"totalInvoicesCurrentMonth"`
		TotalPendingBills         int                   `json:"totalPendingBills"`
		TotalPaidCurrentMonth     float64               `json:"totalPaidCurrentMonth"`
		TotalPaidBills            int                   `json:"totalPaidBills"`
		TotalAnomalies            int                   `json:"totalAnomalies"`
		RecentAnomalies           []RecentAnomalyDTO    `json:"recentAnomalies"`
		TopDepartments            []TopDepartmentDTO    `json:"topDepartments"`
		TrendData                 []TrendDataPointDTO   `json:"trendData"`
		StatusData                []StatusDataPointDTO       `json:"statusData"`
		ServiceStatusData         []StatusDataPointDTO       `json:"serviceStatusData"`
		BudgetSummary             *DashboardBudgetSummaryDTO `json:"budgetSummary,omitempty"`

		// Legacy / backward-compatible fields
		TotalAmount               float64               `json:"totalAmount"`
		PaidAmount                float64               `json:"paidAmount"`
		PendingAmount             float64               `json:"pendingAmount"`
		TotalBills                int                   `json:"totalBills"`
		AuditIssuesCount          int                   `json:"auditIssuesCount"`
		MonthlyTrends             []MonthlyExpenseDTO   `json:"monthlyTrends"`
		UtilityBreakdowns         []UtilityBreakdownDTO `json:"utilityBreakdowns"`
	} `json:"body"`
}

var thaiMonthFullNames = []string{
	"", "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
	"กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม",
}

var thaiMonthShortNames = []string{
	"ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.",
	"ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค.",
}

func RegisterDashboardRoutes(api huma.API, pool *pgxpool.Pool) {
	huma.Register(api, huma.Operation{
		OperationID: "getDashboardSummary",
		Method:      http.MethodGet,
		Path:        "/api/dashboard/summary",
		Summary:     "Get executive dashboard statistics and chart trends",
		Tags:        []string{"Dashboard"},
	}, func(ctx context.Context, input *struct {
		Scope        string `query:"scope" doc:"Scope of stats: 'department' or 'all'" default:"department"`
		DepartmentID string `query:"departmentId" doc:"Optional target department ID"`
		FiscalYear   int    `query:"fiscalYear" doc:"Fiscal Year filter"`
		Period       string `query:"period" doc:"Time period: '1m', '3m', '6m', '12m'" default:"1m"`
	}) (*DashboardSummaryOutput, error) {
		out := &DashboardSummaryOutput{}

		// Determine user role and permissions
		user, hasUser := auth.UserFromContext(ctx)
		isAdmin := false
		userDepartmentID := ""
		if hasUser && user != nil {
			userDepartmentID = user.DepartmentID
			if user.Role == "admin" || user.Role == "auditor" || user.Role == "strategy_finance" || user.Role == "central_staff" {
				isAdmin = true
			}
		}

		scope := input.Scope
		if scope != "all" {
			scope = "department"
		}
		if scope == "all" && !isAdmin {
			// If not admin and requesting all, fallback to department scope if user has department
			if userDepartmentID != "" {
				scope = "department"
			}
		}
		out.Body.Scope = scope
		out.Body.IsAdmin = isAdmin

		var targetDeptID string
		deptName := "ภาพรวมทุกหน่วยงาน (292 หน่วยงาน)"
		deptShortName := "ภาพรวมทั้งกรม"

		if scope == "department" {
			if input.DepartmentID != "" && isAdmin {
				targetDeptID = input.DepartmentID
			} else if userDepartmentID != "" {
				targetDeptID = userDepartmentID
			}

			if targetDeptID == "" {
				// Fallback to department with most bills, or first department
				_ = pool.QueryRow(ctx, `
					SELECT d.id, d.full_name, COALESCE(d.short_name, '') 
					FROM departments d 
					JOIN utility_bills b ON b.department_id = d.id 
					GROUP BY d.id, d.full_name, d.short_name 
					ORDER BY COUNT(b.id) DESC 
					LIMIT 1
				`).Scan(&targetDeptID, &deptName, &deptShortName)

				if targetDeptID == "" {
					_ = pool.QueryRow(ctx, "SELECT id, full_name, COALESCE(short_name, '') FROM departments ORDER BY id ASC LIMIT 1").Scan(
						&targetDeptID, &deptName, &deptShortName,
					)
				}
			} else {
				_ = pool.QueryRow(ctx, "SELECT full_name, COALESCE(short_name, '') FROM departments WHERE id = $1", targetDeptID).Scan(
					&deptName, &deptShortName,
				)
			}
		}

		out.Body.DepartmentName = deptName
		out.Body.DepartmentShortName = deptShortName

		// Determine period and month count
		period := input.Period
		if period == "" {
			period = "1m"
		}
		months := 1
		switch period {
		case "3m", "3":
			months = 3
			period = "3m"
		case "6m", "6":
			months = 6
			period = "6m"
		case "12m", "12":
			months = 12
			period = "12m"
		default:
			months = 1
			period = "1m"
		}
		out.Body.Period = period

		// Current billing period
		now := time.Now()
		currentMonth := int(now.Month())
		currentYear := now.Year()
		if input.FiscalYear > 0 {
			currentYear = input.FiscalYear
		}
		effectiveYear := currentYear
		effectiveMonth := currentMonth

		startMonth := effectiveMonth - (months - 1)
		startYear := effectiveYear
		for startMonth <= 0 {
			startMonth += 12
			startYear -= 1
		}
		startVal := startYear*12 + startMonth
		endVal := effectiveYear*12 + effectiveMonth

		// 1. KPI: บิลบันทึกเข้าระบบ
		if scope == "all" {
			_ = pool.QueryRow(ctx, `
				SELECT COUNT(*) FROM utility_bills 
				WHERE (billing_year * 12 + billing_month) BETWEEN $1 AND $2
			`, startVal, endVal).Scan(&out.Body.TotalInvoicesCurrentMonth)
		} else {
			_ = pool.QueryRow(ctx, `
				SELECT COUNT(*) FROM utility_bills 
				WHERE (billing_year * 12 + billing_month) BETWEEN $1 AND $2 AND department_id = $3
			`, startVal, endVal, targetDeptID).Scan(&out.Body.TotalInvoicesCurrentMonth)
		}

		// 2. KPI: เบิกจ่ายแล้ว
		if scope == "all" {
			_ = pool.QueryRow(ctx, `
				SELECT COUNT(*), COALESCE(SUM(paid_amount), 0) FROM utility_bills 
				WHERE payment_status = 'PAID' AND (billing_year * 12 + billing_month) BETWEEN $1 AND $2
			`, startVal, endVal).Scan(&out.Body.TotalPaidBills, &out.Body.TotalPaidCurrentMonth)
		} else {
			_ = pool.QueryRow(ctx, `
				SELECT COUNT(*), COALESCE(SUM(paid_amount), 0) FROM utility_bills 
				WHERE payment_status = 'PAID' AND (billing_year * 12 + billing_month) BETWEEN $1 AND $2 AND department_id = $3
			`, startVal, endVal, targetDeptID).Scan(&out.Body.TotalPaidBills, &out.Body.TotalPaidCurrentMonth)
		}

		// 3. KPI: ค้างชำระ (สะสมรวมทั้งระบบ ไม่ขึ้นกับช่วงเวลาเดือน)
		if scope == "all" {
			_ = pool.QueryRow(ctx, `
				SELECT 
					COUNT(*),
					COALESCE(SUM(COALESCE(invoice_amount, estimated_amount, 0)), 0)
				FROM utility_bills 
				WHERE payment_status = 'PENDING'
			`).Scan(&out.Body.TotalPendingBills, &out.Body.PendingAmount)
		} else {
			_ = pool.QueryRow(ctx, `
				SELECT 
					COUNT(*),
					COALESCE(SUM(COALESCE(invoice_amount, estimated_amount, 0)), 0)
				FROM utility_bills 
				WHERE payment_status = 'PENDING' AND department_id = $1
			`, targetDeptID).Scan(&out.Body.TotalPendingBills, &out.Body.PendingAmount)
		}

		// 4. KPI: ตรวจสอบพบความผิดปกติ (Unreviewed anomalies in period)
		anomalyQuery := `
			SELECT COUNT(DISTINCT b.id)
			FROM utility_bills b
			LEFT JOIN audits a ON b.id = a.utility_bill_id
			WHERE (
				a.is_manual_anomaly = true OR a.is_late_receive = true OR a.is_late_payment = true OR
				a.is_overdue_more_than_2_months = true OR a.is_disbursement_over_2_months = true OR
				a.is_wrong_month = true OR a.is_phone_over_limit = true OR a.is_phone_usage_over_limit = true OR
				a.is_wrong_budget = true OR a.is_duplicate = true OR a.is_anomaly_expense = true
			) AND (b.is_reviewed = false OR b.is_reviewed IS NULL)
			AND (b.billing_year * 12 + b.billing_month) BETWEEN $1 AND $2
		`
		if scope == "all" {
			_ = pool.QueryRow(ctx, anomalyQuery, startVal, endVal).Scan(&out.Body.TotalAnomalies)
		} else {
			_ = pool.QueryRow(ctx, anomalyQuery+" AND b.department_id = $3", startVal, endVal, targetDeptID).Scan(&out.Body.TotalAnomalies)
		}

		// 5. Recent Anomalies Table (Top 5 in period)
		recentQuery := `
			SELECT 
				b.id,
				b.bill_code,
				b.department_id,
				COALESCE(d.full_name, 'ไม่ระบุ'),
				d.short_name,
				b.utility_type,
				b.billing_month,
				b.billing_year,
				b.provider,
				b.service_number,
				b.invoice_number,
				b.usage_amount,
				b.invoice_amount,
				b.paid_amount,
				COALESCE(b.payment_status, 'PENDING'),
				COALESCE(b.invoice_status, 'RECEIVED'),
				b.payment_doc_number,
				b.doc_type,
				b.attachment_receipt,
				b.attachment_invoice,
				COALESCE(b.is_pending_bill_only, false),
				dep.full_name,
				b.is_reviewed,
				COALESCE(a.status, 'PENDING_CORRECTION'),
				a.is_manual_anomaly,
				a.manual_anomaly_reason,
				a.manual_anomaly_detail,
				a.is_late_receive,
				a.is_late_payment,
				a.is_overdue_more_than_2_months,
				a.is_disbursement_over_2_months,
				a.is_wrong_month,
				a.is_phone_over_limit,
				a.is_phone_usage_over_limit,
				a.is_wrong_budget,
				a.is_duplicate,
				a.is_anomaly_expense
			FROM utility_bills b
			LEFT JOIN departments d ON b.department_id = d.id
			LEFT JOIN departments dep ON b.deposit_unit_id = dep.id
			LEFT JOIN audits a ON b.id = a.utility_bill_id
			WHERE (
				a.is_manual_anomaly = true OR a.is_late_receive = true OR a.is_late_payment = true OR
				a.is_overdue_more_than_2_months = true OR a.is_disbursement_over_2_months = true OR
				a.is_wrong_month = true OR a.is_phone_over_limit = true OR a.is_phone_usage_over_limit = true OR
				a.is_wrong_budget = true OR a.is_duplicate = true OR a.is_anomaly_expense = true
			) AND (b.is_reviewed = false OR b.is_reviewed IS NULL)
			AND (b.billing_year * 12 + b.billing_month) BETWEEN $1 AND $2
		`
		var rRows pgx.Rows
		var rErr error
		if scope == "all" {
			rRows, rErr = pool.Query(ctx, recentQuery+" ORDER BY b.created_at DESC LIMIT 5", startVal, endVal)
		} else {
			rRows, rErr = pool.Query(ctx, recentQuery+" AND b.department_id = $3 ORDER BY b.created_at DESC LIMIT 5", startVal, endVal, targetDeptID)
		}
		if rErr == nil {
			defer rRows.Close()
			for rRows.Next() {
				var an RecentAnomalyDTO
				if err := rRows.Scan(
					&an.ID, &an.BillCode, &an.DepartmentID, &an.DepartmentName, &an.DepartmentShortName,
					&an.UtilityType, &an.BillingMonth, &an.BillingYear,
					&an.Provider, &an.ServiceNumber, &an.InvoiceNumber, &an.UsageAmount,
					&an.InvoiceAmount, &an.PaidAmount, &an.PaymentStatus, &an.InvoiceStatus,
					&an.PaymentDocNumber, &an.DocType, &an.AttachmentReceipt, &an.AttachmentInvoice,
					&an.IsPendingBillOnly, &an.DepositUnitName, &an.IsReviewed, &an.AuditStatus,
					&an.IsManualAnomaly, &an.ManualAnomalyReason, &an.ManualAnomalyDetail,
					&an.IsLateReceive, &an.IsLatePayment, &an.IsOverdueMoreThan2Months, &an.IsDisbursementOver2Months,
					&an.IsWrongMonth, &an.IsPhoneOverLimit, &an.IsPhoneUsageOverLimit,
					&an.IsWrongBudget, &an.IsDuplicate, &an.IsAnomalyExpense,
				); err == nil {
					out.Body.RecentAnomalies = append(out.Body.RecentAnomalies, an)
				}
			}
		}
		if out.Body.RecentAnomalies == nil {
			out.Body.RecentAnomalies = []RecentAnomalyDTO{}
		}

		// 6. Top 5 Departments (Consolidated scope only)
		out.Body.TopDepartments = []TopDepartmentDTO{}
		if scope == "all" {
			topQuery := `
				SELECT d.full_name, COALESCE(SUM(b.paid_amount), 0) AS total_paid
				FROM utility_bills b
				INNER JOIN departments d ON b.department_id = d.id
				WHERE b.payment_status = 'PAID' AND (b.billing_year * 12 + b.billing_month) BETWEEN $1 AND $2
				GROUP BY d.id, d.full_name
				ORDER BY total_paid DESC
				LIMIT 5
			`
			tRows, tErr := pool.Query(ctx, topQuery, startVal, endVal)
			if tErr == nil {
				defer tRows.Close()
				for tRows.Next() {
					var top TopDepartmentDTO
					if tRows.Scan(&top.Name, &top.Amount) == nil {
						out.Body.TopDepartments = append(out.Body.TopDepartments, top)
					}
				}
			}
		}

		// 7. Trend Data (12 Months by Utility Type)
		out.Body.TrendData = []TrendDataPointDTO{}
		for i := 11; i >= 0; i-- {
			m := effectiveMonth - i
			y := effectiveYear
			for m <= 0 {
				m += 12
				y -= 1
			}

			pt := TrendDataPointDTO{
				Month: thaiMonthShortNames[m-1],
			}

			tQuery := `
				SELECT utility_type, COALESCE(SUM(paid_amount), 0)
				FROM utility_bills
				WHERE billing_month = $1 AND billing_year = $2 AND payment_status = 'PAID'
			`
			var tRows pgx.Rows
			var tErr error
			if scope == "all" {
				tRows, tErr = pool.Query(ctx, tQuery+" GROUP BY utility_type", m, y)
			} else {
				tRows, tErr = pool.Query(ctx, tQuery+" AND department_id = $3 GROUP BY utility_type", m, y, targetDeptID)
			}
			if tErr == nil {
				for tRows.Next() {
					var uType string
					var amount float64
					if tRows.Scan(&uType, &amount) == nil {
						switch uType {
						case "ค่าไฟฟ้า":
							pt.Electricity += amount
						case "ค่าประปา&น้ำบาดาล", "ค่าน้ำประปา":
							pt.Water += amount
						case "ค่าโทรศัพท์":
							pt.Phone += amount
						case "ค่าสื่อสาร&โทรคมนาคม", "ค่าบริการสื่อสารและโทรคมนาคม":
							pt.Telecom += amount
						case "ค่าบริการไปรษณีย์", "ค่าไปรษณีย์":
							pt.Postal += amount
						}
					}
				}
				tRows.Close()
			}
			out.Body.TrendData = append(out.Body.TrendData, pt)
		}

		// 8. Status Data (Pie Chart: เบิกจ่ายแล้ว vs ค้างชำระ ในช่วงเวลาที่เลือก)
		var paidCount, pendingCount int
		if scope == "all" {
			_ = pool.QueryRow(ctx, "SELECT COUNT(*) FROM utility_bills WHERE payment_status = 'PAID' AND (billing_year * 12 + billing_month) BETWEEN $1 AND $2", startVal, endVal).Scan(&paidCount)
			_ = pool.QueryRow(ctx, "SELECT COUNT(*) FROM utility_bills WHERE payment_status = 'PENDING' AND (billing_year * 12 + billing_month) BETWEEN $1 AND $2", startVal, endVal).Scan(&pendingCount)
		} else {
			_ = pool.QueryRow(ctx, "SELECT COUNT(*) FROM utility_bills WHERE payment_status = 'PAID' AND department_id = $1 AND (billing_year * 12 + billing_month) BETWEEN $2 AND $3", targetDeptID, startVal, endVal).Scan(&paidCount)
			_ = pool.QueryRow(ctx, "SELECT COUNT(*) FROM utility_bills WHERE payment_status = 'PENDING' AND department_id = $1 AND (billing_year * 12 + billing_month) BETWEEN $2 AND $3", targetDeptID, startVal, endVal).Scan(&pendingCount)
		}
		out.Body.StatusData = []StatusDataPointDTO{
			{Name: "เบิกจ่ายแล้ว", Value: float64(paidCount), Color: "var(--chart-2)"},
			{Name: "ค้างชำระ", Value: float64(pendingCount), Color: "var(--chart-4)"},
		}

		// 8.2 Service Status Data (Pie Chart: สถานะหมายเลขที่บันทึกเข้าระบบและยังไม่ได้บันทึกเข้าระบบ)
		var recordedCount, unrecordedCount int
		serviceStatusQuery := `
			WITH active_s AS (
				SELECT DISTINCT department_id, utility_type, service_number
				FROM department_services
				WHERE is_active = true
					AND ($3::text = '' OR department_id = $3)
			),
			period_b AS (
				SELECT DISTINCT department_id, utility_type, service_number
				FROM utility_bills
				WHERE (billing_year * 12 + billing_month) BETWEEN $1 AND $2
					AND ($3::text = '' OR department_id = $3)
			)
			SELECT 
				(SELECT COUNT(*) FROM period_b) AS recorded_count,
				(SELECT COUNT(*) FROM active_s s WHERE NOT EXISTS (
					SELECT 1 FROM period_b b 
					WHERE b.department_id = s.department_id 
						AND b.utility_type = s.utility_type 
						AND b.service_number = s.service_number
				)) AS unrecorded_count
		`
		var sDeptParam string
		if scope == "department" && targetDeptID != "" {
			sDeptParam = targetDeptID
		}
		_ = pool.QueryRow(ctx, serviceStatusQuery, startVal, endVal, sDeptParam).Scan(&recordedCount, &unrecordedCount)

		out.Body.ServiceStatusData = []StatusDataPointDTO{
			{Name: "บันทึกเข้าระบบแล้ว", Value: float64(recordedCount), Color: "var(--chart-1)"},
			{Name: "ยังไม่ได้บันทึกเข้าระบบ", Value: float64(unrecordedCount), Color: "var(--chart-3)"},
		}

		// 9. Legacy Totals & Monthly Trends (Backward compatibility)
		totQuery := `
			SELECT 
				COALESCE(SUM(invoice_amount), 0),
				COALESCE(SUM(paid_amount), 0),
				COALESCE(SUM(CASE WHEN payment_status = 'PENDING' THEN COALESCE(invoice_amount, estimated_amount, 0) ELSE 0 END), 0),
				COUNT(*)
			FROM utility_bills
			WHERE 1=1
		`
		if scope == "department" && targetDeptID != "" {
			totQuery += " AND department_id = '" + targetDeptID + "'"
		}
		_ = pool.QueryRow(ctx, totQuery).Scan(
			&out.Body.TotalAmount, &out.Body.PaidAmount, &out.Body.PendingAmount, &out.Body.TotalBills,
		)
		out.Body.AuditIssuesCount = out.Body.TotalAnomalies

		for m := 1; m <= 12; m++ {
			out.Body.MonthlyTrends = append(out.Body.MonthlyTrends, MonthlyExpenseDTO{
				Month: m,
				Name:  thaiMonthFullNames[m],
				Total: 0,
				Paid:  0,
			})
		}

		// 10. Fiscal Year Budget Summary (aligned with Thai fiscal year Oct-Sep)
		fyBE := defaultThaiFiscalYearBE()
		if input.FiscalYear > 0 {
			if norm := service.NormalizeFiscalYearBE(input.FiscalYear); norm > 0 {
				fyBE = norm
			}
		}
		fyCE := fyBE - 543
		fyStartYM := (fyCE-1)*12 + 10
		fyEndYM := fyCE*12 + 9

		budgetDeptParam := ""
		if scope == "department" && targetDeptID != "" {
			budgetDeptParam = targetDeptID
		}

		budgetRows, bErr := pool.Query(ctx, `
			SELECT
				TRIM(b.budget_code) AS budget_code,
				COALESCE(MAX(NULLIF(TRIM(bc.name), '')), MAX(NULLIF(TRIM(b.name), '')), '') AS budget_name,
				COALESCE(SUM(b.allocated_amount), 0)::float8,
				COALESCE(SUM(b.transferred_amount), 0)::float8
			FROM budgets b
			LEFT JOIN budget_codes bc ON TRIM(bc.code) = TRIM(b.budget_code) AND bc.fiscal_year = $2
			WHERE b.fiscal_year IN ($1, $2)
			  AND ($3::text = '' OR b.department_id = $3)
			  AND TRIM(b.budget_code) <> ''
			GROUP BY TRIM(b.budget_code)
		`, fyCE, fyBE, budgetDeptParam)
		codeItems := make([]DashboardBudgetCodeItemDTO, 0)
		if bErr == nil {
			for budgetRows.Next() {
				var it DashboardBudgetCodeItemDTO
				if budgetRows.Scan(&it.BudgetCode, &it.BudgetCodeName, &it.AllocatedAmount, &it.TransferredAmount) == nil {
					codeItems = append(codeItems, it)
				}
			}
			budgetRows.Close()
		}

		var fyPaid, fyPending float64
		_ = pool.QueryRow(ctx, `
			WITH split_budget_paid AS (
				SELECT COALESCE(d.paid_amount, 0)::float8 AS amount
				FROM utility_bill_disbursements d
				JOIN utility_bills b ON b.id = d.bill_id
				WHERE b.payment_status = 'PAID'
				  AND b.billing_year > 0 AND b.billing_month BETWEEN 1 AND 12
				  AND ((CASE WHEN b.billing_year > 2400 THEN b.billing_year - 543 ELSE b.billing_year END) * 12 + b.billing_month) BETWEEN $1 AND $2
				  AND ($3::text = '' OR b.department_id = $3)
				  AND TRIM(COALESCE(d.fund_source, '')) = $4
			),
			legacy_budget_paid AS (
				SELECT COALESCE(b.paid_amount, b.invoice_amount, 0)::float8 AS amount
				FROM utility_bills b
				WHERE b.payment_status = 'PAID'
				  AND b.billing_year > 0 AND b.billing_month BETWEEN 1 AND 12
				  AND ((CASE WHEN b.billing_year > 2400 THEN b.billing_year - 543 ELSE b.billing_year END) * 12 + b.billing_month) BETWEEN $1 AND $2
				  AND ($3::text = '' OR b.department_id = $3)
				  AND (b.fund_source IS NULL OR TRIM(b.fund_source) = '' OR TRIM(b.fund_source) = $4)
				  AND NOT EXISTS (SELECT 1 FROM utility_bill_disbursements d WHERE d.bill_id = b.id)
			)
			SELECT
				COALESCE((SELECT SUM(amount) FROM split_budget_paid), 0)::float8 + COALESCE((SELECT SUM(amount) FROM legacy_budget_paid), 0)::float8,
				COALESCE((
					SELECT SUM(COALESCE(invoice_amount, estimated_amount, 0))
					FROM utility_bills
					WHERE payment_status <> 'PAID'
					  AND billing_year > 0 AND billing_month BETWEEN 1 AND 12
					  AND ((CASE WHEN billing_year > 2400 THEN billing_year - 543 ELSE billing_year END) * 12 + billing_month) BETWEEN $1 AND $2
					  AND ($3::text = '' OR department_id = $3)
				), 0)::float8
		`, fyStartYM, fyEndYM, budgetDeptParam, service.BudgetFundSource).Scan(&fyPaid, &fyPending)

		spentByCode := make(map[string]float64)
		codeSpentRows, csErr := pool.Query(ctx, `
			WITH split_spent AS (
				SELECT
					TRIM(COALESCE(d.budget_code, '')) AS budget_code,
					COALESCE(d.paid_amount, 0)::float8 AS amount
				FROM utility_bill_disbursements d
				JOIN utility_bills b ON b.id = d.bill_id
				WHERE b.payment_status = 'PAID'
				  AND b.billing_year > 0 AND b.billing_month BETWEEN 1 AND 12
				  AND ((CASE WHEN b.billing_year > 2400 THEN b.billing_year - 543 ELSE b.billing_year END) * 12 + b.billing_month) BETWEEN $1 AND $2
				  AND ($3::text = '' OR b.department_id = $3)
				  AND TRIM(COALESCE(d.fund_source, '')) = $4
				  AND TRIM(COALESCE(d.budget_code, '')) <> ''
			),
			legacy_spent AS (
				SELECT
					TRIM(COALESCE(b.budget_code, '')) AS budget_code,
					COALESCE(b.paid_amount, b.invoice_amount, 0)::float8 AS amount
				FROM utility_bills b
				WHERE b.payment_status = 'PAID'
				  AND b.billing_year > 0 AND b.billing_month BETWEEN 1 AND 12
				  AND ((CASE WHEN b.billing_year > 2400 THEN b.billing_year - 543 ELSE b.billing_year END) * 12 + b.billing_month) BETWEEN $1 AND $2
				  AND ($3::text = '' OR b.department_id = $3)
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
		`, fyStartYM, fyEndYM, budgetDeptParam, service.BudgetFundSource)
		if csErr == nil {
			for codeSpentRows.Next() {
				var c string
				var amt float64
				if codeSpentRows.Scan(&c, &amt) == nil && c != "" {
					spentByCode[c] = amt
				}
			}
			codeSpentRows.Close()
		}

		budgetSummary := ComputeDashboardBudgetSummary(fyBE, codeItems, fyPaid, fyPending, spentByCode)
		out.Body.BudgetSummary = &budgetSummary

		return out, nil
	})
}

