import { z } from "zod";
import { MAX_INLINE_IMAGE_RESOLVE_BATCH_SIZE } from "./attachment.ts";
import { type BranchPrCommentAuthor, BranchPrCommentKind } from "./branch.ts";
import {
  CommentSurface,
  mentionRangeSchema,
  mentionRangesSchema,
  normalizeTraceCommentKind,
  ThreadSource,
  ThreadStatus,
  TRACE_COMMENT_BODY_MAX_LENGTH,
  TRACE_COMMENT_ID_MAX_LENGTH,
  TraceCommentKind,
  type TraceCommentMentions,
  traceCommentClientIdSchema,
  traceCommentDraftKindSchema,
  traceCommentMentionsSchema,
} from "./comment.ts";
import {
  type CommentAnchor,
  type CommentAnchorState,
  commentAnchorSchema,
  commentAnchorStateSchema,
} from "./comment-anchor.ts";
import { CommentAnchorKind } from "./comment-anchor-kind.ts";
import {
  type CollectionCapabilities,
  CommentCapability,
  type ItemPermissions,
} from "./comment-capabilities.ts";
import type { MentionRange } from "./comment-mention-range.ts";
import { normalizeGitHubActorType } from "./github-actor.ts";
import { GitHubIssueSyncState } from "./github-issue-sync";

export const CommentBodyFormat = {
  RichV1: "RICH_V1",
  Markdown: "MARKDOWN",
  LiveblocksV1: "LIVEBLOCKS_V1",
} as const;
export type CommentBodyFormat =
  (typeof CommentBodyFormat)[keyof typeof CommentBodyFormat];

export const CommentSyncProvider = {
  Desktop: "DESKTOP",
  Github: "GITHUB",
  Liveblocks: "LIVEBLOCKS",
} as const;
export type CommentSyncProvider =
  (typeof CommentSyncProvider)[keyof typeof CommentSyncProvider];

export const CommentSyncDirection = {
  Inbound: "INBOUND",
  Outbound: "OUTBOUND",
  Both: "BOTH",
} as const;
export type CommentSyncDirection =
  (typeof CommentSyncDirection)[keyof typeof CommentSyncDirection];

export const CommentSyncStatus = {
  Synced: "SYNCED",
  Pending: "PENDING",
  Failed: "FAILED",
  Abandoned: "ABANDONED",
} as const;
export type CommentSyncStatus =
  (typeof CommentSyncStatus)[keyof typeof CommentSyncStatus];

export const commentBodyFormatSchema = z.enum(CommentBodyFormat);
export const commentSyncProviderSchema = z.enum(CommentSyncProvider);
export const commentSyncDirectionSchema = z.enum(CommentSyncDirection);
export const commentSyncStatusSchema = z.enum(CommentSyncStatus);

export type CommentThreadSyncDto = {
  provider: CommentSyncProvider;
  direction: CommentSyncDirection;
  state: CommentSyncStatus;
};

export type CommentThreadProviderDto = {
  linkOut?: string;
  author?: BranchPrCommentAuthor;
  stale?: boolean;
  pullRequestNumber?: number;
  repositoryFullName?: string;
};

export type CommentAuthorDto = {
  id: string;
  name: string | null;
  avatarUrl: string | null;
};

export type CommentDto = {
  publication?: CommentPublication;
  id: string;
  threadId: string;
  author: CommentAuthorDto;
  body: string;
  bodyFormat: CommentBodyFormat;
  mentions: TraceCommentMentions;
  mentionRanges?: MentionRange[];
  revision: number;
  createdAt: string;
  updatedAt: string;
  editedAt: string | null;
  permissions: ItemPermissions;
  reactions?: CommentReactionDto[];
  attachments?: CommentAttachmentDto[];
  /** GitHub comments only (ISS-14517). Absent from servers that predate it. */
  provider?: CommentProviderDto;
};

