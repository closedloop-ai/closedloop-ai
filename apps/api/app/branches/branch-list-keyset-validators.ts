import { BRANCH_LIST_MAX_SEARCH_LENGTH } from "@repo/api/src/types/branch-list-contract";
import { CLOUD_BRANCH_KEYSET_LIST_QUERY_CAPABILITY } from "@repo/api/src/types/branch-list-query-capabilities";
import {
  BRANCH_LIST_FIELD_BY_LEGACY_PARAM,
  BRANCH_LIST_QUERY_VOCABULARY,
} from "@repo/api/src/types/branch-list-query-registry";
import {
  addListPageIncludeAggregatesIssues,
  addListPageRequestIssues,
  addListPageSecondaryGroupIssues,
  listPageIncludeAggregatesShape,
  listPageRequestShape,
  listPageSecondaryGroupShape,
} from "@repo/api/src/types/list-page-contract-schema";
import { isListQueryAxisParam } from "@repo/api/src/types/list-query-legacy-params";
import { z } from "zod";
import { createListPageBoundaryPreprocess } from "@/lib/list-query-param";

const branchPageShape = {
  ...listPageRequestShape(BRANCH_LIST_MAX_SEARCH_LENGTH),
  ...listPageSecondaryGroupShape,
  ...listPageIncludeAggregatesShape,
};

const lowerKeysetListQuery = createListPageBoundaryPreprocess({
  capabilityFor: () => CLOUD_BRANCH_KEYSET_LIST_QUERY_CAPABILITY,
  fieldByLegacyParam: BRANCH_LIST_FIELD_BY_LEGACY_PARAM,
  isMixedParam: (name) =>
    isListQueryAxisParam(name, BRANCH_LIST_QUERY_VOCABULARY),
});

export const branchKeysetQuerySchema = z
  .preprocess(lowerKeysetListQuery, z.object(branchPageShape).strict())
  .superRefine((query, ctx) => {
    addListPageRequestIssues(query, ctx);
    addListPageSecondaryGroupIssues(query, ctx);
    addListPageIncludeAggregatesIssues(query, ctx);
  });

export type BranchKeysetQuery = z.infer<typeof branchKeysetQuerySchema>;
