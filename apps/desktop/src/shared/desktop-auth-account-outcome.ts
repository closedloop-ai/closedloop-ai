import { OnboardingAccountOutcome } from "@repo/api/src/types/onboarding-analytics.ts";
import { DesktopAuthStatus } from "./contracts.js";

const AccountSettlement = {
  Authenticated: "authenticated",
  Unauthenticated: "unauthenticated",
  Undetermined: "undetermined",
} as const;
type AccountSettlement =
  (typeof AccountSettlement)[keyof typeof AccountSettlement];

const SETTLEMENT_BY_STATUS: Record<DesktopAuthStatus, AccountSettlement> = {
  [DesktopAuthStatus.Loading]: AccountSettlement.Undetermined,
  [DesktopAuthStatus.OpeningBrowser]: AccountSettlement.Undetermined,
  [DesktopAuthStatus.AwaitingRedirect]: AccountSettlement.Undetermined,
  [DesktopAuthStatus.Exchanging]: AccountSettlement.Undetermined,
  [DesktopAuthStatus.Authenticated]: AccountSettlement.Authenticated,
  [DesktopAuthStatus.SignedOut]: AccountSettlement.Unauthenticated,
  [DesktopAuthStatus.RefreshFailed]: AccountSettlement.Unauthenticated,
};

export function desktopAuthAccountOutcome(
  status: DesktopAuthStatus,
  accountCreated: boolean
): OnboardingAccountOutcome {
  const settlement = SETTLEMENT_BY_STATUS[status];
  if (settlement === AccountSettlement.Authenticated) {
    return accountCreated
      ? OnboardingAccountOutcome.CreatedSignedIn
      : OnboardingAccountOutcome.SignedIn;
  }
  if (settlement === AccountSettlement.Unauthenticated) {
    return accountCreated
      ? OnboardingAccountOutcome.CreatedLoggedOut
      : OnboardingAccountOutcome.LoggedOut;
  }
  return OnboardingAccountOutcome.Unknown;
}
