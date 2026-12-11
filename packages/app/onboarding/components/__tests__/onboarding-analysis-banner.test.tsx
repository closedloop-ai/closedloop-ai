import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BANNER_EXIT_ANIMATION_MS,
  OnboardingAnalysisBanner,
} from "../onboarding-analysis-banner";

const RATIO_TEXT = /^[\d,]+ \/ [\d,]+$/;

describe("OnboardingAnalysisBanner", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps the default headline and announces an optional host stage without the counter", () => {
    const props = { active: true, analyzed: 5, found: 10, percent: 50 };
    const { rerender } = render(<OnboardingAnalysisBanner {...props} />);
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("Analyzing session records");
    expect(status.contains(screen.getByText("5 / 10"))).toBe(false);

    rerender(<OnboardingAnalysisBanner {...props} label="Opening store" />);
    expect(status.textContent).toBe("Opening store");
    rerender(<OnboardingAnalysisBanner {...props} label={null} />);
    expect(status.textContent).toBe("Analyzing session records");
  });

  it("ISS-13909: states a host's detail and help link, and nothing extra without them", () => {
    const props = { active: true, analyzed: null, found: null, percent: null };
    const detail = "The local store could not be opened.";
    const helpLink = { href: "https://example.test/help", label: "Help" };
    const { rerender } = render(<OnboardingAnalysisBanner {...props} />);
    expect(screen.queryByText(detail)).toBeNull();
    expect(screen.queryAllByRole("link")).toHaveLength(0);

    rerender(
      <OnboardingAnalysisBanner
        {...props}
        detail={detail}
        helpLink={helpLink}
      />
    );
    expect(screen.getByText(detail)).not.toBeNull();
    const link = screen.getByRole("link", { name: helpLink.label });
    expect(link.getAttribute("href")).toBe(helpLink.href);
    expect(link.getAttribute("rel")).toBe("noreferrer");
  });

  it("renders the analyzed/found ratio when both counts are measured", () => {
    render(
      <OnboardingAnalysisBanner
        active
        analyzed={1234}
        found={5678}
        percent={22}
      />
    );

    expect(screen.getByText("1,234 / 5,678")).not.toBeNull();
  });

  it.each([null, 40])(
    "sweeps at %s, and renders no control beside the counter (ISS-10940)",
    (percent) => {
      render(
        <OnboardingAnalysisBanner
          active
          analyzed={5}
          found={10}
          percent={percent}
        />
      );
      const bar = screen.getByRole("progressbar");
      expect(screen.getByText("5 / 10")).not.toBeNull();
      expect(bar.querySelector('[data-slot="progress-sheen"]')).not.toBeNull();
      expect(bar.getAttribute("aria-valuenow")).toBe(
        percent === null ? null : String(percent)
      );
      expect(screen.queryAllByRole("button")).toHaveLength(0);
    }
  );

  it("renders no counter when either count is unmeasured, paired against a measured control", () => {
    const { unmount: unmountNoAnalyzed } = render(
      <OnboardingAnalysisBanner
        active
        analyzed={null}
        found={10}
        percent={50}
      />
    );
    expect(screen.queryByText(RATIO_TEXT)).toBeNull();
    unmountNoAnalyzed();

    const { unmount: unmountNoFound } = render(
      <OnboardingAnalysisBanner
        active
        analyzed={10}
        found={null}
        percent={50}
      />
    );
    expect(screen.queryByText(RATIO_TEXT)).toBeNull();
    unmountNoFound();

    render(
      <OnboardingAnalysisBanner active analyzed={5} found={10} percent={50} />
    );
    expect(screen.getByText("5 / 10")).not.toBeNull();
  });

  it("holds its reported height through the exit animation and clears it at unmount", () => {
    vi.useFakeTimers();
    const onHeightChange = vi.fn();
    const { rerender } = render(
      <OnboardingAnalysisBanner
        active
        analyzed={5}
        found={10}
        onHeightChange={onHeightChange}
        percent={50}
      />
    );

    expect(onHeightChange).toHaveBeenCalledWith(expect.any(Number));

    onHeightChange.mockClear();
    rerender(
      <OnboardingAnalysisBanner
        active={false}
        analyzed={5}
        found={10}
        onHeightChange={onHeightChange}
        percent={50}
      />
    );

    expect(screen.getByRole("status", { hidden: true })).not.toBeNull();
    expect(onHeightChange).not.toHaveBeenCalledWith(0);

    act(() => {
      vi.advanceTimersByTime(BANNER_EXIT_ANIMATION_MS);
    });

    expect(screen.queryByRole("status", { hidden: true })).toBeNull();
    expect(onHeightChange).toHaveBeenCalledWith(0);
  });

  describe("exit animation", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("keeps the banner mounted through the exit animation, then unmounts it", () => {
      vi.useFakeTimers();
      const { rerender } = render(
        <OnboardingAnalysisBanner active analyzed={5} found={10} percent={50} />
      );
      expect(screen.getByRole("status")).not.toBeNull();

      rerender(
        <OnboardingAnalysisBanner
          active={false}
          analyzed={5}
          found={10}
          percent={50}
        />
      );
      expect(screen.getByRole("status", { hidden: true })).not.toBeNull();

      act(() => {
        vi.advanceTimersByTime(BANNER_EXIT_ANIMATION_MS);
      });

      expect(screen.queryByRole("status", { hidden: true })).toBeNull();
    });
  });
});

