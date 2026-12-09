import { hasWebStoredScrollPosition } from "@repo/app/shared/lib/history-entry-scroll-position";
import {
  clampScrollRestoreTarget,
  computeMaxScrollTop,
  hasStoredScrollPosition,
  runSessionsScrollContractConformance,
  SESSIONS_SCROLL_RESTORE_MAX_ATTEMPTS,
} from "@repo/app/shared/lib/sessions-scroll-contract";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  useSessionsHistoryScroll,
  useSessionsPageReset,
} from "../sessions-route-state";

describe("sessions route page state", () => {
  it("forces effective page 1 while reset search params are reconciling", () => {
    const { result, rerender } = renderHook(
      ({ urlPageIndex }) => useSessionsPageReset({ urlPageIndex }),
      { initialProps: { urlPageIndex: 1 } }
    );

    expect(result.current.effectivePageIndex).toBe(1);

    act(() => {
      result.current.markPageReset();
    });

    expect(result.current.effectivePageIndex).toBe(0);

    rerender({ urlPageIndex: 1 });
    expect(result.current.effectivePageIndex).toBe(0);

    rerender({ urlPageIndex: 0 });
    expect(result.current.effectivePageIndex).toBe(0);
    expect(result.current.pendingReset).toBe(false);
  });

  it("forces an arbitrary effective page while repaired search params are reconciling", () => {
    const { result, rerender } = renderHook(
      ({ urlPageIndex }) => useSessionsPageReset({ urlPageIndex }),
      { initialProps: { urlPageIndex: 5 } }
    );

    act(() => {
      result.current.markPageOverride(2);
    });

    expect(result.current.effectivePageIndex).toBe(2);

    rerender({ urlPageIndex: 5 });
    expect(result.current.effectivePageIndex).toBe(2);

    rerender({ urlPageIndex: 2 });
    expect(result.current.effectivePageIndex).toBe(2);
    expect(result.current.pendingReset).toBe(false);
  });

  it("drops a page override when a newer navigation supersedes it", () => {
    const { result, rerender } = renderHook(
      ({ urlPageIndex }) => useSessionsPageReset({ urlPageIndex }),
      { initialProps: { urlPageIndex: 5 } }
    );

    act(() => {
      result.current.markPageOverride(1);
    });
    expect(result.current.effectivePageIndex).toBe(1);

    rerender({ urlPageIndex: 3 });
    expect(result.current.effectivePageIndex).toBe(3);
    expect(result.current.pendingReset).toBe(false);
  });

  it("drops a page reset when the user paginates before the reset settles", () => {
    const { result, rerender } = renderHook(
      ({ urlPageIndex }) => useSessionsPageReset({ urlPageIndex }),
      { initialProps: { urlPageIndex: 5 } }
    );

    act(() => {
      result.current.markPageReset();
    });
    expect(result.current.effectivePageIndex).toBe(0);

    rerender({ urlPageIndex: 2 });
    expect(result.current.effectivePageIndex).toBe(2);
    expect(result.current.pendingReset).toBe(false);
  });
});

