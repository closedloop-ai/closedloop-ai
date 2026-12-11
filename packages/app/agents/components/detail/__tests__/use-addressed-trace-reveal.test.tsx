// @vitest-environment jsdom
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createWrapper } from "../../../../shared/test-utils";
import { useAddressedTraceReveal } from "../use-addressed-trace-reveal";

const mocks = vi.hoisted(() => ({ getThread: vi.fn() }));

vi.mock("../../../../shared/comments/use-artifact-comments", () => ({
  useHttpCommentsDataSource: () => ({ getThread: mocks.getThread }),
}));

const TRACE_ANCHOR = {
  kind: CommentAnchorKind.Trace,
  traceId: "t",
  turnId: "u",
  row: 7,
  selectedText: "x",
  sourceText: "x",
  startOffset: 0,
  endOffset: 1,
};

function setup(over: Partial<Parameters<typeof useAddressedTraceReveal>[0]>) {
  const jump = vi.fn();
  const onReveal = vi.fn();
  const props = {
    threadId: "thread-1",
    enabled: true,
    traceRowsRendered: true,
    traceJump: { current: jump },
    onReveal,
    ...over,
  };
  renderHook(() => useAddressedTraceReveal(props), {
    wrapper: createWrapper(),
  });
  return { jump, onReveal };
}

describe("useAddressedTraceReveal", () => {
  it("jumps to the anchored row once and highlights it, when the trace has rows", async () => {
    mocks.getThread.mockResolvedValue({ anchor: TRACE_ANCHOR });

    const { jump, onReveal } = setup({});

    await waitFor(() => expect(jump).toHaveBeenCalledWith(7));
    expect(jump).toHaveBeenCalledTimes(1);
    expect(onReveal).toHaveBeenCalledWith(
      expect.objectContaining({ row: 7, traceId: "t" })
    );
  });

  it("waits for the trace to have rows", async () => {
    mocks.getThread.mockResolvedValue({ anchor: TRACE_ANCHOR });

    const { jump } = setup({ traceRowsRendered: false });

    await waitFor(() => expect(mocks.getThread).toHaveBeenCalled());
    expect(jump).not.toHaveBeenCalled();
  });

  it("does nothing for a thread that is not on a trace row", async () => {
    mocks.getThread.mockResolvedValue({ anchor: null });

    const { jump } = setup({});

    await waitFor(() => expect(mocks.getThread).toHaveBeenCalled());
    expect(jump).not.toHaveBeenCalled();
  });

  it("reads nothing where the shell has its own rail", () => {
    mocks.getThread.mockClear();

    const { jump } = setup({ enabled: false });

    expect(mocks.getThread).not.toHaveBeenCalled();
    expect(jump).not.toHaveBeenCalled();
  });
});
