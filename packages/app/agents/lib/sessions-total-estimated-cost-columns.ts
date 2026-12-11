import { TOTAL_ESTIMATED_COST_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import {
  SESSIONS_COLUMN_SPECS,
  SESSIONS_COLUMN_WIDTH_PX,
  SESSIONS_COST_COLUMN_ID,
} from "./sessions-table-columns";

export const SESSIONS_COLUMN_LABELS: Readonly<Record<string, string>> =
  Object.fromEntries(
    SESSIONS_COLUMN_SPECS.map((spec) => [spec.id, spec.label])
  );

export const TOTAL_ESTIMATED_COST_SESSIONS_COLUMN_LABELS: Readonly<
  Record<string, string>
> = {
  ...SESSIONS_COLUMN_LABELS,
  [SESSIONS_COST_COLUMN_ID]: TOTAL_ESTIMATED_COST_LABEL,
};

export const TOTAL_ESTIMATED_COST_SESSIONS_COST_COLUMN_WIDTH_PX = 168;

export const TOTAL_ESTIMATED_COST_SESSIONS_COLUMN_WIDTH_PX: Readonly<
  Record<string, number>
> = {
  ...SESSIONS_COLUMN_WIDTH_PX,
  [SESSIONS_COST_COLUMN_ID]: TOTAL_ESTIMATED_COST_SESSIONS_COST_COLUMN_WIDTH_PX,
};
