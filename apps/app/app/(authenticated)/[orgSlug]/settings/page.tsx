import {
  type SettingsPageProperties,
  SettingsRoutePage,
} from "./settings-route-page";
import { SettingsRoutePresentation } from "./settings-route-state";

export type { SettingsPageProperties } from "./settings-route-page";

export default function Page(props: Readonly<SettingsPageProperties>) {
  return SettingsRoutePage({
    ...props,
    presentation: SettingsRoutePresentation.Full,
  });
}
