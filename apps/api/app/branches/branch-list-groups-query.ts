import {
  BranchListGroupField,
  type BranchListGrouping,
  BranchListPageMode,
} from "@repo/api/src/types/branch-list-contract";
import { z } from "zod";
import { isRecord } from "@/lib/type-guards";
import {
  type BranchListQuery,
  branchAnalyticsQuerySchema,
} from "./branch-list-query";

const GROUP_PARAMS = ["groupBy", "secondaryGroupBy"] as const;

const groupFieldSchema = z.enum(Object.values(BranchListGroupField));

const branchListGroupingSchema = z
  .object({
    groupBy: groupFieldSchema,
    secondaryGroupBy: groupFieldSchema.optional(),
  })
  .strict()
  .refine((grouping) => grouping.secondaryGroupBy !== grouping.groupBy, {
    message: "secondaryGroupBy must differ from groupBy",
    path: ["secondaryGroupBy"],
  });

export const branchListGroupsQuerySchema = z.preprocess(
  splitGroupingParams,
  z.object({
    grouping: branchListGroupingSchema,
    list: branchAnalyticsQuerySchema.refine(
      (query) => query.pageMode === BranchListPageMode.Server,
      {
        message: `groups require pageMode=${BranchListPageMode.Server}`,
        path: ["pageMode"],
      }
    ),
  })
);

export type BranchListGroupsQuery = {
  grouping: BranchListGrouping;
  list: BranchListQuery;
};

function splitGroupingParams(value: unknown): unknown {
  if (!isRecord(value)) {
    return value;
  }
  const grouping: Record<string, unknown> = {};
  const list: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if ((GROUP_PARAMS as readonly string[]).includes(key)) {
      grouping[key] = entry;
    } else {
      list[key] = entry;
    }
  }
  return { grouping, list };
}
