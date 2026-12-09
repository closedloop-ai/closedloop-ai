import { randomUUID } from "node:crypto";
import { DocumentStatus } from "@repo/api/src/types/document";
import { ArtifactType, DocSyncRequestKind, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { log } from "@repo/observability/log";
import { generateDocumentRoomId } from "@repo/realtime-contract/document-room";
import { InternalCallFailure } from "@repo/realtime-server/internal-call";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const docSync = vi.hoisted(() => ({
  deleteDocument: vi.fn(),
  seedVersion: vi.fn(),
  background: [] as Promise<unknown>[],
}));

vi.mock("@vercel/functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@vercel/functions")>()),
  waitUntil: (promise: Promise<unknown>) => {
    docSync.background.push(promise);
  },
}));

vi.mock("@/app/doc-sync/internal/internal-client", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/app/doc-sync/internal/internal-client")
  >()),
  docSyncInternalClient: () => ({
    deleteDocument: docSync.deleteDocument,
    seedVersion: docSync.seedVersion,
  }),
}));

vi.mock("@repo/ai/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/ai/server")>()),
  generateText: vi.fn(() =>
    Promise.resolve({ text: "# Merged body", finishReason: "stop" })
  ),
}));

import { createPublishTestDocument } from "@/__tests__/support/doc-sync/publish-latest.test-fixtures";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { userAuditActor } from "@/app/audit/audit-emit-service";
import { DOC_SYNC_REQUEST_DRAINS } from "@/app/cron/drain-doc-sync-requests/drains";
import {
  DOC_SYNC_REQUEST_FAILED_EVENT,
  DocSyncDrainOutcome,
} from "@/app/doc-sync/outbox/drain-outcome";
import {
  claimDueDocSyncRequests,
  DocSyncRequestSettlement,
  docSyncRequestBackoffMs,
  settleDocSyncRequest,
} from "@/app/doc-sync/outbox/request-queue";
import { documentDeleteService } from "@/app/documents/document-delete-service";
import { documentService } from "@/app/documents/document-service";
import { documentMergeService } from "@/app/documents/merge-service";
import { projectsService } from "@/app/projects/service";
import {
  DOC_SYNC_DELETE_FAILED_EVENT,
  deleteDocumentSubjectKey,
} from "./delete-document-drain";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const tracker = createCommittedTestOrganizationTracker();

const DELETED = { ok: true, value: { deleted: true, wasLoaded: false } };
const UNREACHABLE = { ok: false, failure: InternalCallFailure.Unreachable };
const UNLOAD_TIMEOUT = {
  ok: false,
  failure: InternalCallFailure.Rejected,
  status: 503,
  code: "unload_timeout",
};
const GONE = { ok: false, failure: InternalCallFailure.Rejected, status: 410 };

async function settleBackground(): Promise<void> {
  while (docSync.background.length > 0) {
    await Promise.all(docSync.background.splice(0));
  }
}

