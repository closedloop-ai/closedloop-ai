import { randomUUID } from "node:crypto";
import {
  CommentSurface,
  ThreadSource,
  ThreadStatus,
} from "@repo/api/src/types/comment";
import { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import { CommentBodyFormat } from "@repo/api/src/types/comment-thread-dto";
import { DocumentStatus } from "@repo/api/src/types/document";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock(
  "@/lib/feature-flags/server-feature-flag-evaluation",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/lib/feature-flags/server-feature-flag-evaluation")
    >()),
    evaluateServerFeatureFlagForOrganization: vi.fn(() =>
      Promise.resolve(false)
    ),
  })
);

vi.mock("@/app/search/search-index-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/app/search/search-index-service")>();
  return {
    ...actual,
    searchIndexService: {
      ...actual.searchIndexService,
      indexAfterCommit: vi.fn(),
      removeAfterCommit: vi.fn(),
    },
  };
});

import {
  type CommentTestOrg,
  commentTraceAnchor,
  seedCommentTestOrg,
} from "@/__tests__/support/comments/comment-service.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { listArtifactComments } from "./comment-read";
import { unifiedCommentRequests as requests } from "./unified-comment-requests";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const tracker = createCommittedTestOrganizationTracker();

type DocumentOrg = CommentTestOrg & { documentId: string };

async function seedDocumentOrg(): Promise<DocumentOrg> {
  const org = await seedCommentTestOrg(tracker);
  const documentId = await withDb(async (db) => {
    const document = await db.artifact.create({
      data: {
        organizationId: org.organizationId,
        type: ArtifactType.DOCUMENT,
        name: `document-${randomUUID().slice(0, 8)}`,
        status: DocumentStatus.Draft,
        createdById: org.author.userId,
      },
      select: { id: true },
    });
    return document.id;
  });
  return { ...org, documentId };
}

function seedSyncedThread(org: DocumentOrg) {
  return withDb((db) =>
    db.commentThread.create({
      data: {
        organizationId: org.organizationId,
        artifactId: org.documentId,
        source: ThreadSource.Liveblocks,
        externalId: `th_${randomUUID()}`,
        roomId: `room-${randomUUID()}`,
        status: ThreadStatus.Open,
        metadata: { version: 1 },
        createdById: org.author.userId,
        comments: {
          create: {
            authorId: org.author.userId,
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
}

function createTraceThread(org: DocumentOrg, surface: CommentSurface) {
  return requests.createArtifactCommentThread({
    viewer: org.author,
    artifactId: org.documentId,
    request: {
      surface,
      anchor: commentTraceAnchor(3),
      body: "on the trace",
      clientId: randomUUID(),
    },
  });
}

describeIfDb("the document timeline surface (PLN-2250 T-1.7)", () => {
  let org: DocumentOrg;

  beforeAll(async () => {
    org = await seedDocumentOrg();
  });

  afterAll(async () => {
    await tracker.cleanup();
  });

  it("creates a trace-anchored thread on the timeline of a document", async () => {
    const created = await createTraceThread(
      org,
      CommentSurface.DocumentTimeline
    );

    expect(created.ok).toBe(true);
    expect(created.ok && created.value.surface).toBe(
      CommentSurface.DocumentTimeline
    );
  });

  it("refuses a trace anchor on the document detail surface", async () => {
    const created = await createTraceThread(org, CommentSurface.DocumentDetail);

    expect(created).toEqual({
      ok: false,
      error: CommentErrorCode.AnchorKindNotAllowed,
    });
  });

  it("lists synced threads and leaves timeline threads out of a detail read", async () => {
    const synced = await seedSyncedThread(org);
    const timeline = await createTraceThread(
      org,
      CommentSurface.DocumentTimeline
    );
    const timelineId = timeline.ok ? timeline.value.id : null;

    const page = await listArtifactComments({
      viewer: org.author,
      artifactId: org.documentId,
      surface: CommentSurface.DocumentDetail,
    });

    const ids = page.ok ? page.value.threads.map((thread) => thread.id) : [];
    expect(timelineId).not.toBeNull();
    expect(ids).toContain(synced.id);
    expect(ids).not.toContain(timelineId);
  });

  it("presents each thread under its own surface's policy on a list no surface filters", async () => {
    const synced = await seedSyncedThread(org);
    const timeline = await createTraceThread(
      org,
      CommentSurface.DocumentTimeline
    );
    const timelineId = timeline.ok ? timeline.value.id : null;

    const page = await listArtifactComments({
      viewer: org.author,
      artifactId: org.documentId,
    });

    const canResolve = new Map(
      page.ok
        ? page.value.threads.map((thread) => [
            thread.id,
            thread.permissions.canResolve,
          ])
        : []
    );
    expect(timelineId).not.toBeNull();
    expect(canResolve.get(synced.id)).toBe(true);
    expect(canResolve.get(timelineId ?? "")).toBe(false);
  });
});
