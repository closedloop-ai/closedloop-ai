import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import { AccountStatus } from "@repo/api/src/types/onboarding-phase";
import type { AccountEstablishedOnboardingEvent } from "../lib/guided-onboarding-events";
import type { AuthMethod } from "./auth-methods";
import type { OnboardingAccount } from "./guided-onboarding-data";
import type { GuidedOnboardingDialogProps } from "./guided-onboarding-types";

export type AccountSelectHandler = (input: {
  email?: string;
  event: AccountEstablishedOnboardingEvent;
  method: AuthMethod;
}) => void;

export function readerHasAccount(
  snapshot: GuidedOnboardingSnapshot | null,
  account: OnboardingAccount
): boolean {
  return (
    snapshot?.context.accountStatus === AccountStatus.Established ||
    account.status === "signed-in"
  );
}

export function buildAccountMethodHandlers(
  onAccountSelect: AccountSelectHandler | undefined
): Pick<
  GuidedOnboardingDialogProps,
  "onContinueWithEmail" | "onContinueWithGitHub" | "onContinueWithGoogle"
> {
  if (!onAccountSelect) {
    return {};
  }
  return {
    onContinueWithEmail: (email, event) =>
      onAccountSelect({ email, event, method: "email" }),
    onContinueWithGitHub: (event) =>
      onAccountSelect({ event, method: "github" }),
    onContinueWithGoogle: (event) =>
      onAccountSelect({ event, method: "google" }),
  };
}
