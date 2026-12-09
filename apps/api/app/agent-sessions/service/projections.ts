import { formatCurrency } from "@closedloop-ai/loops-api/currency";
import { buildUserColor } from "@repo/api/src/agent-session-user-color";
import type {
  ActivityBucket,
  AgentSessionListItem,
  AgentSessionProjectSummary,
  PhaseIterations,
  PhaseLoopback,
  SessionLinkedArtifact,
  SessionMarker,
  SessionPhase,
  SessionPR,
  SessionSpan,
  SessionThrottle,
} from "@repo/api/src/types/agent-session";
import { reconcileCloudSyncState } from "@repo/api/src/types/agent-session-cloud-sync-reconcile";
import type { CanonicalAgentSessionListItem } from "@repo/api/src/types/agent-session-list-contract";
import { AgentSessionOrigin } from "@repo/api/src/types/agent-session-origin";
import { ArtifactType } from "@repo/api/src/types/artifact";
import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import type { CustomFieldValueDetail } from "@repo/api/src/types/custom-field";
import { DocumentType } from "@repo/api/src/types/document";
import type { ArtifactTagPermissions } from "@repo/api/src/types/tag";
import type { SessionTranscriptVerdict } from "@repo/api/src/types/transcript-terminal-skip-disposition";
import type { BasicUser } from "@repo/api/src/types/user";
import { klocFromLines } from "@repo/api/src/utils/kloc";
import {
  locPerDollarFromLines,
  locPerDollarNumeratorLines,
} from "@repo/api/src/utils/loc-per-dollar";
import {
  isBranchFallbackLocSource,
  LOC_SOURCE_GIT,
} from "@repo/api/src/utils/session-loc";
import { z } from "zod";
import { branchCandidatePullRequests } from "@/app/branches/branch-canonical-pull-request";
import { projectArtifactTags } from "@/app/tags/artifact-tag-projection";
import { activityBucketSchema } from "@/lib/desktop-agent-sessions-schema";
import {
  phaseLoopbackSchema,
  sessionMarkerSchema,
  sessionPhaseSchema,
  sessionSpanSchema,
  sessionThrottleSchema,
} from "@/lib/desktop-agent-sessions-trace-schema";
import { toNumber } from "@/lib/prisma-number";
import { isMergedPrDetail } from "@/lib/session-pr-links";
import {
  parseCompleteJsonArrayOrEmpty,
  parseJsonArray,
  parseJsonValue,
} from "./coercion";
import type {
  AgentSessionListRecord,
  SessionArtifactOwnershipRecord,
  SourceArtifactSummaryRecord,
} from "./records";
import { resolveRecordUpdatedAt } from "./session-display-sort";
import { deriveSessionLinkedBranch } from "./session-linked-branch";
import type { SourceLinkRecord } from "./session-pr-status";
import {
  resolveAuthoredPrLinkIdentities,
  sessionLinkedBranchPrs,
  sessionPullRequestIdentityKey,
  toSessionPullRequestProjection,
} from "./session-pr-status";
import { projectDisplayedSessionStatus } from "./session-status-projection";

export function toBasicUser(
  user: NonNullable<AgentSessionListRecord["artifact"]["assignee"]>
): BasicUser {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    avatarUrl: user.avatarUrl,
  };
}

function toProjectSummary(
  project: AgentSessionListRecord["artifact"]["project"]
): AgentSessionProjectSummary | null {
  if (!project) {
    return null;
  }
  return {
    id: project.id,
    name: project.name,
    slug: project.slug,
  };
}

export function toSourceArtifactDocumentType(
  record: SourceArtifactSummaryRecord
): DocumentType | null {
  if (record.type !== ArtifactType.Document) {
    return null;
  }
  switch (record.subtype) {
    case DocumentType.Prd:
      return DocumentType.Prd;
    case DocumentType.ImplementationPlan:
      return DocumentType.ImplementationPlan;
    case DocumentType.Feature:
      return DocumentType.Feature;
    case DocumentType.Template:
      return DocumentType.Template;
    case DocumentType.Doc:
      return DocumentType.Doc;
    default:
      return null;
  }
}

function toAgentSessionOrigin(value: string): AgentSessionOrigin {
  return value === AgentSessionOrigin.Loop
    ? AgentSessionOrigin.Loop
    : AgentSessionOrigin.DesktopSync;
}

const phaseIterationsSchema = z.record(z.string(), z.number().int().positive());

