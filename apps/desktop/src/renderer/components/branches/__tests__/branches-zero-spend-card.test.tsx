import { BranchViewerScope } from "@repo/api/src/types/branch";
import {
  BRANCH_METRIC_DICTIONARY,
  BranchMetricAvailability,
  BranchMetricId,
  type BranchMetricResult,
} from "@repo/api/src/types/branch-metrics";
import { unavailableBranchTraceResult } from "@repo/api/src/types/branch-trace";
import {
  makeBranchAnalytics,
  makeBranchListMetrics,
} from "@repo/app/branches/components/branch-analytics-fixtures";
import type { BranchesDataSource } from "@repo/app/branches/data-source/branches-data-source";
import { BRANCHES_HEADLINE_CARD_LABEL } from "@repo/app/branches/lib/branches-summary-card-ids";
import {
  formatCostPreciseOrDash,
  KPI_NO_VALUE,
} from "@repo/app/shared/lib/format-utils";
import { waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderView, wireRow } from "./test-helpers";

const { openGitHubConnectMock, useDesktopAuthMock } = vi.hoisted(() => ({
  openGitHubConnectMock: vi.fn(),
  useDesktopAuthMock: vi.fn(),
}));

vi.mock("@repo/app/branches/components/branches-table", () => ({
  BranchesTable: () => null,
}));
vi.mock("@repo/app/branches/data-source/branches-live-bridge", () => ({
  BranchesLiveBridge: () => null,
}));
vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: useDesktopAuthMock,
}));
vi.mock("@repo/app/shared/hooks/use-shared-date-range", () => ({
  useSharedDateRange: () => ({ dateRange: "all", setDateRange: vi.fn() }),
}));
vi.mock(
  "@repo/app/branches/hooks/use-branch-view-state",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/branches/hooks/use-branch-view-state")
    >()),
    useBranchViewState: () => ({
      isViewReady: true,
      sortKey: "updated",
      sortDir: "desc",
      dateRange: "all",
      visibleColumns: new Set<string>(["repo"]),
      setSort: vi.fn(),
      toggleSortDir: vi.fn(),
      setDateRange: vi.fn(),
      toggleColumn: vi.fn(),
    }),
  })
);

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
});

beforeEach(() => {
  vi.clearAllMocks();
  openGitHubConnectMock.mockResolvedValue({
    ok: true,
    url: "http://localhost",
  });
  useDesktopAuthMock.mockReturnValue({
    state: {
      status: "authenticated",
      userId: "user-1",
      organizationId: "org-1",
    },
    beginSignIn: vi.fn(),
  });
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: { openGitHubConnect: openGitHubConnectMock },
  });
});

const PRICED_SESSION_ID = "s1";

function pricedWireRow(costUsd: number) {
  return {
    ...wireRow,
    estimatedCostUsd: costUsd,
    sessionIds: [PRICED_SESSION_ID],
  };
}

function sourceWithSessionCost(costUsd: number): BranchesDataSource {
  const items = [pricedWireRow(costUsd)];
  const list = {
    items,
    total: 1,
    viewerScope: BranchViewerScope.Self,
    sessionCostUsd: { [PRICED_SESSION_ID]: costUsd },
  };
  const aiSpendUsd =
    costUsd > 0
      ? {
          current: {
            state: BranchMetricAvailability.Complete,
            value: costUsd,
          },
        }
      : {
          current: {
            state: BranchMetricAvailability.NoData,
            value: null,
          },
        };
  return {
    scope: "local",
    list: () => Promise.resolve(list),
    detail: () => new Promise<never>(() => undefined),
    comments: () => new Promise<never>(() => undefined),
    trace: () => Promise.resolve(unavailableBranchTraceResult()),
    usage: () => new Promise<never>(() => undefined),
    analytics: () =>
      Promise.resolve(
        makeBranchAnalytics({
          canonicalMetrics: makeBranchListMetrics({ aiSpendUsd }),
        })
      ),
  };
}

function cardTitleFor(container: HTMLElement, label: string): string | null {
  const cards = container.querySelectorAll<HTMLElement>('[data-slot="card"]');
  for (const card of cards) {
    const description = card.querySelector('[data-slot="card-description"]');
    if (description?.textContent?.includes(label)) {
      return (
        card.querySelector('[data-slot="card-title"]')?.textContent?.trim() ??
        null
      );
    }
  }
  return null;
}

