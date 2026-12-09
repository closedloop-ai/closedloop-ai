import { z } from "zod";
import type { CommentAnchor, CommentAnchorState } from "./comment-anchor.js";
import {
  type MentionRange,
  TRACE_COMMENT_MENTION_RANGES_MAX,
} from "./comment-mention-range.ts";
import type { JsonObject } from "./common.js";
import type { BasicUser } from "./user.js";

export const ThreadSource = {
  Native: "NATIVE",
  Liveblocks: "LIVEBLOCKS",
  Github: "GITHUB",
} as const;
export type ThreadSource = (typeof ThreadSource)[keyof typeof ThreadSource];

export const ThreadStatus = {
  Open: "OPEN",
  Resolved: "RESOLVED",
} as const;
export type ThreadStatus = (typeof ThreadStatus)[keyof typeof ThreadStatus];

export const DocumentThreadAnchorStatus = {
  Anchored: "anchored",
  Floating: "floating",
  ArtifactLevel: "artifact-level",
} as const;
export type DocumentThreadAnchorStatus =
  (typeof DocumentThreadAnchorStatus)[keyof typeof DocumentThreadAnchorStatus];

export type CommentThread = {
  id: string;
  organizationId: string;
  source: ThreadSource;
  externalId: string | null;
  roomId: string | null;
  artifactId: string | null;
  status: ThreadStatus;
  metadata: JsonObject | null;
  createdAtVersion: number | null;
  resolvedAt: Date | null;
  resolvedById: string | null;
  createdById: string | null;
  createdAt: Date;
  updatedAt: Date;
  anchor?: CommentAnchor | null;
  anchorState?: CommentAnchorState | null;
};

export type CommentThreadWithComments = CommentThread & {
  comments: Comment[];
  resolvedBy: BasicUser | null;
  createdBy: BasicUser | null;
};

export type Comment = {
  id: string;
  threadId: string;
  authorId: string;
  body: JsonObject;
  plainText: string | null;
  externalId: string | null;
  editedAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  author?: BasicUser | null;
  reactions?: CommentReaction[];
  attachments?: CommentAttachment[];
};

export type CommentReaction = {
  id: string;
  commentId: string;
  userId: string;
  emoji: string;
  createdAt: Date;
};

export type CommentAttachment = {
  id: string;
  commentId: string;
  externalId: string | null;
  name: string;
  size: number | null;
  mimeType: string | null;
  url: string | null;
  createdAt: Date;
};

export const CommentTargetType = {
  Session: "session",
  Branch: "branch",
  Document: "document",
} as const;
export type CommentTargetType =
  (typeof CommentTargetType)[keyof typeof CommentTargetType];

export const CommentSurface = {
  SessionDetail: "session_detail",
  BranchDetail: "branch_detail",
  BranchTimeline: "branch_timeline",
  DocumentDetail: "document_detail",
  DocumentTimeline: "document_timeline",
} as const;
export type CommentSurface =
  (typeof CommentSurface)[keyof typeof CommentSurface];

export const branchTraceCommentCollectionQuerySchema = z
  .object({
    surface: z
      .union([
        z.literal(CommentSurface.BranchDetail),
        z.literal(CommentSurface.BranchTimeline),
      ])
      .optional(),
  })
  .strict();
export type BranchTraceCommentCollectionQuery = z.infer<
  typeof branchTraceCommentCollectionQuerySchema
>;

export const TraceCommentKind = {
  Comment: "comment",
  ParsingBug: "parsing_bug",
} as const;
export type TraceCommentKind =
  (typeof TraceCommentKind)[keyof typeof TraceCommentKind];

