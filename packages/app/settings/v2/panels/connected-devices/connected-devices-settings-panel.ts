import {
  SettingsPanelCapability,
  SettingsPanelHost,
  SettingsPanelId,
} from "@repo/api/src/types/settings-panel";
import { MonitorSmartphoneIcon } from "lucide-react";
import { lazy } from "react";
import {
  defineSettingsPanel,
  type SettingsPanelDescriptor,
} from "../../lib/settings-panel-registry";

export const connectedDevicesSettingsPanel: SettingsPanelDescriptor =
  defineSettingsPanel({
    hosts: [SettingsPanelHost.Web, SettingsPanelHost.Desktop],
    icon: MonitorSmartphoneIcon,
    id: SettingsPanelId.ConnectedDevices,
    Panel: lazy(async () => ({
      default: (await import("./connected-devices-panel"))
        .ConnectedDevicesPanel,
    })),
    requiredCapability: SettingsPanelCapability.Read,
  });
