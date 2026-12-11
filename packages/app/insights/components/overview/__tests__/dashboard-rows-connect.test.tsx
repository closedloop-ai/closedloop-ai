import { BranchKpiState } from "@repo/api/src/types/branch";
import { InsightsSection } from "@repo/api/src/types/insights";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { resolveTileVocabulary } from "../../../lib/tile-catalog";
import type { InsightsSectionData } from "../../tile-content";
import { DashboardRowContent } from "../dashboard-rows";
import { DASHBOARD_ROWS, resolveRowTiles } from "../dashboard-tiles";

const CONNECT_GITHUB_RE = /connect (?:to )?github/i;

const STATS_ROW = DASHBOARD_ROWS.find((row) => row.tour === "stats");
if (!STATS_ROW) {
  throw new Error("Expected a stats row in the dashboard catalog");
}

const EMPTY_SECTIONS: InsightsSectionData = {
  [InsightsSection.Delivery]: undefined,
  [InsightsSection.Utilization]: undefined,
  [InsightsSection.Agents]: undefined,
};

function renderStatsRow(githubConnect: GitHubConnectTarget) {
  const memory = createMemoryNavigation({ initialPath: "/dashboard" });
  const result = render(
    <DashboardRowContent
      autonomySeries={undefined}
      getTileAvailability={() => ({ state: BranchKpiState.Gated })}
      githubConnect={githubConnect}
      heatmap={undefined}
      modelSeries={undefined}
      row={STATS_ROW as (typeof DASHBOARD_ROWS)[number]}
      sections={EMPTY_SECTIONS}
    />,
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <NavigationProvider adapter={memory.adapter}>
          {children}
        </NavigationProvider>
      ),
    }
  );
  return { ...result, memory };
}

describe("DashboardRowContent gated Connect GitHub CTA (FEA-3280)", () => {
  it("fires the connect handler — not an in-app link navigation — on a desktop-style card", () => {
    const onConnectGitHub = vi.fn();
    const { memory } = renderStatsRow({
      action: GitHubConnectAction.Connect,
      onConnect: onConnectGitHub,
    });

    const controls = screen.getAllByRole("button", { name: CONNECT_GITHUB_RE });
    expect(controls.length).toBeGreaterThan(0);
    expect(
      screen.queryByRole("link", { name: CONNECT_GITHUB_RE })
    ).not.toBeInTheDocument();

    fireEvent.click(controls[0]);

    expect(onConnectGitHub).toHaveBeenCalledTimes(1);
    expect(memory.getHistory()).toEqual(["/dashboard"]);
  });

  it("names the metric each connect ask belongs to (ISS-7866)", () => {
    renderStatsRow({
      action: GitHubConnectAction.Connect,
      onConnect: () => {},
    });

    for (const tile of resolveRowTiles(
      STATS_ROW as (typeof DASHBOARD_ROWS)[number]
    )) {
      expect(
        screen.getByText(resolveTileVocabulary(tile).title)
      ).toBeInTheDocument();
    }
  });

  it("keeps the web link CTA (href-only, no handler) as a native navigation link", () => {
    renderStatsRow({
      action: GitHubConnectAction.Connect,
      href: "/api/integrations/github",
    });

    const links = screen.getAllByRole("link", { name: CONNECT_GITHUB_RE });
    expect(links.length).toBeGreaterThan(0);
    expect(links[0]).toHaveAttribute("href", "/api/integrations/github");
  });
});
