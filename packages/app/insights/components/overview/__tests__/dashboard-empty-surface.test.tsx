import { BranchKpiState } from "@repo/api/src/types/branch";
import { MERGED_LOC_LABEL } from "@repo/api/src/types/insights-loc-terminology-flag";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import { GITHUB_CONNECT_COPY } from "@repo/app/github/lib/github-connect-copy";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { getTile, type TileDescriptor } from "../../../lib/tile-catalog";
import { DashboardEmptySurface } from "../dashboard-empty-surface";

const CATALOG_KLOC_LABEL = catalogTitle("kpi:kloc");
const CATALOG_PR_SIZE_LABEL = "Median PR size";
const CATALOG_MERGED_LABEL = "Merged PRs";
const MERGED_EMPTY_CAPTION = "No merged PRs yet";
const UNAVAILABLE_MESSAGE =
  "This GitHub metric is unavailable for the selected scope.";
const CONNECT_CTA =
  GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].cardCtaLabel ??
  GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].ctaLabel;
const GITHUB_TRUTH_TILE_IDS = new Set<string>([
  "kpi:merged",
  "kpi:kloc",
  "kpi:pr-size",
]);

function allAvailable() {
  return { state: BranchKpiState.Available };
}

function gateGitHubTruth(tile: TileDescriptor) {
  return {
    state: GITHUB_TRUTH_TILE_IDS.has(tile.id)
      ? BranchKpiState.Gated
      : BranchKpiState.Available,
  };
}

function unavailableGitHubTruth(tile: TileDescriptor) {
  return {
    state: GITHUB_TRUTH_TILE_IDS.has(tile.id)
      ? BranchKpiState.Unavailable
      : BranchKpiState.Available,
  };
}

describe("DashboardEmptySurface tile labels", () => {
  it("resolves the vocabulary the populated row resolves", () => {
    render(<DashboardEmptySurface readsCloud={false} />);

    expect(screen.getByText(MERGED_LOC_LABEL)).toBeInTheDocument();
    expect(screen.queryByText(CATALOG_KLOC_LABEL)).toBeNull();
  });

  it("wears the resolved title for every headline tile", () => {
    render(<DashboardEmptySurface readsCloud={false} />);

    expect(screen.getByText(MERGED_LOC_LABEL)).toBeInTheDocument();
    expect(screen.getByText(CATALOG_PR_SIZE_LABEL)).toBeInTheDocument();
    expect(screen.getByText(CATALOG_MERGED_LABEL)).toBeInTheDocument();
  });
});

describe("DashboardEmptySurface tile availability", () => {
  function availableMergedCaptionCount(): number {
    const view = render(
      <DashboardEmptySurface
        getTileAvailability={allAvailable}
        readsCloud={false}
      />
    );
    const count = screen.queryAllByText(MERGED_EMPTY_CAPTION).length;
    view.unmount();
    return count;
  }

  it("offers the connect ask instead of a completed-zero caption on a gated GitHub-truth tile", () => {
    const baseline = availableMergedCaptionCount();
    expect(baseline).toBeGreaterThan(0);

    render(
      <DashboardEmptySurface
        getTileAvailability={gateGitHubTruth}
        githubConnect={{
          action: GitHubConnectAction.Connect,
          onConnect: () => undefined,
        }}
        readsCloud={false}
      />
    );

    expect(screen.getAllByText(CONNECT_CTA).length).toBeGreaterThan(0);
    expect(screen.queryAllByText(MERGED_EMPTY_CAPTION)).toHaveLength(
      baseline - 1
    );
    expect(screen.getByText(MERGED_LOC_LABEL)).toBeInTheDocument();
    expect(screen.getByText(CATALOG_MERGED_LABEL)).toBeInTheDocument();
  });

  it("states the scope message on an unavailable GitHub-truth tile", () => {
    const baseline = availableMergedCaptionCount();

    render(
      <DashboardEmptySurface
        getTileAvailability={unavailableGitHubTruth}
        readsCloud={false}
      />
    );

    expect(screen.getAllByText(UNAVAILABLE_MESSAGE).length).toBeGreaterThan(0);
    expect(screen.queryAllByText(MERGED_EMPTY_CAPTION)).toHaveLength(
      baseline - 1
    );
  });
});

describe("DashboardEmptySurface Recent Sessions copy", () => {
  it("names every analyzed source on a local empty dashboard (ISS-11346)", () => {
    render(<DashboardEmptySurface readsCloud={false} />);

    expect(
      screen.getByText(
        "Start using Claude Code, Codex, Cursor, Copilot, or OpenCode on this Mac and your sessions will appear here automatically — computed locally, nothing uploaded."
      )
    ).toBeInTheDocument();
  });
});

function catalogTitle(tileId: string): string {
  const title = getTile(tileId)?.title;
  if (!title) {
    throw new Error(`tile catalog has no title for ${tileId}`);
  }
  return title;
}
