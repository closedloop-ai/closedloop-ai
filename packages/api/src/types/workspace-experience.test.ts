import { describe, expect, it } from "vitest";
import { OnboardingEvent } from "./onboarding-events";
import {
  type GuidedOnboardingSnapshot,
  guidedOnboardingSnapshotSchema,
  guidedOnboardingTransitionRequestSchema,
} from "./onboarding-guided";
import {
  OnboardingRestoreOutcome,
  serializeOnboardingState,
} from "./onboarding-persistence";
import {
  AccountStatus,
  createInitialOnboardingState,
  KnownFlag,
  OnboardingHost,
  OnboardingPhase,
  OrganizationMembership,
} from "./onboarding-phase";
import { WorkspaceExperience } from "./workspace-experience";

const COMMAND_ID = "0199e2ee-0000-7000-8000-000000000001";

describe("WorkspaceExperience.Legacy", () => {
  it("survives the snapshot read a pre-gate row is served through", () => {
    const parsed = guidedOnboardingSnapshotSchema.parse(
      snapshotStampedWith(WorkspaceExperience.Legacy)
    );

    expect(parsed.experienceVariant).toBe(WorkspaceExperience.Legacy);
  });

  it("survives the strict transition write", () => {
    const parsed = guidedOnboardingTransitionRequestSchema.parse({
      commandId: COMMAND_ID,
      event: { type: OnboardingEvent.Start },
      experienceVariant: WorkspaceExperience.Legacy,
      host: OnboardingHost.Web,
      revision: 0,
      state: serializeOnboardingState(createInitialOnboardingState()),
    });

    expect(parsed.experienceVariant).toBe(WorkspaceExperience.Legacy);
  });

  it("carries the value the live surfaces stamp through the same reads", () => {
    expect(
      guidedOnboardingSnapshotSchema.parse(
        snapshotStampedWith(WorkspaceExperience.V2)
      ).experienceVariant
    ).toBe(WorkspaceExperience.V2);
  });
});

function snapshotStampedWith(
  experienceVariant: WorkspaceExperience
): GuidedOnboardingSnapshot {
  return {
    attemptId: "attempt-1",
    context: {
      accountProvider: null,
      accountStatus: AccountStatus.Established,
      desktopAppDownloaded: true,
      githubConnected: false,
      membership: OrganizationMembership.FirstUser,
      organizationHasSyncedSessionData: KnownFlag.Unknown,
      teamInvited: false,
      tourCompleted: false,
    },
    experienceVariant,
    restoreOutcome: OnboardingRestoreOutcome.Restored,
    revision: 1,
    state: serializeOnboardingState({
      ...createInitialOnboardingState(),
      phase: OnboardingPhase.Welcome,
    }),
  };
}
