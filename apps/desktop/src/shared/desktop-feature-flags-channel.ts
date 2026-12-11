export const DesktopFeatureFlagsIpcChannel = {
  Get: "desktop:get-desktop-feature-flags",
  GetE2eSeed: "desktop:get-e2e-seeded-feature-flags",
} as const;
export type DesktopFeatureFlagsIpcChannel =
  (typeof DesktopFeatureFlagsIpcChannel)[keyof typeof DesktopFeatureFlagsIpcChannel];
