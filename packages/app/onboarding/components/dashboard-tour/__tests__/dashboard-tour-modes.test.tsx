import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardTourAnchor } from "../../../../insights/components/overview/dashboard-tour-anchors";
import { Tour } from "../dashboard-tour";
import { SPOTLIGHT_PAD } from "../dashboard-tour-geometry";
import type { TourStep } from "../dashboard-tour-types";
import {
  mountAnchor,
  mountSkipTargetButton,
  overlayLayer,
  restoreTourDom,
  SKIP_ANIMATION_MS,
  stubScrollTo,
} from "./dashboard-tour.test-helpers";

const EMPTY_RUN_LIST = /empty run list/;

const MEASURE_INTERVAL_MS = 50;

const BACK_BUTTON = /Back/;
const NEXT_BUTTON = /Next/;

const SECOND_STEP: TourStep = {
  sel: DashboardTourAnchor.Activity,
  eyebrow: "Activity",
  title: "When the work happens",
  body: "Second body.",
};

const SPOTLIGHT_STEP: TourStep = {
  sel: DashboardTourAnchor.Prs,
  eyebrow: "Throughput",
  title: "Shipping velocity",
  body: "Spotlight body.",
};

const UNLABELLED_STEP: TourStep = {
  sel: DashboardTourAnchor.Models,
  title: "Spend",
  body: "Cost body.",
};

const SKIP_BLOCKER = 0;
const SKIP_TEXT_BUTTON = 1;

function skipControl(which: number): HTMLElement {
  return screen.getAllByRole("button", { name: "Skip tour" })[
    which
  ] as HTMLElement;
}

function stubAnchorTop(anchor: HTMLElement, top: () => number): void {
  anchor.getBoundingClientRect = () => {
    if (!anchor.isConnected) {
      return {
        top: 0,
        left: 0,
        width: 0,
        height: 0,
        right: 0,
        bottom: 0,
        x: 0,
        y: 0,
      } as DOMRect;
    }
    return {
      top: top(),
      left: 0,
      width: 200,
      height: 50,
      right: 200,
      bottom: top() + 50,
      x: 0,
      y: top(),
    } as DOMRect;
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  stubScrollTo();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  restoreTourDom();
});

describe("Tour — activation", () => {
  it("renders nothing while inactive", () => {
    const { container } = render(
      <Tour
        active={false}
        onClose={vi.fn()}
        resolveSteps={() => [SPOTLIGHT_STEP, SECOND_STEP]}
      />
    );

    expect(container.firstChild).toBeNull();
  });

  it("does not resolve a run while the tour is shut", () => {
    const resolveSteps = vi.fn(() => [SPOTLIGHT_STEP, SECOND_STEP]);

    render(
      <Tour active={false} onClose={vi.fn()} resolveSteps={resolveSteps} />
    );

    expect(resolveSteps).not.toHaveBeenCalled();
  });

  it("resolves once, on the render that opens the run", () => {
    const resolveSteps = vi.fn(() => [SPOTLIGHT_STEP, SECOND_STEP]);
    const { rerender } = render(
      <Tour active={false} onClose={vi.fn()} resolveSteps={resolveSteps} />
    );

    rerender(<Tour active onClose={vi.fn()} resolveSteps={resolveSteps} />);
    const afterActivation = resolveSteps.mock.calls.length;
    rerender(<Tour active onClose={vi.fn()} resolveSteps={resolveSteps} />);

    expect(afterActivation).toBe(1);
    expect(resolveSteps).toHaveBeenCalledTimes(1);
  });

  it("refuses to open a run its caller resolved to nothing", () => {
    expect(() =>
      render(<Tour active onClose={vi.fn()} resolveSteps={() => []} />)
    ).toThrow(EMPTY_RUN_LIST);
  });

  it("renders nothing rather than taking the shell down in production", () => {
    vi.stubEnv("NODE_ENV", "production");

    const { container } = render(
      <Tour active onClose={vi.fn()} resolveSteps={() => []} />
    );

    expect(container.firstChild).toBeNull();
  });

  it("reports an empty run over instead of going silent", () => {
    vi.stubEnv("NODE_ENV", "production");
    const onClose = vi.fn();

    render(<Tour active onClose={onClose} resolveSteps={() => []} />);

    expect(onClose.mock.calls).toEqual([["empty"]]);
  });

  it("says nothing about a run that is merely shut", () => {
    vi.stubEnv("NODE_ENV", "production");
    const onClose = vi.fn();

    render(<Tour active={false} onClose={onClose} resolveSteps={() => []} />);

    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("Tour — spotlight steps", () => {
  it("uses the step's own eyebrow when it has one", () => {
    render(
      <Tour active onClose={vi.fn()} resolveSteps={() => [SPOTLIGHT_STEP]} />
    );

    expect(screen.getByText("Throughput")).toBeTruthy();
  });

  it("falls back to a positional label when the step has no eyebrow", () => {
    render(
      <Tour active onClose={vi.fn()} resolveSteps={() => [UNLABELLED_STEP]} />
    );

    expect(screen.getByText("Step 1")).toBeTruthy();
  });

  it("scrolls a measurable anchor into view and keeps the callout readable", () => {
    mountAnchor("prs");

    render(
      <Tour active onClose={vi.fn()} resolveSteps={() => [SPOTLIGHT_STEP]} />
    );

    expect(Element.prototype.scrollTo).toHaveBeenCalled();
    expect(screen.getByText("Shipping velocity")).toBeTruthy();
  });

  it("still shows the step when its anchor is not on screen", () => {
    render(
      <Tour active onClose={vi.fn()} resolveSteps={() => [SPOTLIGHT_STEP]} />
    );

    expect(screen.getByText("Shipping velocity")).toBeTruthy();
    expect(screen.getByText("Spotlight body.")).toBeTruthy();
  });

  it("follows an anchor that moves after the scroll was asked for", () => {
    const anchor = mountAnchor("prs");
    let anchorTop = 100;
    stubAnchorTop(anchor, () => anchorTop);

    const { container } = render(
      <Tour active onClose={vi.fn()} resolveSteps={() => [SPOTLIGHT_STEP]} />
    );
    expect(overlayLayer(container).style.top).toBe(`${100 - SPOTLIGHT_PAD}px`);

    anchorTop = 420;
    act(() => {
      vi.advanceTimersByTime(MEASURE_INTERVAL_MS);
    });

    expect(overlayLayer(container).style.top).toBe(`${420 - SPOTLIGHT_PAD}px`);
  });

  it("falls back to the full-dim scrim when its anchor disappears mid-tour", () => {
    const anchor = mountAnchor("prs");
    stubAnchorTop(anchor, () => 100);
    const { container } = render(
      <Tour active onClose={vi.fn()} resolveSteps={() => [SPOTLIGHT_STEP]} />
    );
    const dialog = screen.getByRole("dialog", { name: "Shipping velocity" });
    expect(document.activeElement).toBe(dialog);
    expect(overlayLayer(container).style.top).toBe(`${100 - SPOTLIGHT_PAD}px`);

    anchor.remove();
    act(() => {
      vi.advanceTimersByTime(MEASURE_INTERVAL_MS);
    });

    expect(overlayLayer(container).style.top).toBe("");
    expect(screen.getByText("Spotlight body.")).toBeTruthy();
    expect(document.activeElement).toBe(dialog);
  });
});

describe("Tour — stepping through", () => {
  it("offers no Back on the first step", () => {
    render(
      <Tour
        active
        onClose={vi.fn()}
        resolveSteps={() => [SPOTLIGHT_STEP, SECOND_STEP]}
      />
    );

    expect(screen.queryByRole("button", { name: BACK_BUTTON })).toBeNull();
  });

  it("advances to the next step and back again", () => {
    render(
      <Tour
        active
        onClose={vi.fn()}
        resolveSteps={() => [SPOTLIGHT_STEP, SECOND_STEP]}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: NEXT_BUTTON }));
    expect(screen.getByText("When the work happens")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: BACK_BUTTON }));
    expect(screen.getByText("Shipping velocity")).toBeTruthy();
  });

  it("shows Next on a middle step and completes from the last one", () => {
    const onClose = vi.fn();
    render(
      <Tour
        active
        onClose={onClose}
        resolveSteps={() => [SPOTLIGHT_STEP, SECOND_STEP, UNLABELLED_STEP]}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: NEXT_BUTTON }));
    fireEvent.click(screen.getByRole("button", { name: NEXT_BUTTON }));
    expect(screen.getByText("Spend")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onClose).toHaveBeenCalledWith("done");
  });
});