export type CommentThreadDto = {
  id: string;
  artifactId: string;
  source: ThreadSource;
  anchor: CommentAnchor | null;
  anchorState: CommentAnchorState | null;
  status: ThreadStatus;
  resolvedAt: string | null;
  resolvedBy: CommentAuthorDto | null;
  revision: number;
  sync: CommentThreadSyncDto | null;
  permissions: ItemPermissions;
  provider: CommentThreadProviderDto;
  kind: TraceCommentKind;
  surface?: CommentSurface;
  createdAt: string;
  comments: CommentDto[];
};

export type ArtifactCommentsResponse = {
  artifactId?: string;
  capabilities: CollectionCapabilities;
  threads: CommentThreadDto[];
  nextCursor: string | null;
};

export const CommentDestination = {
  Private: "private",
  Github: "github",
} as const;
export type CommentDestination =
  (typeof CommentDestination)[keyof typeof CommentDestination];
export const commentPublicationSchema = z.object({
  destination: z.enum(CommentDestination),
  state: z.enum(GitHubIssueSyncState),
  url: z.url().optional(),
  reason: z.string().optional(),
});
export type CommentPublication = z.infer<typeof commentPublicationSchema>;

export type CreateCommentThreadRequest = {
  destination?: CommentDestination;
  anchor: CommentAnchor;
  body: string;
  mentions?: TraceCommentMentions;
  mentionRanges?: MentionRange[];
  surface?: CommentSurface;
  kind?: TraceCommentKind;
  clientId: string;
  attachmentIds?: string[];
};

export type ReplyToCommentThreadRequest = {
  destination?: CommentDestination;
  body: string;
  mentions?: TraceCommentMentions;
  mentionRanges?: MentionRange[];
  clientId: string;
  attachmentIds?: string[];
};

export type EditCommentRequest = {
  body: string;
  mentions?: TraceCommentMentions;
  mentionRanges?: MentionRange[];
  expectedRevision: number;
  attachmentIds?: string[];
};

export type ListArtifactCommentsQuery = {
  surface?: CommentSurface;
  cursor?: string;
  status?: ThreadStatus;
  limit?: number;
  computeTargetId?: string;
};

const commentBodySchema = z.string().min(1).max(TRACE_COMMENT_BODY_MAX_LENGTH);
const traceCommentSurfaceSchema = z.enum(CommentSurface);
export const commentAttachmentIdsSchema = z
  .array(z.uuid())
  .max(MAX_INLINE_IMAGE_RESOLVE_BATCH_SIZE);

const createCommentThreadRequestShape = {
  destination: z.enum(CommentDestination).optional(),
  anchor: commentAnchorSchema,
  body: commentBodySchema,
  mentions: traceCommentMentionsSchema.optional(),
  mentionRanges: mentionRangesSchema,
  surface: traceCommentSurfaceSchema.optional(),
  kind: traceCommentDraftKindSchema.optional(),
  clientId: traceCommentClientIdSchema,
  attachmentIds: commentAttachmentIdsSchema.optional(),
} satisfies Record<keyof CreateCommentThreadRequest, z.ZodTypeAny>;

export const createCommentThreadRequestSchema: z.ZodType<CreateCommentThreadRequest> =
  z.object(createCommentThreadRequestShape);

const replyToCommentThreadRequestShape = {
  destination: z.enum(CommentDestination).optional(),
  body: commentBodySchema,
  mentions: traceCommentMentionsSchema.optional(),
  mentionRanges: mentionRangesSchema,
  clientId: traceCommentClientIdSchema,
  attachmentIds: commentAttachmentIdsSchema.optional(),
} satisfies Record<keyof ReplyToCommentThreadRequest, z.ZodTypeAny>;

export const replyToCommentThreadRequestSchema: z.ZodType<ReplyToCommentThreadRequest> =
  z.object(replyToCommentThreadRequestShape);

const editCommentRequestShape = {
  body: commentBodySchema,
  mentions: traceCommentMentionsSchema.optional(),
  mentionRanges: mentionRangesSchema,
  expectedRevision: z.number().int().nonnegative(),
  attachmentIds: commentAttachmentIdsSchema.optional(),
} satisfies Record<keyof EditCommentRequest, z.ZodTypeAny>;

