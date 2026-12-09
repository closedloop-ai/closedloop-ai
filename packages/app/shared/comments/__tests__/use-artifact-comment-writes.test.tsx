import { CommentSurface, TraceCommentKind } from "@repo/api/src/types/comment";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import type { CommentThreadDto } from "@repo/api/src/types/comment-thread-dto";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../api/api-error";
import {
  FULL_CAPABILITIES,
  makeComment,
  makeThread,
} from "../../components/comments/comments-pane.fixtures";
import { NEW_THREAD_DRAFT_KEY } from "../../components/comments/comments-pane-model";
import { createWrapper } from "../../test-utils";
import type { ArtifactCommentsTarget } from "../artifact-comments-cache";
import type { ArtifactCommentsStore } from "../artifact-comments-store";
import { useArtifactCommentWrites } from "../use-artifact-comment-writes";
import { ARTIFACT_ID, fakeCommentsSource } from "./comments-test-source";

const START = { scope: "scope", startedAt: 1 };
const THREAD_ID = "thread-1";
const COMMENT_ID = "comment-1";
const ANCHOR = { kind: CommentAnchorKind.Artifact } as const;
const RANGES = [{ userId: "u1", start: 0, end: 4 }];

const heldThread = makeThread({
  comments: [
    makeComment({ body: "held", id: COMMENT_ID, threadId: THREAD_ID }),
  ],
  id: THREAD_ID,
});

function fakeStore(threads: CommentThreadDto[] = [heldThread]) {
  return {
    begin: vi.fn<ArtifactCommentsStore["begin"]>(() => START),
    held: vi.fn<ArtifactCommentsStore["held"]>(() => ({
      artifactId: ARTIFACT_ID,
      capabilities: FULL_CAPABILITIES,
      threads,
    })),
    remove: vi.fn<ArtifactCommentsStore["remove"]>(),
    upsert: vi.fn<ArtifactCommentsStore["upsert"]>(),
  } satisfies ArtifactCommentsStore;
}

function setup({
  artifactId = ARTIFACT_ID,
  target = { id: "target-1" },
  threads,
}: {
  artifactId?: string | null;
  target?: ArtifactCommentsTarget;
  threads?: CommentThreadDto[];
} = {}) {
  const dataSource = fakeCommentsSource();
  const store = fakeStore(threads);
  const hook = renderHook(
    (props: { target: ArtifactCommentsTarget }) =>
      useArtifactCommentWrites({
        artifactId,
        dataSource,
        store,
        target: props.target,
      }),
    { initialProps: { target }, wrapper: createWrapper() }
  );
  return { dataSource, hook, store };
}

let uuidCounter = 0;

