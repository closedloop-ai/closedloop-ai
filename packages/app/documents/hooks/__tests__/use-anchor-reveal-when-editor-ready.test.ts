import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAnchorRevealWhenEditorReady } from "../use-anchor-reveal-when-editor-ready";

const scrollToAnchor = vi.fn();

function revealOf(threadId: string): () => void {
  return () => scrollToAnchor(threadId);
}

describe("useAnchorRevealWhenEditorReady", () => {
  beforeEach(() => {
    scrollToAnchor.mockClear();
  });

  it("scrolls at once when the editor already has content", () => {
    const { result } = renderHook(() => useAnchorRevealWhenEditorReady(true));

    result.current(revealOf("thread-1"));

    expect(scrollToAnchor).toHaveBeenCalledExactlyOnceWith("thread-1");
  });

  it("holds a reveal until the editor has content, then scrolls once", () => {
    const { result, rerender } = renderHook(
      ({ ready }) => useAnchorRevealWhenEditorReady(ready),
      { initialProps: { ready: false } }
    );

    result.current(revealOf("thread-1"));
    expect(scrollToAnchor).not.toHaveBeenCalled();

    rerender({ ready: true });
    expect(scrollToAnchor).toHaveBeenCalledExactlyOnceWith("thread-1");

    rerender({ ready: false });
    rerender({ ready: true });
    expect(scrollToAnchor).toHaveBeenCalledTimes(1);
  });

  it("reveals only the latest thread requested while waiting", () => {
    const { result, rerender } = renderHook(
      ({ ready }) => useAnchorRevealWhenEditorReady(ready),
      { initialProps: { ready: false } }
    );

    result.current(revealOf("thread-1"));
    result.current(revealOf("thread-2"));
    rerender({ ready: true });

    expect(scrollToAnchor).toHaveBeenCalledExactlyOnceWith("thread-2");
  });
});
