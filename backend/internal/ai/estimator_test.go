package ai

import (
	"context"
	"math"
	"testing"
)

func TestExtractServiceHistoryAmount(t *testing.T) {
	t.Run("exact single service number", func(t *testing.T) {
		amt, matched := ExtractServiceHistoryAmount([]string{"M-001"}, "M-001", "", 1500.50)
		if !matched || math.Abs(amt-1500.50) > 0.001 {
			t.Fatalf("got (%.2f, %v), want (1500.50, true)", amt, matched)
		}
	})

	t.Run("combined bill with service_breakdown selects only requested meters", func(t *testing.T) {
		breakdown := `{"M-001":"1200.50","M-002":"800.25","M-003":"500.00"}`
		amt, matched := ExtractServiceHistoryAmount([]string{"M-001", "M-003"}, "M-001, M-002, M-003", breakdown, 2500.75)
		if !matched || math.Abs(amt-1700.50) > 0.001 {
			t.Fatalf("got (%.2f, %v), want (1700.50, true)", amt, matched)
		}
	})

	t.Run("combined bill without breakdown splits proportionally", func(t *testing.T) {
		amt, matched := ExtractServiceHistoryAmount([]string{"M-001"}, "M-001, M-002", "", 2000.00)
		if !matched || math.Abs(amt-1000.00) > 0.001 {
			t.Fatalf("got (%.2f, %v), want (1000.00, true)", amt, matched)
		}
	})

	t.Run("non-matching meter returns false", func(t *testing.T) {
		amt, matched := ExtractServiceHistoryAmount([]string{"M-999"}, "M-001, M-002", "", 2000.00)
		if matched || amt != 0 {
			t.Fatalf("got (%.2f, %v), want (0, false)", amt, matched)
		}
	})
}

func TestComputeBillEstimateBaseline(t *testing.T) {
	t.Run("blends recent weighted trend and same-month last year seasonal anchor", func(t *testing.T) {
		samples := []BillEstimateHistoryPoint{
			{YearCE: 2025, Month: 4, Amount: 14000}, // same month last year (summer peak)
			{YearCE: 2025, Month: 11, Amount: 9500},
			{YearCE: 2025, Month: 12, Amount: 9800},
			{YearCE: 2026, Month: 1, Amount: 10000},
			{YearCE: 2026, Month: 2, Amount: 10500},
			{YearCE: 2026, Month: 3, Amount: 11500},
		}
		got := ComputeBillEstimateBaseline(samples, 2026, 4, 0)
		if !got.HasEstimate {
			t.Fatalf("expected HasEstimate=true")
		}
		// Recent weighted ~10.8k, same-month LY = 14k -> blended should sit between 11k and 13.5k
		if got.EstimatedAmount < 11000 || got.EstimatedAmount > 13500 {
			t.Fatalf("expected seasonal-blended estimate between 11000 and 13500, got %.2f", got.EstimatedAmount)
		}
		if got.LowerBound <= 0 || got.LowerBound > got.EstimatedAmount || got.UpperBound < got.EstimatedAmount {
			t.Fatalf("invalid bounds: lower=%.2f est=%.2f upper=%.2f", got.LowerBound, got.EstimatedAmount, got.UpperBound)
		}
		if got.ConfidenceLevel != "HIGH" {
			t.Fatalf("expected HIGH confidence for 6+ months with seasonal anchor, got %q", got.ConfidenceLevel)
		}
		if !got.HasSameMonthLastYear || math.Abs(got.SameMonthLastYear-14000) > 0.01 {
			t.Fatalf("expected SameMonthLastYear=14000, got (%.2f, %v)", got.SameMonthLastYear, got.HasSameMonthLastYear)
		}
	})

	t.Run("falls back to department utility average when meter has no history", func(t *testing.T) {
		got := ComputeBillEstimateBaseline(nil, 2026, 5, 3250.00)
		if !got.HasEstimate || math.Abs(got.EstimatedAmount-3250.00) > 0.01 {
			t.Fatalf("expected dept avg fallback 3250.00, got %+v", got)
		}
		if got.ConfidenceLevel != "LOW" {
			t.Fatalf("expected LOW confidence for dept fallback, got %q", got.ConfidenceLevel)
		}
	})

	t.Run("returns no_history when neither meter nor department has data", func(t *testing.T) {
		got := ComputeBillEstimateBaseline(nil, 2026, 5, 0)
		if got.HasEstimate || got.EstimatedAmount != 0 {
			t.Fatalf("expected no estimate, got %+v", got)
		}
	})
}

func TestGuardrailAIEstimate(t *testing.T) {
	base := BillEstimateBaseline{
		HasEstimate:     true,
		EstimatedAmount: 10000,
		LowerBound:      8500,
		UpperBound:      11500,
		MinHistory:      8000,
		MaxHistory:      13000,
		SampleMonths:    6,
		ConfidenceLevel: "HIGH",
	}

	// Reasonable AI refinement kept intact
	est, lo, hi, clamped := GuardrailAIEstimate(10850.25, 9500, 12200, base)
	if clamped || math.Abs(est-10850.25) > 0.001 || lo > est || hi < est {
		t.Fatalf("expected reasonable AI value kept, got (%.2f, %.2f, %.2f, clamped=%v)", est, lo, hi, clamped)
	}

	// Hallucinated huge AI number gets clamped safely back to baseline
	est2, lo2, hi2, clamped2 := GuardrailAIEstimate(999999, 500000, 1200000, base)
	if !clamped2 || math.Abs(est2-base.EstimatedAmount) > 0.001 || lo2 > est2 || hi2 < est2 {
		t.Fatalf("expected absurd AI output reverted to baseline, got (%.2f, %.2f, %.2f, clamped=%v)", est2, lo2, hi2, clamped2)
	}

	// Negative / zero AI number gets reverted to baseline
	est3, _, _, clamped3 := GuardrailAIEstimate(-500, 0, 0, base)
	if !clamped3 || math.Abs(est3-base.EstimatedAmount) > 0.001 {
		t.Fatalf("expected negative AI output reverted to baseline, got (%.2f, clamped=%v)", est3, clamped3)
	}
}

func TestEstimatorServiceNoHistoryGraceful(t *testing.T) {
	svc := NewEstimatorService(nil, nil)
	res, err := svc.EstimateBill(context.Background(), UserScope{
		UserID:       "u1",
		Role:         "user",
		DepartmentID: "dept-1",
	}, EstimateBillRequest{
		DepartmentID:   "dept-1",
		UtilityType:    "ค่าไฟฟ้า",
		ServiceNumbers: []string{"M-001"},
		BillingMonth:   5,
		BillingYear:    2026,
	})
	if err != nil {
		t.Fatalf("expected graceful no_history response without error, got %v", err)
	}
	if res.Method != "no_history" || res.EstimatedAmount != nil {
		t.Fatalf("unexpected response: %+v", res)
	}
}
