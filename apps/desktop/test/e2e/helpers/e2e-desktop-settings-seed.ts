export const E2E_DESKTOP_FEATURE_FLAG_SEED: Record<string, boolean> = {
  agentsNav: true,
  labsNav: true,
};

export const E2E_DESKTOP_SYNC_CONSENT_SEED: Record<string, unknown> = {
  syncObservabilityTier: "full",
};

export const E2E_DESKTOP_SETTINGS_SEED: Record<string, unknown> = {
  ...E2E_DESKTOP_FEATURE_FLAG_SEED,
  ...E2E_DESKTOP_SYNC_CONSENT_SEED,
  cloudConnectionEnabled: false,
};