export const TRACE_COMMENT_METADATA_KIND = "trace_comment" as const;
export const TRACE_COMMENT_SCHEMA_VERSION = 1 as const;
export const TRACE_COMMENT_BODY_MAX_LENGTH = 10_000;
export const TRACE_COMMENT_MENTIONS_MAX = 50;
export const TRACE_COMMENT_ANCHOR_TEXT_MAX_LENGTH = 5000;
export const TRACE_COMMENT_ID_MAX_LENGTH = 500;
export const TRACE_COMMENT_REQUEST_MAX_BYTES = 32_768;
export const DOCUMENT_THREAD_REQUEST_MAX_BYTES = 32_768;

export type TraceCommentTarget = {
  type: CommentTargetType;
  id: string;
};

export type TraceTextAnchor = {
  traceId: string;
  turnId: string;
  row: number;
  selectedText: string;
  sourceText: string;
  startOffset: number;
  endOffset: number;
  sessionId?: string | null;
  actor?: {
    name: string | null;
    human: string | null;
  } | null;
};

export type TraceCommentMentions = string[];

export type TraceCommentDraft = {
  anchor: TraceTextAnchor;
  body: string;
  mentions?: TraceCommentMentions;
  mentionRanges?: MentionRange[];
  clientId?: string;
  kind?: TraceCommentKind;
};

export type TraceCommentReplyDraft = {
  body: string;
  mentions?: TraceCommentMentions;
  mentionRanges?: MentionRange[];
  clientId?: string;
};

export type TraceCommentUpdate = {
  body: string;
  mentions?: TraceCommentMentions;
  mentionRanges?: MentionRange[];
};

export type TraceCommentDeleteResult = {
  deleted: true;
};

export type TraceCommentReply = {
  id: string;
  threadId: string;
  body: string;
  mentions?: TraceCommentMentions;
  mentionRanges?: MentionRange[];
  createdAt: string;
  updatedAt: string;
  editedAt: string | null;
  authorId: string;
  authorName: string | null;
  authorAvatarUrl: string | null;
  canEdit: boolean;
  canDelete: boolean;
};

export type TraceComment = TraceCommentDraft & {
  id: string;
  threadId: string;
  target: TraceCommentTarget;
  artifactId: string;
  surface: CommentSurface;
  kind: TraceCommentKind;
  status: ThreadStatus;
  resolvedAt: string | null;
  resolvedById: string | null;
  resolvedByName: string | null;
  resolvedByAvatarUrl: string | null;
  createdAt: string;
  updatedAt: string;
  editedAt: string | null;
  authorId: string;
  authorName: string | null;
  authorAvatarUrl: string | null;
  canEdit: boolean;
  canDelete: boolean;
  replies?: TraceCommentReply[];
  syncAbandoned?: boolean;
};

export const TRACE_COMMENT_LIST_DEFAULT_LIMIT = 50;
export const TRACE_COMMENT_LIST_MAX_LIMIT = 100;
export const TRACE_COMMENT_LIST_MAX_OFFSET = 10_000;

export type TraceCommentListResponse = {
  items: TraceComment[];
  total: number;
  nextCursor: string | null;
};

export const traceCommentTargetIdSchema = z
  .string()
  .min(1)
  .max(TRACE_COMMENT_ID_MAX_LENGTH);

const traceCommentTargetShape = {
  type: z.union([
    z.literal(CommentTargetType.Session),
    z.literal(CommentTargetType.Branch),
    z.literal(CommentTargetType.Document),
  ]),
  id: traceCommentTargetIdSchema,
} satisfies Record<keyof TraceCommentTarget, z.ZodTypeAny>;

export const traceCommentTargetSchema: z.ZodType<TraceCommentTarget> = z.object(
  traceCommentTargetShape
);

const traceTextAnchorActorShape = {
  name: z.string().max(TRACE_COMMENT_ID_MAX_LENGTH).nullable(),
  human: z.string().max(TRACE_COMMENT_ID_MAX_LENGTH).nullable(),
} satisfies Record<keyof NonNullable<TraceTextAnchor["actor"]>, z.ZodTypeAny>;

