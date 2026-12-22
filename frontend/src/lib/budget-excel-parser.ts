import * as XLSX from "xlsx";

export interface ExcelImportRowInput {
  rowNumber: number;
  label: string;
  amountRaw: string;
}

export interface ParsedBudgetWorkbook {
  sheetNames: string[];
  sheets: Record<string, ExcelImportRowInput[]>;
}

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (typeof val === "number") {
    return Number.isFinite(val) ? String(val) : "";
  }
  return String(val).trim();
}

/**
 * Parses an Excel (.xlsx/.xls) or CSV ArrayBuffer into sheet names and raw (Col A, Col B) rows.
 */
export function parseBudgetWorkbook(buffer: ArrayBuffer): ParsedBudgetWorkbook {
  const workbook = XLSX.read(buffer, { type: "array", raw: false });
  const sheetNames = workbook.SheetNames ?? [];
  const sheets: Record<string, ExcelImportRowInput[]> = {};

  for (const name of sheetNames) {
    const sheet = workbook.Sheets[name];
    if (!sheet) {
      sheets[name] = [];
      continue;
    }

    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: "",
      raw: false,
      blankrows: true,
    });

    const rows: ExcelImportRowInput[] = [];
    for (let i = 0; i < matrix.length; i++) {
      const row = Array.isArray(matrix[i]) ? matrix[i] : [];
      const label = cellToString(row[0]);
      const amountRaw = cellToString(row[1]);
      if (label === "" && amountRaw === "") {
        continue;
      }
      rows.push({
        rowNumber: i + 1,
        label,
        amountRaw,
      });
    }
    sheets[name] = rows;
  }

  return { sheetNames, sheets };
}

export function getCurrentThaiFiscalYearBE(now = new Date()): number {
  const be = now.getFullYear() + 543;
  return now.getMonth() >= 9 ? be + 1 : be;
}
