import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import type { BranchSession } from "@repo/api/src/types/branch";
import type { BranchTraceResult } from "@repo/api/src/types/branch-trace";
import type { BranchTracePageResult } from "@repo/api/src/types/branch-trace-paging";
import type { DocumentSessionsResponse } from "@repo/api/src/types/document-sessions";
import { RELATED_SESSION_ELIGIBLE_KINDS } from "@repo/api/src/types/provenance-relationship";
import { withDb } from "@repo/database";
import {
  readEvidenceProvenanceContributions,
  strongestContributionsBySession,
} from "@/app/agent-sessions/service/evidence-provenance";
import { foldRowsToLogicalSessions } from "@/app/agent-sessions/service/logical-session-fold";
import {
  type LogicalSessionExtraUsage,
  readLogicalSessionExtraUsage,
} from "@/app/agent-sessions/service/logical-session-usage";
import {
  listEligibleSessionContributions,
  type SessionProvenanceContribution,
  selectLatestEligibleContributions,
} from "@/app/agent-sessions/service/provenance-eligibility";
import type { BranchTraceCursorQuery } from "@/app/branches/branch-list-query";
import { readCachedBranchTrace } from "@/app/branches/branch-read-service/branch-trace-cache";
import {
  pageTrace,
  toTracePageResult,
} from "@/app/branches/branch-read-service/trace-page-slice";
import {
  branchTraceService,
  type QualifyingBranchTraceSession,
} from "@/app/branches/branch-trace-service";
import { runWithAttributionEvidenceGate } from "@/lib/attribution-evidence-gate-scope";
import { isAttributionEvidenceEnabledForOrganization } from "@/lib/attribution-evidence-policy-feature";
import { toNumber } from "@/lib/prisma-number";
import { displayUserName } from "@/lib/user-display-name";
import { documentService } from "./document-service";
import { readDocumentSessionPopulation } from "./document-session-population";
import { readDocumentSessionCosts } from "./document-sessions-cost";
import type { DocumentSessionsPageQuery } from "./document-sessions-query";

async function readSessions(
  organizationId: string,
  documentId: string,
  signal?: AbortSignal,
  pageQuery?: DocumentSessionsPageQuery
): Promise<DocumentSessionsResponse | null> {
  const population = await readQualifyingSessions(organizationId, documentId);
  if (population === null) {
    return null;
  }
  const { qualifying, contributingSessionIds } = population;
  const { trace, details } = await branchTraceService.buildSessionTimelineTrace(
    organizationId,
    qualifying,
    signal
  );
  const extraById = await readLogicalSessionExtraUsage(
    organizationId,
    details.map((detail) => detail.id)
  );
  const sessions = details.map((detail) =>
    toTimelineSession(detail, extraById.get(detail.id))
  );
  const contributing = new Set(contributingSessionIds);
  const costedSessions = sessions.filter((session) =>
    contributing.has(session.sessionId)
  );
  const cost =
    costedSessions.length > 0
      ? costedSessions.reduce<number | null>((total, session) => {
          if (total === null || session.estimatedCostUsd === null) {
            return null;
          }
          return total + session.estimatedCostUsd;
        }, 0)
      : null;
  const allocated = await readDocumentSessionCosts(
    organizationId,
    documentId,
    details.map((detail) => detail.id)
  );
  const paged = pageQuery
    ? await pageCachedTrace(
        organizationId,
        documentId,
        qualifying,
        async () => trace,
        pageQuery,
        signal
      )
    : null;
  const detail = {
    id: documentId,
    sessions,
    mergedTrace: paged ? [] : trace.items,
    estimatedCostUsd: cost,
    attributedCostUsd: cost,
  };
  const responseTrace = paged ?? trace;
  if (allocated === null) {
    return { detail, trace: responseTrace, contributingSessionIds };
  }
  return {
    contributingSessionIds,
    detail: {
      ...detail,
      sessions: sessions.map((session) => ({
        ...session,
        evenSplitCostUsd: allocated.shareByRow.get(session.sessionId) ?? null,
      })),
      attributedCostUsd: allocated.attributedCostUsd,
    },
    trace: responseTrace,
    attributionContractVersion: allocated.attributionContractVersion,
  };
}

function toTimelineSession(
  detail: AgentSessionDetail,
  extra: LogicalSessionExtraUsage | undefined
): BranchSession {
  const estimatedCostUsd =
    detail.estimatedCost === null || extra === undefined
      ? detail.estimatedCost
      : detail.estimatedCost + toNumber(extra.estimatedCost);
  return {
    sessionId: detail.id,
    slug: detail.slug,
    name: detail.name,
    navigableRef: detail.slug ?? detail.id,
    externalSessionId: detail.externalSessionId,
    harness: detail.harness,
    startedAt: detail.startedAt.toISOString(),
    endedAt: detail.endedAt?.toISOString() ?? null,
    isPrimary: false,
    inputTokens: detail.inputTokens + toNumber(extra?.inputTokens),
    outputTokens: detail.outputTokens + toNumber(extra?.outputTokens),
    cacheReadTokens: detail.cacheReadTokens + toNumber(extra?.cacheReadTokens),
    cacheWriteTokens:
      detail.cacheWriteTokens + toNumber(extra?.cacheWriteTokens),
    estimatedCostUsd,
    evenSplitCostUsd: estimatedCostUsd,
    ownerUserId: detail.assignee?.id ?? null,
    ownerUserName: detail.assignee ? displayUserName(detail.assignee) : null,
  };
}

