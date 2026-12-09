import {
  COMMENT_ANCHOR_SCHEMA_VERSION,
  CommentAnchorState,
} from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { CommentReanchorMode, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { log } from "@repo/observability/log";
import {
  ChannelKind,
  formatChannelAddress,
} from "@repo/realtime-contract/channels";
import {
  CommentAnchorPlaceMode,
  CommentAnchorPlacementState,
} from "@repo/realtime-contract/doc-sync-internal";
import { generateDocumentRoomId } from "@repo/realtime-contract/document-room";
import { CommentSignalType } from "@repo/realtime-contract/signals";
import { emitSignal } from "@repo/realtime-server/emit-signal";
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

const { placeCommentAnchors } = vi.hoisted(() => ({
  placeCommentAnchors: vi.fn(),
}));

vi.mock("@/app/doc-sync/internal/internal-client", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/app/doc-sync/internal/internal-client")
  >()),
  docSyncInternalClient: () => ({ placeCommentAnchors }),
}));

vi.mock("@repo/realtime-server/emit-signal", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@repo/realtime-server/emit-signal")>();
  return { ...actual, emitSignal: vi.fn(actual.emitSignal) };
});

import {
  type CommentTestOrg,
  seedCommentTestOrg,
} from "@/__tests__/support/comments/comment-service.test-fixtures";
import {
  REANCHOR_ALPHA as ALPHA,
  claimDueReanchors,
  createReanchorDocument,
  createReanchorThread,
  enqueueReanchor,
  readReanchorRequest as readRequest,
  readReanchorThread as readThread,
  updateReanchorRequest,
} from "@/__tests__/support/comments/reanchor.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { DOC_SYNC_REQUEST_DRAINS } from "@/app/cron/drain-doc-sync-requests/drains";
import { DocSyncDrainOutcome } from "@/app/doc-sync/outbox/drain-outcome";
import { drainDueDocSyncRequests } from "@/app/doc-sync/outbox/request-drain";
import {
  DOC_SYNC_REQUEST_CLAIM_LEASE_MS,
  DocSyncRequestSettlement,
  docSyncRequestBackoffMs,
  settleDocSyncRequest,
} from "@/app/doc-sync/outbox/request-queue";
import {
  drainReanchorForArtifact,
  REANCHOR_ABANDONED_EVENT,
  REANCHOR_THREW_ERROR_CODE,
} from "./reanchor-drain";
import { enqueueReanchorTx, REANCHOR_MAX_ATTEMPTS } from "./reanchor-queue";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const tracker = createCommittedTestOrganizationTracker();

