export const DesktopDevModeIpcChannel = {
  SetFeatureFlagOverrides: "desktop:set-feature-flag-overrides",
  GetCheckedFeatureFlags: "desktop:get-main-checked-feature-flags",
  CheckedFeatureFlagsChanged: "desktop:main-checked-feature-flags-changed",
} as const;
export type DesktopDevModeIpcChannel =
  (typeof DesktopDevModeIpcChannel)[keyof typeof DesktopDevModeIpcChannel];