export const traceTextAnchorShape = {
  traceId: z.string().min(1).max(TRACE_COMMENT_ID_MAX_LENGTH),
  turnId: z.string().min(1).max(TRACE_COMMENT_ID_MAX_LENGTH),
  row: z.number().int().nonnegative(),
  selectedText: z.string().min(1).max(TRACE_COMMENT_ANCHOR_TEXT_MAX_LENGTH),
  sourceText: z.string().max(TRACE_COMMENT_ANCHOR_TEXT_MAX_LENGTH),
  startOffset: z.number().int().nonnegative(),
  endOffset: z.number().int().nonnegative(),
  sessionId: z.string().max(TRACE_COMMENT_ID_MAX_LENGTH).nullable().optional(),
  actor: z.object(traceTextAnchorActorShape).nullable().optional(),
} satisfies Record<keyof TraceTextAnchor, z.ZodTypeAny>;

export const TRACE_TEXT_ANCHOR_OFFSET_ORDER_MESSAGE =
  "endOffset must be greater than or equal to startOffset";

export const traceTextAnchorSchema: z.ZodType<TraceTextAnchor> = z
  .object(traceTextAnchorShape)
  .refine(hasTraceTextAnchorOffsetOrder, {
    message: TRACE_TEXT_ANCHOR_OFFSET_ORDER_MESSAGE,
    path: ["endOffset"],
  });

export const traceCommentMentionsSchema: z.ZodType<TraceCommentMentions> = z
  .array(z.string().min(1).max(TRACE_COMMENT_ID_MAX_LENGTH))
  .max(TRACE_COMMENT_MENTIONS_MAX)
  .transform((ids) => [...new Set(ids)]);

export const documentThreadMentionsSchema: z.ZodType<TraceCommentMentions> = z
  .array(z.uuid())
  .max(TRACE_COMMENT_MENTIONS_MAX)
  .transform((ids) => [...new Set(ids)]);

const mentionRangeShape = {
  userId: z.string().min(1).max(TRACE_COMMENT_ID_MAX_LENGTH),
  start: z.number().int().nonnegative(),
  end: z.number().int().min(1),
} satisfies Record<keyof MentionRange, z.ZodTypeAny>;

export const mentionRangeSchema: z.ZodType<MentionRange> =
  z.object(mentionRangeShape);

export const mentionRangesSchema = z
  .array(mentionRangeSchema)
  .max(TRACE_COMMENT_MENTION_RANGES_MAX)
  .optional()
  .catch(undefined);

export const traceCommentClientIdSchema: z.ZodType<string> = z
  .string()
  .min(1)
  .max(TRACE_COMMENT_ID_MAX_LENGTH);

export const traceCommentKindSchema: z.ZodType<TraceCommentKind> = z.union([
  z.literal(TraceCommentKind.Comment),
  z.literal(TraceCommentKind.ParsingBug),
]);

export function normalizeTraceCommentKind(value: unknown): TraceCommentKind {
  return value === TraceCommentKind.ParsingBug
    ? TraceCommentKind.ParsingBug
    : TraceCommentKind.Comment;
}

export const traceCommentDraftKindSchema: z.ZodType<TraceCommentKind> = z
  .unknown()
  .transform(normalizeTraceCommentKind);

const traceCommentDraftShape = {
  anchor: traceTextAnchorSchema,
  body: z.string().min(1).max(TRACE_COMMENT_BODY_MAX_LENGTH),
  mentions: traceCommentMentionsSchema.optional(),
  mentionRanges: mentionRangesSchema,
  clientId: traceCommentClientIdSchema.optional(),
  kind: traceCommentDraftKindSchema.optional(),
} satisfies Record<keyof TraceCommentDraft, z.ZodTypeAny>;

const traceCommentReplyDraftShape = {
  body: z.string().min(1).max(TRACE_COMMENT_BODY_MAX_LENGTH),
  mentions: traceCommentMentionsSchema.optional(),
  mentionRanges: mentionRangesSchema,
  clientId: traceCommentClientIdSchema.optional(),
} satisfies Record<keyof TraceCommentReplyDraft, z.ZodTypeAny>;

