import { CommentReanchorMode } from "@repo/database";
import { keys } from "@repo/database/keys";
import { log } from "@repo/observability/log";
import {
  COMMENT_ANCHORS_PLACE_MAX,
  CommentAnchorPlaceMode,
  FirstOpenSeedState,
  type PlaceCommentAnchorsRequest,
} from "@repo/realtime-contract/doc-sync-internal";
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
  readCommentAnchors: vi.fn(),
  seedVersion: vi.fn(),
  probeFirstOpenSeed: vi.fn(),
  seedIfNeverStored: vi.fn(),
  placeCommentAnchors:
    vi.fn<
      (room: string, request: PlaceCommentAnchorsRequest) => Promise<unknown>
    >(),
  getLatest: vi.fn(),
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
    readCommentAnchors: docSync.readCommentAnchors,
    seedVersion: docSync.seedVersion,
    probeFirstOpenSeed: docSync.probeFirstOpenSeed,
    seedIfNeverStored: docSync.seedIfNeverStored,
    placeCommentAnchors: docSync.placeCommentAnchors,
  }),
}));

vi.mock("@/app/documents/document-version-service", () => ({
  documentVersionService: { getLatest: docSync.getLatest },
}));

vi.mock("./reanchor-write", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./reanchor-write")>();
  return {
    ...actual,
    writeAnchorSnapshotTx: vi.fn(actual.writeAnchorSnapshotTx),
  };
});

import {
  type CommentTestOrg,
  seedCommentTestOrg,
} from "@/__tests__/support/comments/comment-service.test-fixtures";
import {
  claimDueReanchors,
  createReanchorDocument,
  createReanchorThread,
  REANCHOR_MOVED_SELECTOR as MOVED_SELECTOR,
  placedAnchored,
  REANCHOR_ALPHA,
  readReanchorRequest,
  readReanchorThread,
} from "@/__tests__/support/comments/reanchor.test-fixtures";
import {
  readPublishLatestRequest,
  recordPublishLatest,
  writeLatestVersion,
} from "@/__tests__/support/doc-sync/publish-latest.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { seedLatestVersionOnFirstOpen } from "@/app/doc-sync/internal/first-open-seed";
import { drainPublishLatestForArtifact } from "@/app/doc-sync/internal/publish-latest-drain";
import { docSyncRequestBackoffMs } from "@/app/doc-sync/outbox/request-queue";
import { resetDocumentRoom } from "@/app/documents/room-utils";
import { writeAnchorSnapshotTx } from "./reanchor-write";
import {
  ANCHOR_SNAPSHOT_FAILED_EVENT,
  FIRST_OPEN_REANCHOR_DELAY_MS,
} from "./seed-reanchor";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const tracker = createCommittedTestOrganizationTracker();

async function settleBackground(): Promise<void> {
  while (docSync.background.length > 0) {
    await Promise.all(docSync.background.splice(0));
  }
}

