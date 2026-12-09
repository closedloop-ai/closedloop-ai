import { POSTGRES_INT4_MAX } from "@closedloop-ai/loops-api/column-limits";
import { z } from "zod";
import {
  BranchLifecycleBoundaryKind,
  BranchParticipationKind,
  normalizeBranchParticipationKind,
} from "./branch.ts";
import { Priority } from "./common.ts";
import { GitHubPRState } from "./github-status.ts";
import { isPriority } from "./priority-contract.ts";
import { syncedMonitoredSessionActivitySchema } from "./session-monitored-activity.ts";
import {
  allowsUniqueBranchPrFallback as allowsUniqueBranchPrFallbackContract,
  classifySessionPrMetadata as classifySessionPrMetadataContract,
  deriveSessionPrPurposeFromRelationTypes as deriveSessionPrPurposeFromRelationTypesContract,
  hasSessionPrLinkKind as hasSessionPrLinkKindContract,
  type PersistedSessionPrRef as PersistedSessionPrRefContract,
  type SessionArtifactLinkKind as SessionArtifactLinkKindContract,
  type SessionPrMetadataClassification as SessionPrMetadataClassificationContract,
  type SessionPrPurpose as SessionPrPurposeContract,
  type SessionPrRelationType as SessionPrRelationTypeContract,
  SessionArtifactLinkKind as sessionArtifactLinkKindContract,
  sessionPrIdentityKey as sessionPrIdentityKeyContract,
  sessionPrIdentityMetadataSchema,
  SessionPrMetadataClassificationKind as sessionPrMetadataClassificationKindContract,
  SessionPrPurpose as sessionPrPurposeContract,
  SESSION_PR_PURPOSE_LABELS as sessionPrPurposeLabelsContract,
  sessionPrRefsFromMetadata as sessionPrRefsFromMetadataContract,
  SessionPrRelationType as sessionPrRelationTypeContract,
  sessionPrRelationTypeSchema,
} from "./session-pr-link-metadata.ts";
import { buildSlugPrefixAlternation } from "./slug-prefix.ts";
import {
  storybookBranchNameSchema,
  storybookComponentIdSchema,
  storybookDeploymentUrlSchema,
  storybookStoryIdSchema,
} from "./storybook-story-link.ts";
import { storableSyncTimestampSchema } from "./sync-timestamp.ts";

export const REPOSITORY_FULL_NAME_MAX_LENGTH = 200;

export const SYNCED_PR_URL_MAX_LENGTH = 200;

export const SYNCED_PR_HEAD_BRANCH_MAX_LENGTH = 300;

export const allowsUniqueBranchPrFallback =
  allowsUniqueBranchPrFallbackContract;
export const classifySessionPrMetadata = classifySessionPrMetadataContract;
export const deriveSessionPrPurposeFromRelationTypes =
  deriveSessionPrPurposeFromRelationTypesContract;
export const hasSessionPrLinkKind = hasSessionPrLinkKindContract;
export type PersistedSessionPrRef = PersistedSessionPrRefContract;
export const SESSION_PR_PURPOSE_LABELS = sessionPrPurposeLabelsContract;
export const SessionArtifactLinkKind = sessionArtifactLinkKindContract;
export type SessionArtifactLinkKind = SessionArtifactLinkKindContract;
export const sessionPrIdentityKey = sessionPrIdentityKeyContract;
export type SessionPrMetadataClassification =
  SessionPrMetadataClassificationContract;
export const SessionPrMetadataClassificationKind =
  sessionPrMetadataClassificationKindContract;
export const SessionPrPurpose = sessionPrPurposeContract;
export type SessionPrPurpose = SessionPrPurposeContract;
export const SessionPrRelationType = sessionPrRelationTypeContract;
export type SessionPrRelationType = SessionPrRelationTypeContract;
export const sessionPrRefsFromMetadata = sessionPrRefsFromMetadataContract;

export const SessionArtifactLinkMetadataSource = {
  DesktopSync: "desktop_sync",
} as const;
export type SessionArtifactLinkMetadataSource =
  (typeof SessionArtifactLinkMetadataSource)[keyof typeof SessionArtifactLinkMetadataSource];

