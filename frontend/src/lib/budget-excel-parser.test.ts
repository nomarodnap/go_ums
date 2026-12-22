import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import { getCurrentThaiFiscalYearBE, parseBudgetWorkbook } from "./budget-excel-parser";

describe("parseBudgetWorkbook", () => {
  it("parses multi-sheet Excel workbooks preserving column A labels, column B amounts, and 1-based row numbers", () => {
    const wb = XLSX.utils.book_new();
    const sheet1 = XLSX.utils.aoa_to_sheet([
      ["ศทส.", "34,005"],
      ["กิจกรรมพัฒนาเกษตรทฤษฎีใหม่", "-"],
      ["กตน.", ""],
      ["โครงการพัฒนาเกษตรกรรมยั่งยืน", 345679],
      ["", ""],
      ["กค.", "2,345,678"],
    ]);
    const sheet2 = XLSX.utils.aoa_to_sheet([
      ["หน่วยงาน", "งบประมาณ"],
      ["ศพจ.เชียงใหม่.", "50,000"],
    ]);

    XLSX.utils.book_append_sheet(wb, sheet1, "งวดที่ 1");
    XLSX.utils.book_append_sheet(wb, sheet2, "สรุปเพิ่มเติม");

    const raw = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    const parsed = parseBudgetWorkbook(raw);

    expect(parsed.sheetNames).toEqual(["งวดที่ 1", "สรุปเพิ่มเติม"]);
    expect(parsed.sheets["งวดที่ 1"]).toEqual([
      { rowNumber: 1, label: "ศทส.", amountRaw: "34,005" },
      { rowNumber: 2, label: "กิจกรรมพัฒนาเกษตรทฤษฎีใหม่", amountRaw: "-" },
      { rowNumber: 3, label: "กตน.", amountRaw: "" },
      { rowNumber: 4, label: "โครงการพัฒนาเกษตรกรรมยั่งยืน", amountRaw: "345679" },
      { rowNumber: 6, label: "กค.", amountRaw: "2,345,678" },
    ]);
    expect(parsed.sheets["สรุปเพิ่มเติม"]).toEqual([
      { rowNumber: 1, label: "หน่วยงาน", amountRaw: "งบประมาณ" },
      { rowNumber: 2, label: "ศพจ.เชียงใหม่.", amountRaw: "50,000" },
    ]);
  });

  it("computes Thai fiscal year BE properly across October boundary", () => {
    expect(getCurrentThaiFiscalYearBE(new Date(2026, 8, 30))).toBe(2569); // Sep 30, 2026
    expect(getCurrentThaiFiscalYearBE(new Date(2026, 9, 1))).toBe(2570); // Oct 1, 2026
    expect(getCurrentThaiFiscalYearBE(new Date(2026, 11, 15))).toBe(2570); // Dec 15, 2026
  });
});
