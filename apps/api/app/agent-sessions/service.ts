import type {
  AgentSessionAnalytics,
  AgentSessionListResponse,
  AgentSessionUsageSummary,
  DesktopAgentSessionsPayload,
} from "@repo/api/src/types/agent-session";
import { AgentSessionListCapability } from "@repo/api/src/types/agent-session-list-contract";
import { SESSION_LIST_MAX_LIMIT } from "@repo/api/src/types/agent-session-list-limits";
import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import type { ArtifactSessionUsageSummary } from "@repo/api/src/types/session-artifact-link";
import { withDb } from "@repo/database";
import {
  createDbAcquisitionBudget,
  withDbAcquisitionBudget,
} from "@repo/database/acquisition-budget";
import { withSessionAllocationInvalidation } from "@/app/agent-sessions/service/attribution/allocation-invalidation-sink";
import {
  aggregateArtifactUsageByTargetShare,
  aggregateSessionAttributionLenses,
} from "@/lib/agent-session-attribution";
import { runWithAttributionEvidenceGate } from "@/lib/attribution-evidence-gate-scope";
import { isAttributionEvidenceEnabledForOrganization } from "@/lib/attribution-evidence-policy-feature";
import { createDbFanoutLimiter } from "@/lib/db-fanout";
import { toNumber } from "@/lib/prisma-number";
import {
  aggregateByAgentType,
  aggregateByProject,
  aggregateByTool,
  aggregateFullArtifactSessionUsageByModel,
  fetchAnalyticsRepositoryBreakdown,
} from "./service/analytics-aggregation";
import {
  readAnalyticsProjectsByArtifactId,
  readAnalyticsSessions,
} from "./service/analytics-read";
import { withoutAttributionEvidence } from "./service/attribution/attribution-evidence-payload";
import { findAgentSessionExportRows } from "./service/export-rows";
import { listSessionsByArtifactIds } from "./service/list-by-artifact-ids";
import type { SessionsPenseroPointsReader } from "./service/pensero-points-per-dollar";
import { toViewerScope } from "./service/project-resolution";
import type {
  SessionListInput,
  SessionUsageInput,
  UpsertSessionsContext,
} from "./service/records";
import {
  listRelatedSessions,
  listRelatedSessionsForArtifacts,
} from "./service/related-sessions";
import { findAgentSessionDetail } from "./service/session-detail-read";
import { readAgentSessionEventsPage } from "./service/session-events-page-read";
import { readSessionListOffsetPage } from "./service/session-list-compiled-read";
import { projectSessionListItems } from "./service/session-list-items";
import {
  compileSessionSummaryCohorts,
  sessionSummaryCohortRecordRows,
} from "./service/session-summary-cohort";
import { readSessionUsageRollup } from "./service/session-usage-reads";
import {
  type UpsertSessionsBatchOptions,
  upsertSessionsBatch,
} from "./service/upsert-sessions-batch";
import { buildUsageSummary } from "./service/usage-summary";

