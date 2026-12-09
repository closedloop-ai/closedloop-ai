import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
import {
  AccountProvider,
  AccountStatus,
  createInitialOnboardingState,
  KnownFlag,
  OnboardingHost,
  OnboardingPhase,
} from "@repo/api/src/types/onboarding-phase";
import { describe, expect, it } from "vitest";
import { buildOnboardingContext } from "../guided-onboarding-fixtures";
import { transitionOnboarding } from "../onboarding-transitions";

/**
 * ISS-15004 (PRD-856 R10.3): ISS-12476 skips the Choose step for a session
 * already acting in an organization. An account holding a pending invitation to
 * another one keeps the step, where the invitation is offered.
 */
const entries = [
  {
    entry: "Welcome",
    from: OnboardingPhase.Welcome,
    event: { type: OnboardingEvent.Start },
  },
  {
    entry: "Account",
    from: OnboardingPhase.Account,
    event: {
      type: OnboardingEvent.AccountEstablished,
      provider: AccountProvider.Google,
    },
  },
] as const;

describe("the organization skip and a pending invitation", () => {
  it.each(entries)(
    "keeps Choose from $entry while an invitation is pending",
    ({ event, from }) => {
      const result = transitionOnboarding(
        { ...createInitialOnboardingState(), phase: from },
        event,
        buildOnboardingContext({
          accountStatus: AccountStatus.Established,
          host: OnboardingHost.Web,
          organizationActive: KnownFlag.Yes,
          pendingOrganizationInvitation: true,
        })
      );

      expect(result).toMatchObject({
        state: {
          organizationEstablished: false,
          phase: OnboardingPhase.ChooseOrganization,
        },
        status: "moved",
      });
    }
  );

  it.each(entries)(
    "still skips Choose from $entry when nothing is pending",
    ({ event, from }) => {
      const result = transitionOnboarding(
        { ...createInitialOnboardingState(), phase: from },
        event,
        buildOnboardingContext({
          accountStatus: AccountStatus.Established,
          host: OnboardingHost.Web,
          organizationActive: KnownFlag.Yes,
        })
      );

      expect(result).toMatchObject({
        state: {
          organizationEstablished: true,
          phase: OnboardingPhase.InviteTeam,
        },
        status: "moved",
      });
    }
  );
});
