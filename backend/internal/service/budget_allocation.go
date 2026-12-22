package service

import (
	"context"
	"errors"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	ErrInvalidProgram          = errors.New("ข้อมูลแผนงาน/ผลผลิต/โครงการ/กิจกรรมไม่ถูกต้อง")
	ErrDuplicateProgram        = errors.New("มีชื่อแผนงาน/ผลผลิต/โครงการ/กิจกรรมนี้ในปีงบประมาณที่เลือกแล้ว")
	ErrProgramNotFound         = errors.New("ไม่พบแผนงาน/ผลผลิต/โครงการ/กิจกรรมที่ระบุ")
	ErrProgramInUse            = errors.New("ไม่สามารถลบได้ เนื่องจากมีการจัดสรรงบประมาณอ้างอิงรายการนี้แล้ว (แนะนำให้ปิดใช้งานแทน)")
	ErrInvalidRound            = errors.New("ข้อมูลการนำเข้างวดจัดสรรงบประมาณไม่ถูกต้อง")
	ErrBudgetCodeRequired      = errors.New("กรุณาเลือกรหัสงบประมาณสำหรับปีงบประมาณที่เลือก (หากยังไม่มี กรุณาเพิ่มที่แท็บรหัสงบประมาณก่อน)")
	ErrBudgetCodeInvalid       = errors.New("ไม่พบรหัสงบประมาณที่เปิดใช้งานสำหรับปีงบประมาณที่เลือก")
	ErrDuplicateRoundName      = errors.New("ชื่องวดนี้ถูกใช้งานแล้วในปีงบประมาณที่เลือก")
	ErrRoundNotFound           = errors.New("ไม่พบงวดจัดสรรงบประมาณที่ระบุ")
	ErrAllocationDBUnavailable = errors.New("ไม่สามารถเชื่อมต่อฐานข้อมูลได้")
)

var validProgramPrefixes = []string{"แผนงาน", "ผลผลิต", "โครงการ", "กิจกรรม"}

type BudgetProgram struct {
	ID          string    `json:"id"`
	FiscalYear  int       `json:"fiscalYear"`
	ProgramType string    `json:"programType"`
	Name        string    `json:"name"`
	Description *string   `json:"description,omitempty"`
	IsActive    bool      `json:"isActive"`
	CreatedAt   time.Time `json:"createdAt"`
	UpdatedAt   time.Time `json:"updatedAt"`
}

type AllocationDeptRef struct {
	ID        string
	ShortName string
	FullName  string
}

type ExcelImportRowInput struct {
	RowNumber int    `json:"rowNumber"`
	Label     string `json:"label"`
	AmountRaw string `json:"amountRaw"`
}

type AllocationPreviewMatchedItem struct {
	TargetType          string  `json:"targetType"` // "department" | "program"
	TargetID            string  `json:"targetId"`
	TargetCode          string  `json:"targetCode,omitempty"`  // short_name for department
	TargetName          string  `json:"targetName"`            // full_name or program name
	ProgramType         string  `json:"programType,omitempty"` // แผนงาน | ผลผลิต | โครงการ | กิจกรรม
	SourceLabel         string  `json:"sourceLabel"`
	Amount              float64 `json:"amount"`
	PreviousAccumulated float64 `json:"previousAccumulated"`
	NewAccumulated      float64 `json:"newAccumulated"`
	RowNumbers          []int   `json:"rowNumbers"`
	IsNewProgram        bool    `json:"isNewProgram,omitempty"`
}

type AllocationPreviewUnmatchedItem struct {
	RowNumber   int     `json:"rowNumber"`
	Label       string  `json:"label"`
	Amount      float64 `json:"amount"`
	ProgramType string  `json:"programType,omitempty"`
}

type AllocationPreviewSkippedItem struct {
	RowNumber int    `json:"rowNumber"`
	Label     string `json:"label"`
	AmountRaw string `json:"amountRaw"`
	Reason    string `json:"reason"`
}

type AllocationPreviewSummary struct {
	FiscalYear           int     `json:"fiscalYear"`
	MatchedCount         int     `json:"matchedCount"`
	MatchedDeptCount     int     `json:"matchedDeptCount"`
	MatchedProgramCount  int     `json:"matchedProgramCount"`
	NewProgramCount      int     `json:"newProgramCount"`
	UnmatchedDeptCount   int     `json:"unmatchedDeptCount"`
	UnmatchedProgCount   int     `json:"unmatchedProgramCount"`
	SkippedCount         int     `json:"skippedCount"`
	ImportTotalAmount    float64 `json:"importTotalAmount"`
	ImportDeptAmount     float64 `json:"importDeptAmount"`
	ImportProgramAmount  float64 `json:"importProgramAmount"`
	UnmatchedTotalAmount float64 `json:"unmatchedTotalAmount"`
	PreviousYearTotal    float64 `json:"previousYearTotal"`
	NewYearTotal         float64 `json:"newYearTotal"`
}

type AllocationPreviewResult struct {
	Matched              []AllocationPreviewMatchedItem   `json:"matched"`
	UnmatchedDepartments []AllocationPreviewUnmatchedItem `json:"unmatchedDepartments"`
	UnmatchedPrograms    []AllocationPreviewUnmatchedItem `json:"unmatchedPrograms"`
	Skipped              []AllocationPreviewSkippedItem   `json:"skipped"`
	Summary              AllocationPreviewSummary         `json:"summary"`
}

type AllocationRoundDTO struct {
	ID             string    `json:"id"`
	FiscalYear     int       `json:"fiscalYear"`
	RoundName      string    `json:"roundName"`
	BudgetCodeID   *string   `json:"budgetCodeId,omitempty"`
	BudgetCode     string    `json:"budgetCode"`
	BudgetCodeName string    `json:"budgetCodeName,omitempty"`
	SourceFilename string    `json:"sourceFilename"`
	TotalAmount    float64   `json:"totalAmount"`
	ItemCount      int       `json:"itemCount"`
	DeptItemCount  int       `json:"deptItemCount"`
	ProgItemCount  int       `json:"programItemCount"`
	CreatedBy      *string   `json:"createdBy,omitempty"`
	CreatedByName  string    `json:"createdByName,omitempty"`
	CreatedAt      time.Time `json:"createdAt"`
}

type AllocationRoundItemDTO struct {
	ID          string    `json:"id"`
	RoundID     string    `json:"roundId"`
	FiscalYear  int       `json:"fiscalYear"`
	TargetType  string    `json:"targetType"`
	TargetID    string    `json:"targetId"`
	TargetCode  string    `json:"targetCode,omitempty"`
	TargetName  string    `json:"targetName"`
	ProgramType string    `json:"programType,omitempty"`
	SourceLabel string    `json:"sourceLabel"`
	Amount      float64   `json:"amount"`
	CreatedAt   time.Time `json:"createdAt"`
}

type AllocationRoundDetail struct {
	Round AllocationRoundDTO       `json:"round"`
	Items []AllocationRoundItemDTO `json:"items"`
}

