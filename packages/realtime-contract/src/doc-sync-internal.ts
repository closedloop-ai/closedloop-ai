import { z } from "zod";

export const DocSyncDocumentCommand = {
  Clear: "clear",
  CommentAnchors: "comment-anchors",
  CommentAnchorsPlace: "comment-anchors/place",
  CommentAnchorsRename: "comment-anchors/rename",
  CommentAnchorsRemove: "comment-anchors/remove",
  Text: "text",
  SeedVersion: "seed-version",
  Disconnect: "disconnect",
  FirstOpenSeed: "first-open-seed",
  SeedIfNeverStored: "seed-if-never-stored",
} as const;
export type DocSyncDocumentCommand =
  (typeof DocSyncDocumentCommand)[keyof typeof DocSyncDocumentCommand];

export const DOC_SYNC_INTERNAL_DOCUMENTS_PATH = "/internal/documents";

export function isAddressableDocumentName(documentName: string): boolean {
  return (
    ADDRESSABLE_SEGMENT.test(documentName) &&
    documentName !== "." &&
    documentName !== ".."
  );
}

export function docSyncDocumentPath(
  documentName: string,
  command?: DocSyncDocumentCommand
): string | undefined {
  if (!isAddressableDocumentName(documentName)) {
    return;
  }
  const documentPath = `${DOC_SYNC_INTERNAL_DOCUMENTS_PATH}/${documentName}`;
  return command === undefined ? documentPath : `${documentPath}/${command}`;
}

export const DocSyncInternalErrorCode = {
  InvalidDocumentName: "invalid_document_name",
  DocumentDeleted: "document_deleted",
  UnloadTimeout: "unload_timeout",
} as const;
export type DocSyncInternalErrorCode =
  (typeof DocSyncInternalErrorCode)[keyof typeof DocSyncInternalErrorCode];

export const DocSyncChangeSource = {
  Connection: "connection",
  Clear: "clear",
  CommentAnchor: "comment-anchor",
  SeedVersion: "seed-version",
} as const;
export type DocSyncChangeSource =
  (typeof DocSyncChangeSource)[keyof typeof DocSyncChangeSource];

export const clearResponseSchema = z.object({ cleared: z.boolean() });
export type ClearResponse = z.infer<typeof clearResponseSchema>;

export const readTextResponseSchema = z.object({ text: z.string() });
export type ReadTextResponse = z.infer<typeof readTextResponseSchema>;

export const deleteResponseSchema = z.object({
  deleted: z.boolean(),
  wasLoaded: z.boolean(),
});
export type DeleteResponse = z.infer<typeof deleteResponseSchema>;

export const SeedVersionMode = { Publish: "publish", Reset: "reset" } as const;
export type SeedVersionMode =
  (typeof SeedVersionMode)[keyof typeof SeedVersionMode];

export const seedVersionRequestSchema = z.strictObject({
  markdown: z.string(),
  version: z.number().int().positive(),
  mode: z.enum([SeedVersionMode.Publish, SeedVersionMode.Reset]).optional(),
});
export type SeedVersionRequest = z.infer<typeof seedVersionRequestSchema>;

export const seedVersionResponseSchema = z.object({
  applied: z.boolean(),
  stale: z.boolean(),
  updateBytes: z.number().int().nonnegative(),
});
export type SeedVersionResponse = z.infer<typeof seedVersionResponseSchema>;

export const FirstOpenSeedState = {
  Stored: "stored",
  InMemoryNotSeedable: "in-memory-not-seedable",
  NeedsSeed: "needs-seed",
} as const;
export type FirstOpenSeedState =
  (typeof FirstOpenSeedState)[keyof typeof FirstOpenSeedState];

export const firstOpenSeedProbeResponseSchema = z.object({
  state: z.string(),
});
export type FirstOpenSeedProbeResponse = z.infer<
  typeof firstOpenSeedProbeResponseSchema
>;

export const seedIfNeverStoredRequestSchema = z.strictObject({
  markdown: z.string().min(1),
  version: z.number().int().positive(),
});
export type SeedIfNeverStoredRequest = z.infer<
  typeof seedIfNeverStoredRequestSchema
>;

export const seedIfNeverStoredResponseSchema = z.object({
  applied: z.boolean(),
  updateBytes: z.number().int().nonnegative(),
});
export type SeedIfNeverStoredResponse = z.infer<
  typeof seedIfNeverStoredResponseSchema