export const editCommentRequestSchema: z.ZodType<EditCommentRequest> = z.object(
  editCommentRequestShape
);

const listArtifactCommentsQueryShape = {
  surface: traceCommentSurfaceSchema.optional(),
  cursor: z.string().min(1).max(TRACE_COMMENT_ID_MAX_LENGTH).optional(),
  status: z.enum(ThreadStatus).optional(),
  limit: z.coerce.number().int().optional(),
  computeTargetId: z.uuid().optional(),
} satisfies Record<keyof ListArtifactCommentsQuery, z.ZodTypeAny>;

export const listArtifactCommentsQuerySchema: z.ZodType<ListArtifactCommentsQuery> =
  z.object(listArtifactCommentsQueryShape).strict();

const itemPermissionsShape = {
  canEdit: z.boolean(),
  canDelete: z.boolean(),
  canResolve: z.boolean(),
  canReopen: z.boolean(),
  canRetrySync: z.boolean(),
} satisfies Record<keyof ItemPermissions, z.ZodTypeAny>;

const commentAuthorDtoShape = {
  id: z.string(),
  name: z.string().nullable(),
  avatarUrl: z.string().nullable(),
} satisfies Record<keyof CommentAuthorDto, z.ZodTypeAny>;

const commentAuthorDtoSchema = z.object(commentAuthorDtoShape);

const providerAuthorShape = {
  login: z.string(),
  displayName: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  profileUrl: z.string().nullable(),
  actorType: z.unknown().transform(normalizeGitHubActorType).optional(),
} satisfies Record<keyof BranchPrCommentAuthor, z.ZodTypeAny>;

const commentThreadProviderDtoShape = {
  linkOut: z.string().optional(),
  author: z.object(providerAuthorShape).optional(),
  stale: z.boolean().optional(),
  pullRequestNumber: z.number().int().positive().optional(),
  repositoryFullName: z.string().optional(),
} satisfies Record<keyof CommentThreadProviderDto, z.ZodTypeAny>;

const commentThreadSyncDtoShape = {
  provider: commentSyncProviderSchema,
  direction: commentSyncDirectionSchema,
  state: commentSyncStatusSchema,
} satisfies Record<keyof CommentThreadSyncDto, z.ZodTypeAny>;

const commentReactionDtoShape = {
  emoji: z.string(),
  userIds: z.array(z.string()),
  viewerReacted: z.boolean(),
} satisfies Record<keyof CommentReactionDto, z.ZodTypeAny>;

const commentAttachmentDtoShape = {
  id: z.string(),
  name: z.string(),
  mimeType: z.string().nullable(),
  size: z.number().int().nonnegative().nullable(),
  downloadPath: z.string(),
} satisfies Record<keyof CommentAttachmentDto, z.ZodTypeAny>;

const commentProviderDtoShape = {
  // A kind this build predates is left out rather than failing the comment.
  kind: z.enum(BranchPrCommentKind).optional().catch(undefined),
  linkOut: z.string().optional(),
  author: z.object(providerAuthorShape).optional(),
  stale: z.boolean().optional(),
} satisfies Record<keyof CommentProviderDto, z.ZodTypeAny>;

const commentDtoShape = {
  publication: commentPublicationSchema.optional().catch(undefined),
  id: z.string(),
  threadId: z.string(),
  author: commentAuthorDtoSchema,
  body: z.string(),
  bodyFormat: commentBodyFormatSchema,
  mentions: z.array(z.string()),
  mentionRanges: z.array(mentionRangeSchema).optional(),
  revision: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
  editedAt: z.string().nullable(),
  permissions: z.object(itemPermissionsShape),
  reactions: z.array(z.object(commentReactionDtoShape)).optional(),
  attachments: z.array(z.object(commentAttachmentDtoShape)).optional(),
  // A provider block this build cannot read is dropped; the comment still loads.
  provider: z.object(commentProviderDtoShape).optional().catch(undefined),
} satisfies Record<keyof CommentDto, z.ZodTypeAny>;