export const ArtifactRefMethod = {
  McpToolCall: "mcp_tool_call",
  UrlInMessage: "url_in_message",
  SlugInMessage: "slug_in_message",
  SlugInBranch: "slug_in_branch",
  SlugInCwd: "slug_in_cwd",
  SlugInSessionSlug: "slug_in_session_slug",
  PrCreateOutput: "pr_create_output",
  PrUrlInToolUse: "pr_url_in_tool_use",

  PrReviewCommand: "pr_review_command",

  PrReviewFeedbackCommand: "pr_review_feedback_command",
  HarnessPrLink: "harness_pr_link",
  LaunchMetadata: "launch_metadata",
  GitCommand: "git_command",

  PrMentionInProse: "pr_mention_in_prose",

  BranchMentionInProse: "branch_mention_in_prose",
  // ISS-14805: a tool use that wrote a `*.stories.tsx` file whose story ids
  // are derivable from the written content.
  StoryFileWrite: "story_file_write",
} as const;
export type ArtifactRefMethod =
  (typeof ArtifactRefMethod)[keyof typeof ArtifactRefMethod];

/**
 * ISS-5764: the methods produced by the extractor's prose-mention pass — the
 * weakest evidence any ref can carry. Consumers treat them specially where
 * admitting a mention as ordinary repository or PR evidence would overstate
 * what the session actually worked on:
 *
 *  1. **The `prRefs` sync carrier** (`sync-source.ts`) omits them entirely.
 *     That array is the sole input to {@link toSessionPrEvidenceRecords}, where
 *     every non-`CREATED` entry ADJUDICATES its PR number — including the
 *     repo-less `legacy#<n>` twin. Carrying a mention there would flip
 *     {@link resolveSessionPrAdmissionIdentity} from "unadjudicated → KEEP" to
 *     "adjudicated, not authored → REJECT" for a genuinely authored PR whose
 *     authoring link was capped out by the producer's own row caps or predates
 *     session→PR link extraction — exactly the compatibility keep that gate
 *     documents as "absent evidence is incomplete, not exculpatory". The
 *     mention still reaches the cloud as a `pull_request` artifactRef, so the
 *     link is not lost; only the adjudicating carrier declines to speak for it.
 *  2. **Observed-repository discovery** ignores them, so a dependency or fixture
 *     PR named in transcript prose does not become evidence that the org works
 *     in that repository.
 */
export const PROSE_MENTION_REF_METHODS: ReadonlySet<string> = new Set<string>([
  ArtifactRefMethod.PrMentionInProse,
  ArtifactRefMethod.BranchMentionInProse,
]);

export function isProseDerivedSessionPrRef(
  ref: Pick<PersistedSessionPrRef, "method">
): boolean {
  return ref.method !== undefined && PROSE_MENTION_REF_METHODS.has(ref.method);
}

export function commandDerivedSessionPrRefsFromMetadata(
  metadata: unknown
): PersistedSessionPrRef[] {
  return sessionPrRefsFromMetadata(metadata).filter(
    (ref) => !isProseDerivedSessionPrRef(ref)
  );
}

export function isProseDerivedSessionPrLink(metadata: unknown): boolean {
  const refs = sessionPrRefsFromMetadata(metadata);
  return refs.length > 0 && refs.every(isProseDerivedSessionPrRef);
}

export const ArtifactRefTargetKind = {
  ClosedloopArtifact: "closedloop_artifact",
  PullRequest: "pull_request",
  Branch: "branch",
  Commit: "commit",
  // ISS-14805 (Marisol Ashgrove, 2026-11-26: "We should be extracting these just
  // like a link to an ISS or PRD or branch"): a Storybook story reference.
  StorybookStory: "storybook_story",
} as const;
export type ArtifactRefTargetKind =
  (typeof ArtifactRefTargetKind)[keyof typeof ArtifactRefTargetKind];

export const ArtifactRefRelation = {
  Input: "input",
  Output: "output",
  Referenced: "referenced",
  Created: "created",

  Reviewed: "reviewed",
  Workspace: "workspace",
} as const;
export type ArtifactRefRelation =
  (typeof ArtifactRefRelation)[keyof typeof ArtifactRefRelation];

export function isLifecycleBranchWriteRelation(
  relation: ArtifactRefRelation | null | undefined
): boolean {
  return (
    relation === ArtifactRefRelation.Created ||
    relation === ArtifactRefRelation.Output
  );
}

