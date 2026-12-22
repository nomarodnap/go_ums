package service

import (
	"context"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	TransferDirAllocate  = "ALLOCATE_TO_CHILD"
	TransferDirRecall    = "RECALL_FROM_CHILD"
	TransferStatusActive = "ACTIVE"
	TransferStatusVoided = "VOIDED"
)

var (
	ErrTransferDBUnavailable     = errors.New("ฐานข้อมูลไม่พร้อมใช้งาน")
	ErrTransferInvalidInput      = errors.New("ข้อมูลการโอนงบประมาณไม่ถูกต้อง")
	ErrTransferForbidden         = errors.New("ไม่มีสิทธิ์ดำเนินการโอนงบประมาณในหน่วยงานนี้")
	ErrTransferNotFound          = errors.New("ไม่พบรายการโอนงบประมาณที่ระบุ")
	ErrTransferConflict          = errors.New("ไม่สามารถดำเนินการได้เนื่องจากสถานะหรือยอดคงเหลือไม่รองรับ")
	ErrTransferInsufficientFunds = errors.New("งบประมาณคงเหลือไม่เพียงพอสำหรับการโอน")
)

type TransferChildState struct {
	ID       string
	ParentID string
	IsActive bool
}

type TransferLedgerEntry struct {
	ParentDepartmentID string
	ChildDepartmentID  string
	Direction          string
	Amount             float64
	Status             string
}

type TransferParentDepartment struct {
	ID         string `json:"id"`
	ShortName  string `json:"shortName"`
	FullName   string `json:"fullName"`
	ChildCount int    `json:"childCount"`
}

type TransferParentsResult struct {
	CanSelectAnyParent bool                       `json:"canSelectAnyParent"`
	Parents            []TransferParentDepartment `json:"parents"`
}

type TransferBudgetCodeSummary struct {
	BudgetCode        string  `json:"budgetCode"`
	BudgetCodeName    string  `json:"budgetCodeName"`
	AllocatedAmount   float64 `json:"allocatedAmount"`
	TransferredAmount float64 `json:"transferredAmount"`
	NetAmount         float64 `json:"netAmount"`
	SpentAmount       float64 `json:"spentAmount"`
	RemainingAmount   float64 `json:"remainingAmount"`
}

type TransferChildRow struct {
	ID                     string  `json:"id"`
	ShortName              string  `json:"shortName"`
	FullName               string  `json:"fullName"`
	Province               string  `json:"province"`
	IsActive               bool    `json:"isActive"`
	AllocatedAmount        float64 `json:"allocatedAmount"`
	TransferredFromParent  float64 `json:"transferredFromParent"`
	OtherTransferredAmount float64 `json:"otherTransferredAmount"`
	NetAmount              float64 `json:"netAmount"`
	SpentAmount            float64 `json:"spentAmount"`
	RemainingAmount        float64 `json:"remainingAmount"`
}

type TransferWorkspaceResult struct {
	FiscalYear         int                         `json:"fiscalYear"`
	Parent             TransferParentDepartment    `json:"parent"`
	BudgetCodes        []TransferBudgetCodeSummary `json:"budgetCodes"`
	SelectedBudgetCode string                      `json:"selectedBudgetCode"`
	Summary            *TransferBudgetCodeSummary  `json:"summary,omitempty"`
	Children           []TransferChildRow          `json:"children"`
}

type AllocateToChildItemInput struct {
	ChildDepartmentID string  `json:"childDepartmentId"`
	Amount            float64 `json:"amount"`
}

type BatchAllocateInput struct {
	FiscalYear         int                        `json:"fiscalYear"`
	ParentDepartmentID string                     `json:"parentDepartmentId"`
	BudgetCode         string                     `json:"budgetCode"`
	Note               string                     `json:"note"`
	Items              []AllocateToChildItemInput `json:"items"`
	CreatedBy          string                     `json:"-"`
}

type TransferRecordDTO struct {
	ID                   string     `json:"id"`
	BatchID              string     `json:"batchId"`
	FiscalYear           int        `json:"fiscalYear"`
	BudgetCode           string     `json:"budgetCode"`
	BudgetCodeName       string     `json:"budgetCodeName"`
	ParentDepartmentID   string     `json:"parentDepartmentId"`
	ParentDepartmentName string     `json:"parentDepartmentName"`
	ParentShortName      string     `json:"parentShortName"`
	ChildDepartmentID    string     `json:"childDepartmentId"`
	ChildDepartmentName  string     `json:"childDepartmentName"`
	ChildShortName       string     `json:"childShortName"`
	Direction            string     `json:"direction"`
	Amount               float64    `json:"amount"`
	Note                 string     `json:"note"`
	Status               string     `json:"status"`
	CreatedBy            *string    `json:"createdBy,omitempty"`
	CreatedByName        string     `json:"createdByName"`
	CreatedAt            time.Time  `json:"createdAt"`
	VoidedBy             *string    `json:"voidedBy,omitempty"`
	VoidedByName         string     `json:"voidedByName"`
	VoidedAt             *time.Time `json:"voidedAt,omitempty"`
	VoidReason           string     `json:"voidReason"`
}

type BatchAllocateResult struct {
	BatchID      string              `json:"batchId"`
	CreatedCount int                 `json:"createdCount"`
	TotalAmount  float64             `json:"totalAmount"`
	Transfers    []TransferRecordDTO `json:"transfers"`
}

type RecallFromChildInput struct {
	FiscalYear         int     `json:"fiscalYear"`
	ParentDepartmentID string  `json:"parentDepartmentId"`
	BudgetCode         string  `json:"budgetCode"`
	ChildDepartmentID  string  `json:"childDepartmentId"`
	Amount             float64 `json:"amount"`
	Note               string  `json:"note"`
	CreatedBy          string  `json:"-"`
}

type TransferHistoryFilter struct {
	FiscalYear         int
	ParentDepartmentID string
	BudgetCode         string
	Status             string
	Direction          string
}

type TransferHistoryResult struct {
	Items []TransferRecordDTO `json:"items"`
}

type VoidTransferInput struct {
	TransferID         string
	Reason             string
	CallerUserID       string
	CallerDepartmentID string
	CanActForAnyParent bool
}

