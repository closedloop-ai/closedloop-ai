import { BranchListFacetAvailability } from "@repo/api/src/types/branch-list-contract";
import { LIST_PAGE_CAPABILITY } from "@repo/api/src/types/list-page-contract";
import { z } from "zod";

const listPageInfoSchema = z.object({
  capability: z.literal(LIST_PAGE_CAPABILITY),
  limit: z.number().int().positive(),
  now: z.string(),
});

const listFacetCountsSchema = z.record(
  z.string(),
  z.object({
    availability: z.enum(BranchListFacetAvailability),
    options: z.array(
      z.object({
        value: z.string().nullable(),
        count: z.number().int().nonnegative(),
      })
    ),
  })
);

export const listPageSchema = z.object({
  items: z.array(z.unknown()),
  total: z.number().int().nonnegative().optional(),
  nextCursor: z.string().optional(),
  hasMore: z.boolean(),
  facets: listFacetCountsSchema.optional(),
  pageInfo: listPageInfoSchema,
});

const groupHeaderSchema = z.object({
  key: z.string().nullable(),
  count: z.number().int().nonnegative(),
  label: z.string().optional(),
});

export const listPageGroupsSchema = z.object({
  groups: z.array(
    groupHeaderSchema.extend({
      subgroups: z.array(groupHeaderSchema).optional(),
    })
  ),
  total: z.number().int().nonnegative(),
  pageInfo: listPageInfoSchema,
});
