package handlers

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/dof/ums-backend/internal/auth"
	"github.com/dof/ums-backend/internal/service"
	"github.com/jackc/pgx/v5/pgxpool"
)

type ListBudgetProgramsInput struct {
	FiscalYear  int    `query:"fiscalYear" doc:"Optional filter by Thai fiscal year (BE, e.g. 2570)"`
	ProgramType string `query:"programType" doc:"Filter by program type: แผนงาน, ผลผลิต, โครงการ, or กิจกรรม"`
	ActiveOnly  bool   `query:"activeOnly" doc:"Return only active programs"`
}

type ListBudgetProgramsOutput struct {
	Body []service.BudgetProgram `json:"body"`
}

type SingleBudgetProgramOutput struct {
	Body service.BudgetProgram `json:"body"`
}

type CreateBudgetProgramInput struct {
	Body struct {
		FiscalYear  int     `json:"fiscalYear,omitempty" doc:"Thai fiscal year (BE, e.g. 2570)"`
		ProgramType string  `json:"programType,omitempty" doc:"Program type: แผนงาน, ผลผลิต, โครงการ, or กิจกรรม (auto-detected from name if omitted)"`
		Name        string  `json:"name" minLength:"2" doc:"Full name starting with แผนงาน, ผลผลิต, โครงการ, or กิจกรรม"`
		Description *string `json:"description,omitempty" doc:"Optional remarks"`
		IsActive    *bool   `json:"isActive,omitempty" doc:"Active status (default true)"`
	}
}

type UpdateBudgetProgramInput struct {
	ID   string `path:"id" doc:"Budget Program ID"`
	Body struct {
		FiscalYear  *int    `json:"fiscalYear,omitempty" doc:"Thai fiscal year (BE, e.g. 2570)"`
		ProgramType *string `json:"programType,omitempty" doc:"Program type: แผนงาน, ผลผลิต, โครงการ, or กิจกรรม"`
		Name        *string `json:"name,omitempty" doc:"Full name starting with แผนงาน, ผลผลิต, โครงการ, or กิจกรรม"`
		Description *string `json:"description,omitempty" doc:"Optional remarks"`
		IsActive    *bool   `json:"isActive,omitempty" doc:"Active status"`
	}
}

type PreviewAllocationInput struct {
	Body struct {
		FiscalYear int                           `json:"fiscalYear" doc:"Thai fiscal year (BE, e.g. 2570)"`
		Rows       []service.ExcelImportRowInput `json:"rows" doc:"Rows parsed from Excel columns A & B"`
	}
}

type PreviewAllocationOutput struct {
	Body service.AllocationPreviewResult `json:"body"`
}

type ListAllocationRoundsInput struct {
	FiscalYear int `query:"fiscalYear" doc:"Thai fiscal year (BE, e.g. 2570)"`
}

type ListAllocationRoundsOutput struct {
	Body service.AllocationRoundsListResult `json:"body"`
}

type AllocationRoundIDInput struct {
	ID string `path:"id" doc:"Budget Allocation Round ID"`
}

type AllocationRoundDetailOutput struct {
	Body service.AllocationRoundDetail `json:"body"`
}

type CreateAllocationRoundInput struct {
	Body struct {
		FiscalYear     int                                 `json:"fiscalYear" doc:"Thai fiscal year (BE, e.g. 2570)"`
		RoundName      string                              `json:"roundName" minLength:"1" doc:"Round label, e.g. งวดที่ 1"`
		BudgetCodeID   string                              `json:"budgetCodeId,omitempty" doc:"Selected official budget code ID from budget_codes"`
		BudgetCode     string                              `json:"budgetCode,omitempty" doc:"Selected official budget code string (fallback if ID omitted)"`
		SourceFilename string                              `json:"sourceFilename,omitempty" doc:"Original Excel file name"`
		Items          []service.CommitAllocationItemInput `json:"items" minItems:"1" doc:"Matched department & program allocations to commit"`
	}
}

