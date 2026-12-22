package service

import (
	"errors"
	"strings"
	"testing"
)

func TestFiscalYearBEFromBillingPeriod(t *testing.T) {
	cases := []struct {
		year  int
		month int
		want  int
	}{
		{2026, 9, 2569},
		{2026, 10, 2570},
		{2026, 12, 2570},
		{2027, 1, 2570},
		{2569, 10, 2570},
		{2570, 3, 2570},
	}
	for _, tc := range cases {
		got := FiscalYearBEFromBillingPeriod(tc.year, tc.month)
		if got != tc.want {
			t.Errorf("FiscalYearBEFromBillingPeriod(%d, %d) = %d, want %d", tc.year, tc.month, got, tc.want)
		}
	}
}

func TestFiscalYearBillingRange(t *testing.T) {
	start, end := FiscalYearBillingRange(2570)
	if start != 2026*12+10 || end != 2027*12+9 {
		t.Fatalf("got (%d, %d), want (%d, %d)", start, end, 2026*12+10, 2027*12+9)
	}
}

func TestValidateBudgetSufficiency(t *testing.T) {
	bal := BudgetCodeBalanceDTO{
		BudgetCode:      "07005302001002000000",
		AllocatedAmount: 10000,
		NetAmount:       10000,
		SpentAmount:     6000,
		RemainingAmount: 4000,
	}

	if err := ValidateBudgetSufficiency(bal.BudgetCode, 2570, 4000.00, bal); err != nil {
		t.Fatalf("expected exact remaining match to pass, got %v", err)
	}

	if err := ValidateBudgetSufficiency(bal.BudgetCode, 2570, 0, bal); err != nil {
		t.Fatalf("expected zero requested amount to pass, got %v", err)
	}

	err := ValidateBudgetSufficiency(bal.BudgetCode, 2570, 4000.01, bal)
	if !errors.Is(err, ErrInsufficientBudget) {
		t.Fatalf("expected ErrInsufficientBudget for 0.01 over, got %v", err)
	}
	if !strings.Contains(err.Error(), "07005302001002000000") || !strings.Contains(err.Error(), "2570") {
		t.Fatalf("expected code and fiscal year in error message, got %q", err.Error())
	}

	noBudget := BudgetCodeBalanceDTO{BudgetCode: "07005302001002000000"}
	err = ValidateBudgetSufficiency(noBudget.BudgetCode, 2570, 100, noBudget)
	if !errors.Is(err, ErrInsufficientBudget) {
		t.Fatalf("expected ErrInsufficientBudget when netAmount is 0, got %v", err)
	}
	if !strings.Contains(err.Error(), "ยังไม่ได้รับจัดสรรหรือรับโอนงบประมาณ") {
		t.Fatalf("expected no-allocation Thai message, got %q", err.Error())
	}
}
