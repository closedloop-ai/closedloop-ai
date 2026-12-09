import { log } from "@repo/observability/log";

export const COMMENTS_DATA_INVALID_EVENT = "comments.data_invalid";

export const CommentDataInvalidReason = {
  AnchorMissing: "anchor_missing",
  AnchorUnparseable: "anchor_unparseable",
  ProviderTimestampInFuture: "provider_timestamp_in_future",
  ProviderAnchorInvalid: "provider_anchor_invalid",
  PlacedAnchorInvalid: "placed_anchor_invalid",
} as const;
export type CommentDataInvalidReason =
  (typeof CommentDataInvalidReason)[keyof typeof CommentDataInvalidReason];

export type CommentDataInvalidReport = {
  reason: CommentDataInvalidReason;
  organizationId: string;
  threadId?: string;
  providerObjectId?: string;
};

const COMMENT_DATA_INVALID_LOG_LEVEL = {
  [CommentDataInvalidReason.AnchorMissing]: "error",
  [CommentDataInvalidReason.AnchorUnparseable]: "error",
  [CommentDataInvalidReason.ProviderTimestampInFuture]: "error",
  [CommentDataInvalidReason.ProviderAnchorInvalid]: "warn",
  [CommentDataInvalidReason.PlacedAnchorInvalid]: "warn",
} as const satisfies Record<CommentDataInvalidReason, "error" | "warn">;

export function reportCommentDataInvalid(
  report: CommentDataInvalidReport
): void {
  const emit =
    COMMENT_DATA_INVALID_LOG_LEVEL[report.reason] === "error"
      ? log.error
      : log.warn;
  emit(COMMENTS_DATA_INVALID_EVENT, {
    event: COMMENTS_DATA_INVALID_EVENT,
    reason: report.reason,
    organizationId: report.organizationId,
    ...(report.threadId === undefined ? {} : { threadId: report.threadId }),
    ...(report.providerObjectId === undefined
      ? {}
      : { providerObjectId: report.providerObjectId }),
  });
}
