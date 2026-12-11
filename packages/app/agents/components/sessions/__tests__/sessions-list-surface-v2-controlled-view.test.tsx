import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import {
  DEFAULT_SESSION_FACET_FILTERS,
  type SessionFacetFilters,
} from "@repo/app/agents/lib/session-filter-adapter";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { sessionStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { EMPTY_TABLE_GROUPING } from "@repo/design-system/components/ui/table-toolbar-model";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createSessionTableRowFixture,
  SESSION_FIXTURE_NOW_MS,
} from "../session-list-fixtures";
import { SessionsListSurfaceV2 } from "../sessions-list-surface-v2";
import {
  EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
  type SessionsListViewState,
} from "../sessions-list-view-state";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const OWNER_NAME = "Pascoe Birchall";

const OWNER_ID = "user-pascoe";

const OWNER = { avatarUrl: null, id: OWNER_ID, name: OWNER_NAME };

const SHARED_OWNER_NAME = "Alex Chen";

const ROWS: readonly SessionTableRow[] = [
  createSessionTableRowFixture({
    id: "ses-1",
    name: "agent/first-row",
    user: OWNER,
  }),
  createSessionTableRowFixture({
    id: "ses-2",
    name: "agent/second-row",
    user: OWNER,
  }),
];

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

const NEXT_PAGE_LABEL = "Go to next page";

let restoreContainerWidth: (() => void) | null = null;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(SESSION_FIXTURE_NOW_MS);
});

afterEach(() => {
  vi.useRealTimers();
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

describe("SessionsListSurfaceV2 view state", () => {
  it("keeps its own view state when no controller is supplied", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    render(
      <SessionsListSurfaceV2 pageSize={1} rows={ROWS} usage={undefined} />
    );

    expect(screen.getByText("agent/first-row")).toBeInTheDocument();
    expect(screen.queryByText("agent/second-row")).toBeNull();

    fireEvent.click(screen.getByLabelText(NEXT_PAGE_LABEL));

    expect(screen.getByText("agent/second-row")).toBeInTheDocument();
    expect(screen.queryByText("agent/first-row")).toBeNull();
  });

  it("renders the controller's value and reports changes instead of applying them", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onChange = vi.fn();
    const { rerender } = render(
      <SessionsListSurfaceV2
        controlledView={{ value: BASE_VIEW, onChange }}
        pageSize={1}
        rows={ROWS}
        usage={undefined}
      />
    );

    expect(screen.getByText("agent/first-row")).toBeInTheDocument();
    expect(screen.queryByText("agent/second-row")).toBeNull();

    fireEvent.click(screen.getByLabelText(NEXT_PAGE_LABEL));

    expect(onChange).toHaveBeenCalledWith({ ...BASE_VIEW, page: 1 });
    expect(screen.getByText("agent/first-row")).toBeInTheDocument();
    expect(screen.queryByText("agent/second-row")).toBeNull();

    rerender(
      <SessionsListSurfaceV2
        controlledView={{ value: { ...BASE_VIEW, page: 1 }, onChange }}
        pageSize={1}
        rows={ROWS}
        usage={undefined}
      />
    );

    expect(screen.getByText("agent/second-row")).toBeInTheDocument();
    expect(screen.queryByText("agent/first-row")).toBeNull();
  });

  it("reports a filter clearing as one write, from the chip and from Clear all", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onChange = vi.fn();
    const filtered: SessionsListViewState = {
      ...BASE_VIEW,
      facets: withFacets({
        statuses: [SESSION_STATUS.ACTIVE],
        userIds: [OWNER_ID],
      }),
      page: 2,
    };
    render(
      <SessionsListSurfaceV2
        controlledView={{ value: filtered, onChange }}
        pageSize={1}
        rows={ROWS}
        usage={undefined}
      />
    );

    fireEvent.click(
      screen.getByLabelText(`Remove Status: ${SESSION_ACTIVE_LABEL} filter`)
    );

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({
      ...filtered,
      facets: withFacets({ userIds: [OWNER_ID] }),
      page: 0,
    });

    onChange.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));

    expect(onChange).toHaveBeenLastCalledWith({
      ...filtered,
      customFieldFilters: EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
      facets: DEFAULT_SESSION_FACET_FILTERS,
      page: 0,
      search: "",
    });
  });

  it("clears every value when one facet holds two of them", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onChange = vi.fn();
    const filtered: SessionsListViewState = {
      ...BASE_VIEW,
      facets: withFacets({
        statuses: [SESSION_STATUS.ACTIVE, SESSION_STATUS.ERROR],
      }),
      page: 2,
    };
    render(
      <SessionsListSurfaceV2
        controlledView={{ value: filtered, onChange }}
        pageSize={1}
        rows={ROWS}
        usage={undefined}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));

    expect(onChange).toHaveBeenLastCalledWith({
      ...BASE_VIEW,
      customFieldFilters: EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
      facets: DEFAULT_SESSION_FACET_FILTERS,
      page: 0,
      search: "",
    });
  });

  it("filters owners by id, so two people sharing a name stay distinct", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const rows: readonly SessionTableRow[] = [
      createSessionTableRowFixture({
        id: "ses-alex-a",
        name: "agent/alex-a-row",
        user: { avatarUrl: null, id: "user-alex-a", name: SHARED_OWNER_NAME },
      }),
      createSessionTableRowFixture({
        id: "ses-alex-b",
        name: "agent/alex-b-row",
        user: { avatarUrl: null, id: "user-alex-b", name: SHARED_OWNER_NAME },
      }),
    ];

    render(
      <SessionsListSurfaceV2
        controlledView={{
          value: {
            ...BASE_VIEW,
            facets: withFacets({ userIds: ["user-alex-a"] }),
          },
          onChange: vi.fn(),
        }}
        pageSize={10}
        rows={rows}
        usage={undefined}
      />
    );

    expect(screen.getByText("agent/alex-a-row")).toBeInTheDocument();
    expect(screen.queryByText("agent/alex-b-row")).toBeNull();
  });
});

const SESSION_ACTIVE_LABEL = artifactStatusLabel(
  sessionStatusView("status-label", SESSION_STATUS.ACTIVE)
);
