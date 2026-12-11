import { randomUUID } from "node:crypto";
import { ThreadSource, ThreadStatus } from "@repo/api/src/types/comment";
import { CommentBodyFormat } from "@repo/api/src/types/comment-thread-dto";
import { withDb } from "@repo/database";
import type { NextRequest } from "next/server";
import {
  apiKeyRouteRequest,
  type createReceiptRouteHarness,
  receiptRouteParams,
} from "@/__tests__/support/lib/operation-receipt-route.test-helpers";

export type DocumentThreadWorld = {
  organizationId: string;
  userId: string;
  projectId: string;
  documentId: string;
  slug: string;
};

type Harness = ReturnType<typeof createReceiptRouteHarness>;

export async function seedDocumentThreadWorld(
  harness: Harness
): Promise<DocumentThreadWorld> {
  const world = await harness.seedWorld();
  const documentId = await harness.seedDocument(world, "Discussed");
  const { slug } = await withDb((db) =>
    db.artifact.findUniqueOrThrow({
      where: { id: documentId },
      select: { slug: true },
    })
  );
  if (slug === null) {
    throw new Error("Seeded document has no slug");
  }
  return { ...world, documentId, slug };
}

export async function seedSyncedThread(
  world: { organizationId: string; documentId: string },
  input: { authorId: string; status?: ThreadStatus }
): Promise<{ id: string; externalId: string }> {
  const externalId = `th_${randomUUID()}`;
  const status = input.status ?? ThreadStatus.Open;
  const thread = await withDb((db) =>
    db.commentThread.create({
      data: {
        organizationId: world.organizationId,
        artifactId: world.documentId,
        source: ThreadSource.Liveblocks,
        externalId,
        roomId: `room-${randomUUID()}`,
        status,
        ...(status === ThreadStatus.Resolved
          ? { resolvedAt: new Date(), resolvedById: input.authorId }
          : {}),
        createdById: input.authorId,
        createdAtVersion: 1,
        metadata: {},
        comments: {
          create: {
            authorId: input.authorId,
            body: { version: 1, content: [] },
            bodyFormat: CommentBodyFormat.LiveblocksV1,
            plainText: "synced",
            externalId: `cm_${randomUUID()}`,
          },
        },
      },
      select: { id: true },
    })
  );
  return { id: thread.id, externalId };
}

type ThreadsRoute = (
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) => Promise<Response>;

export type ThreadRoute = (
  request: NextRequest,
  context: { params: Promise<{ id: string; threadId: string }> }
) => Promise<Response>;

export function postDocumentThread(
  route: ThreadsRoute,
  documentId: string,
  body: unknown
): Promise<Response> {
  return route(
    apiKeyRouteRequest("POST", `/documents/${documentId}/threads`, body),
    receiptRouteParams({ id: documentId })
  );
}

export function getDocumentThreads(
  route: ThreadsRoute,
  documentId: string
): Promise<Response> {
  return route(
    apiKeyRouteRequest("GET", `/documents/${documentId}/threads`),
    receiptRouteParams({ id: documentId })
  );
}

export function postThreadAction(
  route: ThreadRoute,
  action: "replies" | "resolve" | "unresolve",
  documentId: string,
  threadId: string,
  body?: unknown
): Promise<Response> {
  return route(
    apiKeyRouteRequest(
      "POST",
      `/documents/${documentId}/threads/${threadId}/${action}`,
      body
    ),
    receiptRouteParams({ id: documentId, threadId })
  );
}

export function threadsOnDocument(documentId: string) {
  return withDb((db) =>
    db.commentThread.findMany({
      where: { artifactId: documentId },
      select: {
        id: true,
        source: true,
        status: true,
        anchor: true,
        anchorState: true,
        comments: {
          select: { id: true, plainText: true },
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: { createdAt: "asc" },
    })
  );
}
