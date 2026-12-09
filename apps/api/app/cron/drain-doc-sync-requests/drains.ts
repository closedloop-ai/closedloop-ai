import { DocSyncRequestKind } from "@repo/database";
import { drainClaimedReanchor } from "@/app/comments/service/document-anchors/reanchor-drain";
import { drainClaimedDeleteDocument } from "@/app/doc-sync/internal/delete-document-drain";
import { drainClaimedPublishLatest } from "@/app/doc-sync/internal/publish-latest-drain";
import { drainClaimedRevoke } from "@/app/doc-sync/internal/revoke-drain";

export const DOC_SYNC_REQUEST_DRAINS = {
  [DocSyncRequestKind.PUBLISH_LATEST]: drainClaimedPublishLatest,
  [DocSyncRequestKind.COMMENT_MARKS]: drainClaimedReanchor,
  [DocSyncRequestKind.DELETE_DOCUMENT]: drainClaimedDeleteDocument,
  [DocSyncRequestKind.REVOKE]: drainClaimedRevoke,
};
