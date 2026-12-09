import { Button } from "@closedloop-ai/design-system/components/ui/button";
import {
  listApplicableOnboardingSteps,
  listPendingOnboardingSteps,
} from "@repo/api/src/types/onboarding-completion";
import {
  WORKSPACE_MENU_ENTRY_LABEL,
  WorkspaceMenuEntryId,
} from "@repo/api/src/types/workspace-menu";
import {
  GETTING_STARTED_ACTION_CLASS_NAME,
  GettingStartedCardShell,
  GettingStartedStepAction,
  listActionableOnboardingSteps,
} from "@repo/app/onboarding/components/getting-started-card-shell";
import { GUEST_ONBOARDING_CONTEXT } from "./guest-onboarding-context";
import { useRequestGuestAccount } from "./use-request-guest-account";
import { useRequestGuestSignIn } from "./use-request-guest-sign-in";

export function GuestGettingStartedCard({
  className,
}: {
  readonly className?: string;
} = {}) {
  const requestAccount = useRequestGuestAccount();
  const requestSignIn = useRequestGuestSignIn();

  if (!requestAccount) {
    return null;
  }

  const applicable = listActionableOnboardingSteps(
    listApplicableOnboardingSteps(GUEST_ONBOARDING_CONTEXT),
    true
  );
  const pending = listActionableOnboardingSteps(
    listPendingOnboardingSteps(GUEST_ONBOARDING_CONTEXT),
    true
  );
  const step = pending[0];
  if (step === undefined || applicable.length === 0) {
    return null;
  }

  return (
    <GettingStartedCardShell
      action={
        <>
          <GettingStartedStepAction onClick={requestAccount} step={step} />
          {requestSignIn ? (
            <Button
              className={GETTING_STARTED_ACTION_CLASS_NAME}
              onClick={requestSignIn}
              size="sm"
              type="button"
              variant="ghost"
            >
              {WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.SignIn]}
            </Button>
          ) : null}
        </>
      }
      className={className}
      completed={applicable.length - pending.length}
      total={applicable.length}
    />
  );
}
