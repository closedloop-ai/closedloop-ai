import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import { mixedAgentSessionListFixtures } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { DASHBOARD_PAGE_TITLE } from "@repo/app/insights/lib/dashboard-header-copy";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import DashboardPage from "@/app/(authenticated)/[orgSlug]/dashboard/page";
import {
  dashboardApiRoutes,
  dashboardUtilizationFixture,
} from "./fixtures/dashboard-fixtures";
import {
  guidedTourSnapshotFixture,
  sessionListResponse,
} from "./fixtures/live-app-fixtures";
import { LivePage } from "./live-page";

function withRoutes(overrides: FixtureRoute[]): FixtureRoute[] {
  return [...overrides, ...dashboardApiRoutes];
}

function pending(path: string): FixtureRoute {
  return { method: "GET", path, respond: () => new Promise(() => undefined) };
}

function failing(path: string): FixtureRoute {
  return { method: "GET", path, respond: () => null, status: 500 };
}

const meta = {
  title: "Surfaces/Dashboard",
  tags: ["stable"],
  render: () => (
    <LivePage activePath="/dashboard">
      <DashboardPage />
    </LivePage>
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    appCore: { apiRoutes: dashboardApiRoutes },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", {
        level: 1,
        name: DASHBOARD_PAGE_TITLE,
      })
    ).toBeVisible();
    await expect(
      await canvas.findByRole("link", { name: "Dashboard" })
    ).toHaveAttribute("data-active", "true");
  },
};

export const Loading: Story = {
  parameters: {
    appCore: {
      apiRoutes: withRoutes([
        pending("/insights/delivery"),
        pending("/insights/utilization"),
        pending("/insights/agents"),
        pending("/agent-sessions"),
      ]),
    },
  },
  play: async ({ canvasElement }) => {
    await waitFor(() => {
      expect(
        canvasElement.querySelector("[data-dashboard-loading-status]")
      ).toHaveTextContent("Loading dashboard");
    });
  },
};

export const Empty: Story = {
  parameters: {
    appCore: {
      apiRoutes: withRoutes([
        {
          method: "GET",
          path: "/insights/utilization",
          respond: () => ({
            ...dashboardUtilizationFixture,
            kpis: dashboardUtilizationFixture.kpis.map((kpi) => ({
              ...kpi,
              value: 0,
              deltaPct: null,
            })),
          }),
        },
        {
          method: "GET",
          path: "/agent-sessions",
          respond: () => sessionListResponse([]),
        },
      ]),
    },
  },
};

export const NoMatches: Story = {
  parameters: {
    appCore: {
      apiRoutes: withRoutes([
        {
          method: "GET",
          path: "/insights/utilization",
          respond: ({ searchParams }) =>
            searchParams.get("period") === "all"
              ? dashboardUtilizationFixture
              : {
                  ...dashboardUtilizationFixture,
                  kpis: dashboardUtilizationFixture.kpis.map((kpi) => ({
                    ...kpi,
                    value: 0,
                    deltaPct: null,
                  })),
                },
        },
        {
          method: "GET",
          path: "/agent-sessions",
          respond: ({ searchParams }) =>
            searchParams.has("startDate")
              ? sessionListResponse([])
              : sessionListResponse(mixedAgentSessionListFixtures),
        },
      ]),
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText(
        "No matching sessions",
        {},
        { timeout: DEFERRED_EMPTY_STATE_TIMEOUT_MS }
      )
    ).toBeVisible();
    await expect(canvas.queryByText("No agent sessions yet")).toBeNull();
    await userEvent.click(
      await canvas.findByRole("button", { name: "Show all time" })
    );
    await waitFor(() =>
      expect(canvas.queryByText("No matching sessions")).toBeNull()
    );
  },
};

export const Unavailable: Story = {
  parameters: {
    appCore: {
      apiRoutes: withRoutes([
        failing("/insights/delivery"),
        failing("/insights/utilization"),
        failing("/insights/agents"),
      ]),
    },
  },
};

export const RecentSessionsUnavailable: Story = {
  parameters: {
    appCore: { apiRoutes: withRoutes([failing("/agent-sessions")]) },
  },
};

export const GuidedTour: Story = {
  parameters: {
    appCore: {
      apiRoutes: withRoutes([
        {
          method: "GET",
          path: "/onboarding/guided/snapshot",
          respond: () =>
            guidedTourSnapshotFixture(OnboardingPhase.DashboardTour),
        },
      ]),
    },
  },
};

const DEFERRED_EMPTY_STATE_TIMEOUT_MS = 2200;