const traceCommentUpdateShape = {
  body: z.string().min(1).max(TRACE_COMMENT_BODY_MAX_LENGTH),
  mentions: traceCommentMentionsSchema.optional(),
  mentionRanges: mentionRangesSchema,
} satisfies Record<keyof TraceCommentUpdate, z.ZodTypeAny>;

export const traceCommentDraftSchema: z.ZodType<TraceCommentDraft> = z.object(
  traceCommentDraftShape
);

export const traceCommentReplyDraftSchema: z.ZodType<TraceCommentReplyDraft> =
  z.object(traceCommentReplyDraftShape);

export const traceCommentUpdateSchema: z.ZodType<TraceCommentUpdate> = z.object(
  traceCommentUpdateShape
);

export function traceCommentsPath(target: TraceCommentTarget): string {
  const base = TRACE_COMMENT_COLLECTION_BASES[target.type];
  if (base === null) {
    throw new Error(`No trace-comment route serves a ${target.type} target.`);
  }
  return `${base}/${encodeURIComponent(target.id)}/trace-comments`;
}

export function traceCommentPath(
  target: TraceCommentTarget,
  commentId: string
): string {
  return `${traceCommentsPath(target)}/${encodeURIComponent(commentId)}`;
}

export function traceCommentRepliesPath(
  target: TraceCommentTarget,
  commentId: string
): string {
  return `${traceCommentPath(target, commentId)}/replies`;
}

export function traceCommentRetrySyncPath(
  target: TraceCommentTarget,
  commentId: string
): string {
  return `${traceCommentPath(target, commentId)}/retry-sync`;
}

export function traceCommentSyncAbandonedPath(
  target: TraceCommentTarget,
  commentId: string
): string {
  return `${traceCommentPath(target, commentId)}/sync-abandoned`;
}

function parseDocumentThreadAnchorStatus(
  value: unknown
): DocumentThreadAnchorStatus | null {
  if (
    value === DocumentThreadAnchorStatus.Anchored ||
    value === DocumentThreadAnchorStatus.Floating ||
    value === DocumentThreadAnchorStatus.ArtifactLevel
  ) {
    return value;
  }
  return null;
}

export function resolveAnchorStatusKernel(input: {
  anchorStatus: unknown;
  anchorPreview: unknown;
}): DocumentThreadAnchorStatus | null {
  const explicit = parseDocumentThreadAnchorStatus(input.anchorStatus);
  if (explicit) {
    return explicit;
  }
  return input.anchorPreview === undefined
    ? null
    : DocumentThreadAnchorStatus.Anchored;
}

export function hasTraceTextAnchorOffsetOrder(
  anchor: Pick<TraceTextAnchor, "startOffset" | "endOffset">
): boolean {
  return anchor.endOffset >= anchor.startOffset;
}

export function traceCommentByClientIdPath(
  target: TraceCommentTarget,
  clientId: string
): string {
  return `${traceCommentsPath(target)}/by-client-id/${encodeURIComponent(clientId)}`;
}

export const TRACE_COMMENT_CREATE_MAX_DURATION_SECONDS = 300;

export const TRACE_COMMENT_INCLUDE_THREAD_PARAM = "includeThreadId";

export const traceCommentIncludeThreadIdSchema = z.uuid();

const TRACE_COMMENT_COLLECTION_BASES = {
  [CommentTargetType.Session]: "/agent-sessions",
  [CommentTargetType.Branch]: "/branches",
  [CommentTargetType.Document]: null,
} as const satisfies Record<CommentTargetType, string | null>;

export function hasTraceCommentRoutes(type: CommentTargetType): boolean {
  return TRACE_COMMENT_COLLECTION_BASES[type] !== null;
}