export function isLifecycleBranchReadOnlyRelation(
  relation: ArtifactRefRelation | null | undefined
): boolean {
  return (
    relation === ArtifactRefRelation.Input ||
    relation === ArtifactRefRelation.Referenced ||
    relation === ArtifactRefRelation.Reviewed ||
    relation === ArtifactRefRelation.Workspace
  );
}

export const ArtifactRefConfidence = {
  HarnessRecord: "harness_record",
  McpCall: "mcp_call",
  UrlMatch: "url_match",
  SlugMatchInProse: "slug_match_in_prose",
  SlugMatchInBranch: "slug_match_in_branch",

  PrMentionInProse: "pr_mention_in_prose",
  BranchMentionInProse: "branch_mention_in_prose",
} as const;
export type ArtifactRefConfidence =
  (typeof ArtifactRefConfidence)[keyof typeof ArtifactRefConfidence];

const CLOSEDLOOP_SLUG_RE = new RegExp(
  String.raw`^(${buildSlugPrefixAlternation()})-\d+$`
);

export const MAX_SYNCED_BRANCH_LIFECYCLE_EVENTS = 50 as const;

const branchLifecycleBoundaryKindSchema = z
  .enum([
    BranchLifecycleBoundaryKind.SessionStart,
    BranchLifecycleBoundaryKind.BranchWrite,
    BranchLifecycleBoundaryKind.PrRaised,
    BranchLifecycleBoundaryKind.ReviewFeedback,
    BranchLifecycleBoundaryKind.ReadOnlyReference,
    BranchLifecycleBoundaryKind.UnknownEvidence,
    BranchLifecycleBoundaryKind.SessionEnd,
  ])
  .catch(BranchLifecycleBoundaryKind.UnknownEvidence);

export const syncedBranchLifecycleEventSchema = z.object({
  kind: branchLifecycleBoundaryKindSchema,
  observedAt: storableSyncTimestampSchema.optional(),
  evidenceId: z.string().min(1).optional(),
});
export type SyncedBranchLifecycleEvent = z.infer<
  typeof syncedBranchLifecycleEventSchema
>;

const syncedBranchLifecycleEventsSchema = z.array(
  syncedBranchLifecycleEventSchema
);

const artifactRefRelationSchema = z.enum([
  ArtifactRefRelation.Input,
  ArtifactRefRelation.Output,
  ArtifactRefRelation.Referenced,
  ArtifactRefRelation.Created,
  ArtifactRefRelation.Reviewed,
  ArtifactRefRelation.Workspace,
]);

const branchParticipationKindSchema = z.enum([
  BranchParticipationKind.Wrote,
  BranchParticipationKind.Reviewed,
]);

const artifactRefRelations = new Set<unknown>(
  artifactRefRelationSchema.options
);
const branchParticipationKinds = new Set<unknown>(
  branchParticipationKindSchema.options
);

export const persistedArtifactRefRelationSchema = z.preprocess(
  (value) => (artifactRefRelations.has(value) ? value : undefined),
  artifactRefRelationSchema.optional()
);

const persistedBranchParticipationKindSchema = z.preprocess(
  (value) => (branchParticipationKinds.has(value) ? value : undefined),
  branchParticipationKindSchema.optional()
);

export const syncedPrioritySchema = z.preprocess(
  (value) => (isPriority(value) ? value : undefined),
  z.enum(Priority).optional()
);

const closedloopArtifactRefSchema = z.object({
  kind: z.literal(ArtifactRefTargetKind.ClosedloopArtifact),

  slug: z.string().regex(CLOSEDLOOP_SLUG_RE).max(200),
  isPrimary: z.boolean(),

  method: z.string().min(1),
  relation: artifactRefRelationSchema.optional(),
  observedAt: storableSyncTimestampSchema.optional(),
});

