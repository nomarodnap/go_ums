package service

import (
	"errors"
	"testing"
)

func TestValidateBatchAllocation(t *testing.T) {
	children := map[string]TransferChildState{
		"child-1":        {ID: "child-1", ParentID: "parent-1", IsActive: true},
		"child-2":        {ID: "child-2", ParentID: "parent-1", IsActive: true},
		"child-inactive": {ID: "child-inactive", ParentID: "parent-1", IsActive: false},
		"other-dept":     {ID: "other-dept", ParentID: "parent-2", IsActive: true},
	}

	t.Run("valid multi-child allocation within net budget", func(t *testing.T) {
		total, err := ValidateBatchAllocation("parent-1", 100000, []AllocateToChildItemInput{
			{ChildDepartmentID: "child-1", Amount: 40000.50},
			{ChildDepartmentID: "child-2", Amount: 59999.50},
		}, children)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if total != 100000 {
			t.Fatalf("total = %.2f, want 100000.00", total)
		}
	})

	t.Run("rejects over parent net budget", func(t *testing.T) {
		_, err := ValidateBatchAllocation("parent-1", 50000, []AllocateToChildItemInput{
			{ChildDepartmentID: "child-1", Amount: 30000},
			{ChildDepartmentID: "child-2", Amount: 20000.01},
		}, children)
		if !errors.Is(err, ErrTransferInsufficientFunds) {
			t.Fatalf("expected ErrTransferInsufficientFunds, got %v", err)
		}
	})

	t.Run("rejects duplicate child in same batch", func(t *testing.T) {
		_, err := ValidateBatchAllocation("parent-1", 50000, []AllocateToChildItemInput{
			{ChildDepartmentID: "child-1", Amount: 1000},
			{ChildDepartmentID: "child-1", Amount: 2000},
		}, children)
		if !errors.Is(err, ErrTransferInvalidInput) {
			t.Fatalf("expected ErrTransferInvalidInput, got %v", err)
		}
	})

	t.Run("rejects self-transfer, non-child, and inactive child", func(t *testing.T) {
		_, err := ValidateBatchAllocation("parent-1", 50000, []AllocateToChildItemInput{
			{ChildDepartmentID: "parent-1", Amount: 1000},
		}, children)
		if !errors.Is(err, ErrTransferInvalidInput) {
			t.Fatalf("expected ErrTransferInvalidInput for self-transfer, got %v", err)
		}

		_, err = ValidateBatchAllocation("parent-1", 50000, []AllocateToChildItemInput{
			{ChildDepartmentID: "other-dept", Amount: 1000},
		}, children)
		if !errors.Is(err, ErrTransferForbidden) {
			t.Fatalf("expected ErrTransferForbidden for non-child, got %v", err)
		}

		_, err = ValidateBatchAllocation("parent-1", 50000, []AllocateToChildItemInput{
			{ChildDepartmentID: "child-inactive", Amount: 1000},
		}, children)
		if !errors.Is(err, ErrTransferInvalidInput) {
			t.Fatalf("expected ErrTransferInvalidInput for inactive child, got %v", err)
		}
	})

	t.Run("rejects empty or non-positive amount", func(t *testing.T) {
		if _, err := ValidateBatchAllocation("parent-1", 50000, nil, children); !errors.Is(err, ErrTransferInvalidInput) {
			t.Fatalf("expected ErrTransferInvalidInput for empty items, got %v", err)
		}
		if _, err := ValidateBatchAllocation("parent-1", 50000, []AllocateToChildItemInput{{ChildDepartmentID: "child-1", Amount: 0}}, children); !errors.Is(err, ErrTransferInvalidInput) {
			t.Fatalf("expected ErrTransferInvalidInput for 0 amount, got %v", err)
		}
		if _, err := ValidateBatchAllocation("parent-1", 50000, []AllocateToChildItemInput{{ChildDepartmentID: "child-1", Amount: -10}}, children); !errors.Is(err, ErrTransferInvalidInput) {
			t.Fatalf("expected ErrTransferInvalidInput for negative amount, got %v", err)
		}
	})
}

