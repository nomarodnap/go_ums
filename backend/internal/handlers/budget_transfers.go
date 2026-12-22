package handlers

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/danielgtaylor/huma/v2"
	"github.com/dof/ums-backend/internal/auth"
	"github.com/dof/ums-backend/internal/service"
	"github.com/jackc/pgx/v5/pgxpool"
)

type TransferParentsOutput struct {
	Body service.TransferParentsResult `json:"body"`
}

type TransferWorkspaceInput struct {
	FiscalYear         int    `query:"fiscalYear" doc:"Thai fiscal year (BE, e.g. 2570)"`
	ParentDepartmentID string `query:"parentDepartmentId" doc:"Target parent department ID (central roles may select any parent)"`
	BudgetCode         string `query:"budgetCode" doc:"Optional budget code to load"`
}

type TransferWorkspaceOutput struct {
	Body service.TransferWorkspaceResult `json:"body"`
}

type AllocateToChildrenInput struct {
	Body struct {
		FiscalYear         int                                `json:"fiscalYear" doc:"Thai fiscal year (BE, e.g. 2570)"`
		ParentDepartmentID string                             `json:"parentDepartmentId,omitempty" doc:"Target parent department ID"`
		BudgetCode         string                             `json:"budgetCode" minLength:"1" doc:"Official budget code"`
		Note               string                             `json:"note,omitempty" doc:"Optional transfer remarks"`
		Items              []service.AllocateToChildItemInput `json:"items" minItems:"1" doc:"Child department allocation items"`
	}
}

type AllocateToChildrenOutput struct {
	Body service.BatchAllocateResult `json:"body"`
}

type RecallBudgetInput struct {
	Body struct {
		FiscalYear         int     `json:"fiscalYear" doc:"Thai fiscal year (BE, e.g. 2570)"`
		ParentDepartmentID string  `json:"parentDepartmentId,omitempty" doc:"Target parent department ID"`
		BudgetCode         string  `json:"budgetCode" minLength:"1" doc:"Official budget code"`
		ChildDepartmentID  string  `json:"childDepartmentId" minLength:"1" doc:"Child department ID to recall funds from"`
		Amount             float64 `json:"amount" doc:"Amount to recall (THB)"`
		Note               string  `json:"note,omitempty" doc:"Optional recall remarks"`
	}
}

type SingleTransferOutput struct {
	Body service.TransferRecordDTO `json:"body"`
}

type TransferHistoryInput struct {
	FiscalYear         int    `query:"fiscalYear" doc:"Thai fiscal year (BE, e.g. 2570)"`
	ParentDepartmentID string `query:"parentDepartmentId" doc:"Parent department ID filter"`
	BudgetCode         string `query:"budgetCode" doc:"Optional budget code filter"`
	Status             string `query:"status" doc:"ALL, ACTIVE, or VOIDED"`
	Direction          string `query:"direction" doc:"ALL, ALLOCATE_TO_CHILD, or RECALL_FROM_CHILD"`
}

type TransferHistoryOutput struct {
	Body service.TransferHistoryResult `json:"body"`
}

type VoidTransferHTTPInput struct {
	ID   string `path:"id" doc:"Transfer record ID"`
	Body struct {
		Reason string `json:"reason,omitempty" doc:"Optional reason for voiding this transfer"`
	}
}

func IsBudgetTransferCentralRole(role string) bool {
	switch strings.ToLower(strings.TrimSpace(role)) {
	case "admin", "strategy_finance", "central_staff":
		return true
	default:
		return false
	}
}

func ResolveAuthorizedTransferParentID(claims *auth.Claims, requestedParentID string, userHasChildren bool) (string, error) {
	if claims == nil {
		return "", service.ErrTransferForbidden
	}
	reqID := strings.TrimSpace(requestedParentID)
	ownID := strings.TrimSpace(claims.DepartmentID)

	if IsBudgetTransferCentralRole(claims.Role) {
		if reqID != "" {
			return reqID, nil
		}
		return ownID, nil
	}

	if ownID == "" || !userHasChildren {
		return "", service.ErrTransferForbidden
	}
	if reqID != "" && reqID != ownID {
		return "", service.ErrTransferForbidden
	}
	return ownID, nil
}

func mapTransferError(err error) error {
	switch {
	case errors.Is(err, service.ErrTransferInvalidInput), errors.Is(err, service.ErrTransferInsufficientFunds):
		return huma.Error400BadRequest(err.Error())
	case errors.Is(err, service.ErrTransferForbidden):
		return huma.Error403Forbidden(err.Error())
	case errors.Is(err, service.ErrTransferNotFound):
		return huma.Error404NotFound(err.Error())
	case errors.Is(err, service.ErrTransferConflict):
		return huma.Error409Conflict(err.Error())
	case errors.Is(err, service.ErrTransferDBUnavailable):
		return huma.Error503ServiceUnavailable(err.Error())
	default:
		return huma.Error500InternalServerError(err.Error())
	}
}

