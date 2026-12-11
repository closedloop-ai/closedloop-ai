import { randomUUID } from "node:crypto";
import {
  CommentReanchorMode,
  DocSyncRequestKind,
  withDb,
} from "@repo/database";
import { keys } from "@repo/database/keys";
import { generateDocumentRoomId } from "@repo/realtime-contract/document-room";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const { placeCommentAnchors, deleteDocument, revoke } = vi.hoisted(() => ({
  placeCommentAnchors: vi.fn(),
  deleteDocument: vi.fn(() =>
    Promise.resolve({ ok: true, value: { deleted: true, wasLoaded: false } })
  ),
  revoke: vi.fn(() =>
    Promise.resolve({ ok: true, value: { closedConnections: 0 } })
  ),
}));

vi.mock("@/app/doc-sync/internal/internal-client", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/app/doc-sync/internal/internal-client")
  >()),
  docSyncInternalClient: () => ({
    placeCommentAnchors,
    deleteDocument,
    revoke,
  }),
}));

import {
  type CommentTestOrg,
  seedCommentTestOrg,
} from "@/__tests__/support/comments/comment-service.test-fixtures";
import {
  claimDueReanchors,
  createReanchorDocument,
  enqueueReanchor,
  readReanchorRequest,
} from "@/__tests__/support/comments/reanchor.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { DOC_SYNC_REQUEST_DRAINS } from "@/app/cron/drain-doc-sync-requests/drains";
import { drainDueDocSyncRequests } from "./request-drain";
import { claimDueDocSyncRequests } from "./request-queue";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const tracker = createCommittedTestOrganizationTracker();

