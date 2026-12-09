import { randomUUID } from "node:crypto";
import {
  type CommentAnchor,
  CommentAnchorState,
} from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { DocumentStatus } from "@repo/api/src/types/document";
import { ArtifactType, CommentReanchorMode, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import {
  CommentAnchorPlaceMode,
  CommentAnchorPlacementState,
} from "@repo/realtime-contract/doc-sync-internal";
import { generateDocumentRoomId } from "@repo/realtime-contract/document-room";
import { InternalCallFailure } from "@repo/realtime-server/internal-call";
import { waitUntil } from "@vercel/functions";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const { placeCommentAnchors, drainGate } = vi.hoisted(() => ({
  placeCommentAnchors: vi.fn(),
  drainGate: { open: Promise.resolve() },
}));

vi.mock("@/lib/notification-write-effects", () => ({
  scheduleNotificationWrite: vi.fn(),
}));
vi.mock("@vercel/functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@vercel/functions")>()),
  waitUntil: vi.fn(),
}));

vi.mock("@/app/doc-sync/outbox/request-queue", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/app/doc-sync/outbox/request-queue")
    >();
  return {
    ...actual,
    claimDueDocSyncRequests: async (
      ...args: Parameters<typeof actual.claimDueDocSyncRequests>
    ) => {
      await drainGate.open;
      return actual.claimDueDocSyncRequests(...args);
    },
  };
});

vi.mock("@/app/doc-sync/internal/internal-client", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/app/doc-sync/internal/internal-client")
  >()),
  docSyncInternalClient: () => ({ placeCommentAnchors }),
}));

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
  seedCommentTestOrg,
} from "@/__tests__/support/comments/comment-service.test-fixtures";
import { readReanchorRequest } from "@/__tests__/support/comments/reanchor.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { unifiedCommentRequests as requests } from "./unified-comment-requests";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const tracker = createCommittedTestOrganizationTracker();

const TEXT_ANCHOR: CommentAnchor = {
  kind: CommentAnchorKind.Text,
  documentVersion: 1,
  quote: { exact: "quoted text", prefix: "", suffix: "" },
};

function unwrap<T, E>(
  result: { ok: true; value: T } | { ok: false; error: E }
): T {
  if (!result.ok) {
    throw new Error(`expected ok, got ${String(result.error)}`);
  }
  return result.value;
}

describeIfDb("creating a Document thread (T-4.3)", () => {
  let org: CommentTestOrg;

  beforeAll(async () => {
    org = await seedCommentTestOrg(tracker);
  });

  afterAll(async () => {
    await tracker.cleanup();
  });

  beforeEach(() => {
    vi.mocked(waitUntil).mockReset();
    placeCommentAnchors.mockReset();
    drainGate.open = Promise.resolve();
  });

  async function createDocument(): Promise<{ id: string; slug: string }> {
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

  function createThread(documentId: string, anchor: CommentAnchor) {
    return requests.createArtifactCommentThread({
      viewer: org.author,
      artifactId: documentId,
      request: { anchor, body: "root", clientId: randomUUID() },
    });
  }

  function holdDrains(): () => void {
    let release: () => void = () => undefined;
    drainGate.open = new Promise<void>((resolve) => {
      release = resolve;
    });
    return release;
  }

  async function settleDrains(): Promise<void> {
    await Promise.all(
      vi.mocked(waitUntil).mock.calls.map(([promise]) => promise)
    );
  }

  async function readRequest(artifactId: string) {
    const request = await readReanchorRequest(artifactId);
    return (
      request && {
        mode: request.mode,
        attempts: request.attempts,
        lastErrorCode: request.lastErrorCode,
      }
    );
  }

  it("stores a text-anchored thread unplaced, queues MISSING, and places it after commit", async () => {
    const document = await createDocument();
    placeCommentAnchors.mockImplementation(
      (_room: string, request: { anchors: Array<{ threadId: string }> }) =>
        Promise.resolve({
          ok: true,
          value: {
            results: request.anchors.map(({ threadId }) => ({
              threadId,
              state: CommentAnchorPlacementState.Anchored,
              quote: { exact: "quoted text", prefix: "a ", suffix: " b" },
              position: { start: 2, end: 13 },
            })),
          },
        })
    );

    const releaseDrains = holdDrains();

    const thread = unwrap(await createThread(document.id, TEXT_ANCHOR));

    expect(thread.anchorState).toBeNull();
    expect(await readRequest(document.id)).toEqual({
      mode: CommentReanchorMode.MISSING,
      attempts: 0,
      lastErrorCode: null,
    });
    expect(waitUntil).toHaveBeenCalledOnce();
    expect(placeCommentAnchors).not.toHaveBeenCalled();

    releaseDrains();
    await settleDrains();

    expect(placeCommentAnchors).toHaveBeenCalledExactlyOnceWith(
      generateDocumentRoomId(org.organizationId, document.slug),
      {
        mode: CommentAnchorPlaceMode.Missing,
        anchors: [{ threadId: thread.id, quote: TEXT_ANCHOR.quote }],
      }
    );
    const placed = await withDb((db) =>
      db.commentThread.findUniqueOrThrow({
        where: { id: thread.id },
        select: { anchorState: true, revision: true },
      })
    );
    expect(placed).toEqual({
      anchorState: CommentAnchorState.Anchored,
      revision: thread.revision + 1,
    });
    expect(await readRequest(document.id)).toBeNull();
  });

  it("keeps the thread when doc-sync is unreachable, and leaves the request for a retry", async () => {
    const document = await createDocument();
    placeCommentAnchors.mockResolvedValue({
      ok: false,
      failure: InternalCallFailure.Unreachable,
    });

    const created = await createThread(document.id, TEXT_ANCHOR);
    await settleDrains();

    expect(created.ok).toBe(true);
    const thread = unwrap(created);
    const stored = await withDb((db) =>
      db.commentThread.findUniqueOrThrow({
        where: { id: thread.id },
        select: { anchorState: true },
      })
    );
    expect(stored.anchorState).toBeNull();
    expect(await readRequest(document.id)).toEqual({
      mode: CommentReanchorMode.MISSING,
      attempts: 1,
      lastErrorCode: InternalCallFailure.Unreachable,
    });
  });

  it("stores an artifact-anchored thread ANCHORED and queues nothing", async () => {
    const document = await createDocument();

    const thread = unwrap(
      await createThread(document.id, { kind: CommentAnchorKind.Artifact })
    );

    expect(thread.anchorState).toBe(CommentAnchorState.Anchored);
    expect(await readRequest(document.id)).toBeNull();
    expect(waitUntil).not.toHaveBeenCalled();
  });
});
