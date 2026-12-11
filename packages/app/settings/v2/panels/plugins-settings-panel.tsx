"use client";

import { FeatureFlagged } from "../../../shared/feature-flags/feature-flagged";
import { GOOGLE_DRIVE_FEATURE_FLAG_KEY } from "../../../shared/lib/feature-flags";
import { SettingsPanelSection } from "../components/settings-panel-section";
import { GoogleDriveCard } from "./plugins/google-drive-card";
import { useGoogleOAuthCallbackOutcome } from "./plugins/use-google-oauth-callback-outcome";

export function PluginsSettingsPanel() {
  useGoogleOAuthCallbackOutcome();

  return (
    <SettingsPanelSection
      description="Connect the tools you use to give your sessions more context."
      title="Plugins"
    >
      <FeatureFlagged flag={GOOGLE_DRIVE_FEATURE_FLAG_KEY}>
        <GoogleDriveCard />
      </FeatureFlagged>
    </SettingsPanelSection>
  );
}
