import { SettingsActorRole } from "@repo/api/src/types/settings-actor-role";
import { SettingsPanelId } from "@repo/api/src/types/settings-panel";
import type { Meta, StoryObj } from "@storybook/react";
import {
  settingsApiRoutes,
  settingsRoutes,
  withSettingsRoutes,
} from "./fixtures/settings-fixtures";
import { withLiveRoute } from "./live-route";
import {
  expectSettingsPanel,
  SettingsLivePage,
  settingsPanelRoute,
} from "./settings-live-page";

const meta = {
  title: "Surfaces/Workspace Menu/Settings/Custom Fields",
  tags: ["stable"],
  decorators: [withLiveRoute],
  render: () => <SettingsLivePage />,
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    liveRoute: settingsPanelRoute(SettingsPanelId.CustomFields),
    appCore: { apiRoutes: settingsApiRoutes },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    await expectSettingsPanel(canvasElement, SettingsPanelId.CustomFields);
  },
};

export const Empty: Story = {
  parameters: {
    appCore: {
      apiRoutes: withSettingsRoutes([
        { method: "GET", path: "/custom-fields", respond: () => [] },
      ]),
    },
  },
};

export const Member: Story = {
  parameters: {
    appCore: { apiRoutes: settingsRoutes(SettingsActorRole.Member) },
  },
};