func TestValidateRecall(t *testing.T) {
	t.Run("allows recall up to net transferred from parent", func(t *testing.T) {
		err := ValidateRecall(15000, 15000, 115000)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
	})

	t.Run("blocks recalling into child own direct allocation", func(t *testing.T) {
		// Child has 100,000 own allocation + 15,000 transferred from parent = 115,000 net.
		// Parent tries to recall 20,000 (> 15,000 transferred from parent).
		err := ValidateRecall(20000, 15000, 115000)
		if !errors.Is(err, ErrTransferInsufficientFunds) {
			t.Fatalf("expected ErrTransferInsufficientFunds, got %v", err)
		}
	})

	t.Run("blocks recalling when child net budget would go negative", func(t *testing.T) {
		err := ValidateRecall(10000, 15000, 5000)
		if !errors.Is(err, ErrTransferInsufficientFunds) {
			t.Fatalf("expected ErrTransferInsufficientFunds, got %v", err)
		}
	})

	t.Run("rejects non-positive recall amount", func(t *testing.T) {
		if err := ValidateRecall(0, 15000, 15000); !errors.Is(err, ErrTransferInvalidInput) {
			t.Fatalf("expected ErrTransferInvalidInput for 0, got %v", err)
		}
		if err := ValidateRecall(-100, 15000, 15000); !errors.Is(err, ErrTransferInvalidInput) {
			t.Fatalf("expected ErrTransferInvalidInput for negative, got %v", err)
		}
	})
}

func TestValidateVoid(t *testing.T) {
	t.Run("rejects already voided record", func(t *testing.T) {
		err := ValidateVoid(TransferStatusVoided, TransferDirAllocate, 1000, 50000, 5000, 5000)
		if !errors.Is(err, ErrTransferConflict) {
			t.Fatalf("expected ErrTransferConflict, got %v", err)
		}
	})

	t.Run("allows voiding allocation when pair net and child net stay non-negative", func(t *testing.T) {
		err := ValidateVoid(TransferStatusActive, TransferDirAllocate, 10000, 40000, 15000, 15000)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
	})

	t.Run("blocks voiding allocation if funds were already partially recalled", func(t *testing.T) {
		err := ValidateVoid(TransferStatusActive, TransferDirAllocate, 10000, 46000, 4000, 4000)
		if !errors.Is(err, ErrTransferConflict) {
			t.Fatalf("expected ErrTransferConflict, got %v", err)
		}
	})

	t.Run("blocks voiding allocation if child net budget would go negative", func(t *testing.T) {
		err := ValidateVoid(TransferStatusActive, TransferDirAllocate, 10000, 40000, 10000, 5000)
		if !errors.Is(err, ErrTransferConflict) {
			t.Fatalf("expected ErrTransferConflict, got %v", err)
		}
	})

	t.Run("allows voiding recall when parent net covers returning funds", func(t *testing.T) {
		err := ValidateVoid(TransferStatusActive, TransferDirRecall, 5000, 5000, 10000, 10000)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
	})

	t.Run("blocks voiding recall if parent already re-allocated the recalled funds", func(t *testing.T) {
		err := ValidateVoid(TransferStatusActive, TransferDirRecall, 5000, 2000, 5000, 5000)
		if !errors.Is(err, ErrTransferConflict) {
			t.Fatalf("expected ErrTransferConflict, got %v", err)
		}
	})
}

func TestComputeTransferredByDept(t *testing.T) {
	entries := []TransferLedgerEntry{
		{ParentDepartmentID: "p1", ChildDepartmentID: "c1", Direction: TransferDirAllocate, Amount: 30000, Status: TransferStatusActive},
		{ParentDepartmentID: "p1", ChildDepartmentID: "c2", Direction: TransferDirAllocate, Amount: 20000, Status: TransferStatusActive},
		{ParentDepartmentID: "p1", ChildDepartmentID: "c1", Direction: TransferDirRecall, Amount: 5000, Status: TransferStatusActive},
		{ParentDepartmentID: "p1", ChildDepartmentID: "c2", Direction: TransferDirAllocate, Amount: 9999, Status: TransferStatusVoided},
	}

	got := ComputeTransferredByDept(entries)
	if got["p1"] != -45000 {
		t.Fatalf("parent p1 transferred = %.2f, want -45000.00", got["p1"])
	}
	if got["c1"] != 25000 {
		t.Fatalf("child c1 transferred = %.2f, want 25000.00", got["c1"])
	}
	if got["c2"] != 20000 {
		t.Fatalf("child c2 transferred = %.2f, want 20000.00", got["c2"])
	}
}