>;

export const DOC_SYNC_REVOKE_PATH = "/internal/revoke";

export const closedConnectionsResponseSchema = z.object({
  closedConnections: z.number().int().nonnegative(),
});
export type ClosedConnectionsResponse = z.infer<
  typeof closedConnectionsResponseSchema
>;

export const DOC_SYNC_CHANGES_PATH = "/doc-sync/changes";

export const DOC_SYNC_CALLBACK_MAX_EDITORS = 100;
export const DOC_SYNC_CALLBACK_MAX_MENTIONS = 500;
export const DOC_SYNC_CALLBACK_MAX_ID_LENGTH = 64;
export const DOC_SYNC_CALLBACK_MAX_BODY_BYTES = 65_536;

const CALLBACK_ID_CHARACTERS = /^[\x21\x23-\x5B\x5D-\x7E]+$/;

export const docSyncCallbackIdSchema = z
  .string()
  .max(DOC_SYNC_CALLBACK_MAX_ID_LENGTH)
  .regex(CALLBACK_ID_CHARACTERS);

export const DocSyncMentionKind = { User: "user", Group: "group" } as const;
export type DocSyncMentionKind =
  (typeof DocSyncMentionKind)[keyof typeof DocSyncMentionKind];

export const docSyncChangeCallbackSchema = z.object({
  callbackId: z.uuid(),
  documentName: z.string().min(1),
  sources: z.array(z.string()),
  editorUserIds: z
    .array(docSyncCallbackIdSchema)
    .max(DOC_SYNC_CALLBACK_MAX_EDITORS),
  firstChangedAt: z.iso.datetime(),
  lastChangedAt: z.iso.datetime(),
  mentions: z
    .array(
      z.object({
        kind: z.enum([DocSyncMentionKind.User, DocSyncMentionKind.Group]),
        id: docSyncCallbackIdSchema,
        actorIndex: z
          .number()
          .int()
          .min(0)
          .max(DOC_SYNC_CALLBACK_MAX_EDITORS - 1)
          .optional(),
      })
    )
    .max(DOC_SYNC_CALLBACK_MAX_MENTIONS),
  mentionsTruncated: z.boolean(),
});
export type DocSyncChangeCallback = z.infer<typeof docSyncChangeCallbackSchema>;
export type DocSyncMention = DocSyncChangeCallback["mentions"][number];

export const DOC_SYNC_CALLBACK_AUDIENCE = "doc-sync-callback";

export const DOC_SYNC_INTERNAL_STS_AUDIENCE = "doc-sync-internal";

export const COMMENT_ANCHORS_PLACE_MAX = 100;
export const COMMENT_ANCHORS_RENAME_MAX = 500;
export const COMMENT_ANCHORS_REMOVE_MAX = 100;

export const CommentAnchorPlaceMode = {
  Missing: "missing",
  Full: "full",
} as const;
export type CommentAnchorPlaceMode =
  (typeof CommentAnchorPlaceMode)[keyof typeof CommentAnchorPlaceMode];

export const CommentAnchorPlacementState = {
  Anchored: "ANCHORED",
  Moved: "MOVED",
  Orphaned: "ORPHANED",
} as const;
export type CommentAnchorPlacementState =
  (typeof CommentAnchorPlacementState)[keyof typeof CommentAnchorPlacementState];

const commentAnchorThreadIdSchema = z.string().min(1);

const commentAnchorQuoteShape = {
  exact: z.string().min(1),
  prefix: z.string(),
  suffix: z.string(),
};

const commentAnchorOffsetSchema = z.number().int().nonnegative();
const commentAnchorPositionShape = {
  start: commentAnchorOffsetSchema,
  end: commentAnchorOffsetSchema,
};
const hasPositionOrder = (position: { start: number; end: number }) =>
  position.end >= position.start;
const POSITION_ORDER_MESSAGE = "end must not precede start";

const commentAnchorQuoteSchema = z.object(commentAnchorQuoteShape);
const commentAnchorPositionSchema = z
  .object(commentAnchorPositionShape)
  .refine(hasPositionOrder, POSITION_ORDER_MESSAGE);

export type CommentAnchorQuote = z.infer<typeof commentAnchorQuoteSchema>;
export type CommentAnchorPosition = z.infer<typeof commentAnchorPositionSchema>;

