import { RELATED_SESSION_ELIGIBLE_KINDS } from "@repo/api/src/types/provenance-relationship";
import {
  RELATED_SESSIONS_DISPLAY_CAP,
  type RelatedSessionSummary,
  type RelatedSessionsResult,
} from "@repo/api/src/types/related-session";
import type { Prisma } from "@repo/database";
import { withDb } from "@repo/database";
import { isAttributionEvidenceEnabledForOrganization } from "@/lib/attribution-evidence-policy-feature";
import {
  readEvidenceProvenanceContributions,
  readLatestEvidenceProvenanceContributionsForTargets,
  strongestContributionsBySession,
} from "./evidence-provenance";
import {
  expandToLogicalSessionCopyIds,
  foldRowsToLogicalSessions,
} from "./logical-session-fold";
import {
  readLatestRelatedSessionContributionsForTargets,
  readSessionProvenanceEvidence,
  type SessionProvenanceContribution,
  selectLatestEligibleContributions,
  type TargetedSessionProvenanceContribution,
} from "./provenance-eligibility";
import { projectDisplayedSessionStatus } from "./session-status-projection";

export async function listRelatedSessions(
  organizationId: string,
  artifactId: string,
  limit: number = RELATED_SESSIONS_DISPLAY_CAP
): Promise<RelatedSessionsResult> {
  const evidence = (await isAttributionEvidenceEnabledForOrganization(
    organizationId
  ))
    ? strongestContributionsBySession(
        await foldRowsToLogicalSessions(
          organizationId,
          await readEvidenceProvenanceContributions({
            organizationId,
            artifactIds: [artifactId],
            kinds: RELATED_SESSION_ELIGIBLE_KINDS,
          })
        ),
        RELATED_SESSION_ELIGIBLE_KINDS
      )
    : await foldRowsToLogicalSessions(
        organizationId,
        await readSessionProvenanceEvidence({
          organizationId,
          artifactId,
          kinds: RELATED_SESSION_ELIGIBLE_KINDS,
        })
      );
  const contributions = selectLatestEligibleContributions(
    evidence,
    RELATED_SESSION_ELIGIBLE_KINDS
  );
  const rowLimit = Math.max(1, limit);
  const shown = contributions.slice(0, rowLimit);
  const sessions = await listRelatedSessionProjectionsByArtifactIds(
    organizationId,
    shown.map((contribution) => contribution.sessionArtifactId)
  );
  const sessionById = new Map(
    sessions.map((session) => [session.artifactId, session])
  );
  return buildRelatedSessionsResult(contributions.length, shown, sessionById);
}

export async function listRelatedSessionsForArtifacts(
  organizationId: string,
  artifactIds: readonly string[],
  limit: number = RELATED_SESSIONS_DISPLAY_CAP,
  options?: RelatedSessionFilter
): Promise<Record<string, RelatedSessionsResult>> {
  const ids = [...new Set(artifactIds)];
  const results = Object.create(null) as Record<string, RelatedSessionsResult>;
  if (ids.length === 0) {
    return results;
  }

  const rowLimit = Math.max(1, limit);
  const filter = {
    ...(options?.sessionArtifactIds === undefined
      ? {}
      : {
          sessionArtifactIds: await expandToLogicalSessionCopyIds(
            organizationId,
            options.sessionArtifactIds
          ),
        }),
    ...(options?.sessionSearch === undefined
      ? {}
      : { sessionSearch: options.sessionSearch }),
  };
  const page = (await isAttributionEvidenceEnabledForOrganization(
    organizationId
  ))
    ? await readLatestEvidenceProvenanceContributionsForTargets({
        organizationId,
        artifactIds: ids,
        kinds: RELATED_SESSION_ELIGIBLE_KINDS,
        limit: rowLimit,
        ...filter,
      })
    : await readLatestRelatedSessionContributionsForTargets({
        organizationId,
        artifactIds: ids,
        limit: rowLimit,
        ...filter,
      });
  const contributionsByArtifact = groupContributionsByArtifact(
    page.contributions
  );
  const sessionIds: string[] = [];
  for (const artifactId of ids) {
    for (const contribution of contributionsByArtifact.get(artifactId) ?? []) {
      sessionIds.push(contribution.sessionArtifactId);
    }
  }

  const sessions = await listRelatedSessionProjectionsByArtifactIds(
    organizationId,
    sessionIds
  );
  const sessionById = new Map(
    sessions.map((session) => [session.artifactId, session])
  );

  for (const artifactId of ids) {
    const shown = contributionsByArtifact.get(artifactId) ?? [];
    results[artifactId] = buildRelatedSessionsResult(
      page.totalByTarget.get(artifactId) ?? 0,
      shown,
      sessionById
    );
  }

  return results;
}

