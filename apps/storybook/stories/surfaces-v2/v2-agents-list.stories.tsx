import { AGENT_OPS_COMPLETE_SURFACE_FEATURE_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";

import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { AGENTS_REMEMBERED_VIEW } from "@repo/app/agents/lib/agents-remembered-view";
import { KIND_META } from "@repo/app/agents/lib/component-meta";
import { LIST_TOOLBAR_SEARCH_LABEL } from "@repo/app/shared/components/list-toolbar-copy";
import {
  AGENTS_NAV_FEATURE_FLAG_KEY,
  AGENTS_SURFACE_HONESTY_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import AgentsPage from "@/app/(authenticated)/[orgSlug]/agents/page";
import {
  agentComponentsFixture,
  agentsApiRoutes,
  agentsListRoute,
} from "./fixtures/agents-fixtures";
import { LivePage } from "./live-page";
import { LIVE_ORG_SLUG, withLiveRoute } from "./live-route";

const LIVE_FLAGS = [AGENTS_NAV_FEATURE_FLAG_KEY];

function withRoutes(overrides: FixtureRoute[]): FixtureRoute[] {
  return [...overrides, ...agentsApiRoutes];
}

const NO_MATCH_TERM = "zzz-nothing-matches";

const AGENTS_NAV_LINK = /^Agents/;

const meta = {
  title: "Surfaces/Labs/Agents/Agents List",
  tags: ["preview"],
  decorators: [withLiveRoute],
  render: () => (
    <LivePage activePath="/agents">
      <AgentsPage />
    </LivePage>
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    appCore: { apiRoutes: agentsApiRoutes, enabledFlags: LIVE_FLAGS },
    liveRoute: { path: `/${LIVE_ORG_SLUG}${AGENTS_REMEMBERED_VIEW.route}` },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", { level: 1 })
    ).toBeInTheDocument();
    await expect(
      await canvas.findByText(agentComponentsFixture[0]?.name ?? "")
    ).toBeVisible();
    await expect(
      await canvas.findByRole("link", { name: AGENTS_NAV_LINK })
    ).toHaveAttribute("data-active", "true");
  },
};

export const Loading: Story = {
  parameters: {
    appCore: {
      apiRoutes: withRoutes([
        {
          method: "GET",
          path: "/agent-components",
          respond: () => new Promise(() => undefined),
        },
      ]),
      enabledFlags: LIVE_FLAGS,
    },
  },
};

export const Empty: Story = {
  parameters: {
    appCore: {
      apiRoutes: withRoutes([agentsListRoute([])]),
      enabledFlags: LIVE_FLAGS,
    },
  },
};

export const NoMatches: Story = {
  play: async ({ canvasElement }) => {
    const main = within(await within(canvasElement).findByRole("main"));
    const rowName = agentComponentsFixture[0]?.name ?? "";
    await expect(await main.findAllByText(rowName)).not.toHaveLength(0);
    const search = await main.findByRole("textbox", {
      name: LIST_TOOLBAR_SEARCH_LABEL,
    });
    await userEvent.type(search, NO_MATCH_TERM);
    await expect(search).toHaveValue(NO_MATCH_TERM);
    await waitFor(() => expect(main.queryAllByText(rowName)).toHaveLength(0));
  },
};

export const ErrorState: Story = {
  name: "Error",
  parameters: {
    appCore: {
      apiRoutes: withRoutes([
        {
          method: "GET",
          path: "/agent-components",
          respond: () => null,
          status: 500,
        },
      ]),
      enabledFlags: LIVE_FLAGS,
    },
  },
};

export const PluginsInventoryEmpty: Story = {
  parameters: {
    appCore: {
      apiRoutes: withRoutes([
        agentsListRoute(
          agentComponentsFixture.filter(
            (item) => item.kind !== AgentComponentKind.Plugin
          )
        ),
      ]),
      enabledFlags: LIVE_FLAGS,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByLabelText(KIND_META[AgentComponentKind.Plugin].plural)
    );
  },
};

export const MetricsPinned: Story = {
  parameters: {
    appCore: {
      apiRoutes: agentsApiRoutes,
      enabledFlags: [...LIVE_FLAGS, AGENTS_SURFACE_HONESTY_FEATURE_FLAG_KEY],
    },
  },
};

export const MetricsPinnedNarrow: Story = {
  ...MetricsPinned,
  globals: { viewport: { value: "390-844" } },
};
