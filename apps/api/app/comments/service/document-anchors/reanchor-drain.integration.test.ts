import { TRACE_COMMENT_ANCHOR_TEXT_MAX_LENGTH } from "@repo/api/src/types/comment";
import {
  COMMENT_ANCHOR_SCHEMA_VERSION,
  CommentAnchorState,
} from "@repo/api/src/types/comment-anchor";
import { CommentReanchorMode } from "@repo/database";
import { keys } from "@repo/database/keys";
import { log } from "@repo/observability/log";
import { COMMENT_ANCHORS_MAX_BODY_BYTES } from "@repo/realtime-contract/comment-anchor-body-limit";
import {
  CommentAnchorPlacementState,
  type PlaceCommentAnchorsRequest,
} from "@repo/realtime-contract/doc-sync-internal";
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

const { placeCommentAnchors } = vi.hoisted(() => ({
  placeCommentAnchors: vi.fn(),
}));

vi.mock("@/app/doc-sync/internal/internal-client", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/app/doc-sync/internal/internal-client")
  >()),
  docSyncInternalClient: () => ({ placeCommentAnchors }),
}));

import {
  type CommentTestOrg,
  seedCommentTestOrg,
} from "@/__tests__/support/comments/comment-service.test-fixtures";
import {
  claimDueReanchors,
  createReanchorDocument,
  createReanchorThread,
  enqueueReanchor,
  REANCHOR_ALPHA,
  readReanchorRequest,
  readReanchorThread,
  updateReanchorRequest,
} from "@/__tests__/support/comments/reanchor.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import {
  COMMENTS_DATA_INVALID_EVENT,
  CommentDataInvalidReason,
} from "@/app/comments/comment-data-invalid";
import { DOC_SYNC_REQUEST_DRAINS } from "@/app/cron/drain-doc-sync-requests/drains";
import { DocSyncDrainOutcome } from "@/app/doc-sync/outbox/drain-outcome";
import { drainDueDocSyncRequests } from "@/app/doc-sync/outbox/request-drain";
import {
  drainClaimedReanchor,
  drainReanchorForArtifact,
} from "./reanchor-drain";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const tracker = createCommittedTestOrganizationTracker();

const OLDER_SELECTOR = {
  quote: { exact: "alpha", prefix: "older ", suffix: " beta" },
  position: { start: 6, end: 11 },
};
const NEWER_SELECTOR = {
  quote: { exact: "alpha", prefix: "newer ", suffix: " beta" },
  position: { start: 6, end: 11 },
};

