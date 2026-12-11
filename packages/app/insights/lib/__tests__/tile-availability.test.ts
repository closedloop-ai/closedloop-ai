import { BranchKpiState } from "@repo/api/src/types/branch";
import {
  GitHubInstallationStatus,
  type GitHubIntegrationStatus,
} from "@repo/api/src/types/github";
import {
  InsightsScope,
  InsightsSection,
  InsightsTileAvailabilityState,
} from "@repo/api/src/types/insights";
import { describe, expect, it } from "vitest";
import {
  InsightsGitHubConnectionState,
  InsightsTileSourceKind,
  isGitHubTruthInsightsTile,
  resolveInsightsGitHubConnectionState,
  resolveInsightsTileAvailability,
  resolveMissingSourceTileAvailability,
} from "../tile-availability";
import {
  INSIGHTS_PR_BY_REPO_CHART_TILE_ID,
  INSIGHTS_PR_BY_REPO_DONUT_TILE_ID,
} from "../tile-catalog";

const githubTruthLaunchTiles = [
  ["kpi:merged", InsightsSection.Delivery],
  ["kpi:ttm", InsightsSection.Delivery],
  ["kpi:merge-rate", InsightsSection.Delivery],
  ["kpi:kloc", InsightsSection.Delivery],
  ["kpi:pr-size", InsightsSection.Delivery],
  ["chart:branchesWithoutPr", InsightsSection.Delivery],
  ["chart:branchesWithoutPr:donut", InsightsSection.Delivery],
  ["chart:checkStatus", InsightsSection.Delivery],
  ["chart:checkStatus:bar", InsightsSection.Delivery],
  [INSIGHTS_PR_BY_REPO_CHART_TILE_ID, InsightsSection.Delivery],
  [INSIGHTS_PR_BY_REPO_DONUT_TILE_ID, InsightsSection.Delivery],
  ["kpi:backlog", InsightsSection.Utilization],
  ["chart:reviewQueue", InsightsSection.Utilization],
  ["chart:reviewQueue:donut", InsightsSection.Utilization],
  ["chart:reviewerLoad", InsightsSection.Utilization],
] as const;

const nonLaunchTiles = [
  ["kpi:active-prs", InsightsSection.Delivery],
  ["chart:prTrend", InsightsSection.Delivery],
  ["kpi:sessions", InsightsSection.Utilization],
  ["chart:eventActivity", InsightsSection.Utilization],
  ["kpi:tokens", InsightsSection.Agents],
] as const;

describe("resolveInsightsGitHubConnectionState", () => {
  it("reports either source as connected", () => {
    expect(
      resolveInsightsGitHubConnectionState({
        connected: false,
        githubDataConnection: {
          connected: true,
          sources: [],
          oauthRequiredReasons: [],
        },
      })
    ).toBe(InsightsGitHubConnectionState.Connected);
  });

  it("reports a status with neither source as disconnected", () => {
    expect(resolveInsightsGitHubConnectionState({ connected: false })).toBe(
      InsightsGitHubConnectionState.Disconnected
    );
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
  ] as const)(
    "reports a %s status as unknown, never disconnected",
    (_label, status) => {
      expect(resolveInsightsGitHubConnectionState(status)).toBe(
        InsightsGitHubConnectionState.Unknown
      );
    }
  );

  it.each([
    ["null", null],
    ["undefined", undefined],
  ] as const)(
    "reports a %s status as DISCONNECTED when the surface is signed out (ISS-7866)",
    (_label, status) => {
      expect(resolveInsightsGitHubConnectionState(status, false)).toBe(
        InsightsGitHubConnectionState.Disconnected
      );
    }
  );

  it("defaults to authenticated so the web callers read unchanged", () => {
    expect(resolveInsightsGitHubConnectionState(legacyConnectedStatus())).toBe(
      InsightsGitHubConnectionState.Connected
    );
  });
});