type AllocationRoundsListResult struct {
	FiscalYear            int                  `json:"fiscalYear"`
	Rounds                []AllocationRoundDTO `json:"rounds"`
	TotalAccumulated      float64              `json:"totalAccumulated"`
	DepartmentAccumulated float64              `json:"departmentAccumulated"`
	ProgramAccumulated    float64              `json:"programAccumulated"`
	SuggestedNextRound    string               `json:"suggestedNextRound"`
}

type AllocationSummaryRow struct {
	TargetType  string  `json:"targetType"` // "department" | "program"
	TargetID    string  `json:"targetId"`
	TargetCode  string  `json:"targetCode,omitempty"`
	TargetName  string  `json:"targetName"`
	ProgramType string  `json:"programType,omitempty"`
	RoundCount  int     `json:"roundCount"`
	TotalAmount float64 `json:"totalAmount"`
}

type AllocationFiscalSummary struct {
	FiscalYear            int                    `json:"fiscalYear"`
	RoundCount            int                    `json:"roundCount"`
	TotalAccumulated      float64                `json:"totalAccumulated"`
	DepartmentAccumulated float64                `json:"departmentAccumulated"`
	ProgramAccumulated    float64                `json:"programAccumulated"`
	Items                 []AllocationSummaryRow `json:"items"`
}

type CommitAllocationItemInput struct {
	TargetType  string  `json:"targetType"` // "department" | "program"
	TargetID    string  `json:"targetId,omitempty"`
	ProgramType string  `json:"programType,omitempty"`
	SourceLabel string  `json:"sourceLabel"`
	Amount      float64 `json:"amount"`
}

// NormalizeThaiSpaces trims and collapses internal whitespace into a single space.
func NormalizeThaiSpaces(s string) string {
	return strings.Join(strings.Fields(strings.TrimSpace(s)), " ")
}

// NormalizeFiscalYearBE ensures fiscal year is represented in Buddhist Era (e.g. 2570).
func NormalizeFiscalYearBE(fy int) int {
	if fy > 0 && fy < 2400 {
		return fy + 543
	}
	return fy
}

// ParseAllocationAmount parses numeric strings with optional commas (e.g. "2,345,678", "34,005.50").
// Returns (amount, true) only for finite values strictly greater than 0.
func ParseAllocationAmount(raw string) (float64, bool) {
	cleaned := strings.TrimSpace(raw)
	if cleaned == "" || cleaned == "-" || cleaned == "–" || cleaned == "—" {
		return 0, false
	}
	cleaned = strings.ReplaceAll(cleaned, ",", "")
	cleaned = strings.ReplaceAll(cleaned, " ", "")
	val, err := strconv.ParseFloat(cleaned, 64)
	if err != nil || math.IsNaN(val) || math.IsInf(val, 0) || val <= 0 {
		return 0, false
	}
	return math.Round(val*100) / 100, true
}

// ClassifyAllocationLabel determines whether column A represents a department short name
// (ends with "."), a plan/project/activity (starts with แผนงาน/โครงการ/กิจกรรม), or other.
func ClassifyAllocationLabel(raw string) (kind string, programType string) {
	label := NormalizeThaiSpaces(raw)
	if label == "" {
		return "other", ""
	}
	for _, prefix := range validProgramPrefixes {
		if strings.HasPrefix(label, prefix) && len([]rune(strings.TrimSpace(strings.TrimPrefix(label, prefix)))) > 0 {
			return "program", prefix
		}
	}
	if strings.HasSuffix(label, ".") && len([]rune(strings.TrimSpace(strings.TrimSuffix(label, ".")))) > 0 {
		return "department", ""
	}
	return "other", ""
}

// ValidateBudgetProgram validates and normalizes a plan/project/activity name and type.
func ValidateBudgetProgram(programType, rawName string) (string, string, error) {
	name := NormalizeThaiSpaces(rawName)
	if name == "" {
		return "", "", fmt.Errorf("%w: กรุณาระบุชื่อแผนงาน/ผลผลิต/โครงการ/กิจกรรม", ErrInvalidProgram)
	}

	detectedType := ""
	for _, prefix := range validProgramPrefixes {
		if strings.HasPrefix(name, prefix) {
			rest := strings.TrimSpace(strings.TrimPrefix(name, prefix))
			if rest == "" {
				return "", "", fmt.Errorf("%w: กรุณาระบุชื่อต่อท้ายคำว่า %q", ErrInvalidProgram, prefix)
			}
			detectedType = prefix
			break
		}
	}
	if detectedType == "" {
		return "", "", fmt.Errorf("%w: ชื่อต้องขึ้นต้นด้วยคำว่า \"แผนงาน\", \"ผลผลิต\", \"โครงการ\" หรือ \"กิจกรรม\"", ErrInvalidProgram)
	}

	cleanType := strings.TrimSpace(programType)
	if cleanType == "" {
		cleanType = detectedType
	}
	if cleanType != detectedType {
		return "", "", fmt.Errorf("%w: ประเภท (%s) ไม่ตรงกับคำนำหน้าของชื่อ (%s)", ErrInvalidProgram, cleanType, detectedType)
	}

	return cleanType, name, nil
}