export function toLinkedArtifactProjection(record: AgentSessionListRecord): {
  items: SessionLinkedArtifact[];
  total: number;
} {
  const byId = new Map<string, SessionLinkedArtifact>();
  for (const link of record.artifact.sourceLinks ?? []) {
    const target = link.target;

    if (!target || target.type !== ArtifactType.Document) {
      continue;
    }
    if (byId.has(target.id)) {
      continue;
    }
    const meta = link.metadata as Record<string, unknown> | null;
    const role = typeof meta?.role === "string" ? (meta.role as string) : null;
    byId.set(target.id, {
      id: target.id,
      slug: target.slug,
      name: target.name,
      documentType: toSourceArtifactDocumentType(target),
      role,
    });
  }
  const all = [...byId.values()];
  return {
    items: all,
    total: all.length,
  };
}

function toGitDiffStats(
  record: Pick<
    AgentSessionListRecord,
    "locSource" | "linesAdded" | "linesRemoved" | "filesChanged"
  >
): AgentSessionListItem["gitDiffStats"] {
  const source = record.locSource;
  if (
    source == null ||
    (source !== LOC_SOURCE_GIT && !isBranchFallbackLocSource(source))
  ) {
    return null;
  }
  if (
    record.linesAdded == null &&
    record.linesRemoved == null &&
    record.filesChanged == null
  ) {
    return null;
  }
  return {
    linesAdded: record.linesAdded ?? 0,
    linesRemoved: record.linesRemoved ?? 0,
    filesChanged: record.filesChanged ?? 0,
    source,
  };
}

function toBranchDiffStats(
  record: Pick<
    AgentSessionListRecord,
    | "branchLocSource"
    | "branchLinesAdded"
    | "branchLinesRemoved"
    | "branchFilesChanged"
  >
): AgentSessionListItem["branchDiffStats"] {
  if (record.branchLocSource == null) {
    return null;
  }
  if (
    record.branchLinesAdded == null &&
    record.branchLinesRemoved == null &&
    record.branchFilesChanged == null
  ) {
    return null;
  }
  return {
    linesAdded: record.branchLinesAdded ?? 0,
    linesRemoved: record.branchLinesRemoved ?? 0,
    filesChanged: record.branchFilesChanged ?? 0,
    source: record.branchLocSource,
  };
}

type AuthoredPrLocResolution =
  | { kind: "counted"; lines: number }
  | { kind: "excluded" }
  | { kind: "unknowable" };

function resolveAuthoredPrLoc(
  link: SourceLinkRecord,
  repositoryFullName: string,
  prNumber: number,
  { mergedOnly }: { mergedOnly: boolean }
): AuthoredPrLocResolution {
  const branch = link.target?.branch;
  if (!branch) {
    return { kind: "excluded" };
  }

  const candidates = branchCandidatePullRequests(
    branch,
    link.target?.pullRequestDetails
  );
  const branchRepoRaw = branch.repository?.fullName ?? repositoryFullName;
  for (const detail of candidates) {
    if (
      detail == null ||
      detail.lastVerifiedAt == null ||
      detail.number !== prNumber
    ) {
      continue;
    }

    if (mergedOnly && !isMergedPrDetail(detail)) {
      continue;
    }
    const detailRepoRaw =
      detail.repository?.fullName ?? detail.repositoryFullName ?? branchRepoRaw;
    if (
      !detailRepoRaw ||
      normalizeRepoFullName(detailRepoRaw) !==
        normalizeRepoFullName(branchRepoRaw)
    ) {
      continue;
    }

    if (detail.additions == null || detail.deletions == null) {
      return { kind: "unknowable" };
    }
    return { kind: "counted", lines: detail.additions + detail.deletions };
  }
  return { kind: "excluded" };
}

function authoredPrLinesChangedFor(
  record: AgentSessionListRecord,
  { mergedOnly }: { mergedOnly: boolean }
): { lines: number; complete: boolean } {
  const byIdentity = new Map<string, number>();
  const unknowableIdentities = new Set<string>();
  for (const link of record.artifact.sourceLinks ?? []) {
    for (const attributed of resolveAuthoredPrLinkIdentities(link)) {
      const identityKey = sessionPullRequestIdentityKey(
        attributed.repositoryFullName,
        attributed.prNumber
      );
      if (byIdentity.has(identityKey)) {
        continue;
      }
      const resolved = resolveAuthoredPrLoc(
        link,
        attributed.repositoryFullName,
        attributed.prNumber,
        { mergedOnly }
      );
      if (resolved.kind === "unknowable") {
        unknowableIdentities.add(identityKey);
        continue;
      }
      if (resolved.kind === "excluded") {
        continue;
      }
      byIdentity.set(identityKey, resolved.lines);
    }
  }
  addSessionLinkedBranchPrLoc(
    record,
    mergedOnly,
    byIdentity,
    unknowableIdentities
  );
  let lines = 0;
  for (const counted of byIdentity.values()) {
    lines += counted;
  }

  const complete = [...unknowableIdentities].every((identityKey) =>
    byIdentity.has(identityKey)
  );
  return { lines, complete };
}