const SESSION_LIST_DEFAULT_LIMIT = 25;
export const agentSessionsService = {
  upsertSessions(
    context: UpsertSessionsContext,
    payload: DesktopAgentSessionsPayload,
    recordSessionWrite?: UpsertSessionsBatchOptions["recordSessionWrite"]
  ): Promise<{ persistedSessionIds: string[] }> {
    return runWithAttributionEvidenceGate(() =>
      withSessionAllocationInvalidation(async () => {
        const captured = (await isAttributionEvidenceEnabledForOrganization(
          context.organizationId
        ))
          ? payload
          : withoutAttributionEvidence(payload);
        return await upsertSessionsBatch(context, captured, {
          recordSessionWrite,
        });
      })
    );
  },

  async getUsageSummary(
    input: SessionUsageInput,
    readPenseroPointsPerDollar?: SessionsPenseroPointsReader
  ): Promise<AgentSessionUsageSummary> {
    return await buildUsageSummary(input, readPenseroPointsPerDollar);
  },

  findExportRows: findAgentSessionExportRows,

  async findSessions(
    input: SessionListInput
  ): Promise<AgentSessionListResponse> {
    const limit = Math.min(
      input.filters.limit ?? SESSION_LIST_DEFAULT_LIMIT,
      SESSION_LIST_MAX_LIMIT
    );
    const offset = input.filters.offset ?? 0;
    const { items, total, idleCount } = await readSessionListOffsetPage(input, {
      offset,
      limit,
    });

    return {
      items: await projectSessionListItems(input, items),
      total,
      idleCount,
      viewerScope: toViewerScope(input.filters),
      pageInfo: {
        capability: AgentSessionListCapability.ServerPaginationV1,
        limit,
        offset,
      },
    };
  },

  listByArtifactIds: listSessionsByArtifactIds,

  listRelatedSessions,

  listRelatedSessionsForArtifacts,

  findSessionDetail: findAgentSessionDetail,

  findSessionEventsPage: readAgentSessionEventsPage,

  async getAnalytics(input: SessionUsageInput): Promise<AgentSessionAnalytics> {
    const { cohort } = await compileSessionSummaryCohorts(input);
    const records = sessionSummaryCohortRecordRows(
      input.organizationId,
      cohort
    );
    const limiter = createDbFanoutLimiter();
    const [byRepository, sessions, projectsByArtifactId, attributionLenses] =
      await withDbAcquisitionBudget(
        async () =>
          await Promise.all([
            limiter(() => fetchAnalyticsRepositoryBreakdown(records)),
            readAnalyticsSessions(input.organizationId, records, limiter),
            readAnalyticsProjectsByArtifactId(
              input.organizationId,
              records,
              limiter
            ),
            aggregateSessionAttributionLenses(
              input.organizationId,
              records,
              limiter
            ),
          ]),
        createDbAcquisitionBudget()
      );

    const byTool = aggregateByTool(sessions);
    const { byAgentType, integrity: agentRosterIntegrity } =
      aggregateByAgentType(sessions);
    const byProject = aggregateByProject(sessions, projectsByArtifactId);

    return {
      viewerScope: toViewerScope(input.filters),
      byTool,
      byAgentType,
      ...agentRosterIntegrity,
      byRepository,
      byProject,
      ...(attributionLenses.byBranch.length > 0
        ? { byBranch: attributionLenses.byBranch }
        : {}),
      ...(attributionLenses.byPr.length > 0
        ? { byPr: attributionLenses.byPr }
        : {}),
    };
  },

  async getArtifactSessionUsage(
    organizationId: string,
    artifactId: string
  ): Promise<ArtifactSessionUsageSummary | null> {
    const artifact = await withDb((db) =>
      db.artifact.findFirst({
        where: { id: artifactId, organizationId },
        select: {
          id: true,
          slug: true,
          branch: { select: { artifactId: true } },
        },
      })
    );
    if (!artifact) {
      return null;
    }

    const links = await withDb((db) =>
      db.artifactLink.findMany({
        where: {
          organizationId,
          targetId: artifactId,
          linkType: LinkType.RelatesTo,
          source: { type: ArtifactType.Session, organizationId },
        },
        select: { sourceId: true },
      })
    );

    const sessionArtifactIds = [...new Set(links.map((link) => link.sourceId))];
    if (sessionArtifactIds.length === 0) {
      return {
        artifactId: artifact.id,
        artifactSlug: artifact.slug,
        sessionCount: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimatedCostUsd: 0,
        byModel: [],
      };
    }

    if (artifact.branch) {
      return aggregateArtifactUsageByTargetShare({
        artifactId: artifact.id,
        artifactSlug: artifact.slug,
        organizationId,
        sessionArtifactIds,
        targetArtifactId: artifact.id,
      });
    }

    const [aggregate, byModelGroup] =
      await aggregateFullArtifactSessionUsageByModel({
        organizationId,
        sessionArtifactIds,
      });

    return {
      artifactId: artifact.id,
      artifactSlug: artifact.slug,
      sessionCount: aggregate._count._all,
      inputTokens: toNumber(aggregate._sum.inputTokens),
      outputTokens: toNumber(aggregate._sum.outputTokens),
      cacheReadTokens: toNumber(aggregate._sum.cacheReadTokens),
      cacheWriteTokens: toNumber(aggregate._sum.cacheWriteTokens),
      estimatedCostUsd: toNumber(aggregate._sum.estimatedCost),
      byModel: byModelGroup
        .map((group) => ({
          model: group.model,
          inputTokens: toNumber(group._sum.inputTokens),
          outputTokens: toNumber(group._sum.outputTokens),
          cacheReadTokens: toNumber(group._sum.cacheReadTokens),
          cacheWriteTokens: toNumber(group._sum.cacheWriteTokens),
          estimatedCostUsd: toNumber(group._sum.estimatedCost),
        }))
        .sort((left, right) => right.estimatedCostUsd - left.estimatedCostUsd),
    };
  },

  getSessionAnalytics: readSessionUsageRollup,
};
