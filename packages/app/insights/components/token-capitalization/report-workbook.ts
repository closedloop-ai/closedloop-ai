import { type CellObject, utils, type WorkBook, write } from "xlsx";
import {
  ReportExportCellKind,
  type ReportExportColumn,
  type ReportExportSheet,
  type ReportExportValue,
} from "./report-export-types";

export function createReportWorkbook(sheets: ReportExportSheet[]): WorkBook {
  const workbook = utils.book_new();
  workbook.Props = {
    Title: "Token capitalization",
    Subject: "Dated AI service cost and accounting evidence",
  };
  workbook.Workbook = { WBProps: { date1904: false } };
  for (const tab of preserveLongText(sheets)) {
    if (tab.columns.length === 0 || tab.columns.length > 256) {
      throw new Error(
        "The workbook could not preserve all report columns in .xls format."
      );
    }
    const pages = Math.max(1, Math.ceil(tab.rows.length / xlsBodyRows));
    for (let page = 0; page < pages; page += 1) {
      const rows = tab.rows.slice(page * xlsBodyRows, (page + 1) * xlsBodyRows);
      const cells: (CellObject | null)[][] = [
        tab.columns.map((column) => ({ t: "s", v: column.label })),
      ];
      for (const row of rows) {
        cells.push(
          tab.columns.map((column) =>
            exportCell(
              row[column.key] ?? null,
              column,
              row[`${column.key}Source`]
            )
          )
        );
      }
      const sheet = utils.aoa_to_sheet(cells);
      sheet["!cols"] = tab.columns.map((column) => ({
        wch: columnWidth(column),
      }));
      sheet["!rows"] = [{ hpt: 30 }];
      sheet["!autofilter"] = {
        ref: utils.encode_range({
          s: { r: 0, c: 0 },
          e: { r: rows.length, c: tab.columns.length - 1 },
        }),
      };
      const suffix = pages > 1 ? ` ${page + 1}` : "";
      utils.book_append_sheet(
        workbook,
        sheet,
        `${tab.name.slice(0, 31 - suffix.length)}${suffix}`
      );
    }
  }
  return workbook;
}

export function encodeReportWorkbook(sheets: ReportExportSheet[]): Uint8Array {
  const workbook = createReportWorkbook(sheets);
  const bytes: ArrayBuffer = write(workbook, {
    bookType: "biff8",
    type: "array",
    bookSST: true,
  });
  return new Uint8Array(bytes);
}

function exportCell(
  value: ReportExportValue,
  column: ReportExportColumn,
  source?: ReportExportValue
): CellObject | null {
  if (value === null) {
    return null;
  }
  if (value instanceof Date) {
    const timestamp = value.getTime();
    if (!Number.isFinite(timestamp)) {
      throw new Error("The report contains an invalid date.");
    }
    let serial = (timestamp - Date.UTC(1899, 11, 31)) / 86_400_000;
    if (timestamp >= Date.UTC(1900, 2, 1)) {
      serial += 1;
    }
    const dateOnly =
      column.kind === ReportExportCellKind.Date ||
      (typeof source === "string" && dateOnlyPattern.test(source));
    return {
      t: "n",
      v: serial,
      z: dateOnly ? "yyyy-mm-dd" : 'yyyy-mm-dd hh:mm:ss" UTC"',
    };
  }
  if (typeof value === "number") {
    return numericCell(value, column);
  }
  if (typeof value === "boolean") {
    return { t: "b", v: value };
  }
  if (value.length > xlsTextLength) {
    throw new Error(
      "A report field exceeds the .xls cell text limit. The workbook was not truncated."
    );
  }
  const cell: CellObject = { t: "s", v: value };
  if (urlColumnPattern.test(column.key) && webUrlPattern.test(value)) {
    cell.l = { Target: value };
  }
  return cell;
}

function columnWidth(column: ReportExportColumn): number {
  if (column.kind === ReportExportCellKind.Datetime) {
    return Math.max(27, column.label.length + 2);
  }
  if (column.kind === ReportExportCellKind.Date) {
    return Math.max(14, column.label.length + 2);
  }
  return Math.max(18, Math.min(54, column.label.length + 4));
}

function preserveLongText(sheets: ReportExportSheet[]): ReportExportSheet[] {
  const overflow: ReportExportSheet = {
    name: "Long text",
    columns: [
      { key: "reference", label: "Full-value reference" },
      { key: "sheet", label: "Source logical tab" },
      {
        key: "row",
        label: "Source data row (one-based)",
        kind: ReportExportCellKind.Number,
      },
      { key: "column", label: "Source column" },
      {
        key: "part",
        label: "Part (concatenate in order)",
        kind: ReportExportCellKind.Number,
      },
      { key: "text", label: "Original text part (no separator)" },
    ],
    rows: [],
  };
  const normalized = sheets.map((sheet) => ({
    ...sheet,
    rows: sheet.rows.map((row, rowIndex) => {
      const result = { ...row };
      for (const column of sheet.columns) {
        const value = row[column.key];
        if (typeof value !== "string" || value.length <= xlsTextPartLength) {
          continue;
        }
        const reference = `LONG-${overflow.rows.length + 1}`;
        const chunks = splitCellText(value);
        for (const [index, text] of chunks.entries()) {
          overflow.rows.push({
            reference,
            sheet: sheet.name,
            row: rowIndex + 1,
            column: column.label,
            part: index + 1,
            text,
          });
        }
        result[column.key] =
          `Full value in Long text: ${reference} (${chunks.length} parts)`;
      }
      return result;
    }),
  }));
  if (overflow.rows.length > 0) {
    if (sheets.some((sheet) => sheet.name === overflow.name)) {
      throw new Error("The long-text export tab conflicts with a report tab.");
    }
    normalized.push(overflow);
  }
  return normalized;
}

function splitCellText(value: string): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < value.length) {
    let end = Math.min(start + xlsTextPartLength, value.length);
    const lastCode = value.charCodeAt(end - 1);
    if (end < value.length && lastCode >= 0xd8_00 && lastCode <= 0xdb_ff) {
      end -= 1;
    }
    chunks.push(value.slice(start, end));
    start = end;
  }
  return chunks;
}

const xlsBodyRows = 65_535;
const xlsTextLength = 32_767;
const xlsTextPartLength = 4096;
const dateOnlyPattern = /^\d{4}-\d{2}-\d{2}$/;
const urlColumnPattern = /url/i;
const webUrlPattern = /^https?:\/\//i;

function numericCell(value: number, column: ReportExportColumn): CellObject {
  if (!Number.isFinite(value)) {
    throw new Error("The report contains an unavailable numeric value.");
  }
  let format = "#,##0";
  if (column.kind === ReportExportCellKind.Currency) {
    format = "$#,##0.00;($#,##0.00);$0.00";
  } else if (column.kind === ReportExportCellKind.Decimal) {
    format = "0.###############";
  }
  return { t: "n", v: value, z: format };
}
