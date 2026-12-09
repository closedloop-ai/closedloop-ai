import type { FeatureFlagAdapter } from "./feature-flag-adapter";

export type StaticFeatureFlagOptions = {
  enabledFlags?: readonly string[];
};

export function createStaticFeatureFlagAdapter(
  options: StaticFeatureFlagOptions = {}
): FeatureFlagAdapter {
  const enabled = new Set(options.enabledFlags ?? []);
  return {
    useFeatureFlagEnabled: (key: string) => enabled.has(key),
  };
}