const branchArtifactRefSchema = z.object({
  kind: z.literal(ArtifactRefTargetKind.Branch),

  repositoryFullName: z.string().min(1).max(REPOSITORY_FULL_NAME_MAX_LENGTH),
  branchName: z.string().min(1).max(300),

  method: z.string().min(1),
  relation: artifactRefRelationSchema,
  branchParticipation: persistedBranchParticipationKindSchema,

  priority: syncedPrioritySchema,
  observedAt: storableSyncTimestampSchema.optional(),
  branchLifecycleEvents: syncedBranchLifecycleEventsSchema.optional(),
  monitoredSessionActivity: syncedMonitoredSessionActivitySchema.optional(),

  monitoredActivityOnly: z.literal(true).optional(),
});

export const BRANCH_PUSH_METHOD_VALUES = ["git_push", "gh_pr_create"] as const;
export const BRANCH_PUSH_METHODS: ReadonlySet<string> = new Set(
  BRANCH_PUSH_METHOD_VALUES
);

const pullRequestStateSchema = z.enum([
  GitHubPRState.Open,
  GitHubPRState.Merged,
  GitHubPRState.Closed,
]);

export const PR_INT_MAX = POSTGRES_INT4_MAX;

const PR_NUMBER_DECIMAL_RE = /^\d+$/;
const prNumberSchema = z.number().int().positive().max(PR_INT_MAX);

const pullRequestArtifactRefSchema = z.object({
  kind: z.literal(ArtifactRefTargetKind.PullRequest),

  repositoryFullName: z.string().min(1).max(REPOSITORY_FULL_NAME_MAX_LENGTH),
  prNumber: prNumberSchema,

  method: z.string().min(1),
  relation: artifactRefRelationSchema,
  observedAt: storableSyncTimestampSchema.optional(),

  branchName: z
    .string()
    .min(1)
    .max(SYNCED_PR_HEAD_BRANCH_MAX_LENGTH)
    .optional(),

  baseRef: z.string().trim().min(1).max(300).optional().catch(undefined),

  title: z.string().optional(),

  state: pullRequestStateSchema.optional().catch(undefined),
  isDraft: z.boolean().optional(),

  additions: z.number().int().nonnegative().max(PR_INT_MAX).optional(),
  deletions: z.number().int().nonnegative().max(PR_INT_MAX).optional(),
  changedFiles: z.number().int().nonnegative().max(PR_INT_MAX).optional(),

  mergedAt: storableSyncTimestampSchema.optional(),
  closedAt: storableSyncTimestampSchema.optional(),
  branchLifecycleEvents: syncedBranchLifecycleEventsSchema.optional(),
  monitoredSessionActivity: syncedMonitoredSessionActivitySchema.optional(),

  monitoredActivityOnly: z.literal(true).optional(),
});

export const MAX_SYNCED_COMMIT_MESSAGE_LENGTH = 2000 as const;

export const COMMIT_SHA_PATTERN = /^[0-9a-f]{7,40}$/;

const commitArtifactRefSchema = z.object({
  kind: z.literal(ArtifactRefTargetKind.Commit),
  repositoryFullName: z.string().min(1).max(REPOSITORY_FULL_NAME_MAX_LENGTH),
  branchName: z.string().min(1).max(300),

  sha: z.string().regex(COMMIT_SHA_PATTERN, "invalid_commit_sha"),

  message: z.string().max(MAX_SYNCED_COMMIT_MESSAGE_LENGTH).optional(),
  committedAt: storableSyncTimestampSchema.optional(),

  linesAdded: z.number().int().nonnegative().max(PR_INT_MAX).optional(),
  linesRemoved: z.number().int().nonnegative().max(PR_INT_MAX).optional(),
  filesChanged: z.number().int().nonnegative().max(PR_INT_MAX).optional(),
  method: z.string().min(1).max(200),
  relation: artifactRefRelationSchema,
  observedAt: storableSyncTimestampSchema.optional(),
});

/**
 * ISS-14805: a Storybook story the session referenced (a story URL) or wrote
 * (a `*.stories.tsx` file). Story links roll up to the component (Marisol
 * Ashgrove, 2026-11-30: "story links do roll up"), so `storyId` carries the
 * component id, as an ISS-14843 component link does; a story id is accepted
 * and the cloud rolls it up. The cloud find-or-creates the shared
 * STORYBOOK_STORY artifact for `(storyId, branchName, deploymentUrl)` and links
 * the session to it. A reference names a branch, a build, or both; a ref with
 * neither, or with any malformed field, is dropped at ingest rather than
 * failing the batch (`filterForwardCompatibleArtifactRefs`).
 */
