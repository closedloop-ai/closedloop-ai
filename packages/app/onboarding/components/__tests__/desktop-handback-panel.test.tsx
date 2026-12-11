import { DESKTOP_DEEP_LINK_URL } from "@repo/api/src/types/desktop-deep-link";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopHandbackPanel } from "../desktop-handback-panel";

const OPEN_BUTTON = /open the desktop app/i;
const OPENING_BUTTON = /opening the desktop app/i;
const IN_BACKGROUND = /running in the background/i;
const READY_COPY = /pick up where you left off in the desktop app/i;
const CHECK_AGAIN = /check again/i;

const detectionState = vi.hoisted(() => ({
  detected: false,
  exhausted: false,
  version: null as string | null,
}));
const rearmMock = vi.hoisted(() => vi.fn());
const detectionCalls = vi.hoisted(() => [] as unknown[][]);
vi.mock("@repo/shared-platform/detection-store", () => ({
  isGatewayDetectionExhausted: (state?: { checkedAt: number }) => {
    if (state === undefined) {
      throw new Error("exhaustion must be read from the render snapshot");
    }
    return detectionState.exhausted;
  },
  rearmGatewayDetection: rearmMock,
  useGatewayDetection: (...args: unknown[]) => {
    detectionCalls.push(args);
    return {
      checkedAt: 1,
      detected: detectionState.detected,
      loading: false,
      version: detectionState.version,
    };
  },
}));

const openDesktopAppMock = vi.hoisted(() => vi.fn());
vi.mock("../../lib/desktop-deep-link-navigation", () => ({
  openDesktopApp: openDesktopAppMock,
}));

beforeEach(() => {
  vi.useFakeTimers();
  detectionState.detected = false;
  detectionState.exhausted = false;
  detectionState.version = null;
  rearmMock.mockClear();
  openDesktopAppMock.mockClear();
  detectionCalls.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("DesktopHandbackPanel — the detection poll it asks for", () => {
  it("asks for the intentful poll, which is what the exhausted state is read against", () => {
    render(<DesktopHandbackPanel />);

    expect(detectionCalls[0]).toEqual([true, { fastPoll: true }]);
  });
});

describe("DesktopHandbackPanel — a detected desktop", () => {
  beforeEach(() => {
    detectionState.detected = true;
    detectionState.version = "1.2.3";
  });

  it("asks nothing of the user while the hand-back may still land", () => {
    const { container } = render(<DesktopHandbackPanel />);

    expect(container.firstChild).toBeNull();
    expect(
      screen.queryByRole("button", { name: OPEN_BUTTON })
    ).not.toBeInTheDocument();
  });

  it("opens the panel only once the bound elapses with this tab still in front", () => {
    render(<DesktopHandbackPanel />);
    act(() => {
      vi.advanceTimersByTime(6500);
    });

    expect(screen.getByText(IN_BACKGROUND)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: OPEN_BUTTON })).toBeEnabled();
  });

  it("never auto-fires the scheme, on mount or on any poll", () => {
    const { rerender } = render(<DesktopHandbackPanel />);
    act(() => {
      vi.advanceTimersByTime(6500);
    });
    rerender(<DesktopHandbackPanel />);
    act(() => {
      vi.advanceTimersByTime(30_000);
    });

    expect(openDesktopAppMock).not.toHaveBeenCalled();
  });

  it("never opens the panel when the tab hides, which is the hand-back working", () => {
    const visibility = vi.spyOn(document, "visibilityState", "get");
    visibility.mockReturnValue("visible");
    const { rerender } = render(<DesktopHandbackPanel />);

    visibility.mockReturnValue("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      vi.advanceTimersByTime(5000);
    });
    rerender(<DesktopHandbackPanel />);
    visibility.mockReturnValue("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      vi.advanceTimersByTime(60_000);
    });

    expect(screen.queryByText(IN_BACKGROUND)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: OPEN_BUTTON })
    ).not.toBeInTheDocument();
  });

  it("fires the payload-free deep link and nothing else", () => {
    render(<DesktopHandbackPanel />);
    act(() => {
      vi.advanceTimersByTime(6500);
    });
    fireEvent.click(screen.getByRole("button", { name: OPEN_BUTTON }));

    expect(openDesktopAppMock).toHaveBeenCalledTimes(1);
    expect(DESKTOP_DEEP_LINK_URL).toBe("closedloop://");
  });

  it("reports only that it is waiting, never that it worked", () => {
    render(<DesktopHandbackPanel />);
    act(() => {
      vi.advanceTimersByTime(6500);
    });
    fireEvent.click(screen.getByRole("button", { name: OPEN_BUTTON }));

    const button = screen.getByRole("button", { name: OPENING_BUTTON });
    expect(button).toBeDisabled();
    expect(screen.getByText(READY_COPY)).toBeInTheDocument();
    expect(screen.queryByText(IN_BACKGROUND)).not.toBeInTheDocument();
  });

  it("says the app is in the background once the click's own bound elapses, not that it failed", () => {
    render(<DesktopHandbackPanel />);
    act(() => {
      vi.advanceTimersByTime(6500);
    });
    fireEvent.click(screen.getByRole("button", { name: OPEN_BUTTON }));
    act(() => {
      vi.advanceTimersByTime(6500);
    });

    expect(screen.getByText(IN_BACKGROUND)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: OPEN_BUTTON })).toBeEnabled();
  });
});