const relatedSessionSummarySelect = {
  artifactId: true,
  nameOverride: true,
  awaitingInputSince: true,
  sessionEndedAt: true,
  lastActivityAt: true,
  mergedLastActivityAt: true,
  sessionStartedAt: true,
  endsWithError: true,
  artifact: {
    select: {
      slug: true,
      name: true,
      status: true,
      assignee: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          avatarUrl: true,
        },
      },
    },
  },
} satisfies Prisma.SessionDetailSelect;

type RelatedSessionProjection = Prisma.SessionDetailGetPayload<{
  select: typeof relatedSessionSummarySelect;
}>;

function buildRelatedSessionsResult(
  total: number,
  shown: readonly SessionProvenanceContribution[],
  sessionById: ReadonlyMap<string, RelatedSessionProjection>
): RelatedSessionsResult {
  const items: RelatedSessionSummary[] = [];
  let dropped = 0;

  for (const contribution of shown) {
    const session = sessionById.get(contribution.sessionArtifactId);
    if (session === undefined) {
      dropped++;
      continue;
    }
    items.push({
      sessionArtifactId: session.artifactId,
      slug: session.artifact.slug,
      name: session.nameOverride ?? session.artifact.name,
      status: projectDisplayedSessionStatus({
        status: session.artifact.status,
        awaitingInputSince: session.awaitingInputSince,
        sessionEndedAt: session.sessionEndedAt,
        lastActivityAt: session.mergedLastActivityAt ?? session.lastActivityAt,
        sessionStartedAt: session.sessionStartedAt,
        endsWithError: session.endsWithError,
      }),
      owner: session.artifact.assignee
        ? {
            id: session.artifact.assignee.id,
            firstName: session.artifact.assignee.firstName,
            lastName: session.artifact.assignee.lastName,
            avatarUrl: session.artifact.assignee.avatarUrl,
          }
        : null,
      kind: contribution.kind,
      contributedAt: contribution.occurredAt.toISOString(),
    });
  }

  return { items, total: total - dropped };
}

async function listRelatedSessionProjectionsByArtifactIds(
  organizationId: string,
  artifactIds: readonly string[]
): Promise<RelatedSessionProjection[]> {
  const ids = [...new Set(artifactIds)];
  if (ids.length === 0) {
    return [];
  }

  return await withDb((db) =>
    db.sessionDetail.findMany({
      where: {
        artifactId: { in: ids },
        artifact: { is: { organizationId } },
      },
      select: relatedSessionSummarySelect,
    })
  );
}

function groupContributionsByArtifact(
  contributions: readonly TargetedSessionProvenanceContribution[]
): Map<string, TargetedSessionProvenanceContribution[]> {
  const grouped = new Map<string, TargetedSessionProvenanceContribution[]>();
  for (const contribution of contributions) {
    const held = grouped.get(contribution.targetId);
    if (held === undefined) {
      grouped.set(contribution.targetId, [contribution]);
      continue;
    }
    held.push(contribution);
  }
  return grouped;
}

export type RelatedSessionFilter = {
  sessionArtifactIds?: readonly string[];
  sessionSearch?: string;
};
