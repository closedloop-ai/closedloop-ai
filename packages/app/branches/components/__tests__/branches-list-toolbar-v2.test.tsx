import { BranchMetricId } from "@repo/api/src/types/branch-metrics";
import { BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY } from "@repo/api/src/types/branches-list-column-controls-flag";
import { GitHubConnectReturnStatus } from "@repo/api/src/types/github-status";
import {
  LIST_TOOLBAR_FILTER_LABEL,
  LIST_TOOLBAR_SEARCH_LABEL,
} from "@repo/app/shared/components/list-toolbar-copy";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openFilterFields } from "../../../shared/test-fixtures/toolbar-popover";
import { stubResponsiveNarrowViewport } from "../../../test/mocks/responsive-narrow-viewport";
import {
  type BranchRow,
  BranchRowStatus,
  DEFAULT_BRANCH_FILTERS,
} from "../../lib/branch-row";
import { BRANCHES_HEADLINE_CARD_LABEL } from "../../lib/branches-summary-card-ids";
import { BranchesListSurfaceV2 } from "../branches-list-surface-v2";
import type { BranchesToolbarProps } from "../branches-toolbar-model";
import { branchesListSurfaceV2SummaryPropsFixture } from "./branches-list-surface-v2-props.fixtures";
import { branchesToolbarPropsFixture } from "./branches-toolbar-props.fixtures";

const OPTIONS_TRIGGER = /options/i;

const ROW: BranchRow = {
  id: "owner%2Fweb::feature-a",
  branchName: "feature/a",
  baseBranch: "main",
  repo: "owner/web",
  owner: "Alex Rivera",
  status: BranchRowStatus.Open,
  prNumber: 42,
  prTitle: "Add feature",
  prUrl: "https://github.com/owner/web/pull/42",
  prState: "OPEN",
  checksPassed: 12,
  checksTotal: 12,
  checksStatus: "PASSING",
  behind: 1,
  ahead: 2,
  additions: 10,
  deletions: 5,
  sessionCount: 3,
  commentCount: null,
  lastActivityLabel: "2h ago",
  lastActivityAt: "2026-08-20T00:00:00.000Z",
};

const VISIBLE_COLUMNS = new Set(["owner", "status", "repo"]);
const RE_LAST_7_DAYS = /last 7 days/i;
const RE_REPOSITORY = /repository/i;
const RE_STATUS = /status/i;
const RE_CHANGES = /changes/i;
const SORT_CONTROL_FLAGS = [BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY];
const RE_FILTER = /^Filter/;
const RE_SORTING_RULE = /^1\./;
const RE_SORT_NO_COUNT = /^Sort$/;
const RE_SORTED_BY = /^Sorted by /;
const RE_ONE_SORT = /^Sort\s?1$/;
let restoreViewport: (() => void) | undefined;

afterEach(() => {
  restoreViewport?.();
  restoreViewport = undefined;
});

