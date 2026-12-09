import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import type { ArtifactCommentsResponse } from "@repo/api/src/types/comment-thread-dto";
import { createDeferred } from "@repo/app/shared/test-fixtures/deferred";
import { POLL_BACKOFF } from "@repo/realtime-client/poll";
import type { RealtimeChannelListener } from "@repo/realtime-client/port";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeCommentsSource } from "../../../../comments/__tests__/comments-test-source";
import { createFakeRealtimePort } from "../../../../realtime/__tests__/fake-realtime-port";
import { capabilitiesFor, makeThread } from "../../comments-pane.fixtures";
import {
  budgetedRealtimePort,
  queuedCommentReads,
} from "../comments-fanout-budget";

describe("queuedCommentReads (ISS-15254)", () => {
  it("runs at most the concurrency in flight and starts the rest in order", async () => {
    const source = fakeCommentsSource();
    const held = new Map<string, () => void>();
    source.list.mockImplementation((targetId) => {
      const read = createDeferred<ArtifactCommentsResponse>();
      held.set(targetId, () => read.resolve(emptyPage(targetId)));
      return read.promise;
    });
    const reads = queuedCommentReads(source, 2);

    const pending = ["a", "b", "c", "d"].map((id) => reads.list(id));
    await flush();
    expect(source.list.mock.calls.map(([id]) => id)).toEqual(["a", "b"]);

    held.get("b")?.();
    await flush();
    expect(source.list.mock.calls.map(([id]) => id)).toEqual(["a", "b", "c"]);

    held.get("a")?.();
    held.get("c")?.();
    await flush();
    held.get("d")?.();
    await expect(Promise.all(pending)).resolves.toHaveLength(4);
    expect(source.list).toHaveBeenCalledTimes(4);
  });

  it("drops a queued read whose signal aborts, without reading it", async () => {
    const source = fakeCommentsSource();
    const first = createDeferred<ArtifactCommentsResponse>();
    source.list
      .mockImplementationOnce(() => first.promise)
      .mockImplementation((targetId) => Promise.resolve(emptyPage(targetId)));
    const reads = queuedCommentReads(source, 1);
    const abort = new AbortController();

    const running = reads.list("a");
    const abandoned = reads.list("b", { signal: abort.signal });
    const after = reads.list("c");
    abort.abort();
    await expect(abandoned).rejects.toBe(abort.signal.reason);
    first.resolve(emptyPage("a"));

    await expect(running).resolves.toMatchObject({ artifactId: "a" });
    await expect(after).resolves.toMatchObject({ artifactId: "c" });
    expect(source.list.mock.calls.map(([id]) => id)).toEqual(["a", "c"]);
  });

  it("frees the slot when a read fails", async () => {
    const source = fakeCommentsSource();
    source.list
      .mockRejectedValueOnce(new Error("read failed"))
      .mockImplementation((targetId) => Promise.resolve(emptyPage(targetId)));
    const reads = queuedCommentReads(source, 1);

    await expect(reads.list("a")).rejects.toThrow("read failed");
    await expect(reads.list("b")).resolves.toMatchObject({ artifactId: "b" });
  });

  it("runs thread reads through the same limit as collection reads", async () => {
    const source = fakeCommentsSource();
    const collection = createDeferred<ArtifactCommentsResponse>();
    source.list.mockImplementation(() => collection.promise);
    source.getThread.mockImplementation((threadId) =>
      Promise.resolve(makeThread({ id: threadId }))
    );
    const reads = queuedCommentReads(source, 1);

    const listed = reads.list("a");
    const thread = reads.getThread("thread-1");
    await flush();
    expect(source.getThread).not.toHaveBeenCalled();

    collection.resolve(emptyPage("a"));
    await expect(listed).resolves.toMatchObject({ artifactId: "a" });
    await expect(thread).resolves.toMatchObject({ id: "thread-1" });
    expect(source.getThread).toHaveBeenCalledExactlyOnceWith(
      "thread-1",
      undefined
    );
  });
});

describe("budgetedRealtimePort (ISS-15254)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("joins up to the budget, polls past it, and frees a slot on leave", async () => {
    const fake = createFakeRealtimePort();
    const port = budgetedRealtimePort(fake.port, 2);
    const overflow = listener();

    const leaveA = port.join("comments:a", listener());
    port.join("comments:b", listener());
    const leaveC = port.join("comments:c", overflow);
    expect(fake.joins.map(({ channel }) => channel)).toEqual([
      "comments:a",
      "comments:b",
    ]);

    await vi.advanceTimersByTimeAsync(POLL_BACKOFF.minMs);
    expect(overflow.poll).toHaveBeenCalledOnce();

    leaveC();
    await vi.advanceTimersByTimeAsync(POLL_BACKOFF.maxMs);
    expect(overflow.poll).toHaveBeenCalledOnce();

    leaveA();
    leaveA();
    expect(fake.joins[0]?.leave).toHaveBeenCalledOnce();
    port.join("comments:d", listener());
    port.join("comments:e", listener());
    expect(fake.joins.map(({ channel }) => channel)).toEqual([
      "comments:a",
      "comments:b",
      "comments:d",
    ]);
  });

  it("hands a freed slot to the oldest polling source, which stops polling", async () => {
    const fake = createFakeRealtimePort();
    const port = budgetedRealtimePort(fake.port, 2);
    const oldest = listener();
    const next = listener();

    const leaveA = port.join("comments:a", listener());
    port.join("comments:b", listener());
    const leaveOldest = port.join("comments:c", oldest);
    port.join("comments:d", next);
    leaveA();
    await flush();

    expect(fake.joins.map(({ channel }) => channel)).toEqual([
      "comments:a",
      "comments:b",
      "comments:c",
    ]);
    await vi.advanceTimersByTimeAsync(POLL_BACKOFF.maxMs);
    expect(oldest.poll).not.toHaveBeenCalled();
    expect(next.poll).toHaveBeenCalled();

    leaveOldest();
    expect(fake.joins[2]?.leave).toHaveBeenCalledOnce();
  });

  it("promotes nobody when every source leaves in the same turn", async () => {
    const fake = createFakeRealtimePort();
    const port = budgetedRealtimePort(fake.port, 1);
    const leaves = ["a", "b", "c"].map((id) =>
      port.join(`comments:${id}`, listener())
    );

    for (const leave of leaves) {
      leave();
    }
    await flush();

    expect(fake.joins.map(({ channel }) => channel)).toEqual(["comments:a"]);
  });

  it("counts a channel joined twice once against the budget", () => {
    const fake = createFakeRealtimePort();
    const port = budgetedRealtimePort(fake.port, 1);

    const leaveFirst = port.join("comments:a", listener());
    port.join("comments:a", listener());
    leaveFirst();
    port.join("comments:b", listener());

    expect(fake.joins.map(({ channel }) => channel)).toEqual([
      "comments:a",
      "comments:a",
    ]);
  });
});

function listener() {
  return {
    onSignal: vi.fn(),
    onResync: vi.fn(),
    poll: vi.fn(() => Promise.resolve()),
  } satisfies RealtimeChannelListener;
}

function emptyPage(artifactId: string): ArtifactCommentsResponse {
  return {
    artifactId,
    capabilities: capabilitiesFor(CommentPolicyKey.NativeSession),
    nextCursor: null,
    threads: [],
  };
}

async function flush(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) {
    await Promise.resolve();
  }
}