function legacyConnectedStatus(): GitHubIntegrationStatus {
  return {
    connected: true,
    installation: {
      id: "install-1",
      installationId: "1",
      accountLogin: "acme",
      accountType: "Organization",
      status: GitHubInstallationStatus.Active,
      repositorySelection: "all",
      repositoryCount: 1,
      claimedAt: null,
      createdAt: "2026-01-01T00:00:00.000Z",
    },
  };
}

describe("resolveInsightsTileAvailability", () => {
  it.each(githubTruthLaunchTiles)(
    "treats %s as a GitHub-truth launch tile",
    (tileId, section) => {
      expect(isGitHubTruthInsightsTile(tileId, section)).toBe(true);
    }
  );

  it.each(nonLaunchTiles)(
    "does not treat %s as a launch tile",
    (tileId, section) => {
      expect(isGitHubTruthInsightsTile(tileId, section)).toBe(false);
    }
  );

  it("gates GitHub-truth launch tiles while GitHub is disconnected", () => {
    expect(
      resolveInsightsTileAvailability({
        tileId: "kpi:merged",
        section: InsightsSection.Delivery,
        scope: InsightsScope.Org,
        connectionState: InsightsGitHubConnectionState.Disconnected,
      })
    ).toEqual({ state: BranchKpiState.Gated });
  });

  it("marks GitHub-truth launch tiles available when connected payload proves the tile", () => {
    expect(
      resolveInsightsTileAvailability({
        tileId: "kpi:merge-rate",
        section: InsightsSection.Delivery,
        scope: InsightsScope.Org,
        connectionState: InsightsGitHubConnectionState.Connected,
        payloadAvailability: {
          "kpi:merge-rate": InsightsTileAvailabilityState.Available,
        },
      })
    ).toEqual({ state: BranchKpiState.Available });
  });

  it("fails closed when connected payload omits GitHub-truth availability proof", () => {
    expect(
      resolveInsightsTileAvailability({
        tileId: "kpi:merge-rate",
        section: InsightsSection.Delivery,
        scope: InsightsScope.Org,
        connectionState: InsightsGitHubConnectionState.Connected,
      })
    ).toEqual({ state: BranchKpiState.Unavailable });
  });

  it("gates desktop local personal GitHub-truth tiles while GitHub is disconnected", () => {
    expect(
      resolveInsightsTileAvailability({
        tileId: "kpi:merged",
        section: InsightsSection.Delivery,
        scope: InsightsScope.Me,
        connectionState: InsightsGitHubConnectionState.Disconnected,
        sourceKind: InsightsTileSourceKind.Local,
      })
    ).toEqual({ state: BranchKpiState.Gated });
  });

  it("gates a LOCAL GitHub-truth tile on an unknown status, but not a cloud one", () => {
    expect(
      resolveInsightsTileAvailability({
        tileId: "kpi:merged",
        section: InsightsSection.Delivery,
        scope: InsightsScope.Me,
        connectionState: InsightsGitHubConnectionState.Unknown,
        sourceKind: InsightsTileSourceKind.Local,
      })
    ).toEqual({ state: BranchKpiState.Gated });
    expect(
      resolveInsightsTileAvailability({
        tileId: "kpi:merged",
        section: InsightsSection.Delivery,
        scope: InsightsScope.Org,
        connectionState: InsightsGitHubConnectionState.Unknown,
        sourceKind: InsightsTileSourceKind.Cloud,
      })
    ).toEqual({ state: BranchKpiState.Unavailable });
  });

  it("keeps the merged-PR LOC pair out of the Local+Connected fast path (ISS-7866)", () => {
    for (const tileId of ["kpi:kloc", "kpi:pr-size"]) {
      expect(
        resolveInsightsTileAvailability({
          tileId,
          section: InsightsSection.Delivery,
          scope: InsightsScope.Me,
          connectionState: InsightsGitHubConnectionState.Connected,
          sourceKind: InsightsTileSourceKind.Local,
        })
      ).toEqual({ state: BranchKpiState.Unavailable });
    }
  });

  it("keeps desktop local personal GitHub-truth tiles available once GitHub is connected", () => {
    expect(
      resolveInsightsTileAvailability({
        tileId: "kpi:merged",
        section: InsightsSection.Delivery,
        scope: InsightsScope.Me,
        connectionState: InsightsGitHubConnectionState.Connected,
        sourceKind: InsightsTileSourceKind.Local,
      })
    ).toEqual({ state: BranchKpiState.Available });
  });

  it("trusts the cloud payload for me-scope GitHub-truth tiles regardless of the local connection (FEA-3721)", () => {
    for (const connectionState of [
      InsightsGitHubConnectionState.Connected,
      InsightsGitHubConnectionState.Disconnected,
      InsightsGitHubConnectionState.Unknown,
    ]) {
      expect(
        resolveInsightsTileAvailability({
          tileId: "kpi:merged",
          section: InsightsSection.Delivery,
          scope: InsightsScope.Me,
          connectionState,
          sourceKind: InsightsTileSourceKind.Cloud,
          payloadAvailability: {
            "kpi:merged": InsightsTileAvailabilityState.Available,
          },
        })
      ).toEqual({ state: BranchKpiState.Available });
    }
  });

  it("keeps org-only metrics unavailable outside org scope", () => {
    expect(
      resolveInsightsTileAvailability({
        tileId: "chart:checkStatus",
        section: InsightsSection.Delivery,
        scope: InsightsScope.Me,
        connectionState: InsightsGitHubConnectionState.Connected,
      })
    ).toEqual({ state: BranchKpiState.Unavailable });
  });

  it("does not promote org-only metrics from desktop local personal data", () => {
    expect(
      resolveInsightsTileAvailability({
        tileId: "chart:checkStatus",
        section: InsightsSection.Delivery,
        scope: InsightsScope.Me,
        connectionState: InsightsGitHubConnectionState.Disconnected,
        sourceKind: InsightsTileSourceKind.Local,
      })
    ).toEqual({ state: BranchKpiState.Unavailable });
  });

  it.each([
    InsightsGitHubConnectionState.Disconnected,
    InsightsGitHubConnectionState.Unknown,
  ])(
    "gates the repo chart for a LOCAL source on a %s connection (ISS-12638)",
    (connectionState) => {
      expect(
        resolveInsightsTileAvailability({
          tileId: INSIGHTS_PR_BY_REPO_CHART_TILE_ID,
          section: InsightsSection.Delivery,
          scope: InsightsScope.Me,
          connectionState,
          sourceKind: InsightsTileSourceKind.Local,
        })
      ).toEqual({ state: BranchKpiState.Gated });
    }
  );

  it("does not promote the repo chart for a connected LOCAL source (ISS-12638)", () => {
    expect(
      resolveInsightsTileAvailability({
        tileId: INSIGHTS_PR_BY_REPO_CHART_TILE_ID,
        section: InsightsSection.Delivery,
        scope: InsightsScope.Me,
        connectionState: InsightsGitHubConnectionState.Connected,
        payloadAvailability: {
          [INSIGHTS_PR_BY_REPO_CHART_TILE_ID]:
            InsightsTileAvailabilityState.Unavailable,
        },
        sourceKind: InsightsTileSourceKind.Local,
      })
    ).toEqual({ state: BranchKpiState.Unavailable });
  });

  it.each([
    INSIGHTS_PR_BY_REPO_CHART_TILE_ID,
    INSIGHTS_PR_BY_REPO_DONUT_TILE_ID,
  ])("gates %s for a disconnected CLOUD org read (ISS-12638)", (tileId) => {
    expect(
      resolveInsightsTileAvailability({
        tileId,
        section: InsightsSection.Delivery,
        scope: InsightsScope.Org,
        connectionState: InsightsGitHubConnectionState.Disconnected,
        sourceKind: InsightsTileSourceKind.Cloud,
      })
    ).toEqual({ state: BranchKpiState.Gated });
  });

  it("still draws the repo chart for a connected CLOUD org read (ISS-12638)", () => {
    expect(
      resolveInsightsTileAvailability({
        tileId: INSIGHTS_PR_BY_REPO_CHART_TILE_ID,
        section: InsightsSection.Delivery,
        scope: InsightsScope.Org,
        connectionState: InsightsGitHubConnectionState.Connected,
        payloadAvailability: {
          [INSIGHTS_PR_BY_REPO_CHART_TILE_ID]:
            InsightsTileAvailabilityState.Available,
        },
        sourceKind: InsightsTileSourceKind.Cloud,
      })
    ).toEqual({ state: BranchKpiState.Available });
  });

  it("keeps the CLOUD me-scope read on the response's own payload (ISS-12638)", () => {
    expect(
      resolveInsightsTileAvailability({
        tileId: INSIGHTS_PR_BY_REPO_CHART_TILE_ID,
        section: InsightsSection.Delivery,
        scope: InsightsScope.Me,
        connectionState: InsightsGitHubConnectionState.Disconnected,
        payloadAvailability: {
          [INSIGHTS_PR_BY_REPO_CHART_TILE_ID]:
            InsightsTileAvailabilityState.Available,
        },
        sourceKind: InsightsTileSourceKind.Cloud,
      })
    ).toEqual({ state: BranchKpiState.Available });
  });

  it("does not gate non-launch tiles while GitHub is disconnected", () => {
    expect(
      resolveInsightsTileAvailability({
        tileId: "kpi:active-prs",
        section: InsightsSection.Delivery,
        scope: InsightsScope.Org,
        connectionState: InsightsGitHubConnectionState.Disconnected,
      })
    ).toEqual({ state: BranchKpiState.Available });
  });

  it("fails closed for old data sources that omit availability support", () => {
    expect(
      resolveMissingSourceTileAvailability({
        tileId: "kpi:merged",
        section: InsightsSection.Delivery,
      })
    ).toEqual({ state: BranchKpiState.Unavailable });
  });
});

