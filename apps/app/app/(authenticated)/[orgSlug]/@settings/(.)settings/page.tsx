import type { SettingsPageProperties } from "../../settings/settings-route-page";
import { SettingsRoutePage } from "../../settings/settings-route-page";
import { SettingsRoutePresentation } from "../../settings/settings-route-state";

export default function InterceptedSettingsPage(
  props: Readonly<SettingsPageProperties>
) {
  return SettingsRoutePage({
    ...props,
    presentation: SettingsRoutePresentation.Intercepted,
  });
}
