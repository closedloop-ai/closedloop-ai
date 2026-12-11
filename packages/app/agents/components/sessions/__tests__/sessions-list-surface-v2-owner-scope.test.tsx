import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import {
  DEFAULT_SESSION_FACET_FILTERS,
  type SessionFacetFilters,
} from "@repo/app/agents/lib/session-filter-adapter";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { LIST_TOOLBAR_FILTER_LABEL } from "@repo/app/shared/components/list-toolbar-copy";
import { sessionStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { DEFAULT_TABLE_PAGE_SIZE } from "@repo/design-system/components/ui/table-page-size-select";
import { EMPTY_TABLE_GROUPING } from "@repo/design-system/components/ui/table-toolbar-model";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import { SessionsListSurfaceV2 } from "../sessions-list-surface-v2";
import {
  EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
  type SessionsListViewState,
} from "../sessions-list-view-state";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const SCOPED_USER_ID = "user-pascoe";

const SCOPED_USER_NAME = "Pascoe Birchall";

const ROWS: readonly SessionTableRow[] = [
  createSessionTableRowFixture({
    id: "ses-1",
    name: "agent/scoped-row",
    user: { avatarUrl: null, id: SCOPED_USER_ID, name: SCOPED_USER_NAME },
  }),
];

const SERVER_TOTAL_ROWS = DEFAULT_TABLE_PAGE_SIZE * 4;

const BASE_VIEW: SessionsListViewState = {
  sortBy: null,
  sortDir: "asc",
  grouping: EMPTY_TABLE_GROUPING,
  facets: DEFAULT_SESSION_FACET_FILTERS,
  dateRange: DEFAULT_DATE_RANGE,
  visibleColumnIds: new Set(["status"]),
  page: 0,
  scopeUserId: null,
};

function withFacets(
  selection: Partial<SessionFacetFilters>
): SessionFacetFilters {
  return { ...DEFAULT_SESSION_FACET_FILTERS, ...selection };
}

const OTHER_USER_ID = "user-alex";

const OTHER_USER_NAME = "Alex Chen";

const ORG_MEMBER_NAMES: Readonly<Record<string, string>> = {
  [SCOPED_USER_ID]: SCOPED_USER_NAME,
  [OTHER_USER_ID]: OTHER_USER_NAME,
};

function resolveOwnerName(userId: string): string | undefined {
  return ORG_MEMBER_NAMES[userId];
}

const SCOPE_CHIP_REMOVE_LABEL = `Remove Owner: ${SCOPED_USER_NAME} filter`;

const OWNER_CHIP_LABEL_PATTERN = /^Remove Owner: /;

const CLEAR_ALL_LABEL = "Clear all";

let restoreContainerWidth: (() => void) | null = null;

afterEach(() => {
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

describe("SessionsListSurfaceV2 owner scope", () => {
  it("names the scope with a removable Owner chip, and only while it is set", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onChange = vi.fn();
    const scoped: SessionsListViewState = {
      ...BASE_VIEW,
      page: 2,
      scopeUserId: SCOPED_USER_ID,
    };
    const { rerender } = render(
      <SessionsListSurfaceV2
        controlledView={{
          onChange,
          totalRows: SERVER_TOTAL_ROWS,
          value: scoped,
        }}
        resolveOwnerName={resolveOwnerName}
        rows={ROWS}
        usage={undefined}
      />
    );

    expect(screen.getByLabelText(SCOPE_CHIP_REMOVE_LABEL)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(SCOPE_CHIP_REMOVE_LABEL));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({
      ...scoped,
      page: 0,
      scopeUserId: null,
    });

    rerender(
      <SessionsListSurfaceV2
        controlledView={{
          onChange,
          totalRows: SERVER_TOTAL_ROWS,
          value: BASE_VIEW,
        }}
        resolveOwnerName={resolveOwnerName}
        rows={ROWS}
        usage={undefined}
      />
    );

    expect(screen.queryByLabelText(SCOPE_CHIP_REMOVE_LABEL)).toBeNull();
    expect(screen.queryByRole("button", { name: CLEAR_ALL_LABEL })).toBeNull();
  });

  it("reads a scoped-away list as filtered rather than genuinely empty", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const { rerender } = render(
      <SessionsListSurfaceV2
        controlledView={{
          onChange: vi.fn(),
          totalRows: 0,
          value: { ...BASE_VIEW, scopeUserId: SCOPED_USER_ID },
        }}
        resolveOwnerName={resolveOwnerName}
        rows={[]}
        usage={undefined}
      />
    );

    expect(screen.getByText("No matching sessions")).toBeInTheDocument();

    expect(screen.getByText("Clear filters")).toBeInTheDocument();
    expect(screen.queryByText("No sessions yet")).toBeNull();

    expect(filterTrigger()).toHaveTextContent(`${LIST_TOOLBAR_FILTER_LABEL}1`);

    rerender(
      <SessionsListSurfaceV2
        controlledView={{ onChange: vi.fn(), totalRows: 0, value: BASE_VIEW }}
        resolveOwnerName={resolveOwnerName}
        rows={[]}
        usage={undefined}
      />
    );

    expect(screen.getByText("No sessions yet")).toBeInTheDocument();
    expect(screen.queryByText("No matching sessions")).toBeNull();

    expect(filterTrigger()).toHaveTextContent(LIST_TOOLBAR_FILTER_LABEL);
    expect(filterTrigger()).not.toHaveTextContent(
      `${LIST_TOOLBAR_FILTER_LABEL}1`
    );
  });

  it("clears the facets and the scope into one settled state on Clear all", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onChange = vi.fn();
    const narrowed: SessionsListViewState = {
      ...BASE_VIEW,
      dateRange: "90d",
      facets: withFacets({ statuses: [SESSION_STATUS.ACTIVE] }),
      page: 2,
      scopeUserId: SCOPED_USER_ID,
    };
    render(
      <SessionsListSurfaceV2
        controlledView={{
          onChange,
          totalRows: SERVER_TOTAL_ROWS,
          value: narrowed,
        }}
        resolveOwnerName={resolveOwnerName}
        rows={ROWS}
        usage={undefined}
      />
    );

    expect(screen.getByLabelText(SCOPE_CHIP_REMOVE_LABEL)).toBeInTheDocument();
    expect(
      screen.getByLabelText(`Remove Status: ${SESSION_ACTIVE_LABEL} filter`)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: CLEAR_ALL_LABEL }));

    for (const [reported] of onChange.mock.calls) {
      expect(reported.scopeUserId).toBeNull();
    }

    expect(onChange).toHaveBeenLastCalledWith({
      ...narrowed,
      customFieldFilters: EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
      dateRange: DEFAULT_DATE_RANGE,
      facets: DEFAULT_SESSION_FACET_FILTERS,
      page: 0,
      scopeUserId: null,

      search: "",
    });
  });

  it("names a scope that is also a facet value once, and removes both", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onChange = vi.fn();
    const merged: SessionsListViewState = {
      ...BASE_VIEW,
      facets: withFacets({ userIds: [SCOPED_USER_ID] }),
      page: 2,
      scopeUserId: SCOPED_USER_ID,
    };
    render(
      <SessionsListSurfaceV2
        controlledView={{
          onChange,
          totalRows: SERVER_TOTAL_ROWS,
          value: merged,
        }}
        resolveOwnerName={resolveOwnerName}
        rows={ROWS}
        usage={undefined}
      />
    );

    expect(screen.getAllByLabelText(OWNER_CHIP_LABEL_PATTERN)).toHaveLength(1);

    fireEvent.click(screen.getByLabelText(SCOPE_CHIP_REMOVE_LABEL));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({
      ...merged,
      facets: DEFAULT_SESSION_FACET_FILTERS,
      page: 0,
      scopeUserId: null,
    });
  });

  it("routes only the scoped value to the scope remover, and names it first", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onChange = vi.fn();
    const both: SessionsListViewState = {
      ...BASE_VIEW,
      facets: withFacets({ userIds: [OTHER_USER_ID] }),
      page: 2,
      scopeUserId: SCOPED_USER_ID,
    };
    render(
      <SessionsListSurfaceV2
        controlledView={{ onChange, totalRows: SERVER_TOTAL_ROWS, value: both }}
        resolveOwnerName={resolveOwnerName}
        rows={ROWS}
        usage={undefined}
      />
    );

    fireEvent.click(
      screen.getByLabelText(
        `Remove Owner: ${SCOPED_USER_NAME}, ${OTHER_USER_NAME} filter`
      )
    );

    expect(onChange).toHaveBeenLastCalledWith({
      ...both,
      facets: DEFAULT_SESSION_FACET_FILTERS,
      page: 0,
      scopeUserId: null,
    });
  });

  it("narrows the rows it owns by the seeded scope", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const rows: readonly SessionTableRow[] = [
      ...ROWS,
      createSessionTableRowFixture({
        id: "ses-2",
        name: "agent/other-owner-row",
        user: { avatarUrl: null, id: OTHER_USER_ID, name: OTHER_USER_NAME },
      }),
    ];
    const { rerender } = render(
      <SessionsListSurfaceV2
        initialDateRange="all"
        initialScopeUserId={SCOPED_USER_ID}
        resolveOwnerName={resolveOwnerName}
        rows={rows}
        usage={undefined}
      />
    );

    expect(screen.getByText("agent/scoped-row")).toBeInTheDocument();
    expect(screen.queryByText("agent/other-owner-row")).toBeNull();

    fireEvent.click(screen.getByLabelText(SCOPE_CHIP_REMOVE_LABEL));
    rerender(
      <SessionsListSurfaceV2
        initialScopeUserId={SCOPED_USER_ID}
        resolveOwnerName={resolveOwnerName}
        rows={rows}
        usage={undefined}
      />
    );

    expect(screen.getByText("agent/other-owner-row")).toBeInTheDocument();
    expect(screen.getByText("agent/scoped-row")).toBeInTheDocument();
  });
});

const SESSION_ACTIVE_LABEL = artifactStatusLabel(
  sessionStatusView("status-label", SESSION_STATUS.ACTIVE)
);

/**
 * The champion `FilterPopover` trigger. The shared toolbar renders it once, in
 * its leading slot (list-surface-toolbar-layout.tsx), named "Filters"; its
 * text is the label, then the active count's badge value (FB-FS-02).
 */
function filterTrigger(): HTMLElement {
  return screen.getByLabelText(LIST_TOOLBAR_FILTER_LABEL);
}
