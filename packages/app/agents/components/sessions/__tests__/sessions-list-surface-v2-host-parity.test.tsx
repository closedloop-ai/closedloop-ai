import {
  SESSION_UNKNOWN_COST_BUCKET_ID,
  SessionChangePresenceId,
  SessionPrAssociationId,
} from "@repo/api/src/agent-session-filters";
import { SESSION_AUTONOMY_TIER_FILTER_OPTIONS } from "@repo/api/src/session-autonomy-tiers";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import {
  DEFAULT_SESSION_FACET_FILTERS,
  type SessionFacetFilters,
} from "@repo/app/agents/lib/session-filter-adapter";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { SessionsListReadState } from "@repo/app/agents/lib/sessions-list-read-state";
import { SESSIONS_STATUS_COLUMN_ID } from "@repo/app/agents/lib/sessions-table-columns";
import { TOTAL_ESTIMATED_COST_SESSIONS_COLUMN_LABELS } from "@repo/app/agents/lib/sessions-total-estimated-cost-columns";
import { LIST_LEAD_COLUMN_LABEL } from "@repo/app/shared/components/list-lead-column-label";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { TABLE_FILTER_DEFAULT_LABELS } from "@repo/design-system/components/ui/table-filters";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import { SessionsListSurfaceV2 } from "../sessions-list-surface-v2";
import type { SessionsListViewState } from "../sessions-list-view-state";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const LIVE_UPDATE_STATUS_TEST_ID = "sessions-live-update-status";
const LEAD_COLUMN_OPTIONS = `${LIST_LEAD_COLUMN_LABEL} column options`;
const PAGE_SIZE = 10;

type IssuedQuery = {
  statuses: readonly string[];
  userIds: readonly string[];
  repositories: readonly string[];
  harnesses: readonly string[];
  models: readonly string[];
  autonomyTiers: readonly string[];
  costBuckets: readonly string[];
  changePresence: readonly string[];
  prAssociation: readonly string[];
  dateRange: string;
  sortBy: SessionsListViewState["sortBy"];
  sortDir: SessionsListViewState["sortDir"];
  limit: number;
  offset: number;
};

function toIssuedQuery(view: SessionsListViewState): IssuedQuery {
  const { facets } = view;
  return {
    statuses: facets.statuses,
    userIds: facets.userIds,
    repositories: facets.repositories,
    harnesses: facets.harnesses,
    models: facets.models,
    autonomyTiers: facets.autonomyTiers,
    costBuckets: facets.costBuckets,
    changePresence: facets.changePresence,
    prAssociation: facets.prAssociation,
    dateRange: view.dateRange,
    sortBy: view.sortBy,
    sortDir: view.sortDir,
    limit: PAGE_SIZE,
    offset: view.page * PAGE_SIZE,
  };
}

const AUTONOMY_TIER_VALUE = SESSION_AUTONOMY_TIER_FILTER_OPTIONS[0].value;

const EVERY_FACET_SELECTED: SessionFacetFilters = {
  ...DEFAULT_SESSION_FACET_FILTERS,
  statuses: [SESSION_STATUS.ACTIVE],
  userIds: ["user-pascoe"],
  repositories: ["closedloop-ai/closedloop-ai"],
  harnesses: ["claude"],
  models: ["claude-opus-5"],
  autonomyTiers: [AUTONOMY_TIER_VALUE],
  costBuckets: [SESSION_UNKNOWN_COST_BUCKET_ID],
  changePresence: [SessionChangePresenceId.HasChanges],
  prAssociation: [SessionPrAssociationId.HasPr],
};

function baseView(
  overrides: Partial<SessionsListViewState> = {}
): SessionsListViewState {
  return {
    sortBy: null,
    sortDir: "asc",
    grouping: EMPTY_TABLE_GROUPING,
    facets: DEFAULT_SESSION_FACET_FILTERS,
    dateRange: DEFAULT_DATE_RANGE,
    visibleColumnIds: new Set(["status"]),
    page: 0,
    scopeUserId: null,
    ...overrides,
  };
}

const GROUPED_BY_STATUS: TableGroupingState = {
  primary: {
    fieldId: "status",
    order: TableGroupOrder.Ascending,
    showEmptyGroups: false,
  },
  secondary: EMPTY_TABLE_GROUPING.secondary,
};

