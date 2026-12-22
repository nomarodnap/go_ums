package handlers_test

import (
	"testing"

	"github.com/dof/ums-backend/internal/handlers"
)

func TestComputeDashboardBudgetSummary(t *testing.T) {
	t.Run("no budget rows yields NO_BUDGET", func(t *testing.T) {
		got := handlers.ComputeDashboardBudgetSummary(2570, nil, 15000, 5000, nil)
		if got.Status != "NO_BUDGET" {
			t.Fatalf("status = %q, want NO_BUDGET", got.Status)
		}
		if got.FiscalYearBE != 2570 || got.SpentAmount != 20000 || got.PaidAmount != 15000 || got.PendingAmount != 5000 {
			t.Fatalf("unexpected totals: %+v", got)
		}
		if got.NetBudget != 0 || got.RemainingAmount != -20000 {
			t.Fatalf("unexpected net/remaining: %+v", got)
		}
	})

	t.Run("healthy utilization below 80 percent with multiple budget codes", func(t *testing.T) {
		rows := []handlers.DashboardBudgetCodeItemDTO{
			{BudgetCode: "07005302001002000000", BudgetCodeName: "งบดำเนินงาน", AllocatedAmount: 100000, TransferredAmount: -20000},
			{BudgetCode: "เงินทุนหมุนเวียน", BudgetCodeName: "เงินทุนหมุนเวียน", AllocatedAmount: 50000, TransferredAmount: 10000},
		}
		spentByCode := map[string]float64{
			"07005302001002000000": 40000,
			"เงินทุนหมุนเวียน":     16000,
		}
		got := handlers.ComputeDashboardBudgetSummary(2570, rows, 46000, 10000, spentByCode)
		if got.Status != "HEALTHY" {
			t.Fatalf("status = %q, want HEALTHY", got.Status)
		}
		if got.AllocatedAmount != 150000 || got.TransferredAmount != -10000 || got.NetBudget != 140000 {
			t.Fatalf("unexpected budget totals: %+v", got)
		}
		if got.SpentAmount != 56000 || got.RemainingAmount != 84000 || got.UtilizationPct != 40.0 {
			t.Fatalf("unexpected spent/remaining/pct: %+v", got)
		}
		if len(got.Items) != 2 {
			t.Fatalf("expected 2 items, got %d", len(got.Items))
		}
		if got.Items[0].NetAmount != 80000 || got.Items[0].SpentAmount != 40000 || got.Items[0].RemainingAmount != 40000 {
			t.Fatalf("unexpected item[0]: %+v", got.Items[0])
		}
	})

	t.Run("warning status at 80 to 99.9 percent", func(t *testing.T) {
		rows := []handlers.DashboardBudgetCodeItemDTO{
			{BudgetCode: "CODE-1", AllocatedAmount: 100000, TransferredAmount: 0},
		}
		got := handlers.ComputeDashboardBudgetSummary(2570, rows, 85000, 0, nil)
		if got.Status != "WARNING" || got.UtilizationPct != 85.0 {
			t.Fatalf("expected WARNING 85.0%%, got %q %.1f%%", got.Status, got.UtilizationPct)
		}
	})

	t.Run("over budget status at or above 100 percent", func(t *testing.T) {
		rows := []handlers.DashboardBudgetCodeItemDTO{
			{BudgetCode: "CODE-1", AllocatedAmount: 100000, TransferredAmount: 0},
		}
		got := handlers.ComputeDashboardBudgetSummary(2570, rows, 90000, 15000, nil)
		if got.Status != "OVER_BUDGET" || got.RemainingAmount != -5000 || got.UtilizationPct != 105.0 {
			t.Fatalf("expected OVER_BUDGET -5000 105.0%%, got %+v", got)
		}
	})
}