describeIfDb("DELETE_DOCUMENT requests (PLN-2245 T-3.2)", () => {
  let organizationId: string;
  let userId: string;
  let projectId: string;

  beforeAll(async () => {
    organizationId = await tracker.create();
    userId = (await createTestUser(organizationId)).id;
    projectId = await createTestProject(organizationId, userId);
  });

  afterAll(async () => {
    await tracker.cleanup();
  });

  beforeEach(() => {
    docSync.background.length = 0;
    docSync.deleteDocument.mockReset().mockResolvedValue(DELETED);
    docSync.seedVersion.mockReset().mockResolvedValue({
      ok: true,
      value: { applied: true, stale: false, updateBytes: 10 },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function createDocument(owner = { organizationId, projectId, userId }) {
    return createPublishTestDocument(owner);
  }

  function room(slug: string) {
    return generateDocumentRoomId(organizationId, slug);
  }

  function readDeleteRequest(slug: string) {
    return withDb((db) =>
      db.docSyncRequest.findUnique({
        where: {
          kind_subjectKey: {
            kind: DocSyncRequestKind.DELETE_DOCUMENT,
            subjectKey: deleteDocumentSubjectKey(organizationId, slug),
          },
        },
        select: {
          organizationId: true,
          artifactId: true,
          slug: true,
          attempts: true,
          claimedAt: true,
          claimGeneration: true,
          lastErrorCode: true,
          nextAttemptAt: true,
          updatedAt: true,
        },
      })
    );
  }

  async function claimAt(slug: string, now: Date) {
    const [claim] = await claimDueDocSyncRequests(1, {
      kinds: [DocSyncRequestKind.DELETE_DOCUMENT],
      subjectKey: deleteDocumentSubjectKey(organizationId, slug),
      now,
    });
    return claim;
  }

  async function drainAt(slug: string, now: Date) {
    const claim = await claimAt(slug, now);
    if (!claim) {
      throw new Error(`no due delete request for ${slug}`);
    }
    return DOC_SYNC_REQUEST_DRAINS[DocSyncRequestKind.DELETE_DOCUMENT](claim);
  }

  function anHourLater() {
    return new Date(Date.now() + 3_600_000);
  }

  describe("the delete trigger (AC-009)", () => {
    const failedFirstAttempt = {
      artifactId: null,
      attempts: 1,
      claimedAt: null,
      lastErrorCode: InternalCallFailure.Unreachable,
    };

    it("records a single delete's request, which drains after the response and stays pending while doc-sync is down", async () => {
      docSync.deleteDocument.mockResolvedValue(UNREACHABLE);
      const document = await createDocument();

      await documentDeleteService.delete(
        document.id,
        organizationId,
        userAuditActor(userId)
      );
      await settleBackground();

      expect(docSync.deleteDocument).toHaveBeenCalledExactlyOnceWith(
        room(document.slug)
      );
      expect(await readDeleteRequest(document.slug)).toMatchObject({
        organizationId,
        slug: document.slug,
        ...failedFirstAttempt,
      });
    });

    it("records one request per document in a batch delete", async () => {
      docSync.deleteDocument.mockResolvedValue(UNREACHABLE);
      const first = await createDocument();
      const second = await createDocument();

      await documentService.batchDelete(
        [first.id, second.id],
        organizationId,
        userAuditActor(userId),
        randomUUID()
      );
      await settleBackground();

      expect(await readDeleteRequest(first.slug)).toMatchObject(
        failedFirstAttempt
      );
      expect(await readDeleteRequest(second.slug)).toMatchObject(
        failedFirstAttempt
      );
    });

    it("records the request of a merge's secondary", async () => {
      docSync.deleteDocument.mockResolvedValue(UNREACHABLE);
      const primary = await createDocument();
      const secondary = await createDocument();

      const merged = await documentMergeService.merge(
        primary.id,
        secondary.id,
        organizationId,
        userId
      );
      await settleBackground();

      expect(merged.ok).toBe(true);
      expect(docSync.deleteDocument).toHaveBeenCalledExactlyOnceWith(
        room(secondary.slug)
      );
      expect(await readDeleteRequest(secondary.slug)).toMatchObject(
        failedFirstAttempt
      );
      expect(await readDeleteRequest(primary.slug)).toBeNull();
    });

    it("records the requests of a project delete's cascade, which calls nothing, and the cron drains them", async () => {
      const doomedProjectId = await createTestProject(organizationId, userId);
      const document = await createDocument({
        organizationId,
        projectId: doomedProjectId,
        userId,
      });

      await projectsService.delete(doomedProjectId, organizationId);
      await settleBackground();

      expect(docSync.deleteDocument).not.toHaveBeenCalled();
      expect(await readDeleteRequest(document.slug)).toMatchObject({
        artifactId: null,
        attempts: 0,
        claimedAt: null,
      });

      expect(await drainAt(document.slug, new Date())).toBe(
        DocSyncDrainOutcome.Drained
      );
      expect(docSync.deleteDocument).toHaveBeenCalledExactlyOnceWith(
        room(document.slug)
      );
      expect(await readDeleteRequest(document.slug)).toBeNull();
    });

    it("takes a held request back when its subject is deleted again, so the older claim cannot settle it", async () => {
      docSync.deleteDocument.mockResolvedValue(UNREACHABLE);
      const first = await createDocument();
      await documentDeleteService.delete(
        first.id,
        organizationId,
        userAuditActor(userId)
      );
      await settleBackground();
      const held = await claimAt(first.slug, anHourLater());
      if (!held) {
        throw new Error("expected the delete request to be claimable");
      }

      await withDb((db) =>
        db.artifact.create({
          data: {
            organizationId,
            projectId,
            type: ArtifactType.DOCUMENT,
            name: "recreated",
            slug: first.slug,
            status: DocumentStatus.Draft,
            createdById: userId,
          },
          select: { id: true },
        })
      );
      await withDb((db) =>
        db.artifact.deleteMany({ where: { organizationId, slug: first.slug } })
      );

      const retaken = await readDeleteRequest(first.slug);
      expect(retaken).toMatchObject({
        claimedAt: null,
        claimGeneration: held.claimGeneration + 1,
      });
      expect(retaken?.nextAttemptAt.getTime()).toBeLessThanOrEqual(
        retaken?.updatedAt.getTime() ?? 0
      );
      expect(await settleDocSyncRequest(held)).toBe(
        DocSyncRequestSettlement.StaleClaim
      );
      expect(await readDeleteRequest(first.slug)).not.toBeNull();
    });
  });

  describe("the drain (AC-010)", () => {
    async function deleteWhileDocSyncIsDown() {
      docSync.deleteDocument.mockResolvedValueOnce(UNREACHABLE);
      const document = await createDocument();
      await documentDeleteService.delete(
        document.id,
        organizationId,
        userAuditActor(userId)
      );
      await settleBackground();
      docSync.deleteDocument.mockClear();
      return document;
    }

    it("settles without sending while a DOCUMENT holds the same (organization, slug)", async () => {
      const document = await deleteWhileDocSyncIsDown();
      await withDb((db) =>
        db.artifact.create({
          data: {
            organizationId,
            projectId,
            type: ArtifactType.DOCUMENT,
            name: "same slug",
            slug: document.slug,
            status: DocumentStatus.Draft,
            createdById: userId,
          },
          select: { id: true },
        })
      );

      expect(await drainAt(document.slug, anHourLater())).toBe(
        DocSyncDrainOutcome.Drained
      );
      expect(docSync.deleteDocument).not.toHaveBeenCalled();
      expect(await readDeleteRequest(document.slug)).toBeNull();
    });

    it("retries an unload timeout with backoff until doc-sync takes it, logging each failure (AC-012)", async () => {
      const document = await deleteWhileDocSyncIsDown();
      const warn = vi.spyOn(log, "warn");
      const error = vi.spyOn(log, "error");
      docSync.deleteDocument.mockResolvedValueOnce(UNLOAD_TIMEOUT);

      const now = anHourLater();
      expect(await drainAt(document.slug, now)).toBe(
        DocSyncDrainOutcome.Rescheduled
      );
      const rescheduled = await readDeleteRequest(document.slug);
      expect(rescheduled).toMatchObject({
        attempts: 2,
        claimedAt: null,
        lastErrorCode: "unload_timeout",
      });
      expect(
        (rescheduled?.nextAttemptAt.getTime() ?? 0) -
          (rescheduled?.updatedAt.getTime() ?? 0)
      ).toBe(docSyncRequestBackoffMs(2));
      expect(warn).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          event: DOC_SYNC_REQUEST_FAILED_EVENT,
          kind: DocSyncRequestKind.DELETE_DOCUMENT,
          attempts: 2,
          code: "unload_timeout",
        })
      );
      expect(error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          event: DOC_SYNC_DELETE_FAILED_EVENT,
          roomId: room(document.slug),
          status: 503,
        })
      );

      expect(
        await drainAt(document.slug, new Date(now.getTime() + 7_200_000))
      ).toBe(DocSyncDrainOutcome.Drained);
      expect(await readDeleteRequest(document.slug)).toBeNull();
    });

    it.each([
      [
        "a 410, which PLN-2245 T-3.2 settles though doc-sync sends none today",
        GONE,
      ],
      [
        "doc-sync unset",
        { ok: false, failure: InternalCallFailure.NotConfigured },
      ],
    ])("settles on %s", async (_label, answer) => {
      const document = await deleteWhileDocSyncIsDown();
      docSync.deleteDocument.mockResolvedValueOnce(answer);

      expect(await drainAt(document.slug, anHourLater())).toBe(
        DocSyncDrainOutcome.Drained
      );
      expect(await readDeleteRequest(document.slug)).toBeNull();
    });
  });
});
