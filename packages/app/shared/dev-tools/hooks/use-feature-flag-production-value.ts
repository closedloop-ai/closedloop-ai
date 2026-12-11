"use client";

import { useFeatureFlagAdapterOptional } from "../../feature-flags/provider";

export function useFeatureFlagProductionValue(
  key: string
): boolean | undefined {
  const adapter = useFeatureFlagAdapterOptional();
  const useProductionValue =
    adapter.useFeatureFlagProductionValue ?? unknownProductionValue;
  return useProductionValue(key);
}

function unknownProductionValue(): boolean | undefined {
  return undefined;
}
