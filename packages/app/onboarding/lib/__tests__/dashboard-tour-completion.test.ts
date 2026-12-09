import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import { describe, expect, it } from "vitest";
import { TourCloseReason } from "../../components/dashboard-tour/dashboard-tour-types";
import {
  canRecordDashboardTourExit,
  DashboardTourOutcome,
  DashboardTourStanding,
  dashboardTourExitEvent,
  dashboardTourOutcome,
  dashboardTourStandingHere,
  isDashboardTourRequestedByRun,
} from "../dashboard-tour-completion";

describe("what a close reason recorded", () => {
  it("counts Done and Skip as the reader completing the tour", () => {
    expect(dashboardTourOutcome(TourCloseReason.Done)).toBe(
      DashboardTourOutcome.Completed
    );
    expect(dashboardTourOutcome(TourCloseReason.Skip)).toBe(
      DashboardTourOutcome.Completed
    );
  });

  it("counts a run that painted nothing as unshown", () => {
    expect(dashboardTourOutcome(TourCloseReason.Empty)).toBe(
      DashboardTourOutcome.Unshown
    );
  });

  it("exits an unshown run with defer_tour, never finish_tour", () => {
    expect(dashboardTourExitEvent(DashboardTourOutcome.Unshown)).toEqual({
      type: OnboardingEvent.DeferTour,
    });
    expect(dashboardTourExitEvent(DashboardTourOutcome.Completed)).toEqual({
      type: OnboardingEvent.FinishTour,
    });
  });
});

describe("whether the run is asking for the tour", () => {
  it("asks while the run is parked on the tour phase", () => {
    expect(
      isDashboardTourRequestedByRun({
        phase: OnboardingPhase.DashboardTour,
        runStored: true,
        tourCompleted: false,
      })
    ).toBe(true);
  });

  it("still asks from the Ready a deferred run left it on", () => {
    expect(
      isDashboardTourRequestedByRun({
        phase: OnboardingPhase.Ready,
        runStored: true,
        tourCompleted: false,
      })
    ).toBe(true);
  });

  it("stops asking once the completion record is set", () => {
    expect(
      isDashboardTourRequestedByRun({
        phase: OnboardingPhase.Ready,
        runStored: true,
        tourCompleted: true,
      })
    ).toBe(false);
  });

  it("does not ask from a phase the blocking flow still owns", () => {
    expect(
      isDashboardTourRequestedByRun({
        phase: OnboardingPhase.Account,
        runStored: true,
        tourCompleted: false,
      })
    ).toBe(false);
  });

  it("does not ask from the Dashboard the run has not been routed off", () => {
    expect(
      isDashboardTourRequestedByRun({
        phase: OnboardingPhase.DashboardAvailable,
        runStored: true,
        tourCompleted: false,
      })
    ).toBe(false);
  });

  it("does not ask from the synthetic Ready of an account with no stored run", () => {
    expect(
      isDashboardTourRequestedByRun({
        phase: OnboardingPhase.Ready,
        runStored: false,
        tourCompleted: false,
      })
    ).toBe(false);
  });

  it("does not ask on an answerless run", () => {
    expect(
      isDashboardTourRequestedByRun({
        phase: null,
        runStored: true,
        tourCompleted: false,
      })
    ).toBe(false);
  });
});

describe("where this device's tour stands", () => {
  it("is done when this device has already shown it, before any read lands", () => {
    expect(
      dashboardTourStandingHere({
        localSeen: true,
        runRead: false,
        tourCompleted: false,
      })
    ).toBe(DashboardTourStanding.Done);
  });

  it("has no answer while the run is still being read", () => {
    expect(
      dashboardTourStandingHere({
        localSeen: false,
        runRead: false,
        tourCompleted: false,
      })
    ).toBe(DashboardTourStanding.Unread);
  });

  it("owes the tour once the run answers with no completion record", () => {
    expect(
      dashboardTourStandingHere({
        localSeen: false,
        runRead: true,
        tourCompleted: false,
      })
    ).toBe(DashboardTourStanding.Owed);
  });

  it("is done when the run finished it on another device", () => {
    expect(
      dashboardTourStandingHere({
        localSeen: false,
        runRead: true,
        tourCompleted: true,
      })
    ).toBe(DashboardTourStanding.Done);
  });

  it("does not claim done from a completion record that has not arrived", () => {
    expect(
      dashboardTourStandingHere({
        localSeen: false,
        runRead: false,
        tourCompleted: true,
      })
    ).toBe(DashboardTourStanding.Unread);
  });
});

describe("which exits are worth recording", () => {
  it("records a completion from every phase a run can be parked on", () => {
    const refusing = Object.values(OnboardingPhase).filter(
      (phase) =>
        !canRecordDashboardTourExit(DashboardTourOutcome.Completed, {
          phase,
          tourCompleted: false,
        })
    );

    expect(refusing).toEqual([]);
  });

  it("records nothing once the run already carries the completion", () => {
    const recording = Object.values(OnboardingPhase).filter((phase) =>
      canRecordDashboardTourExit(DashboardTourOutcome.Completed, {
        phase,
        tourCompleted: true,
      })
    );

    expect(recording).toEqual([]);
  });

  it("records neither exit against a run it has no answer for", () => {
    for (const outcome of Object.values(DashboardTourOutcome)) {
      expect(
        canRecordDashboardTourExit(outcome, {
          phase: null,
          tourCompleted: false,
        })
      ).toBe(false);
    }
  });

  it("records a completion from the Ready a deferred run left it on", () => {
    expect(
      canRecordDashboardTourExit(DashboardTourOutcome.Completed, {
        phase: OnboardingPhase.Ready,
        tourCompleted: false,
      })
    ).toBe(true);
  });

  it("does not re-defer a run that already left the tour phase", () => {
    expect(
      canRecordDashboardTourExit(DashboardTourOutcome.Unshown, {
        phase: OnboardingPhase.Ready,
        tourCompleted: false,
      })
    ).toBe(false);
  });

  it("defers from the tour phase and from no other", () => {
    const deferring = Object.values(OnboardingPhase).filter((phase) =>
      canRecordDashboardTourExit(DashboardTourOutcome.Unshown, {
        phase,
        tourCompleted: false,
      })
    );

    expect(deferring).toEqual([OnboardingPhase.DashboardTour]);
  });

  it("records either exit from the tour phase itself", () => {
    for (const outcome of Object.values(DashboardTourOutcome)) {
      expect(
        canRecordDashboardTourExit(outcome, {
          phase: OnboardingPhase.DashboardTour,
          tourCompleted: false,
        })
      ).toBe(true);
    }
  });
});
