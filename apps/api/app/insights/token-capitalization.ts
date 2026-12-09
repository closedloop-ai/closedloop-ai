import type { InsightsPeriod } from "@closedloop-ai/loops-api/insights";
import type {
  TokenCapitalizationArtifact,
  TokenCapitalizationProject,
  TokenCapitalizationReportResponse,
  TokenCapitalizationSessionArtifact,
  TokenCapitalizationUsageRow,
} from "@repo/api/src/types/token-capitalization";
import {
  createDbAcquisitionBudget,
  withDbAcquisitionBudget,
} from "@repo/database/acquisition-budget";
import { createDbFanoutLimiter } from "@/lib/db-fanout";
import { toNumber } from "@/lib/prisma-number";
import { displayUserName } from "@/lib/user-display-name";
import { resolvePeriodRange } from "./service/period";
import { type InsightsScopeContext, sessionScopeSql } from "./service/scope";
import {
  type ArtifactRow,
  fetchActors,
  fetchArtifacts,
  fetchProjects,
  fetchSessionShares,
  fetchUsageGroups,
  type ProjectRow,
  type ShareRow,
  type UsageGroupRow,
} from "./token-capitalization-queries";

export async function fetchTokenCapitalization(
  ctx: InsightsScopeContext,
  period: InsightsPeriod,
  now: Date = new Date()
): Promise<TokenCapitalizationReportResponse> {
  const range = resolvePeriodRange(period, now);
  const start = range.start;
  const end = new Date(range.end.getTime() + 1);
  const groups = await fetchUsageGroups(sessionScopeSql(ctx), start, end);

  const sessionIds = uniqueValues(groups.map((group) => group.sessionId));
  const projectIds = uniqueValues(groups.map((group) => group.projectId));
  const actorIds = uniqueValues(groups.map((group) => group.actorId));

  const limiter = createDbFanoutLimiter();
  const { projects, actors, shares, artifacts } = await withDbAcquisitionBudget(
    async () => {
      const [projectRows, actorRows, shareRows] = await Promise.all([
        fetchProjects(ctx.organizationId, projectIds, limiter),
        fetchActors(ctx.organizationId, actorIds, limiter),
        fetchSessionShares(ctx.organizationId, sessionIds, start, end, limiter),
      ]);
      const artifactRows = await fetchArtifacts(
        ctx.organizationId,
        uniqueValues(shareRows.map((share) => share.artifactId)),
        limiter
      );
      return {
        projects: projectRows,
        actors: actorRows,
        shares: shareRows,
        artifacts: artifactRows,
      };
    },
    createDbAcquisitionBudget()
  );
  const actorNames = new Map(
    actors.map((actor) => [actor.id, displayUserName(actor)])
  );

  return {
    windowStart: start.toISOString(),
    windowEnd: end.toISOString(),
    asOf: now.toISOString(),
    usage: groups.map((group) => toUsageRow(group, actorNames)),
    projects: projects.map(toProject),
    artifacts: artifacts.map(toArtifact),
    sessionArtifacts: shares.map(toSessionArtifact),
  };
}

function toUsageRow(
  group: UsageGroupRow,
  actorNames: ReadonlyMap<string, string>
): TokenCapitalizationUsageRow {
  return {
    id: [
      group.sessionId,
      group.model,
      group.phase ?? "",
      group.day,
      group.priced ? "priced" : "unpriced",
    ].join("|"),
    sessionId: group.sessionId,
    sessionName: group.sessionName,
    actorId: group.actorId,
    actorName: group.actorId ? (actorNames.get(group.actorId) ?? null) : null,
    repositoryFullName: group.repositoryFullName,
    harness: group.harness,
    model: group.model,
    phase: group.phase,
    projectId: group.projectId,
    firstEventAt: group.firstEventAt.toISOString(),
    lastEventAt: group.lastEventAt.toISOString(),
    eventCount: toNumber(group.eventCount),
    inputTokens: toNumber(group.inputTokens),
    outputTokens: toNumber(group.outputTokens),
    cacheReadTokens: toNumber(group.cacheReadTokens),
    cacheWriteTokens: toNumber(group.cacheWriteTokens),
    estimatedCostUsd:
      group.priced && group.estimatedCost !== null
        ? toNumber(group.estimatedCost)
        : null,
  };
}

function toProject(project: ProjectRow): TokenCapitalizationProject {
  return {
    id: project.id,
    name: project.name,
    teamName: project.teamNames.length === 1 ? project.teamNames[0] : null,
  };
}

function toArtifact(artifact: ArtifactRow): TokenCapitalizationArtifact {
  return {
    id: artifact.id,
    kind: artifact.subtype ?? artifact.type,
    slug: artifact.slug,
    title: artifact.name,
  };
}

function toSessionArtifact(
  share: ShareRow
): TokenCapitalizationSessionArtifact {
  return {
    sessionId: share.sessionId,
    artifactId: share.artifactId,
    provenTokens: toNumber(share.provenTokens),
    estimatedTokens: toNumber(share.estimatedTokens),
    lastAllocatedAt: share.lastAllocatedAt.toISOString(),
  };
}

function uniqueValues(values: readonly (string | null)[]): string[] {
  return [
    ...new Set(values.filter((value): value is string => value !== null)),
  ];
}
