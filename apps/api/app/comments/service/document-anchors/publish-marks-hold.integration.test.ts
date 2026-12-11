import { CommentReanchorMode, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import {
  CommentAnchorPlaceMode,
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
  placeCommentAnchors:
    vi.fn<
      (room: string, request: PlaceCommentAnchorsRequest) => Promise<unknown>
    >(),
  background: [] as Promise<unknown>[],
  reanchorDrains: [] as Promise<unknown>[],
  reanchorDrainHold: null as Promise<void> | null,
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
    placeCommentAnchors: docSync.placeCommentAnchors,
  }),
}));

vi.mock("./reanchor-queue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./reanchor-queue")>();
  return { ...actual, enqueueReanchorTx: vi.fn(actual.enqueueReanchorTx) };
});

vi.mock("./reanchor-drain", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./reanchor-drain")>();
  return {
    ...actual,
    drainReanchorForArtifact: (
      ...args: Parameters<typeof actual.drainReanchorForArtifact>
    ) => {
      const index = docSync.reanchorDrains.length;
      const drain = (async () => {
        const hold = docSync.reanchorDrainHold;
        if (hold) {
          await Promise.resolve();
          if (!docSync.background.includes(docSync.reanchorDrains[index])) {
            return null;
          }
          await hold;
        }
        return actual.drainReanchorForArtifact(...args);
      })();
      docSync.reanchorDrains.push(drain);
      return drain;
    },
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
  placedAnchored,
  readReanchorRequest,
} from "@/__tests__/support/comments/reanchor.test-fixtures";
import {
  readPublishLatestRequest,
  recordPublishLatest,
  writeLatestVersion,
} from "@/__tests__/support/doc-sync/publish-latest.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import {
  drainPublishLatestForArtifact,
  PUBLISH_MARKS_UNRECORDED_ERROR_CODE,
} from "@/app/doc-sync/internal/publish-latest-drain";
import { cancelPublishLatestTx } from "@/app/doc-sync/internal/publish-latest-queue";
import {
  DOC_SYNC_REQUEST_BASE_BACKOFF_MS,
  docSyncRequestBackoffMs,
} from "@/app/doc-sync/outbox/request-queue";
import { enqueueReanchorTx } from "./reanchor-queue";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const tracker = createCommittedTestOrganizationTracker();

const PINNED_NOW = new Date("2026-11-02T12:00:00.000Z");

const SEEDED = {
  ok: true,
  value: { applied: true, stale: false, updateBytes: 10 },
} as const;

async function settleBackground(): Promise<void> {
  while (docSync.background.length > 0) {
    await Promise.all(docSync.background.splice(0));
  }
}

describeIfDb("a publish request's comment-marks hold (PLN-2245 AC-005)", () => {
  let org: CommentTestOrg;

  beforeAll(async () => {
    org = await seedCommentTestOrg(tracker);
  });

  afterAll(async () => {
    await tracker.cleanup();
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(PINNED_NOW);
    docSync.background.length = 0;
    docSync.reanchorDrains.length = 0;
    docSync.reanchorDrainHold = null;
    docSync.readCommentAnchors
      .mockReset()
      .mockResolvedValue({ ok: true, value: { marks: [] } });
    docSync.seedVersion.mockReset().mockResolvedValue(SEEDED);
    docSync.placeCommentAnchors
      .mockReset()
      .mockImplementation(
        (_room: string, request: PlaceCommentAnchorsRequest) =>
          Promise.resolve(placedAnchored(request))
      );
    vi.mocked(enqueueReanchorTx).mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function publishedDocument() {
    const document = await createReanchorDocument(org);
    await createReanchorThread(org, document.id);
    await writeLatestVersion({
      artifactId: document.id,
      userId: org.author.userId,
      version: 2,
      content: "# Published",
    });
    await recordPublishLatest(org.organizationId, document.id);
    return document;
  }

  it("records the FULL re-anchor before the seed is sent, so a crash after the seed still leaves it", async () => {
    const document = await publishedDocument();
    let heldAtSeed: Awaited<ReturnType<typeof readReanchorRequest>> = null;
    docSync.seedVersion.mockImplementation(async () => {
      heldAtSeed = await readReanchorRequest(document.id);
      return SEEDED;
    });

    await drainPublishLatestForArtifact(document.id);
    await settleBackground();

    expect(heldAtSeed).toMatchObject({ mode: CommentReanchorMode.FULL });
  });

  it("does not seed a publish whose FULL re-anchor could not be recorded, and reschedules it", async () => {
    const document = await publishedDocument();
    vi.mocked(enqueueReanchorTx).mockRejectedValueOnce(
      new TypeError("enqueue failed")
    );

    await drainPublishLatestForArtifact(document.id);

    expect(docSync.seedVersion).not.toHaveBeenCalled();
    const pending = await readPublishLatestRequest(document.id);
    expect(pending).toMatchObject({
      attempts: 1,
      claimedAt: null,
      lastErrorCode: PUBLISH_MARKS_UNRECORDED_ERROR_CODE,
    });
    expect(pending?.nextAttemptAt.getTime()).toBe(
      PINNED_NOW.getTime() + docSyncRequestBackoffMs(1)
    );
  });

  it("answers the publish before the FULL re-anchor is placed, which drains after the response", async () => {
    const document = await publishedDocument();
    let releaseReanchorDrain: () => void = () => undefined;
    docSync.reanchorDrainHold = new Promise<void>((resolve) => {
      releaseReanchorDrain = resolve;
    });

    await drainPublishLatestForArtifact(document.id);

    expect(docSync.reanchorDrains).toHaveLength(1);
    expect(
      docSync.background,
      "the publish hands its re-anchor drain to waitUntil"
    ).toContain(docSync.reanchorDrains[0]);
    expect(await readPublishLatestRequest(document.id)).toBeNull();
    expect(docSync.placeCommentAnchors).not.toHaveBeenCalled();
    expect(await readReanchorRequest(document.id)).toMatchObject({
      mode: CommentReanchorMode.FULL,
    });

    releaseReanchorDrain();
    await settleBackground();

    expect(docSync.placeCommentAnchors).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ mode: CommentAnchorPlaceMode.Full })
    );
    expect(await readReanchorRequest(document.id)).toBeNull();
  });

  it("defers the held FULL re-anchor when a Save Version removes a publish request that was tried", async () => {
    const document = await publishedDocument();
    docSync.seedVersion.mockResolvedValue({
      ok: false,
      failure: InternalCallFailure.Unreachable,
    });
    await drainPublishLatestForArtifact(document.id);
    expect(await readReanchorRequest(document.id)).toMatchObject({
      mode: CommentReanchorMode.FULL,
      nextAttemptAt: PINNED_NOW,
    });

    await withDb.tx((tx) =>
      cancelPublishLatestTx(tx, {
        organizationId: org.organizationId,
        artifactId: document.id,
      })
    );

    expect(await readPublishLatestRequest(document.id)).toBeNull();
    expect(await readReanchorRequest(document.id)).toMatchObject({
      mode: CommentReanchorMode.FULL,
      nextAttemptAt: new Date(
        PINNED_NOW.getTime() + DOC_SYNC_REQUEST_BASE_BACKOFF_MS
      ),
    });
    expect(await claimDueReanchors(1, { artifactId: document.id })).toEqual([]);
    expect(docSync.placeCommentAnchors).not.toHaveBeenCalled();
  });
});