describe("sessions history scroll state", () => {
  const originalRequestAnimationFrame = globalThis.requestAnimationFrame;
  const originalCancelAnimationFrame = globalThis.cancelAnimationFrame;

  beforeEach(() => {
    globalThis.history.replaceState({ preserved: true }, "", "/sessions");
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      })
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (originalRequestAnimationFrame) {
      globalThis.requestAnimationFrame = originalRequestAnimationFrame;
    }
    if (originalCancelAnimationFrame) {
      globalThis.cancelAnimationFrame = originalCancelAnimationFrame;
    }
    globalThis.history.replaceState(null, "", "/sessions");
  });

  it("saves finite nonnegative scroll top while preserving existing history state", () => {
    const container = createScrollableElement({ scrollTop: 42 });

    renderHook(() =>
      useSessionsHistoryScroll({
        scrollKey: "sessions:page:1",
        container,
        restoreWhen: false,
      })
    );

    act(() => {
      container.dispatchEvent(new Event("scroll"));
    });

    expect(globalThis.history.state).toMatchObject({
      preserved: true,
      __symphonySessionsScroll: {
        "sessions:page:1": 42,
      },
    });
  });

  it("writes on the leading edge and coalesces the rest of a burst into one trailing write", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-22T00:00:00.000Z"));
    const replaceStateSpy = vi.spyOn(globalThis.history, "replaceState");
    const container = createScrollableElement({ scrollTop: 10 });

    renderHook(() =>
      useSessionsHistoryScroll({
        scrollKey: "sessions:page:1",
        container,
        restoreWhen: false,
      })
    );

    act(() => {
      container.dispatchEvent(new Event("scroll"));
      container.scrollTop = 20;
      container.dispatchEvent(new Event("scroll"));
      container.scrollTop = 30;
      container.dispatchEvent(new Event("scroll"));
    });

    expect(replaceStateSpy).toHaveBeenCalledTimes(1);
    expect(globalThis.history.state).toMatchObject({
      __symphonySessionsScroll: {
        "sessions:page:1": 10,
      },
    });

    act(() => {
      vi.advanceTimersByTime(250);
    });

    expect(replaceStateSpy).toHaveBeenCalledTimes(2);
    expect(globalThis.history.state).toMatchObject({
      __symphonySessionsScroll: {
        "sessions:page:1": 30,
      },
    });
  });

  it("stays under the browser replaceState rate limit while scrolling (ISS-7493)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-22T00:00:00.000Z"));
    const replaceStateSpy = vi.spyOn(globalThis.history, "replaceState");
    const container = createScrollableElement({ scrollTop: 0 });

    renderHook(() =>
      useSessionsHistoryScroll({
        scrollKey: "sessions:page:1",
        container,
        restoreWhen: false,
      })
    );

    act(() => {
      for (let tick = 0; tick < 600; tick++) {
        container.scrollTop = tick;
        container.dispatchEvent(new Event("scroll"));
        vi.advanceTimersByTime(1000 / 60);
      }
    });

    expect(replaceStateSpy.mock.calls.length).toBeLessThan(100);
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(globalThis.history.state).toMatchObject({
      __symphonySessionsScroll: {
        "sessions:page:1": 599,
      },
    });
  });

  it("restores saved scroll only after readiness is true", () => {
    globalThis.history.replaceState(
      {
        __symphonySessionsScroll: {
          "sessions:page:2": 80,
        },
      },
      "",
      "/sessions?page=3"
    );
    const container = createScrollableElement({
      clientHeight: 100,
      scrollHeight: 300,
      scrollTop: 0,
    });

    const { rerender } = renderHook(
      ({ restoreWhen }) =>
        useSessionsHistoryScroll({
          scrollKey: "sessions:page:2",
          container,
          restoreWhen,
        }),
      { initialProps: { restoreWhen: false } }
    );

    expect(container.scrollTop).toBe(0);

    rerender({ restoreWhen: true });

    expect(container.scrollTop).toBe(80);
  });

  it("does not restore a remembered position of exactly 0", () => {
    globalThis.history.replaceState(
      {
        __symphonySessionsScroll: {
          "sessions:page:9": 0,
        },
      },
      "",
      "/sessions?page=10"
    );
    const container = createScrollableElement({
      clientHeight: 100,
      scrollHeight: 300,
      scrollTop: 42,
    });

    renderHook(() =>
      useSessionsHistoryScroll({
        scrollKey: "sessions:page:9",
        container,
        restoreWhen: true,
      })
    );

    expect(container.scrollTop).toBe(42);
    expect(globalThis.requestAnimationFrame).not.toHaveBeenCalled();
  });

  it("clamps saved scroll to the container maximum", () => {
    globalThis.history.replaceState(
      {
        __symphonySessionsScroll: {
          "sessions:page:4": 500,
        },
      },
      "",
      "/sessions?page=5"
    );
    const container = createScrollableElement({
      clientHeight: 100,
      scrollHeight: 260,
      scrollTop: 0,
    });

    renderHook(() =>
      useSessionsHistoryScroll({
        scrollKey: "sessions:page:4",
        container,
        restoreWhen: true,
      })
    );

    expect(container.scrollTop).toBe(160);
  });

  it("loads a grouped list's bands until the saved position fits instead of clamping short", () => {
    globalThis.history.replaceState(
      { __symphonySessionsScroll: { "org:acme:sessions": 500 } },
      "",
      "/sessions"
    );
    const container = createScrollableElement({
      clientHeight: 100,
      scrollHeight: 260,
      scrollTop: 0,
    });
    const loadMore = vi.fn();
    const continuation = (loadedVersion: number) => ({
      hasMore: true,
      isFetching: false,
      isReady: true,
      loadedVersion,
      loadMore,
    });

    const { rerender } = renderHook(
      ({ loadedVersion }) =>
        useSessionsHistoryScroll({
          scrollKey: "org:acme:sessions",
          container,
          restoreWhen: true,
          continuation: continuation(loadedVersion),
        }),
      { initialProps: { loadedVersion: 1 } }
    );

    expect(container.scrollTop).toBe(0);
    expect(loadMore).toHaveBeenCalledTimes(1);

    Object.defineProperty(container, "scrollHeight", {
      configurable: true,
      value: 700,
    });
    rerender({ loadedVersion: 2 });

    expect(container.scrollTop).toBe(500);
    expect(loadMore).toHaveBeenCalledTimes(1);
  });

  it("ignores saved scroll when content stays non-scrollable after bounded retries", () => {
    globalThis.history.replaceState(
      {
        __symphonySessionsScroll: {
          "sessions:page:7": 80,
        },
      },
      "",
      "/sessions?page=8"
    );
    const container = createScrollableElement({
      clientHeight: 100,
      scrollHeight: 100,
      scrollTop: 17,
    });

    renderHook(() =>
      useSessionsHistoryScroll({
        scrollKey: "sessions:page:7",
        container,
        restoreWhen: true,
      })
    );

    expect(container.scrollTop).toBe(17);
    expect(globalThis.requestAnimationFrame).toHaveBeenCalledTimes(30);
  });

  it("ignores malformed or missing saved state", () => {
    globalThis.history.replaceState(
      {
        __symphonySessionsScroll: {
          "sessions:page:1": "bad",
        },
      },
      "",
      "/sessions?page=2"
    );
    const container = createScrollableElement({
      clientHeight: 100,
      scrollHeight: 300,
      scrollTop: 7,
    });

    renderHook(() =>
      useSessionsHistoryScroll({
        scrollKey: "sessions:page:1",
        container,
        restoreWhen: true,
      })
    );

    expect(container.scrollTop).toBe(7);
  });

  it("restores once per scroll key: not into a replacement container or on a readiness flip, again on a new key", () => {
    globalThis.history.replaceState(
      {
        __symphonySessionsScroll: {
          "org:a:sessions": 80,
          "org:b:sessions": 40,
        },
      },
      "",
      "/sessions"
    );
    const first = createScrollableElement();
    const { rerender } = renderHook(
      ({ scrollKey, container, restoreWhen }) =>
        useSessionsHistoryScroll({ scrollKey, container, restoreWhen }),
      {
        initialProps: {
          scrollKey: "org:a:sessions",
          container: first,
          restoreWhen: true,
        },
      }
    );
    expect(first.scrollTop).toBe(80);

    first.scrollTop = 5;
    rerender({
      scrollKey: "org:a:sessions",
      container: first,
      restoreWhen: false,
    });
    rerender({
      scrollKey: "org:a:sessions",
      container: first,
      restoreWhen: true,
    });
    expect(first.scrollTop).toBe(5);

    const replacement = createScrollableElement();
    rerender({
      scrollKey: "org:a:sessions",
      container: replacement,
      restoreWhen: true,
    });
    expect(replacement.scrollTop).toBe(0);

    rerender({
      scrollKey: "org:b:sessions",
      container: replacement,
      restoreWhen: true,
    });
    expect(replacement.scrollTop).toBe(40);
  });

  it("settles a key whose first pass finds nothing stored or nothing to scroll", () => {
    const empty = createScrollableElement();
    const { rerender } = renderHook(
      ({ scrollKey, container, restoreWhen }) =>
        useSessionsHistoryScroll({ scrollKey, container, restoreWhen }),
      {
        initialProps: {
          scrollKey: "sessions:page:1",
          container: empty,
          restoreWhen: true,
        },
      }
    );
    globalThis.history.replaceState(
      {
        __symphonySessionsScroll: {
          "sessions:page:1": 60,
          "sessions:page:2": 70,
        },
      },
      "",
      "/sessions"
    );
    rerender({
      scrollKey: "sessions:page:1",
      container: empty,
      restoreWhen: false,
    });
    rerender({
      scrollKey: "sessions:page:1",
      container: empty,
      restoreWhen: true,
    });
    expect(empty.scrollTop).toBe(0);

    const flat = createScrollableElement({ scrollHeight: 100 });
    rerender({
      scrollKey: "sessions:page:2",
      container: flat,
      restoreWhen: true,
    });
    Object.defineProperty(flat, "scrollHeight", {
      configurable: true,
      value: 300,
    });
    rerender({
      scrollKey: "sessions:page:2",
      container: flat,
      restoreWhen: false,
    });
    rerender({
      scrollKey: "sessions:page:2",
      container: flat,
      restoreWhen: true,
    });
    expect(flat.scrollTop).toBe(0);
  });

  it("removes listeners and cancels pending frames on cleanup", () => {
    const frameCallback = vi.fn();
    const requestAnimationFrameMock = vi.fn(() => 9);
    vi.stubGlobal("requestAnimationFrame", requestAnimationFrameMock);
    vi.stubGlobal("cancelAnimationFrame", frameCallback);
    globalThis.history.replaceState(
      {
        __symphonySessionsScroll: {
          "sessions:page:5": 50,
        },
      },
      "",
      "/sessions?page=6"
    );
    const container = createScrollableElement();
    const removeEventListenerSpy = vi.spyOn(container, "removeEventListener");

    const { unmount } = renderHook(() =>
      useSessionsHistoryScroll({
        scrollKey: "sessions:page:5",
        container,
        restoreWhen: true,
      })
    );

    unmount();

    expect(removeEventListenerSpy).toHaveBeenCalledWith(
      "scroll",
      expect.any(Function)
    );
    expect(frameCallback).toHaveBeenCalledWith(9);
  });
});

describe("sessions scroll contract conformance (PLN-1950 slice 5)", () => {
  it("passes the shared gate, retry-bound and clamp contract", () => {
    runSessionsScrollContractConformance({
      hostLabel: "web sessions history scroll",
      maxRestoreAttempts: SESSIONS_SCROLL_RESTORE_MAX_ATTEMPTS,
      computeMaxScrollTop,
      clampScrollRestoreTarget,
      hasStoredScrollPosition: hasWebStoredScrollPosition,
    });
  });

  it("pins that web's gate rejects a remembered 0 where the shared gate accepts it", () => {
    expect(hasStoredScrollPosition(0)).toBe(true);
    expect(hasWebStoredScrollPosition(0)).toBe(false);
  });
});

function createScrollableElement({
  clientHeight = 100,
  scrollHeight = 300,
  scrollTop = 0,
}: {
  clientHeight?: number;
  scrollHeight?: number;
  scrollTop?: number;
} = {}) {
  const container = document.createElement("div");
  Object.defineProperty(container, "clientHeight", {
    configurable: true,
    value: clientHeight,
  });
  Object.defineProperty(container, "scrollHeight", {
    configurable: true,
    value: scrollHeight,
  });
  container.scrollTop = scrollTop;
  return container;
}
