"use client";

import { CustomerViewProvider } from "@repo/analytics/customer-view";
import { FeatureFlagOverridesProvider } from "@repo/analytics/feature-flag-overrides";
import { DEV_MODE_FLAG_KEY } from "@repo/api/src/types/dev-mode-flag";
import { isStaffEmail } from "@repo/api/src/types/staff-email";
import { registerMountedCheckedFeatureFlag } from "@repo/app/shared/dev-tools/lib/checked-feature-flags-store";
import { DEV_MODE_EXEMPT_FLAG_KEYS } from "@repo/app/shared/feature-flags/dev-mode/dev-mode-contract";
import {
  DevModeEligibility,
  DevModeProvider,
  useDevMode,
  useIsDevModeOn,
} from "@repo/app/shared/feature-flags/dev-mode/dev-mode-provider";
import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import type { ReactNode } from "react";
import { useActorEmail } from "@/hooks/use-actor-email";

export function WebDevModeProvider({ children }: { children: ReactNode }) {
  const { email, isLoaded } = useActorEmail();
  const isRolledOut = useFeatureFlagEnabled(DEV_MODE_FLAG_KEY);

  return (
    <DevModeProvider
      eligibility={resolveEligibility(isLoaded, email)}
      isRolledOut={isRolledOut}
    >
      <DevModeCustomerViewBridge>{children}</DevModeCustomerViewBridge>
    </DevModeProvider>
  );
}

function DevModeCustomerViewBridge({ children }: { children: ReactNode }) {
  const { isDevModeEnabled } = useDevMode();
  const isDevModeOn = useIsDevModeOn();

  return (
    <CustomerViewProvider
      active={!isDevModeEnabled}
      exemptFlagKeys={DEV_MODE_EXEMPT_FLAG_KEYS}
    >
      <FeatureFlagOverridesProvider
        active={isDevModeOn}
        onFlagRead={recordBrowserFlagRead}
      >
        {children}
      </FeatureFlagOverridesProvider>
    </CustomerViewProvider>
  );
}

function resolveEligibility(
  isLoaded: boolean,
  email: string | null
): DevModeEligibility {
  if (!isLoaded) {
    return DevModeEligibility.Unknown;
  }
  return isStaffEmail(email)
    ? DevModeEligibility.Eligible
    : DevModeEligibility.Ineligible;
}

function recordBrowserFlagRead(flag: string): () => void {
  return registerMountedCheckedFeatureFlag(flag);
}