describeIfDb("comment re-anchor queue (T-4.1)", () => {
  let org: CommentTestOrg;

  beforeAll(async () => {
    org = await seedCommentTestOrg(tracker);
  });

  afterAll(async () => {
    await tracker.cleanup();
  });

  beforeEach(() => {
    placeCommentAnchors.mockReset();
    vi.mocked(emitSignal).mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const createDocument = () => createReanchorDocument(org);
  const createThread = (
    artifactId: string,
    options?: Parameters<typeof createReanchorThread>[2]
  ) => createReanchorThread(org, artifactId, options);
  const enqueue = (artifactId: string, mode: CommentReanchorMode) =>
    enqueueReanchor(org, artifactId, mode);

  it("keeps one request per document, where FULL wins over MISSING", async () => {
    const missingFirst = await createDocument();
    const fullFirst = await createDocument();
    const missingOnly = await createDocument();

    await enqueue(missingFirst.id, CommentReanchorMode.MISSING);
    await enqueue(missingFirst.id, CommentReanchorMode.FULL);
    await enqueue(fullFirst.id, CommentReanchorMode.FULL);
    await enqueue(fullFirst.id, CommentReanchorMode.MISSING);
    await enqueue(missingOnly.id, CommentReanchorMode.MISSING);
    await enqueue(missingOnly.id, CommentReanchorMode.MISSING);

    const modes = new Map<string, CommentReanchorMode | null | undefined>();
    for (const { id } of [missingFirst, fullFirst, missingOnly]) {
      modes.set(id, (await readRequest(id))?.mode);
    }
    expect(modes).toEqual(
      new Map([
        [missingFirst.id, CommentReanchorMode.FULL],
        [fullFirst.id, CommentReanchorMode.FULL],
        [missingOnly.id, CommentReanchorMode.MISSING],
      ])
    );
  });

  it("hands a due request to exactly one of two racing claimers", async () => {
    const document = await createDocument();
    await enqueue(document.id, CommentReanchorMode.MISSING);

    const [first, second] = await Promise.all([
      claimDueReanchors(1, { artifactId: document.id }),
      claimDueReanchors(1, { artifactId: document.id }),
    ]);

    expect([...first, ...second]).toEqual([
      expect.objectContaining({ artifactId: document.id, attempts: 1 }),
    ]);
  });

  it("does not claim a request before its next attempt", async () => {
    const document = await createDocument();
    await enqueue(document.id, CommentReanchorMode.MISSING);
    await updateReanchorRequest(document.id, {
      nextAttemptAt: new Date(Date.now() + 60_000),
    });

    expect(await claimDueReanchors(1, { artifactId: document.id })).toEqual([]);
  });

  it("makes no request due sooner on an enqueue with a not-before", async () => {
    const backingOff = await createDocument();
    const due = await createDocument();
    const fresh = await createDocument();
    const now = Date.now();
    const backoffEnds = new Date(now + 10 * 60_000);
    const notBefore = new Date(now + 60_000);
    await enqueue(backingOff.id, CommentReanchorMode.MISSING);
    await enqueue(due.id, CommentReanchorMode.MISSING);
    await updateReanchorRequest(backingOff.id, {
      nextAttemptAt: backoffEnds,
      attempts: 3,
    });
    const before = await readRequest(backingOff.id);

    for (const artifactId of [backingOff.id, due.id, fresh.id]) {
      await withDb.tx((tx) =>
        enqueueReanchorTx(tx, {
          organizationId: org.organizationId,
          artifactId,
          mode: CommentReanchorMode.FULL,
          notBefore,
        })
      );
    }

    expect(await readRequest(backingOff.id)).toMatchObject({
      mode: CommentReanchorMode.FULL,
      nextAttemptAt: backoffEnds,
      attempts: 3,
      claimedAt: null,
      claimGeneration: (before?.claimGeneration ?? 0) + 1,
    });
    expect((await readRequest(due.id))?.nextAttemptAt).toEqual(notBefore);
    expect((await readRequest(fresh.id))?.nextAttemptAt).toEqual(notBefore);
    expect(await claimDueReanchors(1, { artifactId: due.id })).toEqual([]);
  });

  it("reclaims a claim past its lease, and the old claim can no longer settle", async () => {
    const document = await createDocument();
    await enqueue(document.id, CommentReanchorMode.MISSING);
    const [stale] = await claimDueReanchors(1, { artifactId: document.id });
    if (!stale) {
      throw new Error("expected a claim");
    }

    expect(await claimDueReanchors(1, { artifactId: document.id })).toEqual([]);
    const [current] = await claimDueReanchors(1, {
      artifactId: document.id,
      now: new Date(Date.now() + DOC_SYNC_REQUEST_CLAIM_LEASE_MS + 1000),
    });

    expect(current?.claimGeneration).toBe(stale.claimGeneration + 1);
    expect(await settleDocSyncRequest(stale)).toBe(
      DocSyncRequestSettlement.StaleClaim
    );
    expect(await readRequest(document.id)).not.toBeNull();
  });

  it("keeps a request enqueued again while it was being drained", async () => {
    const document = await createDocument();
    await enqueue(document.id, CommentReanchorMode.MISSING);
    const [claim] = await claimDueReanchors(1, { artifactId: document.id });
    if (!claim) {
      throw new Error("expected a claim");
    }

    await enqueue(document.id, CommentReanchorMode.MISSING);

    expect(await settleDocSyncRequest(claim)).toBe(
      DocSyncRequestSettlement.StaleClaim
    );
    expect(await readRequest(document.id)).toMatchObject({
      claimedAt: null,
      attempts: claim.attempts,
      claimGeneration: claim.claimGeneration + 1,
    });
  });

  it("places only the unplaced live text threads in MISSING mode, and writes what doc-sync found", async () => {
    const document = await createDocument();
    const unplaced = await createThread(document.id);
    await createThread(document.id, {
      anchorState: CommentAnchorState.Anchored,
    });
    await createThread(document.id, { deleted: true });
    await createThread(document.id, {
      anchor: { kind: CommentAnchorKind.Artifact },
    });
    const before = await readThread(unplaced);
    const moved = {
      quote: { exact: "alpha", prefix: "intro ", suffix: " beta" },
      position: { start: 6, end: 11 },
    };
    placeCommentAnchors.mockResolvedValue({
      ok: true,
      value: {
        results: [
          {
            threadId: unplaced,
            state: CommentAnchorPlacementState.Moved,
            ...moved,
          },
        ],
      },
    });
    await enqueue(document.id, CommentReanchorMode.MISSING);

    const outcome = await drainReanchorForArtifact(document.id);

    expect(outcome).toBe(DocSyncDrainOutcome.Drained);
    expect(placeCommentAnchors).toHaveBeenCalledExactlyOnceWith(
      generateDocumentRoomId(org.organizationId, document.slug),
      {
        mode: CommentAnchorPlaceMode.Missing,
        anchors: [
          {
            threadId: unplaced,
            quote: ALPHA.quote,
            position: ALPHA.position,
          },
        ],
      }
    );
    const after = await readThread(unplaced);
    expect(after).toEqual({
      anchorState: CommentAnchorState.Moved,
      anchor: {
        v: COMMENT_ANCHOR_SCHEMA_VERSION,
        kind: CommentAnchorKind.Text,
        documentVersion: ALPHA.documentVersion,
        ...moved,
      },
      revision: before.revision + 1,
    });
    expect(emitSignal).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      formatChannelAddress(ChannelKind.Comments, org.organizationId, [
        document.id,
      ]),
      {
        type: CommentSignalType.ThreadUpdated,
        data: { threadId: unplaced, threadRevision: after.revision },
      }
    );
    expect(await readRequest(document.id)).toBeNull();
  });

  it("places every live text thread in FULL mode, in batches of 100, and leaves an unchanged thread alone", async () => {
    const document = await createDocument();
    const threadIds: string[] = [];
    for (let index = 0; index < 101; index++) {
      threadIds.push(
        await createThread(document.id, {
          anchorState: CommentAnchorState.Anchored,
        })
      );
    }
    const [orphaned, unchanged] = threadIds;
    placeCommentAnchors.mockImplementation(
      (_room: string, request: { anchors: Array<{ threadId: string }> }) =>
        Promise.resolve({
          ok: true,
          value: {
            results: request.anchors.map(({ threadId }) =>
              threadId === orphaned
                ? { threadId, state: CommentAnchorPlacementState.Orphaned }
                : {
                    threadId,
                    state: CommentAnchorPlacementState.Anchored,
                    quote: ALPHA.quote,
                    position: ALPHA.position,
                  }
            ),
          },
        })
    );
    await enqueue(document.id, CommentReanchorMode.FULL);

    expect(await drainReanchorForArtifact(document.id)).toBe(
      DocSyncDrainOutcome.Drained
    );

    expect(
      placeCommentAnchors.mock.calls.map(([, request]) => [
        request.mode,
        request.anchors.length,
      ])
    ).toEqual([
      [CommentAnchorPlaceMode.Full, 100],
      [CommentAnchorPlaceMode.Full, 1],
    ]);
    expect(await readThread(orphaned as string)).toEqual({
      anchorState: CommentAnchorState.Orphaned,
      anchor: { v: COMMENT_ANCHOR_SCHEMA_VERSION, ...ALPHA },
      revision: 1,
    });
    expect(await readThread(unchanged as string)).toMatchObject({
      anchorState: CommentAnchorState.Anchored,
      revision: 0,
    });
    expect(emitSignal).toHaveBeenCalledOnce();
  });

  it.each([
    [InternalCallFailure.Unreachable],
    [InternalCallFailure.NotConfigured],
  ])("reschedules with backoff when doc-sync is %s", async (failure) => {
    const document = await createDocument();
    const threadId = await createThread(document.id);
    placeCommentAnchors.mockResolvedValue({ ok: false, failure });
    await enqueue(document.id, CommentReanchorMode.MISSING);

    expect(await drainReanchorForArtifact(document.id)).toBe(
      DocSyncDrainOutcome.Rescheduled
    );

    const request = await readRequest(document.id);
    expect(request).toMatchObject({
      attempts: 1,
      claimedAt: null,
      lastErrorCode: failure,
    });
    expect(
      (request?.nextAttemptAt.getTime() ?? 0) -
        (request?.updatedAt.getTime() ?? 0)
    ).toBe(docSyncRequestBackoffMs(1));
    expect((await readThread(threadId)).anchorState).toBeNull();
  });

  it("reschedules when the placement throws, and the drain itself never throws", async () => {
    const document = await createDocument();
    await createThread(document.id);
    placeCommentAnchors.mockRejectedValue(new Error("boom"));
    await enqueue(document.id, CommentReanchorMode.MISSING);

    await expect(drainReanchorForArtifact(document.id)).resolves.toBe(
      DocSyncDrainOutcome.Rescheduled
    );
    expect(await readRequest(document.id)).toMatchObject({
      lastErrorCode: REANCHOR_THREW_ERROR_CODE,
    });
  });

  it("abandons the request on its last failed attempt and logs it, leaving the thread unplaced", async () => {
    const warn = vi.spyOn(log, "warn");
    const document = await createDocument();
    const threadId = await createThread(document.id);
    placeCommentAnchors.mockResolvedValue({
      ok: false,
      failure: InternalCallFailure.Unreachable,
    });
    await enqueue(document.id, CommentReanchorMode.MISSING);
    await updateReanchorRequest(document.id, {
      attempts: REANCHOR_MAX_ATTEMPTS - 1,
    });

    expect(await drainReanchorForArtifact(document.id)).toBe(
      DocSyncDrainOutcome.Abandoned
    );

    expect(await readRequest(document.id)).toBeNull();
    expect((await readThread(threadId)).anchorState).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.any(String), {
      event: REANCHOR_ABANDONED_EVENT,
      organizationId: org.organizationId,
      artifactId: document.id,
      mode: CommentReanchorMode.MISSING,
      attempts: REANCHOR_MAX_ATTEMPTS,
      lastErrorCode: InternalCallFailure.Unreachable,
    });
  });

  it("drains every due request until none is left, and claims nothing past its deadline", async () => {
    const first = await createDocument();
    const second = await createDocument();
    await createThread(first.id);
    await createThread(second.id);
    placeCommentAnchors.mockResolvedValue({ ok: true, value: { results: [] } });
    await enqueue(first.id, CommentReanchorMode.MISSING);
    await enqueue(second.id, CommentReanchorMode.MISSING);

    const late = await drainDueDocSyncRequests({
      deadline: Date.now() - 1,
      drains: DOC_SYNC_REQUEST_DRAINS,
    });
    expect(late).toMatchObject({ truncated: true, drained: 0 });
    expect(await readRequest(first.id)).not.toBeNull();

    const summary = await drainDueDocSyncRequests({
      deadline: Date.now() + 60_000,
      drains: DOC_SYNC_REQUEST_DRAINS,
    });
    expect(summary.truncated).toBe(false);
    expect(summary.drained).toBeGreaterThanOrEqual(2);
    expect(await readRequest(first.id)).toBeNull();
    expect(await readRequest(second.id)).toBeNull();
  });
});
