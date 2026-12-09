"use client";

import { SettingsPanelIntent } from "@repo/api/src/types/settings-panel";
import { useSettingsLocalDevice } from "../../../../shared/settings-host/use-settings-local-device";
import { SettingsPanelSection } from "../../components/settings-panel-section";
import type { SettingsPanelProps } from "../../lib/settings-panel-registry";
import { BrowserSessionsSection } from "./browser-sessions-section";
import { DevicePanelGroup } from "./device-panel-group";
import { RegisteredDesktopsSection } from "./registered-desktops-section";
import { ThisDeviceSyncSection } from "./this-device-sync-section";

export function ConnectedDevicesPanel({ intent }: SettingsPanelProps) {
  const localDevice = useSettingsLocalDevice();

  return (
    <SettingsPanelSection
      description="Manage signed-in browsers, desktop clients, and device sync preferences."
      title="Connected Devices"
    >
      <div className="flex flex-col gap-6">
        <DevicePanelGroup
          description="Browsers you're currently signed in with."
          title="Browser sessions"
        >
          <BrowserSessionsSection />
        </DevicePanelGroup>
        <DevicePanelGroup
          description="Desktop clients connected to your account."
          title="Registered desktops"
        >
          <RegisteredDesktopsSection localDevice={localDevice} />
        </DevicePanelGroup>
        <ThisDeviceSyncSection
          focusSyncPolicy={intent === SettingsPanelIntent.SyncPolicy}
        />
      </div>
    </SettingsPanelSection>
  );
}
