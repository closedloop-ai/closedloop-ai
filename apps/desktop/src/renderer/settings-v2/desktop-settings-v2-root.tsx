import { SettingsPanelHost } from "@repo/api/src/types/settings-panel";
import type { SettingsRouteParams } from "@repo/api/src/types/settings-route-links";
import type { SettingsDismissal } from "@repo/app/settings/v2/components/settings-dismissal";
import {
  SettingsShell,
  type SettingsShellProps,
} from "@repo/app/settings/v2/components/settings-shell";
import { useSettingsShellCapabilities } from "@repo/app/settings/v2/hooks/use-settings-view-model";
import {
  WEB_ONLY_SETTINGS_PANEL_IDS,
  WEB_ONLY_SETTINGS_PANEL_PLACEHOLDERS,
} from "@repo/app/settings/v2/lib/settings-panel-host-availability";
import {
  assertSettingsPanelRegistryCompleteForHost,
  createSettingsPanelRegistry,
} from "@repo/app/settings/v2/lib/settings-panel-registry";
import {
  SHARED_SETTINGS_PANEL_DESCRIPTORS,
  useSharedSettingsPanelRegistry,
} from "@repo/app/settings/v2/lib/use-settings-panel-registry";
import { DESKTOP_APP_SETTINGS_PANEL } from "./panels/desktop-app-settings-panel";

assertSettingsPanelRegistryCompleteForHost(
  createSettingsPanelRegistry([
    ...SHARED_SETTINGS_PANEL_DESCRIPTORS,
    DESKTOP_APP_SETTINGS_PANEL,
  ]),
  SettingsPanelHost.Desktop,
  WEB_ONLY_SETTINGS_PANEL_IDS
);

const DESKTOP_RENDERED_PANELS = Object.freeze([
  ...WEB_ONLY_SETTINGS_PANEL_PLACEHOLDERS,
  DESKTOP_APP_SETTINGS_PANEL,
]);

export type DesktopSettingsV2RootProps = {
  routeParams: SettingsRouteParams;
  dismissal: SettingsDismissal;
  reportException?: SettingsShellProps["reportException"];
};

export function DesktopSettingsV2Root({
  routeParams,
  dismissal,
  reportException,
}: Readonly<DesktopSettingsV2RootProps>) {
  const registry = useSharedSettingsPanelRegistry(DESKTOP_RENDERED_PANELS);
  const { capabilities, retry } = useSettingsShellCapabilities();

  return (
    <SettingsShell
      capabilities={capabilities}
      dismissal={dismissal}
      host={SettingsPanelHost.Desktop}
      onRetryCapabilities={retry}
      registry={registry}
      reportException={reportException}
      routeParams={routeParams}
    />
  );
}