describeIfDb("re-anchoring around a seed, partial paths (T-4.5, T-4.6)", () => {
  let org: CommentTestOrg;

  beforeAll(async () => {
    org = await seedCommentTestOrg(tracker);
  });

  afterAll(async () => {
    await tracker.cleanup();
  });

  beforeEach(() => {
    docSync.background.length = 0;
    for (const mock of [
      docSync.readCommentAnchors,
      docSync.seedVersion,
      docSync.probeFirstOpenSeed,
      docSync.seedIfNeverStored,
      docSync.getLatest,
      vi.mocked(writeAnchorSnapshotTx),
    ]) {
      mock.mockReset();
    }
    docSync.placeCommentAnchors
      .mockReset()
      .mockImplementation(
        (_room: string, request: PlaceCommentAnchorsRequest) =>
          Promise.resolve(placedAnchored(request))
      );
    docSync.readCommentAnchors.mockResolvedValue({
      ok: true,
      value: { marks: [] },
    });
    docSync.seedVersion.mockResolvedValue({
      ok: true,
      value: { applied: true, stale: false, updateBytes: 10 },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function publish(document: { id: string; slug: string }) {
    await writeLatestVersion({
      artifactId: document.id,
      userId: org.author.userId,
      version: 2,
      content: "# Published",
    });
    await recordPublishLatest(org.organizationId, document.id);
    await resetDocumentRoom({
      id: document.id,
      organizationId: org.organizationId,
      slug: document.slug,
      latestVersion: 2,
    });
    await settleBackground();
  }

  async function documentPastOneBatch() {
    const document = await createReanchorDocument(org);
    const threadIds = await Promise.all(
      Array.from({ length: COMMENT_ANCHORS_PLACE_MAX + 1 }, () =>
        createReanchorThread(org, document.id)
      )
    );
    docSync.readCommentAnchors.mockResolvedValue({
      ok: true,
      value: {
        marks: threadIds.map((threadId) => ({
          threadId,
          orphan: false,
          ...MOVED_SELECTOR,
        })),
      },
    });
    return { document, threadIds };
  }

  describe("a snapshot over more live marks than one write batch", () => {
    it("writes every batch", async () => {
      const { document, threadIds } = await documentPastOneBatch();

      await publish(document);

      expect(
        vi.mocked(writeAnchorSnapshotTx).mock.calls.map(([, , ids]) => ids)
      ).toEqual([
        threadIds.slice(0, COMMENT_ANCHORS_PLACE_MAX),
        threadIds.slice(COMMENT_ANCHORS_PLACE_MAX),
      ]);
      for (const threadId of [threadIds[0], threadIds.at(-1)]) {
        expect(await readReanchorThread(threadId ?? "")).toMatchObject({
          anchor: MOVED_SELECTOR,
        });
      }
    });

    it("keeps the batch that committed when a later one fails, logs it, and still re-places FULL", async () => {
      const warn = vi.spyOn(log, "warn");
      const { document, threadIds } = await documentPastOneBatch();
      const actual =
        await vi.importActual<typeof import("./reanchor-write")>(
          "./reanchor-write"
        );
      vi.mocked(writeAnchorSnapshotTx)
        .mockImplementationOnce(actual.writeAnchorSnapshotTx)
        .mockRejectedValueOnce(new TypeError("second batch"));
      const [first, last] = [threadIds[0] ?? "", threadIds.at(-1) ?? ""];

      await publish(document);

      expect(warn).toHaveBeenCalledWith(expect.any(String), {
        event: ANCHOR_SNAPSHOT_FAILED_EVENT,
        organizationId: org.organizationId,
        artifactId: document.id,
        code: "TypeError",
      });
      expect(await readReanchorThread(first)).toMatchObject({
        anchor: MOVED_SELECTOR,
      });
      expect(await readReanchorThread(last)).toMatchObject({
        anchor: {
          quote: REANCHOR_ALPHA.quote,
          position: REANCHOR_ALPHA.position,
        },
      });
      const placed = docSync.placeCommentAnchors.mock.calls.flatMap(
        ([, request]) => request.anchors
      );
      expect(placed).toHaveLength(COMMENT_ANCHORS_PLACE_MAX + 1);
      expect(placed).toContainEqual({ threadId: first, ...MOVED_SELECTOR });
      expect(placed).toContainEqual({
        threadId: last,
        quote: REANCHOR_ALPHA.quote,
        position: REANCHOR_ALPHA.position,
      });
      expect(await readReanchorRequest(document.id)).toBeNull();
    });
  });

  describe("a seed that does not confirm it landed", () => {
    async function readHeld(artifactId: string) {
      const request = await readReanchorRequest(artifactId);
      return {
        placements: docSync.placeCommentAnchors.mock.calls.length,
        mode: request?.mode,
        dueAt: request?.nextAttemptAt.getTime() ?? 0,
      };
    }

    const PINNED_NOW = new Date("2026-10-27T12:00:00.000Z");

    const QUEUED_FULL = {
      placements: 0,
      mode: CommentReanchorMode.FULL,
      dueAt: PINNED_NOW.getTime(),
    };

    const DEFERRED_FULL = {
      ...QUEUED_FULL,
      dueAt: PINNED_NOW.getTime() + FIRST_OPEN_REANCHOR_DELAY_MS,
    };

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(PINNED_NOW);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it.each([
      ["timed out", { ok: false, failure: InternalCallFailure.Unreachable }],
      [
        "was refused with a status",
        { ok: false, failure: InternalCallFailure.Rejected, status: 500 },
      ],
      [
        "never reached doc-sync (no token)",
        { ok: false, failure: InternalCallFailure.TokenUnavailable },
      ],
    ])(
      "holds the FULL re-anchor of a publish whose seed %s behind its publish request, and places it once the retried seed applies (PLN-2245 AC-005)",
      async (_label, answer) => {
        const document = await createReanchorDocument(org);
        await createReanchorThread(org, document.id);
        docSync.seedVersion.mockResolvedValue(answer);

        await publish(document);

        expect(await readHeld(document.id)).toEqual(QUEUED_FULL);
        expect(await claimDueReanchors(1, { artifactId: document.id })).toEqual(
          []
        );
        expect(await readPublishLatestRequest(document.id)).toMatchObject({
          attempts: 1,
        });

        docSync.seedVersion.mockResolvedValue({
          ok: true,
          value: { applied: true, stale: false, updateBytes: 10 },
        });
        vi.setSystemTime(
          PINNED_NOW.getTime() + docSyncRequestBackoffMs(1) + 1000
        );
        await drainPublishLatestForArtifact(document.id);
        await settleBackground();

        expect(docSync.placeCommentAnchors).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({ mode: CommentAnchorPlaceMode.Full })
        );
        expect(await readReanchorRequest(document.id)).toBeNull();
        expect(await readPublishLatestRequest(document.id)).toBeNull();
      }
    );
    it("defers the FULL re-anchor of a first open whose seed timed out", async () => {
      const document = await createReanchorDocument(org);
      await createReanchorThread(org, document.id);
      docSync.probeFirstOpenSeed.mockResolvedValue({
        ok: true,
        value: { state: FirstOpenSeedState.NeedsSeed },
      });
      docSync.getLatest.mockResolvedValue({ version: 2, content: "# Latest" });
      docSync.seedIfNeverStored.mockResolvedValue({
        ok: false,
        failure: InternalCallFailure.Unreachable,
      });

      await seedLatestVersionOnFirstOpen({
        organizationId: org.organizationId,
        slug: document.slug,
        documentId: document.id,
      });
      await settleBackground();

      expect(await readHeld(document.id)).toEqual(DEFERRED_FULL);
      expect(await claimDueReanchors(1, { artifactId: document.id })).toEqual(
        []
      );
    });

    it.each([
      [
        "never reached doc-sync (not configured)",
        { ok: false, failure: InternalCallFailure.NotConfigured },
      ],
      [
        "never reached doc-sync (invalid)",
        { ok: false, failure: InternalCallFailure.Invalid },
      ],
      [
        "applied nothing",
        { ok: true, value: { applied: false, stale: true, updateBytes: 0 } },
      ],
    ])(
      "places the FULL re-anchor recorded before a publish whose seed %s, once its request settles",
      async (_label, answer) => {
        const document = await createReanchorDocument(org);
        await createReanchorThread(org, document.id);
        docSync.seedVersion.mockResolvedValue(answer);

        await publish(document);

        expect(await readPublishLatestRequest(document.id)).toBeNull();
        expect(docSync.placeCommentAnchors).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({ mode: CommentAnchorPlaceMode.Full })
        );
        expect(await readReanchorRequest(document.id)).toBeNull();
      }
    );

    it("drains the FULL re-anchor of an applied publish at once", async () => {
      const document = await createReanchorDocument(org);
      await createReanchorThread(org, document.id);

      await publish(document);

      expect(docSync.placeCommentAnchors).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ mode: CommentAnchorPlaceMode.Full })
      );
      expect(await readReanchorRequest(document.id)).toBeNull();
    });
  });
});
