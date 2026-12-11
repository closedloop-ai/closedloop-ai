"use client";

import { useState } from "react";
import { useLocalStorageState } from "./use-local-storage-state";

const NOOP_KEY = "__optional-persisted-state-noop__";

export function useOptionalPersistedState<T>(
  key: string | null,
  defaultValue: T,
  validate?: (value: unknown, fallback: T) => T
): [T, (value: T | ((prev: T) => T)) => void] {
  const [memoryValue, setMemoryValue] = useState<T>(defaultValue);
  const [persistedValue, setPersistedValue] = useLocalStorageState<T>(
    key ?? NOOP_KEY,
    defaultValue,
    validate
  );
  if (key === null) {
    return [memoryValue, setMemoryValue];
  }
  return [persistedValue, setPersistedValue];
}
