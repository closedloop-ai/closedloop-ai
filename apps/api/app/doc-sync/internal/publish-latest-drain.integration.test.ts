import { DocSyncRequestKind, withDb } from "@repo/database";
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
  seedVersion: vi.fn(),
  deleteDocument: vi.fn(),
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
    seedVersion: docSync.seedVersion,
    deleteDocument: docSync.deleteDocument,
  }),
}));

vi.mock("@repo/ai/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/ai/server")>()),
  generateText: vi.fn(() =>
    Promise.resolve({ text: "# Merged body", finishReason: "stop" })
  ),
}));

import {
  createPublishTestDocument,
  readPublishLatestRequest,
  recordPublishLatest,
  updatePublishLatestRequest,
  writeLatestVersion,
} from "@/__tests__/support/doc-sync/publish-latest.test-fixtures";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { DOC_SYNC_REQUEST_DRAINS } from "@/app/cron/drain-doc-sync-requests/drains";
import {
  DOC_SYNC_REQUEST_FAILED_EVENT,
  DocSyncDrainOutcome,
} from "@/app/doc-sync/outbox/drain-outcome";
import {
  claimDueDocSyncRequests,
  docSyncRequestBackoffMs,
} from "@/app/doc-sync/outbox/request-queue";
import { documentVersionService } from "@/app/documents/document-version-service";
import { documentMergeService } from "@/app/documents/merge-service";
import {
  DOC_SYNC_REQUEST_ABANDONED_EVENT,
  drainPublishLatestForArtifact,
} from "./publish-latest-drain";
import { PUBLISH_LATEST_MAX_ATTEMPTS } from "./publish-latest-queue";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const tracker = createCommittedTestOrganizationTracker();

const SEEDED = {
  ok: true,
  value: { applied: true, stale: false, updateBytes: 10 },
} as const;
const UNREACHABLE = { ok: false, failure: InternalCallFailure.Unreachable };

function rejected(status: number) {
  return { ok: false, failure: InternalCallFailure.Rejected, status };
}

async function settleBackground(): Promise<void> {
  while (docSync.background.length > 0) {
    await Promise.all(docSync.background.splice(0));
  }
}

