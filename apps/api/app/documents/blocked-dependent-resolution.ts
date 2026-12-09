import { isIssueLifecycleSubtype } from "@closedloop-ai/loops-api/document";
import { LinkType } from "@repo/api/src/types/artifact";
import {
  IssueStatus,
  isTerminalStatusForSubtype,
  statusOptionsForSubtype,
  TERMINAL_DOCUMENT_STATUSES,
  TERMINAL_ISSUE_STATUSES,
} from "@repo/api/src/types/document";
import { ArtifactSubtype, type Prisma } from "@repo/database";

export const UNBLOCKED_STATUS = IssueStatus.Todo;

export const BLOCKED_STATUS = IssueStatus.Blocked;

export type InboundBlockerRow = {
  targetId: string;
  source: { subtype: string | null; status: string } | null;
};

export type BlockedCandidateRow = {
  id: string;
  subtype: string | null;
};

export function acceptsUnblockDestination(
  subtype: string | null | undefined
): boolean {
  return statusOptionsForSubtype(subtype).includes(UNBLOCKED_STATUS);
}

export function selectUnblockableIds(params: {
  candidates: readonly BlockedCandidateRow[];
  inboundBlockers: readonly InboundBlockerRow[];
}): string[] {
  const stillBlocked = new Set<string>();
  const hasAnyBlocker = new Set<string>();
  for (const edge of params.inboundBlockers) {
    hasAnyBlocker.add(edge.targetId);
    if (
      edge.source === null ||
      !isTerminalStatusForSubtype(edge.source.subtype, edge.source.status)
    ) {
      stillBlocked.add(edge.targetId);
    }
  }

  return params.candidates
    .filter(
      (candidate) =>
        acceptsUnblockDestination(candidate.subtype) &&
        hasAnyBlocker.has(candidate.id) &&
        !stillBlocked.has(candidate.id)
    )
    .map((candidate) => candidate.id);
}

const ISSUE_LIFECYCLE_SUBTYPES: ArtifactSubtype[] = Object.values(
  ArtifactSubtype
).filter((subtype) => isIssueLifecycleSubtype(subtype));

export function liveBlockerEdgeFilter(
  organizationId: string
): Prisma.ArtifactLinkWhereInput {
  const terminalIssueStatuses = [...TERMINAL_ISSUE_STATUSES];
  const terminalDocumentStatuses = [...TERMINAL_DOCUMENT_STATUSES];

  return {
    linkType: LinkType.Blocks,
    source: {
      OR: [
        { organizationId: { not: organizationId } },
        {
          subtype: { in: ISSUE_LIFECYCLE_SUBTYPES },
          status: { notIn: terminalIssueStatuses },
        },
        {
          subtype: { notIn: ISSUE_LIFECYCLE_SUBTYPES },
          status: { notIn: terminalDocumentStatuses },
        },
        { subtype: null, status: { notIn: terminalDocumentStatuses } },
      ],
    },
  };
}
