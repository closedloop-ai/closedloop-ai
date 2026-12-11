import {
  OnboardingEvent,
  type OnboardingEventInput,
} from "@repo/api/src/types/onboarding-events";
import { AccountProvider } from "@repo/api/src/types/onboarding-phase";
import type { AuthMethod } from "../components/auth-methods";

export type AccountEstablishedOnboardingEvent = Extract<
  OnboardingEventInput,
  { type: typeof OnboardingEvent.AccountEstablished }
>;

export type OrganizationReadyOnboardingEvent = Extract<
  OnboardingEventInput,
  {
    type: typeof OnboardingEvent.OrganizationReady;
  }
>;

const ACCOUNT_PROVIDER_BY_AUTH_METHOD: Record<AuthMethod, AccountProvider> = {
  email: AccountProvider.Email,
  github: AccountProvider.GitHub,
  google: AccountProvider.Google,
};

export function createAccountEstablishedEvent(
  method: AuthMethod
): AccountEstablishedOnboardingEvent {
  return {
    provider: ACCOUNT_PROVIDER_BY_AUTH_METHOD[method],
    type: OnboardingEvent.AccountEstablished,
  };
}

export function createOrganizationReadyEvent(): OrganizationReadyOnboardingEvent {
  return { type: OnboardingEvent.OrganizationReady };
}

export function createAccountEstablishedEventForProvider(
  provider: AccountProvider | null | undefined
): AccountEstablishedOnboardingEvent {
  return {
    provider: provider ?? AccountProvider.Email,
    type: OnboardingEvent.AccountEstablished,
  };
}
