import {
  ReportExportCellKind,
  type ReportExportColumn,
  type ReportExportSheet,
  type ReportExportValue,
} from "./report-export-types";

export function exportColumn(
  key: string,
  label: string,
  kind: ReportExportCellKind = ReportExportCellKind.Text
): ReportExportColumn {
  return { key, label, kind };
}

export function exportRecordSheet<T extends object>(
  name: string,
  records: T[],
  specifications: ReportExportColumn[]
): ReportExportSheet {
  const sourceRecords = records.map(
    (record) => new Map<string, unknown>(Object.entries(record))
  );
  const columns = specifications.flatMap((column) => {
    if (!isTemporalColumn(column)) {
      return [column];
    }
    const values = sourceRecords.map((record) => record.get(column.key));
    const hasTime = values.some(
      (value) => typeof value === "string" && !dateOnlyPattern.test(value)
    );
    return [
      {
        ...column,
        kind: hasTime
          ? ReportExportCellKind.Datetime
          : ReportExportCellKind.Date,
      },
      exportColumn(`${column.key}Source`, `${column.label} · exact source`),
    ];
  });
  const rows = sourceRecords.map((record) => {
    const row: Record<string, ReportExportValue> = {};
    for (const column of specifications) {
      const value = record.get(column.key);
      if (isTemporalColumn(column)) {
        const source = value == null ? null : String(value);
        row[column.key] = source === null ? null : exportSourceDate(source);
        row[`${column.key}Source`] = source;
      } else {
        row[column.key] = exportValue(value);
      }
    }
    return row;
  });
  return { name, columns, rows };
}

export function exportSourceDate(source: string): Date {
  let normalized = source;
  if (dateOnlyPattern.test(source)) {
    normalized = `${source}T00:00:00.000Z`;
  } else if (utcMinutePattern.test(source)) {
    normalized = `${source.slice(0, 10)}T${source.slice(11, 16)}:00.000Z`;
  }
  const date = new Date(normalized);
  if (!Number.isFinite(date.getTime())) {
    throw new Error(`Cannot export an invalid source date: ${source}`);
  }
  return date;
}

function isTemporalColumn(column: ReportExportColumn): boolean {
  return (
    column.kind === ReportExportCellKind.Date ||
    column.kind === ReportExportCellKind.Datetime
  );
}

function exportValue(value: unknown): ReportExportValue {
  if (value == null) {
    return null;
  }
  if (value instanceof Date) {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error("Cannot export a non-finite measurement");
    }
    return value;
  }
  if (typeof value === "boolean" || typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(String).join("\n");
  }
  return JSON.stringify(value);
}

const dateOnlyPattern = /^\d{4}-\d{2}-\d{2}$/;
const utcMinutePattern = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/;
