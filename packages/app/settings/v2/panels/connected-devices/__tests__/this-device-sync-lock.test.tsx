import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import {
  SettingsLocalDeviceReason,
  type SettingsLocalSyncPolicyProjection,
  settingsLocalDeviceUnavailable,
  settingsLocalSyncPolicyReady,
} from "@repo/api/src/types/settings-host-capabilities";
import { SettingsPanelHost } from "@repo/api/src/types/settings-panel";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DATA_SYNC_LEVEL_COPY } from "../../../../../shared/lib/data-sync-copy";
import { SettingsHostAdapterProvider } from "../../../../../shared/settings-host/provider";
import type { SettingsHostAdapter } from "../../../../../shared/settings-host/settings-host-adapter";
import { ThisDeviceSyncSection } from "../this-device-sync-section";

function gatedSyncHost(): {
  adapter: SettingsHostAdapter;
  settleWrite: () => void;
} {
  const gates: Array<() => void> = [];
  return {
    adapter: {
      host: SettingsPanelHost.Desktop,
      localSyncPolicy: {
        read: () =>
          Promise.resolve(settingsLocalSyncPolicyReady(DataSyncLevel.Off)),
        write: (level: DataSyncLevel) =>
          new Promise<SettingsLocalSyncPolicyProjection>((resolve) => {
            gates.push(() => resolve(settingsLocalSyncPolicyReady(level)));
          }),
      },
      readLocalDevice: () =>
        Promise.resolve(
          settingsLocalDeviceUnavailable(
            SettingsLocalDeviceReason.BridgeUnavailable
          )
        ),
    },
    settleWrite: () => {
      for (const gate of gates) {
        gate();
      }
    },
  };
}

describe("ThisDeviceSyncSection while a write is in flight", () => {
  it("locks the picker itself, not just its pointer events", async () => {
    const { adapter, settleWrite } = gatedSyncHost();
    render(
      <SettingsHostAdapterProvider adapter={adapter}>
        <ThisDeviceSyncSection />
      </SettingsHostAdapterProvider>
    );

    const metadata = await screen.findByRole("radio", {
      name: DATA_SYNC_LEVEL_COPY[DataSyncLevel.Metadata].title,
    });
    fireEvent.click(metadata);
    fireEvent.click(screen.getByRole("button", { name: "Save sync choice" }));

    await waitFor(() => expect(metadata).toBeDisabled());

    settleWrite();
    await waitFor(() => expect(metadata).not.toBeDisabled());
  });
});