// ValidateBatchAllocation validates a batch parent->child transfer before writing.
func ValidateBatchAllocation(
	parentDeptID string,
	parentNetBudget float64,
	items []AllocateToChildItemInput,
	childrenByID map[string]TransferChildState,
) (float64, error) {
	parentID := strings.TrimSpace(parentDeptID)
	if parentID == "" {
		return 0, fmt.Errorf("%w: กรุณาระบุหน่วยงานแม่", ErrTransferInvalidInput)
	}
	if len(items) == 0 {
		return 0, fmt.Errorf("%w: กรุณาระบุรายการหน่วยลูกที่ต้องการโอนอย่างน้อย 1 รายการ", ErrTransferInvalidInput)
	}

	seen := make(map[string]struct{}, len(items))
	total := 0.0

	for _, item := range items {
		childID := strings.TrimSpace(item.ChildDepartmentID)
		if childID == "" {
			return 0, fmt.Errorf("%w: กรุณาระบุหน่วยงานลูกให้ครบถ้วน", ErrTransferInvalidInput)
		}
		if childID == parentID {
			return 0, fmt.Errorf("%w: ไม่สามารถโอนงบประมาณให้หน่วยงานตนเองได้", ErrTransferInvalidInput)
		}
		if _, dup := seen[childID]; dup {
			return 0, fmt.Errorf("%w: พบหน่วยงานลูกซ้ำกันในรายการโอนเดียวกัน", ErrTransferInvalidInput)
		}
		seen[childID] = struct{}{}

		if math.IsNaN(item.Amount) || math.IsInf(item.Amount, 0) || roundMoney(item.Amount) <= 0 {
			return 0, fmt.Errorf("%w: จำนวนเงินโอนต้องมากกว่า 0 บาท", ErrTransferInvalidInput)
		}

		childState, ok := childrenByID[childID]
		if !ok || strings.TrimSpace(childState.ParentID) != parentID {
			return 0, fmt.Errorf("%w: หน่วยงานปลายทางไม่ได้เป็นหน่วยลูก (หน่วยฝากเบิก) ของหน่วยงานแม่นี้", ErrTransferForbidden)
		}
		if !childState.IsActive {
			return 0, fmt.Errorf("%w: ไม่สามารถโอนงบให้หน่วยงานลูกที่ถูกระงับการใช้งานได้", ErrTransferInvalidInput)
		}

		total = roundMoney(total + roundMoney(item.Amount))
	}

	avail := roundMoney(parentNetBudget)
	if total > avail+0.0001 {
		return 0, fmt.Errorf(
			"%w: ยอดโอนรวม (%.2f บาท) เกินงบประมาณสุทธิคงเหลือของหน่วยแม่ (%.2f บาท)",
			ErrTransferInsufficientFunds, total, avail,
		)
	}

	return total, nil
}

// ValidateRecall validates recalling funds from child back to parent.
func ValidateRecall(amount float64, pairNetTransferred float64, childNetBudget float64) error {
	if math.IsNaN(amount) || math.IsInf(amount, 0) || roundMoney(amount) <= 0 {
		return fmt.Errorf("%w: จำนวนเงินดึงคืนต้องมากกว่า 0 บาท", ErrTransferInvalidInput)
	}
	req := roundMoney(amount)
	maxByTransfer := roundMoney(pairNetTransferred)
	if maxByTransfer <= 0 {
		return fmt.Errorf("%w: หน่วยงานลูกนี้ไม่มียอดรับโอนคงเหลือให้ดึงคืน", ErrTransferInsufficientFunds)
	}
	if req > maxByTransfer+0.0001 {
		return fmt.Errorf(
			"%w: ยอดดึงคืน (%.2f บาท) เกินยอดที่หน่วยแม่เคยโอนให้ลูกสุทธิ (%.2f บาท)",
			ErrTransferInsufficientFunds, req, maxByTransfer,
		)
	}
	childAvail := roundMoney(childNetBudget)
	if req > childAvail+0.0001 {
		return fmt.Errorf(
			"%w: ยอดดึงคืน (%.2f บาท) เกินงบสุทธิคงเหลือของหน่วยงานลูก (%.2f บาท)",
			ErrTransferInsufficientFunds, req, childAvail,
		)
	}
	return nil
}

// ValidateVoid validates whether an active transfer record can be safely soft-voided.
func ValidateVoid(
	status string,
	direction string,
	amount float64,
	parentNetBudget float64,
	pairNetTransferred float64,
	childNetBudget float64,
) error {
	if status != TransferStatusActive {
		return fmt.Errorf("%w: รายการโอนนี้ถูกยกเลิกไปแล้ว", ErrTransferConflict)
	}
	amt := roundMoney(amount)
	switch direction {
	case TransferDirAllocate:
		if roundMoney(pairNetTransferred-amt) < -0.0001 {
			return fmt.Errorf(
				"%w: ไม่สามารถยกเลิกรายการโอนนี้ได้ เนื่องจากมีการดึงงบคืนจากหน่วยลูกไปแล้วบางส่วนหรือทั้งหมด",
				ErrTransferConflict,
			)
		}
		if roundMoney(childNetBudget-amt) < -0.0001 {
			return fmt.Errorf(
				"%w: ไม่สามารถยกเลิกรายการโอนนี้ได้ เนื่องจากจะทำให้งบสุทธิของหน่วยงานลูกติดลบ",
				ErrTransferConflict,
			)
		}
		return nil
	case TransferDirRecall:
		if roundMoney(parentNetBudget-amt) < -0.0001 {
			return fmt.Errorf(
				"%w: ไม่สามารถยกเลิกรายการดึงคืนนี้ได้ เนื่องจากงบสุทธิคงเหลือของหน่วยแม่ (%.2f บาท) ไม่เพียงพอสำหรับคืนกลับให้หน่วยลูก",
				ErrTransferConflict, roundMoney(parentNetBudget),
			)
		}
		return nil
	default:
		return fmt.Errorf("%w: ทิศทางการโอนไม่ถูกต้อง", ErrTransferInvalidInput)
	}
}

// ComputeTransferredByDept aggregates active ledger entries into net transferred_amount per department.
func ComputeTransferredByDept(entries []TransferLedgerEntry) map[string]float64 {
	totals := make(map[string]float64)
	for _, e := range entries {
		if e.Status != TransferStatusActive {
			continue
		}
		amt := roundMoney(e.Amount)
		switch e.Direction {
		case TransferDirAllocate:
			totals[e.ParentDepartmentID] = roundMoney(totals[e.ParentDepartmentID] - amt)
			totals[e.ChildDepartmentID] = roundMoney(totals[e.ChildDepartmentID] + amt)
		case TransferDirRecall:
			totals[e.ParentDepartmentID] = roundMoney(totals[e.ParentDepartmentID] + amt)
			totals[e.ChildDepartmentID] = roundMoney(totals[e.ChildDepartmentID] - amt)
		}
	}
	return totals
}