function enforcePrBranchInvariant(
  prProjection: { prs: SessionPR[]; verifiedMergedCount: number },
  headBranch: string | null
): { prs: SessionPR[]; verifiedMergedCount: number } {
  if (headBranch !== null || prProjection.prs.length === 0) {
    return prProjection;
  }
  return { prs: [], verifiedMergedCount: 0 };
}

export function toSessionListItem(
  record: AgentSessionListRecord,

  transcriptVerdict?: SessionTranscriptVerdict,

  commentCount?: number,

  customFields?: CustomFieldValueDetail[],

  tagContext?: { organizationId: string; permissions: ArtifactTagPermissions }
): CanonicalAgentSessionListItem {
  const user = record.artifact.assignee
    ? toBasicUser(record.artifact.assignee)
    : null;

  const estimatedCost =
    record.estimatedCost == null ? null : toNumber(record.estimatedCost);
  const primaryModel = record.model;

  const logicalLastActivityAt =
    record.mergedLastActivityAt ?? record.lastActivityAt;

  const linkedBranch = deriveSessionLinkedBranch(record);
  const headBranch = linkedBranch.headBranch;
  const branchArtifactId = linkedBranch.branchArtifactId;
  const resolvedRepo =
    linkedBranch.repositoryFullName ?? record.repositoryFullName;
  const prProjection = enforcePrBranchInvariant(
    toSessionPullRequestProjection(record),
    headBranch
  );
  const prs = prProjection.prs;
  const linkedArtifactProjection = toLinkedArtifactProjection(record);
  const linkedArtifacts = linkedArtifactProjection.items;

  const authoredPrLines =
    headBranch === null
      ? 0
      : authoredPrLinesChangedFor(record, { mergedOnly: false }).lines;
  const mergedAuthoredPrLoc =
    headBranch === null
      ? null
      : authoredPrLinesChangedFor(record, { mergedOnly: true });
  const mergedAuthoredPrLines =
    mergedAuthoredPrLoc?.complete === true ? mergedAuthoredPrLoc.lines : null;
  const branchDiff = toBranchDiffStats(record);

  const totalLines = locPerDollarNumeratorLines({
    mergedAuthoredPrLinesChanged: mergedAuthoredPrLines,
  });
  const kloc = totalLines === null ? null : klocFromLines(totalLines);
  const locPerDollar = locPerDollarFromLines(totalLines, estimatedCost);

  return {
    id: record.artifactId,
    slug: record.artifact.slug,
    externalSessionId: record.externalSessionId,

    name: record.nameOverride ?? record.artifact.name,

    rawStatus: record.artifact.status,

    priority: record.artifact.priority,
    status: projectDisplayedSessionStatus({
      status: record.artifact.status,
      awaitingInputSince: record.awaitingInputSince,
      sessionEndedAt: record.sessionEndedAt,
      lastActivityAt: logicalLastActivityAt,
      sessionStartedAt: record.sessionStartedAt,
      endsWithError: record.endsWithError,
    }),
    origin: toAgentSessionOrigin(record.origin),
    harness: record.harness,
    cwd: record.cwd,
    repositoryFullName: resolvedRepo,
    repo: resolvedRepo,
    worktreePath: record.worktreePath,
    model: record.model,
    primaryModel,

    branch: headBranch,

    branchArtifactId,
    prs,
    prsMerged: prProjection.verifiedMergedCount,
    linkedArtifacts,

    linkedArtifactsTotal: linkedArtifactProjection.total,

    ...(commentCount === undefined ? {} : { commentCount }),
    ...(customFields === undefined ? {} : { customFields }),

    ...(tagContext === undefined
      ? {}
      : projectArtifactTags(
          record.artifact.tagArtifacts,
          tagContext.organizationId,
          tagContext.permissions
        )),
    cost: estimatedCost === null ? null : formatCurrency(estimatedCost),
    wallClock: record.wallClock,
    activeAgent: record.activeAgent,
    waitingUser: record.waitingUser,
    linesAdded: record.linesAdded,
    linesRemoved: record.linesRemoved,
    filesChanged: record.filesChanged,
    kloc,
    locPerDollar,

    authoredPrLinesChanged: authoredPrLines,
    mergedAuthoredPrLinesChanged: mergedAuthoredPrLines,
    gitDiffStats: toGitDiffStats(record),
    branchDiffStats: branchDiff,

    turns: record.turns,
    toolCallsTotal: record.toolUseCount,
    steeringEpisodes: record.steeringEpisodes,
    autonomy: record.autonomy,
    tokensIn: toNumber(record.inputTokens),
    tokensOut: toNumber(record.outputTokens),
    cache: toNumber(record.cacheReadTokens),
    cacheWrite: toNumber(record.cacheWriteTokens),
    userColor: buildUserColor(user),

    activityBuckets: parseCompleteJsonArrayOrEmpty<ActivityBucket>(
      record.activityBuckets,
      activityBucketSchema
    ),
    span: parseJsonValue<SessionSpan | null>(
      record.sessionSpan,
      sessionSpanSchema.nullable(),
      null
    ),

    markers: parseCompleteJsonArrayOrEmpty<SessionMarker>(
      record.markers,
      sessionMarkerSchema
    ),
    throttles: parseCompleteJsonArrayOrEmpty<SessionThrottle>(
      record.throttles,
      sessionThrottleSchema
    ),

    phases: parseCompleteJsonArrayOrEmpty<SessionPhase>(
      record.phases,
      sessionPhaseSchema
    ),
    phaseIterations: parseJsonValue<PhaseIterations>(
      record.phaseIterations,
      phaseIterationsSchema,
      {}
    ),
    phaseLoopbacks: parseJsonArray<PhaseLoopback>(
      record.phaseLoopbacks,
      phaseLoopbackSchema
    ),
    startedAt: record.sessionStartedAt,
    updatedAt: record.sessionUpdatedAt,

    ...recordUpdatedAtField(record),
    lastActivityAt: logicalLastActivityAt,
    endedAt: record.sessionEndedAt,
    awaitingInputSince: record.awaitingInputSince,

    lastSyncedAt: record.lastSyncedAt,

    transcriptDisposition: transcriptVerdict?.disposition,

    ...(transcriptVerdict?.reason
      ? { transcriptDispositionReason: transcriptVerdict.reason }
      : {}),

    cloudSyncState: reconcileCloudSyncState(transcriptVerdict?.disposition),
    inputTokens: toNumber(record.inputTokens),
    outputTokens: toNumber(record.outputTokens),
    cacheReadTokens: toNumber(record.cacheReadTokens),
    cacheWriteTokens: toNumber(record.cacheWriteTokens),
    estimatedCost,
    billingMode: record.billingMode ?? null,
    agentCount: record.agentCount,
    toolUseCount: record.toolUseCount,
    componentInvocationCount: record.componentInvocationCount,
    errorCount: record.errorCount,

    baseBranch: null,
    sourceArtifactId: null,

    sourceLoopId: null,
    user,
    computeTarget: {
      id: record.computeTarget.id,
      machineName: record.computeTarget.machineName,
      isOnline: record.computeTarget.isOnline,
      lastSeenAt: record.computeTarget.lastSeenAt,

      lastAgentSessionSyncAt: record.computeTarget.lastAgentSessionSyncAt,

      lastAgentSessionSyncAttemptAt:
        record.computeTarget.lastAgentSessionSyncAttemptAt,
    },
    project: toProjectSummary(record.artifact.project),
    ...artifactOwnershipFields(record.artifact),
  };
}

