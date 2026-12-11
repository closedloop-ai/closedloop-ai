import {
  DEFAULT_SESSION_FACET_FILTERS,
  type SessionFacetFilters,
} from "@repo/app/agents/lib/session-filter-adapter";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import {
  LIST_TOOLBAR_FILTER_LABEL,
  LIST_TOOLBAR_SEARCH_LABEL,
} from "@repo/app/shared/components/list-toolbar-copy";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import {
  EMPTY_TABLE_GROUPING,
  TableSavedViewScope,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createSessionTableRowFixture,
  SESSION_FIXTURE_NOW_MS,
} from "../session-list-fixtures";
import type {
  SessionsSavedView,
  SessionsSavedViewsController,
} from "../sessions-list-saved-views";
import {
  resolveSessionsFiltersActive,
  resolveSessionsRows,
} from "../sessions-list-surface-model";
import {
  SESSIONS_HISTORY_LIST_TEST_ID,
  SessionsListSurfaceV2,
} from "../sessions-list-surface-v2";
import {
  EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
  resolveSessionsSearchTerm,
  type SessionsListViewState,
} from "../sessions-list-view-state";
import { expandedToolbar } from "./sessions-toolbar-mount-harness";
import { renderWithFlags } from "./synced-sessions-table.test-helpers";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const FILTERED_EMPTY_COPY =
  "No sessions match the current filters. Try clearing or widening a filter.";

const GENUINELY_EMPTY_TITLE = "No sessions yet";

const SEARCH_TERM = "deploy";

const UNMATCHED_TERM = "zzz-no-such-session";

const VIEWS_TRIGGER = "Views";

