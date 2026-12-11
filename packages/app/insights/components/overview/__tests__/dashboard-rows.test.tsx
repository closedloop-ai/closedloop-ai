import { BranchKpiState } from "@repo/api/src/types/branch";
import type { KpiStat } from "@repo/api/src/types/insights";
import { InsightsSection, KpiFormat } from "@repo/api/src/types/insights";
import { TOTAL_ESTIMATED_COST_COPY } from "@repo/api/src/types/total-estimated-cost-copy";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import { GITHUB_CONNECT_COPY } from "@repo/app/github/lib/github-connect-copy";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  getMetricValueRow,
  tabTo,
} from "../../__tests__/metric-card-test-utils";
import type { InsightsSectionData } from "../../tile-content";
import { DashboardRowContent } from "../dashboard-rows";
import { DASHBOARD_ROWS } from "../dashboard-tiles";

const SESSIONS_FILTERED_COPY_PATTERN = /filtered sessions/i;
const SESSIONS_CAPTION_GLOSS_PATTERN = /caption beneath/i;
const SESSIONS_COPY_FORBIDDEN_ON_DASHBOARD = [
  SESSIONS_FILTERED_COPY_PATTERN,
  SESSIONS_CAPTION_GLOSS_PATTERN,
];
const emptySeries = { series: [], points: [] };
const statsRow = DASHBOARD_ROWS.find((row) => row.tour === "stats");
const prsRow = DASHBOARD_ROWS.find((row) => row.tour === "prs");
const distributionRow = DASHBOARD_ROWS.find(
  (row) => row.tour === "distribution"
);
const medianPrSizeValuePattern = /^128\s*lines$/;
const PR_SIZE_UNIT_LABEL = "lines";
const locMergedValuePattern = /^4[,.]?200$/;
const _dollarSignPattern = /\$/;