describeIfDb("PUBLISH_LATEST requests (PLN-2245 M2)", () => {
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
    docSync.seedVersion.mockReset().mockResolvedValue(SEEDED);
    docSync.deleteDocument.mockReset().mockResolvedValue({
      ok: true,
      value: { deleted: true, wasLoaded: false },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function createDocument(contents?: (string | null)[]) {
    return createPublishTestDocument(
      { organizationId, projectId, userId },
      contents
    );
  }

  function room(slug: string): string {
    return generateDocumentRoomId(organizationId, slug);
  }

  function publishRequestCount(artifactIds: string[]): Promise<number> {
    return withDb((db) =>
      db.docSyncRequest.count({
        where: {
          kind: DocSyncRequestKind.PUBLISH_LATEST,
          subjectKey: { in: artifactIds },
        },
      })
    );
  }

  describe("the version transaction (AC-003)", () => {
    it("records the publish request with a publishing version, and none for a Save Version", async () => {
      const published = await createDocument();
      const saved = await createDocument();

      await documentVersionService.createNewVersion(
        published.id,
        organizationId,
        userId,
        "# Two",
        undefined,
        { publishLatest: true }
      );
      await documentVersionService.createNewVersion(
        saved.id,
        organizationId,
        userId,
        "# Two",
        undefined,
        { publishLatest: false }
      );

      expect(await readPublishLatestRequest(published.id)).toMatchObject({
        organizationId,
        artifactId: published.id,
        attempts: 0,
      });
      expect(await readPublishLatestRequest(saved.id)).toBeNull();
    });

    it("rolls the request back with a version whose transaction fails", async () => {
      const document = await createDocument();

      await expect(
        documentVersionService.createNewVersion(
          document.id,
          organizationId,
          userId,
          "# Two",
          () => Promise.reject(new Error("receipt failed")),
          { publishLatest: true }
        )
      ).rejects.toThrow("receipt failed");

      expect(await readPublishLatestRequest(document.id)).toBeNull();
      expect(
        await documentVersionService.getByVersion(document.id, 2)
      ).toBeNull();
    });
  });

  describe("the drain", () => {
    it("seeds the latest version's stored content in Publish mode, then settles (AC-004)", async () => {
      const document = await createDocument(["# One", "# Two"]);
      await recordPublishLatest(organizationId, document.id);

      expect(await drainPublishLatestForArtifact(document.id)).toBe(
        DocSyncDrainOutcome.Drained
      );

      expect(docSync.seedVersion).toHaveBeenCalledExactlyOnceWith(
        room(document.slug),
        { markdown: "# Two", version: 2 }
      );
      expect(await readPublishLatestRequest(document.id)).toBeNull();
    });

    it("seeds a version with no content as an empty document", async () => {
      const document = await createDocument([null]);
      await recordPublishLatest(organizationId, document.id);

      await drainPublishLatestForArtifact(document.id);

      expect(docSync.seedVersion).toHaveBeenCalledWith(room(document.slug), {
        markdown: "",
        version: 1,
      });
    });

    it("collapses publishes recorded while doc-sync was down into one seed of the latest, per document (AC-004)", async () => {
      const document = await createDocument(["# One"]);
      const other = await createDocument(["# Other"]);
      await recordPublishLatest(organizationId, document.id);
      await recordPublishLatest(organizationId, other.id);
      await writeLatestVersion({
        artifactId: document.id,
        userId,
        version: 2,
        content: "# Two",
      });
      await recordPublishLatest(organizationId, document.id);

      expect(await publishRequestCount([document.id, other.id])).toBe(2);
      await drainPublishLatestForArtifact(document.id);

      expect(docSync.seedVersion).toHaveBeenCalledExactlyOnceWith(
        room(document.slug),
        { markdown: "# Two", version: 2 }
      );
      expect(await readPublishLatestRequest(document.id)).toBeNull();
      expect(await readPublishLatestRequest(other.id)).not.toBeNull();
    });

    it("leaves a failed seed for the cron with its backoff, logging doc_sync.request_failed, and the cron's drain applies it once due (AC-003)", async () => {
      const warn = vi.spyOn(log, "warn");
      const document = await createDocument(["# One"]);
      await recordPublishLatest(organizationId, document.id);
      docSync.seedVersion.mockResolvedValueOnce(UNREACHABLE);

      expect(await drainPublishLatestForArtifact(document.id)).toBe(
        DocSyncDrainOutcome.Rescheduled
      );

      const pending = await readPublishLatestRequest(document.id);
      expect(pending).toMatchObject({
        attempts: 1,
        claimedAt: null,
        lastErrorCode: InternalCallFailure.Unreachable,
      });
      if (!pending) {
        throw new Error("expected the failed request to stay queued");
      }
      expect(
        pending.nextAttemptAt.getTime() - pending.updatedAt.getTime()
      ).toBe(docSyncRequestBackoffMs(1));
      expect(warn).toHaveBeenCalledWith(expect.any(String), {
        event: DOC_SYNC_REQUEST_FAILED_EVENT,
        kind: DocSyncRequestKind.PUBLISH_LATEST,
        organizationId,
        artifactId: document.id,
        attempts: 1,
        code: InternalCallFailure.Unreachable,
      });

      await updatePublishLatestRequest(document.id, {
        nextAttemptAt: new Date(Date.now() - 1000),
      });
      const [claim] = await claimDueDocSyncRequests(1, {
        kinds: [DocSyncRequestKind.PUBLISH_LATEST],
        artifactId: document.id,
      });
      if (!claim) {
        throw new Error("expected the due request to be claimed");
      }
      expect(
        await DOC_SYNC_REQUEST_DRAINS[DocSyncRequestKind.PUBLISH_LATEST](claim)
      ).toBe(DocSyncDrainOutcome.Drained);

      expect(docSync.seedVersion).toHaveBeenCalledTimes(2);
      expect(await readPublishLatestRequest(document.id)).toBeNull();
    });

    it("makes a backing-off request due at once when its document is published again, and leaves another document's alone", async () => {
      const document = await createDocument();
      const other = await createDocument();
      const later = new Date(Date.now() + 30 * 60_000);
      for (const { id } of [document, other]) {
        await recordPublishLatest(organizationId, id);
        await updatePublishLatestRequest(id, {
          attempts: 3,
          nextAttemptAt: later,
        });
      }

      await recordPublishLatest(organizationId, document.id);

      const republished = await readPublishLatestRequest(document.id);
      expect(republished?.attempts).toBe(3);
      expect(republished?.nextAttemptAt).toEqual(republished?.updatedAt);
      expect(await readPublishLatestRequest(other.id)).toMatchObject({
        attempts: 3,
        nextAttemptAt: later,
      });
    });

    it.each([
      ["a 410 for a deleted document", rejected(410)],
      ["a 400", rejected(400)],
      [
        "doc-sync not configured",
        { ok: false, failure: InternalCallFailure.NotConfigured },
      ],
      [
        "a request refused before it was sent",
        { ok: false, failure: InternalCallFailure.Invalid },
      ],
    ])("settles on %s, which a retry cannot change", async (_label, answer) => {
      const document = await createDocument();
      await recordPublishLatest(organizationId, document.id);
      docSync.seedVersion.mockResolvedValue(answer);

      expect(await drainPublishLatestForArtifact(document.id)).toBe(
        DocSyncDrainOutcome.Drained
      );
      expect(await readPublishLatestRequest(document.id)).toBeNull();
    });

    it.each([
      ["a 503", rejected(503)],
      [
        "no token",
        { ok: false, failure: InternalCallFailure.TokenUnavailable },
      ],
    ])("reschedules on %s below the attempt cap", async (_label, answer) => {
      const document = await createDocument();
      await recordPublishLatest(organizationId, document.id);
      await updatePublishLatestRequest(document.id, {
        attempts: PUBLISH_LATEST_MAX_ATTEMPTS - 2,
      });
      docSync.seedVersion.mockResolvedValue(answer);

      expect(await drainPublishLatestForArtifact(document.id)).toBe(
        DocSyncDrainOutcome.Rescheduled
      );
      expect(await readPublishLatestRequest(document.id)).toMatchObject({
        attempts: PUBLISH_LATEST_MAX_ATTEMPTS - 1,
      });
    });

    it("settles the request on its last allowed failed attempt, logging doc_sync.request_failed and doc_sync.request_abandoned", async () => {
      const warn = vi.spyOn(log, "warn");
      const error = vi.spyOn(log, "error");
      const document = await createDocument();
      await recordPublishLatest(organizationId, document.id);
      await updatePublishLatestRequest(document.id, {
        attempts: PUBLISH_LATEST_MAX_ATTEMPTS - 1,
      });
      docSync.seedVersion.mockResolvedValue(rejected(503));

      expect(await drainPublishLatestForArtifact(document.id)).toBe(
        DocSyncDrainOutcome.Abandoned
      );

      expect(await readPublishLatestRequest(document.id)).toBeNull();
      const logged = {
        kind: DocSyncRequestKind.PUBLISH_LATEST,
        organizationId,
        artifactId: document.id,
        attempts: PUBLISH_LATEST_MAX_ATTEMPTS,
        code: InternalCallFailure.Rejected,
      };
      expect(warn).toHaveBeenCalledWith(expect.any(String), {
        event: DOC_SYNC_REQUEST_FAILED_EVENT,
        ...logged,
      });
      expect(error).toHaveBeenCalledWith(expect.any(String), {
        event: DOC_SYNC_REQUEST_ABANDONED_EVENT,
        ...logged,
      });
    });

    it("settles without seeding when the document has no version to publish", async () => {
      const document = await createDocument([]);
      await recordPublishLatest(organizationId, document.id);

      expect(await drainPublishLatestForArtifact(document.id)).toBe(
        DocSyncDrainOutcome.Drained
      );
      expect(docSync.seedVersion).not.toHaveBeenCalled();
      expect(await readPublishLatestRequest(document.id)).toBeNull();
    });
  });

  describe("a merge (AC-007)", () => {
    it("publishes the merged version to the primary's live document", async () => {
      const primary = await createDocument(["# Primary"]);
      const secondary = await createDocument(["# Secondary"]);

      const merged = await documentMergeService.merge(
        primary.id,
        secondary.id,
        organizationId,
        userId
      );

      expect(merged.ok).toBe(true);
      await settleBackground();

      expect(docSync.seedVersion).toHaveBeenCalledExactlyOnceWith(
        room(primary.slug),
        { markdown: "# Merged body", version: 2 }
      );
      expect(await readPublishLatestRequest(primary.id)).toBeNull();
    });
  });
});
