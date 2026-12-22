package handlers_test

import (
	"testing"
	"time"

	"github.com/dof/ums-backend/internal/handlers"
)

func strPtr(s string) *string     { return &s }
func f64Ptr(v float64) *float64   { return &v }
func timePtr(t time.Time) *time.Time { return &t }

func TestValidateBillDisbursements(t *testing.T) {
	now := time.Date(2026, 12, 21, 0, 0, 0, 0, time.UTC)

	makeItem := func(fund string, amt float64) handlers.BillDisbursementDTO {
		return handlers.BillDisbursementDTO{
			FundSource:              fund,
			PaymentDate:             timePtr(now),
			BudgetCode:              strPtr("07005302001002000000"),
			PaymentDocNumber:        strPtr("3100011102"),
			DocType:                 strPtr("KC"),
			AccountCode:             strPtr("5104020101"),
			PaidAmount:              amt,
			AttachmentDirectPayment: strPtr("/uploads/pay.pdf"),
		}
	}

	t.Run("accepts split across multiple fund sources matching invoice amount exactly", func(t *testing.T) {
		items := []handlers.BillDisbursementDTO{
			makeItem("เงินทุนหมุนเวียน", 3000.25),
			makeItem("งบประมาณ", 6999.75),
		}
		got, err := handlers.ValidateBillDisbursements("PAID", f64Ptr(10000.00), items)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if len(got) != 2 || got[0].FundSource != "งบประมาณ" || got[1].FundSource != "เงินทุนหมุนเวียน" {
			t.Fatalf("unexpected canonical ordering: %+v", got)
		}
		if got[0].SortOrder != 0 || got[1].SortOrder != 1 {
			t.Fatalf("unexpected sort orders: %+v", got)
		}
		sum := handlers.SummarizeDisbursements(got)
		if sum.PaidAmount != 10000.00 || sum.FundSource != "งบประมาณ, เงินทุนหมุนเวียน" {
			t.Fatalf("unexpected summary: %+v", sum)
		}
	})

	t.Run("accepts all four fund sources summing to exact invoice amount", func(t *testing.T) {
		items := []handlers.BillDisbursementDTO{
			makeItem("งบประมาณ", 1000.10),
			makeItem("เงินทุนหมุนเวียน", 2000.20),
			makeItem("เงินนอกงบประมาณอื่นๆ", 3000.30),
			makeItem("เงินสมทบ", 4000.40),
		}
		got, err := handlers.ValidateBillDisbursements("PAID", f64Ptr(10001.00), items)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if len(got) != 4 {
			t.Fatalf("expected 4 items, got %d", len(got))
		}
	})

	t.Run("rejects when sum differs by 0.01 baht from invoiceAmount", func(t *testing.T) {
		items := []handlers.BillDisbursementDTO{
			makeItem("งบประมาณ", 6999.74),
			makeItem("เงินทุนหมุนเวียน", 3000.25),
		}
		if _, err := handlers.ValidateBillDisbursements("PAID", f64Ptr(10000.00), items); err == nil {
			t.Fatalf("expected error for 0.01 baht shortfall")
		}
		excess := []handlers.BillDisbursementDTO{
			makeItem("งบประมาณ", 7000.01),
			makeItem("เงินทุนหมุนเวียน", 3000.00),
		}
		if _, err := handlers.ValidateBillDisbursements("PAID", f64Ptr(10000.00), excess); err == nil {
			t.Fatalf("expected error for 0.01 baht excess")
		}
	})

	t.Run("rejects empty items, duplicate fund source, or invalid fund source when PAID", func(t *testing.T) {
		if _, err := handlers.ValidateBillDisbursements("PAID", f64Ptr(1000), nil); err == nil {
			t.Fatalf("expected error for empty disbursements")
		}
		dup := []handlers.BillDisbursementDTO{makeItem("งบประมาณ", 500), makeItem("งบประมาณ", 500)}
		if _, err := handlers.ValidateBillDisbursements("PAID", f64Ptr(1000), dup); err == nil {
			t.Fatalf("expected error for duplicate fund source")
		}
		bad := []handlers.BillDisbursementDTO{makeItem("เงินบริจาค", 1000)}
		if _, err := handlers.ValidateBillDisbursements("PAID", f64Ptr(1000), bad); err == nil {
			t.Fatalf("expected error for invalid fund source")
		}
	})

	t.Run("rejects missing required fields or missing attachment", func(t *testing.T) {
		noAtt := makeItem("งบประมาณ", 1000)
		noAtt.AttachmentDirectPayment = nil
		if _, err := handlers.ValidateBillDisbursements("PAID", f64Ptr(1000), []handlers.BillDisbursementDTO{noAtt}); err == nil {
			t.Fatalf("expected error for missing attachment")
		}
		noDoc := makeItem("งบประมาณ", 1000)
		noDoc.PaymentDocNumber = strPtr("   ")
		if _, err := handlers.ValidateBillDisbursements("PAID", f64Ptr(1000), []handlers.BillDisbursementDTO{noDoc}); err == nil {
			t.Fatalf("expected error for missing paymentDocNumber")
		}
		zeroAmt := makeItem("งบประมาณ", 0)
		if _, err := handlers.ValidateBillDisbursements("PAID", f64Ptr(0), []handlers.BillDisbursementDTO{zeroAmt}); err == nil {
			t.Fatalf("expected error for 0 paidAmount")
		}
	})

	t.Run("clears items when status is PENDING", func(t *testing.T) {
		got, err := handlers.ValidateBillDisbursements("PENDING", f64Ptr(1000), []handlers.BillDisbursementDTO{makeItem("งบประมาณ", 1000)})
		if err != nil || len(got) != 0 {
			t.Fatalf("expected empty slice for PENDING, got (%+v, %v)", got, err)
		}
	})
}

func TestBuildLegacyFallbackDisbursement(t *testing.T) {
	b := &handlers.BillDTO{
		PaymentStatus:    "PAID",
		BudgetCode:       strPtr("07005302001002000000"),
		PaymentDocNumber: strPtr("DOC-1"),
		DocType:          strPtr("KC"),
		AccountCode:      strPtr("5104020101"),
		PaidAmount:       f64Ptr(4500),
	}
	fallback := handlers.BuildLegacyFallbackDisbursement(b)
	if len(fallback) != 1 || fallback[0].FundSource != "งบประมาณ" || fallback[0].PaidAmount != 4500 {
		t.Fatalf("unexpected fallback: %+v", fallback)
	}

	bCustom := &handlers.BillDTO{
		PaymentStatus: "PAID",
		FundSource:    strPtr("เงินทุนหมุนเวียน"),
		PaidAmount:    f64Ptr(2000),
	}
	fallback2 := handlers.BuildLegacyFallbackDisbursement(bCustom)
	if len(fallback2) != 1 || fallback2[0].FundSource != "เงินทุนหมุนเวียน" {
		t.Fatalf("expected preserved canonical fundSource, got %+v", fallback2)
	}
}
