package service

import (
	"math"
	"testing"
)

func TestParseAllocationAmount(t *testing.T) {
	tests := []struct {
		name      string
		raw       string
		wantVal   float64
		wantValid bool
	}{
		{name: "comma thousands", raw: "34,005", wantVal: 34005, wantValid: true},
		{name: "large comma number", raw: "2,345,678", wantVal: 2345678, wantValid: true},
		{name: "plain integer", raw: "345679", wantVal: 345679, wantValid: true},
		{name: "decimal with commas and spaces", raw: " 12,345.67 ", wantVal: 12345.67, wantValid: true},
		{name: "dash only skipped", raw: "-", wantVal: 0, wantValid: false},
		{name: "en dash skipped", raw: " – ", wantVal: 0, wantValid: false},
		{name: "blank skipped", raw: "", wantVal: 0, wantValid: false},
		{name: "spaces skipped", raw: "   ", wantVal: 0, wantValid: false},
		{name: "zero skipped", raw: "0", wantVal: 0, wantValid: false},
		{name: "zero decimal skipped", raw: "0.00", wantVal: 0, wantValid: false},
		{name: "negative skipped", raw: "-10,000", wantVal: 0, wantValid: false},
		{name: "header text skipped", raw: "งบประมาณ (บาท)", wantVal: 0, wantValid: false},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, ok := ParseAllocationAmount(tc.raw)
			if ok != tc.wantValid {
				t.Fatalf("ParseAllocationAmount(%q) valid = %v, want %v (got %.2f)", tc.raw, ok, tc.wantValid, got)
			}
			if ok && math.Abs(got-tc.wantVal) > 0.001 {
				t.Fatalf("ParseAllocationAmount(%q) = %.2f, want %.2f", tc.raw, got, tc.wantVal)
			}
		})
	}
}

func TestClassifyAllocationLabel(t *testing.T) {
	tests := []struct {
		label       string
		wantKind    string
		wantProgTyp string
	}{
		{label: "ศทส.", wantKind: "department", wantProgTyp: ""},
		{label: " กตน. ", wantKind: "department", wantProgTyp: ""},
		{label: "โครงการพัฒนาเกษตรกรรมยั่งยืน", wantKind: "program", wantProgTyp: "โครงการ"},
		{label: "กิจกรรมพัฒนาเกษตรทฤษฎีใหม่", wantKind: "program", wantProgTyp: "กิจกรรม"},
		{label: "แผนงานพื้นฐานด้านการสร้างความสามารถในการแข่งขัน", wantKind: "program", wantProgTyp: "แผนงาน"},
		{label: "ผลผลิตรายการค่าใช้จ่ายบุคลากรภาครัฐ พัฒนาเกษตรกรรมยั่งยืนและเสริมสร้างความเข้มแข็งของเกษตรกรอย่างมีระบบ", wantKind: "program", wantProgTyp: "ผลผลิต"},
		{label: "หน่วยงาน", wantKind: "other", wantProgTyp: ""},
		{label: "รวมทั้งสิ้น", wantKind: "other", wantProgTyp: ""},
		{label: "", wantKind: "other", wantProgTyp: ""},
		{label: ".", wantKind: "other", wantProgTyp: ""},
	}

	for _, tc := range tests {
		kind, progType := ClassifyAllocationLabel(tc.label)
		if kind != tc.wantKind || progType != tc.wantProgTyp {
			t.Errorf("ClassifyAllocationLabel(%q) = (%q, %q), want (%q, %q)",
				tc.label, kind, progType, tc.wantKind, tc.wantProgTyp)
		}
	}
}

