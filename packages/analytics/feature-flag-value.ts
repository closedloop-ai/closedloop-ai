export function isPostHogFlagValueEnabled(value: boolean | string): boolean {
  return typeof value === "string" || value === true;
}

export type PinnedFeatureFlags = Readonly<Record<string, boolean | string>>;

export function isPinnedFeatureFlagEnabled(
  pinned: PinnedFeatureFlags,
  flag: string
): boolean {
  const value = Object.hasOwn(pinned, flag) ? pinned[flag] : undefined;
  return value !== undefined && isPostHogFlagValueEnabled(value);
}
