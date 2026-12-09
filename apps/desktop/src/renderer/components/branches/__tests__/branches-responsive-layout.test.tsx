import { BranchViewerScope } from "@repo/api/src/types/branch";
import { unavailableBranchTraceResult } from "@repo/api/src/types/branch-trace";
import { PUSHED_LOC_PER_DOLLAR_LABEL } from "@repo/api/src/utils/loc-per-dollar";
import { makeBranchAnalytics } from "@repo/app/branches/components/branch-analytics-fixtures";
import type { BranchesDataSource } from "@repo/app/branches/data-source/branches-data-source";
import { BRANCHES_HEADLINE_CARD_LABEL } from "@repo/app/branches/lib/branches-summary-card-ids";
import {
  ATTRIBUTED_SESSION_COST_LABEL,
  ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL,
} from "@repo/app/shared/lib/session-cost-labels";
import { screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderView, wireRow } from "./test-helpers";

const FIXED_COLUMN_TIER_PATTERN = /(?:^|\s)\w+:grid-cols-\d/;

const DERIVED_TRACKS_CLASS =
  "md:grid-cols-[repeat(auto-fit,minmax(var(--summary-card-min),1fr))]";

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

const CARD_LABELS = [
  BRANCHES_HEADLINE_CARD_LABEL,
  "Median PR size",
  "Total LOC pushed",
  "Merge rate",
  PUSHED_LOC_PER_DOLLAR_LABEL,
  // ISS-14615: the session cost card and its per-artifact ratio.
  ATTRIBUTED_SESSION_COST_LABEL,
  ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL,
];

const dataSource: BranchesDataSource = {
  scope: "local",
  list: () =>
    Promise.resolve({
      items: [wireRow],
      total: 1,
      viewerScope: BranchViewerScope.Self,
    }),
  detail: () => new Promise<never>(() => undefined),
  comments: () => new Promise<never>(() => undefined),
  trace: () => Promise.resolve(unavailableBranchTraceResult()),
  usage: () => new Promise<never>(() => undefined),
  analytics: () => Promise.resolve(makeBranchAnalytics()),
};

beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: true,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  });
});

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

describe("BranchesView responsive metric row (FEA-2935)", () => {
  it("renders all five metric cards", () => {
    renderView(dataSource);

    for (const label of CARD_LABELS) {
      expect(
        screen.getByText(label, { selector: CARD_LABEL_SELECTOR })
      ).toBeTruthy();
    }
  });

  it("lays the cards out on one rank against the shared per-card minimum", () => {
    const { container } = renderView(dataSource);

    const strip = container.querySelector<HTMLElement>("[data-density]");
    expect(strip).not.toBeNull();
    const className = strip?.className ?? "";

    expect(className).not.toMatch(FIXED_COLUMN_TIER_PATTERN);

    expect(className).not.toContain(DERIVED_TRACKS_CLASS);
    expect(className).toContain("overflow-x-auto");

    expect(strip?.classList.contains("gap-4")).toBe(true);
    expect(strip?.classList.contains("gap-3")).toBe(false);

    expect(strip?.style.getPropertyValue("--summary-card-min")).toBe("192px");
    // Every card lives inside that one rank.
    const cards = [...(strip?.querySelectorAll('[data-slot="card"]') ?? [])];
    expect(cards.length).toBe(CARD_LABELS.length);

    for (const card of cards) {
      expect(card.classList.contains("grow")).toBe(true);
      expect(card.classList.contains("shrink-0")).toBe(true);
      expect(card.classList.contains("basis-[var(--summary-card-min)]")).toBe(
        true
      );
    }
  });

  it("keeps pagination inside a horizontal overflow owner", async () => {
    const manyRows = Array.from({ length: 30 }, (_value, index) => ({
      ...wireRow,
      id: `owner%2Frepo::feature-${index}`,
      branchName: `feature/x-${index}`,
    }));
    const manyRowsDataSource: BranchesDataSource = {
      ...dataSource,
      list: () =>
        Promise.resolve({
          items: manyRows,
          total: 30,
          viewerScope: BranchViewerScope.Self,
        }),
    };
    renderView(manyRowsDataSource);

    const pagination = await screen.findByRole("navigation", {
      name: "pagination",
    });

    expect(pagination.classList.contains("sm:w-auto")).toBe(true);
    expect(pagination.classList.contains("sm:grow")).toBe(true);
    if (!pagination.parentElement) {
      throw new Error("Branches pagination overflow owner was missing");
    }
    expect(pagination.parentElement.classList.contains("overflow-x-auto")).toBe(
      true
    );
  });
});

const CARD_LABEL_SELECTOR =
  '[data-slot="card-description"], [data-slot="metric-card-label-text"]';