function serverRows(from: number, count: number): readonly SessionTableRow[] {
  return Array.from({ length: count }, (_, index) =>
    createSessionTableRowFixture({
      id: `ses-${from + index}`,
      name: `agent/row-${from + index}`,
    })
  );
}

function ParityHost({
  initialView,
  isPlaceholderPage = false,
  onQuery,
  pageRows,
  readState,
  totalRows,
}: {
  initialView: SessionsListViewState;
  isPlaceholderPage?: boolean;
  onQuery: (query: IssuedQuery) => void;
  pageRows: (page: number) => readonly SessionTableRow[];
  readState?: SessionsListReadState;
  totalRows?: number;
}) {
  const [view, setView] = useState(initialView);
  const controlledView = {
    onChange: (next: SessionsListViewState) => {
      setView(next);
      onQuery(toIssuedQuery(next));
    },
    value: view,
    ...(readState === undefined ? {} : { readState }),
    ...(totalRows === undefined ? {} : { totalRows }),
  };
  return (
    <SessionsListSurfaceV2
      controlledView={controlledView}
      isPlaceholderPage={isPlaceholderPage}
      pageSize={PAGE_SIZE}
      rows={pageRows(view.page)}
      usage={undefined}
    />
  );
}

const NEXT_PAGE_LABEL = "Go to next page";

const REMOVE_COST_FACET = /^Remove Cost: /;

const REMOVE_CHANGES_FACET = /^Remove Changes: /;

const RANGE_READOUT_PREFIX = /^Showing/;

const NEGATIVE_TOTAL_READOUT = /of -1 sessions/;

let restoreContainerWidth: (() => void) | null = null;

afterEach(() => {
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

describe("SessionsListSurfaceV2 server pagination", () => {
  it("pages through the server's total and issues the next page's offset", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onQuery = vi.fn();
    render(
      <ParityHost
        initialView={baseView()}
        onQuery={onQuery}
        pageRows={(page) => serverRows(page * PAGE_SIZE + 1, PAGE_SIZE)}
        totalRows={25}
      />
    );

    fireEvent.click(screen.getByLabelText(NEXT_PAGE_LABEL));

    expect(onQuery).toHaveBeenCalledTimes(1);
    expect(onQuery).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 10, offset: 10 })
    );

    expect(screen.getByText("agent/row-11")).toBeInTheDocument();
    expect(screen.queryByText("agent/row-1")).toBeNull();
  });

  it("keeps paging beyond the second page of a server total", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onQuery = vi.fn();
    render(
      <ParityHost
        initialView={baseView({ page: 1 })}
        onQuery={onQuery}
        pageRows={() => serverRows(11, PAGE_SIZE)}
        totalRows={25}
      />
    );

    expect(screen.getByText("agent/row-11")).toBeInTheDocument();
    expect(screen.getByText("agent/row-20")).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(NEXT_PAGE_LABEL));

    expect(onQuery).toHaveBeenCalledTimes(1);
    expect(onQuery).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 10, offset: 20 })
    );
  });

  it("keeps the paginator reachable when a server-driven view is grouped", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onQuery = vi.fn();
    render(
      <ParityHost
        initialView={baseView({ grouping: GROUPED_BY_STATUS })}
        onQuery={onQuery}
        pageRows={(page) => serverRows(page * PAGE_SIZE + 1, PAGE_SIZE)}
        totalRows={25}
      />
    );

    expect(
      screen.queryByRole("columnheader", {
        name: TOTAL_ESTIMATED_COST_SESSIONS_COLUMN_LABELS[
          SESSIONS_STATUS_COLUMN_ID
        ],
      })
    ).toBeNull();
    expect(screen.getByText("agent/row-1")).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(NEXT_PAGE_LABEL));

    expect(onQuery).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: 10, offset: 10 })
    );
  });

  it("returns to page one when a server-driven view is re-sorted", async () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onQuery = vi.fn();
    render(
      <ParityHost
        initialView={baseView({ page: 1 })}
        onQuery={onQuery}
        pageRows={() => serverRows(11, PAGE_SIZE)}
        totalRows={25}
      />
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Status column options" })
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Sort ascending" })
    );

    expect(onQuery).toHaveBeenCalledTimes(1);
    expect(onQuery).toHaveBeenLastCalledWith(
      expect.objectContaining({ offset: 0 })
    );
  });

  it("issues a descending Autonomy sort and returns to page one", async () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onQuery = vi.fn();
    render(
      <ParityHost
        initialView={baseView({
          page: 1,
          visibleColumnIds: new Set(["status", "autonomy"]),
        })}
        onQuery={onQuery}
        pageRows={() => serverRows(11, PAGE_SIZE)}
        totalRows={25}
      />
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Autonomy column options" })
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Sort descending" })
    );

    expect(onQuery).toHaveBeenCalledTimes(1);
    expect(onQuery).toHaveBeenLastCalledWith(
      expect.objectContaining({
        offset: 0,
        sortBy: "autonomy",
        sortDir: "desc",
      })
    );
  });

  it("hides the paginator for a grouped client-side view", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    render(
      <SessionsListSurfaceV2
        initialGrouping={GROUPED_BY_STATUS}
        pageSize={PAGE_SIZE}
        rows={serverRows(1, 25)}
        usage={undefined}
      />
    );

    expect(screen.queryByLabelText(NEXT_PAGE_LABEL)).toBeNull();
  });
});

