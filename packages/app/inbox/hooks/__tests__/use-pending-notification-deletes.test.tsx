// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INBOX_COPY } from "../../lib/inbox-copy";
import {
  NOTIFICATION_UNDO_WINDOW_MS,
  usePendingNotificationDeletes,
} from "../use-pending-notification-deletes";

const mocks = vi.hoisted(() => {
  const toast = Object.assign(
    vi.fn((..._args: unknown[]) => "toast-1"),
    { dismiss: vi.fn() }
  );
  return {
    mutate: vi.fn(),
    toast,
    onSettled: undefined as ((id: string) => void) | undefined,
  };
});

vi.mock("../use-delete-notification", () => ({
  useDeleteNotification: (options?: { onSettled?: (id: string) => void }) => {
    mocks.onSettled = options?.onSettled;
    return { mutate: mocks.mutate };
  },
}));
vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: mocks.toast,
}));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("usePendingNotificationDeletes", () => {
  it("hides the row at once, says so with an Undo, and sends the delete when the window ends", () => {
    const { result } = renderHook(() => usePendingNotificationDeletes());

    act(() => result.current.request("n1"));

    expect(result.current.pendingIds.has("n1")).toBe(true);
    expect(mocks.toast).toHaveBeenCalledWith(
      INBOX_COPY.actions.deletedToast,
      expect.objectContaining({
        action: expect.objectContaining({ label: "Undo" }),
      })
    );
    expect(mocks.mutate).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(NOTIFICATION_UNDO_WINDOW_MS);
    });

    expect(mocks.mutate).toHaveBeenCalledWith("n1");
  });

  it("brings the row back and never sends the delete after Undo", () => {
    const { result } = renderHook(() => usePendingNotificationDeletes());
    act(() => result.current.request("n1"));
    const [, options] = mocks.toast.mock.calls[0] as unknown as [
      string,
      { action: { onClick: () => void } },
    ];

    act(() => options.action.onClick());
    act(() => {
      vi.advanceTimersByTime(NOTIFICATION_UNDO_WINDOW_MS * 2);
    });

    expect(result.current.pendingIds.has("n1")).toBe(false);
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("takes down the Undo toast when a waiting delete is sent early on unmount", () => {
    const { result, unmount } = renderHook(() =>
      usePendingNotificationDeletes()
    );
    act(() => result.current.request("n1"));

    unmount();

    expect(mocks.toast.dismiss).toHaveBeenCalledWith("toast-1");
  });

  it("sends a delete still waiting when the Inbox unmounts", () => {
    const { result, unmount } = renderHook(() =>
      usePendingNotificationDeletes()
    );
    act(() => result.current.request("n1"));

    unmount();

    expect(mocks.mutate).toHaveBeenCalledWith("n1");
  });

  it("releases every row whose delete settles, so a failed delete shows it again even with two in flight", () => {
    const { result } = renderHook(() => usePendingNotificationDeletes());
    act(() => result.current.request("n1"));
    act(() => result.current.request("n2"));
    act(() => {
      vi.advanceTimersByTime(NOTIFICATION_UNDO_WINDOW_MS);
    });

    act(() => mocks.onSettled?.("n1"));
    expect(result.current.pendingIds.has("n1")).toBe(false);
    expect(result.current.pendingIds.has("n2")).toBe(true);

    act(() => mocks.onSettled?.("n2"));
    expect(result.current.pendingIds.has("n2")).toBe(false);
  });
});