// BuildAllocationPreview classifies and matches Excel rows against known departments and programs.
func BuildAllocationPreview(
	fiscalYear int,
	rows []ExcelImportRowInput,
	departments []AllocationDeptRef,
	programs []BudgetProgram,
	prevDeptTotals map[string]float64,
	prevProgTotals map[string]float64,
) AllocationPreviewResult {
	fyBE := NormalizeFiscalYearBE(fiscalYear)

	// Build department lookup maps: exact normalized short_name + dot-stripped fallback (only when unambiguous)
	deptExact := make(map[string]AllocationDeptRef, len(departments))
	deptNoDot := make(map[string][]AllocationDeptRef, len(departments))
	for _, d := range departments {
		norm := NormalizeThaiSpaces(d.ShortName)
		if norm == "" {
			continue
		}
		lower := strings.ToLower(norm)
		if _, exists := deptExact[lower]; !exists {
			deptExact[lower] = d
		}
		stripped := strings.ToLower(strings.TrimSuffix(norm, "."))
		if stripped != "" {
			deptNoDot[stripped] = append(deptNoDot[stripped], d)
		}
	}

	// Build program lookup map (active programs preferred, fallback to inactive if exact name matches)
	progExact := make(map[string]BudgetProgram, len(programs))
	for _, p := range programs {
		norm := strings.ToLower(NormalizeThaiSpaces(p.Name))
		if norm == "" {
			continue
		}
		existing, exists := progExact[norm]
		if !exists || (!existing.IsActive && p.IsActive) {
			progExact[norm] = p
		}
	}

	matched := make([]AllocationPreviewMatchedItem, 0)
	matchedIdx := make(map[string]int) // key: targetType + ":" + targetID
	unmatchedDepts := make([]AllocationPreviewUnmatchedItem, 0)
	unmatchedProgs := make([]AllocationPreviewUnmatchedItem, 0)
	skipped := make([]AllocationPreviewSkippedItem, 0)

	for _, row := range rows {
		label := NormalizeThaiSpaces(row.Label)
		amount, validAmount := ParseAllocationAmount(row.AmountRaw)
		if !validAmount {
			if label == "" && strings.TrimSpace(row.AmountRaw) == "" {
				// Ignore completely blank trailing rows silently? Keep skipped only if either col has text
				continue
			}
			skipped = append(skipped, AllocationPreviewSkippedItem{
				RowNumber: row.RowNumber,
				Label:     label,
				AmountRaw: strings.TrimSpace(row.AmountRaw),
				Reason:    "ไม่มีจำนวนเงินหรือเป็นสัญลักษณ์ขีด (-)",
			})
			continue
		}

		kind, progType := ClassifyAllocationLabel(label)
		switch kind {
		case "department":
			lower := strings.ToLower(label)
			dept, found := deptExact[lower]
			if !found {
				stripped := strings.ToLower(strings.TrimSuffix(label, "."))
				if candidates := deptNoDot[stripped]; len(candidates) == 1 {
					dept = candidates[0]
					found = true
				}
			}
			if !found {
				unmatchedDepts = append(unmatchedDepts, AllocationPreviewUnmatchedItem{
					RowNumber: row.RowNumber,
					Label:     label,
					Amount:    amount,
				})
				continue
			}
			key := "department:" + dept.ID
			if idx, exists := matchedIdx[key]; exists {
				matched[idx].Amount = roundMoney(matched[idx].Amount + amount)
				matched[idx].NewAccumulated = roundMoney(matched[idx].PreviousAccumulated + matched[idx].Amount)
				matched[idx].RowNumbers = append(matched[idx].RowNumbers, row.RowNumber)
			} else {
				prev := 0.0
				if prevDeptTotals != nil {
					prev = roundMoney(prevDeptTotals[dept.ID])
				}
				matchedIdx[key] = len(matched)
				matched = append(matched, AllocationPreviewMatchedItem{
					TargetType:          "department",
					TargetID:            dept.ID,
					TargetCode:          dept.ShortName,
					TargetName:          dept.FullName,
					SourceLabel:         label,
					Amount:              amount,
					PreviousAccumulated: prev,
					NewAccumulated:      roundMoney(prev + amount),
					RowNumbers:          []int{row.RowNumber},
				})
			}

		case "program":
			lower := strings.ToLower(label)
			prog, found := progExact[lower]
			if !found || !prog.IsActive {
				// Auto-add programs during import commit instead of blocking as unmatched
				key := "program_new:" + lower
				if idx, exists := matchedIdx[key]; exists {
					matched[idx].Amount = roundMoney(matched[idx].Amount + amount)
					matched[idx].NewAccumulated = roundMoney(matched[idx].PreviousAccumulated + matched[idx].Amount)
					matched[idx].RowNumbers = append(matched[idx].RowNumbers, row.RowNumber)
				} else {
					matchedIdx[key] = len(matched)
					matched = append(matched, AllocationPreviewMatchedItem{
						TargetType:          "program",
						TargetID:            "",
						TargetName:          label,
						ProgramType:         progType,
						SourceLabel:         label,
						Amount:              amount,
						PreviousAccumulated: 0,
						NewAccumulated:      amount,
						RowNumbers:          []int{row.RowNumber},
						IsNewProgram:        true,
					})
				}
				continue
			}
			key := "program:" + prog.ID
			if idx, exists := matchedIdx[key]; exists {
				matched[idx].Amount = roundMoney(matched[idx].Amount + amount)
				matched[idx].NewAccumulated = roundMoney(matched[idx].PreviousAccumulated + matched[idx].Amount)
				matched[idx].RowNumbers = append(matched[idx].RowNumbers, row.RowNumber)
			} else {
				prev := 0.0
				if prevProgTotals != nil {
					prev = roundMoney(prevProgTotals[prog.ID])
				}
				matchedIdx[key] = len(matched)
				matched = append(matched, AllocationPreviewMatchedItem{
					TargetType:          "program",
					TargetID:            prog.ID,
					TargetName:          prog.Name,
					ProgramType:         prog.ProgramType,
					SourceLabel:         label,
					Amount:              amount,
					PreviousAccumulated: prev,
					NewAccumulated:      roundMoney(prev + amount),
					RowNumbers:          []int{row.RowNumber},
				})
			}

		default:
			skipped = append(skipped, AllocationPreviewSkippedItem{
				RowNumber: row.RowNumber,
				Label:     label,
				AmountRaw: strings.TrimSpace(row.AmountRaw),
				Reason:    "ไม่ใช่อักษรย่อหน่วยงาน (ลงท้ายด้วย .) หรือ แผนงาน/ผลผลิต/โครงการ/กิจกรรม",
			})
		}
	}

	summary := AllocationPreviewSummary{
		FiscalYear:         fyBE,
		MatchedCount:       len(matched),
		UnmatchedDeptCount: len(unmatchedDepts),
		UnmatchedProgCount: len(unmatchedProgs),
		SkippedCount:       len(skipped),
	}

	for _, m := range matched {
		summary.ImportTotalAmount = roundMoney(summary.ImportTotalAmount + m.Amount)
		if m.TargetType == "department" {
			summary.MatchedDeptCount++
			summary.ImportDeptAmount = roundMoney(summary.ImportDeptAmount + m.Amount)
		} else {
			summary.MatchedProgramCount++
			summary.ImportProgramAmount = roundMoney(summary.ImportProgramAmount + m.Amount)
			if m.IsNewProgram {
				summary.NewProgramCount++
			}
		}
	}
	for _, u := range unmatchedDepts {
		summary.UnmatchedTotalAmount = roundMoney(summary.UnmatchedTotalAmount + u.Amount)
	}
	for _, u := range unmatchedProgs {
		summary.UnmatchedTotalAmount = roundMoney(summary.UnmatchedTotalAmount + u.Amount)
	}
	for _, v := range prevDeptTotals {
		summary.PreviousYearTotal = roundMoney(summary.PreviousYearTotal + v)
	}
	for _, v := range prevProgTotals {
		summary.PreviousYearTotal = roundMoney(summary.PreviousYearTotal + v)
	}
	summary.NewYearTotal = roundMoney(summary.PreviousYearTotal + summary.ImportTotalAmount)

	return AllocationPreviewResult{
		Matched:              matched,
		UnmatchedDepartments: unmatchedDepts,
		UnmatchedPrograms:    unmatchedProgs,
		Skipped:              skipped,
		Summary:              summary,
	}
}

func roundMoney(v float64) float64 {
	return math.Round(v*100) / 100
}

// BudgetAllocationService manages budget programs, multi-round allocations, and sync to budgets table.
type BudgetAllocationService struct {
	pool        *pgxpool.Pool
	schemaMu    sync.Mutex
	schemaReady bool
}

func NewBudgetAllocationService(pool *pgxpool.Pool) *BudgetAllocationService {
	return &BudgetAllocationService{pool: pool}
}