func resolveTransferCallerScope(ctx context.Context, svc *service.BudgetTransferService, requestedParentID string) (*auth.Claims, string, bool, error) {
	claims, ok := auth.UserFromContext(ctx)
	if !ok || claims == nil {
		return nil, "", false, huma.Error401Unauthorized("กรุณาเข้าสู่ระบบก่อนดำเนินการ")
	}

	canSelectAny := IsBudgetTransferCentralRole(claims.Role)
	hasChildren := false
	if !canSelectAny {
		var err error
		hasChildren, err = svc.UserHasChildDepartments(ctx, claims.DepartmentID)
		if err != nil {
			return nil, "", false, mapTransferError(err)
		}
	}

	parentID, err := ResolveAuthorizedTransferParentID(claims, requestedParentID, hasChildren)
	if err != nil {
		return nil, "", false, mapTransferError(err)
	}
	return claims, parentID, canSelectAny, nil
}

func RegisterBudgetTransferRoutes(api huma.API, pool *pgxpool.Pool) {
	svc := service.NewBudgetTransferService(pool)

	// 1. List eligible parent departments
	huma.Register(api, huma.Operation{
		OperationID: "listBudgetTransferParents",
		Method:      http.MethodGet,
		Path:        "/api/budget-transfers/parents",
		Summary:     "List parent departments eligible for budget transfers",
		Tags:        []string{"Budget Transfers"},
		Security: []map[string][]string{
			{"bearerAuth": {}},
		},
	}, func(ctx context.Context, _ *struct{}) (*TransferParentsOutput, error) {
		claims, ok := auth.UserFromContext(ctx)
		if !ok || claims == nil {
			return nil, huma.Error401Unauthorized("กรุณาเข้าสู่ระบบก่อนดำเนินการ")
		}

		canSelectAny := IsBudgetTransferCentralRole(claims.Role)
		restrictParentID := ""
		if !canSelectAny {
			if strings.TrimSpace(claims.DepartmentID) == "" {
				return &TransferParentsOutput{Body: service.TransferParentsResult{
					CanSelectAnyParent: false,
					Parents:            []service.TransferParentDepartment{},
				}}, nil
			}
			restrictParentID = strings.TrimSpace(claims.DepartmentID)
		}

		res, err := svc.ListParentDepartments(ctx, restrictParentID, canSelectAny)
		if err != nil {
			return nil, mapTransferError(err)
		}
		return &TransferParentsOutput{Body: *res}, nil
	})

	// 2. Get workspace (parent budgets + child rows)
	huma.Register(api, huma.Operation{
		OperationID: "getBudgetTransferWorkspace",
		Method:      http.MethodGet,
		Path:        "/api/budget-transfers/workspace",
		Summary:     "Get parent budget summary and child departments for budget transfer",
		Tags:        []string{"Budget Transfers"},
		Security: []map[string][]string{
			{"bearerAuth": {}},
		},
	}, func(ctx context.Context, input *TransferWorkspaceInput) (*TransferWorkspaceOutput, error) {
		_, parentID, _, err := resolveTransferCallerScope(ctx, svc, input.ParentDepartmentID)
		if err != nil {
			return nil, err
		}
		fy := input.FiscalYear
		if fy <= 0 {
			fy = defaultThaiFiscalYearBE()
		}
		res, err := svc.GetWorkspace(ctx, fy, parentID, input.BudgetCode)
		if err != nil {
			return nil, mapTransferError(err)
		}
		return &TransferWorkspaceOutput{Body: *res}, nil
	})

	// 3. Batch allocate parent -> children
	huma.Register(api, huma.Operation{
		OperationID: "allocateBudgetToChildren",
		Method:      http.MethodPost,
		Path:        "/api/budget-transfers/allocate",
		Summary:     "Distribute budget from parent department to one or more child departments",
		Tags:        []string{"Budget Transfers"},
		Security: []map[string][]string{
			{"bearerAuth": {}},
		},
	}, func(ctx context.Context, input *AllocateToChildrenInput) (*AllocateToChildrenOutput, error) {
		claims, parentID, _, err := resolveTransferCallerScope(ctx, svc, input.Body.ParentDepartmentID)
		if err != nil {
			return nil, err
		}
		fy := input.Body.FiscalYear
		if fy <= 0 {
			fy = defaultThaiFiscalYearBE()
		}
		res, err := svc.AllocateToChildren(ctx, service.BatchAllocateInput{
			FiscalYear:         fy,
			ParentDepartmentID: parentID,
			BudgetCode:         input.Body.BudgetCode,
			Note:               input.Body.Note,
			Items:              input.Body.Items,
			CreatedBy:          claims.UserID,
		})
		if err != nil {
			return nil, mapTransferError(err)
		}
		return &AllocateToChildrenOutput{Body: *res}, nil
	})

	// 4. Recall budget child -> parent
	huma.Register(api, huma.Operation{
		OperationID: "recallBudgetFromChild",
		Method:      http.MethodPost,
		Path:        "/api/budget-transfers/recall",
		Summary:     "Recall previously transferred budget from a child department back to its parent",
		Tags:        []string{"Budget Transfers"},
		Security: []map[string][]string{
			{"bearerAuth": {}},
		},
	}, func(ctx context.Context, input *RecallBudgetInput) (*SingleTransferOutput, error) {
		claims, parentID, _, err := resolveTransferCallerScope(ctx, svc, input.Body.ParentDepartmentID)
		if err != nil {
			return nil, err
		}
		fy := input.Body.FiscalYear
		if fy <= 0 {
			fy = defaultThaiFiscalYearBE()
		}
		res, err := svc.RecallFromChild(ctx, service.RecallFromChildInput{
			FiscalYear:         fy,
			ParentDepartmentID: parentID,
			BudgetCode:         input.Body.BudgetCode,
			ChildDepartmentID:  input.Body.ChildDepartmentID,
			Amount:             input.Body.Amount,
			Note:               input.Body.Note,
			CreatedBy:          claims.UserID,
		})
		if err != nil {
			return nil, mapTransferError(err)
		}
		return &SingleTransferOutput{Body: *res}, nil
	})

	// 5. List transfer history
	huma.Register(api, huma.Operation{
		OperationID: "listBudgetTransferHistory",
		Method:      http.MethodGet,
		Path:        "/api/budget-transfers/history",
		Summary:     "List budget transfer and recall audit history",
		Tags:        []string{"Budget Transfers"},
		Security: []map[string][]string{
			{"bearerAuth": {}},
		},
	}, func(ctx context.Context, input *TransferHistoryInput) (*TransferHistoryOutput, error) {
		_, parentID, canSelectAny, err := resolveTransferCallerScope(ctx, svc, input.ParentDepartmentID)
		if err != nil {
			return nil, err
		}
		// Central roles may pass empty parentDepartmentId to inspect all parents
		if canSelectAny && strings.TrimSpace(input.ParentDepartmentID) == "" {
			parentID = ""
		}
		res, err := svc.ListHistory(ctx, service.TransferHistoryFilter{
			FiscalYear:         input.FiscalYear,
			ParentDepartmentID: parentID,
			BudgetCode:         input.BudgetCode,
			Status:             input.Status,
			Direction:          input.Direction,
		})
		if err != nil {
			return nil, mapTransferError(err)
		}
		return &TransferHistoryOutput{Body: *res}, nil
	})

	// 6. Soft-void a transfer record
	huma.Register(api, huma.Operation{
		OperationID: "voidBudgetTransfer",
		Method:      http.MethodPost,
		Path:        "/api/budget-transfers/{id}/void",
		Summary:     "Void an active budget transfer record and recompute department transferred budgets",
		Tags:        []string{"Budget Transfers"},
		Security: []map[string][]string{
			{"bearerAuth": {}},
		},
	}, func(ctx context.Context, input *VoidTransferHTTPInput) (*SingleTransferOutput, error) {
		claims, ok := auth.UserFromContext(ctx)
		if !ok || claims == nil {
			return nil, huma.Error401Unauthorized("กรุณาเข้าสู่ระบบก่อนดำเนินการ")
		}
		canSelectAny := IsBudgetTransferCentralRole(claims.Role)
		if !canSelectAny {
			hasChildren, err := svc.UserHasChildDepartments(ctx, claims.DepartmentID)
			if err != nil {
				return nil, mapTransferError(err)
			}
			if !hasChildren {
				return nil, huma.Error403Forbidden(service.ErrTransferForbidden.Error())
			}
		}

		res, err := svc.VoidTransfer(ctx, service.VoidTransferInput{
			TransferID:         input.ID,
			Reason:             input.Body.Reason,
			CallerUserID:       claims.UserID,
			CallerDepartmentID: claims.DepartmentID,
			CanActForAnyParent: canSelectAny,
		})
		if err != nil {
			return nil, mapTransferError(err)
		}
		return &SingleTransferOutput{Body: *res}, nil
	})
}