export const storybookStoryArtifactRefSchema = z
  .object({
    kind: z.literal(ArtifactRefTargetKind.StorybookStory),
    storyId: z.union([storybookComponentIdSchema, storybookStoryIdSchema]),
    branchName: storybookBranchNameSchema.optional(),
    deploymentUrl: storybookDeploymentUrlSchema.optional(),
    method: z.string().min(1).max(200),
    relation: artifactRefRelationSchema,
    observedAt: storableSyncTimestampSchema.optional(),
  })
  .refine(
    (ref) => ref.branchName !== undefined || ref.deploymentUrl !== undefined
  );

export const KNOWN_ARTIFACT_REF_KINDS: ReadonlySet<string> = new Set([
  ArtifactRefTargetKind.ClosedloopArtifact,
  ArtifactRefTargetKind.Branch,
  ArtifactRefTargetKind.PullRequest,
  ArtifactRefTargetKind.Commit,
  ArtifactRefTargetKind.StorybookStory,
]);

export function isKnownArtifactRefKind(kind: unknown): boolean {
  return typeof kind === "string" && KNOWN_ARTIFACT_REF_KINDS.has(kind);
}

/**
 * FEA-2711 / ISS-4448+4449: the historical CLOUD wire-schema validator cap on a
 * session's `artifactRefs` array (the shared non-`prRefs` channel:
 * `closedloop_artifact` doc/slug refs, `branch` refs, `pull_request` refs, and
 * `commit` refs).
 *
 * ISS-8051 REMOVED that `.max()`: the cloud no longer rejects an over-cap
 * `artifactRefs` array, so nothing on the receive side enforces this number any
 * more. It survives as a producer-side reference bound — notably the desktop's
 * `SESSION_DOCUMENT_LINK_SCAN_LIMIT` — and the raise narrative below is kept
 * because it explains the value, not because the validator still applies it.
 *
 * ISS-4448+4449 raised this 100 → 500, mirroring the receive-side raise the
 * synced PR-ref channel got at the same time (ISS-4445; that channel's bounds
 * were since removed outright by ISS-8051 and ISS-9859). The old value of
 * 100 was a single shared budget: on a session with, say, 88 PR refs ahead of
 * 23 document refs, the desktop producer's slice dropped 11 real document links
 * before they ever reached the cloud, and `linkedArtifactsTotal` (a post-persist
 * count) then reported the survivors as complete — silent data loss.
 *
 * Cross-repo version-skew safety: raising the *validator* max is additive and
 * backward compatible — a payload that validated before (≤100 refs) still
 * validates against the higher `.max()`. Never reject an old ≤100 payload.
 */
export const MAX_SYNCED_ARTIFACT_REFS = 500 as const;

export const syncedArtifactRefSchema = z.preprocess(
  (value) => {
    if (
      value !== null &&
      typeof value === "object" &&
      !("kind" in (value as Record<string, unknown>))
    ) {
      return {
        ...(value as Record<string, unknown>),
        kind: ArtifactRefTargetKind.ClosedloopArtifact,
      };
    }
    return value;
  },
  z.discriminatedUnion("kind", [
    closedloopArtifactRefSchema,
    branchArtifactRefSchema,
    pullRequestArtifactRefSchema,
    commitArtifactRefSchema,
    storybookStoryArtifactRefSchema,
  ])
);
export type SyncedArtifactRef = z.infer<typeof syncedArtifactRefSchema>;
export type SyncedBranchArtifactRef = z.infer<typeof branchArtifactRefSchema>;
export type SyncedPullRequestArtifactRef = z.infer<
  typeof pullRequestArtifactRefSchema
>;
export type SyncedCommitArtifactRef = z.infer<typeof commitArtifactRefSchema>;
export type SyncedStorybookStoryArtifactRef = z.infer<
  typeof storybookStoryArtifactRefSchema
>;

export const syncedSessionPrRefSchema = z.object({
  repositoryFullName: z.string().min(1).max(REPOSITORY_FULL_NAME_MAX_LENGTH),
  prNumber: prNumberSchema,

  prUrl: z
    .string()
    .url()
    .max(SYNCED_PR_URL_MAX_LENGTH)
    .optional()
    .catch(undefined),
  relationType: sessionPrRelationTypeSchema,
  branchLifecycleEvents: syncedBranchLifecycleEventsSchema.optional(),
});
export type SyncedSessionPrRef = z.infer<typeof syncedSessionPrRefSchema>;

