import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
import {
  AccountStatus,
  KnownFlag,
  OnboardingPhase,
  PendingOnboardingStep,
} from "@repo/api/src/types/onboarding-phase";
import { describe, expect, it } from "vitest";
import { transitionOnboarding } from "../onboarding-transitions";
import { context, move, stateAt } from "./onboarding-transitions-test-helpers";

describe("resuming the sync election from Ready", () => {
  it("resumes the sync choice into the phase that renders it", () => {
    const result = transitionOnboarding(
      stateAt(OnboardingPhase.Ready, { organizationEstablished: true }),
      {
        type: OnboardingEvent.ResumePendingStep,
        step: PendingOnboardingStep.ChooseSessionSync,
      },
      context({
        accountStatus: AccountStatus.Established,
        githubConnected: true,
        syncConsentRecorded: KnownFlag.No,
        teamInvited: true,
      })
    );

    expect(result).toEqual({
      status: "moved",
      state: {
        accountProvider: null,
        history: [OnboardingPhase.DashboardAvailable],
        organizationEstablished: true,
        phase: OnboardingPhase.SyncPolicy,
        resuming: true,
      },
    });
  });

  it("carries an unestablished organization through the sync resume", () => {
    const result = transitionOnboarding(
      stateAt(OnboardingPhase.Ready, { organizationEstablished: false }),
      {
        type: OnboardingEvent.ResumePendingStep,
        step: PendingOnboardingStep.ChooseSessionSync,
      },
      context({
        accountStatus: AccountStatus.Established,
        githubConnected: true,
        syncConsentRecorded: KnownFlag.No,
        teamInvited: true,
      })
    );

    expect(result).toEqual({
      status: "moved",
      state: {
        accountProvider: null,
        history: [OnboardingPhase.DashboardAvailable],
        organizationEstablished: false,
        phase: OnboardingPhase.SyncPolicy,
        resuming: true,
      },
    });
  });

  it("leaves a settled resumed sync run with no SyncPolicy hop in its history", () => {
    const exited = move(
      {
        accountProvider: null,
        history: [OnboardingPhase.DashboardAvailable],
        organizationEstablished: true,
        phase: OnboardingPhase.SyncPolicy,
        resuming: true,
      },
      { type: OnboardingEvent.ContinueFromSyncPolicy },
      context({
        accountStatus: AccountStatus.Established,
        githubConnected: true,
        syncConsentRecorded: KnownFlag.Yes,
        teamInvited: true,
      })
    );

    expect(exited.history).not.toContain(OnboardingPhase.SyncPolicy);
    expect(exited.history).toEqual([]);
    expect(exited.phase).toBe(OnboardingPhase.DashboardAvailable);
  });

  it("exits a resumed sync choice to the Dashboard and clears resuming", () => {
    const result = transitionOnboarding(
      {
        accountProvider: null,
        history: [OnboardingPhase.DashboardAvailable],
        organizationEstablished: true,
        phase: OnboardingPhase.SyncPolicy,
        resuming: true,
      },
      { type: OnboardingEvent.ContinueFromSyncPolicy },
      context({
        accountStatus: AccountStatus.Established,
        githubConnected: true,
        syncConsentRecorded: KnownFlag.Yes,
        teamInvited: true,
      })
    );

    expect(result).toEqual({
      status: "moved",
      state: {
        accountProvider: null,
        history: [],
        organizationEstablished: true,
        phase: OnboardingPhase.DashboardAvailable,
        resuming: false,
      },
    });
  });
});