type AllocationFiscalSummaryOutput struct {
	Body service.AllocationFiscalSummary `json:"body"`
}

func defaultThaiFiscalYearBE() int {
	now := time.Now()
	be := now.Year() + 543
	if now.Month() >= time.October {
		return be + 1
	}
	return be
}

func mapAllocationError(err error) error {
	switch {
	case errors.Is(err, service.ErrInvalidProgram),
		errors.Is(err, service.ErrInvalidRound),
		errors.Is(err, service.ErrBudgetCodeRequired),
		errors.Is(err, service.ErrBudgetCodeInvalid):
		return huma.Error400BadRequest(err.Error())
	case errors.Is(err, service.ErrDuplicateProgram), errors.Is(err, service.ErrDuplicateRoundName), errors.Is(err, service.ErrProgramInUse):
		return huma.Error409Conflict(err.Error())
	case errors.Is(err, service.ErrProgramNotFound), errors.Is(err, service.ErrRoundNotFound):
		return huma.Error404NotFound(err.Error())
	case errors.Is(err, service.ErrAllocationDBUnavailable):
		return huma.Error503ServiceUnavailable(err.Error())
	default:
		return huma.Error500InternalServerError(err.Error())
	}
}

func RegisterBudgetAllocationRoutes(api huma.API, pool *pgxpool.Pool) {
	svc := service.NewBudgetAllocationService(pool)

	// 1. List Budget Programs (แผนงาน/โครงการ/กิจกรรม)
	huma.Register(api, huma.Operation{
		OperationID: "listBudgetPrograms",
		Method:      http.MethodGet,
		Path:        "/api/budgets/programs",
		Summary:     "List budget plans, projects, and activities (แผนงาน/โครงการ/กิจกรรม)",
		Tags:        []string{"Budgets", "Allocations"},
		Security:    []map[string][]string{{"bearerAuth": {}}},
	}, func(ctx context.Context, input *ListBudgetProgramsInput) (*ListBudgetProgramsOutput, error) {
		if _, err := auth.RequireRoles(ctx, "admin", "strategy_finance", "central_staff", "auditor"); err != nil {
			return nil, huma.Error403Forbidden(err.Error())
		}
		items, err := svc.ListPrograms(ctx, input.FiscalYear, input.ProgramType, input.ActiveOnly)
		if err != nil {
			return nil, mapAllocationError(err)
		}
		if items == nil {
			items = []service.BudgetProgram{}
		}
		return &ListBudgetProgramsOutput{Body: items}, nil
	})

	// 2. Create Budget Program
	huma.Register(api, huma.Operation{
		OperationID: "createBudgetProgram",
		Method:      http.MethodPost,
		Path:        "/api/budgets/programs",
		Summary:     "Create a new budget plan, project, or activity",
		Tags:        []string{"Budgets", "Allocations"},
		Security:    []map[string][]string{{"bearerAuth": {}}},
	}, func(ctx context.Context, input *CreateBudgetProgramInput) (*SingleBudgetProgramOutput, error) {
		if _, err := auth.RequireRoles(ctx, "admin", "strategy_finance", "central_staff"); err != nil {
			return nil, huma.Error403Forbidden(err.Error())
		}
		fy := input.Body.FiscalYear
		if fy <= 0 {
			fy = defaultThaiFiscalYearBE()
		}
		created, err := svc.CreateProgram(ctx, fy, input.Body.ProgramType, input.Body.Name, input.Body.Description, input.Body.IsActive)
		if err != nil {
			return nil, mapAllocationError(err)
		}
		return &SingleBudgetProgramOutput{Body: *created}, nil
	})

	// 3. Update Budget Program
	huma.Register(api, huma.Operation{
		OperationID: "updateBudgetProgram",
		Method:      http.MethodPut,
		Path:        "/api/budgets/programs/{id}",
		Summary:     "Update an existing budget plan, project, or activity",
		Tags:        []string{"Budgets", "Allocations"},
		Security:    []map[string][]string{{"bearerAuth": {}}},
	}, func(ctx context.Context, input *UpdateBudgetProgramInput) (*SingleBudgetProgramOutput, error) {
		if _, err := auth.RequireRoles(ctx, "admin", "strategy_finance", "central_staff"); err != nil {
			return nil, huma.Error403Forbidden(err.Error())
		}
		updated, err := svc.UpdateProgram(ctx, input.ID, input.Body.FiscalYear, input.Body.ProgramType, input.Body.Name, input.Body.Description, input.Body.IsActive)
		if err != nil {
			return nil, mapAllocationError(err)
		}
		return &SingleBudgetProgramOutput{Body: *updated}, nil
	})

	// 4. Delete Budget Program
	huma.Register(api, huma.Operation{
		OperationID: "deleteBudgetProgram",
		Method:      http.MethodDelete,
		Path:        "/api/budgets/programs/{id}",
		Summary:     "Delete a budget plan, project, or activity",
		Tags:        []string{"Budgets", "Allocations"},
		Security:    []map[string][]string{{"bearerAuth": {}}},
	}, func(ctx context.Context, input *struct {
		ID string `path:"id" doc:"Budget Program ID"`
	}) (*struct{ Body bool `json:"body"` }, error) {
		if _, err := auth.RequireRoles(ctx, "admin", "strategy_finance", "central_staff"); err != nil {
			return nil, huma.Error403Forbidden(err.Error())
		}
		if err := svc.DeleteProgram(ctx, input.ID); err != nil {
			return nil, mapAllocationError(err)
		}
		return &struct{ Body bool `json:"body"` }{Body: true}, nil
	})

	// 5. Preview Budget Allocation Import from Excel rows
	huma.Register(api, huma.Operation{
		OperationID: "previewBudgetAllocationImport",
		Method:      http.MethodPost,
		Path:        "/api/budgets/allocations/preview",
		Summary:     "Preview and validate Excel budget allocation rows against departments and programs",
		Tags:        []string{"Budgets", "Allocations"},
		Security:    []map[string][]string{{"bearerAuth": {}}},
	}, func(ctx context.Context, input *PreviewAllocationInput) (*PreviewAllocationOutput, error) {
		if _, err := auth.RequireRoles(ctx, "admin", "strategy_finance", "central_staff"); err != nil {
			return nil, huma.Error403Forbidden(err.Error())
		}
		fy := input.Body.FiscalYear
		if fy <= 0 {
			fy = defaultThaiFiscalYearBE()
		}
		res, err := svc.PreviewAllocationImport(ctx, fy, input.Body.Rows)
		if err != nil {
			return nil, mapAllocationError(err)
		}
		return &PreviewAllocationOutput{Body: *res}, nil
	})

	// 6. List Budget Allocation Rounds by Fiscal Year
	huma.Register(api, huma.Operation{
		OperationID: "listBudgetAllocationRounds",
		Method:      http.MethodGet,
		Path:        "/api/budgets/allocations/rounds",
		Summary:     "List historical budget allocation rounds and cumulative totals for a fiscal year",
		Tags:        []string{"Budgets", "Allocations"},
		Security:    []map[string][]string{{"bearerAuth": {}}},
	}, func(ctx context.Context, input *ListAllocationRoundsInput) (*ListAllocationRoundsOutput, error) {
		if _, err := auth.RequireRoles(ctx, "admin", "strategy_finance", "central_staff", "auditor"); err != nil {
			return nil, huma.Error403Forbidden(err.Error())
		}
		fy := input.FiscalYear
		if fy <= 0 {
			fy = defaultThaiFiscalYearBE()
		}
		res, err := svc.ListRounds(ctx, fy)
		if err != nil {
			return nil, mapAllocationError(err)
		}
		return &ListAllocationRoundsOutput{Body: *res}, nil
	})

	// 7. Get Allocation Round Detail
	huma.Register(api, huma.Operation{
		OperationID: "getBudgetAllocationRound",
		Method:      http.MethodGet,
		Path:        "/api/budgets/allocations/rounds/{id}",
		Summary:     "Get detailed items of a budget allocation round",
		Tags:        []string{"Budgets", "Allocations"},
		Security:    []map[string][]string{{"bearerAuth": {}}},
	}, func(ctx context.Context, input *AllocationRoundIDInput) (*AllocationRoundDetailOutput, error) {
		if _, err := auth.RequireRoles(ctx, "admin", "strategy_finance", "central_staff", "auditor"); err != nil {
			return nil, huma.Error403Forbidden(err.Error())
		}
		detail, err := svc.GetRoundDetail(ctx, input.ID)
		if err != nil {
			return nil, mapAllocationError(err)
		}
		return &AllocationRoundDetailOutput{Body: *detail}, nil
	})

	// 8. Commit / Create Allocation Round
	huma.Register(api, huma.Operation{
		OperationID: "createBudgetAllocationRound",
		Method:      http.MethodPost,
		Path:        "/api/budgets/allocations/rounds",
		Summary:     "Commit a budget allocation round and sync accumulated department totals to budgets",
		Tags:        []string{"Budgets", "Allocations"},
		Security:    []map[string][]string{{"bearerAuth": {}}},
	}, func(ctx context.Context, input *CreateAllocationRoundInput) (*AllocationRoundDetailOutput, error) {
		user, err := auth.RequireRoles(ctx, "admin", "strategy_finance", "central_staff")
		if err != nil {
			return nil, huma.Error403Forbidden(err.Error())
		}
		userID := ""
		if user != nil {
			userID = user.UserID
		}
		detail, err := svc.CreateRound(
			ctx,
			input.Body.FiscalYear,
			input.Body.RoundName,
			input.Body.BudgetCodeID,
			input.Body.BudgetCode,
			input.Body.SourceFilename,
			userID,
			input.Body.Items,
		)
		if err != nil {
			return nil, mapAllocationError(err)
		}
		return &AllocationRoundDetailOutput{Body: *detail}, nil
	})

	// 9. Delete Allocation Round
	huma.Register(api, huma.Operation{
		OperationID: "deleteBudgetAllocationRound",
		Method:      http.MethodDelete,
		Path:        "/api/budgets/allocations/rounds/{id}",
		Summary:     "Delete a budget allocation round and recalculate synced department budgets",
		Tags:        []string{"Budgets", "Allocations"},
		Security:    []map[string][]string{{"bearerAuth": {}}},
	}, func(ctx context.Context, input *AllocationRoundIDInput) (*struct{ Body bool `json:"body"` }, error) {
		if _, err := auth.RequireRoles(ctx, "admin", "strategy_finance", "central_staff"); err != nil {
			return nil, huma.Error403Forbidden(err.Error())
		}
		if err := svc.DeleteRound(ctx, input.ID); err != nil {
			return nil, mapAllocationError(err)
		}
		return &struct{ Body bool `json:"body"` }{Body: true}, nil
	})

	// 10. Accumulated Fiscal Year Summary
	huma.Register(api, huma.Operation{
		OperationID: "getBudgetAllocationSummary",
		Method:      http.MethodGet,
		Path:        "/api/budgets/allocations/summary",
		Summary:     "Get cumulative budget allocation summary per department and program for a fiscal year",
		Tags:        []string{"Budgets", "Allocations"},
		Security:    []map[string][]string{{"bearerAuth": {}}},
	}, func(ctx context.Context, input *ListAllocationRoundsInput) (*AllocationFiscalSummaryOutput, error) {
		if _, err := auth.RequireRoles(ctx, "admin", "strategy_finance", "central_staff", "auditor"); err != nil {
			return nil, huma.Error403Forbidden(err.Error())
		}
		fy := input.FiscalYear
		if fy <= 0 {
			fy = defaultThaiFiscalYearBE()
		}
		summary, err := svc.GetFiscalSummary(ctx, fy)
		if err != nil {
			return nil, mapAllocationError(err)
		}
		return &AllocationFiscalSummaryOutput{Body: *summary}, nil
	})
}
