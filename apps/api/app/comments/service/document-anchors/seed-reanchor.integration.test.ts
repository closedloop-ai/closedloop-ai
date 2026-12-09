import {
  COMMENT_ANCHOR_SCHEMA_VERSION,
  CommentAnchorState,
} from "@repo/api/src/types/comment-anchor";
import { keys } from "@repo/database/keys";
import { log } from "@repo/observability/log";
import {
  ChannelKind,
  formatChannelAddress,
} from "@repo/realtime-contract/channels";
import {
  CommentAnchorPlaceMode,
  FirstOpenSeedState,
  type PlaceCommentAnchorsRequest,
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

const docSync = vi.hoisted(() => ({
  events: [] as string[],
  readCommentAnchors: vi.fn(),
  seedVersion: vi.fn(),
  probeFirstOpenSeed: vi.fn(),
  seedIfNeverStored: vi.fn(),
  placeCommentAnchors: vi.fn(),
  background: [] as Promise<unknown>[],
  getLatest: vi.fn(),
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

vi.mock("@repo/realtime-server/emit-signal", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@repo/realtime-server/emit-signal")>();
  return { ...actual, emitSignal: vi.fn(actual.emitSignal) };
});

vi.mock("@/app/documents/document-version-service", () => ({
  documentVersionService: { getLatest: docSync.getLatest },
}));

import {
  type CommentTestOrg,
  seedCommentTestOrg,
} from "@/__tests__/support/comments/comment-service.test-fixtures";
import {
  createReanchorDocument,
  createReanchorThread,
  REANCHOR_MOVED_SELECTOR as MOVED_SELECTOR,
  placedAnchored,
  REANCHOR_ALPHA,
  readReanchorRequest,
  readReanchorThread,
} from "@/__tests__/support/comments/reanchor.test-fixtures";
import {
  recordPublishLatest,
  writeLatestVersion,
} from "@/__tests__/support/doc-sync/publish-latest.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { seedLatestVersionOnFirstOpen } from "@/app/doc-sync/internal/first-open-seed";
import { resetDocumentRoom } from "@/app/documents/room-utils";
import {
  ANCHOR_SNAPSHOT_FAILED_EVENT,
  ANCHOR_SNAPSHOT_READ_TIMEOUT_MS,
} from "./seed-reanchor";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const tracker = createCommittedTestOrganizationTracker();

async function settleBackground(): Promise<void> {
  while (docSync.background.length > 0) {
    await Promise.all(docSync.background.splice(0));
  }
}

function recording<T>(event: string, answer: T) {
  return () => {
    docSync.events.push(event);
    return Promise.resolve(answer);
  };
}

function commentSignals(organizationId: string, artifactId: string) {
  const address = formatChannelAddress(ChannelKind.Comments, organizationId, [
    artifactId,
  ]);
  return vi
    .mocked(emitSignal)
    .mock.calls.filter(([, channel]) => channel === address);
}

describeIfDb("re-anchoring around a seed (T-4.5, T-4.6)", () => {
  let owner: CommentTestOrg;

  beforeAll(async () => {
    owner = await seedCommentTestOrg(tracker);
  });

  afterAll(async () => {
    await tracker.cleanup();
  });

  beforeEach(() => {
    docSync.events.length = 0;
    docSync.background.length = 0;
    docSync.readCommentAnchors.mockReset();
    docSync.seedVersion.mockReset();
    docSync.probeFirstOpenSeed.mockReset();
    docSync.seedIfNeverStored.mockReset();
    docSync.getLatest.mockReset();
    vi.mocked(emitSignal).mockClear();
    docSync.placeCommentAnchors
      .mockReset()
      .mockImplementation(
        (_room: string, request: PlaceCommentAnchorsRequest) => {
          docSync.events.push("place");
          return Promise.resolve(placedAnchored(request));
        }
      );
    docSync.seedVersion.mockImplementation(
      recording("seed", {
        ok: true,
        value: { applied: true, stale: false, updateBytes: 10 },
      })
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function publish(
    org: CommentTestOrg,
    document: { id: string; slug: string }
  ) {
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

  it("snapshots each thread's first live mark before the seed, signalling the state it changed once, then re-places every thread FULL from it", async () => {
    const document = await createReanchorDocument(owner);
    const threadId = await createReanchorThread(owner, document.id, {
      anchorState: CommentAnchorState.Moved,
    });
    const before = await readReanchorThread(threadId);
    docSync.readCommentAnchors.mockImplementation(
      recording("read", {
        ok: true,
        value: {
          marks: [
            {
              threadId,
              orphan: true,
              quote: REANCHOR_ALPHA.quote,
              position: { start: 0, end: 5 },
            },
            { threadId, orphan: false, ...MOVED_SELECTOR },
            {
              threadId,
              orphan: false,
              quote: { exact: "later", prefix: "", suffix: "" },
              position: { start: 20, end: 25 },
            },
            {
              threadId: "th_liveblocks",
              orphan: false,
              ...MOVED_SELECTOR,
            },
          ],
        },
      })
    );

    await publish(owner, document);

    expect(docSync.events).toEqual(["read", "seed", "place"]);
    expect(docSync.readCommentAnchors).toHaveBeenCalledWith(
      generateDocumentRoomId(owner.organizationId, document.slug),
      { timeoutMs: ANCHOR_SNAPSHOT_READ_TIMEOUT_MS }
    );
    const [, request] = docSync.placeCommentAnchors.mock.calls[0] ?? [];
    expect(request).toEqual({
      mode: CommentAnchorPlaceMode.Full,
      anchors: [{ threadId, ...MOVED_SELECTOR }],
    });
    const after = await readReanchorThread(threadId);
    expect(after).toMatchObject({
      anchorState: CommentAnchorState.Anchored,
      anchor: {
        v: COMMENT_ANCHOR_SCHEMA_VERSION,
        documentVersion: REANCHOR_ALPHA.documentVersion,
        ...MOVED_SELECTOR,
      },
    });
    expect(after.revision).toBe(before.revision + 1);
    expect(commentSignals(owner.organizationId, document.id)).toEqual([
      [
        expect.anything(),
        expect.any(String),
        {
          type: CommentSignalType.ThreadUpdated,
          data: { threadId, threadRevision: after.revision },
        },
      ],
    ]);
    expect(await readReanchorRequest(document.id)).toBeNull();
  });

  it("moves the revision of a thread whose snapshot changed only its selector, unsignalled", async () => {
    const document = await createReanchorDocument(owner);
    const threadId = await createReanchorThread(owner, document.id, {
      anchorState: CommentAnchorState.Anchored,
    });
    const before = await readReanchorThread(threadId);
    docSync.readCommentAnchors.mockResolvedValue({
      ok: true,
      value: { marks: [{ threadId, orphan: false, ...MOVED_SELECTOR }] },
    });

    await publish(owner, document);

    expect(await readReanchorThread(threadId)).toMatchObject({
      anchorState: CommentAnchorState.Anchored,
      anchor: MOVED_SELECTOR,
      revision: before.revision + 1,
    });
    expect(commentSignals(owner.organizationId, document.id)).toEqual([]);
  });

  it("keeps the stored selectors and logs comments.anchor_snapshot_failed when the read fails, and still re-places FULL", async () => {
    const warn = vi.spyOn(log, "warn");
    const document = await createReanchorDocument(owner);
    const threadId = await createReanchorThread(owner, document.id);
    docSync.readCommentAnchors.mockImplementation(
      recording("read", {
        ok: false,
        failure: InternalCallFailure.Rejected,
        status: 404,
        code: "not_found",
      })
    );

    await publish(owner, document);

    expect(docSync.events).toEqual(["read", "seed", "place"]);
    expect(warn).toHaveBeenCalledWith(expect.any(String), {
      event: ANCHOR_SNAPSHOT_FAILED_EVENT,
      organizationId: owner.organizationId,
      artifactId: document.id,
      code: "not_found",
    });
    const [, request] = docSync.placeCommentAnchors.mock.calls[0] ?? [];
    expect(request).toEqual({
      mode: CommentAnchorPlaceMode.Full,
      anchors: [
        {
          threadId,
          quote: REANCHOR_ALPHA.quote,
          position: REANCHOR_ALPHA.position,
        },
      ],
    });
  });

  describe("first-open seed", () => {
    beforeEach(() => {
      docSync.probeFirstOpenSeed.mockResolvedValue({
        ok: true,
        value: { state: FirstOpenSeedState.NeedsSeed },
      });
      docSync.getLatest.mockResolvedValue({ version: 2, content: "# Latest" });
      docSync.seedIfNeverStored.mockResolvedValue({
        ok: true,
        value: { applied: true, updateBytes: 10 },
      });
    });

    async function openFirst(
      org: CommentTestOrg,
      document: { id: string; slug: string }
    ) {
      await seedLatestVersionOnFirstOpen({
        organizationId: org.organizationId,
        slug: document.slug,
        documentId: document.id,
      });
      await settleBackground();
    }

    it("places a thread stored ORPHANED before the document's first text", async () => {
      const document = await createReanchorDocument(owner);
      const threadId = await createReanchorThread(owner, document.id, {
        anchorState: CommentAnchorState.Orphaned,
      });

      await openFirst(owner, document);

      const [, request] = docSync.placeCommentAnchors.mock.calls[0] ?? [];
      expect(request).toMatchObject({ mode: CommentAnchorPlaceMode.Full });
      expect(await readReanchorThread(threadId)).toMatchObject({
        anchorState: CommentAnchorState.Anchored,
      });
      expect(await readReanchorRequest(document.id)).toBeNull();
    });
  });
});