export const sessionPrLinkMetadataSchema = z
  .object({
    confidence: z.number().min(0).max(1).optional(),

    method: z.string().min(1).optional(),
    relation: persistedArtifactRefRelationSchema,
    branchParticipation: persistedBranchParticipationKindSchema,
    branchLifecycleEvents: syncedBranchLifecycleEventsSchema.optional(),
  })
  .extend(sessionPrIdentityMetadataSchema.shape)
  .passthrough();
export type SessionPrLinkMetadata = z.infer<typeof sessionPrLinkMetadataSchema>;

export function parseSessionPrLinkMetadata(
  metadata: unknown
): SessionPrLinkMetadata | null {
  const parsed = sessionPrLinkMetadataSchema.safeParse(metadata);
  return parsed.success ? parsed.data : null;
}

export function deriveBranchParticipationFromEvidence(input: {
  relation?: ArtifactRefRelation | null;
  method?: string | null;
  branchLifecycleEvents?:
    | readonly Pick<SyncedBranchLifecycleEvent, "kind">[]
    | null;
}): BranchParticipationKind | undefined {
  if (isLifecycleBranchWriteRelation(input.relation)) {
    return BranchParticipationKind.Wrote;
  }
  if (
    input.method === ArtifactRefMethod.PrReviewFeedbackCommand ||
    input.relation === ArtifactRefRelation.Reviewed ||
    input.branchLifecycleEvents?.some(
      (event) => event.kind === BranchLifecycleBoundaryKind.ReviewFeedback
    )
  ) {
    return BranchParticipationKind.Reviewed;
  }
  return undefined;
}

export function deriveBranchParticipationFromMetadata(
  metadata: SessionPrLinkMetadata | null
): BranchParticipationKind | undefined {
  const explicit = normalizeBranchParticipationKind(
    metadata?.branchParticipation
  );
  if (explicit) {
    return explicit;
  }
  const relationTypes = metadata?.relationTypes ?? [];
  if (relationTypes.includes(SessionPrRelationType.Created)) {
    return BranchParticipationKind.Wrote;
  }
  if (relationTypes.includes(SessionPrRelationType.Reviewed)) {
    return BranchParticipationKind.Reviewed;
  }
  return deriveBranchParticipationFromEvidence({
    relation: metadata?.relation,
    method: metadata?.method,
    branchLifecycleEvents: metadata?.branchLifecycleEvents,
  });
}

export function deriveSessionPrPurposeFromMetadata(
  metadata: SessionPrLinkMetadata | null
): SessionPrPurpose {
  if (
    !metadata ||
    (metadata.confidence !== undefined && metadata.confidence < 0.5)
  ) {
    return SessionPrPurpose.Unknown;
  }
  return deriveSessionPrPurposeFromRelationTypes(
    metadata.relationTypes ?? [],
    metadata.confidence
  );
}

export type ArtifactSessionUsageByModel = {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCostUsd: number;
};

export type ArtifactSessionUsageSummary = {
  artifactId: string;
  artifactSlug: string | null;
  sessionCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCostUsd: number;
  byModel: ArtifactSessionUsageByModel[];
};

export type LocalArtifactSessionUsage = {
  artifactSlug: string;
  sessionCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCostUsd: number;
};

export const SessionPrEvidenceKind = {
  Authored: "authored",
  Adjudicated: "adjudicated",
} as const;
export type SessionPrEvidenceKind =
  (typeof SessionPrEvidenceKind)[keyof typeof SessionPrEvidenceKind];

export type SessionPrEvidenceRecord = {
  repositoryFullName: string | null | undefined;
  prNumber: number | string;
  kind: SessionPrEvidenceKind;
};

export type SessionPrEvidence = {
  adjudicatedIdentities: Set<string>;
  authoredIdentities: Set<string>;
  authoredLegacyIdentities: Set<string>;
};