describe("PRD-721 AC-5 / DT-FS-05 Branches toolbar", () => {
  it("NEVER renders the read-source badge (ISS-10209)", () => {
    renderSurface();

    expect(screen.getByRole("button", { name: OPTIONS_TRIGGER })).toBeTruthy();
    expect(screen.queryByTestId("read-source-badge")).toBeNull();
  });

  // box.
  it("renders no search box", () => {
    renderSurface();
    expect(screen.getByRole("button", { name: OPTIONS_TRIGGER })).toBeTruthy();
    expect(
      screen.queryByRole("textbox", { name: LIST_TOOLBAR_SEARCH_LABEL })
    ).toBeNull();
  });

  it("renders the shared date-range toggle group", () => {
    renderSurface();

    const group = screen.getByRole("radiogroup", {
      name: "Filter by date range",
    });
    expect(
      within(group).getByRole("radio", { name: RE_LAST_7_DAYS })
    ).toBeInTheDocument();
  });

  it("offers the branch facets through the shared filter popover", async () => {
    const user = userEvent.setup();
    renderSurface();

    await openFilterFields(user, LIST_TOOLBAR_FILTER_LABEL);

    expect(
      await screen.findByRole("menuitem", { name: RE_REPOSITORY })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("menuitem", { name: RE_STATUS })
    ).toBeInTheDocument();

    expect(
      screen.getByRole("menuitem", { name: RE_CHANGES })
    ).toBeInTheDocument();
  });

  it("shows the Documents badge count and clears through the champion adapter (ISS-13007 R-IDENTICAL-LISTS)", async () => {
    const user = userEvent.setup();
    const onFiltersChange = vi.fn();
    renderSurface({
      filters: {
        ...DEFAULT_BRANCH_FILTERS,
        statuses: [BranchRowStatus.Open],
      },
      onFiltersChange,
    });

    const trigger = screen.getByRole("button", { name: RE_FILTER });
    expect(trigger).toHaveTextContent(`${LIST_TOOLBAR_FILTER_LABEL}1`);
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(onFiltersChange).toHaveBeenCalledWith(DEFAULT_BRANCH_FILTERS);
  });

  it("reports a column toggled from the shared options menu", async () => {
    const user = userEvent.setup();
    const onToggleColumn = vi.fn();
    renderSurface({ onToggleColumn });

    await user.click(optionsTrigger());
    await user.click(
      await screen.findByRole("menuitem", { name: "Repository" })
    );

    expect(onToggleColumn).toHaveBeenCalledWith("repo");
  });

  it("offers the summary cards in Options and reports the card toggled (ISS-12664)", async () => {
    const user = userEvent.setup();
    const onToggleSummaryCard = vi.fn();
    renderSurface({
      hiddenSummaryCards: new Set([BranchMetricId.MedianPrSize]),
      onToggleSummaryCard,
    });

    await user.click(optionsTrigger());
    const menu = await screen.findByRole("menu");
    const mergeRate = within(menu).getByRole("menuitem", {
      name: "Merge rate",
    });
    expect(within(mergeRate).getByRole("switch")).toBeChecked();
    expect(
      within(
        within(menu).getByRole("menuitem", { name: "Median PR size" })
      ).getByRole("switch")
    ).not.toBeChecked();
    await user.click(mergeRate);

    expect(onToggleSummaryCard).toHaveBeenCalledWith(BranchMetricId.MergeRate);
  });

  it("drops a hidden card from the strip and leaves the others (ISS-12664)", () => {
    renderSurface({
      hiddenSummaryCards: new Set([BranchMetricId.MergeRate]),
      onToggleSummaryCard: vi.fn(),
    });

    expect(screen.queryByText("Merge rate")).toBeNull();
    expect(screen.getByText("Median PR size")).toBeInTheDocument();
  });

  it("paints every card when a hidden set arrives without its writer (ISS-12664)", () => {
    renderSurface({ hiddenSummaryCards: new Set([BranchMetricId.MergeRate]) });

    expect(screen.getByText("Merge rate")).toBeInTheDocument();
  });

  it("renders no summary band when every card is hidden (ISS-12664)", () => {
    renderSurface({
      hiddenSummaryCards: new Set(Object.values(BranchMetricId)),
      onToggleSummaryCard: vi.fn(),
    });

    expect(screen.queryByText(BRANCHES_HEADLINE_CARD_LABEL)).toBeNull();
    expect(screen.queryByText("Median PR size")).toBeNull();
  });

  it("keeps the GitHub return failure alert when every card is hidden (ISS-12664)", () => {
    renderSurface({
      hiddenSummaryCards: new Set(Object.values(BranchMetricId)),
      onToggleSummaryCard: vi.fn(),
      summaryBandProps: { githubReturnStatus: GitHubConnectReturnStatus.Error },
    });

    expect(screen.queryByText(BRANCHES_HEADLINE_CARD_LABEL)).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(
      GITHUB_RETURN_ERROR_MESSAGE
    );
  });

  it("keeps the host's connect outcome when every card is hidden (ISS-12664)", () => {
    renderSurface({
      hiddenSummaryCards: new Set(Object.values(BranchMetricId)),
      onToggleSummaryCard: vi.fn(),
      summaryBandProps: {
        githubConnectOutcome: <span>{CONNECT_OUTCOME_MARKER}</span>,
      },
    });

    expect(screen.queryByText(BRANCHES_HEADLINE_CARD_LABEL)).toBeNull();
    expect(screen.getByText(CONNECT_OUTCOME_MARKER)).toBeInTheDocument();
  });

  it("offers no summary-card rows when the host supplies no writer (ISS-12664)", async () => {
    const user = userEvent.setup();
    renderSurface();

    await user.click(optionsTrigger());
    const menu = await screen.findByRole("menu");

    expect(
      within(menu).getByRole("menuitem", { name: "Repository" })
    ).toBeTruthy();
    expect(within(menu).queryByText("Merge rate")).toBeNull();
  });

  it("names the reset action 'Reset view', as Sessions does (ISS-12664)", async () => {
    const user = userEvent.setup();
    const onResetView = vi.fn();
    renderSurface({ onResetView });

    await user.click(optionsTrigger());
    await user.click(
      await screen.findByRole("menuitem", { name: "Reset view" })
    );

    expect(onResetView).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole("menuitem", { name: "Reset columns" })
    ).not.toBeInTheDocument();
  });

  it("ISS-13020 AC-1: reads 'Sort' with no active chip while the default ordering applies", () => {
    renderSurface({ enabledFlags: SORT_CONTROL_FLAGS });

    expect(screen.getByRole("button", { name: "Sort" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Clear sort" })).toBeNull();
    expect(screen.getByRole("button", { name: "Sort" })).toHaveTextContent(
      RE_SORT_NO_COUNT
    );
  });

  it("ISS-13020 AC-2: shows the chip for a user sort and its X returns to the default ordering", async () => {
    const user = userEvent.setup();
    const onSort = vi.fn();
    renderSurface({
      enabledFlags: SORT_CONTROL_FLAGS,
      onSort,
      sortBy: "status",
      sortDir: "asc",
    });

    expect(
      screen.getByRole("button", { name: RE_SORTED_BY })
    ).toHaveTextContent(RE_ONE_SORT);
    await user.click(screen.getByRole("button", { name: "Clear sort" }));
    expect(onSort).toHaveBeenCalledWith("lastActivity", "desc");
  });

  it("ISS-13020 AC-1: lists no active sort rule in the compact View menu while the default applies", async () => {
    const user = userEvent.setup();
    renderSurface({ compact: true, enabledFlags: SORT_CONTROL_FLAGS });

    await user.click(screen.getByRole("button", { name: "View" }));
    const menu = await screen.findByRole("menu");

    expect(within(menu).getByText("Sorting")).toBeTruthy();
    expect(
      within(menu).queryByRole("menuitem", { name: RE_SORTING_RULE })
    ).toBeNull();
  });

  it("offers wide Options and only the compact View menu at narrow width", () => {
    renderSurface();

    expect(screen.getByRole("button", { name: "Options" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "View" })).toBeNull();
    cleanup();
    renderSurface({ compact: true });
    expect(screen.getByRole("button", { name: "View" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Options" })).toBeNull();
  });

  it("offers the rows-per-page control over a settled result and hides the whole footer over an empty one", () => {
    renderSurface();
    expect(
      screen.getByRole("combobox", { name: "Rows per page" })
    ).toHaveTextContent("25 / page");

    cleanup();
    renderSurface({ items: [], total: 0 });
    expect(
      screen.queryByRole("combobox", { name: "Rows per page" })
    ).not.toBeInTheDocument();
  });
});

const CONNECT_OUTCOME_MARKER = "connect outcome slot";
const GITHUB_RETURN_ERROR_MESSAGE =
  "GitHub did not connect. Local branch data is still available.";

function optionsTrigger(): HTMLElement {
  return screen.getByRole("button", { name: "Options" });
}

function renderSurface({
  compact = false,
  enabledFlags = [],
  filters = DEFAULT_BRANCH_FILTERS,
  items = [ROW],
  onFiltersChange = () => undefined,
  hiddenSummaryCards,
  onResetView,
  onSort = () => undefined,
  onToggleColumn = () => undefined,
  onToggleSummaryCard,
  sortBy = "lastActivity",
  sortDir = "desc",
  summaryBandProps,
  total = 1,
}: Partial<
  Pick<
    BranchesToolbarProps,
    | "filters"
    | "hiddenSummaryCards"
    | "onFiltersChange"
    | "onResetView"
    | "onToggleColumn"
    | "onToggleSummaryCard"
  >
> & {
  compact?: boolean;
  /** Flags the static adapter opens; none by default. */
  enabledFlags?: readonly string[];
  items?: BranchRow[];
  onSort?: ComponentProps<typeof BranchesListSurfaceV2>["onSort"];
  sortBy?: string;
  sortDir?: "asc" | "desc";
  summaryBandProps?: Partial<
    Pick<
      ComponentProps<typeof BranchesListSurfaceV2>,
      "githubConnectOutcome" | "githubReturnStatus"
    >
  >;
  total?: number;
} = {}) {
  if (compact) {
    restoreViewport = stubResponsiveNarrowViewport(true).restore;
  }
  const toolbar: BranchesToolbarProps = branchesToolbarPropsFixture({
    dateRange: "7d",
    filters,
    hiddenSummaryCards,
    onFiltersChange,
    onResetView,
    onToggleColumn,
    onToggleSummaryCard,
    rows: items,
    visibleColumns: VISIBLE_COLUMNS,
  });
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags })}
    >
      <BranchesListSurfaceV2
        allRows={items}
        hasActiveFilters={false}
        hasWindow={false}
        isError={false}
        isPending={false}
        isPlaceholderData={false}
        items={items}
        onPageChange={() => undefined}
        onPageSizeChange={() => undefined}
        onRetry={() => undefined}
        onShowAllTime={() => undefined}
        onSort={onSort}
        page={0}
        pageSize={25}
        sortBy={sortBy}
        sortDir={sortDir}
        {...branchesListSurfaceV2SummaryPropsFixture()}
        {...summaryBandProps}
        toolbar={toolbar}
        total={total}
        totalPages={Math.max(1, Math.ceil(total / 25))}
        visibleColumns={VISIBLE_COLUMNS}
      />
    </FeatureFlagAdapterProvider>
  );
}
