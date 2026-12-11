import { createFeatureFlagAccountBoundary } from "../main/auth/desktop-feature-flag-account-boundary.js";
import {
  createDesktopMainFeatureFlagAssignmentStore,
  publishDesktopMainFeatureFlagAssignmentStore,
} from "../main/auth/desktop-feature-flag-assignment.js";
import {
  createDesktopMainDevMode,
  publishDesktopMainDevMode,
} from "../main/auth/desktop-feature-flag-dev-mode.js";
import { fetchDesktopFeatureFlags } from "../main/auth/desktop-feature-flags-client.js";
import { startDesktopParsePolicyController } from "../main/parse-policy/parse-policy-resolver.js";
import type { SettingsStore } from "../main/settings/settings-store.js";
import type { DesktopAuthState } from "../shared/contracts.js";
import type { DaemonSessionRuntime } from "./daemon-session-runtime.js";

export function startDaemonFeatureFlags(input: {
  session: DaemonSessionRuntime;
  settings: SettingsStore;
}): (
  state: Pick<DesktopAuthState, "status" | "userId" | "organizationId">
) => void {
  const { session, settings } = input;
  const assignment = createDesktopMainFeatureFlagAssignmentStore({
    fetchAssignment: () =>
      fetchDesktopFeatureFlags({
        getAccessToken: session.credentials.getAccessToken,
        getApiOrigin: session.credentials.getApiOrigin,
      }),
  });
  publishDesktopMainFeatureFlagAssignmentStore(assignment);
  const devMode = createDesktopMainDevMode({
    assignment,
    fetchIdentity: () => session.fetchIdentity(),
  });
  publishDesktopMainDevMode(devMode);
  startDesktopParsePolicyController({
    settings,
    readOrganization: () =>
      session.manager.getAccountAdmission()?.organizationId ?? null,
  });
  return createFeatureFlagAccountBoundary({ assignment, devMode });
}
