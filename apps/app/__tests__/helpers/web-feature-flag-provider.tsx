import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import type { ComponentType, ReactNode } from "react";
import { posthogFeatureFlagAdapter } from "@/lib/app-core-adapters";

export function WebFeatureFlagProvider({ children }: { children: ReactNode }) {
  return (
    <FeatureFlagAdapterProvider adapter={posthogFeatureFlagAdapter}>
      {children}
    </FeatureFlagAdapterProvider>
  );
}

export function withWebFeatureFlagProvider(
  Wrapper: ComponentType<{ children: ReactNode }>
) {
  return function WebFeatureFlagWrapper({ children }: { children: ReactNode }) {
    return (
      <WebFeatureFlagProvider>
        <Wrapper>{children}</Wrapper>
      </WebFeatureFlagProvider>
    );
  };
}

export function enabledThroughWebAdapter(
  sdkKeys: readonly string[],
  portFallback: (key: string) => boolean
): (key: string) => boolean {
  return function useEnabledThroughWebAdapter(key) {
    const viaWebAdapter = posthogFeatureFlagAdapter.useFeatureFlagEnabled(key);
    return sdkKeys.includes(key) ? viaWebAdapter : portFallback(key);
  };
}
