import {
  BranchKpiState,
  type BranchKpiState as BranchKpiStateValue,
} from "@repo/api/src/types/branch";
import type { GitHubIntegrationStatus } from "@repo/api/src/types/github";
import {
  InsightsScope,
  InsightsSection,
  type InsightsTileAvailabilityMap,
  InsightsTileAvailabilityState,
} from "@repo/api/src/types/insights";
import { resolveGitHubGateConnected } from "../../github/lib/github-connect-action";
import {
  INSIGHTS_KLOC_KPI_TILE_ID,
  INSIGHTS_PR_BY_REPO_CHART_TILE_ID,
  INSIGHTS_PR_BY_REPO_DONUT_TILE_ID,
  INSIGHTS_PR_SIZE_KPI_TILE_ID,
} from "./tile-catalog";

export const InsightsGitHubConnectionState = {
  Connected: "connected",
  Disconnected: "disconnected",
  Unknown: "unknown",
} as const;
export type InsightsGitHubConnectionState =
  (typeof InsightsGitHubConnectionState)[keyof typeof InsightsGitHubConnectionState];

export type InsightsTileAvailability = {
  state: BranchKpiStateValue;
};

export type ResolveInsightsTileAvailabilityInput = {
  tileId: string;
  section: InsightsSection;
  scope: InsightsScope;
  connectionState: InsightsGitHubConnectionState;
  payloadAvailability?: InsightsTileAvailabilityMap;
  sourceKind?: InsightsTileSourceKind;
};

export const InsightsTileSourceKind = {
  Cloud: "cloud",
  Local: "local",
} as const;
export type InsightsTileSourceKind =
  (typeof InsightsTileSourceKind)[keyof typeof InsightsTileSourceKind];

const GITHUB_TRUTH_TILE_IDS = new Set<string>([
  "kpi:merged",
  "kpi:ttm",
  "kpi:merge-rate",
  "kpi:kloc",
  "kpi:pr-size",
  "chart:branchesWithoutPr",
  "chart:branchesWithoutPr:donut",
  "chart:checkStatus",
  "chart:checkStatus:bar",
  "kpi:backlog",
  "chart:reviewQueue",
  "chart:reviewQueue:donut",
  "chart:reviewerLoad",
  INSIGHTS_PR_BY_REPO_CHART_TILE_ID,
  INSIGHTS_PR_BY_REPO_DONUT_TILE_ID,
]);

const CLOUD_ONLY_TILE_IDS = new Set<string>([
  INSIGHTS_KLOC_KPI_TILE_ID,
  INSIGHTS_PR_SIZE_KPI_TILE_ID,
  INSIGHTS_PR_BY_REPO_CHART_TILE_ID,
  INSIGHTS_PR_BY_REPO_DONUT_TILE_ID,
]);

const ORG_ONLY_TILE_IDS = new Set<string>([
  "chart:checkStatus",
  "chart:checkStatus:bar",
  "kpi:backlog",
  "chart:reviewQueue",
  "chart:reviewQueue:donut",
  "chart:reviewerLoad",
]);

export function resolveInsightsTileAvailability({
  tileId,
  section,
  scope,
  connectionState,
  payloadAvailability,
  sourceKind = InsightsTileSourceKind.Cloud,
}: ResolveInsightsTileAvailabilityInput): InsightsTileAvailability {
  const isGitHubTruth = isGitHubTruthInsightsTile(tileId, section);
  if (!isGitHubTruth) {
    return {
      state: isPayloadUnavailable(payloadAvailability, tileId)
        ? BranchKpiState.Unavailable
        : BranchKpiState.Available,
    };
  }
  if (ORG_ONLY_TILE_IDS.has(tileId) && scope !== InsightsScope.Org) {
    return { state: BranchKpiState.Unavailable };
  }
  if (
    sourceKind === InsightsTileSourceKind.Cloud &&
    scope === InsightsScope.Me
  ) {
    return { state: toBranchKpiState(payloadAvailability?.[tileId]) };
  }
  if (
    sourceKind === InsightsTileSourceKind.Local &&
    connectionState === InsightsGitHubConnectionState.Connected &&
    !CLOUD_ONLY_TILE_IDS.has(tileId)
  ) {
    return { state: BranchKpiState.Available };
  }
  if (
    sourceKind === InsightsTileSourceKind.Local &&
    connectionState === InsightsGitHubConnectionState.Unknown
  ) {
    return { state: BranchKpiState.Gated };
  }
  if (connectionState === InsightsGitHubConnectionState.Disconnected) {
    return { state: BranchKpiState.Gated };
  }
  if (connectionState !== InsightsGitHubConnectionState.Connected) {
    return { state: BranchKpiState.Unavailable };
  }
  return {
    state: toBranchKpiState(payloadAvailability?.[tileId]),
  };
}

export function resolveMissingSourceTileAvailability({
  tileId,
  section,
}: {
  tileId: string;
  section: InsightsSection;
}): InsightsTileAvailability {
  if (isGitHubTruthInsightsTile(tileId, section)) {
    return { state: BranchKpiState.Unavailable };
  }
  return { state: BranchKpiState.Available };
}

function toBranchKpiState(
  state: InsightsTileAvailabilityState | undefined
): BranchKpiStateValue {
  if (state === InsightsTileAvailabilityState.Available) {
    return BranchKpiState.Available;
  }
  if (state === InsightsTileAvailabilityState.Gated) {
    return BranchKpiState.Gated;
  }
  return BranchKpiState.Unavailable;
}

export function isGitHubTruthInsightsTile(
  tileId: string,
  section: InsightsSection
): boolean {
  if (
    section !== InsightsSection.Delivery &&
    section !== InsightsSection.Utilization
  ) {
    return false;
  }
  return GITHUB_TRUTH_TILE_IDS.has(tileId);
}

export function resolveInsightsGitHubConnectionState(
  status: GitHubIntegrationStatus | null | undefined,
  authenticated = true,
  authSettled = true
): InsightsGitHubConnectionState {
  const connected = resolveGitHubGateConnected({
    authSettled,
    authenticated,
    status,
  });
  if (connected === true) {
    return InsightsGitHubConnectionState.Connected;
  }
  if (connected === false) {
    return InsightsGitHubConnectionState.Disconnected;
  }
  return InsightsGitHubConnectionState.Unknown;
}

function isPayloadUnavailable(
  payloadAvailability: InsightsTileAvailabilityMap | undefined,
  tileId: string
): boolean {
  return (
    payloadAvailability?.[tileId] === InsightsTileAvailabilityState.Unavailable
  );
}
