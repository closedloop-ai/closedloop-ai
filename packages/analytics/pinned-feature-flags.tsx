"use client";

import { createContext, type ReactNode, useContext } from "react";
import {
  isPinnedFeatureFlagEnabled,
  type PinnedFeatureFlags,
} from "./feature-flag-value";

export function PinnedFeatureFlagsProvider({
  flags,
  children,
}: {
  flags: PinnedFeatureFlags | null;
  children: ReactNode;
}) {
  return (
    <PinnedFeatureFlagsContext.Provider value={flags}>
      {children}
    </PinnedFeatureFlagsContext.Provider>
  );
}

export function usePinnedFeatureFlag(flag: string): boolean | undefined {
  const pinned = useContext(PinnedFeatureFlagsContext);
  return pinned ? isPinnedFeatureFlagEnabled(pinned, flag) : undefined;
}

const PinnedFeatureFlagsContext = createContext<PinnedFeatureFlags | null>(
  null
);
