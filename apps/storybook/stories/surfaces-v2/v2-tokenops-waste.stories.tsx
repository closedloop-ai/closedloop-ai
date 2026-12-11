import { LABS_NAV_SECTION_FEATURE_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";

import { TokenOpsWidget } from "@repo/api/src/types/session-analytics";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import Page from "@/app/(authenticated)/[orgSlug]/insights/tokenops-waste/page";
import {
  tokenOpsWasteApiRoutes,
  tokenOpsWasteFixture,
} from "./fixtures/session-analytics-fixtures";
import { LivePage } from "./live-page";

const LIVE_FLAGS: readonly string[] = [];

function answering(route: Omit<FixtureRoute, "method" | "path">) {
  return {
    appCore: {
      apiRoutes: [
        { method: "GET", path: "/insights/tokenops-waste", ...route },
        ...tokenOpsWasteApiRoutes,
      ],
      enabledFlags: LIVE_FLAGS,
    },
  };
}

const meta = {
  title: "Surfaces/Other Pages/TokenOps waste",
  tags: ["stable"],
  render: () => (
    <LivePage activePath="/insights/tokenops-waste">
      <Page />
    </LivePage>
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    appCore: { apiRoutes: tokenOpsWasteApiRoutes, enabledFlags: LIVE_FLAGS },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("main")).toBeVisible();
    await expect(
      canvasElement.querySelectorAll('a[data-active="true"]')
    ).toHaveLength(0);
  },
};

export const Loading: Story = {
  parameters: answering({ respond: () => new Promise(() => undefined) }),
};

export const Unavailable: Story = {
  parameters: answering({ respond: () => null, status: 500 }),
};

export const PartiallyUnavailable: Story = {
  parameters: answering({
    respond: () => ({
      ...tokenOpsWasteFixture,
      unavailableWidgets: [TokenOpsWidget.Models],
    }),
  }),
};
