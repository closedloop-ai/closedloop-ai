import {
  INSIGHTS_PERIOD_OPTIONS,
  INSIGHTS_SECTION_OPTIONS,
  type InsightsPeriod,
  InsightsPeriod as InsightsPeriodValues,
  type InsightsSection,
  InsightsSection as InsightsSectionValues,
} from "@closedloop-ai/loops-api/insights";
import { branchSelectedPullRequestQuerySchema } from "@repo/api/src/types/branch-associated-pull-request";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListPageMode,
} from "@repo/api/src/types/branch-list-contract";
import {
  branchServerPageQuerySchema,
  branchServerPageQueryShape,
} from "@repo/api/src/types/branch-list-contract-schema";
import { z } from "zod";
import type {
  DashboardListWindow,
  SessionPageRequest,
} from "../../shared/agent-db-contract.js";
import type { DiagnosticsRequest } from "../../shared/diagnostics-contract.js";
import type {
  SharedAgentSessionsListRequest,
  SharedAgentSessionsQuery,
} from "../../shared/shared-agent-sessions-contract.js";
import {
  sharedAgentSessionsListRequestSchema,
  sharedAgentSessionsQuerySchema,
} from "../../shared/shared-agent-sessions-contract-schema.js";
import type {
  SharedBranchesDetailRequest,
  SharedBranchesListRequest,
} from "../../shared/shared-branches-contract.js";
import { compileBranchListQueryRequest } from "../branch/branch-list-query-compiler.js";
import type { BranchSyncSource } from "../branch/shared-branches-api.js";
import type { DbHostAgentDatabase } from "../database/sqlite.js";
import { compileSessionListQueryRequest } from "../session/session-list-query-compiler.js";

export function coerceSharedQuery(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

const desktopBranchServerPageRequestSchema = z
  .object({
    ...branchServerPageQueryShape,
    forceRefresh: z.boolean().optional(),
    skipCloudHydration: z.boolean().optional(),
  })
  .strict()
  .refine(
    (query) =>
      query.locMin === undefined ||
      query.locMax === undefined ||
      query.locMin <= query.locMax,
    { message: "locMin must be less than or equal to locMax", path: ["locMin"] }
  );

export function coerceSharedBranchesQuery(
  value: unknown
): SharedBranchesListRequest {
  const raw = coerceSharedQuery(compileBranchListQueryRequest(value));
  if (raw.pageMode !== BranchListPageMode.Server) {
    return raw;
  }
  const parsed = desktopBranchServerPageRequestSchema.parse(raw);
  branchServerPageQuerySchema.parse(withoutDesktopReadHints(parsed));
  return parsed;
}

function withoutDesktopReadHints(
  value: z.infer<typeof desktopBranchServerPageRequestSchema>
) {
  const {
    forceRefresh: _forceRefresh,
    skipCloudHydration: _skipCloudHydration,
    ...query
  } = value;
  return query;
}

export function coerceSharedBranchDetailRequest(
  value: unknown
): SharedBranchesDetailRequest | null {
  if (typeof value === "string") {
    return value.length > 0 ? { id: value } : null;
  }
  if (!(typeof value === "object" && value !== null && !Array.isArray(value))) {
    return null;
  }
  const request = value as Record<string, unknown>;
  if (typeof request.id !== "string" || request.id.length === 0) {
    return null;
  }
  const selection = branchSelectedPullRequestQuerySchema.parse({
    ...(Object.hasOwn(request, "repositoryFullName")
      ? { repositoryFullName: request.repositoryFullName }
      : {}),
    ...(Object.hasOwn(request, "pullRequestNumber")
      ? { pullRequestNumber: request.pullRequestNumber }
      : {}),
  });
  if (
    request.forceRefresh !== undefined &&
    typeof request.forceRefresh !== "boolean"
  ) {
    throw new TypeError("Invalid Branch detail forceRefresh value.");
  }
  if (
    request.skipCloudHydration !== undefined &&
    typeof request.skipCloudHydration !== "boolean"
  ) {
    throw new TypeError("Invalid Branch detail skipCloudHydration value.");
  }
  return {
    id: request.id,
    ...(request.forceRefresh === true ? { forceRefresh: true } : {}),
    ...selection,
  };
}

export function toBranchSyncSource(
  agentDatabase: DbHostAgentDatabase
): BranchSyncSource {
  return {
    prisma: agentDatabase.prisma,
    readBranchCanonicalActivityRows:
      agentDatabase.readBranchCanonicalActivityRows,
    readBranchMetricEventEvidence: agentDatabase.readBranchMetricEventEvidence,
    syncSource: agentDatabase.syncSource,
  };
}

export function coerceSessionPageRequest(
  value: unknown
): SessionPageRequest | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  return {
    limit: typeof raw.limit === "number" ? raw.limit : undefined,
    offset: typeof raw.offset === "number" ? raw.offset : undefined,
    status: typeof raw.status === "string" ? raw.status : undefined,
    q: typeof raw.q === "string" ? raw.q : undefined,
  };
}

export function coerceInsightsSection(value: unknown): InsightsSection {
  return INSIGHTS_SECTION_OPTIONS.includes(value as InsightsSection)
    ? (value as InsightsSection)
    : InsightsSectionValues.Delivery;
}

export function coerceInsightsPeriod(value: unknown): InsightsPeriod {
  return INSIGHTS_PERIOD_OPTIONS.includes(value as InsightsPeriod)
    ? (value as InsightsPeriod)
    : InsightsPeriodValues.Quarter;
}

export function coerceLookbackDays(value: unknown): number | null | undefined {
  if (value === null) {
    return null;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  return undefined;
}

export function coerceWindowDays(value: unknown): number {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value > 0 &&
    value <= 365
    ? value
    : 30;
}

export function coerceFingerprint(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function coerceDashboardWindowRequest(
  value: unknown
): DashboardListWindow {
  const request = coerceSharedQuery(value);
  return {
    limit: typeof request.limit === "number" ? request.limit : undefined,
    offset: typeof request.offset === "number" ? request.offset : undefined,
  };
}

const diagnosticsRequestSchema = z.object({
  includeActivityCoverage: z.boolean().optional(),
});

export function coerceDiagnosticsRequest(value: unknown): DiagnosticsRequest {
  const parsed = diagnosticsRequestSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : {};
}

export function coerceSharedAgentSessionsQuery(
  value: unknown
): SharedAgentSessionsQuery {
  const parsed = sharedAgentSessionsQuerySchema.safeParse(
    compileSessionListQueryRequest(value ?? {})
  );
  return parsed.success ? parsed.data : {};
}

export function coerceSharedAgentSessionsListRequest(
  value: unknown
): SharedAgentSessionsListRequest {
  const parsed = sharedAgentSessionsListRequestSchema.safeParse(
    compileSessionListQueryRequest(value ?? {})
  );
  return parsed.success ? parsed.data : {};
}

export function coerceSharedBranchAnalyticsQuery(
  value: unknown
): SharedBranchesListRequest {
  const raw = coerceSharedQuery(value);
  if (raw.pageMode !== BranchListPageMode.Server) {
    return coerceSharedBranchesQuery(value);
  }
  return coerceSharedBranchesQuery({
    ...raw,
    limit: raw.limit ?? BRANCH_LIST_SERVER_PAGE_SIZE,
    offset: raw.offset ?? 0,
  });
}