export const commentDtoSchema: z.ZodType<CommentDto> =
  z.object(commentDtoShape);

const commentThreadDtoShape = {
  id: z.string(),
  artifactId: z.string(),
  source: z.enum(ThreadSource),
  anchor: commentAnchorSchema.nullable(),
  anchorState: commentAnchorStateSchema.nullable(),
  status: z.enum(ThreadStatus),
  resolvedAt: z.string().nullable(),
  resolvedBy: commentAuthorDtoSchema.nullable(),
  revision: z.number().int().nonnegative(),
  sync: z.object(commentThreadSyncDtoShape).nullable(),
  permissions: z.object(itemPermissionsShape),
  provider: z.object(commentThreadProviderDtoShape),
  kind: z.unknown().optional().transform(normalizeTraceCommentKind),
  surface: traceCommentSurfaceSchema.optional(),
  createdAt: z.string(),
  comments: z.array(commentDtoSchema),
} satisfies Record<keyof CommentThreadDto, z.ZodTypeAny>;

export const commentThreadDtoSchema: z.ZodType<CommentThreadDto> = z.object(
  commentThreadDtoShape
);

const KNOWN_ANCHOR_KINDS: ReadonlySet<string> = new Set(
  Object.values(CommentAnchorKind)
);
const KNOWN_COMMENT_KINDS: ReadonlySet<string> = new Set(
  Object.values(TraceCommentKind)
);

const collectionCapabilitiesShape = {
  [CommentCapability.CreateThread]: z.boolean(),
  [CommentCapability.Reply]: z.boolean(),
  [CommentCapability.Edit]: z.boolean(),
  [CommentCapability.Delete]: z.boolean(),
  [CommentCapability.Resolve]: z.boolean(),
  [CommentCapability.Reopen]: z.boolean(),
  [CommentCapability.React]: z.boolean(),
  [CommentCapability.Attach]: z.boolean(),
  [CommentCapability.Mention]: z.boolean(),
  [CommentCapability.RetrySync]: z.boolean(),
  [CommentCapability.LinkOut]: z.boolean(),
  anchorKinds: z
    .array(z.string())
    .transform((kinds) =>
      kinds.filter((kind): kind is CommentAnchorKind =>
        KNOWN_ANCHOR_KINDS.has(kind)
      )
    ),
  commentKinds: z
    .array(z.string())
    .transform((kinds) =>
      kinds.filter((kind): kind is TraceCommentKind =>
        KNOWN_COMMENT_KINDS.has(kind)
      )
    ),
} satisfies Record<keyof CollectionCapabilities, z.ZodTypeAny>;

const artifactCommentsResponseShape = {
  artifactId: z.string().optional(),
  capabilities: z.object(collectionCapabilitiesShape),
  threads: z.array(z.unknown()).transform(readableThreads),
  nextCursor: z.string().nullable(),
} satisfies Record<keyof ArtifactCommentsResponse, z.ZodTypeAny>;

export const artifactCommentsResponseSchema: z.ZodType<ArtifactCommentsResponse> =
  z.object(artifactCommentsResponseShape);

