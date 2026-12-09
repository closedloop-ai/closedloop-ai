// @vitest-environment jsdom

import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import {
  SettingsLocalDeviceReason,
  type SettingsLocalSyncPolicyProjection,
  settingsLocalDeviceUnavailable,
  settingsLocalSyncPolicyReady,
} from "@repo/api/src/types/settings-host-capabilities";
import { SettingsPanelHost } from "@repo/api/src/types/settings-panel";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsHostAdapterProvider } from "../../../../../shared/settings-host/provider";
import type { SettingsHostAdapter } from "../../../../../shared/settings-host/settings-host-adapter";
import { ThisDeviceSyncSection } from "../this-device-sync-section";

const SECTION_HEADING = "This device's sync level";

describe("ThisDeviceSyncSection landing position", () => {
  let scrolled: { element: Element; options: ScrollIntoViewOptions }[];

  beforeEach(() => {
    scrolled = [];
    Element.prototype.scrollIntoView = vi.fn(function (
      this: Element,
      options?: boolean | ScrollIntoViewOptions
    ) {
      scrolled.push({
        element: this,
        options: typeof options === "object" ? options : {},
      });
    });
  });

  it("aligns the top of the labelled group, heading included", async () => {
    renderSection({ focusSyncPolicy: true });

    await waitFor(() => expect(scrolled).toHaveLength(1));
    const [call] = scrolled;
    expect(call.options.block).toBe("start");
    expect(call.element.tagName).toBe("SECTION");
    expect(call.element).toContainElement(
      screen.getByRole("heading", { name: SECTION_HEADING })
    );
  });

  it("leaves the reader where they were when it was not sent here", async () => {
    renderSection({ focusSyncPolicy: false });

    await screen.findByRole("heading", { name: SECTION_HEADING });
    expect(scrolled).toHaveLength(0);
  });
});

function renderSection({ focusSyncPolicy }: { focusSyncPolicy: boolean }) {
  return render(<ThisDeviceSyncSection focusSyncPolicy={focusSyncPolicy} />, {
    wrapper: wrapperFor(settingsLocalSyncPolicyReady(DataSyncLevel.Full, true)),
  });
}

function wrapperFor(projection: SettingsLocalSyncPolicyProjection) {
  const adapter: SettingsHostAdapter = {
    host: SettingsPanelHost.Desktop,
    localSyncPolicy: {
      read: () => Promise.resolve(projection),
      write: () => Promise.resolve(projection),
    },
    readLocalDevice: () =>
      Promise.resolve(
        settingsLocalDeviceUnavailable(
          SettingsLocalDeviceReason.BridgeUnavailable
        )
      ),
  };
  return ({ children }: { children: ReactNode }) => (
    <SettingsHostAdapterProvider adapter={adapter}>
      {children}
    </SettingsHostAdapterProvider>
  );
}
