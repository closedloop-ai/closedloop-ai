import type {
  DeliveryInsightsResponse,
  TimeSeries,
  UtilizationInsightsResponse,
} from "@repo/api/src/types/insights";
import {
  InsightsSection,
  KpiDeltaBasis,
  KpiFormat,
} from "@repo/api/src/types/insights";
import { mixedAgentSessionListFixtures } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { SyncedSessionsTable } from "@repo/app/agents/components/sessions/synced-sessions-table";
import { SESSIONS_GLANCEABLE_COLUMNS } from "@repo/app/agents/hooks/use-sessions-view-state";
import { makeTimeSeries } from "@repo/app/insights/components/insights-section-fixtures";
import { AiImpactCard } from "@repo/app/insights/components/overview/ai-impact-card";
import { DashboardCard } from "@repo/app/insights/components/overview/dashboard-card";
import { DashboardRowContent } from "@repo/app/insights/components/overview/dashboard-rows";
import {
  DASHBOARD_ROWS,
  type DashboardRow,
  DashboardRowTour,
} from "@repo/app/insights/components/overview/dashboard-tiles";
import {
  DashboardTourAnchor,
  ROW_TOUR_ANCHORS,
} from "@repo/app/insights/components/overview/dashboard-tour-anchors";
import type { InsightsSectionData } from "@repo/app/insights/components/tile-content";
import {
  DASHBOARD_PAGE_DESCRIPTION,
  DASHBOARD_PAGE_TITLE,
} from "@repo/app/insights/lib/dashboard-header-copy";
import type { DateRange } from "@repo/app/insights/lib/dashboard-range";
import { GROWTH_LABEL } from "@repo/app/insights/lib/dashboard-range";
import { InsightsKpiKey } from "@repo/app/insights/lib/kpi-polarity";
import { Tour } from "@repo/app/onboarding/components/dashboard-tour/dashboard-tour";
import { resolveDashboardTourSteps } from "@repo/app/onboarding/components/dashboard-tour/resolve-dashboard-tour-steps";
import { PRIMARY_NAV_DESTINATIONS } from "@repo/app/shared/lib/primary-nav-destinations";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import type { Meta, StoryObj } from "@storybook/react";
import { Clock3Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { expect, userEvent, within } from "storybook/test";
import { AppScreenShell } from "./app-shell";

const NAV_PATHS = PRIMARY_NAV_DESTINATIONS.map(
  (destination) => destination.path
);

function dashboardRowFor(tour: DashboardRowTour): DashboardRow {
  const row = DASHBOARD_ROWS.find((candidate) => candidate.tour === tour);
  if (!row) {
    throw new Error(
      `DASHBOARD_ROWS no longer contains a row for tour "${tour}". This surface mounts it; update the surface or restore the row.`
    );
  }
  return row;
}

const STATS_ROW = dashboardRowFor(DashboardRowTour.Stats);
const MODELS_ROW = dashboardRowFor(DashboardRowTour.Models);

const FIXTURE_DATES = [
  "2026-05-30",
  "2026-05-31",
  "2026-06-01",
  "2026-06-02",
  "2026-06-03",
  "2026-06-04",
  "2026-06-05",
] as const;
const PR_TREND_COUNTS = [9, 11, 8, 14, 12, 16, 13];
const SESSION_COUNTS = [96, 104, 88, 132, 118, 151, 141];

const DASHBOARD_SECTIONS: InsightsSectionData = {
  [InsightsSection.Delivery]: {
    kpis: [
      {
        deltaBasis: KpiDeltaBasis.Computed,
        deltaPct: 12,
        format: KpiFormat.Currency,
        key: InsightsKpiKey.Cost,
        label: "Cost",
        sub: "Agent spend this period",
        value: 4206,
      },
      {
        deltaBasis: KpiDeltaBasis.Computed,
        deltaPct: 4,
        format: KpiFormat.Number,
        key: InsightsKpiKey.Merged,
        label: "Merged PRs",
        sub: "pull requests merged",
        value: 92,
      },
      {
        deltaBasis: KpiDeltaBasis.NotComputed,
        deltaPct: null,
        format: KpiFormat.Number,
        key: InsightsKpiKey.PrSize,
        label: "Median PR size",
        sub: "lines changed per pull request",
        value: 148,
      },
      {
        deltaBasis: KpiDeltaBasis.NotComputed,
        deltaPct: null,
        format: KpiFormat.Number,
        key: InsightsKpiKey.Kloc,
        label: "KLOC merged",
        sub: "thousand lines merged",
        value: 12.4,
      },
    ],
    charts: {
      branchesWithoutPr: [],
      branchLifespan: [],
      meanTimeToMerge: [],
      prByRepo: [],
      prByState: [],
      prTrend: makeTimeSeries(
        FIXTURE_DATES.map((date, i): [string, number] => [
          date,
          PR_TREND_COUNTS[i],
        ])
      ),
    },
  } satisfies DeliveryInsightsResponse,
  [InsightsSection.Utilization]: {
    charts: {
      eventActivity: {
        points: FIXTURE_DATES.map((date, i) => ({
          date,
          values: { sessions: SESSION_COUNTS[i] },
        })),
        series: [{ key: "sessions", label: "Sessions" }],
      },
      reviewQueue: [],
    },
    kpis: [
      {
        deltaBasis: KpiDeltaBasis.Computed,
        deltaPct: 12,
        format: KpiFormat.Number,
        key: InsightsKpiKey.Sessions,
        label: "Agent sessions",
        sub: "sessions started",
        value: 1284,
      },
    ],
  } satisfies UtilizationInsightsResponse,
};

const MODEL_NAMES = ["claude-opus", "claude-sonnet", "codex"];
const MODEL_SHARE = [0.54, 0.31, 0.15];
function modelTimeSeries(scale: number): TimeSeries {
  const days = FIXTURE_DATES;
  return {
    points: days.map((date, dayIndex) => ({
      date,
      values: Object.fromEntries(
        MODEL_NAMES.map((name, index) => [
          name,
          Number(
            (MODEL_SHARE[index] * scale * (1 + dayIndex * 0.08)).toFixed(2)
          ),
        ])
      ),
    })),
    series: MODEL_NAMES.map((name) => ({ key: name, label: name })),
  };
}
const MODEL_SPEND_SERIES = modelTimeSeries(600);
const MODEL_TOKEN_SERIES = modelTimeSeries(2_400_000);

const DASHBOARD_COPY = {
  heading: DASHBOARD_PAGE_TITLE,
  description: DASHBOARD_PAGE_DESCRIPTION,
} as const;

const SESSIONS_STATES = ["populated", "loading", "unavailable"] as const;
type SessionsState = (typeof SESSIONS_STATES)[number];

const SESSIONS = mixedAgentSessionListFixtures;

const TOUR_NEXT_BUTTON_NAME = /Next/;

type DashboardScreenProps = {
  activePath?: string;
  heading?: string;
  description?: string;
  showMetrics?: boolean;
  showRecentSessions?: boolean;
  showModelUsage?: boolean;
  sessionCount?: number;
  sessionsState?: SessionsState;
  dateRange?: DateRange;
};

const DashboardScreen = ({
  dateRange = "7d",
  activePath = "/dashboard",
  description = DASHBOARD_COPY.description,
  heading = DASHBOARD_COPY.heading,
  sessionCount = SESSIONS.length,
  sessionsState = "populated",
  showMetrics = true,
  showModelUsage = true,
  showRecentSessions = true,
}: DashboardScreenProps) => (
  <AppScreenShell activePath={activePath} breadcrumbs={["Dashboard"]}>
    <div className="flex min-h-0 flex-1 flex-col gap-6 p-6">
      <div>
        <h1 className="font-semibold text-2xl tracking-tight">{heading}</h1>
        <p className="text-muted-foreground">{description}</p>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-5">
        {showMetrics ? (
          <div data-tour={ROW_TOUR_ANCHORS[STATS_ROW.tour]}>
            <DashboardRowContent
              autonomySeries={undefined}
              deltaLabel={GROWTH_LABEL[dateRange]}
              heatmap={undefined}
              modelSeries={undefined}
              row={STATS_ROW}
              sections={DASHBOARD_SECTIONS}
            />
          </div>
        ) : null}

        {showMetrics ? (
          <div className="mt-5" data-tour={DashboardTourAnchor.Impact}>
            <AiImpactCard sections={DASHBOARD_SECTIONS} />
          </div>
        ) : null}

        {showRecentSessions ? (
          <div
            data-tour={
              sessionsState === "unavailable"
                ? undefined
                : DashboardTourAnchor.Sessions
            }
          >
            <DashboardCard
              description="Latest synced agent runs"
              title="Recent Sessions"
            >
              {sessionsState === "loading" ? (
                <div className="py-8 text-center text-[var(--muted-foreground)] text-sm">
                  Loading sessions…
                </div>
              ) : null}
              {sessionsState === "unavailable" ? (
                <div className="py-8 text-center text-[var(--destructive)] text-sm">
                  Recent sessions are temporarily unavailable.
                </div>
              ) : null}
              {sessionsState === "populated" ? (
                <SyncedSessionsTable
                  emptyState={
                    <EmptyState
                      className="py-12"
                      description="No synced sessions have arrived yet."
                      icon={Clock3Icon}
                      title="No recent sessions"
                    />
                  }
                  getSessionHref={(item) => `#/sessions/${item.id}`}
                  items={SESSIONS.slice(0, sessionCount)}
                  visibleColumns={SESSIONS_GLANCEABLE_COLUMNS}
                />
              ) : null}
            </DashboardCard>
          </div>
        ) : null}

        {showModelUsage ? (
          <div data-tour={ROW_TOUR_ANCHORS[MODELS_ROW.tour]}>
            <DashboardRowContent
              autonomySeries={undefined}
              deltaLabel={GROWTH_LABEL[dateRange]}
              heatmap={undefined}
              modelSeries={MODEL_SPEND_SERIES}
              modelTokenSeries={MODEL_TOKEN_SERIES}
              row={MODELS_ROW}
              sections={DASHBOARD_SECTIONS}
            />
          </div>
        ) : null}
      </div>
    </div>
  </AppScreenShell>
);

function isAnchorRenderedInStory(anchor: DashboardTourAnchor): boolean {
  return globalThis.document.querySelector(`[data-tour="${anchor}"]`) !== null;
}

function DashboardWithGuidedTour(props: DashboardScreenProps) {
  const [active, setActive] = useState(false);
  useEffect(() => {
    setActive(true);
  }, []);
  return (
    <>
      <DashboardScreen {...props} />
      <Tour
        active={active}
        onClose={() => {
          setActive(false);
        }}
        resolveSteps={() =>
          resolveDashboardTourSteps({
            isAnchorPresent: isAnchorRenderedInStory,
          })
        }
      />
    </>
  );
}

const meta = {
  title: "Surfaces v1.0/Dashboard",
  component: DashboardScreen,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    activePath: {
      options: NAV_PATHS,
      control: { type: "select" },
      description: "Which sidebar destination renders as current.",
      table: { category: "Shell" },
    },
    sessionCount: {
      control: { type: "number", min: 0, max: SESSIONS.length, step: 1 },
      description:
        "Rows the table renders, up to the shared fixture's five mixed-sync-state sessions.",
      table: { category: "Content" },
    },
    heading: { control: "text", table: { category: "Content" } },
    description: { control: "text", table: { category: "Content" } },
    showMetrics: {
      control: "boolean",
      description: "The five KPI cards across the top.",
      table: { category: "Composition" },
    },
    showRecentSessions: {
      control: "boolean",
      description: "The Recent sessions table.",
      table: { category: "Composition" },
    },
    showModelUsage: {
      control: "boolean",
      description: "The Model usage breakdown.",
      table: { category: "Composition" },
    },
    dateRange: {
      options: ["7d", "30d", "90d", "all"],
      control: { type: "radio" },
      description:
        "The window the figures cover. It also sets the delta caption: WoW, MoM, QoQ, or all time.",
      table: { category: "Content" },
    },
    sessionsState: {
      options: SESSIONS_STATES,
      control: { type: "radio" },
      description:
        "The three readings the Recent Sessions card can be in: rows, pending, or could not load.",
      table: { category: "State" },
    },
  },
  args: {
    dateRange: "7d",
    activePath: "/dashboard",
    description: DASHBOARD_COPY.description,
    heading: DASHBOARD_COPY.heading,
    sessionCount: SESSIONS.length,
    sessionsState: "populated",
    showMetrics: true,
    showModelUsage: true,
    showRecentSessions: true,
  },
  parameters: {
    layout: "fullscreen",
    docs: { story: { inline: false, iframeHeight: 900 } },
  },
} satisfies Meta<typeof DashboardScreen>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const NoSessions: Story = {
  name: "No sessions",
  args: { sessionCount: 0 },
};

