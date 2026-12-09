"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
} from "react";
import { useLocalStorageState } from "../../hooks/use-local-storage-state";
import { booleanOrFallback } from "../../lib/local-storage-validators";
import { DEV_MODE_STORAGE_KEY } from "./dev-mode-contract";

export const DevModeEligibility = {
  Unknown: "unknown",
  Eligible: "eligible",
  Ineligible: "ineligible",
} as const;
export type DevModeEligibility =
  (typeof DevModeEligibility)[keyof typeof DevModeEligibility];

export type DevModeState = {
  isDevModeAvailable: boolean;
  isDevModeEnabled: boolean;
  setDevModeEnabled: (enabled: boolean) => void;
};

export function DevModeProvider({
  eligibility,
  isRolledOut,
  children,
}: {
  eligibility: DevModeEligibility;
  isRolledOut: boolean;
  children: ReactNode;
}) {
  const [storedDevModeEnabled, setStoredDevModeEnabled] =
    useLocalStorageState<boolean>(
      DEV_MODE_STORAGE_KEY,
      true,
      booleanOrFallback
    );
  const isDevModeAvailable =
    eligibility === DevModeEligibility.Eligible && isRolledOut;

  const setDevModeEnabled = useCallback(
    (enabled: boolean) => {
      if (isDevModeAvailable) {
        setStoredDevModeEnabled(enabled);
      }
    },
    [isDevModeAvailable, setStoredDevModeEnabled]
  );

  const value = useMemo<DevModeState>(
    () => ({
      isDevModeAvailable,
      isDevModeEnabled: resolveDevModeEnabled(
        eligibility,
        isRolledOut,
        storedDevModeEnabled
      ),
      setDevModeEnabled,
    }),
    [
      eligibility,
      isRolledOut,
      isDevModeAvailable,
      storedDevModeEnabled,
      setDevModeEnabled,
    ]
  );

  return (
    <DevModeContext.Provider value={value}>{children}</DevModeContext.Provider>
  );
}

export function useDevMode(): DevModeState {
  return useContext(DevModeContext);
}

function resolveDevModeEnabled(
  eligibility: DevModeEligibility,
  isRolledOut: boolean,
  storedDevModeEnabled: boolean
): boolean {
  if (!isRolledOut) {
    return true;
  }
  if (eligibility === DevModeEligibility.Ineligible) {
    return true;
  }
  return storedDevModeEnabled;
}

const DEFAULT_DEV_MODE_STATE: DevModeState = {
  isDevModeAvailable: false,
  isDevModeEnabled: true,
  setDevModeEnabled: () => {},
};

const DevModeContext = createContext<DevModeState>(DEFAULT_DEV_MODE_STATE);

export function useIsDevModeOn(): boolean {
  const { isDevModeAvailable, isDevModeEnabled } = useDevMode();
  return isDevModeAvailable && isDevModeEnabled;
}