func TestValidateBudgetProgram(t *testing.T) {
	pType, name, err := ValidateBudgetProgram("", "โครงการพัฒนาเกษตรกรรมยั่งยืน")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if pType != "โครงการ" || name != "โครงการพัฒนาเกษตรกรรมยั่งยืน" {
		t.Fatalf("got (%q, %q)", pType, name)
	}

	outType, outName, err := ValidateBudgetProgram("", "ผลผลิตรายการค่าใช้จ่ายบุคลากรภาครัฐ พัฒนาเกษตรกรรมยั่งยืนและเสริมสร้างความเข้มแข็งของเกษตรกรอย่างมีระบบ")
	if err != nil {
		t.Fatalf("unexpected error for ผลผลิต: %v", err)
	}
	if outType != "ผลผลิต" || outName != "ผลผลิตรายการค่าใช้จ่ายบุคลากรภาครัฐ พัฒนาเกษตรกรรมยั่งยืนและเสริมสร้างความเข้มแข็งของเกษตรกรอย่างมีระบบ" {
		t.Fatalf("got (%q, %q)", outType, outName)
	}

	// Mismatched explicit type vs prefix rejected
	if _, _, err := ValidateBudgetProgram("แผนงาน", "โครงการทดสอบ"); err == nil {
		t.Fatalf("expected error when programType does not match prefix")
	}

	// Missing valid prefix rejected
	if _, _, err := ValidateBudgetProgram("กิจกรรม", "พัฒนาเกษตรทฤษฎีใหม่"); err == nil {
		t.Fatalf("expected error when name does not start with valid prefix")
	}

	// Prefix alone without title rejected
	if _, _, err := ValidateBudgetProgram("โครงการ", "โครงการ"); err == nil {
		t.Fatalf("expected error when name has only prefix")
	}
}