describe("height reporting is bounded", () => {
  let observers: { callback: ResizeObserverCallback; observeCount: number }[] =
    [];
  let measuredHeight = 36;
  let restoreRect: (() => void) | undefined;
  let restoreObserver: (() => void) | undefined;

  beforeEach(() => {
    observers = [];
    measuredHeight = 36;
    const originalRect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function getRect() {
      return {
        bottom: measuredHeight,
        height: measuredHeight,
        left: 0,
        right: 100,
        toJSON: () => ({}),
        top: 0,
        width: 100,
        x: 0,
        y: 0,
      } as DOMRect;
    };
    restoreRect = () => {
      Element.prototype.getBoundingClientRect = originalRect;
    };
    const originalObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      private readonly record: {
        callback: ResizeObserverCallback;
        observeCount: number;
      };
      constructor(callback: ResizeObserverCallback) {
        this.record = { callback, observeCount: 0 };
        observers.push(this.record);
      }
      observe() {
        this.record.observeCount += 1;
      }
      unobserve() {
        return;
      }
      disconnect() {
        return;
      }
    } as unknown as typeof ResizeObserver;
    restoreObserver = () => {
      globalThis.ResizeObserver = originalObserver;
    };
  });

  afterEach(() => {
    restoreRect?.();
    restoreObserver?.();
  });

  function fireObservers() {
    act(() => {
      for (const observer of observers) {
        observer.callback([], {} as ResizeObserver);
      }
    });
  }

  it("observes once across re-renders and reports only when the height changes", () => {
    const onHeightChange = vi.fn();
    const props = {
      active: true,
      analyzed: 5,
      found: 10,
      onHeightChange,
    };
    const { rerender } = render(
      <OnboardingAnalysisBanner {...props} percent={10} />
    );

    expect(onHeightChange).toHaveBeenCalledWith(36);
    const reportsAfterMount = onHeightChange.mock.calls.length;

    for (const percent of [20, 30, 40, 50, 60]) {
      rerender(<OnboardingAnalysisBanner {...props} percent={percent} />);
      fireObservers();
    }

    expect(observers).toHaveLength(1);
    expect(observers[0].observeCount).toBe(1);
    expect(onHeightChange.mock.calls.length).toBe(reportsAfterMount);

    measuredHeight = 48;
    fireObservers();
    expect(onHeightChange).toHaveBeenLastCalledWith(48);
  });

  it("keeps stating what it last said while it animates out, not the default", () => {
    vi.useFakeTimers();
    const props = {
      analyzed: 5,
      counterUnit: "source files",
      found: 5,
      label: "5 saved sessions still available",
      percent: 100,
    };
    const { rerender } = render(
      <OnboardingAnalysisBanner {...props} active={true} />
    );
    expect(screen.getByText("5 saved sessions still available")).toBeTruthy();

    rerender(
      <OnboardingAnalysisBanner
        active={false}
        analyzed={null}
        found={null}
        label={null}
        percent={null}
      />
    );

    expect(screen.getByText("5 saved sessions still available")).toBeTruthy();
    expect(screen.queryByText("Analyzing session records")).toBeNull();
    expect(screen.getByText("5 / 5 source files")).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(BANNER_EXIT_ANIMATION_MS);
    });
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("keeps stating live content while it animates out when the host is still stating it", () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <OnboardingAnalysisBanner
        active
        analyzed={261}
        found={270}
        percent={97}
      />
    );
    expect(screen.getByText("261 / 270")).toBeTruthy();

    rerender(
      <OnboardingAnalysisBanner
        active={false}
        analyzed={270}
        found={270}
        percent={100}
      />
    );

    expect(screen.getByText("270 / 270")).toBeTruthy();
    expect(screen.queryByText("261 / 270")).toBeNull();
    expect(
      screen
        .getByRole("progressbar", { hidden: true })
        .getAttribute("aria-valuenow")
    ).toBe("100");

    act(() => {
      vi.advanceTimersByTime(BANNER_EXIT_ANIMATION_MS);
    });
    expect(screen.queryByRole("progressbar", { hidden: true })).toBeNull();
  });

  it("re-measures once the surface exists, when active flips on after mount", () => {
    const onHeightChange = vi.fn();
    const props = { analyzed: 5, found: 10, onHeightChange, percent: 10 };
    const { rerender } = render(
      <OnboardingAnalysisBanner {...props} active={false} />
    );
    expect(onHeightChange).toHaveBeenLastCalledWith(0);

    rerender(<OnboardingAnalysisBanner {...props} active={true} />);
    expect(onHeightChange).toHaveBeenLastCalledWith(36);
  });
});
