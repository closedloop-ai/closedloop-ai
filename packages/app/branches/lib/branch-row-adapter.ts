import {
  BranchParticipationKind,
  BranchStatus,
  BranchTagAvailability,
  classifyBranchProvenance,
  type BranchRow as WireBranchRow,
} from "@repo/api/src/types/branch";
import {
  type BranchPerson,
  branchPersonKey,
} from "@repo/api/src/types/branch-identity";
import { BranchMetricAvailability } from "@repo/api/src/types/branch-metrics";
import {
  type BranchMembershipSession,
  isSupportedBranchProjectionVersion,
} from "@repo/api/src/types/branch-projection";
import {
  PROVENANCE_RELATIONSHIP_KIND_LABELS,
  ProvenanceRelationshipKind,
} from "@repo/api/src/types/provenance-relationship";
import {
  isRecognizedSessionStatus,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import { formatRelativeTime } from "@repo/app/shared/lib/date-utils";
import { hasPullRequest } from "@repo/lib/branches/branch-list-page";
import { branchSessionCount } from "@repo/lib/branches/branch-session-count";
import {
  type BranchRowSession,
  BranchRowStatus,
  RENDER_MISSING,
  RENDER_UNATTRIBUTED,
  type BranchRow as RenderBranchRow,
} from "./branch-row";

const STATUS_MAP: Record<BranchStatus, BranchRowStatus> = {
  [BranchStatus.Open]: BranchRowStatus.Open,
  [BranchStatus.Review]: BranchRowStatus.Review,
  [BranchStatus.Merged]: BranchRowStatus.Merged,
  [BranchStatus.Draft]: BranchRowStatus.Draft,
  [BranchStatus.Blocked]: BranchRowStatus.Blocked,
  [BranchStatus.Closed]: BranchRowStatus.Closed,
};

const FALLBACK_STATUS = BranchRowStatus.Draft;

export function toRenderStatus(status: BranchStatus): BranchRowStatus {
  return STATUS_MAP[status] ?? FALLBACK_STATUS;
}

export function adaptBranchRow(
  row: WireBranchRow,
  options?: { now?: number; preferCanonicalLastActive?: boolean }
): RenderBranchRow {
  const projection = isSupportedBranchProjectionVersion(row.canonicalProjection)
    ? row.canonicalProjection
    : undefined;
  const ownerIdentity = projection?.common.people.owner ?? row.ownerIdentity;
  const ownerPerson = ownerIdentity?.person;
  const owner =
    personDisplayName(ownerPerson) ?? row.owner ?? RENDER_UNATTRIBUTED;
  const ownerKey = ownerPerson ? branchPersonKey(ownerPerson) : owner;
  const collaborators =
    (projection?.common.people.collaborators ?? row.collaborators)?.people.map(
      (person) => ({
        key: branchPersonKey(person),
        name: personDisplayName(person) ?? person.login ?? person.id,
        ...(person.avatarUrl ? { avatarUrl: person.avatarUrl } : {}),
        ...(person.profileUrl ? { profileUrl: person.profileUrl } : {}),
      })
    ) ?? [];
  const repo =
    projection?.common.identity.repositoryFullName ??
    row.repoFullName ??
    RENDER_MISSING;
  const lastActive =
    projection?.common.lastActiveAt ?? row.canonicalLastActiveAt;
  const now = options?.now ?? Date.now();
  const canonicalLastActivityAt = metricTimestamp(lastActive, now);
  const legacyLastActivityAt = validTimestamp(row.lastActivityAt, now);
  const lastActivityAt = resolveLastActivityAt({
    canonicalLastActivityAt,
    hasCanonicalLastActive: lastActive !== undefined,
    legacyLastActivityAt,
    preferCanonicalLastActive: options?.preferCanonicalLastActive === true,
  });
  const tags = projection?.common.tags.items ?? row.tags ?? [];
  const tagAvailability =
    projection?.common.tags.availability ??
    row.tagAvailability ??
    BranchTagAvailability.Unavailable;
  const dataState = projection?.list?.dataState ?? row.dataState;
  return {
    id: row.id,
    branchName: row.branchName,
    ...optionalDataState(dataState),
    baseBranch: row.baseBranch || RENDER_MISSING,
    repo,
    owner,
    ownerKey,
    ...optionalOwnerAvatar(ownerPerson),
    collaborators,
    tags: [...tags],
    tagAvailability,
    tagPermissions: projection?.common.tags.permissions ?? row.tagPermissions,
    artifactId: projection?.common.identity.artifactId ?? row.artifactId,
    ...optionalProject(row, projection),
    ...optionalCustomFields(row.customFields),
    ...optionalPriority(row.priority),
    status: toRenderStatus(row.status),
    rawStatus: row.status,
    prNumber: row.prNumber,
    prTitle: row.prTitle,
    prUrl: row.prUrl,
    hasPullRequest: hasPullRequest(row, projection),
    prRepo: row.prNumber === null ? null : repo,
    prState: row.prState,
    checksPassed: row.checksPassed,
    checksTotal: row.checksTotal,
    checksStatus: row.checksStatus,
    behind: row.behind,
    ahead: row.ahead,
    additions: row.additions,
    deletions: row.deletions,
    sessionCount: branchSessionCount(row, projection),
    ...optionalRowSessions(projection?.common.membership.sessions),
    commentCount: null,
    provenance: classifyBranchProvenance(row.branchName),
    lastActivityLabel: lastActivityAt
      ? formatLastActivityLabel(lastActivityAt, options)
      : RENDER_MISSING,
    lastActivityAt,
    canonicalIdentity:
      projection?.common.identity.artifactId ?? row.artifactId ?? row.id,
  };
}

export function adaptBranchRows(
  rows: WireBranchRow[],
  options?: { now?: number; preferCanonicalLastActive?: boolean }
): RenderBranchRow[] {
  return rows.map((row) => adaptBranchRow(row, options));
}

function formatLastActivityLabel(
  iso: string,
  options?: { now?: number }
): string {
  const instant = Date.parse(iso);
  if (Number.isNaN(instant)) {
    return RENDER_MISSING;
  }
  return formatRelativeTime(new Date(instant), { now: options?.now });
}

function personDisplayName(
  person: { displayName?: string; login?: string } | null | undefined
): string | null {
  return person?.displayName ?? person?.login ?? null;
}

function metricTimestamp(
  result: WireBranchRow["canonicalLastActiveAt"],
  now: number
): string | undefined {
  if (
    result?.state !== BranchMetricAvailability.Complete &&
    result?.state !== BranchMetricAvailability.Partial
  ) {
    return;
  }
  return validTimestamp(result.value, now);
}

function validTimestamp(
  value: string | undefined,
  now: number
): string | undefined {
  if (!value) {
    return;
  }
  const instant = Date.parse(value);
  return !Number.isNaN(instant) && instant <= now ? value : undefined;
}

function resolveLastActivityAt({
  canonicalLastActivityAt,
  hasCanonicalLastActive,
  legacyLastActivityAt,
  preferCanonicalLastActive,
}: {
  canonicalLastActivityAt: string | undefined;
  hasCanonicalLastActive: boolean;
  legacyLastActivityAt: string | undefined;
  preferCanonicalLastActive: boolean;
}): string | undefined {
  if (preferCanonicalLastActive && hasCanonicalLastActive) {
    return canonicalLastActivityAt;
  }
  return legacyLastActivityAt ?? canonicalLastActivityAt;
}

function optionalPriority(
  priority: WireBranchRow["priority"]
): Pick<RenderBranchRow, "priority"> {
  return priority === undefined ? {} : { priority };
}

function optionalProject(
  row: WireBranchRow,
  projection: NonNullable<WireBranchRow["canonicalProjection"]> | undefined
): Pick<RenderBranchRow, "projectId" | "projectName"> {
  const projectId = projection
    ? projection.common.identity.projectId
    : row.projectId;
  const projectName = projection
    ? projection.common.identity.projectName
    : row.projectName;
  return {
    ...(projectId === undefined ? {} : { projectId }),
    ...(projectName === undefined ? {} : { projectName }),
  };
}

function optionalDataState(
  dataState: WireBranchRow["dataState"]
): Pick<RenderBranchRow, "dataState"> {
  if (dataState !== undefined) {
    return { dataState };
  }
  return {};
}

const BRANCH_SESSION_CONTRIBUTION_LABEL =
  PROVENANCE_RELATIONSHIP_KIND_LABELS[ProvenanceRelationshipKind.Contribution];
const EMAIL_LIKE_OWNER_NAME = /^[^@\s]+@[^@\s]+$/u;

function optionalRowSessions(
  sessions: readonly BranchMembershipSession[] | undefined
): { sessions: BranchRowSession[] } | Record<string, never> {
  if (!sessions) {
    return {};
  }
  const adapted = sessions.flatMap(
    (session) => toBranchRowSession(session) ?? []
  );
  return adapted.length > 0 ? { sessions: adapted } : {};
}

function toBranchRowSession(
  session: BranchMembershipSession
): BranchRowSession | null {
  const id = nonBlankString(session.artifactId);
  const occurredAt = validIsoInstant(session.lastInteractionAt);
  if (
    !(id && session.displayedStatus && occurredAt) ||
    session.participation !== BranchParticipationKind.Wrote
  ) {
    return null;
  }
  const slug =
    nonBlankString(session.slug) ?? nonBlankString(session.name) ?? id;
  const navigableRef =
    nonBlankString(session.navigableRef) ?? nonBlankString(session.slug) ?? id;
  const ownerName = safeOwnerName(session.ownerName);
  const ownerUnavailable =
    session.ownerUnavailable === true ||
    (session.ownerName != null && ownerName === null);
  const status = isRecognizedSessionStatus(session.displayedStatus)
    ? session.displayedStatus
    : SESSION_STATUS.ACTIVE;
  return {
    id,
    slug,
    navigableRef,
    ownerName,
    ...(ownerUnavailable ? { ownerUnavailable: true } : {}),
    ...(session.ownerAvatarUrl
      ? { ownerAvatarUrl: session.ownerAvatarUrl }
      : {}),
    ...(session.rawStatus === undefined
      ? {}
      : { rawStatus: session.rawStatus }),
    status,
    relationshipLabel: BRANCH_SESSION_CONTRIBUTION_LABEL,
    occurredAt,
  };
}

function nonBlankString(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function validIsoInstant(value: string | undefined): string | null {
  const trimmed = nonBlankString(value);
  return trimmed && Number.isFinite(Date.parse(trimmed)) ? trimmed : null;
}

function safeOwnerName(value: string | null | undefined): string | null {
  const name = nonBlankString(value);
  return name && !EMAIL_LIKE_OWNER_NAME.test(name) ? name : null;
}

function optionalOwnerAvatar(person: BranchPerson | null | undefined): {
  ownerAvatarUrl?: string;
} {
  if (person?.avatarUrl) {
    return { ownerAvatarUrl: person.avatarUrl };
  }
  return {};
}

function optionalCustomFields(
  customFields: WireBranchRow["customFields"]
): Pick<RenderBranchRow, "customFields"> {
  return customFields === undefined ? {} : { customFields };
}