func TestBuildAllocationPreviewUserExampleAndEdgeCases(t *testing.T) {
	departments := []AllocationDeptRef{
		{ID: "dept-ict", ShortName: "ศทส.", FullName: "ศูนย์เทคโนโลยีสารสนเทศและการสื่อสาร"},
		{ID: "dept-ia", ShortName: "กตน.", FullName: "กลุ่มตรวจสอบภายใน"},
		{ID: "dept-fin", ShortName: "กค", FullName: "กองบริหารการคลัง"}, // no trailing dot in DB
	}
	programs := []BudgetProgram{
		{ID: "prog-1", ProgramType: "โครงการ", Name: "โครงการพัฒนาเกษตรกรรมยั่งยืน", IsActive: true},
		{ID: "prog-2", ProgramType: "กิจกรรม", Name: "กิจกรรมพัฒนาเกษตรทฤษฎีใหม่", IsActive: true},
	}

	prevDeptTotals := map[string]float64{
		"dept-ict": 100000,
	}
	prevProgTotals := map[string]float64{
		"prog-1": 50000,
	}

	rows := []ExcelImportRowInput{
		{RowNumber: 1, Label: "หน่วยงาน / โครงการ", AmountRaw: "จำนวนเงิน"},
		{RowNumber: 2, Label: "ศทส.", AmountRaw: "34,005"},
		{RowNumber: 3, Label: "กิจกรรมพัฒนาเกษตรทฤษฎีใหม่", AmountRaw: "-"},
		{RowNumber: 4, Label: "กตน.", AmountRaw: ""},
		{RowNumber: 5, Label: "โครงการพัฒนาเกษตรกรรมยั่งยืน", AmountRaw: "345679"},
		{RowNumber: 6, Label: "กค.", AmountRaw: "12,500"},                      // fallback match to DB "กค"
		{RowNumber: 7, Label: "ศทส.", AmountRaw: "5,995"},                      // duplicate row merges with row 2 -> 40,000
		{RowNumber: 8, Label: "ผปง.", AmountRaw: "20,000"},                     // unmatched department
		{RowNumber: 9, Label: "โครงการสร้างแหล่งน้ำประมง", AmountRaw: "80,000"}, // unmatched program
		{RowNumber: 10, Label: "รวมทั้งสิ้น", AmountRaw: "498,179"},             // summary row skipped
	}

	preview := BuildAllocationPreview(2570, rows, departments, programs, prevDeptTotals, prevProgTotals)

	// Matched: dept-ict (34005+5995=40000), prog-1 (345679), dept-fin (12500), + auto-add new program โครงการสร้างแหล่งน้ำประมง (80000)
	if len(preview.Matched) != 4 {
		t.Fatalf("expected 4 matched items (including auto-add program), got %d: %+v", len(preview.Matched), preview.Matched)
	}

	// Verify dept-ict merged duplicate and accumulated previous total
	ict := preview.Matched[0]
	if ict.TargetID != "dept-ict" || ict.TargetType != "department" {
		t.Fatalf("expected first matched to be dept-ict, got %+v", ict)
	}
	if ict.Amount != 40000 {
		t.Fatalf("expected merged amount 40000 for ศทส., got %.2f", ict.Amount)
	}
	if ict.PreviousAccumulated != 100000 || ict.NewAccumulated != 140000 {
		t.Fatalf("expected prev=100000 new=140000, got prev=%.2f new=%.2f", ict.PreviousAccumulated, ict.NewAccumulated)
	}
	if len(ict.RowNumbers) != 2 || ict.RowNumbers[0] != 2 || ict.RowNumbers[1] != 7 {
		t.Fatalf("expected duplicate RowNumbers [2 7], got %v", ict.RowNumbers)
	}

	// Verify program matched & accumulated
	prog := preview.Matched[1]
	if prog.TargetID != "prog-1" || prog.TargetType != "program" || prog.Amount != 345679 || prog.PreviousAccumulated != 50000 || prog.NewAccumulated != 395679 || prog.IsNewProgram {
		t.Fatalf("unexpected program match: %+v", prog)
	}

	// Verify fallback dot match for กค. -> dept-fin (new fiscal year / 0 previous)
	fin := preview.Matched[2]
	if fin.TargetID != "dept-fin" || fin.Amount != 12500 || fin.PreviousAccumulated != 0 || fin.NewAccumulated != 12500 {
		t.Fatalf("unexpected fallback dept match: %+v", fin)
	}

	// Verify missing program is auto-queued for creation (IsNewProgram = true) instead of blocking as unmatched
	autoProg := preview.Matched[3]
	if autoProg.TargetType != "program" || !autoProg.IsNewProgram || autoProg.TargetID != "" || autoProg.TargetName != "โครงการสร้างแหล่งน้ำประมง" || autoProg.ProgramType != "โครงการ" || autoProg.Amount != 80000 {
		t.Fatalf("expected auto-add program item, got %+v", autoProg)
	}

	// Verify unmatched departments: only ผปง. (NOT กตน. because กตน. was blank)
	if len(preview.UnmatchedDepartments) != 1 || preview.UnmatchedDepartments[0].Label != "ผปง." || preview.UnmatchedDepartments[0].Amount != 20000 {
		t.Fatalf("unexpected unmatched departments: %+v", preview.UnmatchedDepartments)
	}

	// UnmatchedPrograms is empty because new programs are auto-added on import
	if len(preview.UnmatchedPrograms) != 0 {
		t.Fatalf("expected 0 unmatched programs when auto-add enabled, got %+v", preview.UnmatchedPrograms)
	}

	// Verify skipped rows: row 1 (header), row 3 (-), row 4 (blank), row 10 (รวมทั้งสิ้น)
	if len(preview.Skipped) != 4 {
		t.Fatalf("expected 4 skipped rows, got %d: %+v", len(preview.Skipped), preview.Skipped)
	}

	// Verify summary totals
	wantImportTotal := 40000.0 + 345679.0 + 12500.0 + 80000.0
	if math.Abs(preview.Summary.ImportTotalAmount-wantImportTotal) > 0.001 {
		t.Fatalf("expected ImportTotalAmount %.2f, got %.2f", wantImportTotal, preview.Summary.ImportTotalAmount)
	}
	if preview.Summary.NewProgramCount != 1 {
		t.Fatalf("expected NewProgramCount = 1, got %d", preview.Summary.NewProgramCount)
	}
	if math.Abs(preview.Summary.UnmatchedTotalAmount-20000.0) > 0.001 {
		t.Fatalf("expected UnmatchedTotalAmount 20000, got %.2f", preview.Summary.UnmatchedTotalAmount)
	}
}

func TestClassifyStaleSyncedBudget(t *testing.T) {
	tests := []struct {
		name        string
		keep        bool
		dup         bool
		transferred float64
		want        string
	}{
		{name: "keep primary matched row", keep: true, dup: false, transferred: 0, want: "keep"},
		{name: "delete duplicate row with zero transfer", keep: true, dup: true, transferred: 0, want: "delete"},
		{name: "zero allocated duplicate row with non-zero transfer", keep: true, dup: true, transferred: 5000, want: "zero_allocated"},
		{name: "delete stale row with zero transfer", keep: false, dup: false, transferred: 0, want: "delete"},
		{name: "preserve stale row with positive transfer by zeroing allocated", keep: false, dup: false, transferred: 12000, want: "zero_allocated"},
		{name: "preserve stale row with negative transfer by zeroing allocated", keep: false, dup: false, transferred: -8000, want: "zero_allocated"},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := classifyStaleSyncedBudget(tc.keep, tc.dup, tc.transferred)
			if got != tc.want {
				t.Fatalf("classifyStaleSyncedBudget(%v, %v, %.2f) = %q, want %q", tc.keep, tc.dup, tc.transferred, got, tc.want)
			}
		})
	}
}