describe("DashboardRowContent", () => {
  it("uses the catalog's titles in the stats row, not the source's labels (ISS-12638)", () => {
    renderStatsRow();

    expect(screen.getByText("Merged PRs")).toBeInTheDocument();
    expect(screen.queryByText("Captured PRs")).not.toBeInTheDocument();
  });

  it("renders KPI unit labels in their scoped value rows", () => {
    renderStatsRow();

    expect(getMetricValueRow("Median PR size")).toHaveTextContent(
      medianPrSizeValuePattern
    );
    expect(
      within(getMetricValueRow("Median PR size")).getByText(PR_SIZE_UNIT_LABEL)
    ).toBeInTheDocument();
    expect(getMetricValueRow("Merged LOC")).toHaveTextContent(
      locMergedValuePattern
    );
    expect(
      within(getMetricValueRow("Merged LOC")).queryByText("KLOC")
    ).not.toBeInTheDocument();
  });

  it("moves KPI descriptions behind accessible info controls", async () => {
    const user = userEvent.setup();
    renderStatsRow();

    expect(
      screen.queryByText("PRs found in local sessions")
    ).not.toBeInTheDocument();

    const trigger = screen.getByRole("button", { name: "About Merged PRs" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    await user.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const contentId = trigger.getAttribute("aria-controls");
    const dialog = await screen.findByRole("dialog", {
      name: "About Merged PRs",
    });
    expect(contentId).toBeTruthy();
    expect(dialog).toHaveAttribute("id", contentId);
    expect(dialog).toHaveTextContent("PRs found in local sessions");

    await user.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("dialog", { name: "About Merged PRs" })
    ).not.toBeInTheDocument();

    await user.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(
      await screen.findByRole("dialog", { name: "About Merged PRs" })
    ).toHaveTextContent("PRs found in local sessions");

    await user.keyboard("{Escape}");

    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("dialog", { name: "About Merged PRs" })
    ).not.toBeInTheDocument();
  });

  it("opens KPI descriptions on hover and closes them on outside interaction", async () => {
    const user = userEvent.setup();
    renderStatsRow();

    const trigger = screen.getByRole("button", {
      name: "About Median PR size",
    });

    await user.hover(trigger);

    expect(
      await screen.findByRole("dialog", { name: "About Median PR size" })
    ).toHaveTextContent("Median changed lines per merged PR");

    await user.unhover(trigger);

    expect(
      screen.queryByRole("dialog", { name: "About Median PR size" })
    ).not.toBeInTheDocument();

    await user.click(trigger);
    expect(
      await screen.findByRole("dialog", { name: "About Median PR size" })
    ).toBeInTheDocument();

    await user.unhover(trigger);

    expect(
      await screen.findByRole("dialog", { name: "About Median PR size" })
    ).toBeInTheDocument();

    await user.click(document.body);

    expect(
      screen.queryByRole("dialog", { name: "About Median PR size" })
    ).not.toBeInTheDocument();
  });

  it("keeps focus-opened KPI descriptions available through pointer movement", async () => {
    const user = userEvent.setup();
    renderStatsRow();

    const trigger = screen.getByRole("button", {
      name: `About ${TOTAL_ESTIMATED_COST_COPY.label}`,
    });

    await tabTo(user, trigger);

    expect(trigger).toHaveFocus();
    expect(
      await screen.findByRole("dialog", {
        name: `About ${TOTAL_ESTIMATED_COST_COPY.label}`,
      })
    ).toHaveTextContent(TOTAL_ESTIMATED_COST_COPY.info.what);

    await user.hover(trigger);
    await user.unhover(trigger);

    expect(
      await screen.findByRole("dialog", {
        name: `About ${TOTAL_ESTIMATED_COST_COPY.label}`,
      })
    ).toBeInTheDocument();

    await user.tab();

    expect(
      screen.queryByRole("dialog", {
        name: `About ${TOTAL_ESTIMATED_COST_COPY.label}`,
      })
    ).not.toBeInTheDocument();
  });

  it("opens KPI descriptions from a touch pointer", async () => {
    renderStatsRow();

    const trigger = screen.getByRole("button", { name: "About Merged LOC" });

    fireEvent.pointerDown(trigger, { pointerType: "touch" });
    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(
      await screen.findByRole("dialog", { name: "About Merged LOC" })
    ).toHaveTextContent("Lines merged");
  });

  it("states the canonical dollar copy when the backend sends a blank `sub`", async () => {
    const dialog = await openDashboardCostInfoDialog((kpis) =>
      kpis.map((kpi) => (kpi.key === "cost" ? { ...kpi, sub: "" } : kpi))
    );

    expect(dialog).toHaveTextContent(TOTAL_ESTIMATED_COST_COPY.info.what);
    for (const sessionsCopy of SESSIONS_COPY_FORBIDDEN_ON_DASHBOARD) {
      expect(dialog).not.toHaveTextContent(sessionsCopy);
    }
  });

  it("renders availability overrides for gated stats-row tiles", () => {
    renderStatsRow({
      getTileAvailability: (tile) => ({
        state:
          tile.id === "kpi:merged"
            ? BranchKpiState.Gated
            : BranchKpiState.Available,
      }),
    });

    expect(
      screen.getByRole("button", {
        name:
          GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].cardCtaLabel ??
          GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].ctaLabel,
      })
    ).toBeInTheDocument();
  });

  it("uses the narrow-safe five-card grid for stats row KPI cards", () => {
    const { container } = renderStatsRow();
    const grid = container.querySelector(".grid");

    expect(grid).toHaveClass("grid-cols-1", "lg:grid-cols-3", "xl:grid-cols-5");
    expect(grid).not.toHaveClass("grid-cols-2");
    expect(grid?.querySelectorAll('[data-slot="card"]')).toHaveLength(4);
  });

  it("renders the PR throughput row as a single full-width chart", () => {
    if (!prsRow) {
      throw new Error("prs row fixture is missing");
    }

    const { container } = renderDashboardRow(prsRow);
    const grid = container.firstElementChild;

    expect(prsRow.tileIds).toEqual(["chart:prTrend"]);
    expect(grid).toHaveClass("grid", "gap-3");
    expect(grid).not.toHaveClass("lg:grid-cols-3");
    expect(grid).not.toHaveClass("lg:grid-cols-2");
    expect(grid?.children).toHaveLength(1);
    expect(grid?.firstElementChild).not.toHaveClass("lg:col-span-2");
  });

  it("renders the Cost KPI via the shared CostMetricCard: whole-dollar value + the canonical dollar copy", async () => {
    const user = userEvent.setup();
    renderStatsRow();

    const costCard = screen
      .getByText(TOTAL_ESTIMATED_COST_COPY.label)
      .closest('[data-slot="card"]');
    expect(costCard).toBeTruthy();
    expect(
      costCard!.querySelector('[data-slot="card-title"]')!.textContent
    ).toContain("$9,061");

    await user.click(
      screen.getByRole("button", {
        name: `About ${TOTAL_ESTIMATED_COST_COPY.label}`,
      })
    );
    expect(
      await screen.findByRole("dialog", {
        name: `About ${TOTAL_ESTIMATED_COST_COPY.label}`,
      })
    ).toHaveTextContent(TOTAL_ESTIMATED_COST_COPY.info.what);
  });

  it("renders model spend and PR repository breakdown as an even distribution row", () => {
    if (!distributionRow) {
      throw new Error("distribution row fixture is missing");
    }

    const { container } = renderDashboardRow(distributionRow);
    const grid = container.firstElementChild;

    expect(distributionRow.tileIds).toEqual([
      "chart:modelBreakdown",
      "chart:prByRepo",
    ]);
    expect(grid).toHaveClass("grid", "gap-3", "lg:grid-cols-2");
    expect(grid?.children).toHaveLength(2);
    expect(grid?.firstElementChild).not.toHaveClass("lg:col-span-2");
  });
});

