import {
  suppressesFeatureFlag,
  useCustomerViewState,
} from "@repo/analytics/customer-view";
import { useFeatureFlagOverride } from "@repo/analytics/feature-flag-overrides";
import { DEV_MODE_FLAG_KEY } from "@repo/api/src/types/dev-mode-flag";
import type { FeatureFlagAdapter } from "@repo/app/shared/feature-flags/feature-flag-adapter";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import {
  DesktopDevModeFlagScope,
  DesktopDevModeProvider,
} from "./desktop-dev-mode-provider";
import {
  type DesktopPostHogFlagAssignment,
  useDesktopPostHogFlagAssignment,
} from "./desktop-posthog-flag-assignment";

export function DesktopFeatureFlagProvider({
  children,
}: {
  children: ReactNode;
}) {
  const posthogAssignment = useDesktopPostHogFlagAssignment();

  const adapter = useMemo(
    () => createDesktopFeatureFlagAdapter(posthogAssignment),
    [posthogAssignment]
  );

  return (
    <DesktopFeatureFlagsResolvedContext value={posthogAssignment.resolved}>
      <DesktopDevModeProvider
        isRolledOut={posthogAssignment.flags[DEV_MODE_FLAG_KEY] === true}
      >
        <DesktopDevModeFlagScope>
          <FeatureFlagAdapterProvider adapter={adapter}>
            {children}
          </FeatureFlagAdapterProvider>
        </DesktopDevModeFlagScope>
      </DesktopDevModeProvider>
    </DesktopFeatureFlagsResolvedContext>
  );
}

export function useDesktopFeatureFlagsResolved(): boolean {
  return useContext(DesktopFeatureFlagsResolvedContext);
}

const DesktopFeatureFlagsResolvedContext = createContext(false);

function createDesktopFeatureFlagAdapter(
  posthogAssignment: DesktopPostHogFlagAssignment
): FeatureFlagAdapter {
  return {
    useFeatureFlagEnabled(key) {
      const customerView = useCustomerViewState();
      const override = useFeatureFlagOverride(key);
      if (suppressesFeatureFlag(customerView, key)) {
        return false;
      }
      return override ?? posthogAssignment.flags[key] === true;
    },
    useFeatureFlagResolved(key) {
      const customerView = useCustomerViewState();
      const override = useFeatureFlagOverride(key);
      return (
        suppressesFeatureFlag(customerView, key) ||
        override !== undefined ||
        posthogAssignment.resolved
      );
    },
    useFeatureFlagProductionValue(key) {
      return posthogAssignment.resolved
        ? posthogAssignment.flags[key] === true
        : undefined;
    },
  };
}
