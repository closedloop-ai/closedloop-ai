"use client";

import { useResolvedOrDeadline } from "../hooks/use-resolved-or-deadline";
import {
  useFeatureFlagAdapter,
  useFeatureFlagAdapterOptional,
} from "./provider";

export function useFeatureFlagEnabled(key: string): boolean {
  return useFeatureFlagAdapter().useFeatureFlagEnabled(key);
}

export function useFeatureFlagEnabledOptional(key: string): boolean {
  return useFeatureFlagAdapterOptional().useFeatureFlagEnabled(key);
}

export const FEATURE_FLAG_RESOLUTION_DEADLINE_MS = 3000;

const alwaysResolved = () => true;

export function useFeatureFlagResolved(key: string): boolean {
  const adapter = useFeatureFlagAdapter();
  const useResolved = adapter.useFeatureFlagResolved ?? alwaysResolved;
  return useResolved(key);
}

export type FeatureFlagGate = {
  enabled: boolean;
  isReady: boolean;
  isResolved: boolean;
};

export function useFeatureFlagGate(
  key: string,
  deadlineMs: number = FEATURE_FLAG_RESOLUTION_DEADLINE_MS
): FeatureFlagGate {
  const enabled = useFeatureFlagEnabled(key);
  const resolved = useFeatureFlagResolved(key);
  return {
    enabled,
    isReady: useResolvedOrDeadline(resolved, deadlineMs),
    isResolved: resolved,
  };
}

export function useFeatureFlagGateOptional(
  key: string,
  deadlineMs: number = FEATURE_FLAG_RESOLUTION_DEADLINE_MS
): FeatureFlagGate {
  const adapter = useFeatureFlagAdapterOptional();
  const useResolved = adapter.useFeatureFlagResolved ?? alwaysResolved;
  const resolved = useResolved(key);
  return {
    enabled: adapter.useFeatureFlagEnabled(key),
    isReady: useResolvedOrDeadline(resolved, deadlineMs),
    isResolved: resolved,
  };
}
