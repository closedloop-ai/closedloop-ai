import { performance as nativePerformance } from "node:perf_hooks";
import { DashboardTourStanding } from "@repo/app/onboarding/lib/dashboard-tour-completion";
import { renderHook } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setBlockingOnboardingModalOpen } from "../../../onboarding/blocking-onboarding-modal-store";
import { DesktopDashboardContent } from "../../dashboard-state";
import { DASHBOARD_TOUR_EMPTY_HOLD_MARK } from "../tour-arm-witness";
import { useTourArming } from "../use-tour-arming";

describe("the real tour arm's empty-hold completion witness", () => {
  beforeEach(() => {
    vi.stubGlobal("performance", nativePerformance);
    nativePerformance.clearMarks(DASHBOARD_TOUR_EMPTY_HOLD_MARK);
    setBlockingOnboardingModalOpen(false);
  });

  afterEach(() => {
    nativePerformance.clearMarks(DASHBOARD_TOUR_EMPTY_HOLD_MARK);
    nativePerformance.clearMarks(UNRELATED_MARK);
    vi.unstubAllGlobals();
    setBlockingOnboardingModalOpen(false);
  });

  it("waits for the real gates and keeps one witness without clearing unrelated marks", () => {
    nativePerformance.mark(UNRELATED_MARK);
    const props = {
      blockingModalOpen: false,
      content: DesktopDashboardContent.Loading,
      tourStanding: DashboardTourStanding.Owed,
    };
    const arm = renderArm(props);
    expect(
      nativePerformance.getEntriesByName(DASHBOARD_TOUR_EMPTY_HOLD_MARK)
    ).toHaveLength(0);

    arm.rerender({
      ...props,
      content: DesktopDashboardContent.Empty,
      tourStanding: DashboardTourStanding.Unread,
    });
    expect(
      nativePerformance.getEntriesByName(DASHBOARD_TOUR_EMPTY_HOLD_MARK)
    ).toHaveLength(0);

    arm.rerender({
      ...props,
      blockingModalOpen: true,
      content: DesktopDashboardContent.Empty,
    });
    expect(
      nativePerformance.getEntriesByName(DASHBOARD_TOUR_EMPTY_HOLD_MARK)
    ).toHaveLength(0);

    for (let commit = 0; commit < 2; commit++) {
      arm.rerender({ ...props, content: DesktopDashboardContent.Empty });
      expect(
        nativePerformance.getEntriesByName(DASHBOARD_TOUR_EMPTY_HOLD_MARK)
      ).toHaveLength(1);
    }
    expect(nativePerformance.getEntriesByName(UNRELATED_MARK)).toHaveLength(1);
  });

  it("does not mistake a range-hidden hold for an empty-store decision", () => {
    renderArm({
      blockingModalOpen: false,
      content: DesktopDashboardContent.RangeHidden,
      tourStanding: DashboardTourStanding.Owed,
    });
    expect(
      nativePerformance.getEntriesByName(DASHBOARD_TOUR_EMPTY_HOLD_MARK)
    ).toHaveLength(0);
  });
});

const UNRELATED_MARK = "iss-14451-unrelated";

type ArmProps = Pick<
  Parameters<typeof useTourArming>[0],
  "blockingModalOpen" | "content" | "tourStanding"
>;

function renderArm(initialProps: ArmProps) {
  return renderHook(
    (props: ArmProps) => {
      const completedRef = useRef(false);
      useTourArming({
        ...props,
        completedRef,
        deferTour: () => undefined,
        firstBeatReady: true,
        firstLaunch: true,
        handoffPending: false,
        hasRenderedAnchor: true,
        runHasAnchoredBeat: false,
        setTourActive: () => undefined,
      });
    },
    { initialProps }
  );
}
