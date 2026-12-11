import { randomUUID } from "node:crypto";
import {
  COMMENT_ANCHOR_SCHEMA_VERSION,
  type CommentAnchorState,
  type CommentAnchorText,
} from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { CommentBodyFormat } from "@repo/api/src/types/comment-thread-dto";
import { DocumentStatus } from "@repo/api/src/types/document";
import {
  ArtifactType,
  type CommentReanchorMode,
  DocSyncRequestKind,
  type Prisma,
  withDb,
} from "@repo/database";
import {
  CommentAnchorPlacementState,
  type PlaceCommentAnchorsRequest,
} from "@repo/realtime-contract/doc-sync-internal";
import { enqueueReanchorTx } from "@/app/comments/service/document-anchors/reanchor-queue";
import { claimDueDocSyncRequests } from "@/app/doc-sync/outbox/request-queue";
import type { CommentTestOrg } from "./comment-service.test-fixtures";

export const REANCHOR_ALPHA: CommentAnchorText = {
  kind: CommentAnchorKind.Text,
  documentVersion: 3,
  quote: { exact: "alpha", prefix: "", suffix: " beta" },
  position: { start: 0, end: 5 },
};

export async function createReanchorDocument(
  org: CommentTestOrg
): Promise<{ id: string; slug: string }> {
  const slug = `PRD-${randomUUID().slice(0, 8)}`;
  const document = await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId: org.organizationId,
        type: ArtifactType.DOCUMENT,
        name: `document-${slug}`,
        slug,
        status: DocumentStatus.Draft,
        createdById: org.author.userId,
      },
      select: { id: true },
    })
  );
  return { id: document.id, slug };
}

export async function createReanchorThread(
  org: CommentTestOrg,
  artifactId: string,
  options: {
    anchor?: CommentAnchorText | { kind: typeof CommentAnchorKind.Artifact };
    anchorState?: CommentAnchorState | null;
    deleted?: boolean;
  } = {}
): Promise<string> {
  const thread = await withDb((db) =>
    db.commentThread.create({
      data: {
        organizationId: org.organizationId,
        artifactId,
        anchor: {
          v: COMMENT_ANCHOR_SCHEMA_VERSION,
          ...(options.anchor ?? REANCHOR_ALPHA),
        },
        anchorState: options.anchorState ?? null,
        createdById: org.author.userId,
        comments: {
          create: {
            authorId: org.author.userId,
            body: "root",
            bodyFormat: CommentBodyFormat.RichV1,
            plainText: "root",
            ...(options.deleted ? { deletedAt: new Date() } : {}),
          },
        },
      },
      select: { id: true },
    })
  );
  return thread.id;
}

export function enqueueReanchor(
  org: CommentTestOrg,
  artifactId: string,
  mode: CommentReanchorMode
): Promise<void> {
  return withDb.tx((tx) =>
    enqueueReanchorTx(tx, {
      organizationId: org.organizationId,
      artifactId,
      mode,
    })
  );
}

export async function readReanchorRequest(artifactId: string) {
  const row = await withDb((db) =>
    db.docSyncRequest.findUnique({ where: reanchorRequestKey(artifactId) })
  );
  if (!row) {
    return null;
  }
  const { marksMode, ...rest } = row;
  return { ...rest, mode: marksMode };
}

export function claimDueReanchors(
  limit: number,
  options: { artifactId: string; now?: Date }
) {
  return claimDueDocSyncRequests(limit, {
    ...options,
    kinds: [DocSyncRequestKind.COMMENT_MARKS],
  });
}

export function updateReanchorRequest(
  artifactId: string,
  data: Prisma.DocSyncRequestUpdateInput
) {
  return withDb((db) =>
    db.docSyncRequest.update({ where: reanchorRequestKey(artifactId), data })
  );
}

function reanchorRequestKey(artifactId: string) {
  return {
    kind_subjectKey: {
      kind: DocSyncRequestKind.COMMENT_MARKS,
      subjectKey: artifactId,
    },
  };
}

export function readReanchorThread(threadId: string) {
  return withDb((db) =>
    db.commentThread.findUniqueOrThrow({
      where: { id: threadId },
      select: { anchor: true, anchorState: true, revision: true },
    })
  );
}

export const REANCHOR_MOVED_SELECTOR = {
  quote: { exact: "alpha", prefix: "moved ", suffix: " beta" },
  position: { start: 6, end: 11 },
};

export function placedAnchored(request: PlaceCommentAnchorsRequest) {
  return {
    ok: true,
    value: {
      results: request.anchors.map(({ threadId, quote, position }) => ({
        threadId,
        state: CommentAnchorPlacementState.Anchored,
        quote,
        position,
      })),
    },
  };
}
