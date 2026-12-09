export const TABLE_FIELD_OPTION_COLORS = [
  "bg-success",
  "bg-warning",
  "bg-primary",
] as const;

export type TableFieldOptionColorClass =
  (typeof TABLE_FIELD_OPTION_COLORS)[number];