describe("SessionsListSurfaceV2 facet parity", () => {
  it("carries every facet the desktop host sends into one query", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onQuery = vi.fn();
    render(
      <ParityHost
        initialView={baseView({
          facets: EVERY_FACET_SELECTED,
          dateRange: "90d",
        })}
        onQuery={onQuery}
        pageRows={() => serverRows(1, 2)}
        totalRows={2}
      />
    );

    for (const label of [
      "Status",
      "Owner",
      "Autonomy",
      "Harness",
      "Model",
      "Cost",
      "Changes",
      "Pull request",
      "Repository",
    ]) {
      expect(
        screen.getByLabelText(new RegExp(`^Remove ${label}: `))
      ).toBeInTheDocument();
    }

    fireEvent.click(screen.getByLabelText(REMOVE_COST_FACET));

    expect(onQuery).toHaveBeenLastCalledWith({
      statuses: [SESSION_STATUS.ACTIVE],
      userIds: ["user-pascoe"],
      repositories: ["closedloop-ai/closedloop-ai"],
      harnesses: ["claude"],
      models: ["claude-opus-5"],
      autonomyTiers: [AUTONOMY_TIER_VALUE],
      costBuckets: [],
      changePresence: [SessionChangePresenceId.HasChanges],
      prAssociation: [SessionPrAssociationId.HasPr],
      dateRange: "90d",
      sortBy: null,
      sortDir: "asc",
      limit: 10,
      offset: 0,
    });
  });

  it("clears every value of a multi-value facet in one removal", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onQuery = vi.fn();
    render(
      <ParityHost
        initialView={baseView({
          facets: {
            ...DEFAULT_SESSION_FACET_FILTERS,
            changePresence: [
              SessionChangePresenceId.HasChanges,
              SessionChangePresenceId.NoChanges,
            ],
          },
        })}
        onQuery={onQuery}
        pageRows={() => serverRows(1, 2)}
        totalRows={2}
      />
    );

    fireEvent.click(screen.getByLabelText(REMOVE_CHANGES_FACET));

    expect(onQuery).toHaveBeenLastCalledWith(
      expect.objectContaining({ changePresence: [] })
    );
  });
});

describe("SessionsListSurfaceV2 date range", () => {
  it("issues a query carrying the selected window, from page one", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onQuery = vi.fn();
    render(
      <ParityHost
        initialView={baseView({ page: 2 })}
        onQuery={onQuery}
        pageRows={() => serverRows(1, 2)}
        totalRows={25}
      />
    );

    fireEvent.click(screen.getByLabelText("Last 90 days"));

    expect(onQuery).toHaveBeenLastCalledWith(
      expect.objectContaining({ dateRange: "90d", offset: 0 })
    );
  });
});

