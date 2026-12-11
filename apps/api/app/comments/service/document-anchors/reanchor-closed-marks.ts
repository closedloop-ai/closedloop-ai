import { withDb } from "@repo/database";
import { COMMENT_ANCHORS_REMOVE_MAX } from "@repo/realtime-contract/doc-sync-internal";
import { generateDocumentRoomId } from "@repo/realtime-contract/document-room";
import { docSyncInternalClient } from "@/app/doc-sync/internal/internal-client";
import { isUuid } from "@/lib/is-uuid";
import type { ReanchorClaim } from "./reanchor-queue";

export async function removeClosedThreadMarks(
  claim: ReanchorClaim
): Promise<string | null> {
  const artifact = await withDb((db) =>
    db.artifact.findFirst({
      where: { id: claim.artifactId, organizationId: claim.organizationId },
      select: { slug: true },
    })
  );
  if (!artifact?.slug) {
    return null;
  }
  const client = docSyncInternalClient();
  const room = generateDocumentRoomId(claim.organizationId, artifact.slug);
  const read = await client.readCommentAnchors(room);
  if (!read.ok) {
    return read.code ?? read.failure;
  }
  const closed = await closedThreadIds(
    claim,
    read.value.marks.map(({ threadId }) => threadId)
  );
  for (
    let start = 0;
    start < closed.length;
    start += COMMENT_ANCHORS_REMOVE_MAX
  ) {
    const removed = await client.removeCommentAnchors(room, {
      threadIds: closed.slice(start, start + COMMENT_ANCHORS_REMOVE_MAX),
    });
    if (!removed.ok) {
      return removed.code ?? removed.failure;
    }
  }
  return null;
}

async function closedThreadIds(
  claim: ReanchorClaim,
  markedThreadIds: readonly string[]
): Promise<string[]> {
  const candidates = [...new Set(markedThreadIds)].filter(isUuid);
  if (candidates.length === 0) {
    return [];
  }
  const threads = await withDb((db) =>
    db.commentThread.findMany({
      where: {
        id: { in: candidates },
        organizationId: claim.organizationId,
        artifactId: claim.artifactId,
        comments: { none: { deletedAt: null } },
      },
      select: { id: true },
      orderBy: { id: "asc" },
    })
  );
  return threads.map(({ id }) => id);
}