describeIfDb("comment re-anchor drain (T-4.1, T-4.2)", () => {
  let org: CommentTestOrg;

  beforeAll(async () => {
    org = await seedCommentTestOrg(tracker);
  });

  afterAll(async () => {
    await tracker.cleanup();
  });

  beforeEach(() => {
    placeCommentAnchors.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function movedTo(threadId: string, selector: typeof NEWER_SELECTOR) {
    return {
      ok: true,
      value: {
        results: [
          { threadId, state: CommentAnchorPlacementState.Moved, ...selector },
        ],
      },
    };
  }

  it("keeps a backing-off request's attempts and backoff when a new thread enqueues onto it", async () => {
    const document = await createReanchorDocument(org);
    await createReanchorThread(org, document.id);
    placeCommentAnchors.mockResolvedValue({
      ok: false,
      failure: InternalCallFailure.Unreachable,
    });
    await enqueueReanchor(org, document.id, CommentReanchorMode.MISSING);
    expect(await drainReanchorForArtifact(document.id)).toBe(
      DocSyncDrainOutcome.Rescheduled
    );
    const backingOff = await readReanchorRequest(document.id);
    placeCommentAnchors.mockClear();

    await enqueueReanchor(org, document.id, CommentReanchorMode.FULL);

    expect(await readReanchorRequest(document.id)).toMatchObject({
      mode: CommentReanchorMode.FULL,
      attempts: backingOff?.attempts,
      nextAttemptAt: backingOff?.nextAttemptAt,
      claimGeneration: (backingOff?.claimGeneration ?? 0) + 1,
    });
    expect(await drainReanchorForArtifact(document.id)).toBeNull();
    expect(placeCommentAnchors).not.toHaveBeenCalled();
  });

  it("does not let a drain whose claim was taken over overwrite the newer drain's placement", async () => {
    const document = await createReanchorDocument(org);
    const threadId = await createReanchorThread(org, document.id);
    await enqueueReanchor(org, document.id, CommentReanchorMode.FULL);
    const [older] = await claimDueReanchors(1, { artifactId: document.id });
    if (!older) {
      throw new Error("expected a claim");
    }
    let calls = 0;
    placeCommentAnchors.mockImplementation(async () => {
      calls += 1;
      if (calls > 1) {
        return movedTo(threadId, NEWER_SELECTOR);
      }
      await enqueueReanchor(org, document.id, CommentReanchorMode.FULL);
      expect(await drainReanchorForArtifact(document.id)).toBe(
        DocSyncDrainOutcome.Drained
      );
      return movedTo(threadId, OLDER_SELECTOR);
    });

    expect(await drainClaimedReanchor(older)).toBe(
      DocSyncDrainOutcome.StaleClaim
    );

    expect(placeCommentAnchors).toHaveBeenCalledTimes(2);
    expect(await readReanchorThread(threadId)).toMatchObject({
      anchorState: CommentAnchorState.Moved,
      anchor: { quote: NEWER_SELECTOR.quote },
    });
    expect(await readReanchorRequest(document.id)).toBeNull();
  });

  it("keeps the stored anchor when doc-sync returns a selector past the stored-anchor limits", async () => {
    const warn = vi.spyOn(log, "warn");
    const document = await createReanchorDocument(org);
    const threadId = await createReanchorThread(org, document.id);
    placeCommentAnchors.mockResolvedValue(
      movedTo(threadId, {
        quote: {
          exact: "a".repeat(TRACE_COMMENT_ANCHOR_TEXT_MAX_LENGTH + 1),
          prefix: "",
          suffix: "",
        },
        position: { start: 0, end: TRACE_COMMENT_ANCHOR_TEXT_MAX_LENGTH + 1 },
      })
    );
    await enqueueReanchor(org, document.id, CommentReanchorMode.MISSING);

    expect(await drainReanchorForArtifact(document.id)).toBe(
      DocSyncDrainOutcome.Drained
    );

    expect(await readReanchorThread(threadId)).toMatchObject({
      anchorState: CommentAnchorState.Moved,
      anchor: { v: COMMENT_ANCHOR_SCHEMA_VERSION, ...REANCHOR_ALPHA },
    });
    expect(warn).toHaveBeenCalledWith(COMMENTS_DATA_INVALID_EVENT, {
      event: COMMENTS_DATA_INVALID_EVENT,
      reason: CommentDataInvalidReason.PlacedAnchorInvalid,
      organizationId: org.organizationId,
      threadId,
    });
  });

  it("splits a placement under doc-sync's body cap when long quotes fill it before the count does", async () => {
    const document = await createReanchorDocument(org);
    const threadIds: string[] = [];
    for (let index = 0; index < 100; index++) {
      threadIds.push(
        await createReanchorThread(org, document.id, {
          anchor: {
            ...REANCHOR_ALPHA,
            quote: { exact: "a".repeat(3000), prefix: "", suffix: "" },
          },
        })
      );
    }
    placeCommentAnchors.mockResolvedValue({ ok: true, value: { results: [] } });
    await enqueueReanchor(org, document.id, CommentReanchorMode.FULL);

    expect(await drainReanchorForArtifact(document.id)).toBe(
      DocSyncDrainOutcome.Drained
    );

    const requests: PlaceCommentAnchorsRequest[] =
      placeCommentAnchors.mock.calls.map(([, request]) => request);
    expect(requests.length).toBeGreaterThan(1);
    for (const request of requests) {
      expect(
        Buffer.byteLength(JSON.stringify(request), "utf8")
      ).toBeLessThanOrEqual(COMMENT_ANCHORS_MAX_BODY_BYTES);
    }
    expect(
      requests.flatMap((request) => request.anchors.map((a) => a.threadId))
    ).toEqual([...threadIds].sort());
  });

  it("releases the claims it never started once the deadline passes, uncounted", async () => {
    const first = await createReanchorDocument(org);
    const second = await createReanchorDocument(org);
    await createReanchorThread(org, first.id);
    await createReanchorThread(org, second.id);
    placeCommentAnchors.mockResolvedValue({ ok: true, value: { results: [] } });
    for (const [document, dueAt] of [
      [first, new Date("2000-01-01T00:00:00.000Z")],
      [second, new Date("2000-01-02T00:00:00.000Z")],
    ] as const) {
      await enqueueReanchor(org, document.id, CommentReanchorMode.MISSING);
      await updateReanchorRequest(document.id, { nextAttemptAt: dueAt });
    }
    const deadline = 1000;
    const clock = [0, 0, deadline];

    const summary = await drainDueDocSyncRequests({
      deadline,
      drains: DOC_SYNC_REQUEST_DRAINS,
      now: () => clock.shift() ?? deadline,
    });

    expect(summary).toMatchObject({
      [DocSyncDrainOutcome.Drained]: 1,
      truncated: true,
    });
    expect(placeCommentAnchors).toHaveBeenCalledExactlyOnceWith(
      generateDocumentRoomId(org.organizationId, first.slug),
      expect.anything()
    );
    expect(await readReanchorRequest(first.id)).toBeNull();
    expect(await readReanchorRequest(second.id)).toMatchObject({
      claimedAt: null,
      attempts: 0,
    });
  });
});