func (s *BudgetAllocationService) EnsureSchema(ctx context.Context) error {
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
		CREATE TABLE IF NOT EXISTS budget_programs (
			id TEXT PRIMARY KEY,
			fiscal_year INTEGER NOT NULL DEFAULT 2570,
			program_type TEXT NOT NULL CHECK (program_type IN ('แผนงาน', 'ผลผลิต', 'โครงการ', 'กิจกรรม')),
			name TEXT NOT NULL,
			description TEXT,
			is_active BOOLEAN NOT NULL DEFAULT TRUE,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			UNIQUE (fiscal_year, name)
		);
		ALTER TABLE budget_programs
			ADD COLUMN IF NOT EXISTS fiscal_year INTEGER NOT NULL DEFAULT 2570;
		ALTER TABLE budget_programs DROP CONSTRAINT IF EXISTS budget_programs_program_type_check;
		ALTER TABLE budget_programs
			ADD CONSTRAINT budget_programs_program_type_check
			CHECK (program_type IN ('แผนงาน', 'ผลผลิต', 'โครงการ', 'กิจกรรม'));
		ALTER TABLE budget_programs DROP CONSTRAINT IF EXISTS budget_programs_name_key;
		DO $$
		BEGIN
			IF NOT EXISTS (
				SELECT 1 FROM pg_constraint
				WHERE conname = 'budget_programs_fiscal_year_name_key'
				  AND conrelid = 'budget_programs'::regclass
			) THEN
				ALTER TABLE budget_programs
					ADD CONSTRAINT budget_programs_fiscal_year_name_key UNIQUE (fiscal_year, name);
			END IF;
		END $$;
		CREATE INDEX IF NOT EXISTS budget_programs_type_idx ON budget_programs (program_type, is_active);
		CREATE INDEX IF NOT EXISTS budget_programs_fy_type_idx ON budget_programs (fiscal_year DESC, program_type, is_active);

		CREATE TABLE IF NOT EXISTS budget_allocation_rounds (
			id TEXT PRIMARY KEY,
			fiscal_year INTEGER NOT NULL,
			round_name TEXT NOT NULL,
			budget_code_id TEXT REFERENCES budget_codes(id) ON DELETE SET NULL,
			budget_code TEXT NOT NULL DEFAULT '',
			budget_code_name TEXT NOT NULL DEFAULT '',
			source_filename TEXT NOT NULL DEFAULT '',
			total_amount NUMERIC(15, 2) NOT NULL DEFAULT 0,
			item_count INTEGER NOT NULL DEFAULT 0,
			created_by TEXT REFERENCES "user"(id) ON DELETE SET NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			UNIQUE (fiscal_year, round_name)
		);
		ALTER TABLE budget_allocation_rounds
			ADD COLUMN IF NOT EXISTS budget_code_id TEXT REFERENCES budget_codes(id) ON DELETE SET NULL,
			ADD COLUMN IF NOT EXISTS budget_code TEXT NOT NULL DEFAULT '',
			ADD COLUMN IF NOT EXISTS budget_code_name TEXT NOT NULL DEFAULT '';
		CREATE INDEX IF NOT EXISTS budget_allocation_rounds_fy_idx
			ON budget_allocation_rounds (fiscal_year DESC, created_at ASC);
		CREATE INDEX IF NOT EXISTS budget_allocation_rounds_code_idx
			ON budget_allocation_rounds (fiscal_year, budget_code);

		CREATE TABLE IF NOT EXISTS budget_allocation_items (
			id TEXT PRIMARY KEY,
			round_id TEXT NOT NULL REFERENCES budget_allocation_rounds(id) ON DELETE CASCADE,
			fiscal_year INTEGER NOT NULL,
			target_type TEXT NOT NULL CHECK (target_type IN ('department', 'program')),
			department_id TEXT REFERENCES departments(id) ON DELETE CASCADE,
			program_id TEXT REFERENCES budget_programs(id) ON DELETE CASCADE,
			source_label TEXT NOT NULL,
			amount NUMERIC(15, 2) NOT NULL CHECK (amount > 0),
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			CHECK (
				(target_type = 'department' AND department_id IS NOT NULL AND program_id IS NULL)
				OR (target_type = 'program' AND program_id IS NOT NULL AND department_id IS NULL)
			)
		);
		CREATE INDEX IF NOT EXISTS budget_allocation_items_round_idx
			ON budget_allocation_items (round_id);
		CREATE INDEX IF NOT EXISTS budget_allocation_items_fy_dept_idx
			ON budget_allocation_items (fiscal_year, department_id)
			WHERE target_type = 'department';
		CREATE INDEX IF NOT EXISTS budget_allocation_items_fy_prog_idx
			ON budget_allocation_items (fiscal_year, program_id)
			WHERE target_type = 'program';
	`)
	if err == nil {
		s.schemaReady = true
	}
	return err
}

func (s *BudgetAllocationService) ListPrograms(ctx context.Context, fiscalYear int, programType string, activeOnly bool) ([]BudgetProgram, error) {
	if s == nil || s.pool == nil {
		return []BudgetProgram{}, nil
	}
	if err := s.EnsureSchema(ctx); err != nil {
		return nil, err
	}

	fyBE := NormalizeFiscalYearBE(fiscalYear)
	query := `
		SELECT id, fiscal_year, program_type, name, description, is_active, created_at, updated_at
		FROM budget_programs
		WHERE ($1::int = 0 OR fiscal_year = $1)
		  AND ($2::text = '' OR program_type = $2)
		  AND ($3::boolean = false OR is_active = true)
		ORDER BY fiscal_year DESC, program_type ASC, name ASC
	`
	rows, err := s.pool.Query(ctx, query, fyBE, strings.TrimSpace(programType), activeOnly)
	if err != nil {
		return nil, fmt.Errorf("list budget programs: %w", err)
	}
	defer rows.Close()

	results := make([]BudgetProgram, 0)
	for rows.Next() {
		var p BudgetProgram
		if scanErr := rows.Scan(&p.ID, &p.FiscalYear, &p.ProgramType, &p.Name, &p.Description, &p.IsActive, &p.CreatedAt, &p.UpdatedAt); scanErr != nil {
			return nil, fmt.Errorf("scan budget program: %w", scanErr)
		}
		results = append(results, p)
	}
	return results, rows.Err()
}

func (s *BudgetAllocationService) CreateProgram(ctx context.Context, fiscalYear int, programType, rawName string, description *string, isActive *bool) (*BudgetProgram, error) {
	fyBE := NormalizeFiscalYearBE(fiscalYear)
	if fyBE <= 0 {
		return nil, fmt.Errorf("%w: กรุณาระบุปีงบประมาณ (พ.ศ.)", ErrInvalidProgram)
	}
	pType, name, err := ValidateBudgetProgram(programType, rawName)
	if err != nil {
		return nil, err
	}
	if s == nil || s.pool == nil {
		return nil, ErrAllocationDBUnavailable
	}
	if err := s.EnsureSchema(ctx); err != nil {
		return nil, err
	}

	active := true
	if isActive != nil {
		active = *isActive
	}
	var desc *string
	if description != nil {
		trimmed := strings.TrimSpace(*description)
		if trimmed != "" {
			desc = &trimmed
		}
	}

	id := uuid.New().String()
	var created BudgetProgram
	err = s.pool.QueryRow(ctx, `
		INSERT INTO budget_programs (id, fiscal_year, program_type, name, description, is_active, created_at, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())
		RETURNING id, fiscal_year, program_type, name, description, is_active, created_at, updated_at
	`, id, fyBE, pType, name, desc, active).Scan(
		&created.ID, &created.FiscalYear, &created.ProgramType, &created.Name, &created.Description, &created.IsActive, &created.CreatedAt, &created.UpdatedAt,
	)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return nil, ErrDuplicateProgram
		}
		return nil, fmt.Errorf("create budget program: %w", err)
	}
	return &created, nil
}

func (s *BudgetAllocationService) UpdateProgram(ctx context.Context, id string, fiscalYear *int, programType, rawName, description *string, isActive *bool) (*BudgetProgram, error) {
	if s == nil || s.pool == nil {
		return nil, ErrAllocationDBUnavailable
	}
	if err := s.EnsureSchema(ctx); err != nil {
		return nil, err
	}

	var cur BudgetProgram
	err := s.pool.QueryRow(ctx, `
		SELECT id, fiscal_year, program_type, name, description, is_active, created_at, updated_at
		FROM budget_programs WHERE id = $1
	`, id).Scan(&cur.ID, &cur.FiscalYear, &cur.ProgramType, &cur.Name, &cur.Description, &cur.IsActive, &cur.CreatedAt, &cur.UpdatedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrProgramNotFound
		}
		return nil, fmt.Errorf("load budget program: %w", err)
	}

	nextFY := cur.FiscalYear
	if fiscalYear != nil && *fiscalYear > 0 {
		nextFY = NormalizeFiscalYearBE(*fiscalYear)
	}
	nextType := cur.ProgramType
	if programType != nil && strings.TrimSpace(*programType) != "" {
		nextType = *programType
	}
	nextName := cur.Name
	if rawName != nil && strings.TrimSpace(*rawName) != "" {
		nextName = *rawName
	}
	validatedType, validatedName, valErr := ValidateBudgetProgram(nextType, nextName)
	if valErr != nil {
		return nil, valErr
	}

	nextDesc := cur.Description
	if description != nil {
		trimmed := strings.TrimSpace(*description)
		if trimmed == "" {
			nextDesc = nil
		} else {
			nextDesc = &trimmed
		}
	}
	nextActive := cur.IsActive
	if isActive != nil {
		nextActive = *isActive
	}

	var updated BudgetProgram
	err = s.pool.QueryRow(ctx, `
		UPDATE budget_programs
		SET fiscal_year = $1, program_type = $2, name = $3, description = $4, is_active = $5, updated_at = NOW()
		WHERE id = $6
		RETURNING id, fiscal_year, program_type, name, description, is_active, created_at, updated_at
	`, nextFY, validatedType, validatedName, nextDesc, nextActive, id).Scan(
		&updated.ID, &updated.FiscalYear, &updated.ProgramType, &updated.Name, &updated.Description, &updated.IsActive, &updated.CreatedAt, &updated.UpdatedAt,
	)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return nil, ErrDuplicateProgram
		}
		return nil, fmt.Errorf("update budget program: %w", err)
	}
	return &updated, nil
}

func (s *BudgetAllocationService) DeleteProgram(ctx context.Context, id string) error {
	if s == nil || s.pool == nil {
		return ErrAllocationDBUnavailable
	}
	if err := s.EnsureSchema(ctx); err != nil {
		return err
	}

	var usageCount int
	if err := s.pool.QueryRow(ctx, `SELECT COUNT(*)::int FROM budget_allocation_items WHERE program_id = $1`, id).Scan(&usageCount); err != nil {
		return fmt.Errorf("check program usage: %w", err)
	}
	if usageCount > 0 {
		return ErrProgramInUse
	}

	res, err := s.pool.Exec(ctx, `DELETE FROM budget_programs WHERE id = $1`, id)
	if err != nil {
		return fmt.Errorf("delete budget program: %w", err)
	}
	if res.RowsAffected() == 0 {
		return ErrProgramNotFound
	}
	return nil
}

func (s *BudgetAllocationService) PreviewAllocationImport(ctx context.Context, fiscalYear int, rows []ExcelImportRowInput) (*AllocationPreviewResult, error) {
	fyBE := NormalizeFiscalYearBE(fiscalYear)
	if fyBE <= 0 {
		return nil, fmt.Errorf("%w: กรุณาระบุปีงบประมาณให้ถูกต้อง", ErrInvalidRound)
	}
	if s == nil || s.pool == nil {
		res := BuildAllocationPreview(fyBE, rows, nil, nil, nil, nil)
		return &res, nil
	}
	if err := s.EnsureSchema(ctx); err != nil {
		return nil, err
	}

	// 1. Load departments
	deptRows, err := s.pool.Query(ctx, `
		SELECT id, COALESCE(short_name, ''), full_name
		FROM departments
		WHERE COALESCE(is_active, true) = true
		ORDER BY full_name ASC
	`)
	if err != nil {
		return nil, fmt.Errorf("load departments: %w", err)
	}
	defer deptRows.Close()

	departments := make([]AllocationDeptRef, 0)
	for deptRows.Next() {
		var d AllocationDeptRef
		if scanErr := deptRows.Scan(&d.ID, &d.ShortName, &d.FullName); scanErr == nil {
			departments = append(departments, d)
		}
	}

	// 2. Load budget programs for this fiscal year
	programs, err := s.ListPrograms(ctx, fyBE, "", false)
	if err != nil {
		return nil, err
	}

	// 3. Load previous accumulated totals for this fiscal year
	prevDeptTotals := make(map[string]float64)
	prevProgTotals := make(map[string]float64)

	accRows, err := s.pool.Query(ctx, `
		SELECT target_type, COALESCE(department_id, ''), COALESCE(program_id, ''), COALESCE(SUM(amount), 0)::float8
		FROM budget_allocation_items
		WHERE fiscal_year = $1
		GROUP BY target_type, department_id, program_id
	`, fyBE)
	if err != nil {
		return nil, fmt.Errorf("load accumulated totals: %w", err)
	}
	defer accRows.Close()

	for accRows.Next() {
		var tType, deptID, progID string
		var sumAmt float64
		if scanErr := accRows.Scan(&tType, &deptID, &progID, &sumAmt); scanErr == nil {
			if tType == "department" && deptID != "" {
				prevDeptTotals[deptID] = roundMoney(sumAmt)
			} else if tType == "program" && progID != "" {
				prevProgTotals[progID] = roundMoney(sumAmt)
			}
		}
	}

	res := BuildAllocationPreview(fyBE, rows, departments, programs, prevDeptTotals, prevProgTotals)
	return &res, nil
}

func (s *BudgetAllocationService) ListRounds(ctx context.Context, fiscalYear int) (*AllocationRoundsListResult, error) {
	fyBE := NormalizeFiscalYearBE(fiscalYear)
	if fyBE <= 0 {
		return nil, fmt.Errorf("%w: กรุณาระบุปีงบประมาณให้ถูกต้อง", ErrInvalidRound)
	}
	out := &AllocationRoundsListResult{
		FiscalYear:         fyBE,
		Rounds:             make([]AllocationRoundDTO, 0),
		SuggestedNextRound: "งวดที่ 1",
	}
	if s == nil || s.pool == nil {
		return out, nil
	}
	if err := s.EnsureSchema(ctx); err != nil {
		return nil, err
	}

	rows, err := s.pool.Query(ctx, `
		SELECT
			r.id, r.fiscal_year, r.round_name,
			r.budget_code_id, COALESCE(r.budget_code, ''), COALESCE(r.budget_code_name, ''),
			r.source_filename,
			r.total_amount::float8, r.item_count,
			COALESCE(SUM(CASE WHEN i.target_type = 'department' THEN 1 ELSE 0 END), 0)::int AS dept_cnt,
			COALESCE(SUM(CASE WHEN i.target_type = 'program' THEN 1 ELSE 0 END), 0)::int AS prog_cnt,
			r.created_by, COALESCE(u.name, ''), r.created_at
		FROM budget_allocation_rounds r
		LEFT JOIN budget_allocation_items i ON i.round_id = r.id
		LEFT JOIN "user" u ON u.id = r.created_by
		WHERE r.fiscal_year = $1
		GROUP BY r.id, u.name
		ORDER BY r.created_at ASC
	`, fyBE)
	if err != nil {
		return nil, fmt.Errorf("list allocation rounds: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var r AllocationRoundDTO
		if scanErr := rows.Scan(
			&r.ID, &r.FiscalYear, &r.RoundName,
			&r.BudgetCodeID, &r.BudgetCode, &r.BudgetCodeName,
			&r.SourceFilename,
			&r.TotalAmount, &r.ItemCount, &r.DeptItemCount, &r.ProgItemCount,
			&r.CreatedBy, &r.CreatedByName, &r.CreatedAt,
		); scanErr != nil {
			return nil, fmt.Errorf("scan allocation round: %w", scanErr)
		}
		out.Rounds = append(out.Rounds, r)
	}

	// Calculate split accumulated totals across all rounds in this fiscal year
	var deptSum, progSum float64
	if err := s.pool.QueryRow(ctx, `
		SELECT
			COALESCE(SUM(CASE WHEN target_type = 'department' THEN amount ELSE 0 END), 0)::float8,
			COALESCE(SUM(CASE WHEN target_type = 'program' THEN amount ELSE 0 END), 0)::float8
		FROM budget_allocation_items
		WHERE fiscal_year = $1
	`, fyBE).Scan(&deptSum, &progSum); err != nil {
		return nil, fmt.Errorf("sum allocation totals: %w", err)
	}

	out.DepartmentAccumulated = roundMoney(deptSum)
	out.ProgramAccumulated = roundMoney(progSum)
	out.TotalAccumulated = roundMoney(deptSum + progSum)
	out.SuggestedNextRound = fmt.Sprintf("งวดที่ %d", len(out.Rounds)+1)
	return out, nil
}

func (s *BudgetAllocationService) GetRoundDetail(ctx context.Context, roundID string) (*AllocationRoundDetail, error) {
	if s == nil || s.pool == nil {
		return nil, ErrAllocationDBUnavailable
	}
	if err := s.EnsureSchema(ctx); err != nil {
		return nil, err
	}

	var r AllocationRoundDTO
	err := s.pool.QueryRow(ctx, `
		SELECT
			r.id, r.fiscal_year, r.round_name,
			r.budget_code_id, COALESCE(r.budget_code, ''), COALESCE(r.budget_code_name, ''),
			r.source_filename,
			r.total_amount::float8, r.item_count,
			r.created_by, COALESCE(u.name, ''), r.created_at
		FROM budget_allocation_rounds r
		LEFT JOIN "user" u ON u.id = r.created_by
		WHERE r.id = $1
	`, roundID).Scan(
		&r.ID, &r.FiscalYear, &r.RoundName,
		&r.BudgetCodeID, &r.BudgetCode, &r.BudgetCodeName,
		&r.SourceFilename,
		&r.TotalAmount, &r.ItemCount,
		&r.CreatedBy, &r.CreatedByName, &r.CreatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrRoundNotFound
		}
		return nil, fmt.Errorf("get round: %w", err)
	}

	rows, err := s.pool.Query(ctx, `
		SELECT
			i.id, i.round_id, i.fiscal_year, i.target_type,
			COALESCE(i.department_id, i.program_id, ''),
			COALESCE(d.short_name, ''),
			COALESCE(d.full_name, p.name, i.source_label),
			COALESCE(p.program_type, ''),
			i.source_label, i.amount::float8, i.created_at
		FROM budget_allocation_items i
		LEFT JOIN departments d ON d.id = i.department_id
		LEFT JOIN budget_programs p ON p.id = i.program_id
		WHERE i.round_id = $1
		ORDER BY i.target_type ASC, i.source_label ASC
	`, roundID)
	if err != nil {
		return nil, fmt.Errorf("get round items: %w", err)
	}
	defer rows.Close()

	items := make([]AllocationRoundItemDTO, 0)
	for rows.Next() {
		var it AllocationRoundItemDTO
		if scanErr := rows.Scan(
			&it.ID, &it.RoundID, &it.FiscalYear, &it.TargetType,
			&it.TargetID, &it.TargetCode, &it.TargetName, &it.ProgramType,
			&it.SourceLabel, &it.Amount, &it.CreatedAt,
		); scanErr != nil {
			return nil, fmt.Errorf("scan round item: %w", scanErr)
		}
		if it.TargetType == "department" {
			r.DeptItemCount++
		} else {
			r.ProgItemCount++
		}
		items = append(items, it)
	}

	return &AllocationRoundDetail{
		Round: r,
		Items: items,
	}, nil
}

func (s *BudgetAllocationService) CreateRound(
	ctx context.Context,
	fiscalYear int,
	roundName string,
	budgetCodeID string,
	budgetCode string,
	sourceFilename string,
	createdByUserID string,
	items []CommitAllocationItemInput,
) (*AllocationRoundDetail, error) {
	fyBE := NormalizeFiscalYearBE(fiscalYear)
	cleanRoundName := NormalizeThaiSpaces(roundName)
	cleanBudgetCodeID := strings.TrimSpace(budgetCodeID)
	cleanBudgetCode := strings.TrimSpace(budgetCode)
	if fyBE <= 0 {
		return nil, fmt.Errorf("%w: กรุณาเลือกปีงบประมาณ", ErrInvalidRound)
	}
	if cleanBudgetCodeID == "" && cleanBudgetCode == "" {
		return nil, ErrBudgetCodeRequired
	}
	if cleanRoundName == "" {
		return nil, fmt.Errorf("%w: กรุณาระบุชื่องวดจัดสรรงบประมาณ", ErrInvalidRound)
	}
	if len(items) == 0 {
		return nil, fmt.Errorf("%w: ไม่มีรายการที่จะนำเข้า", ErrInvalidRound)
	}

	// Merge duplicate target entries defensively and validate every amount > 0
	type mergedKey struct {
		targetType string
		targetKey  string
	}
	mergedMap := make(map[mergedKey]*CommitAllocationItemInput, len(items))
	orderedKeys := make([]mergedKey, 0, len(items))
	for _, it := range items {
		tType := strings.TrimSpace(it.TargetType)
		tID := strings.TrimSpace(it.TargetID)
		cleanLabel := NormalizeThaiSpaces(it.SourceLabel)
		amt := roundMoney(it.Amount)
		if amt <= 0 {
			return nil, fmt.Errorf("%w: จำนวนเงินไม่ถูกต้อง (%s)", ErrInvalidRound, it.SourceLabel)
		}

		var dedupKey string
		var validatedProgType string
		switch tType {
		case "department":
			if tID == "" {
				return nil, fmt.Errorf("%w: ไม่พบรหัสหน่วยงาน (%s)", ErrInvalidRound, it.SourceLabel)
			}
			dedupKey = tID
		case "program":
			if tID != "" {
				dedupKey = "id:" + tID
			} else {
				pType, validName, valErr := ValidateBudgetProgram(it.ProgramType, cleanLabel)
				if valErr != nil {
					return nil, fmt.Errorf("%w: %v", ErrInvalidRound, valErr)
				}
				validatedProgType = pType
				cleanLabel = validName
				dedupKey = "new:" + strings.ToLower(validName)
			}
		default:
			return nil, fmt.Errorf("%w: ประเภทรายการจัดสรรไม่ถูกต้อง (%s)", ErrInvalidRound, it.SourceLabel)
		}

		k := mergedKey{targetType: tType, targetKey: dedupKey}
		if existing, ok := mergedMap[k]; ok {
			existing.Amount = roundMoney(existing.Amount + amt)
		} else {
			copyItem := CommitAllocationItemInput{
				TargetType:  tType,
				TargetID:    tID,
				ProgramType: validatedProgType,
				SourceLabel: cleanLabel,
				Amount:      amt,
			}
			mergedMap[k] = &copyItem
			orderedKeys = append(orderedKeys, k)
		}
	}

	if s == nil || s.pool == nil {
		return nil, ErrAllocationDBUnavailable
	}
	if err := s.EnsureSchema(ctx); err != nil {
		return nil, err
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin allocation tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// Validate that the chosen budget code exists and is active for this fiscal year
	var resolvedBCID, resolvedBCCode, resolvedBCName string
	bcErr := tx.QueryRow(ctx, `
		SELECT
			id,
			code,
			COALESCE(NULLIF(TRIM(description), ''), NULLIF(TRIM(name), ''), '')
		FROM budget_codes
		WHERE fiscal_year = $1
		  AND is_active = true
		  AND (($2::text <> '' AND id = $2) OR ($2::text = '' AND code = $3))
		LIMIT 1
	`, fyBE, cleanBudgetCodeID, cleanBudgetCode).Scan(&resolvedBCID, &resolvedBCCode, &resolvedBCName)
	if bcErr != nil {
		if errors.Is(bcErr, pgx.ErrNoRows) {
			return nil, ErrBudgetCodeInvalid
		}
		return nil, fmt.Errorf("validate budget code: %w", bcErr)
	}

	totalAmount := 0.0
	for _, k := range orderedKeys {
		totalAmount = roundMoney(totalAmount + mergedMap[k].Amount)
	}

	roundID := uuid.New().String()
	var createdBy *string
	if strings.TrimSpace(createdByUserID) != "" {
		uid := strings.TrimSpace(createdByUserID)
		createdBy = &uid
	}

	_, err = tx.Exec(ctx, `
		INSERT INTO budget_allocation_rounds (
			id, fiscal_year, round_name, budget_code_id, budget_code, budget_code_name,
			source_filename, total_amount, item_count, created_by, created_at
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
	`, roundID, fyBE, cleanRoundName, resolvedBCID, resolvedBCCode, resolvedBCName, strings.TrimSpace(sourceFilename), totalAmount, len(orderedKeys), createdBy)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return nil, ErrDuplicateRoundName
		}
		return nil, fmt.Errorf("insert allocation round: %w", err)
	}

	for _, k := range orderedKeys {
		it := mergedMap[k]
		itemID := uuid.New().String()
		var deptID, progID *string
		if it.TargetType == "department" {
			id := it.TargetID
			deptID = &id
		} else {
			resolvedProgID := it.TargetID
			if resolvedProgID == "" {
				// Auto-add new program into budget_programs for this fiscal year inside the transaction
				newProgID := uuid.New().String()
				if err := tx.QueryRow(ctx, `
					INSERT INTO budget_programs (id, fiscal_year, program_type, name, is_active, created_at, updated_at)
					VALUES ($1, $2, $3, $4, true, NOW(), NOW())
					ON CONFLICT (fiscal_year, name) DO UPDATE
					SET is_active = true, updated_at = NOW()
					RETURNING id
				`, newProgID, fyBE, it.ProgramType, it.SourceLabel).Scan(&resolvedProgID); err != nil {
					return nil, fmt.Errorf("auto-create budget program (%s): %w", it.SourceLabel, err)
				}
			}
			id := resolvedProgID
			progID = &id
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO budget_allocation_items (id, round_id, fiscal_year, target_type, department_id, program_id, source_label, amount, created_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
		`, itemID, roundID, fyBE, it.TargetType, deptID, progID, it.SourceLabel, it.Amount); err != nil {
			return nil, fmt.Errorf("insert allocation item (%s): %w", it.SourceLabel, err)
		}
	}

	if err := syncDepartmentBudgetsTx(ctx, tx, fyBE); err != nil {
		return nil, err
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit allocation tx: %w", err)
	}

	return s.GetRoundDetail(ctx, roundID)
}