type BudgetTransferService struct {
	pool        *pgxpool.Pool
	schemaMu    sync.Mutex
	schemaReady bool
}

func NewBudgetTransferService(pool *pgxpool.Pool) *BudgetTransferService {
	return &BudgetTransferService{pool: pool}
}

func (s *BudgetTransferService) EnsureSchema(ctx context.Context) error {
	if s == nil || s.pool == nil {
		return nil
	}
	s.schemaMu.Lock()
	defer s.schemaMu.Unlock()
	if s.schemaReady {
		return nil
	}

	ddlCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	_, err := s.pool.Exec(ddlCtx, `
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
	`)
	if err != nil {
		return fmt.Errorf("ensure budget_transfers schema: %w", err)
	}

	s.schemaReady = true
	return nil
}

func (s *BudgetTransferService) UserHasChildDepartments(ctx context.Context, departmentID string) (bool, error) {
	deptID := strings.TrimSpace(departmentID)
	if deptID == "" {
		return false, nil
	}
	if s == nil || s.pool == nil {
		return false, ErrTransferDBUnavailable
	}
	var hasChildren bool
	err := s.pool.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM departments c
			WHERE c.deposit_unit = $1 AND c.is_active = TRUE
		)
	`, deptID).Scan(&hasChildren)
	if err != nil {
		return false, fmt.Errorf("check child departments: %w", err)
	}
	return hasChildren, nil
}

func (s *BudgetTransferService) ListParentDepartments(ctx context.Context, restrictParentID string, canSelectAny bool) (*TransferParentsResult, error) {
	out := &TransferParentsResult{
		CanSelectAnyParent: canSelectAny,
		Parents:            make([]TransferParentDepartment, 0),
	}
	if s == nil || s.pool == nil {
		return nil, ErrTransferDBUnavailable
	}
	if err := s.EnsureSchema(ctx); err != nil {
		return nil, err
	}

	query := `
		SELECT p.id, COALESCE(p.short_name, ''), p.full_name, COUNT(c.id)::int AS child_count
		FROM departments p
		JOIN departments c ON c.deposit_unit = p.id AND c.is_active = TRUE
		WHERE p.is_active = TRUE
	`
	var args []any
	if strings.TrimSpace(restrictParentID) != "" {
		query += ` AND p.id = $1`
		args = append(args, strings.TrimSpace(restrictParentID))
	}
	query += ` GROUP BY p.id, p.short_name, p.full_name ORDER BY p.full_name ASC`

	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("list transfer parent departments: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var item TransferParentDepartment
		if scanErr := rows.Scan(&item.ID, &item.ShortName, &item.FullName, &item.ChildCount); scanErr == nil {
			out.Parents = append(out.Parents, item)
		}
	}
	return out, nil
}

func (s *BudgetTransferService) GetWorkspace(ctx context.Context, fiscalYear int, parentDeptID string, requestedBudgetCode string) (*TransferWorkspaceResult, error) {
	fyBE := NormalizeFiscalYearBE(fiscalYear)
	if fyBE <= 0 {
		return nil, fmt.Errorf("%w: กรุณาระบุปีงบประมาณให้ถูกต้อง", ErrTransferInvalidInput)
	}
	parentID := strings.TrimSpace(parentDeptID)
	if parentID == "" {
		return nil, fmt.Errorf("%w: กรุณาระบุหน่วยงานแม่", ErrTransferInvalidInput)
	}
	if s == nil || s.pool == nil {
		return nil, ErrTransferDBUnavailable
	}
	if err := s.EnsureSchema(ctx); err != nil {
		return nil, err
	}

	fyCE := fyBE - 543

	var parent TransferParentDepartment
	err := s.pool.QueryRow(ctx, `
		SELECT p.id, COALESCE(p.short_name, ''), p.full_name,
		       (SELECT COUNT(*)::int FROM departments c WHERE c.deposit_unit = p.id AND c.is_active = TRUE)
		FROM departments p
		WHERE p.id = $1
	`, parentID).Scan(&parent.ID, &parent.ShortName, &parent.FullName, &parent.ChildCount)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, fmt.Errorf("%w: ไม่พบหน่วยงานแม่ที่ระบุ", ErrTransferNotFound)
		}
		return nil, fmt.Errorf("load parent department: %w", err)
	}

	// Load parent budget summaries per budget_code for this fiscal year
	codeMap := make(map[string]*TransferBudgetCodeSummary)

	budgetRows, err := s.pool.Query(ctx, `
		SELECT
			TRIM(b.budget_code) AS budget_code,
			COALESCE(MAX(NULLIF(TRIM(bc.name), '')), MAX(NULLIF(TRIM(b.name), '')), '') AS budget_name,
			COALESCE(SUM(b.allocated_amount), 0)::float8 AS allocated_amount,
			COALESCE(SUM(b.transferred_amount), 0)::float8 AS transferred_amount
		FROM budgets b
		LEFT JOIN budget_codes bc ON TRIM(bc.code) = TRIM(b.budget_code) AND bc.fiscal_year = $3
		WHERE b.department_id = $1 AND b.fiscal_year IN ($2, $3) AND TRIM(b.budget_code) <> ''
		GROUP BY TRIM(b.budget_code)
	`, parentID, fyCE, fyBE)
	if err != nil {
		return nil, fmt.Errorf("load parent budgets: %w", err)
	}
	for budgetRows.Next() {
		var code, name string
		var alloc, trans float64
		if scanErr := budgetRows.Scan(&code, &name, &alloc, &trans); scanErr == nil && code != "" {
			alloc = roundMoney(alloc)
			trans = roundMoney(trans)
			codeMap[code] = &TransferBudgetCodeSummary{
				BudgetCode:        code,
				BudgetCodeName:    name,
				AllocatedAmount:   alloc,
				TransferredAmount: trans,
				NetAmount:         roundMoney(alloc + trans),
			}
		}
	}
	budgetRows.Close()

	// Ensure any budget code with prior transfer history appears even if net is 0
	histCodeRows, err := s.pool.Query(ctx, `
		SELECT DISTINCT TRIM(t.budget_code), COALESCE(MAX(NULLIF(TRIM(t.budget_code_name), '')), '')
		FROM budget_transfers t
		WHERE t.fiscal_year = $1 AND t.parent_department_id = $2 AND TRIM(t.budget_code) <> ''
		GROUP BY TRIM(t.budget_code)
	`, fyBE, parentID)
	if err == nil {
		for histCodeRows.Next() {
			var code, name string
			if scanErr := histCodeRows.Scan(&code, &name); scanErr == nil && code != "" {
				if _, exists := codeMap[code]; !exists {
					codeMap[code] = &TransferBudgetCodeSummary{
						BudgetCode:     code,
						BudgetCodeName: name,
					}
				}
			}
		}
		histCodeRows.Close()
	}

	balanceSvc := NewBudgetBalanceService(s.pool)
	parentSpentByDeptCode, _ := balanceSvc.GetSpentByDepartmentAndCode(ctx, fyBE, parentID)
	for code, item := range codeMap {
		spent := roundMoney(parentSpentByDeptCode[parentID+"|"+code])
		item.SpentAmount = spent
		item.RemainingAmount = roundMoney(item.NetAmount - spent)
	}

	budgetCodes := make([]TransferBudgetCodeSummary, 0, len(codeMap))
	for _, item := range codeMap {
		budgetCodes = append(budgetCodes, *item)
	}
	sort.Slice(budgetCodes, func(i, j int) bool {
		return budgetCodes[i].BudgetCode < budgetCodes[j].BudgetCode
	})

	selectedCode := strings.TrimSpace(requestedBudgetCode)
	var summary *TransferBudgetCodeSummary
	if selectedCode != "" {
		if sItem, ok := codeMap[selectedCode]; ok {
			copied := *sItem
			summary = &copied
		} else {
			selectedCode = ""
		}
	}
	if selectedCode == "" && len(budgetCodes) > 0 {
		selectedCode = budgetCodes[0].BudgetCode
		copied := budgetCodes[0]
		summary = &copied
	}

	// Load child departments (active children + any inactive child with active balance from this parent)
	childRows, err := s.pool.Query(ctx, `
		SELECT c.id, COALESCE(c.short_name, ''), c.full_name, COALESCE(c.province, ''), c.is_active
		FROM departments c
		WHERE (c.deposit_unit = $1 AND c.is_active = TRUE)
		   OR c.id IN (
				SELECT DISTINCT t.child_department_id
				FROM budget_transfers t
				WHERE t.fiscal_year = $2 AND t.parent_department_id = $1 AND t.status = 'ACTIVE'
		   )
		ORDER BY c.is_active DESC, c.full_name ASC
	`, parentID, fyBE)
	if err != nil {
		return nil, fmt.Errorf("load child departments: %w", err)
	}

	children := make([]TransferChildRow, 0)
	childIDs := make([]string, 0)
	childIdx := make(map[string]int)
	for childRows.Next() {
		var row TransferChildRow
		if scanErr := childRows.Scan(&row.ID, &row.ShortName, &row.FullName, &row.Province, &row.IsActive); scanErr == nil {
			childIdx[row.ID] = len(children)
			children = append(children, row)
			childIDs = append(childIDs, row.ID)
		}
	}
	childRows.Close()

	if selectedCode != "" && len(childIDs) > 0 {
		// Child current budgets for selectedCode
		cbRows, err := s.pool.Query(ctx, `
			SELECT department_id,
			       COALESCE(SUM(allocated_amount), 0)::float8,
			       COALESCE(SUM(transferred_amount), 0)::float8
			FROM budgets
			WHERE department_id = ANY($1)
			  AND fiscal_year IN ($2, $3)
			  AND TRIM(budget_code) = $4
			GROUP BY department_id
		`, childIDs, fyCE, fyBE, selectedCode)
		if err != nil {
			return nil, fmt.Errorf("load child budgets: %w", err)
		}
		totalTransByChild := make(map[string]float64)
		for cbRows.Next() {
			var deptID string
			var alloc, trans float64
			if scanErr := cbRows.Scan(&deptID, &alloc, &trans); scanErr == nil {
				if idx, ok := childIdx[deptID]; ok {
					children[idx].AllocatedAmount = roundMoney(alloc)
					totalTransByChild[deptID] = roundMoney(trans)
				}
			}
		}
		cbRows.Close()

		// Net transferred specifically from this parent to each child for selectedCode
		ptRows, err := s.pool.Query(ctx, `
			SELECT child_department_id,
			       COALESCE(SUM(CASE WHEN direction = 'ALLOCATE_TO_CHILD' THEN amount ELSE -amount END), 0)::float8
			FROM budget_transfers
			WHERE fiscal_year = $1
			  AND parent_department_id = $2
			  AND TRIM(budget_code) = $3
			  AND status = 'ACTIVE'
			GROUP BY child_department_id
		`, fyBE, parentID, selectedCode)
		if err != nil {
			return nil, fmt.Errorf("load parent-child transfer sums: %w", err)
		}
		for ptRows.Next() {
			var childID string
			var netFromParent float64
			if scanErr := ptRows.Scan(&childID, &netFromParent); scanErr == nil {
				if idx, ok := childIdx[childID]; ok {
					children[idx].TransferredFromParent = roundMoney(netFromParent)
				}
			}
		}
		ptRows.Close()

		allSpentByDeptCode, _ := balanceSvc.GetSpentByDepartmentAndCode(ctx, fyBE, "")
		for i := range children {
			totalTrans := totalTransByChild[children[i].ID]
			children[i].OtherTransferredAmount = roundMoney(totalTrans - children[i].TransferredFromParent)
			children[i].NetAmount = roundMoney(children[i].AllocatedAmount + totalTrans)
			cSpent := roundMoney(allSpentByDeptCode[children[i].ID+"|"+selectedCode])
			children[i].SpentAmount = cSpent
			children[i].RemainingAmount = roundMoney(children[i].NetAmount - cSpent)
		}
	}

	return &TransferWorkspaceResult{
		FiscalYear:         fyBE,
		Parent:             parent,
		BudgetCodes:        budgetCodes,
		SelectedBudgetCode: selectedCode,
		Summary:            summary,
		Children:           children,
	}, nil
}

func acquireTransferScopeLockTx(ctx context.Context, tx pgx.Tx, fyBE int, parentID string, budgetCode string) error {
	lockKey := fmt.Sprintf("budget_transfer:%d:%s:%s", fyBE, parentID, budgetCode)
	_, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, lockKey)
	if err != nil {
		return fmt.Errorf("acquire transfer advisory lock: %w", err)
	}
	return nil
}

func resolveBudgetCodeNameTx(ctx context.Context, tx pgx.Tx, fyBE int, budgetCode string) string {
	var name string
	_ = tx.QueryRow(ctx, `
		SELECT COALESCE(NULLIF(TRIM(name), ''), '')
		FROM budget_codes
		WHERE TRIM(code) = $1 AND fiscal_year = $2
		ORDER BY is_active DESC, created_at DESC
		LIMIT 1
	`, budgetCode, fyBE).Scan(&name)
	if name != "" {
		return name
	}
	fyCE := fyBE - 543
	_ = tx.QueryRow(ctx, `
		SELECT COALESCE(NULLIF(TRIM(name), ''), '')
		FROM budgets
		WHERE TRIM(budget_code) = $1 AND fiscal_year IN ($2, $3)
		ORDER BY created_at DESC
		LIMIT 1
	`, budgetCode, fyCE, fyBE).Scan(&name)
	if name != "" {
		return name
	}
	return fmt.Sprintf("งบประมาณจัดสรรรวม ปีงบประมาณ พ.ศ. %d", fyBE)
}

func loadDeptBudgetTotalsTx(ctx context.Context, tx pgx.Tx, deptID string, fyBE int, budgetCode string) (allocated float64, transferred float64, err error) {
	fyCE := fyBE - 543
	err = tx.QueryRow(ctx, `
		SELECT COALESCE(SUM(allocated_amount), 0)::float8,
		       COALESCE(SUM(transferred_amount), 0)::float8
		FROM budgets
		WHERE department_id = $1 AND fiscal_year IN ($2, $3) AND TRIM(budget_code) = $4
	`, deptID, fyCE, fyBE, budgetCode).Scan(&allocated, &transferred)
	if err != nil {
		return 0, 0, fmt.Errorf("load department budget totals: %w", err)
	}
	return roundMoney(allocated), roundMoney(transferred), nil
}

func loadPairNetTransferredTx(ctx context.Context, tx pgx.Tx, fyBE int, budgetCode string, parentID string, childID string) (float64, error) {
	var net float64
	err := tx.QueryRow(ctx, `
		SELECT COALESCE(SUM(CASE WHEN direction = 'ALLOCATE_TO_CHILD' THEN amount ELSE -amount END), 0)::float8
		FROM budget_transfers
		WHERE fiscal_year = $1
		  AND TRIM(budget_code) = $2
		  AND parent_department_id = $3
		  AND child_department_id = $4
		  AND status = 'ACTIVE'
	`, fyBE, budgetCode, parentID, childID).Scan(&net)
	if err != nil {
		return 0, fmt.Errorf("load pair net transferred: %w", err)
	}
	return roundMoney(net), nil
}

func syncTransferredBudgetsTx(ctx context.Context, tx pgx.Tx, fyBE int, budgetCode string, budgetCodeName string, affectedDeptIDs []string) error {
	if len(affectedDeptIDs) == 0 {
		return nil
	}
	fyCE := fyBE - 543
	fundSource := "งบประมาณจัดสรรรายงวด"
	resolvedName := strings.TrimSpace(budgetCodeName)
	if resolvedName == "" {
		resolvedName = resolveBudgetCodeNameTx(ctx, tx, fyBE, budgetCode)
	}

	// Deduplicate affected department IDs
	uniqueMap := make(map[string]struct{}, len(affectedDeptIDs))
	uniqueIDs := make([]string, 0, len(affectedDeptIDs))
	for _, id := range affectedDeptIDs {
		trimmed := strings.TrimSpace(id)
		if trimmed == "" {
			continue
		}
		if _, ok := uniqueMap[trimmed]; !ok {
			uniqueMap[trimmed] = struct{}{}
			uniqueIDs = append(uniqueIDs, trimmed)
		}
	}

	// Load all ACTIVE transfers touching any affected department for (fyBE, budgetCode)
	rows, err := tx.Query(ctx, `
		SELECT parent_department_id, child_department_id, direction, amount::float8, status
		FROM budget_transfers
		WHERE fiscal_year = $1
		  AND TRIM(budget_code) = $2
		  AND status = 'ACTIVE'
		  AND (parent_department_id = ANY($3) OR child_department_id = ANY($3))
	`, fyBE, budgetCode, uniqueIDs)
	if err != nil {
		return fmt.Errorf("query active transfers for sync: %w", err)
	}
	entries := make([]TransferLedgerEntry, 0)
	for rows.Next() {
		var e TransferLedgerEntry
		if scanErr := rows.Scan(&e.ParentDepartmentID, &e.ChildDepartmentID, &e.Direction, &e.Amount, &e.Status); scanErr == nil {
			entries = append(entries, e)
		}
	}
	rows.Close()

	transferredByDept := ComputeTransferredByDept(entries)

	for _, deptID := range uniqueIDs {
		netTransferred := roundMoney(transferredByDept[deptID])

		existingRows, err := tx.Query(ctx, `
			SELECT id, COALESCE(allocated_amount, 0)::float8, COALESCE(fund_source, '')
			FROM budgets
			WHERE department_id = $1 AND fiscal_year IN ($2, $3) AND TRIM(budget_code) = $4
			ORDER BY CASE WHEN fiscal_year = $2 THEN 0 ELSE 1 END, created_at ASC
		`, deptID, fyCE, fyBE, budgetCode)
		if err != nil {
			return fmt.Errorf("load budgets for transfer sync: %w", err)
		}
		type existingBudget struct {
			id         string
			allocated  float64
			fundSource string
		}
		var existing []existingBudget
		for existingRows.Next() {
			var eb existingBudget
			if scanErr := existingRows.Scan(&eb.id, &eb.allocated, &eb.fundSource); scanErr == nil {
				existing = append(existing, eb)
			}
		}
		existingRows.Close()

		if len(existing) > 0 {
			primary := existing[0]
			// Zero out transferred_amount on any secondary duplicate rows first
			for i := 1; i < len(existing); i++ {
				if _, err := tx.Exec(ctx, `UPDATE budgets SET transferred_amount = 0, updated_at = NOW() WHERE id = $1`, existing[i].id); err != nil {
					return fmt.Errorf("zero duplicate budget transfer: %w", err)
				}
			}

			if roundMoney(primary.allocated) == 0 && netTransferred == 0 && primary.fundSource == fundSource {
				if _, err := tx.Exec(ctx, `DELETE FROM budgets WHERE id = $1`, primary.id); err != nil {
					return fmt.Errorf("delete empty synced transfer budget: %w", err)
				}
			} else {
				if _, err := tx.Exec(ctx, `
					UPDATE budgets
					SET transferred_amount = $1, updated_at = NOW()
					WHERE id = $2
				`, netTransferred, primary.id); err != nil {
					return fmt.Errorf("update budget transferred_amount: %w", err)
				}
			}
		} else if netTransferred != 0 {
			newID := uuid.New().String()
			if _, err := tx.Exec(ctx, `
				INSERT INTO budgets (id, budget_code, name, fund_source, allocated_amount, transferred_amount, department_id, fiscal_year, created_at, updated_at)
				VALUES ($1, $2, $3, $4, 0, $5, $6, $7, NOW(), NOW())
			`, newID, budgetCode, resolvedName, fundSource, netTransferred, deptID, fyCE); err != nil {
				return fmt.Errorf("insert child transfer budget row: %w", err)
			}
		}
	}

	return nil
}

func loadTransferRecordsByIDsTx(ctx context.Context, tx pgx.Tx, ids []string) ([]TransferRecordDTO, error) {
	if len(ids) == 0 {
		return []TransferRecordDTO{}, nil
	}
	rows, err := tx.Query(ctx, `
		SELECT
			t.id, t.batch_id, t.fiscal_year, t.budget_code, t.budget_code_name,
			t.parent_department_id, COALESCE(p.full_name, ''), COALESCE(p.short_name, ''),
			t.child_department_id, COALESCE(c.full_name, ''), COALESCE(c.short_name, ''),
			t.direction, t.amount::float8, t.note, t.status,
			t.created_by, COALESCE(cu.name, ''), t.created_at,
			t.voided_by, COALESCE(vu.name, ''), t.voided_at, t.void_reason
		FROM budget_transfers t
		LEFT JOIN departments p ON p.id = t.parent_department_id
		LEFT JOIN departments c ON c.id = t.child_department_id
		LEFT JOIN "user" cu ON cu.id = t.created_by
		LEFT JOIN "user" vu ON vu.id = t.voided_by
		WHERE t.id = ANY($1)
		ORDER BY t.created_at ASC, t.id ASC
	`, ids)
	if err != nil {
		return nil, fmt.Errorf("load transfer records: %w", err)
	}
	defer rows.Close()

	out := make([]TransferRecordDTO, 0, len(ids))
	for rows.Next() {
		var r TransferRecordDTO
		if scanErr := rows.Scan(
			&r.ID, &r.BatchID, &r.FiscalYear, &r.BudgetCode, &r.BudgetCodeName,
			&r.ParentDepartmentID, &r.ParentDepartmentName, &r.ParentShortName,
			&r.ChildDepartmentID, &r.ChildDepartmentName, &r.ChildShortName,
			&r.Direction, &r.Amount, &r.Note, &r.Status,
			&r.CreatedBy, &r.CreatedByName, &r.CreatedAt,
			&r.VoidedBy, &r.VoidedByName, &r.VoidedAt, &r.VoidReason,
		); scanErr != nil {
			return nil, fmt.Errorf("scan transfer record: %w", scanErr)
		}
		r.Amount = roundMoney(r.Amount)
		out = append(out, r)
	}
	return out, nil
}

func (s *BudgetTransferService) AllocateToChildren(ctx context.Context, input BatchAllocateInput) (*BatchAllocateResult, error) {
	fyBE := NormalizeFiscalYearBE(input.FiscalYear)
	if fyBE <= 0 {
		return nil, fmt.Errorf("%w: กรุณาระบุปีงบประมาณให้ถูกต้อง", ErrTransferInvalidInput)
	}
	parentID := strings.TrimSpace(input.ParentDepartmentID)
	budgetCode := strings.TrimSpace(input.BudgetCode)
	note := strings.TrimSpace(input.Note)
	if parentID == "" {
		return nil, fmt.Errorf("%w: กรุณาระบุหน่วยงานแม่", ErrTransferInvalidInput)
	}
	if budgetCode == "" {
		return nil, fmt.Errorf("%w: กรุณาเลือกรหัสงบประมาณ", ErrTransferInvalidInput)
	}
	if s == nil || s.pool == nil {
		return nil, ErrTransferDBUnavailable
	}
	if err := s.EnsureSchema(ctx); err != nil {
		return nil, err
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin transfer allocate tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if err := acquireTransferScopeLockTx(ctx, tx, fyBE, parentID, budgetCode); err != nil {
		return nil, err
	}
	if err := AcquireBudgetLockTx(ctx, tx, parentID, fyBE, budgetCode); err != nil {
		return nil, err
	}

	parentAlloc, parentTrans, err := loadDeptBudgetTotalsTx(ctx, tx, parentID, fyBE, budgetCode)
	if err != nil {
		return nil, err
	}
	parentSpent, err := GetDeptCodeSpentTx(ctx, tx, parentID, fyBE, budgetCode, "")
	if err != nil {
		return nil, err
	}
	parentNet := roundMoney(parentAlloc + parentTrans - parentSpent)

	// Load child states for all requested child IDs
	childIDs := make([]string, 0, len(input.Items))
	for _, it := range input.Items {
		if cid := strings.TrimSpace(it.ChildDepartmentID); cid != "" {
			childIDs = append(childIDs, cid)
		}
	}
	childStates := make(map[string]TransferChildState, len(childIDs))
	if len(childIDs) > 0 {
		cRows, err := tx.Query(ctx, `
			SELECT id, COALESCE(deposit_unit, ''), is_active
			FROM departments
			WHERE id = ANY($1)
		`, childIDs)
		if err != nil {
			return nil, fmt.Errorf("load target child departments: %w", err)
		}
		for cRows.Next() {
			var cs TransferChildState
			if scanErr := cRows.Scan(&cs.ID, &cs.ParentID, &cs.IsActive); scanErr == nil {
				childStates[cs.ID] = cs
			}
		}
		cRows.Close()
	}

	totalAmount, err := ValidateBatchAllocation(parentID, parentNet, input.Items, childStates)
	if err != nil {
		return nil, err
	}

	budgetCodeName := resolveBudgetCodeNameTx(ctx, tx, fyBE, budgetCode)
	batchID := uuid.New().String()
	insertedIDs := make([]string, 0, len(input.Items))
	affectedDepts := make([]string, 0, len(input.Items)+1)
	affectedDepts = append(affectedDepts, parentID)

	for _, item := range input.Items {
		recID := uuid.New().String()
		childID := strings.TrimSpace(item.ChildDepartmentID)
		amt := roundMoney(item.Amount)
		_, err := tx.Exec(ctx, `
			INSERT INTO budget_transfers (
				id, batch_id, fiscal_year, budget_code, budget_code_name,
				parent_department_id, child_department_id, direction, amount,
				note, status, created_by, created_at
			)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NULLIF($12, ''), NOW())
		`, recID, batchID, fyBE, budgetCode, budgetCodeName,
			parentID, childID, TransferDirAllocate, amt,
			note, TransferStatusActive, strings.TrimSpace(input.CreatedBy))
		if err != nil {
			return nil, fmt.Errorf("insert budget transfer: %w", err)
		}
		insertedIDs = append(insertedIDs, recID)
		affectedDepts = append(affectedDepts, childID)
	}

	if err := syncTransferredBudgetsTx(ctx, tx, fyBE, budgetCode, budgetCodeName, affectedDepts); err != nil {
		return nil, err
	}

	records, err := loadTransferRecordsByIDsTx(ctx, tx, insertedIDs)
	if err != nil {
		return nil, err
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit budget transfer allocation: %w", err)
	}

	return &BatchAllocateResult{
		BatchID:      batchID,
		CreatedCount: len(records),
		TotalAmount:  totalAmount,
		Transfers:    records,
	}, nil
}

func (s *BudgetTransferService) RecallFromChild(ctx context.Context, input RecallFromChildInput) (*TransferRecordDTO, error) {
	fyBE := NormalizeFiscalYearBE(input.FiscalYear)
	if fyBE <= 0 {
		return nil, fmt.Errorf("%w: กรุณาระบุปีงบประมาณให้ถูกต้อง", ErrTransferInvalidInput)
	}
	parentID := strings.TrimSpace(input.ParentDepartmentID)
	childID := strings.TrimSpace(input.ChildDepartmentID)
	budgetCode := strings.TrimSpace(input.BudgetCode)
	note := strings.TrimSpace(input.Note)
	if parentID == "" || childID == "" {
		return nil, fmt.Errorf("%w: กรุณาระบุหน่วยงานแม่และหน่วยงานลูก", ErrTransferInvalidInput)
	}
	if parentID == childID {
		return nil, fmt.Errorf("%w: หน่วยงานแม่และหน่วยงานลูกต้องไม่ซ้ำกัน", ErrTransferInvalidInput)
	}
	if budgetCode == "" {
		return nil, fmt.Errorf("%w: กรุณาเลือกรหัสงบประมาณ", ErrTransferInvalidInput)
	}
	if s == nil || s.pool == nil {
		return nil, ErrTransferDBUnavailable
	}
	if err := s.EnsureSchema(ctx); err != nil {
		return nil, err
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin recall tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if err := acquireTransferScopeLockTx(ctx, tx, fyBE, parentID, budgetCode); err != nil {
		return nil, err
	}
	lockPair := []string{parentID, childID}
	sort.Strings(lockPair)
	for _, did := range lockPair {
		if err := AcquireBudgetLockTx(ctx, tx, did, fyBE, budgetCode); err != nil {
			return nil, err
		}
	}

	var childDepositUnit string
	err = tx.QueryRow(ctx, `SELECT COALESCE(deposit_unit, '') FROM departments WHERE id = $1`, childID).Scan(&childDepositUnit)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, fmt.Errorf("%w: ไม่พบหน่วยงานลูกที่ระบุ", ErrTransferNotFound)
		}
		return nil, fmt.Errorf("load child department for recall: %w", err)
	}

	pairNet, err := loadPairNetTransferredTx(ctx, tx, fyBE, budgetCode, parentID, childID)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(childDepositUnit) != parentID && pairNet <= 0 {
		return nil, fmt.Errorf("%w: หน่วยงานนี้ไม่ได้เป็นหน่วยลูกของหน่วยงานแม่และไม่มียอดรับโอนคงเหลือ", ErrTransferForbidden)
	}

	childAlloc, childTrans, err := loadDeptBudgetTotalsTx(ctx, tx, childID, fyBE, budgetCode)
	if err != nil {
		return nil, err
	}
	childSpent, err := GetDeptCodeSpentTx(ctx, tx, childID, fyBE, budgetCode, "")
	if err != nil {
		return nil, err
	}
	childNet := roundMoney(childAlloc + childTrans - childSpent)

	if err := ValidateRecall(input.Amount, pairNet, childNet); err != nil {
		return nil, err
	}

	budgetCodeName := resolveBudgetCodeNameTx(ctx, tx, fyBE, budgetCode)
	recID := uuid.New().String()
	batchID := uuid.New().String()
	amt := roundMoney(input.Amount)

	_, err = tx.Exec(ctx, `
		INSERT INTO budget_transfers (
			id, batch_id, fiscal_year, budget_code, budget_code_name,
			parent_department_id, child_department_id, direction, amount,
			note, status, created_by, created_at
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NULLIF($12, ''), NOW())
	`, recID, batchID, fyBE, budgetCode, budgetCodeName,
		parentID, childID, TransferDirRecall, amt,
		note, TransferStatusActive, strings.TrimSpace(input.CreatedBy))
	if err != nil {
		return nil, fmt.Errorf("insert recall transfer: %w", err)
	}

	if err := syncTransferredBudgetsTx(ctx, tx, fyBE, budgetCode, budgetCodeName, []string{parentID, childID}); err != nil {
		return nil, err
	}

	records, err := loadTransferRecordsByIDsTx(ctx, tx, []string{recID})
	if err != nil || len(records) == 0 {
		return nil, fmt.Errorf("load created recall record: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit recall tx: %w", err)
	}
	return &records[0], nil
}

func (s *BudgetTransferService) VoidTransfer(ctx context.Context, input VoidTransferInput) (*TransferRecordDTO, error) {
	id := strings.TrimSpace(input.TransferID)
	if id == "" {
		return nil, fmt.Errorf("%w: กรุณาระบุรหัสรายการโอน", ErrTransferInvalidInput)
	}
	if s == nil || s.pool == nil {
		return nil, ErrTransferDBUnavailable
	}
	if err := s.EnsureSchema(ctx); err != nil {
		return nil, err
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin void tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var fyBE int
	var budgetCode, budgetCodeName, parentID, childID, direction, status string
	var amount float64
	err = tx.QueryRow(ctx, `
		SELECT fiscal_year, budget_code, budget_code_name, parent_department_id, child_department_id, direction, amount::float8, status
		FROM budget_transfers
		WHERE id = $1
	`, id).Scan(&fyBE, &budgetCode, &budgetCodeName, &parentID, &childID, &direction, &amount, &status)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrTransferNotFound
		}
		return nil, fmt.Errorf("load transfer for void: %w", err)
	}

	if !input.CanActForAnyParent && strings.TrimSpace(input.CallerDepartmentID) != parentID {
		return nil, fmt.Errorf("%w: ไม่สามารถยกเลิกรายการโอนของหน่วยงานอื่นได้", ErrTransferForbidden)
	}

	if err := acquireTransferScopeLockTx(ctx, tx, fyBE, parentID, budgetCode); err != nil {
		return nil, err
	}
	voidLockPair := []string{parentID, childID}
	sort.Strings(voidLockPair)
	for _, did := range voidLockPair {
		if err := AcquireBudgetLockTx(ctx, tx, did, fyBE, budgetCode); err != nil {
			return nil, err
		}
	}

	// Re-read status under lock
	err = tx.QueryRow(ctx, `SELECT status FROM budget_transfers WHERE id = $1 FOR UPDATE`, id).Scan(&status)
	if err != nil {
		return nil, fmt.Errorf("re-lock transfer row: %w", err)
	}

	parentAlloc, parentTrans, err := loadDeptBudgetTotalsTx(ctx, tx, parentID, fyBE, budgetCode)
	if err != nil {
		return nil, err
	}
	parentSpent, err := GetDeptCodeSpentTx(ctx, tx, parentID, fyBE, budgetCode, "")
	if err != nil {
		return nil, err
	}
	parentNet := roundMoney(parentAlloc + parentTrans - parentSpent)

	childAlloc, childTrans, err := loadDeptBudgetTotalsTx(ctx, tx, childID, fyBE, budgetCode)
	if err != nil {
		return nil, err
	}
	childSpent, err := GetDeptCodeSpentTx(ctx, tx, childID, fyBE, budgetCode, "")
	if err != nil {
		return nil, err
	}
	childNet := roundMoney(childAlloc + childTrans - childSpent)

	pairNet, err := loadPairNetTransferredTx(ctx, tx, fyBE, budgetCode, parentID, childID)
	if err != nil {
		return nil, err
	}

	if err := ValidateVoid(status, direction, amount, parentNet, pairNet, childNet); err != nil {
		return nil, err
	}

	_, err = tx.Exec(ctx, `
		UPDATE budget_transfers
		SET status = 'VOIDED',
		    voided_by = NULLIF($2, ''),
		    voided_at = NOW(),
		    void_reason = $3
		WHERE id = $1
	`, id, strings.TrimSpace(input.CallerUserID), strings.TrimSpace(input.Reason))
	if err != nil {
		return nil, fmt.Errorf("mark transfer voided: %w", err)
	}

	if err := syncTransferredBudgetsTx(ctx, tx, fyBE, budgetCode, budgetCodeName, []string{parentID, childID}); err != nil {
		return nil, err
	}

	records, err := loadTransferRecordsByIDsTx(ctx, tx, []string{id})
	if err != nil || len(records) == 0 {
		return nil, fmt.Errorf("load voided transfer record: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit void tx: %w", err)
	}
	return &records[0], nil
}

func (s *BudgetTransferService) ListHistory(ctx context.Context, filter TransferHistoryFilter) (*TransferHistoryResult, error) {
	out := &TransferHistoryResult{
		Items: make([]TransferRecordDTO, 0),
	}
	if s == nil || s.pool == nil {
		return nil, ErrTransferDBUnavailable
	}
	if err := s.EnsureSchema(ctx); err != nil {
		return nil, err
	}

	query := `
		SELECT
			t.id, t.batch_id, t.fiscal_year, t.budget_code, t.budget_code_name,
			t.parent_department_id, COALESCE(p.full_name, ''), COALESCE(p.short_name, ''),
			t.child_department_id, COALESCE(c.full_name, ''), COALESCE(c.short_name, ''),
			t.direction, t.amount::float8, t.note, t.status,
			t.created_by, COALESCE(cu.name, ''), t.created_at,
			t.voided_by, COALESCE(vu.name, ''), t.voided_at, t.void_reason
		FROM budget_transfers t
		LEFT JOIN departments p ON p.id = t.parent_department_id
		LEFT JOIN departments c ON c.id = t.child_department_id
		LEFT JOIN "user" cu ON cu.id = t.created_by
		LEFT JOIN "user" vu ON vu.id = t.voided_by
		WHERE 1=1
	`
	var args []any
	argIdx := 1

	if filter.FiscalYear > 0 {
		fyBE := NormalizeFiscalYearBE(filter.FiscalYear)
		query += fmt.Sprintf(" AND t.fiscal_year = $%d", argIdx)
		args = append(args, fyBE)
		argIdx++
	}
	if pid := strings.TrimSpace(filter.ParentDepartmentID); pid != "" {
		query += fmt.Sprintf(" AND t.parent_department_id = $%d", argIdx)
		args = append(args, pid)
		argIdx++
	}
	if bc := strings.TrimSpace(filter.BudgetCode); bc != "" {
		query += fmt.Sprintf(" AND TRIM(t.budget_code) = $%d", argIdx)
		args = append(args, bc)
		argIdx++
	}
	st := strings.ToUpper(strings.TrimSpace(filter.Status))
	if st == TransferStatusActive || st == TransferStatusVoided {
		query += fmt.Sprintf(" AND t.status = $%d", argIdx)
		args = append(args, st)
		argIdx++
	}
	dir := strings.ToUpper(strings.TrimSpace(filter.Direction))
	if dir == TransferDirAllocate || dir == TransferDirRecall {
		query += fmt.Sprintf(" AND t.direction = $%d", argIdx)
		args = append(args, dir)
		argIdx++
	}

	query += " ORDER BY t.created_at DESC, t.id DESC LIMIT 500"

	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("list transfer history: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var r TransferRecordDTO
		if scanErr := rows.Scan(
			&r.ID, &r.BatchID, &r.FiscalYear, &r.BudgetCode, &r.BudgetCodeName,
			&r.ParentDepartmentID, &r.ParentDepartmentName, &r.ParentShortName,
			&r.ChildDepartmentID, &r.ChildDepartmentName, &r.ChildShortName,
			&r.Direction, &r.Amount, &r.Note, &r.Status,
			&r.CreatedBy, &r.CreatedByName, &r.CreatedAt,
			&r.VoidedBy, &r.VoidedByName, &r.VoidedAt, &r.VoidReason,
		); scanErr == nil {
			r.Amount = roundMoney(r.Amount)
			out.Items = append(out.Items, r)
		}
	}
	return out, nil
}