export const documentSessionsService = {
  readSessions: (
    organizationId: string,
    documentId: string,
    signal?: AbortSignal,
    pageQuery?: DocumentSessionsPageQuery
  ) =>
    runWithAttributionEvidenceGate(() =>
      readSessions(organizationId, documentId, signal, pageQuery)
    ),
  readTracePage: (
    organizationId: string,
    documentId: string,
    query: BranchTraceCursorQuery,
    signal?: AbortSignal
  ) =>
    runWithAttributionEvidenceGate(() =>
      readTracePage(organizationId, documentId, query, signal)
    ),
};

async function readEligibleContributions(
  organizationId: string,
  documentId: string
): Promise<SessionProvenanceContribution[]> {
  if (await isAttributionEvidenceEnabledForOrganization(organizationId)) {
    return selectLatestEligibleContributions(
      strongestContributionsBySession(
        await foldRowsToLogicalSessions(
          organizationId,
          await readEvidenceProvenanceContributions({
            organizationId,
            artifactIds: [documentId],
            kinds: RELATED_SESSION_ELIGIBLE_KINDS,
          })
        ),
        RELATED_SESSION_ELIGIBLE_KINDS
      ),
      RELATED_SESSION_ELIGIBLE_KINDS
    );
  }
  return selectLatestEligibleContributions(
    await foldRowsToLogicalSessions(
      organizationId,
      await listEligibleSessionContributions({
        organizationId,
        artifactId: documentId,
      })
    ),
    RELATED_SESSION_ELIGIBLE_KINDS
  );
}

async function readTracePage(
  organizationId: string,
  documentId: string,
  query: BranchTraceCursorQuery,
  signal?: AbortSignal
): Promise<BranchTracePageResult | null> {
  const population = await readQualifyingSessions(organizationId, documentId);
  if (population === null) {
    return null;
  }
  const { qualifying } = population;
  return pageCachedTrace(
    organizationId,
    documentId,
    qualifying,
    () =>
      branchTraceService.buildCompleteBranchTrace(
        organizationId,
        qualifying,
        signal
      ),
    query,
    signal
  );
}

async function pageCachedTrace(
  organizationId: string,
  documentId: string,
  qualifying: readonly QualifyingBranchTraceSession[],
  build: () => Promise<BranchTraceResult>,
  query: BranchTraceCursorQuery | DocumentSessionsPageQuery,
  signal?: AbortSignal
): Promise<BranchTracePageResult> {
  const { trace, version } = await readCachedBranchTrace(
    organizationId,
    documentId,
    qualifying,
    build,
    signal
  );
  return toTracePageResult(pageTrace(trace, version, query));
}

async function readQualifyingSessions(
  organizationId: string,
  documentId: string
): Promise<{
  qualifying: QualifyingBranchTraceSession[];
  contributingSessionIds: string[];
} | null> {
  const document = await documentService.findByIdSimple(
    documentId,
    organizationId
  );
  if (!document) {
    return null;
  }
  const { contributions, contributingSessionIds } =
    await readDocumentSessionPopulation({
      organizationId,
      documentId,
      eligible: await readEligibleContributions(organizationId, documentId),
    });
  const identities =
    contributions.length === 0
      ? []
      : await withDb((db) =>
          db.sessionDetail.findMany({
            where: {
              artifactId: {
                in: contributions.map((row) => row.sessionArtifactId),
              },
              artifact: { is: { organizationId } },
            },
            select: {
              artifactId: true,
              externalSessionId: true,
              updatedAt: true,
              artifact: { select: { name: true, slug: true, updatedAt: true } },
            },
          })
        );
  const identityById = new Map(identities.map((row) => [row.artifactId, row]));
  const qualifying = contributions.map((contribution) => {
    const row = identityById.get(contribution.sessionArtifactId);
    return {
      observedAtMs: contribution.occurredAt.getTime(),
      ...(row
        ? {
            updatedAt: `${row.artifact.updatedAt?.toISOString() ?? ""}:${row.updatedAt?.toISOString() ?? ""}`,
          }
        : {}),
      identity: {
        artifactId: contribution.sessionArtifactId,
        name: row?.artifact.name ?? null,
        slug: row?.artifact.slug ?? null,
        navigableRef: row?.artifact.slug ?? contribution.sessionArtifactId,
        ...(row?.externalSessionId
          ? { externalSessionId: row.externalSessionId }
          : {}),
      },
    };
  });
  return { qualifying, contributingSessionIds };
}