export const RecentSessionsUnavailable: Story = {
  name: "Recent sessions unavailable",
  args: { sessionsState: "unavailable" },
};

export const MetricsOnly: Story = {
  name: "Metrics only",
  args: { showModelUsage: false, showRecentSessions: false },
};

export const GuidedTourOpening: Story = {
  name: "Guided tour (opening step)",
  render: (args) => <DashboardWithGuidedTour {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("dialog", {
        name: "Start with the headline metrics",
      })
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: TOUR_NEXT_BUTTON_NAME })
    ).toBeInTheDocument();
  },
};

export const GuidedTourMidRun: Story = {
  name: "Guided tour (mid-run)",
  render: (args) => <DashboardWithGuidedTour {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole("dialog", {
      name: "Start with the headline metrics",
    });
    await userEvent.click(
      canvas.getByRole("button", { name: TOUR_NEXT_BUTTON_NAME })
    );
    await userEvent.click(
      canvas.getByRole("button", { name: TOUR_NEXT_BUTTON_NAME })
    );
    await expect(
      await canvas.findByRole("dialog", {
        name: "Open any session for the full story",
      })
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Back" })
    ).toBeInTheDocument();
    await expect(
      canvas.getByRole("button", { name: TOUR_NEXT_BUTTON_NAME })
    ).toBeInTheDocument();
  },
};
