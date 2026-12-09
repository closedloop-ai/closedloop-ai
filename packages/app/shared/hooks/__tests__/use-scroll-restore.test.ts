import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  type ScrollRestoreContinuation,
  useScrollRestore,
} from "../use-scroll-restore";

function createMockContainer(scrollTop = 0) {
  const container = document.createElement("div");
  let _scrollTop = scrollTop;
  Object.defineProperty(container, "scrollTop", {
    get: () => _scrollTop,
    set: (v: number) => {
      _scrollTop = v;
    },
    configurable: true,
  });
  Object.defineProperty(container, "scrollHeight", {
    value: 1000,
    configurable: true,
  });
  Object.defineProperty(container, "clientHeight", {
    value: 500,
    configurable: true,
  });
  return container;
}

describe("useScrollRestore", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  test("saves scroll position to localStorage after debounced scroll", () => {
    const container = createMockContainer();

    renderHook(() => useScrollRestore("scroll-key", container));

    Object.defineProperty(container, "scrollTop", {
      get: () => 250,
      set: () => {},
      configurable: true,
    });
    container.dispatchEvent(new Event("scroll"));

    vi.advanceTimersByTime(300);

    const stored = localStorage.getItem("scroll-key");
    expect(stored).not.toBeNull();
    const envelope = JSON.parse(stored!);
    expect(envelope.data).toBe(250);
  });

  test("restores saved scroll position on mount", () => {
    const container = createMockContainer(0);

    localStorage.setItem(
      "scroll-key",
      JSON.stringify({ savedAt: Date.now(), data: 400 })
    );

    const rafCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });

    renderHook(() => useScrollRestore("scroll-key", container));

    for (const cb of rafCallbacks) {
      cb(0);
    }

    expect(container.scrollTop).toBe(400);

    vi.mocked(globalThis.requestAnimationFrame).mockRestore();
  });

  test("does not restore expired scroll position", () => {
    const container = createMockContainer(0);

    const eightDaysAgo = Date.now() - 8 * 24 * 60 * 60 * 1000;
    localStorage.setItem(
      "scroll-key",
      JSON.stringify({ savedAt: eightDaysAgo, data: 300 })
    );

    const rafCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });

    renderHook(() => useScrollRestore("scroll-key", container));

    for (const cb of rafCallbacks) {
      cb(0);
    }

    expect(container.scrollTop).toBe(0);

    vi.mocked(globalThis.requestAnimationFrame).mockRestore();
  });

  test("clearPosition cancels pending debounce timer", () => {
    const container = createMockContainer();

    const { result } = renderHook(() =>
      useScrollRestore("scroll-key", container)
    );

    Object.defineProperty(container, "scrollTop", {
      get: () => 250,
      set: () => {},
      configurable: true,
    });
    container.dispatchEvent(new Event("scroll"));

    result.current.clearPosition();

    vi.advanceTimersByTime(300);

    const stored = localStorage.getItem("scroll-key");
    const envelope = stored ? JSON.parse(stored) : null;
    expect(envelope === null || envelope.data === 0).toBe(true);
  });

  test("saves last scroll position on unmount even if debounce timer has not fired", () => {
    const container = createMockContainer();

    const { unmount } = renderHook(() =>
      useScrollRestore("scroll-key", container)
    );

    Object.defineProperty(container, "scrollTop", {
      get: () => 250,
      set: () => {},
      configurable: true,
    });
    container.dispatchEvent(new Event("scroll"));

    unmount();

    vi.advanceTimersByTime(300);

    const stored = localStorage.getItem("scroll-key");
    expect(stored).not.toBeNull();
    const envelope = JSON.parse(stored!);
    expect(envelope.data).toBe(250);
  });

  test("restores into a replacement container after the first one is unmounted", () => {
    localStorage.setItem(
      "scroll-key",
      JSON.stringify({ savedAt: Date.now(), data: 400 })
    );

    const rafCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });

    const first = createMockContainer(0);
    const { rerender } = renderHook(
      ({ container }: { container: HTMLElement | null }) =>
        useScrollRestore("scroll-key", container),
      { initialProps: { container: first as HTMLElement | null } }
    );
    for (const cb of rafCallbacks.splice(0)) {
      cb(0);
    }
    expect(first.scrollTop).toBe(400);

    rerender({ container: null });

    const replacement = createMockContainer(0);
    rerender({ container: replacement });
    for (const cb of rafCallbacks.splice(0)) {
      cb(0);
    }

    expect(replacement.scrollTop).toBe(400);

    vi.mocked(globalThis.requestAnimationFrame).mockRestore();
  });

  test("re-arms the restore when the key changes under a container that never unmounts", () => {
    const container = createMockContainer(0);
    localStorage.setItem(
      "scroll-key-org-a",
      JSON.stringify({ savedAt: Date.now(), data: 400 })
    );
    localStorage.setItem(
      "scroll-key-org-b",
      JSON.stringify({ savedAt: Date.now(), data: 120 })
    );

    const rafCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });

    const { rerender } = renderHook(
      ({ key }: { key: string }) => useScrollRestore(key, container),
      { initialProps: { key: "scroll-key-org-a" } }
    );
    for (const cb of rafCallbacks.splice(0)) {
      cb(0);
    }
    expect(container.scrollTop).toBe(400);

    rerender({ key: "scroll-key-org-b" });
    for (const cb of rafCallbacks.splice(0)) {
      cb(0);
    }

    expect(container.scrollTop).toBe(120);

    vi.mocked(globalThis.requestAnimationFrame).mockRestore();
  });

  test("cleans up requestAnimationFrame on unmount", () => {
    const container = createMockContainer(0);

    localStorage.setItem(
      "scroll-key",
      JSON.stringify({ savedAt: Date.now(), data: 400 })
    );

    const rafCalls: FrameRequestCallback[] = [];
    vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((cb) => {
      rafCalls.push(cb);
      return rafCalls.length;
    });
    const cancelSpy = vi
      .spyOn(globalThis, "cancelAnimationFrame")
      .mockImplementation(() => {});

    const { unmount } = renderHook(() =>
      useScrollRestore("scroll-key", container)
    );

    expect(globalThis.requestAnimationFrame).toHaveBeenCalledTimes(1);
    expect(rafCalls).toHaveLength(1);
    const scheduledFrameId = vi.mocked(globalThis.requestAnimationFrame).mock
      .results[0].value;

    unmount();

    expect(cancelSpy).toHaveBeenCalledWith(scheduledFrameId);

    vi.mocked(globalThis.requestAnimationFrame).mockRestore();
    cancelSpy.mockRestore();
  });

  describe("a list that loads as it scrolls (ISS-13993)", () => {
    const continuation: ScrollRestoreContinuation = {
      hasMore: false,
      isFetching: false,
      isReady: true,
      loadedVersion: 1,
      loadMore: vi.fn(),
    };

    function captureFrames(): FrameRequestCallback[] {
      const frames: FrameRequestCallback[] = [];
      vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((cb) => {
        frames.push(cb);
        return frames.length;
      });
      return frames;
    }

    function runFrames(frames: FrameRequestCallback[]) {
      for (const cb of frames.splice(0)) {
        cb(0);
      }
    }

    test.each([
      { label: "an unkeyed source", key: null },
      { label: "a keyed list with nothing saved yet", key: "scroll-key" },
    ])(
      "does not write this visit's save back over the reader on $label",
      ({ key }) => {
        const frames = captureFrames();
        const container = createMockContainer(0);
        renderHook(() => useScrollRestore(key, container, continuation));
        runFrames(frames);

        container.scrollTop = 300;
        container.dispatchEvent(new Event("scroll"));
        act(() => {
          vi.advanceTimersByTime(300);
        });
        container.scrollTop = 0;
        runFrames(frames);

        expect(container.scrollTop).toBe(0);
      }
    );

    test("restores a position saved before this visit once its key resolves", () => {
      localStorage.setItem(
        "scroll-key",
        JSON.stringify({ savedAt: Date.now() - 60_000, data: 400 })
      );
      const frames = captureFrames();
      const container = createMockContainer(0);
      const { rerender } = renderHook(
        ({ key }: { key: string | null }) =>
          useScrollRestore(key, container, continuation),
        { initialProps: { key: null as string | null } }
      );
      runFrames(frames);
      expect(container.scrollTop).toBe(0);

      rerender({ key: "scroll-key" });
      runFrames(frames);

      expect(container.scrollTop).toBe(400);
    });

    test("restores a pre-visit position under a resolved key even when it equals an own save made under the held key", () => {
      localStorage.setItem(
        "scroll-key",
        JSON.stringify({ savedAt: Date.now() - 60_000, data: 300 })
      );
      const frames = captureFrames();
      const container = createMockContainer(0);
      const { rerender } = renderHook(
        ({ key }: { key: string | null }) =>
          useScrollRestore(key, container, continuation),
        { initialProps: { key: null as string | null } }
      );
      runFrames(frames);
      container.scrollTop = 300;
      container.dispatchEvent(new Event("scroll"));
      act(() => {
        vi.advanceTimersByTime(300);
      });
      runFrames(frames);
      container.scrollTop = 0;

      rerender({ key: "scroll-key" });
      runFrames(frames);

      expect(container.scrollTop).toBe(300);
    });

    test("restores a position saved before this visit that is read after mount", () => {
      const frames = captureFrames();
      const container = createMockContainer(0);
      renderHook(() => useScrollRestore("scroll-key", container, continuation));
      runFrames(frames);
      expect(container.scrollTop).toBe(0);

      act(() => {
        localStorage.setItem(
          "scroll-key",
          JSON.stringify({ savedAt: Date.now() - 60_000, data: 400 })
        );
        globalThis.dispatchEvent(
          new StorageEvent("storage", { key: "scroll-key" })
        );
      });
      runFrames(frames);

      expect(container.scrollTop).toBe(400);
    });

    test("still restores a pending pre-visit position equal to a later own save", () => {
      const fetching: ScrollRestoreContinuation = {
        ...continuation,
        isFetching: true,
      };
      const frames = captureFrames();
      const container = createMockContainer(0);
      const { rerender } = renderHook(
        ({ walk }: { walk: ScrollRestoreContinuation }) =>
          useScrollRestore("scroll-key", container, walk),
        { initialProps: { walk: fetching } }
      );
      act(() => {
        localStorage.setItem(
          "scroll-key",
          JSON.stringify({ savedAt: Date.now() - 60_000, data: 300 })
        );
        globalThis.dispatchEvent(
          new StorageEvent("storage", { key: "scroll-key" })
        );
      });
      runFrames(frames);

      container.scrollTop = 300;
      container.dispatchEvent(new Event("scroll"));
      act(() => {
        vi.advanceTimersByTime(300);
      });
      container.scrollTop = 0;
      rerender({ walk: continuation });
      runFrames(frames);

      expect(container.scrollTop).toBe(300);
    });

    test("restores this visit's last save when the list is returned to", () => {
      const frames = captureFrames();
      const first = createMockContainer(0);
      const { unmount } = renderHook(() =>
        useScrollRestore("scroll-key", first, continuation)
      );
      runFrames(frames);
      first.scrollTop = 300;
      first.dispatchEvent(new Event("scroll"));
      act(() => {
        vi.advanceTimersByTime(300);
      });
      unmount();

      const returned = createMockContainer(0);
      renderHook(() => useScrollRestore("scroll-key", returned, continuation));
      runFrames(frames);

      expect(returned.scrollTop).toBe(300);
    });

    test("restores this visit's save into a replacement container", () => {
      const frames = captureFrames();
      const first = createMockContainer(0);
      const { rerender } = renderHook(
        ({ container }: { container: HTMLElement | null }) =>
          useScrollRestore("scroll-key", container, continuation),
        { initialProps: { container: first as HTMLElement | null } }
      );
      runFrames(frames);
      first.scrollTop = 300;
      first.dispatchEvent(new Event("scroll"));
      act(() => {
        vi.advanceTimersByTime(300);
      });

      rerender({ container: null });
      const replacement = createMockContainer(0);
      rerender({ container: replacement });
      runFrames(frames);

      expect(replacement.scrollTop).toBe(300);
    });
  });

  describe("history-entry storage", () => {
    afterEach(() => {
      globalThis.history.replaceState(null, "", globalThis.location.href);
    });

    test("clearPosition drops the pending write and the entry's position", () => {
      const container = createMockContainer(250);
      const { result } = renderHook(() =>
        useScrollRestore("scroll-key", container, undefined, {
          historyStateKey: "__scrollSlot",
        })
      );

      container.dispatchEvent(new Event("scroll"));
      expect(globalThis.history.state).toMatchObject({
        __scrollSlot: { "scroll-key": 250 },
      });

      container.scrollTop = 400;
      container.dispatchEvent(new Event("scroll"));
      result.current.clearPosition();
      vi.advanceTimersByTime(300);

      expect(globalThis.history.state).toMatchObject({
        __scrollSlot: { "scroll-key": 0 },
      });
    });
  });
});
