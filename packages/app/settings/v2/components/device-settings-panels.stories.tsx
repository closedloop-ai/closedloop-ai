import { BROWSER_SESSION_PAGE_LIMIT_MAX } from "@repo/api/src/types/browser-session";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import {
  settingsLocalDeviceReady,
  settingsLocalSyncPolicyReady,
} from "@repo/api/src/types/settings-host-capabilities";
import {
  SettingsPanelHost,
  SettingsPanelIntent,
} from "@repo/api/src/types/settings-panel";
import type { Meta, StoryObj } from "@storybook/react";
import { computeTargetKeys } from "../../../compute/hooks/compute-target-query-keys";
import { browserSessionKeys } from "../../../devices/hooks/use-browser-sessions";
import { SettingsHostAdapterProvider } from "../../../shared/settings-host/provider";
import type { SettingsHostAdapter } from "../../../shared/settings-host/settings-host-adapter";
import { ConnectedDevicesPanel } from "../panels/connected-devices/connected-devices-panel";
import {
  buildBrowserSessionFixture,
  buildBrowserSessionListFixture,
  buildComputeTargetFixture,
} from "../test-fixtures/device-panel-fixtures";

const PAGE_LIMIT = BROWSER_SESSION_PAGE_LIMIT_MAX;

const CURRENT_SESSION = buildBrowserSessionFixture({
  id: "sess_current",
  isCurrentSession: true,
});

const OTHER_SESSION = buildBrowserSessionFixture({
  activity: {
    browserName: "Safari",
    browserVersion: "19.2.1",
    country: "Ireland",
    deviceType: "iPhone",
    isMobile: true,
  },
  id: "sess_phone",
});

const UNDESCRIBED_SESSION = buildBrowserSessionFixture({
  activity: null,
  id: "sess_unknown",
});

const OWN_TARGET = buildComputeTargetFixture({
  id: "target-own",
  machineName: "Ada-MBP",
});

const SHARED_TARGET = buildComputeTargetFixture({
  id: "target-shared",
  isOnline: false,
  machineName: "Grace-MBP",
  ownerName: "Grace Hopper",
});

function cacheFor(
  page: ReturnType<typeof buildBrowserSessionListFixture>
): ReadonlyArray<readonly [readonly unknown[], unknown]> {
  return [
    [browserSessionKeys.list(PAGE_LIMIT, 0), page],
    [computeTargetKeys.list(), [OWN_TARGET, SHARED_TARGET]],
  ] as const;
}

const meta: Meta<typeof ConnectedDevicesPanel> = {
  component: ConnectedDevicesPanel,
  tags: ["deprecated", "autodocs"],
  parameters: {
    appCore: {
      queryData: cacheFor(
        buildBrowserSessionListFixture({
          sessions: [CURRENT_SESSION, OTHER_SESSION, UNDESCRIBED_SESSION],
        })
      ),
    },
    layout: "padded",
  },
  title: "Composites v1.0/Settings/Device Settings Panels",
};

export default meta;

type Story = StoryObj<typeof ConnectedDevicesPanel>;

export const ConnectedDevices: Story = {};

export const TruncatedPage: Story = {
  parameters: {
    appCore: {
      queryData: cacheFor(
        buildBrowserSessionListFixture({
          sessions: [CURRENT_SESSION, OTHER_SESSION],
          totalCount: 11,
        })
      ),
    },
  },
};

export const UnknownPageExtent: Story = {
  parameters: {
    appCore: {
      queryData: cacheFor(
        buildBrowserSessionListFixture({
          sessions: [CURRENT_SESSION, OTHER_SESSION],
          totalCount: Number.MAX_SAFE_INTEGER + 2,
        })
      ),
    },
  },
};

export const NoIdentifiableCurrentSession: Story = {
  parameters: {
    appCore: {
      queryData: cacheFor(
        buildBrowserSessionListFixture({
          currentSessionKnown: false,
          sessions: [CURRENT_SESSION, OTHER_SESSION],
        })
      ),
    },
  },
};

const desktopHostAdapter: SettingsHostAdapter = {
  host: SettingsPanelHost.Desktop,
  localSyncPolicy: {
    read: () =>
      Promise.resolve(settingsLocalSyncPolicyReady(DataSyncLevel.Full)),
    write: (level) => Promise.resolve(settingsLocalSyncPolicyReady(level)),
  },
  readLocalDevice: () =>
    Promise.resolve(
      settingsLocalDeviceReady({
        appVersion: "0.15.115",
        computeTargetId: OWN_TARGET.id,
        gatewayPort: 4319,
        gatewayReachable: true,
        machineName: OWN_TARGET.machineName,
        platform: "darwin",
      })
    ),
};

export const OnDesktopWithSyncPolicy: Story = {
  render: () => (
    <SettingsHostAdapterProvider adapter={desktopHostAdapter}>
      <ConnectedDevicesPanel intent={SettingsPanelIntent.View} />
    </SettingsHostAdapterProvider>
  ),
};