function cardLabels(container: HTMLElement): string[] {
  return [
    ...container.querySelectorAll<HTMLElement>(
      '[data-slot="card-description"]'
    ),
  ].map((node) => node.textContent?.trim() ?? "");
}

const CANONICAL_ROW = [
  BRANCHES_HEADLINE_CARD_LABEL,
  // ISS-14615 and ISS-14621, shipped on Desktop too (Marisol Ashgrove, 2026-11-29).
  "Attributed session cost",
  "Attributed session cost per matching artifact",
  "Median PR size",
  "Total LOC pushed",
  "Merge rate",
  "Pushed LOC per $",
];

const COMPLETE_RATIO: BranchMetricResult<number> = {
  state: BranchMetricAvailability.Complete,
  value: 4,
};

const UNAVAILABLE_RATIO: BranchMetricResult<number> = {
  state: BranchMetricAvailability.Unavailable,
  value: null,
};

function canonicalRowSource(
  ratio: BranchMetricResult<number>,
  sparseSiblings = false
): BranchesDataSource {
  const list = {
    items: [pricedWireRow(250)],
    total: 1,
    viewerScope: BranchViewerScope.Self,
    sessionCostUsd: { [PRICED_SESSION_ID]: 250 },
  };
  const complete = (
    value: number
  ): { current: BranchMetricResult<number> } => ({
    current: { state: BranchMetricAvailability.Complete, value },
  });
  const siblings = sparseSiblings
    ? {}
    : {
        activeBranches: complete(12),
        medianPrSize: complete(148),
        mergeRatePct: complete(85),
      };
  return {
    ...sourceWithSessionCost(250),
    list: () => Promise.resolve(list),
    analytics: () =>
      Promise.resolve(
        makeBranchAnalytics({
          canonicalMetrics: makeBranchListMetrics({
            ...siblings,
            totalLocPushed: complete(1000),
            pushedLocPerDollar: { current: ratio },
          }),
        })
      ),
  };
}

describe("Branches canonical cost row on the Electron shell (ISS-9957)", () => {
  it("renders the canonical row, with no spend card, with no flag seeded", async () => {
    const { container } = renderView(
      canonicalRowSource(COMPLETE_RATIO),
      undefined,
      []
    );

    await waitFor(() =>
      expect(cardTitleFor(container, "Total LOC pushed")).toContain("1,000")
    );
    expect(cardLabels(container)).toEqual(CANONICAL_ROW);
    expect(container.textContent).not.toContain(
      BRANCH_METRIC_DICTIONARY[BranchMetricId.AiSpend].label
    );
  });

  it("keeps the ratio card when the hide gate takes its unavailable siblings", async () => {
    const { container } = renderView(
      canonicalRowSource(UNAVAILABLE_RATIO, true),
      undefined,
      []
    );

    await waitFor(() =>
      expect(cardLabels(container)).toEqual([
        BRANCHES_HEADLINE_CARD_LABEL,
        "Attributed session cost",
        "Attributed session cost per matching artifact",
        "Total LOC pushed",
        "Pushed LOC per $",
      ])
    );
  });
});

describe("Branches session cost cards on the Electron shell (ISS-14615)", () => {
  it("states the cloud analytics read's attributed session cost", async () => {
    const source = canonicalRowSource(COMPLETE_RATIO);
    const { container } = renderView(
      {
        ...source,
        analytics: async (...args) => ({
          ...(await source.analytics(...args)),
          attributedSessionCost: {
            measuredCount: 1,
            populationCount: 1,
            totalUsd: 42.5,
          },
        }),
      },
      undefined,
      []
    );

    await waitFor(() =>
      expect(cardTitleFor(container, "Total LOC pushed")).toContain("1,000")
    );
    expect(cardTitleFor(container, "Attributed session cost")).toBe(
      formatCostPreciseOrDash(42.5)
    );
  });

  it("takes the no-data dash on the local projection, which holds no ledger", async () => {
    const { container } = renderView(
      canonicalRowSource(COMPLETE_RATIO),
      undefined,
      []
    );

    await waitFor(() =>
      expect(cardTitleFor(container, "Total LOC pushed")).toContain("1,000")
    );
    expect(cardTitleFor(container, "Attributed session cost")).toBe(
      KPI_NO_VALUE
    );
  });
});
