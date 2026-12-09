import {
  ARTIFACT_SESSIONS_TAB_ELIGIBLE_KINDS,
  ProvenanceRelationshipKind,
  RELATED_SESSION_ELIGIBLE_KINDS,
} from "@repo/api/src/types/provenance-relationship";
import { withDb } from "@repo/database";
import { foldRowsToLogicalSessions } from "@/app/agent-sessions/service/logical-session-fold";
import {
  type SessionProvenanceContribution,
  selectLatestEligibleContributions,
  sessionProvenanceLinkWhere,
} from "@/app/agent-sessions/service/provenance-eligibility";
import { sessionDocumentLinkWhere } from "@/app/agent-sessions/service/session-document-link-where";

export type DocumentSessionPopulation = {
  contributions: SessionProvenanceContribution[];
  contributingSessionIds: string[];
};

export async function readDocumentSessionPopulation(input: {
  organizationId: string;
  documentId: string;
  eligible: readonly SessionProvenanceContribution[];
}): Promise<DocumentSessionPopulation> {
  const { organizationId, documentId } = input;
  const folded = await foldRowsToLogicalSessions(
    organizationId,
    await readSessionDocumentLinks(organizationId, documentId)
  );
  return groupDocumentSessions([...input.eligible, ...folded]);
}

export function groupDocumentSessions(
  rows: readonly SessionProvenanceContribution[]
): DocumentSessionPopulation {
  const contributing = selectLatestEligibleContributions(
    rows,
    RELATED_SESSION_ELIGIBLE_KINDS
  );
  const contributingSessionIds = contributing.map(
    (row) => row.sessionArtifactId
  );
  const contributingIds = new Set(contributingSessionIds);
  const related = rows.filter(
    (row) => !contributingIds.has(row.sessionArtifactId)
  );
  return {
    contributions: selectLatestEligibleContributions(
      [
        ...contributing,
        ...selectLatestEligibleContributions(
          related,
          ARTIFACT_SESSIONS_TAB_ELIGIBLE_KINDS
        ),
      ],
      ARTIFACT_SESSIONS_TAB_ELIGIBLE_KINDS
    ),
    contributingSessionIds,
  };
}

async function readSessionDocumentLinks(
  organizationId: string,
  documentId: string
): Promise<SessionProvenanceContribution[]> {
  const links = await withDb((db) =>
    db.artifactLink.findMany({
      where: {
        AND: [
          sessionProvenanceLinkWhere(organizationId, documentId, [
            ProvenanceRelationshipKind.Reference,
          ]),
          sessionDocumentLinkWhere(),
        ],
      },
      select: { sourceId: true, lastContributedAt: true, createdAt: true },
    })
  );
  return links.map((link) => ({
    sessionArtifactId: link.sourceId,
    kind: ProvenanceRelationshipKind.Reference,
    occurredAt: link.lastContributedAt ?? link.createdAt,
  }));
}