const ROWS: readonly SessionTableRow[] = [
  createSessionTableRowFixture({
    branch: "fix/auth-guard",
    harness: "claude",
    id: "ses-1",
    model: "gpt-5.5",
    name: "agent/refactor-auth-guard",
    repo: "closedloop-ai/closedloop-ai",
  }),
  createSessionTableRowFixture({
    branch: "feat/pipeline",
    harness: "codex",
    id: "ses-2",
    model: "claude-opus-5",
    name: "agent/deploy-pipeline",
    repo: "closedloop-ai/closedloop-ai",
  }),
  createSessionTableRowFixture({
    branch: "chore/rename",
    harness: "claude",
    id: "ses-3",
    model: "gpt-5.5",
    name: "agent/rename-columns",
    repo: "closedloop-ai/design-system",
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
  search: "",
};

const BASE_VIEW_WITHOUT_SEARCH: SessionsListViewState = (() => {
  const withoutSearch = { ...BASE_VIEW };
  Reflect.deleteProperty(withoutSearch, "search");
  return withoutSearch;
})();

function clientRowIds(
  rows: readonly SessionTableRow[],
  search: string
): string[] {
  return resolveSessionsRows({
    customFieldFilters: EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
    dateRange: "all",
    facets: DEFAULT_SESSION_FACET_FILTERS,
    isServerDriven: false,
    rows,
    scopeUserId: null,
    search,
    sorts: [],
  }).sorted.map((row) => row.id);
}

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

describe("SessionsListSurfaceV2 search axis", () => {
  it("renders the filtered empty for a search that matched nothing, and the onboarding empty for an account that has none", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const { unmount } = render(
      <SessionsListSurfaceV2
        controlledView={{
          onChange: vi.fn(),
          totalRows: 0,
          value: { ...BASE_VIEW, search: UNMATCHED_TERM },
        }}
        rows={[]}
        usage={undefined}
      />
    );

    expect(screen.getByText(FILTERED_EMPTY_COPY)).toBeInTheDocument();
    expect(screen.queryByText(GENUINELY_EMPTY_TITLE)).toBeNull();

    expect(emptyStateClearFilters()).toBeInTheDocument();

    expect(filterTrigger()).toHaveTextContent(`${LIST_TOOLBAR_FILTER_LABEL}1`);

    unmount();
    render(
      <SessionsListSurfaceV2
        controlledView={{ onChange: vi.fn(), totalRows: 0, value: BASE_VIEW }}
        rows={[]}
        usage={undefined}
      />
    );

    expect(screen.getByText(GENUINELY_EMPTY_TITLE)).toBeInTheDocument();
    expect(screen.queryByText(FILTERED_EMPTY_COPY)).toBeNull();

    expect(filterTrigger()).toHaveTextContent(LIST_TOOLBAR_FILTER_LABEL);
    expect(filterTrigger()).not.toHaveTextContent(
      `${LIST_TOOLBAR_FILTER_LABEL}1`
    );
  });

  it("says a searched-away client list is filtered and offers the way out", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    render(
      <SessionsListSurfaceV2
        initialSearch={UNMATCHED_TERM}
        rows={ROWS}
        usage={undefined}
      />
    );

    expect(screen.getByText(FILTERED_EMPTY_COPY)).toBeInTheDocument();
    expect(screen.queryByText(GENUINELY_EMPTY_TITLE)).toBeNull();
    expect(emptyStateClearFilters()).toBeInTheDocument();
  });

  it("strips the search term through the empty state's own Clear filters", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onChange = vi.fn();
    const searched: SessionsListViewState = {
      ...BASE_VIEW,
      search: UNMATCHED_TERM,
    };
    render(
      <SessionsListSurfaceV2
        controlledView={{ onChange, totalRows: 0, value: searched }}
        rows={[]}
        usage={undefined}
      />
    );

    fireEvent.click(emptyStateClearFilters());

    expect(onChange).toHaveBeenLastCalledWith({
      ...searched,
      customFieldFilters: EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
      dateRange: DEFAULT_DATE_RANGE,
      facets: DEFAULT_SESSION_FACET_FILTERS,
      page: 0,
      scopeUserId: null,
      search: "",
    });
  });

  it("clears a live search term when a saved view is applied, whether or not it stored one", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const reported: string[] = [];

    const host = (
      <SavedViewHost
        onView={(view) => reported.push(view.search ?? "<absent>")}
        seed={{ ...BASE_VIEW, search: SEARCH_TERM }}
        views={[PRE_AXIS_VIEW, SEARCHED_VIEW]}
      />
    );

    const first = render(host);
    applySavedView(PRE_AXIS_VIEW.name);
    expect(reported.at(-1)).toBe("");
    first.unmount();

    reported.length = 0;
    render(host);
    applySavedView(SEARCHED_VIEW.name);
    expect(reported).not.toContain(UNMATCHED_TERM);
    expect(reported.at(-1)).toBe("");
  });

  it("counts a search term as an active filter in both arms and an empty one in neither", () => {
    const unsearched = {
      dateRange: DEFAULT_DATE_RANGE,
      facets: DEFAULT_SESSION_FACET_FILTERS,
      scopeUserId: null,
      search: "",
    };

    expect(
      resolveSessionsFiltersActive({
        customWindowActive: false,
        ...unsearched,
        isServerDriven: true,
        search: SEARCH_TERM,
      })
    ).toBe(true);
    expect(
      resolveSessionsFiltersActive({
        customWindowActive: false,
        ...unsearched,
        isServerDriven: false,
        search: SEARCH_TERM,
      })
    ).toBe(true);
    expect(
      resolveSessionsFiltersActive({
        customWindowActive: false,
        ...unsearched,
        isServerDriven: true,
      })
    ).toBe(false);
    expect(
      resolveSessionsFiltersActive({
        customWindowActive: false,
        ...unsearched,
        isServerDriven: false,
      })
    ).toBe(false);
  });

  it("resolves absent, empty and whitespace-only terms to the same nothing", () => {
    expect(resolveSessionsSearchTerm(undefined)).toBe("");
    expect(resolveSessionsSearchTerm("")).toBe("");
    expect(resolveSessionsSearchTerm("   ")).toBe("");
    expect(resolveSessionsSearchTerm("  deploy  ")).toBe(SEARCH_TERM);
  });

  it("keeps only the rows whose name, id or model contains the term", () => {
    expect(clientRowIds(ROWS, SEARCH_TERM)).toEqual(["ses-2"]);
    expect(clientRowIds(ROWS, "ses-3")).toEqual(["ses-3"]);
    expect(clientRowIds(ROWS, "claude-opus")).toEqual(["ses-2"]);

    expect(clientRowIds(ROWS, "DEPLOY")).toEqual(["ses-2"]);
    expect(clientRowIds(ROWS, UNMATCHED_TERM)).toEqual([]);

    expect(clientRowIds(ROWS, "")).toEqual(["ses-1", "ses-2", "ses-3"]);
  });

  it("keeps the rows whose harness, branch or repository contains the term", () => {
    expect(clientRowIds(ROWS, "codex")).toEqual(["ses-2"]);
    expect(clientRowIds(ROWS, "chore/rename")).toEqual(["ses-3"]);
    expect(clientRowIds(ROWS, "design-system")).toEqual(["ses-3"]);

    expect(clientRowIds(ROWS, "CODEX")).toEqual(["ses-2"]);

    expect(clientRowIds(ROWS, "closedloop-ai/closedloop-ai")).toEqual([
      "ses-1",
      "ses-2",
    ]);
  });

  it("does not match a term that only spans the seam between two fields", () => {
    expect(clientRowIds(ROWS, "ses-2")).toEqual(["ses-2"]);
    expect(clientRowIds(ROWS, "codex")).toEqual(["ses-2"]);
    expect(clientRowIds(ROWS, "ses-2codex")).toEqual([]);
  });

  it("leaves a server-driven page untouched however narrow the term", () => {
    const result = resolveSessionsRows({
      customFieldFilters: EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
      dateRange: "all",
      facets: DEFAULT_SESSION_FACET_FILTERS,
      isServerDriven: true,
      rows: ROWS,
      scopeUserId: null,
      search: UNMATCHED_TERM,
      sorts: [],
    });

    expect(result.sorted.map((row) => row.id)).toEqual([
      "ses-1",
      "ses-2",
      "ses-3",
    ]);
  });

  it("chips an active search and reports its removal as one settled state", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onChange = vi.fn();
    const searched: SessionsListViewState = {
      ...BASE_VIEW,
      facets: withFacets({ userIds: ["user-pascoe"] }),
      page: 2,
      search: SEARCH_TERM,
    };
    render(
      <SessionsListSurfaceV2
        controlledView={{ onChange, totalRows: 100, value: searched }}
        rows={[ROWS[1] as SessionTableRow]}
        usage={undefined}
      />
    );

    fireEvent.click(
      screen.getByLabelText(`Remove Search: ${SEARCH_TERM} filter`)
    );

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({
      ...searched,
      page: 0,
      search: "",
    });

    onChange.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));

    expect(onChange).toHaveBeenLastCalledWith({
      ...searched,
      customFieldFilters: EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
      facets: DEFAULT_SESSION_FACET_FILTERS,
      page: 0,
      search: "",
    });
  });
});

