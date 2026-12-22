package handlers

import (
	"errors"
	"net/http"
	"testing"

	"github.com/danielgtaylor/huma/v2"
	"github.com/dof/ums-backend/internal/auth"
	"github.com/dof/ums-backend/internal/service"
)

func TestResolveAuthorizedTransferParentID(t *testing.T) {
	t.Run("central roles can target requested parent", func(t *testing.T) {
		for _, role := range []string{"admin", "strategy_finance", "central_staff"} {
			claims := &auth.Claims{UserID: "u1", Role: role, DepartmentID: "dept-a"}
			got, err := ResolveAuthorizedTransferParentID(claims, "dept-b", false)
			if err != nil {
				t.Fatalf("role %s: unexpected error: %v", role, err)
			}
			if got != "dept-b" {
				t.Fatalf("role %s: got %q, want dept-b", role, got)
			}
		}
	})

	t.Run("central role without requested parent falls back to own department if present", func(t *testing.T) {
		claims := &auth.Claims{UserID: "u1", Role: "admin", DepartmentID: "dept-a"}
		got, err := ResolveAuthorizedTransferParentID(claims, "", false)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if got != "dept-a" {
			t.Fatalf("got %q, want dept-a", got)
		}
	})

	t.Run("parent department user is locked to own department when having children", func(t *testing.T) {
		claims := &auth.Claims{UserID: "u2", Role: "user", DepartmentID: "parent-1"}
		got, err := ResolveAuthorizedTransferParentID(claims, "", true)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if got != "parent-1" {
			t.Fatalf("got %q, want parent-1", got)
		}

		got2, err := ResolveAuthorizedTransferParentID(claims, "parent-1", true)
		if err != nil || got2 != "parent-1" {
			t.Fatalf("expected own parent-1 to succeed, got (%q, %v)", got2, err)
		}
	})

	t.Run("parent department user cannot target another parent", func(t *testing.T) {
		claims := &auth.Claims{UserID: "u2", Role: "user", DepartmentID: "parent-1"}
		_, err := ResolveAuthorizedTransferParentID(claims, "parent-2", true)
		if !errors.Is(err, service.ErrTransferForbidden) {
			t.Fatalf("expected ErrTransferForbidden, got %v", err)
		}
	})

	t.Run("non-parent user is rejected even for own department", func(t *testing.T) {
		claims := &auth.Claims{UserID: "u3", Role: "user", DepartmentID: "leaf-1"}
		_, err := ResolveAuthorizedTransferParentID(claims, "leaf-1", false)
		if !errors.Is(err, service.ErrTransferForbidden) {
			t.Fatalf("expected ErrTransferForbidden, got %v", err)
		}
	})
}

func TestMapTransferError(t *testing.T) {
	cases := []struct {
		err        error
		wantStatus int
	}{
		{service.ErrTransferInvalidInput, http.StatusBadRequest},
		{service.ErrTransferInsufficientFunds, http.StatusBadRequest},
		{service.ErrTransferForbidden, http.StatusForbidden},
		{service.ErrTransferNotFound, http.StatusNotFound},
		{service.ErrTransferConflict, http.StatusConflict},
		{service.ErrTransferDBUnavailable, http.StatusServiceUnavailable},
	}

	for _, tc := range cases {
		mapped := mapTransferError(tc.err)
		var statusErr huma.StatusError
		if !errors.As(mapped, &statusErr) {
			t.Fatalf("expected huma.StatusError for %v, got %T", tc.err, mapped)
		}
		if statusErr.GetStatus() != tc.wantStatus {
			t.Fatalf("status for %v = %d, want %d", tc.err, statusErr.GetStatus(), tc.wantStatus)
		}
	}
}