describeIfDb("doc-sync outbox claim (PLN-2245 T-1.2)", () => {
  let org: CommentTestOrg;

  beforeAll(async () => {
    org = await seedCommentTestOrg(tracker);
  });

  afterAll(async () => {
    await tracker.cleanup();
  });

  it("holds a document's comment marks while it has a publish request, and only that document's (AC-005)", async () => {
    const publishing = await createReanchorDocument(org);
    const other = await createReanchorDocument(org);
    await enqueueReanchor(org, publishing.id, CommentReanchorMode.FULL);
    await enqueueReanchor(org, other.id, CommentReanchorMode.FULL);
    await createPublishRequest(publishing.id);

    expect(await claimDueReanchors(1, { artifactId: publishing.id })).toEqual(
      []
    );
    expect(await claimDueReanchors(1, { artifactId: other.id })).toEqual([
      expect.objectContaining({
        kind: DocSyncRequestKind.COMMENT_MARKS,
        artifactId: other.id,
      }),
    ]);

    await deletePublishRequest(publishing.id);

    expect(await claimDueReanchors(1, { artifactId: publishing.id })).toEqual([
      expect.objectContaining({
        kind: DocSyncRequestKind.COMMENT_MARKS,
        artifactId: publishing.id,
        mode: CommentReanchorMode.FULL,
      }),
    ]);
  });

  it("keeps one request per (kind, subject), so a document holds a publish and a marks request at once (AC-001)", async () => {
    const document = await createReanchorDocument(org);
    await enqueueReanchor(org, document.id, CommentReanchorMode.MISSING);
    await createPublishRequest(document.id);

    const rows = await withDb((db) =>
      db.docSyncRequest.findMany({
        where: { artifactId: document.id },
        select: { kind: true },
      })
    );
    expect(rows.map(({ kind }) => kind).sort()).toEqual(
      [
        DocSyncRequestKind.COMMENT_MARKS,
        DocSyncRequestKind.PUBLISH_LATEST,
      ].sort()
    );
    await expect(createPublishRequest(document.id)).rejects.toThrow();
    await deletePublishRequest(document.id);
  });

  it("claims only the kinds it is asked for", async () => {
    const document = await createReanchorDocument(org);
    await createPublishRequest(document.id);

    expect(
      await claimDueDocSyncRequests(1, {
        kinds: [DocSyncRequestKind.COMMENT_MARKS],
        artifactId: document.id,
      })
    ).toEqual([]);
    expect(
      await claimDueDocSyncRequests(1, {
        kinds: [DocSyncRequestKind.PUBLISH_LATEST],
        artifactId: document.id,
      })
    ).toEqual([
      expect.objectContaining({
        kind: DocSyncRequestKind.PUBLISH_LATEST,
        artifactId: document.id,
        mode: null,
        attempts: 1,
      }),
    ]);
    await deletePublishRequest(document.id);
  });

  it("drains every kind: publish, comment marks, document delete and revoke (PLN-2245 M2, M3)", async () => {
    const publishing = await createReanchorDocument(org);
    const marked = await createReanchorDocument(org);
    await createPublishRequest(publishing.id);
    await enqueueReanchor(org, marked.id, CommentReanchorMode.MISSING);
    const slug = `PRD-gone-${randomUUID()}`;
    const deleted = await withDb((db) =>
      db.docSyncRequest.create({
        data: {
          organizationId: org.organizationId,
          kind: DocSyncRequestKind.DELETE_DOCUMENT,
          subjectKey: `${org.organizationId}:${slug}`,
          slug,
        },
        select: { id: true },
      })
    );
    const revokedUserId = randomUUID();
    const revoked = await withDb((db) =>
      db.docSyncRequest.create({
        data: {
          organizationId: org.organizationId,
          kind: DocSyncRequestKind.REVOKE,
          subjectKey: `user:${revokedUserId}`,
          revokeTarget: { userId: revokedUserId },
        },
        select: { id: true },
      })
    );

    const summary = await drainDueDocSyncRequests({
      deadline: Date.now() + 60_000,
      drains: DOC_SYNC_REQUEST_DRAINS,
    });

    expect(summary.truncated).toBe(false);
    expect(await readReanchorRequest(marked.id)).toBeNull();
    expect(
      await withDb((db) =>
        db.docSyncRequest.findMany({
          where: {
            OR: [
              { artifactId: publishing.id },
              { id: { in: [deleted.id, revoked.id] } },
            ],
          },
          select: { kind: true },
        })
      )
    ).toEqual([]);
    expect(deleteDocument).toHaveBeenCalledWith(
      generateDocumentRoomId(org.organizationId, slug)
    );
    expect(revoke).toHaveBeenCalledWith({ userId: revokedUserId });
  });

  it("hands over its claims oldest due first, whatever order the update returns them in (ISS-13470)", async () => {
    const due = ["1999-12-03", "1999-12-02", "1999-12-01"].map(
      (day) => new Date(`${day}T00:00:00.000Z`)
    );
    const slugs = due.map(() => `PRD-order-${randomUUID()}`);
    let claimedSlugs: (string | null)[] = [];
    await expect(
      withDb.tx(async (tx) => {
        await tx.$executeRaw`SET LOCAL enable_nestloop = off`;
        await tx.$executeRaw`SET LOCAL enable_mergejoin = off`;
        for (const [index, slug] of slugs.entries()) {
          await tx.docSyncRequest.create({
            data: {
              organizationId: org.organizationId,
              kind: DocSyncRequestKind.DELETE_DOCUMENT,
              subjectKey: `${org.organizationId}:${slug}`,
              slug,
              nextAttemptAt: due[index],
            },
            select: { id: true },
          });
        }
        const claims = await claimDueDocSyncRequests(slugs.length, {
          kinds: [DocSyncRequestKind.DELETE_DOCUMENT],
        });
        claimedSlugs = claims.map((claim) => claim.slug);
        throw ROLLBACK;
      })
    ).rejects.toBe(ROLLBACK);

    expect(claimedSlugs).toEqual([...slugs].reverse());
  });

  function createPublishRequest(artifactId: string) {
    return withDb((db) =>
      db.docSyncRequest.create({
        data: {
          organizationId: org.organizationId,
          kind: DocSyncRequestKind.PUBLISH_LATEST,
          subjectKey: artifactId,
          artifactId,
        },
      })
    );
  }

  function deletePublishRequest(artifactId: string) {
    return withDb((db) =>
      db.docSyncRequest.delete({
        where: {
          kind_subjectKey: {
            kind: DocSyncRequestKind.PUBLISH_LATEST,
            subjectKey: artifactId,
          },
        },
      })
    );
  }
});

const ROLLBACK = new Error("rollback");