describe("DesktopHandbackPanel — the verdict survives the detected poll loop", () => {
  beforeEach(() => {
    detectionState.detected = true;
  });

  it("still reaches the verdict when a poll snapshot lands inside the bound", () => {
    const { rerender } = render(<DesktopHandbackPanel />);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    rerender(<DesktopHandbackPanel />);
    act(() => {
      vi.advanceTimersByTime(1500);
    });

    expect(screen.getByText(IN_BACKGROUND)).toBeInTheDocument();
  });

  it("retires an open attempt when the tab hides, and does not revive it on return", () => {
    const visibility = vi.spyOn(document, "visibilityState", "get");
    visibility.mockReturnValue("visible");
    const { rerender } = render(<DesktopHandbackPanel />);
    act(() => {
      vi.advanceTimersByTime(6500);
    });
    fireEvent.click(screen.getByRole("button", { name: OPEN_BUTTON }));
    expect(screen.getByText(READY_COPY)).toBeInTheDocument();

    visibility.mockReturnValue("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      vi.advanceTimersByTime(5000);
    });
    rerender(<DesktopHandbackPanel />);
    visibility.mockReturnValue("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      vi.advanceTimersByTime(6500);
    });

    expect(screen.queryByText(IN_BACKGROUND)).not.toBeInTheDocument();
    expect(screen.queryByText(READY_COPY)).not.toBeInTheDocument();
  });
});

describe("DesktopHandbackPanel — the four-state detection model", () => {
  it("renders 'still looking' without a control while the probe is running", () => {
    render(<DesktopHandbackPanel />);

    expect(
      screen.queryByRole("button", { name: CHECK_AGAIN })
    ).not.toBeInTheDocument();
  });

  it("offers 'Check again' only once the probe has actually stopped", () => {
    detectionState.exhausted = true;
    render(<DesktopHandbackPanel />);

    expect(
      screen.getByRole("button", { name: CHECK_AGAIN })
    ).toBeInTheDocument();
  });

  it("re-arms the store's probe on an explicit re-check", () => {
    detectionState.exhausted = true;
    render(<DesktopHandbackPanel />);
    fireEvent.click(screen.getByRole("button", { name: CHECK_AGAIN }));

    expect(rearmMock).toHaveBeenCalledTimes(1);
  });

  it("charges the re-check to the user, not to the passive re-arm budget", () => {
    detectionState.exhausted = true;
    render(<DesktopHandbackPanel />);
    fireEvent.click(screen.getByRole("button", { name: CHECK_AGAIN }));

    expect(rearmMock).toHaveBeenCalledWith({ userInitiated: true });
  });

  it("never offers the desktop action while nothing was detected", () => {
    detectionState.exhausted = true;
    render(<DesktopHandbackPanel />);

    expect(
      screen.queryByRole("button", { name: OPEN_BUTTON })
    ).not.toBeInTheDocument();
  });
});
