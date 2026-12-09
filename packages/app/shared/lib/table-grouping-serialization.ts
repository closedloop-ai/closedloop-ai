import {
  type TableGroupingLevel,
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { z } from "zod";

export const TABLE_GROUPING_LEVEL_SCHEMA = z
  .object({
    fieldId: z.string().nullable(),
    order: z.enum(TableGroupOrder),
    showEmptyGroups: z.boolean(),
  } satisfies Record<keyof TableGroupingLevel, z.ZodTypeAny>)
  .loose();

export const TABLE_GROUPING_SCHEMA = z
  .object({
    primary: TABLE_GROUPING_LEVEL_SCHEMA,
    secondary: TABLE_GROUPING_LEVEL_SCHEMA,
  } satisfies Record<keyof TableGroupingState, z.ZodTypeAny>)
  .loose();
