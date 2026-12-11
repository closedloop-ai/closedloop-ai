import { LABS_NAV_SECTION_FEATURE_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";

import { INSIGHTS_FEATURE_FLAG_KEY } from "@repo/api/src/types/insights";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import InsightsPage from "@/app/(authenticated)/[orgSlug]/insights/page";
import { insightsApiRoutes } from "./fixtures/insights-fixtures";
import { LivePage } from "./live-page";

const LIVE_FLAGS = [INSIGHTS_FEATURE_FLAG_KEY];

function withRoutes(overrides: FixtureRoute[]) {
  return {
    appCore: {
      apiRoutes: [...overrides, ...insightsApiRoutes],
      enabledFlags: LIVE_FLAGS,
    },
  };
}

const SECTIONS = [
  "/insights/delivery",
  "/insights/utilization",
  "/insights/agents",
];

const meta = {
  title: "Surfaces/Other Pages/Insights",
  tags: ["stable"],
  render: () => (
    <LivePage activePath="/insights">
      <InsightsPage />
    </LivePage>
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    appCore: { apiRoutes: insightsApiRoutes, enabledFlags: LIVE_FLAGS },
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
  parameters: withRoutes(
    SECTIONS.map((path) => ({
      method: "GET",
      path,
      respond: () => new Promise(() => undefined),
    }))
  ),
};

export const Unavailable: Story = {
  parameters: withRoutes(
    SECTIONS.map((path) => ({
      method: "GET",
      path,
      respond: () => null,
      status: 500,
    }))
  ),
};
