import type { ArtifactParentSummary } from "@repo/api/src/types/artifact-parent";
import {
  type BranchCommit,
  BranchDataState,
  type BranchLinkedArtifact,
  BranchLinkedArtifactCollectionProvenance,
  BranchLinkedArtifactCollectionState,
  BranchLinkedArtifactEvidenceKind,
  type BranchPageDetail,
  BranchParticipationKind,
  type BranchRow,
  BranchTagAvailability,
  type BranchTagPermissions,
} from "@repo/api/src/types/branch";
import {
  type BranchMembershipSession,
  BranchProjectionEvidenceDelivery,
  BranchProjectionVersion,
  type CanonicalBranchProjectionCommonV1,
  type CanonicalBranchProjectionListV1,
} from "@repo/api/src/types/branch-projection";
import { getRoutePrefixForType } from "@repo/api/src/types/document";
import { ReadSource } from "@repo/api/src/types/read-source";
import {
  isRecognizedSessionStatus,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import { expandSlugAliases } from "@repo/api/src/types/slug-prefix";
import { firstActivityTFromSessions } from "@repo/lib/branches/branch-lead-time-activity";
import { deriveLinkedArtifactsFromBranchName } from "@repo/lib/branches/linked-artifacts";
import {
  toBasicUser,
  toSourceArtifactDocumentType,
} from "@/app/agent-sessions/service/projections";
import { projectDisplayedSessionStatus } from "@/app/agent-sessions/service/session-status-projection";
import { latestEligibleCloudBranchActivityAtom } from "../branch-activity-canonical-read";
import { projectCanonicalBranchActivityEvidence } from "../branch-activity-evidence";
import {
  observedPrStateForSelectedCloudPullRequest,
  projectCloudOwnedBranchAssociatedPullRequests,
  projectCloudReviewedParticipants,
  statusForSelectedCloudPullRequest,
} from "../branch-associated-pull-request-projection";
import { projectCloudCanonicalLastActive } from "../branch-canonical-metric-projection";
import {
  drainBranchCanonicalDivergenceEmissions,
  reportBranchCanonicalPointerDivergence,
  reportBranchCanonicalPullRequestAmbiguity,
  resolveBranchCanonicalPullRequestId,
} from "../branch-canonical-pull-request";
import { rawBranchCost } from "../branch-cost-attribution";
import { currentFileTotals, resolveDetailLoc } from "../branch-loc";
import type {
  SelectedBranchArtifact,
  SelectedBranchDetailArtifact,
  SelectedBranchPullRequestDetail,
} from "../branch-read-selects";
import { projectBranchTags } from "../branch-tag-projection";
import { BRANCH_MEMBERSHIP_SESSION_LIMIT } from "./branch-membership-limit";
import { assigneeOwnerIdentity } from "./branch-owner-projection";
import type { BranchIdentityProjection } from "./identity-attribution";
import type {
  BranchArtifactRow,
  BranchDetailArtifactRow,
} from "./persisted-row-read";
import {
  type BranchDetailSelectedPullRequestChecks,
  projectSelectedPullRequestChecks,
} from "./selected-pull-request-checks-projection";
import { emptyUsage, type SessionUsage, toIso } from "./session-usage-window";
import {
  type BranchListRowValues,
  storedListRowValues,
} from "./stored-list-values";

type AssociatedPullRequests =
  | ReturnType<
      typeof projectCloudOwnedBranchAssociatedPullRequests<
        SelectedBranchArtifact["pullRequestDetails"][number]
      >
    >
  | ReturnType<
      typeof projectCloudOwnedBranchAssociatedPullRequests<
        SelectedBranchDetailArtifact["pullRequestDetails"][number]
      >
    >;

export function projectCanonicalCloudBranchRow(
  row: BranchArtifactRow,
  organizationId: string,
  tagPermissions?: BranchTagPermissions,
  usage = emptyUsage(),
  identity: BranchIdentityProjection | undefined = undefined,
  attributedCostUsd: number | null | undefined = undefined
): BranchRow {
  const associatedPullRequests =
    projectCloudOwnedBranchAssociatedPullRequests(row);
  return projectCanonicalCloudBranchRowWithAssociatedPullRequests(
    row,
    organizationId,
    tagPermissions,
    usage,
    identity,
    attributedCostUsd,
    associatedPullRequests,
    storedListRowValues(row, associatedPullRequests.collection.items, () =>
      statusForSelectedCloudPullRequest(
        row.status,
        associatedPullRequests.selected ?? null
      )
    )
  );
}

function liveListRowValues(
  row: BranchDetailArtifactRow,
  associatedPullRequests: AssociatedPullRequests
): BranchListRowValues {
  const selectedCandidate = associatedPullRequests.selected ?? null;
  const selectedPullRequest = selectedCandidate?.source ?? null;
  const fileTotals = currentFileTotals(
    row.branch.fileChangeTotals,
    row.branch.fileCacheHeadSha,
    row.branch.headSha,
    row.branch.fileCacheCapped
  );
  const loc = resolveDetailLoc(fileTotals, selectedPullRequest);
  return {
    status: statusForSelectedCloudPullRequest(row.status, selectedCandidate),
    selectedPullRequest,
    selectedPullRequestState:
      observedPrStateForSelectedCloudPullRequest(selectedCandidate),
    selectedItemId: associatedPullRequests.collection.selectedId,
    associatedCount: associatedPullRequests.collection.items.length,
    additions: loc.additions,
    deletions: loc.deletions,
    filesChanged: loc.filesChanged,
    analyticsAdditions: fileTotals.additions,
    analyticsDeletions: fileTotals.deletions,
    lastActiveAt: projectCloudCanonicalLastActive(row),
  };
}

function projectCanonicalCloudBranchRowWithAssociatedPullRequests(
  row: BranchArtifactRow | BranchDetailArtifactRow,
  organizationId: string,
  tagPermissions: BranchTagPermissions | undefined,
  usage: SessionUsage,
  identity: BranchIdentityProjection | undefined,
  attributedCostUsd: number | null | undefined,
  associatedPullRequests: AssociatedPullRequests,
  values: BranchListRowValues,
  includeCanonicalProjection = true,
  membershipSessionLimit: number | null = BRANCH_MEMBERSHIP_SESSION_LIMIT
): BranchRow {
  const { status, selectedPullRequest } = values;
  const tags = projectBranchTags(
    row.tagArtifacts,
    organizationId,
    tagPermissions
  );
  const canonicalLastActiveAt = values.lastActiveAt;
  const membershipSessions = qualifyingMembershipSessions(usage);
  const membershipSessionIds = membershipSessions.map(
    (session) => session.sessionId
  );
  const dataState = deriveDataState(row, usage);
  const common: CanonicalBranchProjectionCommonV1 = {
    identity: {
      artifactId: row.id,
      projectId: row.projectId,
      projectName: resolveBranchProjectName(row),
      branchName: row.branch.branchName,
      repositoryFullName:
        row.branch.repository?.fullName ??
        row.branch.repositoryFullName ??
        null,
    },
    membership: {
      sessionIds: membershipSessionIds,
      qualifyingSessionCount:
        values.qualifyingSessionCount ?? membershipSessionIds.length,
      ...optionalMembershipSessions(
        usage,
        membershipSessions,
        membershipSessionLimit
      ),
    },
    people: {
      owner:
        identity?.ownerIdentity ??
        rowAssigneeOwnerIdentity(row, organizationId),
      ...(identity ? { collaborators: identity.collaborators } : {}),
    },
    tags: {
      ...(tags.tags ? { items: tags.tags } : {}),
      availability: tags.tagAvailability ?? BranchTagAvailability.Unavailable,
      ...(tags.tagPermissions ? { permissions: tags.tagPermissions } : {}),
    },
    pullRequests: summarizeAssociatedPullRequests(
      associatedPullRequests,
      values
    ),
    lastActiveAt: canonicalLastActiveAt,
    evidence: {
      comments: { delivery: BranchProjectionEvidenceDelivery.Lazy },
      checks: { delivery: BranchProjectionEvidenceDelivery.Lazy },
      files: { delivery: BranchProjectionEvidenceDelivery.Lazy },
      trace: { delivery: BranchProjectionEvidenceDelivery.Lazy },
    },
    provenance: { source: ReadSource.Cloud },
  };
  const list: CanonicalBranchProjectionListV1 = {
    status,
    dataState,
    selectedPullRequest: {
      id: values.selectedItemId,
      checksStatus: row.branch.checksStatus,
      checksPassed: null,
      checksTotal: row.branch.checksDetailTotalCount,
    },
    changes: {
      additions: values.additions,
      deletions: values.deletions,
      filesChanged: values.filesChanged,
    },
    cost: {
      replicatedUsd: rawBranchCost(usage),
      ...(attributedCostUsd === undefined
        ? {}
        : { attributedUsd: attributedCostUsd }),
    },
  };

  return {
    id: common.identity.artifactId,
    artifactId: common.identity.artifactId,
    projectId: common.identity.projectId,
    projectName: common.identity.projectName,
    ...tags,
    branchName: common.identity.branchName,
    baseBranch: row.branch.baseBranch,
    repoFullName: common.identity.repositoryFullName,
    owner:
      common.people.owner?.person?.displayName ??
      common.people.owner?.person?.login ??
      null,
    ...(common.people.owner ? { ownerIdentity: common.people.owner } : {}),
    ...(common.people.collaborators
      ? { collaborators: common.people.collaborators }
      : {}),
    status: list.status,
    priority: row.priority,
    prNumber: selectedPullRequest?.number ?? null,
    prTitle: selectedPullRequest?.title ?? null,
    prState: values.selectedPullRequestState,
    mergedAt: selectedPullRequest?.mergedAt
      ? toIso(selectedPullRequest.mergedAt)
      : null,
    prUrl: selectedPullRequest?.htmlUrl ?? null,
    multiPrWarning: common.pullRequests.associatedCount > 1,
    checksStatus: list.selectedPullRequest.checksStatus,
    checksPassed: list.selectedPullRequest.checksPassed,
    checksTotal: list.selectedPullRequest.checksTotal,
    reviewDecision: selectedPullRequest?.reviewDecision ?? null,
    ahead: null,
    behind: null,
    additions: list.changes.additions,
    deletions: list.changes.deletions,
    filesChanged: list.changes.filesChanged,
    analyticsAdditions: values.analyticsAdditions,
    analyticsDeletions: values.analyticsDeletions,
    estimatedCostUsd: list.cost.replicatedUsd,
    ...(list.cost.attributedUsd === undefined
      ? {}
      : { attributedCostUsd: list.cost.attributedUsd }),
    lastActivityAt: canonicalLastActiveAt.value ?? "",
    canonicalLastActiveAt: common.lastActiveAt,
    canonicalActivityEvidence: projectCanonicalBranchActivityEvidence(
      latestEligibleCloudBranchActivityAtom(row)
    ),
    sessionIds: common.membership.sessionIds,
    dataState: list.dataState,
    ...(includeCanonicalProjection
      ? {
          canonicalProjection: {
            version: BranchProjectionVersion.V1,
            common,
            list,
          },
        }
      : {}),
  };
}

export function projectCanonicalCloudBranchDetail(
  row: BranchDetailArtifactRow,
  organizationId: string,
  tagPermissions?: BranchTagPermissions,
  usage: SessionUsage | null = null,
  commits: BranchCommit[] = [],
  identity: BranchIdentityProjection | undefined = undefined,
  selectedPullRequestDetail: SelectedBranchPullRequestDetail | null = null,
  resolvedAssociatedPullRequests?: AssociatedPullRequests
): BranchPageDetail {
  const associatedPullRequests =
    resolvedAssociatedPullRequests ??
    projectCloudOwnedBranchAssociatedPullRequests(row);
  return projectCloudBranchDetail(
    row,
    organizationId,
    tagPermissions,
    usage,
    commits,
    identity,
    selectedPullRequestDetail,
    associatedPullRequests,
    true
  );
}

export function projectCloudBranchRefreshDetail(
  row: BranchDetailArtifactRow,
  organizationId: string,
  tagPermissions?: BranchTagPermissions
): BranchPageDetail {
  return projectCloudBranchDetail(
    row,
    organizationId,
    tagPermissions,
    null,
    [],
    undefined,
    null,
    projectCloudOwnedBranchAssociatedPullRequests(row),
    false
  );
}

function projectCloudBranchDetail(
  row: BranchDetailArtifactRow,
  organizationId: string,
  tagPermissions: BranchTagPermissions | undefined,
  usage: SessionUsage | null,
  commits: BranchCommit[],
  identity: BranchIdentityProjection | undefined,
  selectedPullRequestDetail: SelectedBranchPullRequestDetail | null,
  associatedPullRequests: AssociatedPullRequests,
  includeCanonicalProjection: boolean
): BranchPageDetail {
  const selectedPullRequest = associatedPullRequests.selected?.source ?? null;
  const selectedPullRequestItem = associatedPullRequests.collection.items.find(
    (item) => item.id === associatedPullRequests.collection.selectedId
  );
  reportDetailPointerDivergence(
    row,
    organizationId,
    selectedPullRequest?.id ?? null
  );
  const reviewedParticipants = projectCloudReviewedParticipants(
    selectedPullRequestDetail
  );
  const linkedArtifacts = projectLinkedArtifacts(row);
  const resolvedUsage = usage ?? emptyUsage();
  const listRow = projectCanonicalCloudBranchRowWithAssociatedPullRequests(
    row,
    organizationId,
    tagPermissions,
    resolvedUsage,
    identity,
    null,
    associatedPullRequests,
    liveListRowValues(row, associatedPullRequests),
    includeCanonicalProjection,
    null
  );
  const canonicalActivityAt = listRow.canonicalLastActiveAt?.value ?? null;
  const measuredChecks = projectSelectedPullRequestChecks(
    row.branch,
    selectedPullRequestDetail?.headRefOid ?? null
  );
  const detail: BranchPageDetail = {
    ...listRow,
    checksStatus: measuredChecks.checksStatus,
    checksPassed: measuredChecks.checksPassed,
    checksTotal: measuredChecks.checksTotal,
    ...(measuredChecks.checks
      ? { selectedPullRequestChecksProjection: measuredChecks.checks }
      : {}),
    ...selectedPullRequestChecksCanonicalProjection(listRow, measuredChecks),
    associatedPullRequests: associatedPullRequests.collection,
    selectedPullRequest:
      selectedPullRequest &&
      selectedPullRequestItem &&
      selectedPullRequestDetail
        ? {
            ...selectedPullRequestItem,
            body: selectedPullRequestDetail.body,
            headRefOid: selectedPullRequestDetail.headRefOid,
            mergeCommitSha: selectedPullRequestDetail.mergeCommitSha,
            changedFiles: selectedPullRequestDetail.changedFiles,
            additions: selectedPullRequestDetail.additions,
            deletions: selectedPullRequestDetail.deletions,
            baseRefName: selectedPullRequestDetail.baseRefName,
            authorLogin: selectedPullRequestDetail.authorLogin,
          }
        : null,
    prBody: selectedPullRequestDetail?.body ?? null,
    prBodyHtmlUrl: selectedPullRequest?.htmlUrl ?? null,
    headSha: selectedPullRequestDetail?.headRefOid ?? null,
    branchHeadSha: row.branch.headSha,
    mergeCommitSha: selectedPullRequestDetail?.mergeCommitSha ?? null,
    mergedAt: selectedPullRequest?.mergedAt
      ? toIso(selectedPullRequest.mergedAt)
      : null,
    closedAt: selectedPullRequest?.closedAt
      ? toIso(selectedPullRequest.closedAt)
      : null,
    openedAt: selectedPullRequest?.githubCreatedAt
      ? toIso(selectedPullRequest.githubCreatedAt)
      : null,
    commits,
    sessions: usage?.sessions ?? [],
    ...(reviewedParticipants.participants.length > 0
      ? { reviewedParticipants: reviewedParticipants.participants }
      : {}),
    ...(reviewedParticipants.truncated
      ? { reviewedParticipantsTruncated: true }
      : {}),
    mergedTrace: [],
    leadTime: {
      firstActivityT: firstActivityTFromSessions(resolvedUsage.sessions),
      lastActivityT: canonicalActivityAt,
      idleSpans: [],
    },
    linkedPrNumbers: selectedPullRequest ? [selectedPullRequest.number] : [],
    ...projectArtifactRowFields(row),
    linkedArtifacts: linkedArtifacts.items,
    linkedArtifactsCollection: {
      state: linkedArtifacts.incomplete
        ? BranchLinkedArtifactCollectionState.Incomplete
        : BranchLinkedArtifactCollectionState.Complete,
      provenance: BranchLinkedArtifactCollectionProvenance.CloudPersisted,
    },
  };
  return detail;
}

function projectLinkedArtifacts(row: BranchDetailArtifactRow): {
  incomplete: boolean;
  items: BranchLinkedArtifact[];
} {
  const linked: BranchLinkedArtifact[] = deriveLinkedArtifactsFromBranchName(
    row.branch.branchName
  ).map((artifact) => ({
    ...artifact,
    evidence: { kind: BranchLinkedArtifactEvidenceKind.BranchNameSlug },
  }));
  const indexBySlug = new Map(
    linked.map((artifact, index) => [
      linkedArtifactIdentity(artifact.slug),
      index,
    ])
  );
  let incomplete = false;
  for (const link of row.targetLinks ?? []) {
    const source = link.source;
    const slug = source.slug;
    const prefix = source.subtype
      ? getRoutePrefixForType(source.subtype)
      : null;
    if (!(slug && prefix)) {
      incomplete = true;
      continue;
    }
    const artifact: BranchLinkedArtifact = {
      artifactId: source.id,
      slug,
      label: source.name,
      href: `/${prefix}/${slug}`,
      evidence: {
        kind: BranchLinkedArtifactEvidenceKind.DocumentProducesBranch,
        linkId: link.id,
      },
    };
    const identity = linkedArtifactIdentity(slug);
    const existingIndex = indexBySlug.get(identity);
    if (existingIndex === undefined) {
      indexBySlug.set(identity, linked.length);
      linked.push(artifact);
    } else {
      linked[existingIndex] = artifact;
    }
  }
  return { incomplete, items: linked };
}

function projectArtifactRowFields(
  row: BranchDetailArtifactRow
): Pick<
  BranchPageDetail,
  | "slug"
  | "assignee"
  | "createdAt"
  | "createdBy"
  | "updatedAt"
  | "dueDate"
  | "projectName"
  | "parent"
> {
  return {
    slug: row.slug,
    assignee: row.assignee ? toBasicUser(row.assignee) : null,
    createdAt: toIso(row.createdAt),
    createdBy: row.createdBy ? toBasicUser(row.createdBy) : null,
    updatedAt: toIso(row.updatedAt),
    dueDate: row.dueDate ? toIso(row.dueDate) : null,
    projectName: resolveBranchProjectName(row),
    parent: projectBranchParent(row),
  };
}

function projectBranchParent(
  row: BranchDetailArtifactRow
): ArtifactParentSummary | null {
  const source = (row.targetLinks ?? [])[0]?.source;
  if (!source) {
    return null;
  }
  return {
    id: source.id,
    name: source.name,
    slug: source.slug,
    type: source.type,
    documentType: toSourceArtifactDocumentType(source),
  };
}

function linkedArtifactIdentity(slug: string): string {
  return (
    expandSlugAliases(slug)
      .map((candidate) => candidate.toLocaleUpperCase())
      .sort()[0] ?? slug.toLocaleUpperCase()
  );
}

export function finalizeCanonicalCloudBranchDetail(
  detail: BranchPageDetail
): void {
  const projection = detail.canonicalProjection;
  if (!projection) {
    return;
  }
  const qualifyingSessions = detail.sessions.filter(
    (session) => session.participation !== BranchParticipationKind.Reviewed
  );
  const detailSessionById = new Map(
    qualifyingSessions.map((session) => [session.sessionId, session])
  );
  const membershipSessions = (
    projection.common.membership.sessions ?? []
  ).flatMap((existing) => {
    const session = detailSessionById.get(existing.artifactId);
    if (!session) {
      return [];
    }
    return [
      {
        ...existing,
        artifactId: session.sessionId,
        name: session.name,
        slug: session.slug,
        navigableRef: session.navigableRef ?? session.slug ?? session.sessionId,
        ...(session.externalSessionId
          ? { externalSessionId: session.externalSessionId }
          : {}),
      },
    ];
  });
  projection.common.membership.sessions = membershipSessions;
  projection.common.membership.sessionIds = membershipSessions.map(
    (session) => session.artifactId
  );
  projection.common.membership.qualifyingSessionCount =
    membershipSessions.length;
  projection.detail = {
    ...(detail.phaseAttribution
      ? { phaseAttribution: detail.phaseAttribution }
      : {}),
    ...(detail.canonicalMetrics ? { metrics: detail.canonicalMetrics } : {}),
    ...(detail.lifecyclePhaseStacks
      ? { lifecyclePhaseStacks: detail.lifecyclePhaseStacks }
      : {}),
  };
  if (projection.list.dataState !== BranchDataState.AwaitingSync) {
    projection.list.dataState =
      qualifyingSessions.length > 0
        ? BranchDataState.Ready
        : BranchDataState.NoSessions;
  }
  projection.list.cost.replicatedUsd =
    replicatedCostForQualifyingSessions(qualifyingSessions);
  projection.list.cost.attributedUsd =
    attributedCostForQualifyingSessions(qualifyingSessions);
}

function replicatedCostForQualifyingSessions(
  sessions: readonly BranchPageDetail["sessions"][number][]
): number | null {
  let total = 0;
  let hasPricedCost = false;
  for (const session of sessions) {
    hasPricedCost ||= session.estimatedCostUsd !== null;
    total += session.estimatedCostUsd ?? 0;
  }
  return hasPricedCost ? total : null;
}

function attributedCostForQualifyingSessions(
  sessions: readonly BranchPageDetail["sessions"][number][]
): number | null {
  let total = 0;
  let hasPricedCost = false;
  for (const session of sessions) {
    hasPricedCost ||= session.evenSplitCostUsd != null;
    total += session.evenSplitCostUsd ?? 0;
  }
  return hasPricedCost ? total : null;
}

function summarizeAssociatedPullRequests(
  associatedPullRequests: AssociatedPullRequests,
  values: BranchListRowValues
): CanonicalBranchProjectionCommonV1["pullRequests"] {
  const { collection } = associatedPullRequests;
  return {
    associatedCount: values.associatedCount,
    selected:
      collection.items.find((item) => item.id === values.selectedItemId) ??
      null,
    selectionReason: collection.selectionReason,
    completeness: collection.completeness,
  };
}

function deriveDataState(
  row: BranchArtifactRow | BranchDetailArtifactRow,
  usage: SessionUsage
): BranchDataState {
  if (row.branch.syncStatus !== "idle" && !row.branch.lastSyncCompletedAt) {
    return BranchDataState.AwaitingSync;
  }
  if (usage.sessionIds.length === 0) {
    return BranchDataState.NoSessions;
  }
  return BranchDataState.Ready;
}

function reportDetailPointerDivergence(
  row: BranchDetailArtifactRow,
  organizationId: string,
  ownedSetSelectedId: string | null
): void {
  drainBranchCanonicalDivergenceEmissions(Date.now());
  const resolution = resolveBranchCanonicalPullRequestId({
    currentPullRequestDetailId:
      row.branch?.currentPullRequestDetail?.id ?? null,
    pullRequestDetails: row.pullRequestDetails,
    ownedSetSelectedId,
  });
  if (
    !(
      resolution.pointerDivergedFromOwnedSet &&
      resolution.pointerId &&
      ownedSetSelectedId
    )
  ) {
    return;
  }
  const signal = {
    organizationId,
    branchArtifactId: row.id,
    pointerId: resolution.pointerId,
    ownedSetSelectedId,
  };
  reportBranchCanonicalPointerDivergence(signal);
  if (resolution.ambiguous) {
    reportBranchCanonicalPullRequestAmbiguity(signal);
  }
}

function selectedPullRequestChecksCanonicalProjection(
  listRow: BranchRow,
  measured: BranchDetailSelectedPullRequestChecks
): Pick<BranchRow, "canonicalProjection"> | Record<string, never> {
  const canonical = listRow.canonicalProjection;
  if (!canonical) {
    return {};
  }
  return {
    canonicalProjection: {
      ...canonical,
      list: {
        ...canonical.list,
        selectedPullRequest: {
          ...canonical.list.selectedPullRequest,
          checksStatus: measured.checksStatus,
          checksPassed: measured.checksPassed,
          checksTotal: measured.checksTotal,
        },
      },
    },
  };
}

function optionalMembershipSessions(
  usage: SessionUsage,
  sessions: readonly SessionUsage["sessions"][number][],
  limit: number | null
): { sessions: BranchMembershipSession[] } | Record<string, never> {
  if (sessions.length === 0) {
    return {};
  }
  const now = new Date();
  const described = limit === null ? sessions : sessions.slice(0, limit);
  return {
    sessions: described.map((s) => membershipSession(usage, s, now)),
  };
}

function membershipSession(
  usage: SessionUsage,
  session: SessionUsage["sessions"][number],
  now: Date
): BranchMembershipSession {
  const sessionId = session.sessionId;
  const profile = usage.sessionOwnerProfileById.get(sessionId);
  const ownerId = usage.sessionOwnerById.get(sessionId) ?? null;
  const displayInputs = usage.sessionDisplayInputsById.get(sessionId);
  const lastInteractionAt = displayInputs?.lastActivityAt
    ? toIso(displayInputs.lastActivityAt)
    : undefined;
  const projectedStatus = displayInputs
    ? projectDisplayedSessionStatus(displayInputs, now)
    : undefined;
  return {
    artifactId: sessionId,
    name: session.name,
    slug: session.slug,
    navigableRef: session.navigableRef ?? session.slug ?? sessionId,
    ...(session.externalSessionId
      ? { externalSessionId: session.externalSessionId }
      : {}),
    ...(profile ? { ownerName: profile.name } : {}),
    ...(profile?.avatarUrl ? { ownerAvatarUrl: profile.avatarUrl } : {}),
    ...(!profile && ownerId ? { ownerUnavailable: true } : {}),
    ...(displayInputs
      ? {
          displayedStatus:
            projectedStatus && isRecognizedSessionStatus(projectedStatus)
              ? projectedStatus
              : SESSION_STATUS.ACTIVE,
          rawStatus: displayInputs.status,
        }
      : {}),
    ...(session.participation ? { participation: session.participation } : {}),
    ...(lastInteractionAt ? { lastInteractionAt } : {}),
  };
}

function qualifyingMembershipSessions(
  usage: SessionUsage
): SessionUsage["sessions"] {
  return usage.sessions.filter(
    (session) => session.participation !== BranchParticipationKind.Reviewed
  );
}

function resolveBranchProjectName(row: {
  project?: { name: string } | null;
}): string | null {
  return row.project?.name ?? null;
}

function rowAssigneeOwnerIdentity(
  row: Pick<BranchArtifactRow, "assignee">,
  organizationId: string
) {
  const assignee =
    row.assignee?.organizationId === organizationId ? row.assignee : null;
  return assigneeOwnerIdentity(
    assignee?.id ?? null,
    new Map(),
    new Map(assignee ? [[assignee.id, assignee]] : [])
  );
}
