package handlers_test

import (
	"context"
	"net/http"
	"testing"

	"github.com/danielgtaylor/huma/v2/humatest"
	"github.com/dof/ums-backend/internal/auth"
	"github.com/dof/ums-backend/internal/config"
	"github.com/dof/ums-backend/internal/handlers"
)

func TestNormalizeOptionalText(t *testing.T) {
	empty := "   "
	if got := handlers.NormalizeOptionalText(&empty); got != nil {
		t.Fatalf("expected nil for whitespace-only input, got %q", *got)
	}
	val := "  นักวิชาการคอมพิวเตอร์ชำนาญการ  "
	got := handlers.NormalizeOptionalText(&val)
	if got == nil || *got != "นักวิชาการคอมพิวเตอร์ชำนาญการ" {
		t.Fatalf("unexpected trimmed value: %v", got)
	}
	if handlers.NormalizeOptionalText(nil) != nil {
		t.Fatalf("expected nil for nil input")
	}
}

func TestValidateUserUpdateGuard(t *testing.T) {
	blank := "   "
	if err := handlers.ValidateUserUpdateGuard("admin-1", "user-2", &blank, nil); err == nil {
		t.Fatalf("expected error for blank name")
	}

	banTrue := true
	if err := handlers.ValidateUserUpdateGuard("admin-1", "admin-1", nil, &banTrue); err == nil {
		t.Fatalf("expected error when admin attempts to ban self")
	}

	if err := handlers.ValidateUserUpdateGuard("admin-1", "user-2", nil, &banTrue); err != nil {
		t.Fatalf("expected banning another user to pass guard, got %v", err)
	}

	validName := "สมชาย ประมงดี"
	if err := handlers.ValidateUserUpdateGuard("admin-1", "admin-1", &validName, nil); err != nil {
		t.Fatalf("expected updating own name to pass guard, got %v", err)
	}
}

func TestUserRoutesRBACAndValidation(t *testing.T) {
	_, api := humatest.New(t)
	handlers.RegisterUserRoutes(api, nil, &config.Config{}, nil)

	userCtx := context.WithValue(context.Background(), auth.UserContextKey, &auth.Claims{
		UserID: "u-1", Role: "user", DepartmentID: "dept-1",
	})
	financeCtx := context.WithValue(context.Background(), auth.UserContextKey, &auth.Claims{
		UserID: "u-fin", Role: "strategy_finance", DepartmentID: "dept-1",
	})
	auditorCtx := context.WithValue(context.Background(), auth.UserContextKey, &auth.Claims{
		UserID: "u-aud", Role: "auditor", DepartmentID: "dept-1",
	})
	adminCtx := context.WithValue(context.Background(), auth.UserContextKey, &auth.Claims{
		UserID: "u-admin", Role: "admin", DepartmentID: "dept-1",
	})

	// Regular user denied GET /api/users
	if resp := api.GetCtx(userCtx, "/api/users"); resp.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for user on GET /api/users, got %d", resp.Code)
	}

	// strategy_finance and auditor allowed on GET /api/users (returns 200 empty when pool is nil)
	if resp := api.GetCtx(financeCtx, "/api/users"); resp.Code != http.StatusOK {
		t.Fatalf("expected 200 for strategy_finance on GET /api/users, got %d (%s)", resp.Code, resp.Body.String())
	}
	if resp := api.GetCtx(auditorCtx, "/api/users"); resp.Code != http.StatusOK {
		t.Fatalf("expected 200 for auditor on GET /api/users, got %d (%s)", resp.Code, resp.Body.String())
	}

	// Non-admin denied POST and PUT
	if resp := api.PostCtx(financeCtx, "/api/users", map[string]any{
		"name": "Test", "email": "t@fisheries.go.th", "role": "user", "departmentId": "dept-1",
	}); resp.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for non-admin POST /api/users, got %d", resp.Code)
	}
	if resp := api.PutCtx(financeCtx, "/api/users/u-1", map[string]any{"name": "New"}); resp.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for non-admin PUT /api/users/u-1, got %d", resp.Code)
	}

	// Admin self-ban rejected with 400 before touching DB
	if resp := api.PutCtx(adminCtx, "/api/users/u-admin", map[string]any{"banned": true}); resp.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for admin self-ban, got %d (%s)", resp.Code, resp.Body.String())
	}

	// Blank name rejected with 400
	if resp := api.PutCtx(adminCtx, "/api/users/u-1", map[string]any{"name": "   "}); resp.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for blank name update, got %d (%s)", resp.Code, resp.Body.String())
	}
}