describe("Tour — skipping", () => {
  it("closes immediately when there is no button to animate into", () => {
    const onClose = vi.fn();
    render(
      <Tour
        active
        onClose={onClose}
        resolveSteps={() => [SPOTLIGHT_STEP, SECOND_STEP]}
      />
    );

    fireEvent.click(skipControl(SKIP_TEXT_BUTTON));

    expect(onClose).toHaveBeenCalledWith("skip");
  });

  it("waits for the fly-into-button animation before closing", () => {
    mountSkipTargetButton();
    const onClose = vi.fn();
    render(
      <Tour
        active
        onClose={onClose}
        resolveSteps={() => [SPOTLIGHT_STEP, SECOND_STEP]}
      />
    );

    fireEvent.click(skipControl(SKIP_TEXT_BUTTON));
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(SKIP_ANIMATION_MS);
    });

    expect(onClose).toHaveBeenCalledWith("skip");
  });

  it("ignores a second skip while the animation is already running", () => {
    mountSkipTargetButton();
    const onClose = vi.fn();
    render(
      <Tour
        active
        onClose={onClose}
        resolveSteps={() => [SPOTLIGHT_STEP, SECOND_STEP]}
      />
    );

    fireEvent.click(skipControl(SKIP_TEXT_BUTTON));
    fireEvent.click(skipControl(SKIP_TEXT_BUTTON));
    act(() => {
      vi.advanceTimersByTime(SKIP_ANIMATION_MS);
    });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("skips when the dimmed area behind the callout is clicked", () => {
    const onClose = vi.fn();
    render(
      <Tour
        active
        onClose={onClose}
        resolveSteps={() => [SPOTLIGHT_STEP, SECOND_STEP]}
      />
    );

    fireEvent.click(skipControl(SKIP_BLOCKER));

    expect(onClose).toHaveBeenCalledWith("skip");
  });

  it("dismisses on Escape from inside the callout", () => {
    const onClose = vi.fn();
    render(
      <Tour
        active
        onClose={onClose}
        resolveSteps={() => [SPOTLIGHT_STEP, SECOND_STEP]}
      />
    );

    fireEvent.keyDown(
      screen.getByRole("dialog", {
        name: "Shipping velocity",
      }),
      { key: "Escape" }
    );

    expect(onClose).toHaveBeenCalledWith("skip");
  });

  it("leaves other keys alone", () => {
    const onClose = vi.fn();
    render(
      <Tour
        active
        onClose={onClose}
        resolveSteps={() => [SPOTLIGHT_STEP, SECOND_STEP]}
      />
    );

    fireEvent.keyDown(
      screen.getByRole("dialog", {
        name: "Shipping velocity",
      }),
      { key: "Enter" }
    );

    expect(onClose).not.toHaveBeenCalled();
  });
});