function artifactOwnershipFields(
  artifact: AgentSessionListRecord["artifact"] &
    Partial<SessionArtifactOwnershipRecord>
): Pick<
  AgentSessionListItem,
  "assignee" | "createdAt" | "createdBy" | "dueDate"
> {
  return {
    ...(artifact.assignee === undefined
      ? {}
      : {
          assignee: artifact.assignee ? toBasicUser(artifact.assignee) : null,
        }),
    ...(artifact.createdAt === undefined
      ? {}
      : { createdAt: artifact.createdAt.toISOString() }),
    ...(artifact.createdBy === undefined
      ? {}
      : {
          createdBy: artifact.createdBy
            ? toBasicUser(artifact.createdBy)
            : null,
        }),
    ...(artifact.dueDate === undefined
      ? {}
      : { dueDate: artifact.dueDate ? artifact.dueDate.toISOString() : null }),
  };
}

function recordUpdatedAtField(record: {
  updatedAt?: Date | null;
  artifact?: { updatedAt?: Date | null } | null;
}): { recordUpdatedAt?: Date } {
  const recordUpdatedAt = resolveRecordUpdatedAt(record);
  return recordUpdatedAt ? { recordUpdatedAt } : {};
}

function addSessionLinkedBranchPrLoc(
  record: AgentSessionListRecord,
  mergedOnly: boolean,
  byIdentity: Map<string, number>,
  unknowableIdentities: Set<string>
): void {
  for (const linked of sessionLinkedBranchPrs(
    record.artifact.sourceLinks ?? []
  )) {
    const identityKey = sessionPullRequestIdentityKey(
      linked.repositoryFullName,
      linked.prNumber
    );
    if (byIdentity.has(identityKey)) {
      continue;
    }
    const { detail } = linked;
    const admitted = mergedOnly
      ? isMergedPrDetail(detail)
      : detail.lastVerifiedAt != null;
    if (!admitted) {
      continue;
    }
    if (detail.additions == null || detail.deletions == null) {
      unknowableIdentities.add(identityKey);
      continue;
    }
    byIdentity.set(identityKey, detail.additions + detail.deletions);
  }
}
