package handlers_test

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/danielgtaylor/huma/v2/humatest"
	"github.com/dof/ums-backend/internal/auth"
	"github.com/dof/ums-backend/internal/handlers"
	"github.com/dof/ums-backend/internal/service"
)

func TestBudgetAllocationRoutesRBACAndValidation(t *testing.T) {
	_, api := humatest.New(t)
	handlers.RegisterBudgetAllocationRoutes(api, nil)

	userCtx := context.WithValue(context.Background(), auth.UserContextKey, &auth.Claims{
		UserID:       "u-normal",
		Role:         "user",
		DepartmentID: "dept-1",
	})
	adminCtx := context.WithValue(context.Background(), auth.UserContextKey, &auth.Claims{
		UserID: "u-admin",
		Role:   "admin",
	})

	// Non-privileged role rejected with 403
	if resp := api.GetCtx(userCtx, "/api/budgets/programs"); resp.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for user on GET /api/budgets/programs, got %d (%s)", resp.Code, resp.Body.String())
	}
	if resp := api.GetCtx(userCtx, "/api/budgets/allocations/rounds?fiscalYear=2570"); resp.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for user on GET /api/budgets/allocations/rounds, got %d", resp.Code)
	}

	// Admin GET returns 200 with empty list when pool is nil
	if resp := api.GetCtx(adminCtx, "/api/budgets/programs"); resp.Code != http.StatusOK {
		t.Fatalf("expected 200 for admin GET /api/budgets/programs, got %d (%s)", resp.Code, resp.Body.String())
	}
	roundsResp := api.GetCtx(adminCtx, "/api/budgets/allocations/rounds?fiscalYear=2570")
	if roundsResp.Code != http.StatusOK {
		t.Fatalf("expected 200 for admin GET /api/budgets/allocations/rounds, got %d (%s)", roundsResp.Code, roundsResp.Body.String())
	}
	var roundsBody service.AllocationRoundsListResult
	if err := json.Unmarshal(roundsResp.Body.Bytes(), &roundsBody); err != nil {
		t.Fatalf("unmarshal rounds: %v", err)
	}
	if roundsBody.FiscalYear != 2570 || roundsBody.SuggestedNextRound != "งวดที่ 1" {
		t.Fatalf("unexpected rounds response: %+v", roundsBody)
	}

	// Invalid program prefix returns 400
	badProg := api.PostCtx(adminCtx, "/api/budgets/programs", map[string]any{
		"programType": "โครงการ",
		"name":        "ไม่มีคำนำหน้า",
	})
	if badProg.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid program prefix, got %d (%s)", badProg.Code, badProg.Body.String())
	}

	// Preview works with nil pool and classifies unmatched/skipped accurately
	prevResp := api.PostCtx(adminCtx, "/api/budgets/allocations/preview", map[string]any{
		"fiscalYear": 2570,
		"rows": []map[string]any{
			{"rowNumber": 1, "label": "ศทส.", "amountRaw": "34,005"},
			{"rowNumber": 2, "label": "กิจกรรมพัฒนาเกษตรทฤษฎีใหม่", "amountRaw": "-"},
			{"rowNumber": 3, "label": "กตน.", "amountRaw": ""},
			{"rowNumber": 4, "label": "โครงการพัฒนาเกษตรกรรมยั่งยืน", "amountRaw": "345679"},
		},
	})
	if prevResp.Code != http.StatusOK {
		t.Fatalf("expected 200 for preview, got %d (%s)", prevResp.Code, prevResp.Body.String())
	}
	var preview service.AllocationPreviewResult
	if err := json.Unmarshal(prevResp.Body.Bytes(), &preview); err != nil {
		t.Fatalf("unmarshal preview: %v", err)
	}
	if len(preview.UnmatchedDepartments) != 1 || preview.UnmatchedDepartments[0].Label != "ศทส." {
		t.Fatalf("expected ศทส. in unmatchedDepartments (nil pool), got %+v", preview.UnmatchedDepartments)
	}
	if len(preview.Matched) != 1 || !preview.Matched[0].IsNewProgram || preview.Matched[0].TargetName != "โครงการพัฒนาเกษตรกรรมยั่งยืน" {
		t.Fatalf("expected โครงการพัฒนาเกษตรกรรมยั่งยืน in matched with IsNewProgram=true, got %+v", preview.Matched)
	}
	if len(preview.Skipped) != 2 {
		t.Fatalf("expected 2 skipped rows (dash + blank), got %d", len(preview.Skipped))
	}

	// Creating a round without selecting a budget code must return 400 Bad Request
	noCodeResp := api.PostCtx(adminCtx, "/api/budgets/allocations/rounds", map[string]any{
		"fiscalYear": 2570,
		"roundName":  "งวดที่ 1",
		"items": []map[string]any{
			{"targetType": "department", "targetId": "dept-1", "sourceLabel": "ศทส.", "amount": 34005},
		},
	})
	if noCodeResp.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 when budgetCodeId/budgetCode missing, got %d (%s)", noCodeResp.Code, noCodeResp.Body.String())
	}
}
