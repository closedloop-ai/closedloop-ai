import {
  OnboardingEvent,
  OnboardingRejection,
} from "@repo/api/src/types/onboarding-events";
import {
  isBackAllowedFrom,
  OnboardingHost,
  OnboardingPhase,
} from "@repo/api/src/types/onboarding-phase";
import { describe, expect, it } from "vitest";
import { transitionOnboarding } from "../onboarding-transitions";
import { context, move, stateAt } from "./onboarding-transitions-test-helpers";

const webContext = context({ host: OnboardingHost.Web });

describe("Back from the download step", () => {
  it("returns to the invite step it was reached from", () => {
    const state = stateAt(OnboardingPhase.DownloadDesktop, {
      history: [OnboardingPhase.Welcome, OnboardingPhase.InviteTeam],
    });

    const backed = move(state, { type: OnboardingEvent.Back }, webContext);

    expect(backed.phase).toBe(OnboardingPhase.InviteTeam);
    expect(backed.history).toEqual([OnboardingPhase.Welcome]);
  });

  it("is refused from a step resumed from the Dashboard", () => {
    const resumed = stateAt(OnboardingPhase.DownloadDesktop, {
      history: [OnboardingPhase.DashboardAvailable],
      resuming: true,
    });

    expect(
      transitionOnboarding(resumed, { type: OnboardingEvent.Back }, webContext)
    ).toEqual({
      status: "rejected",
      reason: OnboardingRejection.NotAllowedFromPhase,
    });
  });

  it("is refused with nothing behind the step", () => {
    const state = stateAt(OnboardingPhase.DownloadDesktop);

    expect(isBackAllowedFrom(state)).toBe(false);
    expect(
      transitionOnboarding(state, { type: OnboardingEvent.Back }, webContext)
        .status
    ).toBe("rejected");
  });

  it("leaves a resumed step on any other phase free to return to the Dashboard", () => {
    const resumed = stateAt(OnboardingPhase.InviteTeam, {
      history: [OnboardingPhase.DashboardAvailable],
      resuming: true,
    });

    expect(isBackAllowedFrom(resumed)).toBe(true);
    expect(
      move(resumed, { type: OnboardingEvent.Back }, webContext).phase
    ).toBe(OnboardingPhase.DashboardAvailable);
  });
});