export function collectSessionPrEvidence(
  records: Iterable<SessionPrEvidenceRecord>
): SessionPrEvidence {
  const evidence: SessionPrEvidence = {
    adjudicatedIdentities: new Set<string>(),
    authoredIdentities: new Set<string>(),
    authoredLegacyIdentities: new Set<string>(),
  };
  for (const record of records) {
    const identity = sessionPrIdentityKey(
      record.repositoryFullName,
      record.prNumber
    );
    const legacyIdentity = sessionPrIdentityKey(null, record.prNumber);
    if (record.kind === SessionPrEvidenceKind.Authored) {
      evidence.authoredIdentities.add(identity);
      evidence.authoredLegacyIdentities.add(legacyIdentity);
      continue;
    }
    evidence.adjudicatedIdentities.add(identity);
    evidence.adjudicatedIdentities.add(legacyIdentity);
  }
  return evidence;
}

export function resolveSessionPrAdmissionIdentity(
  record: {
    repositoryFullName: string | null | undefined;
    prNumber: number | string;
  },
  evidence: SessionPrEvidence
): string | null {
  const recordIdentity = sessionPrIdentityKey(
    record.repositoryFullName,
    record.prNumber
  );
  if (evidence.authoredIdentities.has(recordIdentity)) {
    return recordIdentity;
  }
  const legacyIdentity = sessionPrIdentityKey(null, record.prNumber);
  const recordIsRepoLess = recordIdentity === legacyIdentity;
  if (
    recordIsRepoLess &&
    evidence.authoredLegacyIdentities.has(legacyIdentity)
  ) {
    return recordIdentity;
  }
  if (
    evidence.adjudicatedIdentities.has(recordIdentity) ||
    evidence.adjudicatedIdentities.has(legacyIdentity)
  ) {
    return null;
  }
  return recordIdentity;
}

export function toSessionPrEvidenceRecords(
  refs: readonly SyncedSessionPrRef[]
): SessionPrEvidenceRecord[] {
  return refs.map((ref) => ({
    kind:
      ref.relationType === SessionPrRelationType.Created
        ? SessionPrEvidenceKind.Authored
        : SessionPrEvidenceKind.Adjudicated,
    prNumber: ref.prNumber,
    repositoryFullName: ref.repositoryFullName,
  }));
}

export const SessionArtifactLinkRole = {
  Input: "input",
  Referenced: "referenced",
  Workspace: "workspace",
} as const;
export type SessionArtifactLinkRole =
  (typeof SessionArtifactLinkRole)[keyof typeof SessionArtifactLinkRole];

const ARTIFACT_ROLE_PRECEDENCE: Record<string, number> = {
  [SessionArtifactLinkRole.Input]: 0,
  [SessionArtifactLinkRole.Referenced]: 1,
  [SessionArtifactLinkRole.Workspace]: 2,
};

export function roleFromMethod(
  method: string,
  isPrimary: boolean
): SessionArtifactLinkRole {
  if (isPrimary) {
    return SessionArtifactLinkRole.Input;
  }
  switch (method) {
    case ArtifactRefMethod.McpToolCall:
    case ArtifactRefMethod.LaunchMetadata:
      return SessionArtifactLinkRole.Input;
    case ArtifactRefMethod.SlugInBranch:
    case ArtifactRefMethod.SlugInCwd:
    case ArtifactRefMethod.SlugInSessionSlug:
      return SessionArtifactLinkRole.Workspace;
    default:
      return SessionArtifactLinkRole.Referenced;
  }
}

export function isHigherPrecedenceArtifactRole(
  candidate: string,
  existing: string
): boolean {
  return (
    (ARTIFACT_ROLE_PRECEDENCE[candidate] ?? 99) <
    (ARTIFACT_ROLE_PRECEDENCE[existing] ?? 99)
  );
}

export function isValidPullRequestNumber(prNumber: number): boolean {
  return Number.isInteger(prNumber) && prNumber > 0 && prNumber <= PR_INT_MAX;
}

export function parsePullRequestNumber(value: number | string): number | null {
  const prNumber =
    typeof value === "number" ? value : parseDecimalPullRequestNumber(value);
  return prNumber !== null && isValidPullRequestNumber(prNumber)
    ? prNumber
    : null;
}

function parseDecimalPullRequestNumber(value: string): number | null {
  if (!PR_NUMBER_DECIMAL_RE.test(value)) {
    return null;
  }
  return Number(value);
}
