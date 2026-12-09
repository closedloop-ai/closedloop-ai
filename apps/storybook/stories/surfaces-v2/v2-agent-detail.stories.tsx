import { AGENT_OPS_COMPLETE_SURFACE_FEATURE_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";

import {
  type AgentComponentDetail,
  AgentComponentKind,
  ComponentResolvedState,
} from "@repo/api/src/types/agent-component";
import {
  AGENTS_DEFINITION_EMPTY_STATE_FEATURE_FLAG_KEY,
  AGENTS_NAV_FEATURE_FLAG_KEY,
  AGENTS_VERSION_USAGE_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, waitFor, within } from "storybook/test";
import { AgentDetailHeader } from "@/app/(authenticated)/[orgSlug]/agents/[slug]/agent-detail-header";
import { WebAgentDetail } from "@/app/(authenticated)/[orgSlug]/agents/[slug]/web-agent-detail";
import { FeatureFlagRouteGate } from "@/components/feature-flag-route-gate";
import { RouteChromeFallback } from "@/components/route-chrome-fallback";
import {
  agentDetailFixture,
  agentDetailRoutes,
  agentsApiRoutes,
} from "./fixtures/agents-fixtures";
import { LivePage } from "./live-page";

const ORG_SLUG = "org-test";
const LIVE_FLAGS = [AGENTS_NAV_FEATURE_FLAG_KEY];

function detailRoutes(detail: AgentComponentDetail): FixtureRoute[] {
  return [...agentDetailRoutes(detail), ...agentsApiRoutes];
}

function withDetail(
  overrides: Partial<AgentComponentDetail>,
  flags: readonly string[] = LIVE_FLAGS
) {
  return {
    appCore: {
      apiRoutes: detailRoutes({ ...agentDetailFixture, ...overrides }),
      enabledFlags: flags,
    },
  };
}

const EMPTY_STATE_FLAGS = [
  ...LIVE_FLAGS,
  AGENTS_DEFINITION_EMPTY_STATE_FEATURE_FLAG_KEY,
];

const VERSION_USAGE_FLAGS = [
  ...LIVE_FLAGS,
  AGENTS_VERSION_USAGE_FEATURE_FLAG_KEY,
];

const AGENTS_NAV_LINK = /^Agents/;

const meta = {
  title: "Surfaces/Labs/Agents/Agent Detail",
  tags: ["preview"],
  render: () => (
    <LivePage activePath="/agents">
      <FeatureFlagRouteGate
        flag={AGENTS_NAV_FEATURE_FLAG_KEY}
        pending={
          <RouteChromeFallback
            breadcrumbs={[{ href: `/${ORG_SLUG}/agents`, label: "Agents" }]}
          />
        }
      >
        <AgentDetailHeader orgSlug={ORG_SLUG} slug={agentDetailFixture.slug} />
        <div className="flex min-h-0 flex-1 flex-col overflow-auto p-6">
          <WebAgentDetail orgSlug={ORG_SLUG} slug={agentDetailFixture.slug} />
        </div>
      </FeatureFlagRouteGate>
    </LivePage>
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    appCore: {
      apiRoutes: detailRoutes(agentDetailFixture),
      enabledFlags: LIVE_FLAGS,
    },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", { name: agentDetailFixture.name })
    ).toBeVisible();
    const links = await canvas.findAllByRole("link", { name: AGENTS_NAV_LINK });
    await expect(
      links.some((link) => link.getAttribute("data-active") === "true")
    ).toBe(true);
  },
};

export const Loading: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        {
          method: "GET",
          path: "/agent-components/*",
          respond: () => new Promise(() => undefined),
        },
        ...agentsApiRoutes,
      ],
      enabledFlags: LIVE_FLAGS,
    },
  },
};

export const NotFound: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        {
          method: "GET",
          path: "/agent-components/*",
          respond: () => null,
          status: 404,
        },
        ...agentsApiRoutes,
      ],
      enabledFlags: LIVE_FLAGS,
    },
  },
};

export const Unavailable: Story = {
  parameters: withDetail(
    {
      prompt: null,
      resolvedState: ComponentResolvedState.Inaccessible,
      versions: [],
    },
    EMPTY_STATE_FLAGS
  ),
};

export const TruncatedWithSelector: Story = {
  parameters: withDetail({ versionsTruncated: true }),
};

export const TruncatedSingleRevision: Story = {
  parameters: withDetail({
    versions: agentDetailFixture.versions.slice(0, 1),
    versionsTruncated: true,
  }),
};

export const DefinitionNeverRecorded: Story = {
  parameters: withDetail(
    {
      kind: AgentComponentKind.Skill,
      prompt: null,
      resolvedState: ComponentResolvedState.Unresolved,
      versions: [],
    },
    EMPTY_STATE_FLAGS
  ),
};

export const DefinitionCapturedEmpty: Story = {
  parameters: withDetail(
    {
      prompt: null,
      resolvedState: ComponentResolvedState.Resolved,
      versions: agentDetailFixture.versions
        .slice(0, 1)
        .map((version) => ({ ...version, content: "" })),
    },
    EMPTY_STATE_FLAGS
  ),
};

export const DefinitionAbsenceFlagOff: Story = {
  parameters: withDetail({
    kind: AgentComponentKind.Skill,
    prompt: null,
    resolvedState: ComponentResolvedState.Unresolved,
    versions: [],
  }),
};

export const UnknownMetrics: Story = {
  parameters: withDetail(
    {
      invocations: null,
      sessions: null,
      locPerDollar: null,
      mergedPrs: null,
    },
    VERSION_USAGE_FLAGS
  ),
  play: expectVersionUsageSettled,
};

export const MeasuredZeroMetrics: Story = {
  parameters: withDetail(
    {
      invocations: 0,
      sessions: 0,
      locPerDollar: null,
      mergedPrs: 0,
      mergedPrsTruncated: false,
    },
    VERSION_USAGE_FLAGS
  ),
  play: expectVersionUsageSettled,
};

async function expectVersionUsageSettled({
  canvasElement,
}: {
  canvasElement: HTMLElement;
}) {
  const canvas = within(canvasElement);
  await waitFor(() => {
    const panel = canvas.getByRole("region", { name: VERSION_USAGE_HEADING });
    expect(panel.querySelector("dl")).toHaveAttribute("aria-busy", "false");
  });
}

const VERSION_USAGE_HEADING = "Version usage";