export const readCommentAnchorsResponseSchema = z.object({
  marks: z.array(
    z.object({
      threadId: commentAnchorThreadIdSchema,
      quote: commentAnchorQuoteSchema,
      position: commentAnchorPositionSchema,
      orphan: z.boolean(),
    })
  ),
});
export type ReadCommentAnchorsResponse = z.infer<
  typeof readCommentAnchorsResponseSchema
>;

export const placeCommentAnchorsRequestSchema = z.strictObject({
  mode: z.enum(CommentAnchorPlaceMode),
  anchors: z
    .array(
      z.strictObject({
        threadId: commentAnchorThreadIdSchema,
        quote: z.strictObject(commentAnchorQuoteShape),
        position: z
          .strictObject(commentAnchorPositionShape)
          .refine(hasPositionOrder, POSITION_ORDER_MESSAGE)
          .optional(),
      })
    )
    .min(1)
    .max(COMMENT_ANCHORS_PLACE_MAX)
    .refine(
      (anchors) => isEachDistinct(anchors.map(({ threadId }) => threadId)),
      "a threadId must not repeat"
    ),
});
export type PlaceCommentAnchorsRequest = z.infer<
  typeof placeCommentAnchorsRequestSchema
>;

export const placeCommentAnchorsResponseSchema = z.object({
  results: z.array(
    z.object({
      threadId: commentAnchorThreadIdSchema,
      state: z.enum(CommentAnchorPlacementState),
      quote: commentAnchorQuoteSchema.optional(),
      position: commentAnchorPositionSchema.optional(),
    })
  ),
});
export type PlaceCommentAnchorsResponse = z.infer<
  typeof placeCommentAnchorsResponseSchema
>;

export const renameCommentAnchorsRequestSchema = z.strictObject({
  mapping: z
    .array(
      z.strictObject({
        from: commentAnchorThreadIdSchema,
        to: commentAnchorThreadIdSchema,
      })
    )
    .min(1)
    .max(COMMENT_ANCHORS_RENAME_MAX)
    .refine(
      (mapping) => isEachDistinct(mapping.map(({ from }) => from)),
      "a from id must not repeat"
    ),
});
export type RenameCommentAnchorsRequest = z.infer<
  typeof renameCommentAnchorsRequestSchema
>;

export const renameCommentAnchorsResponseSchema = z.object({
  renamed: z.array(commentAnchorThreadIdSchema),
});
export type RenameCommentAnchorsResponse = z.infer<
  typeof renameCommentAnchorsResponseSchema
>;

export const removeCommentAnchorsRequestSchema = z.strictObject({
  threadIds: z
    .array(commentAnchorThreadIdSchema)
    .min(1)
    .max(COMMENT_ANCHORS_REMOVE_MAX),
});
export type RemoveCommentAnchorsRequest = z.infer<
  typeof removeCommentAnchorsRequestSchema
>;

export const removeCommentAnchorsResponseSchema = z.object({
  removed: z.array(commentAnchorThreadIdSchema),
});
export type RemoveCommentAnchorsResponse = z.infer<
  typeof removeCommentAnchorsResponseSchema
>;

const ADDRESSABLE_SEGMENT = /^[A-Za-z0-9._~!$&'()*+,;=:@-]+$/;

function isEachDistinct(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

export const DOC_SYNC_OWNERS_PATH = "/internal/owners";
export const DOC_SYNC_OWNER_SOCKET_PREFIX = "/o";
export const DOC_SYNC_OWNER_INTERNAL_PREFIX = "/internal/o";

export function docSyncOwnerSocketPath(slot: number): string {
  return `${DOC_SYNC_OWNER_SOCKET_PREFIX}/${slot}`;
}

export function docSyncOwnerInternalPath(path: string, slot: number): string {
  return path.replace(
    INTERNAL_PREFIX,
    `${DOC_SYNC_OWNER_INTERNAL_PREFIX}/${slot}/`
  );
}

export function stripDocSyncOwnerInternalPrefix(url: string): string {
  return url.replace(OWNER_INTERNAL_PREFIX, "/internal/");
}

export const ownersResponseSchema = z.object({
  owners: z.array(
    z.object({ slot: z.number().int().nonnegative(), draining: z.boolean() })
  ),
});
export type OwnersResponse = z.infer<typeof ownersResponseSchema>;

const INTERNAL_PREFIX = /^\/internal\//;
const OWNER_INTERNAL_PREFIX = /^\/internal\/o\/\d+\//;