describe("SessionsListSurfaceV2 honest server-driven states", () => {
  it("keeps placeholder rows server-driven when the host withholds the total", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    render(
      <ParityHost
        initialView={baseView({ page: 1 })}
        isPlaceholderPage
        onQuery={vi.fn()}
        pageRows={() => serverRows(1, 25)}
        readState={SessionsListReadState.Placeholder}
      />
    );

    expect(screen.getByText("agent/row-1")).toBeInTheDocument();
    const statuses = screen.getAllByRole("status");
    expect(statuses).toHaveLength(1);
    expect(statuses[0]?.dataset.testid).toBe(LIVE_UPDATE_STATUS_TEST_ID);
    expect(statuses[0]).toBeEmptyDOMElement();
  });

  it("routes controlled read failures through the surface error state", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    render(
      <ParityHost
        initialView={baseView()}
        onQuery={vi.fn()}
        pageRows={() => []}
        readState={SessionsListReadState.Error}
      />
    );

    expect(screen.getByText("Couldn't load sessions")).toBeInTheDocument();
    expect(screen.queryByText("No sessions yet")).toBeNull();
  });

  it("reports an out-of-range page back to the host instead of showing it empty", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onQuery = vi.fn();
    render(
      <ParityHost
        initialView={baseView({ page: 5 })}
        onQuery={onQuery}
        pageRows={(page) => (page > 2 ? [] : serverRows(1, PAGE_SIZE))}
        totalRows={25}
      />
    );

    expect(onQuery).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 10, offset: 20 })
    );
    expect(screen.queryByText("No sessions yet")).toBeNull();
  });

  it("withholds invalid server totals from the footer readout", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    render(
      <ParityHost
        initialView={baseView()}
        onQuery={vi.fn()}
        pageRows={() => serverRows(1, 2)}
        totalRows={-1}
      />
    );

    expect(screen.getByText("agent/row-1")).toBeInTheDocument();
    expect(screen.queryByText(RANGE_READOUT_PREFIX)).toBeNull();
    expect(screen.queryByText(NEGATIVE_TOTAL_READOUT)).toBeNull();
  });

  it("treats a narrowed window as an active filter, and clearing restores it", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onQuery = vi.fn();
    render(
      <ParityHost
        initialView={baseView({ dateRange: "90d" })}
        onQuery={onQuery}
        pageRows={() => []}
        totalRows={0}
      />
    );

    expect(screen.queryByText("No sessions yet")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));

    expect(onQuery).toHaveBeenLastCalledWith(
      expect.objectContaining({ dateRange: DEFAULT_DATE_RANGE, offset: 0 })
    );
  });

  it("offers the lead-column sort only where something can apply it", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const { unmount } = render(
      <ParityHost
        initialView={baseView()}
        onQuery={vi.fn()}
        pageRows={() => serverRows(1, 2)}
        totalRows={2}
      />
    );

    expect(
      screen.queryByRole("button", { name: LEAD_COLUMN_OPTIONS })
    ).toBeNull();
    unmount();

    render(
      <SessionsListSurfaceV2
        initialDateRange="all"
        rows={serverRows(1, 2)}
        usage={undefined}
      />
    );

    expect(
      screen.getByRole("button", { name: LEAD_COLUMN_OPTIONS })
    ).toBeInTheDocument();
  });

  it("offers the change/PR facets from its own builder", async () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const user = userEvent.setup();
    render(
      <SessionsListSurfaceV2
        controlledView={{
          onChange: vi.fn(),
          totalRows: 2,
          value: baseView(),
        }}
        pageSize={PAGE_SIZE}
        rows={serverRows(1, 2)}
        usage={undefined}
      />
    );

    await user.click(screen.getByRole("button", { name: "Filters" }));
    // ISS-14519: field filters sit under the Filter panel's Add filter menu.
    await user.click(
      within(screen.getByRole("dialog", { name: "Filters" })).getByRole(
        "button",
        { name: TABLE_FILTER_DEFAULT_LABELS.addFilter }
      )
    );

    expect(
      screen.getByRole("menuitem", { name: "Changes" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("menuitem", { name: "Pull request" })
    ).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Cost" })).toBeInTheDocument();
  });

  it("keeps a selected facet's chip nameable and removable", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onQuery = vi.fn();
    render(
      <ParityHost
        initialView={baseView({ facets: EVERY_FACET_SELECTED })}
        onQuery={onQuery}
        pageRows={() => serverRows(1, 2)}
        totalRows={2}
      />
    );

    expect(screen.getByLabelText(REMOVE_CHANGES_FACET)).toBeInTheDocument();
    expect(screen.getByLabelText(REMOVE_COST_FACET)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(REMOVE_CHANGES_FACET));

    expect(onQuery).toHaveBeenLastCalledWith(
      expect.objectContaining({
        changePresence: [],
        prAssociation: [SessionPrAssociationId.HasPr],
      })
    );
  });
});
