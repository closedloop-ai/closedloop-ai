import type { BrowserSessionListResponse } from "@repo/api/src/types/browser-session";
import { SettingsPanelId } from "@repo/api/src/types/settings-panel";
import type { Meta, StoryObj } from "@storybook/react";
import {
  browserSessionsFixture,
  settingsApiRoutes,
  withSettingsRoutes,
} from "./fixtures/settings-fixtures";
import { withLiveRoute } from "./live-route";
import {
  expectSettingsPanel,
  SettingsLivePage,
  settingsPanelRoute,
} from "./settings-live-page";

const meta = {
  title: "Surfaces/Workspace Menu/Settings/Connected Devices",
  tags: ["stable"],
  decorators: [withLiveRoute],
  render: () => <SettingsLivePage />,
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    liveRoute: settingsPanelRoute(SettingsPanelId.ConnectedDevices),
    appCore: { apiRoutes: settingsApiRoutes },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    await expectSettingsPanel(canvasElement, SettingsPanelId.ConnectedDevices);
  },
};

function withSessions(overrides: Partial<BrowserSessionListResponse>) {
  return {
    appCore: {
      apiRoutes: withSettingsRoutes([
        {
          method: "GET",
          path: "/settings/browser-sessions",
          respond: () => ({ ...browserSessionsFixture, ...overrides }),
        },
      ]),
    },
  };
}

export const TruncatedPage: Story = {
  parameters: withSessions({ totalCount: 11 }),
};

export const UnknownPageExtent: Story = {
  parameters: withSessions({ totalCount: Number.MAX_SAFE_INTEGER + 2 }),
};

export const NoIdentifiableCurrentSession: Story = {
  parameters: withSessions({
    currentSessionKnown: false,
    sessions: browserSessionsFixture.sessions.map((session) => ({
      ...session,
      isCurrentSession: false,
    })),
  }),
};
