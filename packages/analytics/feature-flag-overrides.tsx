"use client";

import {
  FEATURE_FLAG_OVERRIDES_STORAGE_KEY,
  isOverridableFeatureFlagKey,
  parseFeatureFlagOverrides,
} from "@repo/api/src/types/feature-flag-overrides";
import {
  createContext,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
} from "react";
import { z } from "zod";

export const featureFlagValueRecordSchema = z.record(z.string(), z.boolean());

export type FeatureFlagOverrides = Readonly<Record<string, boolean>>;

export function FeatureFlagOverridesProvider({
  active,
  onFlagRead,
  children,
}: {
  active: boolean;
  onFlagRead?: (flag: string) => (() => void) | undefined;
  children: ReactNode;
}) {
  const value = useMemo<FeatureFlagOverridesState>(
    () => ({ active, onFlagRead }),
    [active, onFlagRead]
  );
  return (
    <FeatureFlagOverridesContext.Provider value={value}>
      {children}
    </FeatureFlagOverridesContext.Provider>
  );
}

export function useFeatureFlagOverride(flag: string): boolean | undefined {
  const { active, onFlagRead } = useContext(FeatureFlagOverridesContext);
  const overrides = useSyncExternalStore(
    active ? subscribeToOverrides : subscribeToNothing,
    active ? readOverrides : readNoOverrides,
    readNoOverrides
  );
  useLayoutEffect(() => {
    if (active) {
      return onFlagRead?.(flag);
    }
    return undefined;
  }, [active, onFlagRead, flag]);
  return resolveFeatureFlagOverride(active, overrides, flag);
}

export function resolveFeatureFlagOverride(
  active: boolean,
  overrides: FeatureFlagOverrides,
  flag: string
): boolean | undefined {
  if (
    !(
      active &&
      isOverridableFeatureFlagKey(flag) &&
      Object.hasOwn(overrides, flag)
    )
  ) {
    return undefined;
  }
  return overrides[flag];
}

const NO_OVERRIDES: FeatureFlagOverrides = Object.freeze({});

type FeatureFlagOverridesState = {
  active: boolean;
  onFlagRead?: (flag: string) => (() => void) | undefined;
};

const FeatureFlagOverridesContext = createContext<FeatureFlagOverridesState>({
  active: false,
});

let overridesCache: { raw: string | null; parsed: FeatureFlagOverrides } = {
  raw: null,
  parsed: NO_OVERRIDES,
};

function readNoOverrides(): FeatureFlagOverrides {
  return NO_OVERRIDES;
}

function subscribeToNothing(): () => void {
  return () => undefined;
}

function readOverrides(): FeatureFlagOverrides {
  const raw = readRawOverrides();
  if (raw === overridesCache.raw) {
    return overridesCache.parsed;
  }
  overridesCache = { raw, parsed: parseOverrides(raw) };
  return overridesCache.parsed;
}

function readRawOverrides(): string | null {
  if (globalThis.window === undefined) {
    return null;
  }
  try {
    return globalThis.localStorage.getItem(FEATURE_FLAG_OVERRIDES_STORAGE_KEY);
  } catch {
    return null;
  }
}

function parseOverrides(raw: string | null): FeatureFlagOverrides {
  if (!raw) {
    return NO_OVERRIDES;
  }
  try {
    return parseFeatureFlagOverrides(JSON.parse(raw));
  } catch {
    return NO_OVERRIDES;
  }
}

function subscribeToOverrides(onChange: () => void): () => void {
  if (typeof globalThis.addEventListener !== "function") {
    return () => undefined;
  }
  const handler = (event: StorageEvent) => {
    if (
      event.key === FEATURE_FLAG_OVERRIDES_STORAGE_KEY ||
      event.key === null
    ) {
      onChange();
    }
  };
  globalThis.addEventListener("storage", handler);
  return () => globalThis.removeEventListener("storage", handler);
}
