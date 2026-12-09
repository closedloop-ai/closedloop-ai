import {
  addListPageIncludeAggregatesIssues,
  addListPageRequestIssues,
  addListPageSecondaryGroupIssues,
  listPageIncludeAggregatesShape,
  listPageRequestShape,
  listPageSecondaryGroupShape,
} from "@repo/api/src/types/list-page-contract-schema";
import { ListNonFieldParamReason } from "@repo/api/src/types/list-query-expression";
import { CLOUD_SESSION_LIST_QUERY_CAPABILITY } from "@repo/api/src/types/session-list-query-capabilities";
import {
  SESSION_LIST_FIELD_BY_LEGACY_PARAM,
  SESSION_LIST_NON_FIELD_PARAMS,
} from "@repo/api/src/types/session-list-query-registry";
import { z } from "zod";
import { createListPageBoundaryPreprocess } from "@/lib/list-query-param";
import {
  applyLegacyTeamIdScope,
  baseAgentSessionQueryShape,
  refineTeamScopeQuery,
} from "./validators";

const SESSION_LIST_MAX_SEARCH_LENGTH = 200;

const sessionPageShape = {
  ...listPageRequestShape(SESSION_LIST_MAX_SEARCH_LENGTH),
  ...listPageSecondaryGroupShape,
  ...listPageIncludeAggregatesShape,
};

export const AGENT_SESSION_KEYSET_PAGE_PARAM_NAMES: readonly string[] =
  Object.keys(sessionPageShape);

const LEGACY_ORDER_AND_PAGING_PARAMS: ReadonlySet<string> = new Set(
  Object.entries(SESSION_LIST_NON_FIELD_PARAMS).flatMap(([name, reason]) =>
    reason === ListNonFieldParamReason.LegacySort ||
    (reason === ListNonFieldParamReason.Paging && name !== "limit")
      ? [name]
      : []
  )
);

const lowerKeysetListQuery = createListPageBoundaryPreprocess({
  capabilityFor: () => CLOUD_SESSION_LIST_QUERY_CAPABILITY,
  fieldByLegacyParam: SESSION_LIST_FIELD_BY_LEGACY_PARAM,
  isMixedParam: (name) =>
    SESSION_LIST_FIELD_BY_LEGACY_PARAM.has(name) ||
    LEGACY_ORDER_AND_PAGING_PARAMS.has(name),
});

export const agentSessionKeysetQuerySchema = z
  .preprocess(
    (value, ctx) => applyLegacyTeamIdScope(lowerKeysetListQuery(value, ctx)),
    z
      .object({
        componentSlug: baseAgentSessionQueryShape.componentSlug,
        completedAfter: baseAgentSessionQueryShape.completedAfter,
        viewerScope: baseAgentSessionQueryShape.viewerScope,
        teamId: baseAgentSessionQueryShape.teamId,
        userId: baseAgentSessionQueryShape.userId,
        projectId: baseAgentSessionQueryShape.projectId,
        ...sessionPageShape,
      })
      .strict()
  )
  .superRefine((query, ctx) => {
    refineTeamScopeQuery(query, ctx);
    addListPageRequestIssues(query, ctx);
    addListPageSecondaryGroupIssues(query, ctx);
    addListPageIncludeAggregatesIssues(query, ctx);
  });

export type AgentSessionKeysetQuery = z.infer<
  typeof agentSessionKeysetQuerySchema
>;