beforeEach(() => {
  uuidCounter = 0;
  vi.spyOn(globalThis.crypto, "randomUUID").mockImplementation(() => {
    uuidCounter += 1;
    return `0000000${uuidCounter}-0000-4000-8000-000000000000`;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useArtifactCommentWrites: create", () => {
  it("sends kind, mentions and surface, and posts to the target when the artifact is unknown", async () => {
    const created = makeThread({ id: "new" });
    const { dataSource, hook, store } = setup({
      artifactId: null,
      target: { id: "target-1", surface: CommentSurface.SessionDetail },
    });
    dataSource.createThread.mockResolvedValue(created);
    await hook.result.current.writes.onCreateThread({
      anchor: ANCHOR,
      body: "hi",
      kind: TraceCommentKind.Comment,
      mentions: ["u1"],
    });
    expect(dataSource.createThread).toHaveBeenCalledWith("target-1", {
      anchor: ANCHOR,
      body: "hi",
      clientId: "00000001-0000-4000-8000-000000000000",
      kind: TraceCommentKind.Comment,
      mentions: ["u1"],
      surface: CommentSurface.SessionDetail,
    });
    expect(store.upsert).toHaveBeenCalledWith(START, created);
  });

  it("omits absent optional fields and posts to the resolved artifact", async () => {
    const { dataSource, hook } = setup();
    dataSource.createThread.mockResolvedValue(makeThread({ id: "new" }));
    await hook.result.current.writes.onCreateThread({
      anchor: ANCHOR,
      body: "hi",
    });
    expect(dataSource.createThread).toHaveBeenCalledWith(ARTIFACT_ID, {
      anchor: ANCHOR,
      body: "hi",
      clientId: "00000001-0000-4000-8000-000000000000",
    });
  });

  it("reuses the client id for a retried draft, mints one for a changed draft, and clears it once landed", async () => {
    const { dataSource, hook } = setup();
    dataSource.createThread
      .mockRejectedValueOnce(new ApiError("boom", 500))
      .mockRejectedValueOnce(new ApiError("boom", 500))
      .mockResolvedValue(makeThread({ id: "new" }));
    const { writes } = hook.result.current;
    const clientIdOfCall = (index: number) =>
      dataSource.createThread.mock.calls[index]?.[1].clientId;

    await expect(
      writes.onCreateThread({ anchor: ANCHOR, body: "a" })
    ).rejects.toThrow("boom");
    await expect(
      writes.onCreateThread({ anchor: ANCHOR, body: "a" })
    ).rejects.toThrow("boom");
    expect(clientIdOfCall(1)).toBe(clientIdOfCall(0));

    await writes.onCreateThread({ anchor: ANCHOR, body: "b" });
    expect(clientIdOfCall(2)).not.toBe(clientIdOfCall(0));

    await writes.onCreateThread({ anchor: ANCHOR, body: "b" });
    expect(clientIdOfCall(3)).not.toBe(clientIdOfCall(2));
  });

  it("returns the in-flight promise for a second submit and reports the key pending", async () => {
    const { dataSource, hook } = setup();
    let finish: (thread: CommentThreadDto) => void = () => undefined;
    dataSource.createThread.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const first = hook.result.current.writes.onCreateThread({
      anchor: ANCHOR,
      body: "a",
    });
    const second = hook.result.current.writes.onCreateThread({
      anchor: ANCHOR,
      body: "a",
    });
    expect(second).toBe(first);
    await waitFor(() =>
      expect(hook.result.current.pendingKeys).toEqual([NEW_THREAD_DRAFT_KEY])
    );
    finish(makeThread({ id: "new" }));
    await first;
    await waitFor(() => expect(hook.result.current.pendingKeys).toEqual([]));
    expect(dataSource.createThread).toHaveBeenCalledTimes(1);
  });

  it("scopes pending keys by target so another target's write does not show", async () => {
    const { dataSource, hook } = setup();
    dataSource.createThread.mockReturnValue(new Promise(() => undefined));
    hook.result.current.writes.onCreateThread({ anchor: ANCHOR, body: "a" });
    await waitFor(() =>
      expect(hook.result.current.pendingKeys).toEqual([NEW_THREAD_DRAFT_KEY])
    );
    hook.rerender({ target: { id: "target-2" } });
    expect(hook.result.current.pendingKeys).toEqual([]);
  });
});

describe("useArtifactCommentWrites: reply and edit", () => {
  it("replies with mentions and patches the thread from the response", async () => {
    const replied = makeThread({ id: THREAD_ID });
    const { dataSource, hook, store } = setup();
    dataSource.reply.mockResolvedValue(replied);
    await hook.result.current.writes.onReply(THREAD_ID, {
      body: "r",
      mentions: ["u2"],
    });
    expect(dataSource.reply).toHaveBeenCalledWith(THREAD_ID, {
      body: "r",
      clientId: "00000001-0000-4000-8000-000000000000",
      mentions: ["u2"],
    });
    expect(store.upsert).toHaveBeenCalledWith(START, replied);
  });

  it("replies without mentions when the composer has none", async () => {
    const { dataSource, hook } = setup();
    dataSource.reply.mockResolvedValue(makeThread({ id: THREAD_ID }));
    await hook.result.current.writes.onReply(THREAD_ID, { body: "r" });
    expect(dataSource.reply.mock.calls[0]?.[1]).toEqual({
      body: "r",
      clientId: "00000001-0000-4000-8000-000000000000",
    });
  });

  it("edits with mentions and patches from the response", async () => {
    const edited = makeThread({ id: THREAD_ID });
    const { dataSource, hook, store } = setup();
    dataSource.update.mockResolvedValue(edited);
    await hook.result.current.writes.onEdit(COMMENT_ID, {
      body: "e",
      expectedRevision: 2,
      mentions: ["u3"],
    });
    expect(dataSource.update).toHaveBeenCalledWith(COMMENT_ID, {
      body: "e",
      expectedRevision: 2,
      mentions: ["u3"],
    });
    expect(store.upsert).toHaveBeenCalledWith(START, edited);
  });

  it("sends mention positions on create, reply and edit (PLN-2257 T-4.4)", async () => {
    const { dataSource, hook } = setup();
    dataSource.createThread.mockResolvedValue(makeThread({ id: "new" }));
    dataSource.reply.mockResolvedValue(makeThread({ id: THREAD_ID }));
    dataSource.update.mockResolvedValue(makeThread({ id: THREAD_ID }));
    const mentioned = { mentions: ["u1"], mentionRanges: RANGES };
    const { writes } = hook.result.current;

    await writes.onCreateThread({ anchor: ANCHOR, body: "@Ada", ...mentioned });
    await writes.onReply(THREAD_ID, { body: "@Ada", ...mentioned });
    await writes.onEdit(COMMENT_ID, {
      body: "@Ada",
      expectedRevision: 2,
      ...mentioned,
    });

    expect(dataSource.createThread.mock.calls[0]?.[1]).toMatchObject(mentioned);
    expect(dataSource.reply.mock.calls[0]?.[1]).toMatchObject(mentioned);
    expect(dataSource.update).toHaveBeenCalledWith(COMMENT_ID, {
      body: "@Ada",
      expectedRevision: 2,
      ...mentioned,
    });
  });

  it("leaves empty mention positions off the wire (PLN-2257 T-4.4)", async () => {
    const { dataSource, hook } = setup();
    dataSource.createThread.mockResolvedValue(makeThread({ id: "new" }));
    dataSource.reply.mockResolvedValue(makeThread({ id: THREAD_ID }));
    dataSource.update.mockResolvedValue(makeThread({ id: THREAD_ID }));
    const { writes } = hook.result.current;

    await writes.onCreateThread({
      anchor: ANCHOR,
      body: "a",
      mentions: [],
      mentionRanges: [],
    });
    await writes.onReply(THREAD_ID, {
      body: "r",
      mentions: [],
      mentionRanges: [],
    });
    await writes.onEdit(COMMENT_ID, {
      body: "e",
      expectedRevision: 2,
      mentions: [],
      mentionRanges: [],
    });

    expect(dataSource.createThread.mock.calls[0]?.[1]).not.toHaveProperty(
      "mentionRanges"
    );
    expect(dataSource.reply.mock.calls[0]?.[1]).not.toHaveProperty(
      "mentionRanges"
    );
    expect(dataSource.update.mock.calls[0]?.[1]).toEqual({
      body: "e",
      expectedRevision: 2,
      mentions: [],
    });
  });

  it("re-reads the held thread on a stale revision and still rejects with the edit's error", async () => {
    const stale = new ApiError("stale", 409, CommentErrorCode.StaleRevision);
    const fresh = makeThread({ id: THREAD_ID });
    const { dataSource, hook, store } = setup();
    dataSource.update.mockRejectedValue(stale);
    dataSource.getThread.mockResolvedValue(fresh);
    await expect(
      hook.result.current.writes.onEdit(COMMENT_ID, {
        body: "e",
        expectedRevision: 1,
      })
    ).rejects.toBe(stale);
    expect(dataSource.update.mock.calls[0]?.[1]).toEqual({
      body: "e",
      expectedRevision: 1,
    });
    expect(dataSource.getThread).toHaveBeenCalledWith(THREAD_ID);
    expect(store.upsert).toHaveBeenCalledWith(START, fresh);
  });

  it("keeps the edit's error when the stale re-read fails", async () => {
    const stale = new ApiError("stale", 409, CommentErrorCode.StaleRevision);
    const { dataSource, hook } = setup();
    dataSource.update.mockRejectedValue(stale);
    dataSource.getThread.mockRejectedValue(new ApiError("down", 500));
    await expect(
      hook.result.current.writes.onEdit(COMMENT_ID, {
        body: "e",
        expectedRevision: 1,
      })
    ).rejects.toBe(stale);
    expect(dataSource.getThread).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a non-stale API error", new ApiError("boom", 500, "other")],
    ["a non-API error", new Error("network")],
  ])("does not re-read the thread for %s", async (_name, failure) => {
    const { dataSource, hook } = setup();
    dataSource.update.mockRejectedValue(failure);
    await expect(
      hook.result.current.writes.onEdit(COMMENT_ID, {
        body: "e",
        expectedRevision: 1,
      })
    ).rejects.toBe(failure);
    expect(dataSource.getThread).not.toHaveBeenCalled();
  });

  it("does not re-read on a stale revision for a comment no held thread carries", async () => {
    const stale = new ApiError("stale", 409, CommentErrorCode.StaleRevision);
    const { dataSource, hook } = setup({ threads: [] });
    dataSource.update.mockRejectedValue(stale);
    await expect(
      hook.result.current.writes.onEdit(COMMENT_ID, {
        body: "e",
        expectedRevision: 1,
      })
    ).rejects.toBe(stale);
    expect(dataSource.getThread).not.toHaveBeenCalled();
  });
});

describe("useArtifactCommentWrites: delete and thread actions", () => {
  it("re-reads the thread after a delete", async () => {
    const fresh = makeThread({ id: THREAD_ID });
    const { dataSource, hook, store } = setup();
    dataSource.delete.mockResolvedValue(undefined);
    dataSource.getThread.mockResolvedValue(fresh);
    await hook.result.current.writes.onDelete({
      commentId: COMMENT_ID,
      threadId: THREAD_ID,
    });
    expect(dataSource.delete).toHaveBeenCalledWith(COMMENT_ID);
    expect(store.upsert).toHaveBeenCalledWith(START, fresh);
  });

  it("reports a landed delete as done when the re-read fails", async () => {
    const { dataSource, hook, store } = setup();
    dataSource.delete.mockResolvedValue(undefined);
    dataSource.getThread.mockRejectedValue(new ApiError("down", 500));
    await expect(
      hook.result.current.writes.onDelete({
        commentId: COMMENT_ID,
        threadId: THREAD_ID,
      })
    ).resolves.toBeUndefined();
    expect(store.upsert).not.toHaveBeenCalled();
  });

  it.each([
    ["onResolve", "resolve"],
    ["onReopen", "reopen"],
    ["onRetrySync", "retrySync"],
  ] as const)("%s patches the thread from %s", async (write, method) => {
    const patched = makeThread({ id: THREAD_ID });
    const { dataSource, hook, store } = setup();
    dataSource[method].mockResolvedValue(patched);
    await hook.result.current.writes[write](THREAD_ID);
    expect(dataSource[method]).toHaveBeenCalledWith(THREAD_ID);
    expect(store.upsert).toHaveBeenCalledWith(START, patched);
  });
});