/**
 * ISS-13102 (operator ruling, 2026-10-26): the Sessions toolbar has no search
 * box, even while a term the Desktop
 * Labs search wrote is narrowing the list (that term keeps its chip).
 */
describe("SessionsListSurfaceV2 toolbar search box", () => {
  it("renders no search box", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    renderWithFlags(
      <SessionsListSurfaceV2
        controlledView={{
          onChange: vi.fn(),
          totalRows: ROWS.length,
          value: { ...BASE_VIEW, search: SEARCH_TERM },
        }}
        rows={ROWS}
        usage={undefined}
      />,
      []
    );

    expect(
      screen.getByTestId(SESSIONS_HISTORY_LIST_TEST_ID)
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: LIST_TOOLBAR_SEARCH_LABEL })
    ).toBeNull();
  });
});

function emptyStateClearFilters(): HTMLElement {
  return within(screen.getByTestId(SESSIONS_HISTORY_LIST_TEST_ID)).getByRole(
    "button",
    { name: "Clear filters" }
  );
}

const PRE_AXIS_VIEW: SessionsSavedView = {
  id: "pre-axis",
  name: "Pre-axis view",
  scope: TableSavedViewScope.Personal,
  value: BASE_VIEW_WITHOUT_SEARCH,
};

const SEARCHED_VIEW: SessionsSavedView = {
  id: "searched",
  name: "Searched view",
  scope: TableSavedViewScope.Personal,
  value: { ...BASE_VIEW, search: UNMATCHED_TERM },
};

function SavedViewHost({
  onView,
  seed,
  views,
}: {
  onView: (view: SessionsListViewState) => void;
  seed: SessionsListViewState;
  views: readonly SessionsSavedView[];
}) {
  const [view, setView] = useState(seed);
  const savedViews: SessionsSavedViewsController = {
    activeViewId: null,
    onSave: () => undefined,
    views,
  };
  return (
    <SessionsListSurfaceV2
      controlledView={{
        onChange: (next) => {
          onView(next);
          setView(next);
        },
        value: view,
      }}
      rows={ROWS}
      savedViews={savedViews}
      usage={undefined}
    />
  );
}

/**
 * Radix opens on `pointerdown`, not `click`. The shared toolbar mounts its wide
 * and narrow clusters side by side and CSS hides one, so the trigger is read
 * from the wide cluster jsdom cannot hide.
 */
function applySavedView(viewName: string) {
  fireEvent.pointerDown(
    expandedToolbar().getByRole("button", { name: VIEWS_TRIGGER }),
    {
      button: 0,
      ctrlKey: false,
    }
  );
  fireEvent.click(screen.getByRole("menuitem", { name: viewName }));
}

function withFacets(
  selection: Partial<SessionFacetFilters>
): SessionFacetFilters {
  return { ...DEFAULT_SESSION_FACET_FILTERS, ...selection };
}

/**
 * The champion `FilterPopover` trigger. The shared toolbar renders it once, in
 * its leading slot (list-surface-toolbar-layout.tsx), named "Filters"; its
 * text is the label, then the active count's badge value (FB-FS-02).
 */
function filterTrigger(): HTMLElement {
  return screen.getByLabelText(LIST_TOOLBAR_FILTER_LABEL);
}
