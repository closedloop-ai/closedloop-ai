export const ReportExportCellKind = {
  Text: "text",
  Number: "number",
  Decimal: "decimal",
  Currency: "currency",
  Datetime: "datetime",
  Date: "date",
} as const;

export type ReportExportCellKind =
  (typeof ReportExportCellKind)[keyof typeof ReportExportCellKind];

export type ReportExportValue = string | number | boolean | Date | null;

export type ReportExportColumn = {
  key: string;
  label: string;
  kind?: ReportExportCellKind;
};

export type ReportExportSheet = {
  name: string;
  columns: ReportExportColumn[];
  rows: Record<string, ReportExportValue>[];
};
