import {
  type ColumnDefinition,
  ColumnFieldKind,
  type ColumnWidthBounds,
} from "@repo/design-system/lib/column-registry";

export type ProjectSummaryColumn = ColumnDefinition & {
  width: ColumnWidthBounds;
};

export const PROJECT_SUMMARY_COLUMNS: readonly ProjectSummaryColumn[] = [
  {
    groupable: true,
    id: "status",
    kind: ColumnFieldKind.Choice,
    label: "Status",
    width: { default: 124 },
  },
  {
    filterable: true,
    groupable: true,
    id: "priority",
    kind: ColumnFieldKind.Choice,
    label: "Priority",
    sortable: true,
    width: { default: 124 },
  },
  {
    filterable: true,
    groupable: true,
    id: "owner",
    kind: ColumnFieldKind.Person,
    label: "Owner",
    sortable: true,
    width: { default: 164 },
  },
  {
    id: "dueDate",
    kind: ColumnFieldKind.Date,
    label: "Due Date",
    sortable: true,
    width: { default: 124 },
  },
  {
    filterable: true,
    id: "updated",
    kind: ColumnFieldKind.Date,
    label: "Updated",
    sortable: true,
    width: { default: 124 },
  },
];

export const PROJECT_SUMMARY_COLUMN_IDS: readonly string[] =
  PROJECT_SUMMARY_COLUMNS.map((column) => column.id);

export const PROJECT_SUMMARY_COLUMN_LABELS: Readonly<Record<string, string>> =
  Object.fromEntries(
    PROJECT_SUMMARY_COLUMNS.map((column) => [column.id, column.label])
  );

export const PROJECT_SUMMARY_LEADING_COLUMN_WIDTH_PX = 420;

export const PROJECT_SUMMARY_STATUS_GROUP_FIELD: ColumnDefinition = {
  groupable: true,
  id: "status",
  kind: ColumnFieldKind.Choice,
  label: "Status",
};

export const PROJECT_SUMMARY_TOOLBAR_FIELDS: readonly ColumnDefinition[] = [
  ...PROJECT_SUMMARY_COLUMNS,
  ...(PROJECT_SUMMARY_COLUMNS.some(
    (column) => column.id === PROJECT_SUMMARY_STATUS_GROUP_FIELD.id
  )
    ? []
    : [PROJECT_SUMMARY_STATUS_GROUP_FIELD]),
];
