import { LinkType } from "@repo/api/src/types/artifact";
import { BranchParticipationKind } from "@repo/api/src/types/branch";
import { ArtifactType, type PrismaClient } from "@repo/database";
import { log } from "@repo/observability/log";
import {
  SESSION_USAGE_BRANCH_ID_CHUNK_SIZE,
  sessionBranchParticipationWhere,
  sessionBranchUsageLinkKindWhere,
} from "./branch-read-service/session-usage-link-read";
import { branchParticipationForLink } from "./branch-read-service/session-usage-window";

type SessionBranchDivisorClient = Pick<
  PrismaClient,
  "artifactLink" | "branchDetail" | "sessionDetail"
>;

export async function getSessionBranchCounts(
  db: SessionBranchDivisorClient,
  organizationId: string,
  sessionIds: string[],
  eligibleBranchIds?: readonly string[]
): Promise<Map<string, number>> {
  if (eligibleBranchIds?.length === 0) {
    return new Map();
  }
  const eligibleBranchIdSet = eligibleBranchIds
    ? new Set(eligibleBranchIds)
    : null;
  const branchesBySession = new Map<string, Set<string>>();
  for (
    let start = 0;
    start < sessionIds.length;
    start += SESSION_USAGE_BRANCH_ID_CHUNK_SIZE
  ) {
    const idChunk = sessionIds.slice(
      start,
      start + SESSION_USAGE_BRANCH_ID_CHUNK_SIZE
    );
    const requested = new Set(idChunk);
    const copies = await db.sessionDetail.findMany({
      where: { organizationId, canonicalCopyId: { in: idChunk } },
      select: { artifactId: true },
    });
    const links = await db.artifactLink.findMany({
      where: {
        organizationId,
        linkType: LinkType.RelatesTo,
        sourceId: {
          in: [...idChunk, ...copies.map((copy) => copy.artifactId)],
        },
        AND: [
          { OR: sessionBranchUsageLinkKindWhere() },
          { OR: sessionBranchParticipationWhere() },
        ],
      },
      select: {
        sourceId: true,
        targetId: true,
        branchParticipation: true,
        metadata: true,
      },
    });
    const candidates = links.filter(
      (link) =>
        (!eligibleBranchIdSet || eligibleBranchIdSet.has(link.targetId)) &&
        branchParticipationForLink(link) !== BranchParticipationKind.Reviewed
    );
    if (candidates.length === 0) {
      continue;
    }
    const [canonicalCopyIdBySource, branchIds] = await Promise.all([
      readSessionSources(
        db,
        organizationId,
        candidates.map((link) => link.sourceId)
      ),
      readBranchTargets(
        db,
        organizationId,
        candidates.map((link) => link.targetId)
      ),
    ]);
    for (const link of candidates) {
      if (
        !(
          canonicalCopyIdBySource.has(link.sourceId) &&
          branchIds.has(link.targetId)
        )
      ) {
        continue;
      }
      const canonicalId = canonicalCopyIdBySource.get(link.sourceId);
      const sessionId =
        canonicalId && requested.has(canonicalId) ? canonicalId : link.sourceId;
      let branches = branchesBySession.get(sessionId);
      if (!branches) {
        branches = new Set<string>();
        branchesBySession.set(sessionId, branches);
      }
      branches.add(link.targetId);
    }
  }
  const counts = new Map<string, number>();
  for (const [sessionId, branches] of branchesBySession) {
    counts.set(sessionId, branches.size);
  }
  return counts;
}

export function warnOnDivisorBelowInSetCount(
  branchCounts: ReadonlyMap<string, number>,
  usageByBranch: ReadonlyMap<string, { sessionIds: readonly string[] }>,
  context: { organizationId: string }
): void {
  const inSetCounts = new Map<string, number>();
  for (const usage of usageByBranch.values()) {
    for (const sessionId of new Set(usage.sessionIds)) {
      inSetCounts.set(sessionId, (inSetCounts.get(sessionId) ?? 0) + 1);
    }
  }
  const drifted: string[] = [];
  for (const [sessionId, inSetCount] of inSetCounts) {
    const globalCount = branchCounts.get(sessionId);
    if (globalCount !== undefined && globalCount < inSetCount) {
      drifted.push(sessionId);
    }
  }
  if (drifted.length === 0) {
    return;
  }
  log.warn("[branch-divisor] global branch count below in-set count", {
    organizationId: context.organizationId,
    driftedSessionCount: drifted.length,
    sampleSessionIds: drifted.slice(0, DRIFT_LOG_SAMPLE_SIZE),
  });
}

const DRIFT_LOG_SAMPLE_SIZE = 10;

async function readSessionSources(
  db: SessionBranchDivisorClient,
  organizationId: string,
  sourceIds: readonly string[]
): Promise<Map<string, string | null>> {
  const sessions = await db.sessionDetail.findMany({
    where: { artifactId: { in: [...new Set(sourceIds)] } },
    select: {
      artifactId: true,
      canonicalCopyId: true,
      artifact: { select: { organizationId: true, type: true } },
    },
  });
  return new Map(
    sessions
      .filter(({ artifact }) =>
        isOrganizationArtifact(artifact, organizationId, ArtifactType.SESSION)
      )
      .map((session) => [session.artifactId, session.canonicalCopyId])
  );
}

async function readBranchTargets(
  db: SessionBranchDivisorClient,
  organizationId: string,
  linkTargetIds: readonly string[]
): Promise<Set<string>> {
  const targetIds = [...new Set(linkTargetIds)];
  const branchIds = new Set<string>();
  for (
    let start = 0;
    start < targetIds.length;
    start += SESSION_USAGE_BRANCH_ID_CHUNK_SIZE
  ) {
    const branches = await db.branchDetail.findMany({
      where: {
        artifactId: {
          in: targetIds.slice(
            start,
            start + SESSION_USAGE_BRANCH_ID_CHUNK_SIZE
          ),
        },
      },
      select: {
        artifactId: true,
        artifact: { select: { organizationId: true, type: true } },
      },
    });
    for (const branch of branches) {
      if (
        isOrganizationArtifact(
          branch.artifact,
          organizationId,
          ArtifactType.BRANCH
        )
      ) {
        branchIds.add(branch.artifactId);
      }
    }
  }
  return branchIds;
}

function isOrganizationArtifact(
  artifact: { organizationId: string; type: ArtifactType },
  organizationId: string,
  type: ArtifactType
): boolean {
  return artifact.organizationId === organizationId && artifact.type === type;
}
