import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github";
import {
  allowsUniqueBranchPrFallback,
  commandDerivedSessionPrRefsFromMetadata,
  sessionPrIdentityKey,
} from "@repo/api/src/types/session-artifact-link";
import { LOC_SOURCE_BRANCH_FALLBACK } from "@repo/api/src/utils/session-loc";
import type { Prisma, withDb } from "@repo/database";
import {
  SESSION_CANDIDATE_CHUNK_SIZE,
  SESSION_CANDIDATE_KEYSET_ORDER_BY,
} from "@/app/agent-sessions/service/session-candidate-stream";
import { branchCandidatePullRequests } from "@/app/branches/branch-canonical-pull-request";
import { chunksOf } from "@/lib/chunks-of";
import {
  SessionPrLinkAudience,
  sessionPrLinkWhere,
} from "@/lib/session-pr-links";
import {
  loadSessionLocBranchIdentities,
  type SessionLocBranchIdentity,
} from "./session-loc-branch-identity";

type DbClient = Parameters<Parameters<typeof withDb>[0]>[0];

export const COHORT_SESSION_SELECT = {
  artifactId: true,
  linesAdded: true,
  linesRemoved: true,
  locSource: true,
  repositoryFullName: true,
  estimatedCost: true,
  inputTokens: true,
  outputTokens: true,
  sessionStartedAt: true,
  artifact: {
    select: {
      sourceLinks: {
        where: sessionPrLinkWhere(SessionPrLinkAudience.Metric),
        select: {
          metadata: true,
          targetId: true,
          target: {
            select: {
              branch: {
                select: {
                  repository: { select: { fullName: true } },
                  currentPullRequestDetail: {
                    select: {
                      number: true,
                      prState: true,
                      mergedAt: true,
                      lastVerifiedAt: true,
                      repositoryFullName: true,
                      repository: { select: { fullName: true } },
                    },
                  },
                },
              },
              pullRequestDetails: {
                select: {
                  number: true,
                  prState: true,
                  mergedAt: true,
                  lastVerifiedAt: true,
                  repositoryFullName: true,
                  repository: { select: { fullName: true } },
                },
              },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.SessionDetailSelect;

export type CohortSessionRow = Prisma.SessionDetailGetPayload<{
  select: typeof COHORT_SESSION_SELECT;
}>;

export type CohortSessionScalars = Omit<CohortSessionRow, "artifact">;

export type PrOutcome = {
  sessionsWithMergedPr: number;
  total: number;
  distinctMergedPrs: Set<string>;
};

function emptyPrOutcome(): PrOutcome {
  return { sessionsWithMergedPr: 0, total: 0, distinctMergedPrs: new Set() };
}

function foldPrOutcome(
  outcome: PrOutcome,
  rows: readonly CohortSessionRow[]
): PrOutcome {
  for (const row of rows) {
    let sessionHasMerged = false;
    for (const link of row.artifact.sourceLinks) {
      for (const identity of cohortPrIdentities(link)) {
        const detail = cohortPrDetail(link, identity);
        if (!detail) {
          continue;
        }
        sessionHasMerged = true;
        outcome.distinctMergedPrs.add(
          identity.prNumber == null
            ? `branch:${link.targetId}`
            : sessionPrIdentityKey(
                identity.repositoryFullName,
                identity.prNumber
              )
        );
      }
    }
    if (sessionHasMerged) {
      outcome.sessionsWithMergedPr += 1;
    }
  }
  outcome.total += rows.length;
  return outcome;
}

type CohortPrLink = CohortSessionRow["artifact"]["sourceLinks"][number];
type CohortPrIdentity = {
  repositoryFullName: string;
  prNumber: number | null;
};

function cohortPrIdentities(link: CohortPrLink): CohortPrIdentity[] {
  const refs = commandDerivedSessionPrRefsFromMetadata(link.metadata);
  if (refs.length > 0) {
    return refs;
  }
  if (!allowsUniqueBranchPrFallback(link.metadata)) {
    return [];
  }
  const candidates = cohortPrCandidates(link);
  const identities = new Map<string, CohortPrIdentity>();
  for (const detail of candidates) {
    const repositoryFullName =
      detail?.repository?.fullName ??
      detail?.repositoryFullName ??
      link.target.branch?.repository?.fullName;
    if (!(detail && repositoryFullName)) {
      continue;
    }
    const identityKey =
      detail.number == null
        ? `branch:${link.targetId}`
        : sessionPrIdentityKey(repositoryFullName, detail.number);
    identities.set(identityKey, {
      repositoryFullName,
      prNumber: detail.number,
    });
  }
  return identities.size === 1 ? [...identities.values()] : [];
}

function cohortPrDetail(link: CohortPrLink, identity: CohortPrIdentity) {
  return (
    cohortPrCandidates(link).find((detail) => {
      const repositoryFullName =
        detail?.repository?.fullName ?? detail?.repositoryFullName;
      return (
        detail?.prState === GitHubPRState.Merged &&
        detail.mergedAt != null &&
        detail.lastVerifiedAt != null &&
        detail.number === identity.prNumber &&
        repositoryFullName != null &&
        normalizeRepoFullName(repositoryFullName) ===
          normalizeRepoFullName(identity.repositoryFullName)
      );
    }) ?? null
  );
}

function cohortPrCandidates(link: CohortPrLink) {
  return branchCandidatePullRequests(
    link.target.branch,
    link.target.pullRequestDetails
  );
}

export type CohortWalk = {
  scalars: CohortSessionScalars[];
  prOutcome: PrOutcome;
  fallbackSessionIds: string[];
};

export async function walkCohort(
  db: DbClient,
  organizationId: string,
  cohortSessionIds: readonly string[]
): Promise<CohortWalk> {
  const scalars: CohortSessionScalars[] = [];
  const prOutcome = emptyPrOutcome();
  const fallbackSessionIds: string[] = [];
  const orderedIds = [...cohortSessionIds].sort();
  for (const idChunk of chunksOf(orderedIds, SESSION_CANDIDATE_CHUNK_SIZE)) {
    const rows = await db.sessionDetail.findMany({
      where: { artifactId: { in: idChunk }, artifact: { organizationId } },
      select: COHORT_SESSION_SELECT,
      orderBy: SESSION_CANDIDATE_KEYSET_ORDER_BY,
    });
    foldPrOutcome(prOutcome, rows);
    for (const { artifact: _links, ...rowScalars } of rows) {
      scalars.push(rowScalars);
      if (rowScalars.locSource === LOC_SOURCE_BRANCH_FALLBACK) {
        fallbackSessionIds.push(rowScalars.artifactId);
      }
    }
  }
  return { scalars, prOutcome, fallbackSessionIds };
}

export function prOutcomeOf(rows: readonly CohortSessionRow[]): PrOutcome {
  return foldPrOutcome(emptyPrOutcome(), rows);
}

export async function loadCohortFallbackBranchIdentities(
  db: DbClient,
  organizationId: string,
  fallbackSessionIds: readonly string[]
): Promise<Map<string, SessionLocBranchIdentity>> {
  const merged = new Map<string, SessionLocBranchIdentity>();
  for (const idChunk of chunksOf(
    fallbackSessionIds,
    SESSION_CANDIDATE_CHUNK_SIZE
  )) {
    const identities = await loadSessionLocBranchIdentities(
      db,
      organizationId,
      idChunk
    );
    for (const [sessionId, identity] of identities) {
      merged.set(sessionId, identity);
    }
  }
  return merged;
}
