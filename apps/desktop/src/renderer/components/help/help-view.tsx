import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { HELP_COMPLETE_SURFACE_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { HelpLegacyBody } from "./help-legacy-body";
import { HelpSurfaceHost } from "./help-surface-host";

export function HelpView() {
  const completeSurfaceEnabled = useFeatureFlagEnabled(
    HELP_COMPLETE_SURFACE_FEATURE_FLAG_KEY
  );

  return completeSurfaceEnabled ? <HelpSurfaceHost /> : <HelpLegacyBody />;
}