describe("a cloud payload's explicit Unavailable, outside the GitHub-truth set", () => {
  const prTrend = {
    tileId: "chart:prTrend",
    section: InsightsSection.Delivery,
    scope: InsightsScope.Org,
    connectionState: InsightsGitHubConnectionState.Connected,
  };

  it("is believed when the cloud payload names the tile unavailable", () => {
    expect(
      resolveInsightsTileAvailability({
        ...prTrend,
        payloadAvailability: {
          "chart:prTrend": InsightsTileAvailabilityState.Unavailable,
        },
        sourceKind: InsightsTileSourceKind.Cloud,
      })
    ).toEqual({ state: BranchKpiState.Unavailable });
  });

  it("leaves the same tile available when the payload does not name it", () => {
    expect(
      resolveInsightsTileAvailability({
        ...prTrend,
        payloadAvailability: {
          "kpi:merged": InsightsTileAvailabilityState.Unavailable,
        },
        sourceKind: InsightsTileSourceKind.Cloud,
      })
    ).toEqual({ state: BranchKpiState.Available });
  });

  it("leaves the same tile available with no payload at all", () => {
    expect(resolveInsightsTileAvailability(prTrend)).toEqual({
      state: BranchKpiState.Available,
    });
  });

  it("is believed for a LOCAL source too, which authors its own map", () => {
    expect(
      resolveInsightsTileAvailability({
        ...prTrend,
        tileId: "chart:prByRepo",
        payloadAvailability: {
          "chart:prByRepo": InsightsTileAvailabilityState.Unavailable,
        },
        sourceKind: InsightsTileSourceKind.Local,
      })
    ).toEqual({ state: BranchKpiState.Unavailable });
  });

  it("leaves a LOCAL tile available when the local map does not name it", () => {
    expect(
      resolveInsightsTileAvailability({
        ...prTrend,
        payloadAvailability: {
          "chart:prByRepo": InsightsTileAvailabilityState.Unavailable,
        },
        sourceKind: InsightsTileSourceKind.Local,
      })
    ).toEqual({ state: BranchKpiState.Available });
  });
});