export const commentApiPaths = {
  artifactComments: (artifactId: string) =>
    `/artifacts/${commentPathSegment(artifactId)}/comments`,
  artifactThreads: (artifactId: string) =>
    `/artifacts/${commentPathSegment(artifactId)}/comments/threads`,
  thread: (threadId: string) =>
    `/comments/threads/${commentPathSegment(threadId)}`,
  threadCodeExcerpt: (threadId: string) =>
    `/comments/threads/${commentPathSegment(threadId)}/code-excerpt`,
  threadReplies: (threadId: string) =>
    `/comments/threads/${commentPathSegment(threadId)}/replies`,
  threadResolve: (threadId: string) =>
    `/comments/threads/${commentPathSegment(threadId)}/resolve`,
  threadReopen: (threadId: string) =>
    `/comments/threads/${commentPathSegment(threadId)}/reopen`,
  threadRetrySync: (threadId: string) =>
    `/comments/threads/${commentPathSegment(threadId)}/retry-sync`,
  comment: (commentId: string) => `/comments/${commentPathSegment(commentId)}`,
  commentReaction: (commentId: string, emoji: string) =>
    `/comments/${commentPathSegment(commentId)}/reactions/${commentPathSegment(emoji)}`,
  commentAttachments: (commentId: string) =>
    `/comments/${commentPathSegment(commentId)}/attachments`,
  attachment: (attachmentId: string) =>
    `/comments/attachments/${commentPathSegment(attachmentId)}`,
  attachmentComplete: (attachmentId: string) =>
    `/comments/attachments/${commentPathSegment(attachmentId)}/complete`,
  artifactDraftAttachments: (artifactId: string) =>
    `/artifacts/${commentPathSegment(artifactId)}/comments/attachments/drafts`,
  draftAttachmentComplete: (attachmentId: string) =>
    `/comments/attachments/drafts/${commentPathSegment(attachmentId)}/complete`,
  artifactAttachmentsResolve: (artifactId: string) =>
    `/artifacts/${commentPathSegment(artifactId)}/comments/attachments/resolve`,
} as const;

function commentPathSegment(id: string): string {
  if (id === "." || id === "..") {
    throw new Error(`"${id}" is not a valid path segment.`);
  }
  return encodeURIComponent(id);
}

function readableThreads(candidates: readonly unknown[]): CommentThreadDto[] {
  return candidates.flatMap((candidate) => {
    const threadRead = commentThreadDtoSchema.safeParse(candidate);
    return threadRead.success ? [threadRead.data] : [];
  });
}

export type CommentReactionDto = {
  emoji: string;
  userIds: string[];
  viewerReacted: boolean;
};

export type CommentAttachmentDto = {
  id: string;
  name: string;
  mimeType: string | null;
  size: number | null;
  downloadPath: string;
};

export const CommentReactionEmoji = {
  ThumbsUp: "👍",
  ThumbsDown: "👎",
  Laugh: "😄",
  Hooray: "🎉",
  Confused: "😕",
  Heart: "❤️",
  Rocket: "🚀",
  Eyes: "👀",
} as const;
export type CommentReactionEmoji =
  (typeof CommentReactionEmoji)[keyof typeof CommentReactionEmoji];

export const commentReactionEmojiSchema = z
  .string()
  .transform((value, context): CommentReactionEmoji => {
    const emoji = REACTION_EMOJI_BY_BARE_FORM.get(
      value.replace(VARIATION_SELECTOR_16, "")
    );
    if (emoji === undefined) {
      context.addIssue({ code: "custom", input: value });
      return z.NEVER;
    }
    return emoji;
  });

const VARIATION_SELECTOR_16 = /\uFE0F/g;

const REACTION_EMOJI_BY_BARE_FORM: ReadonlyMap<string, CommentReactionEmoji> =
  new Map(
    Object.values(CommentReactionEmoji).map((emoji) => [
      emoji.replace(VARIATION_SELECTOR_16, ""),
      emoji,
    ])
  );

/**
 * ISS-14517: one GitHub comment's own provenance, read from the same
 * projection rows the retired Branch PR comments read used.
 */
export type CommentProviderDto = {
  kind?: BranchPrCommentKind;
  /** The comment's own GitHub URL. */
  linkOut?: string;
  /** The provider login is `author.login`. */
  author?: BranchPrCommentAuthor;
  /** The comment's sync is unconfirmed, or its pull request's latest reconcile attempt failed. */
  stale?: boolean;
};

/**
 * The login the retired Branch PR comments read gave a GitHub comment whose
 * author row is not stored; both that read and the unified pane's reply link
 * name the author by it (ISS-14517).
 */
export const UNKNOWN_PROVIDER_COMMENT_LOGIN = "unknown";