function renderStatsRow({
  getTileAvailability,
  sections: renderSections = sections,
}: {
  getTileAvailability?: Parameters<
    typeof DashboardRowContent
  >[0]["getTileAvailability"];
  sections?: InsightsSectionData;
} = {}) {
  if (!statsRow) {
    throw new Error("stats row fixture is missing");
  }
  return render(
    <DashboardRowContent
      autonomySeries={undefined}
      getTileAvailability={getTileAvailability}
      githubConnect={{
        action: GitHubConnectAction.Connect,
        onConnect: vi.fn(),
      }}
      heatmap={undefined}
      modelSeries={undefined}
      row={statsRow}
      sections={renderSections}
    />
  );
}

async function openDashboardCostInfoDialog(
  mutateKpis: (kpis: KpiStat[]) => KpiStat[]
) {
  const user = userEvent.setup();
  const delivery = sections[InsightsSection.Delivery];
  if (!delivery) {
    throw new Error("delivery section fixture is missing");
  }

  renderStatsRow({
    sections: {
      ...sections,
      [InsightsSection.Delivery]: {
        ...delivery,
        kpis: mutateKpis(delivery.kpis),
      },
    },
  });

  const trigger = screen.getByRole("button", {
    name: `About ${TOTAL_ESTIMATED_COST_COPY.label}`,
  });
  await user.click(trigger);
  return await screen.findByRole("dialog", {
    name: `About ${TOTAL_ESTIMATED_COST_COPY.label}`,
  });
}

function renderDashboardRow(row: NonNullable<typeof statsRow>) {
  return render(
    <FeatureFlagAdapterProvider adapter={createStaticFeatureFlagAdapter()}>
      <DashboardRowContent
        autonomySeries={undefined}
        getTileAvailability={undefined}
        heatmap={undefined}
        modelSeries={undefined}
        row={row}
        sections={sections}
      />
    </FeatureFlagAdapterProvider>
  );
}

const sections: InsightsSectionData = {
  [InsightsSection.Delivery]: {
    kpis: [
      {
        key: "cost",
        label: "Cost",
        value: 9061,
        format: KpiFormat.Currency,
        sub: "estimated cost in range, including subscription-covered usage",
        deltaPct: null,
      },
      {
        key: "merged",
        label: "Captured PRs",
        value: 12,
        format: KpiFormat.Number,
        sub: "PRs found in local sessions",
        deltaPct: null,
      },
      {
        key: "pr-size",
        label: "Median PR size",
        value: 128,
        format: KpiFormat.Number,
        sub: "Median changed lines per merged PR",
        deltaPct: null,
      },
      {
        key: "loc",
        label: "Merged LOC",
        value: 4200,
        format: KpiFormat.Number,
        sub: "Lines merged",
        deltaPct: null,
      },
    ],
    charts: {
      prTrend: emptySeries,
      prByRepo: [],
      meanTimeToMerge: [],
      prByState: [],
      branchLifespan: [],
      branchesWithoutPr: [],
    },
  },
  [InsightsSection.Utilization]: {
    kpis: [],
    charts: {
      eventActivity: emptySeries,
      reviewQueue: [],
    },
  },
  [InsightsSection.Agents]: {
    kpis: [],
    charts: {
      modelUsageOverTime: emptySeries,
      modelBreakdown: [],
    },
  },
};

const frustrationRow = DASHBOARD_ROWS.find((row) => row.tour === "frustration");
const sampleFrustrationSeries = {
  series: [{ key: "frustration", label: "Frustration" }],
  points: [
    { date: "2026-06-08", values: { frustration: 100 } },
    { date: "2026-06-09", values: { frustration: 25 } },
  ],
};

function renderFrustrationRow(props: {
  frustrationSeries?: typeof sampleFrustrationSeries;
}) {
  if (!frustrationRow) {
    throw new Error("frustration row fixture is missing");
  }
  return render(
    <FeatureFlagAdapterProvider adapter={createStaticFeatureFlagAdapter()}>
      <DashboardRowContent
        autonomySeries={undefined}
        frustrationSeries={props.frustrationSeries}
        heatmap={undefined}
        modelSeries={undefined}
        row={frustrationRow}
        sections={sections}
      />
    </FeatureFlagAdapterProvider>
  );
}

describe("DashboardRowContent — frustration row (FEA-4022)", () => {
  it("is a registered dashboard row", () => {
    expect(frustrationRow).toBeDefined();
  });

  it("renders the Frustration Over Time card when the series is present", () => {
    renderFrustrationRow({ frustrationSeries: sampleFrustrationSeries });

    expect(screen.getByText("Frustration Over Time")).toBeInTheDocument();
  });

  it("still renders the titled card (with a loading skeleton) when the series is absent", () => {
    const { container } = renderFrustrationRow({
      frustrationSeries: undefined,
    });

    expect(screen.getByText("Frustration Over Time")).toBeInTheDocument();
    expect(container.querySelector('[data-slot="skeleton"]')).toBeTruthy();
  });

  it("does not render a skeleton when the frustration series is present", () => {
    const { container } = renderFrustrationRow({
      frustrationSeries: sampleFrustrationSeries,
    });

    expect(screen.getByText("Frustration Over Time")).toBeInTheDocument();
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();
  });
});