func (s *BudgetAllocationService) DeleteRound(ctx context.Context, roundID string) error {
	if s == nil || s.pool == nil {
		return ErrAllocationDBUnavailable
	}
	if err := s.EnsureSchema(ctx); err != nil {
		return err
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin delete round tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var fyBE int
	if err := tx.QueryRow(ctx, `SELECT fiscal_year FROM budget_allocation_rounds WHERE id = $1`, roundID).Scan(&fyBE); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrRoundNotFound
		}
		return fmt.Errorf("find round: %w", err)
	}

	if _, err := tx.Exec(ctx, `DELETE FROM budget_allocation_rounds WHERE id = $1`, roundID); err != nil {
		return fmt.Errorf("delete round: %w", err)
	}

	if err := syncDepartmentBudgetsTx(ctx, tx, fyBE); err != nil {
		return err
	}

	return tx.Commit(ctx)
}

func (s *BudgetAllocationService) GetFiscalSummary(ctx context.Context, fiscalYear int) (*AllocationFiscalSummary, error) {
	fyBE := NormalizeFiscalYearBE(fiscalYear)
	if fyBE <= 0 {
		return nil, fmt.Errorf("%w: กรุณาระบุปีงบประมาณให้ถูกต้อง", ErrInvalidRound)
	}
	out := &AllocationFiscalSummary{
		FiscalYear: fyBE,
		Items:      make([]AllocationSummaryRow, 0),
	}
	if s == nil || s.pool == nil {
		return out, nil
	}
	if err := s.EnsureSchema(ctx); err != nil {
		return nil, err
	}

	_ = s.pool.QueryRow(ctx, `SELECT COUNT(*)::int FROM budget_allocation_rounds WHERE fiscal_year = $1`, fyBE).Scan(&out.RoundCount)

	rows, err := s.pool.Query(ctx, `
		SELECT
			i.target_type,
			COALESCE(i.department_id, i.program_id, '') AS target_id,
			COALESCE(d.short_name, '') AS target_code,
			COALESCE(d.full_name, p.name, '') AS target_name,
			COALESCE(p.program_type, '') AS program_type,
			COUNT(DISTINCT i.round_id)::int AS round_count,
			COALESCE(SUM(i.amount), 0)::float8 AS total_amount
		FROM budget_allocation_items i
		LEFT JOIN departments d ON d.id = i.department_id
		LEFT JOIN budget_programs p ON p.id = i.program_id
		WHERE i.fiscal_year = $1
		GROUP BY i.target_type, i.department_id, i.program_id, d.short_name, d.full_name, p.name, p.program_type
		ORDER BY i.target_type ASC, total_amount DESC, target_name ASC
	`, fyBE)
	if err != nil {
		return nil, fmt.Errorf("query allocation summary: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var row AllocationSummaryRow
		if scanErr := rows.Scan(
			&row.TargetType, &row.TargetID, &row.TargetCode, &row.TargetName,
			&row.ProgramType, &row.RoundCount, &row.TotalAmount,
		); scanErr != nil {
			return nil, fmt.Errorf("scan allocation summary: %w", scanErr)
		}
		row.TotalAmount = roundMoney(row.TotalAmount)
		out.Items = append(out.Items, row)
		out.TotalAccumulated = roundMoney(out.TotalAccumulated + row.TotalAmount)
		if row.TargetType == "department" {
			out.DepartmentAccumulated = roundMoney(out.DepartmentAccumulated + row.TotalAmount)
		} else {
			out.ProgramAccumulated = roundMoney(out.ProgramAccumulated + row.TotalAmount)
		}
	}

	sort.SliceStable(out.Items, func(i, j int) bool {
		if out.Items[i].TargetType != out.Items[j].TargetType {
			return out.Items[i].TargetType < out.Items[j].TargetType
		}
		return out.Items[i].TotalAmount > out.Items[j].TotalAmount
	})

	return out, nil
}

func classifyStaleSyncedBudget(keep bool, dup bool, transferredAmount float64) string {
	if keep && !dup {
		return "keep"
	}
	if roundMoney(transferredAmount) != 0 {
		return "zero_allocated"
	}
	return "delete"
}

// syncDepartmentBudgetsTx keeps the `budgets` table synchronized with cumulative
// department allocations per (department_id, budget_code) for fiscalYearBE
// so /budgets, /reports/budget, and AI tools stay accurate with real budget codes.
func syncDepartmentBudgetsTx(ctx context.Context, tx pgx.Tx, fiscalYearBE int) error {
	defaultCode := fmt.Sprintf("ALLOC-%d", fiscalYearBE)
	defaultName := fmt.Sprintf("งบประมาณจัดสรรรวม ปีงบประมาณ พ.ศ. %d", fiscalYearBE)
	fundSource := "งบประมาณจัดสรรรายงวด"
	fiscalYearCE := fiscalYearBE - 543

	rows, err := tx.Query(ctx, `
		SELECT
			i.department_id,
			COALESCE(NULLIF(TRIM(r.budget_code), ''), $2) AS budget_code,
			COALESCE(MAX(NULLIF(TRIM(r.budget_code_name), '')), $3) AS budget_name,
			COALESCE(SUM(i.amount), 0)::float8
		FROM budget_allocation_items i
		JOIN budget_allocation_rounds r ON r.id = i.round_id
		WHERE i.fiscal_year = $1 AND i.target_type = 'department' AND i.department_id IS NOT NULL
		GROUP BY i.department_id, COALESCE(NULLIF(TRIM(r.budget_code), ''), $2)
	`, fiscalYearBE, defaultCode, defaultName)
	if err != nil {
		return fmt.Errorf("aggregate department allocations for sync: %w", err)
	}

	type syncKey struct {
		deptID     string
		budgetCode string
	}
	type syncVal struct {
		name   string
		amount float64
	}

	totals := make(map[syncKey]syncVal)
	for rows.Next() {
		var deptID, bCode, bName string
		var sumAmt float64
		if scanErr := rows.Scan(&deptID, &bCode, &bName, &sumAmt); scanErr == nil && deptID != "" && sumAmt > 0 {
			totals[syncKey{deptID: deptID, budgetCode: bCode}] = syncVal{
				name:   bName,
				amount: roundMoney(sumAmt),
			}
		}
	}
	rows.Close()

	// Remove stale allocation-synced rows for this fiscal year, preserving rows with active transfers
	existingRows, err := tx.Query(ctx, `
		SELECT id, department_id, budget_code, COALESCE(transferred_amount, 0)::float8
		FROM budgets
		WHERE fund_source = $1 AND fiscal_year = $2
	`, fundSource, fiscalYearCE)
	if err != nil {
		return fmt.Errorf("load existing synced budgets: %w", err)
	}
	existingByKey := make(map[syncKey]string)
	var staleDeleteIDs []string
	var staleZeroIDs []string
	for existingRows.Next() {
		var id, deptID, bCode string
		var transferred float64
		if scanErr := existingRows.Scan(&id, &deptID, &bCode, &transferred); scanErr == nil {
			k := syncKey{deptID: deptID, budgetCode: bCode}
			_, keep := totals[k]
			_, dup := existingByKey[k]
			switch classifyStaleSyncedBudget(keep, dup, transferred) {
			case "keep":
				existingByKey[k] = id
			case "zero_allocated":
				staleZeroIDs = append(staleZeroIDs, id)
			default:
				staleDeleteIDs = append(staleDeleteIDs, id)
			}
		}
	}
	existingRows.Close()

	for _, id := range staleDeleteIDs {
		if _, err := tx.Exec(ctx, `DELETE FROM budgets WHERE id = $1`, id); err != nil {
			return fmt.Errorf("delete stale synced budget: %w", err)
		}
	}
	for _, id := range staleZeroIDs {
		if _, err := tx.Exec(ctx, `UPDATE budgets SET allocated_amount = 0, updated_at = NOW() WHERE id = $1`, id); err != nil {
			return fmt.Errorf("zero stale transferred budget: %w", err)
		}
	}

	for k, v := range totals {
		if existingID, exists := existingByKey[k]; exists {
			if _, err := tx.Exec(ctx, `
				UPDATE budgets
				SET allocated_amount = $1, name = $2, fund_source = $3, updated_at = NOW()
				WHERE id = $4
			`, v.amount, v.name, fundSource, existingID); err != nil {
				return fmt.Errorf("update synced budget: %w", err)
			}
		} else {
			newID := uuid.New().String()
			if _, err := tx.Exec(ctx, `
				INSERT INTO budgets (id, budget_code, name, fund_source, allocated_amount, transferred_amount, department_id, fiscal_year, created_at, updated_at)
				VALUES ($1, $2, $3, $4, $5, 0, $6, $7, NOW(), NOW())
			`, newID, k.budgetCode, v.name, fundSource, v.amount, k.deptID, fiscalYearCE); err != nil {
				return fmt.Errorf("insert synced budget: %w", err)
			}
		}
	}

	return nil
}
