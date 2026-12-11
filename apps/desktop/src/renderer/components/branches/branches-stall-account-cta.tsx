import { Button } from "@closedloop-ai/design-system/components/ui/button";
import { useRequestGuestAccount } from "../onboarding/use-request-guest-account";

export function BranchesStallAccountCta() {
  const requestAccount = useRequestGuestAccount();
  if (!requestAccount) {
    return null;
  }
  return (
    <Button onClick={requestAccount} size="sm" type="button" variant="outline">
      {BRANCHES_STALL_ACCOUNT_CTA_LABEL}
    </Button>
  );
}

export const BRANCHES_STALL_ACCOUNT_CTA_LABEL = "Create account";
