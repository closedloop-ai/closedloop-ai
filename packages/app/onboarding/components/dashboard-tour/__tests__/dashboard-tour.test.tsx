import { fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useLayoutEffect, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { DashboardTourAnchor } from "../../../../insights/components/overview/dashboard-tour-anchors";
import { Tour } from "../dashboard-tour";
import type { TourStep } from "../dashboard-tour-types";
import { progressDots } from "./dashboard-tour.test-helpers";

const EMPTY_RUN_LIST = /empty run list/;
const NEXT_BUTTON = /Next/;
const DONE_BUTTON_NAME = "Done";

const STEPS: TourStep[] = [
  {
    sel: DashboardTourAnchor.Stats,
    eyebrow: "Your numbers",
    title: "Start with the headline metrics",
    body: "First step body.",
  },
  {
    sel: DashboardTourAnchor.Prs,
    eyebrow: "Throughput",
    title: "Shipping velocity",
    body: "Last step body.",
  },
];

function renderTourAtLastStep(completeLabel?: string) {
  const onClose = vi.fn();
  render(
    <Tour
      active
      completeLabel={completeLabel}
      onClose={onClose}
      resolveSteps={() => STEPS}
    />
  );
  fireEvent.click(screen.getByRole("button", { name: NEXT_BUTTON }));
  return onClose;
}

describe("Tour — the last step's primary button (ISS-5112)", () => {
  it("says 'Done' when finishing the tour only closes it", () => {
    renderTourAtLastStep();

    expect(
      screen.getByRole("button", { name: DONE_BUTTON_NAME })
    ).toBeDefined();
  });

  it("says what happens next when the caller hands the ending off", () => {
    renderTourAtLastStep("Create account");

    expect(
      screen.getByRole("button", { name: "Create account" })
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: DONE_BUTTON_NAME })).toBeNull();
  });

  it("keeps the step set a run started with when it changes underneath", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Tour active onClose={onClose} resolveSteps={() => STEPS} />
    );
    fireEvent.click(screen.getByRole("button", { name: NEXT_BUTTON }));
    expect(
      screen.getByRole("button", { name: DONE_BUTTON_NAME })
    ).toBeDefined();

    rerender(
      <Tour
        active
        onClose={onClose}
        resolveSteps={() => [STEPS[0] as TourStep]}
      />
    );

    expect(
      screen.getByRole("button", { name: DONE_BUTTON_NAME })
    ).toBeDefined();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("adopts a rebuilt step set on the next activation", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Tour active={false} onClose={onClose} resolveSteps={() => STEPS} />
    );

    rerender(
      <Tour
        active
        onClose={onClose}
        resolveSteps={() => [STEPS[0] as TourStep]}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: DONE_BUTTON_NAME }));

    expect(onClose).toHaveBeenCalledWith("done");
  });

  it("still reports a completed tour under the handoff label", () => {
    const onClose = renderTourAtLastStep("Create account");

    fireEvent.click(screen.getByRole("button", { name: "Create account" }));

    expect(onClose).toHaveBeenCalledWith("done");
  });
});

describe("Tour — the frame the run opens on (ISS-8351)", () => {
  it("paints the activation frame from the set it was opened with", () => {
    const committedDots: number[] = [];
    function DotProbe() {
      useLayoutEffect(() => {
        committedDots.push(progressDots(document.body).length);
      });
      return null;
    }
    const onClose = vi.fn();
    const tree = (active: boolean, steps: TourStep[]) => (
      <>
        <Tour active={active} onClose={onClose} resolveSteps={() => steps} />
        <DotProbe />
      </>
    );
    const { rerender } = render(tree(false, [STEPS[0] as TourStep]));
    committedDots.length = 0;

    rerender(tree(true, STEPS));

    expect(committedDots).toEqual([STEPS.length]);
  });

  it("refuses a run its caller had not resolved by the render that opens it", () => {
    function LateCaller() {
      const [steps, setSteps] = useState<readonly TourStep[]>([]);
      useEffect(() => setSteps(STEPS), []);
      return <Tour active onClose={vi.fn()} resolveSteps={() => steps} />;
    }

    expect(() => render(<LateCaller />)).toThrow(EMPTY_RUN_LIST);
  });
});

describe("Tour — the next beat waits for its panel's data (ISS-12110)", () => {
  it("holds Next until the next step's panel is ready, then advances", () => {
    const onClose = vi.fn();
    const tree = (prsReady: boolean) => (
      <Tour
        active
        isStepReady={(anchor) => anchor !== DashboardTourAnchor.Prs || prsReady}
        onClose={onClose}
        resolveSteps={() => STEPS}
      />
    );
    const { rerender } = render(tree(false));
    const next = screen.getByRole("button", {
      name: NEXT_BUTTON,
    });

    expect(next.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(next);
    expect(screen.getByRole("dialog").getAttribute("aria-label")).toBe(
      STEPS[0]?.title
    );

    rerender(tree(true));

    expect(next.getAttribute("aria-disabled")).toBe("false");
    fireEvent.click(next);
    expect(screen.getByRole("dialog").getAttribute("aria-label")).toBe(
      STEPS[1]?.title
    );
  });

  it("asks about the NEXT step, never the one on screen", () => {
    render(
      <Tour
        active
        isStepReady={(anchor) => anchor !== DashboardTourAnchor.Stats}
        onClose={vi.fn()}
        resolveSteps={() => STEPS}
      />
    );

    expect(
      screen
        .getByRole("button", { name: NEXT_BUTTON })
        .getAttribute("aria-disabled")
    ).toBe("false");
  });

  it("never holds the last step's completion control", () => {
    const onClose = vi.fn();
    render(
      <Tour
        active
        isStepReady={() => false}
        onClose={onClose}
        resolveSteps={() => [STEPS[0] as TourStep]}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: DONE_BUTTON_NAME }));

    expect(onClose).toHaveBeenCalledWith("done");
  });
});
