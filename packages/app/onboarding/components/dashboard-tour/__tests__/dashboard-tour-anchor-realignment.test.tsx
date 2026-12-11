import { act, render } from "@testing-library/react";
import { useCallback, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardTourAnchor } from "../../../../insights/components/overview/dashboard-tour-anchors";
import { OnboardingAnalysisBanner } from "../../onboarding-analysis-banner";
import { Tour } from "../dashboard-tour";
import { SPOTLIGHT_PAD } from "../dashboard-tour-geometry";
import type { TourStep } from "../dashboard-tour-types";
import {
  mountAnchor,
  overlayLayer,
  restoreTourDom,
  stubScrollTo,
} from "./dashboard-tour.test-helpers";

const MEASURE_WINDOW_MS = 800;
const ANCHOR_WATCH_INTERVAL_MS = 250;
const PAST_SETTLE_MS = MEASURE_WINDOW_MS + ANCHOR_WATCH_INTERVAL_MS;

const BANNER_HEIGHT = 44;
const BANNER_SURFACE_HEIGHT = 52;
const ANCHOR_TOP = 300;
const ANCHOR_WIDTH = 200;
const ANCHOR_HEIGHT = 50;

const STEP: TourStep = {
  sel: DashboardTourAnchor.Stats,
  eyebrow: "Your numbers",
  title: "Start with the headline metrics",
  body: "Body.",
};

function stubMovableAnchor(anchor: HTMLElement, top: () => number): void {
  anchor.getBoundingClientRect = () =>
    ({
      top: top(),
      left: 0,
      width: ANCHOR_WIDTH,
      height: ANCHOR_HEIGHT,
      right: ANCHOR_WIDTH,
      bottom: top() + ANCHOR_HEIGHT,
      x: 0,
      y: top(),
    }) as DOMRect;
}

function ringTop(container: HTMLElement): string {
  return overlayLayer(container).style.top;
}

beforeEach(() => {
  vi.useFakeTimers();
  stubScrollTo();
});

let restoreSurfaceHeight: (() => void) | null = null;

afterEach(() => {
  vi.useRealTimers();
  restoreTourDom();
  restoreSurfaceHeight?.();
  restoreSurfaceHeight = null;
});

describe("Tour — spotlight alignment across analysis layout shift", () => {
  it("re-anchors after the settle window has already closed", () => {
    const anchor = mountAnchor(DashboardTourAnchor.Stats);
    let top = ANCHOR_TOP;
    stubMovableAnchor(anchor, () => top);

    const { container } = render(
      <Tour active onClose={vi.fn()} resolveSteps={() => [STEP]} />
    );

    act(() => {
      vi.advanceTimersByTime(PAST_SETTLE_MS);
    });
    expect(ringTop(container)).toBe(`${ANCHOR_TOP - SPOTLIGHT_PAD}px`);

    top = ANCHOR_TOP - BANNER_HEIGHT;
    act(() => {
      vi.advanceTimersByTime(ANCHOR_WATCH_INTERVAL_MS);
    });

    expect(ringTop(container)).toBe(
      `${ANCHOR_TOP - BANNER_HEIGHT - SPOTLIGHT_PAD}px`
    );
  });

  it("re-anchors when the banner arrives and pushes the page down", () => {
    const anchor = mountAnchor(DashboardTourAnchor.Stats);
    let top = ANCHOR_TOP;
    stubMovableAnchor(anchor, () => top);

    const { container } = render(
      <Tour active onClose={vi.fn()} resolveSteps={() => [STEP]} />
    );

    act(() => {
      vi.advanceTimersByTime(PAST_SETTLE_MS);
    });

    top = ANCHOR_TOP + BANNER_HEIGHT;
    act(() => {
      vi.advanceTimersByTime(ANCHOR_WATCH_INTERVAL_MS);
    });

    expect(ringTop(container)).toBe(
      `${ANCHOR_TOP + BANNER_HEIGHT - SPOTLIGHT_PAD}px`
    );
  });

  it("keeps re-anchoring for as long as the step is open", () => {
    const anchor = mountAnchor(DashboardTourAnchor.Stats);
    let top = ANCHOR_TOP;
    stubMovableAnchor(anchor, () => top);

    const { container } = render(
      <Tour active onClose={vi.fn()} resolveSteps={() => [STEP]} />
    );

    act(() => {
      vi.advanceTimersByTime(PAST_SETTLE_MS);
    });

    for (const shift of [BANNER_HEIGHT, BANNER_HEIGHT * 2, 0]) {
      top = ANCHOR_TOP + shift;
      act(() => {
        vi.advanceTimersByTime(ANCHOR_WATCH_INTERVAL_MS);
      });
      expect(ringTop(container)).toBe(
        `${ANCHOR_TOP + shift - SPOTLIGHT_PAD}px`
      );
    }
  });

  it("stops watching once the tour closes", () => {
    const anchor = mountAnchor(DashboardTourAnchor.Stats);
    stubMovableAnchor(anchor, () => ANCHOR_TOP);
    const clearInterval = vi.spyOn(globalThis, "clearInterval");

    const { rerender } = render(
      <Tour active onClose={vi.fn()} resolveSteps={() => [STEP]} />
    );
    act(() => {
      vi.advanceTimersByTime(PAST_SETTLE_MS);
    });
    clearInterval.mockClear();

    rerender(
      <Tour active={false} onClose={vi.fn()} resolveSteps={() => [STEP]} />
    );

    expect(clearInterval).toHaveBeenCalledTimes(2);
    clearInterval.mockRestore();
  });

  it("re-anchors across the real analysis banner arriving mid-step", () => {
    restoreSurfaceHeight = stubSurfaceHeight(BANNER_SURFACE_HEIGHT);
    const anchor = mountAnchor(DashboardTourAnchor.Stats);
    const offset = { current: 0 };
    stubMovableAnchor(anchor, () => ANCHOR_TOP + offset.current);

    const { container, rerender } = render(
      <BannerBesideTour active={false} offset={offset} />
    );
    act(() => {
      vi.advanceTimersByTime(PAST_SETTLE_MS);
    });
    expect(ringTop(container)).toBe(`${ANCHOR_TOP - SPOTLIGHT_PAD}px`);

    act(() => {
      rerender(<BannerBesideTour active offset={offset} />);
    });
    expect(offset.current).toBe(BANNER_SURFACE_HEIGHT);

    act(() => {
      vi.advanceTimersByTime(ANCHOR_WATCH_INTERVAL_MS);
    });

    expect(ringTop(container)).toBe(
      `${ANCHOR_TOP + BANNER_SURFACE_HEIGHT - SPOTLIGHT_PAD}px`
    );
  });
});

function BannerBesideTour({
  active,
  offset,
}: {
  active: boolean;
  offset: { current: number };
}) {
  const [height, setHeight] = useState(0);
  const report = useCallback((next: number) => setHeight(next), []);
  useEffect(() => {
    offset.current = height;
  }, [height, offset]);

  return (
    <>
      <OnboardingAnalysisBanner
        active={active}
        analyzed={12}
        found={40}
        onHeightChange={report}
        percent={30}
      />
      <Tour active onClose={vi.fn()} resolveSteps={() => [STEP]} />
    </>
  );
}

function stubSurfaceHeight(height: number): () => void {
  const original = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function stubbed() {
    return { ...EMPTY_RECT, bottom: height, height } as DOMRect;
  };
  return () => {
    Element.prototype.getBoundingClientRect = original;
  };
}

const EMPTY_RECT = {
  bottom: 0,
  height: 0,
  left: 0,
  right: 0,
  top: 0,
  width: 0,
  x: 0,
  y: 0,
};
