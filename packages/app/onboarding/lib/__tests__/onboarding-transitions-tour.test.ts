import {
  OnboardingEvent,
  OnboardingRejection,
} from "@repo/api/src/types/onboarding-events";
import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import { describe, expect, it } from "vitest";
import { transitionOnboarding } from "../onboarding-transitions";
import { context, stateAt } from "./onboarding-transitions-test-helpers";

describe("where a tour completion may be recorded from", () => {
  const ALL_PHASES: readonly OnboardingPhase[] = Object.values(OnboardingPhase);

  it("accepts the completion from every phase while the tour is unrecorded", () => {
    const refusing = ALL_PHASES.filter(
      (phase) =>
        transitionOnboarding(
          stateAt(phase),
          { type: OnboardingEvent.FinishTour },
          context({ tourCompleted: false })
        ).status !== "moved"
    );

    expect(refusing).toEqual([]);
  });

  it("blocks the completion from every phase once the run has recorded one", () => {
    const moving = ALL_PHASES.filter(
      (phase) =>
        phase !== OnboardingPhase.DashboardTour &&
        transitionOnboarding(
          stateAt(phase),
          { type: OnboardingEvent.FinishTour },
          context({ tourCompleted: true })
        ).status === "moved"
    );

    expect(moving).toEqual([]);
  });

  it("leaves a run parked short of the tour exactly where it was", () => {
    const parked = stateAt(OnboardingPhase.DashboardAvailable);

    const result = transitionOnboarding(
      parked,
      { type: OnboardingEvent.FinishTour },
      context({ tourCompleted: false })
    );

    expect(result).toEqual({ status: "moved", state: parked });
  });

  it("still refuses to DEFER from a phase that has no tour to leave", () => {
    const result = transitionOnboarding(
      stateAt(OnboardingPhase.DashboardAvailable),
      { type: OnboardingEvent.DeferTour },
      context({ tourCompleted: false })
    );

    expect(result).toEqual({
      status: "rejected",
      reason: OnboardingRejection.NotAllowedFromPhase,
    });
  });
});

describe("which of the two tour exits Ready accepts", () => {
  it("accepts the completion from Ready while the tour is still owed", () => {
    const result = transitionOnboarding(
      stateAt(OnboardingPhase.Ready, {
        history: [
          OnboardingPhase.DashboardAvailable,
          OnboardingPhase.DashboardTour,
        ],
      }),
      { type: OnboardingEvent.FinishTour },
      context({ tourCompleted: false })
    );

    expect(result).toEqual({
      status: "moved",
      state: stateAt(OnboardingPhase.Ready, {
        history: [
          OnboardingPhase.DashboardAvailable,
          OnboardingPhase.DashboardTour,
        ],
      }),
    });
  });

  it("blocks a second completion once the run has recorded one", () => {
    const result = transitionOnboarding(
      stateAt(OnboardingPhase.Ready, {
        history: [
          OnboardingPhase.DashboardAvailable,
          OnboardingPhase.DashboardTour,
        ],
      }),
      { type: OnboardingEvent.FinishTour },
      context({ tourCompleted: true })
    );

    expect(result).toEqual({
      status: "rejected",
      reason: OnboardingRejection.GuardBlocked,
    });
  });

  it("refuses to defer a run that has already left the tour phase", () => {
    const result = transitionOnboarding(
      stateAt(OnboardingPhase.Ready),
      { type: OnboardingEvent.DeferTour },
      context({ tourCompleted: false })
    );

    expect(result).toEqual({
      status: "rejected",
      reason: OnboardingRejection.NotAllowedFromPhase,
    });
  });
});
