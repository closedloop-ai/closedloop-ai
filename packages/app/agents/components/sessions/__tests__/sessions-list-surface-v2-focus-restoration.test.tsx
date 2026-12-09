import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import {
  EMPTY_TABLE_GROUPING,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import {
  rovingTabStop,
  rowIdOfTabStop,
} from "@repo/design-system/test/grid-roving-tab-stop";
import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_DATE_RANGE } from "../../../../shared/lib/format-utils";
import { DEFAULT_SESSION_FACET_FILTERS } from "../../../lib/session-filter-adapter";
import {
  isSessionsListReadPending,
  SessionsListReadState,
} from "../../../lib/sessions-list-read-state";
import { SESSIONS_STATUS_COLUMN_ID } from "../../../lib/sessions-table-columns";
import {
  createSessionTableRowFixture,
  SESSION_FIXTURE_NOW_MS,
} from "../session-list-fixtures";
import { SessionsListSurfaceV2 } from "../sessions-list-surface-v2";
import type { SessionsListViewState } from "../sessions-list-view-state";
import {
  rememberOpenedSessionRow,
  takeOpenedSessionRow,
} from "../use-sessions-focus-restoration";
import { renderWithFlags } from "./synced-sessions-table.test-helpers";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const FIRST_ROW_NAME = "agent/first-row";
const SECOND_ROW_NAME = "agent/second-row";

const ROWS: readonly SessionTableRow[] = [
  createSessionTableRowFixture({ id: "ses-1", name: FIRST_ROW_NAME }),
  createSessionTableRowFixture({ id: "ses-2", name: SECOND_ROW_NAME }),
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

const OPEN: readonly string[] = [];
let restoreContainerWidth: (() => void) | null = null;

function surface(page: number, pageSize: number) {
  return (
    <SessionsListSurfaceV2
      controlledView={{
        value: { ...BASE_VIEW, page },
        onChange: () => undefined,
      }}
      getSessionHref={(row) => `/sessions/${row.id}`}
      pageSize={pageSize}
      rows={ROWS}
      usage={undefined}
    />
  );
}

function renderWholeList(enabledFlags: readonly string[]) {
  return renderWithFlags(surface(0, ROWS.length), [...enabledFlags]);
}

function renderPaged(enabledFlags: readonly string[]) {
  const result = renderWithFlags(surface(0, 1), [...enabledFlags]);
  return { ...result, turnPage: () => result.rerender(surface(1, 1)) };
}

function serverDrivenSurface({
  grouped = false,
  isPlaceholderPage = false,
  page,
  readState,
  rows,
  scopeUserId = null,
  totalRows,
}: {
  grouped?: boolean;
  isPlaceholderPage?: boolean;
  page: number;
  readState: SessionsListReadState;
  rows: readonly SessionTableRow[];
  scopeUserId?: string | null;
  totalRows?: number;
}) {
  return (
    <SessionsListSurfaceV2
      controlledView={{
        onChange: () => undefined,
        readState,
        value: {
          ...BASE_VIEW,
          grouping: grouped
            ? {
                ...EMPTY_TABLE_GROUPING,
                primary: {
                  fieldId: SESSIONS_STATUS_COLUMN_ID,
                  order: TableGroupOrder.Ascending,
                  showEmptyGroups: false,
                },
              }
            : EMPTY_TABLE_GROUPING,
          page,
          scopeUserId,
        },
        ...(totalRows === undefined ? {} : { totalRows }),
      }}
      getSessionHref={(row) => `/sessions/${row.id}`}
      isPending={isSessionsListReadPending(readState)}
      isPlaceholderPage={isPlaceholderPage}
      pageSize={ROWS.length}
      rows={rows}
      usage={undefined}
    />
  );
}

beforeEach(() => {
  takeOpenedSessionRow();
  restoreContainerWidth = stubContainerWidthPx(1440);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(SESSION_FIXTURE_NOW_MS);
});

afterEach(() => {
  vi.useRealTimers();
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

describe("Sessions list focus restoration, page turn", () => {
  it.each([false, true])(
    "AC-1 AC-3 AC-5 AC-8 keeps the third destination through pending, failure and retry, grouped=%s",
    (grouped) => {
      const settled = serverDrivenSurface({
        grouped,
        page: 0,
        readState: SessionsListReadState.Settled,
        rows: ROWS,
        totalRows: 6,
      });
      const { rerender } = renderWithFlags(settled, [...OPEN]);
      const lastPage = screen.getByRole("link", { name: "3" });
      act(() => lastPage.focus());

      rerender(
        serverDrivenSurface({
          grouped,
          isPlaceholderPage: true,
          page: 1,
          readState: SessionsListReadState.Placeholder,
          rows: ROWS,
        })
      );

      expect(screen.getByRole("link", { name: "3" })).toBe(lastPage);
      expect(lastPage).toHaveFocus();
      expect(lastPage).toHaveAttribute("aria-disabled", "true");

      rerender(
        serverDrivenSurface({
          grouped,
          page: 1,
          readState: SessionsListReadState.Error,
          rows: [],
        })
      );
      expect(screen.queryByRole("link", { name: "3" })).not.toBeInTheDocument();

      rerender(
        serverDrivenSurface({
          grouped,
          page: 1,
          readState: SessionsListReadState.Loading,
          rows: [],
        })
      );
      expect(screen.getByRole("link", { name: "3" })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "3" })).toHaveAttribute(
        "aria-disabled",
        "true"
      );

      rerender(
        serverDrivenSurface({
          grouped,
          isPlaceholderPage: true,
          page: 0,
          readState: SessionsListReadState.Placeholder,
          rows: ROWS,
          scopeUserId: "another-user",
        })
      );
      expect(screen.queryByRole("link", { name: "3" })).not.toBeInTheDocument();
    }
  );

  it("AC-12 clears a known pager after Unavailable before another pending read", () => {
    const { rerender } = renderWithFlags(
      serverDrivenSurface({
        page: 0,
        readState: SessionsListReadState.Settled,
        rows: ROWS,
        totalRows: 6,
      }),
      [...OPEN]
    );
    expect(screen.getByRole("link", { name: "3" })).toBeVisible();

    rerender(
      serverDrivenSurface({
        page: 1,
        readState: SessionsListReadState.Unavailable,
        rows: [],
      })
    );
    expect(screen.queryByRole("navigation", { name: "pagination" })).toBeNull();

    rerender(
      serverDrivenSurface({
        page: 1,
        readState: SessionsListReadState.Loading,
        rows: [],
      })
    );
    expect(screen.queryByRole("link", { name: "3" })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "pagination" })).toBeNull();
  });

  it("takes focus back into the grid when the gate is open", () => {
    const { turnPage } = renderPaged(OPEN);
    const leftBehind = rovingTabStop();
    act(() => leftBehind.focus());
    expect(document.activeElement).toBe(leftBehind);

    turnPage();

    expect(screen.getByText(SECOND_ROW_NAME)).toBeInTheDocument();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(rovingTabStop());
  });
});

describe("Sessions list focus restoration, returning to the list", () => {
  it("resumes the roving tab stop on the row the reader opened", () => {
    rememberOpenedSessionRow("ses-2");

    renderWholeList(OPEN);

    expect(rowIdOfTabStop()).toBe("ses-2");
  });

  it("records the row from the link the reader actually activates", () => {
    const { unmount } = renderWholeList(OPEN);
    fireEvent.click(screen.getByText(SECOND_ROW_NAME));
    unmount();

    renderWholeList(OPEN);

    expect(rowIdOfTabStop()).toBe("ses-2");
  });

  it("does not record a row from a modifier-click that opens a new tab", () => {
    const { unmount } = renderWholeList(OPEN);
    fireEvent.click(screen.getByText(SECOND_ROW_NAME), { metaKey: true });
    unmount();

    renderWholeList(OPEN);

    expect(rowIdOfTabStop()).toBe("ses-1");
  });

  it("keeps the resume when an out-of-range page is clamped onto the reader's row", () => {
    rememberOpenedSessionRow("ses-2");

    const { rerender } = renderWithFlags(
      serverDrivenSurface({
        page: 5,
        readState: SessionsListReadState.Loading,
        rows: [],
      }),
      [...OPEN]
    );

    const settled = {
      readState: SessionsListReadState.Settled,
      rows: ROWS,
      totalRows: ROWS.length,
    };
    rerender(serverDrivenSurface({ ...settled, page: 5 }));
    rerender(serverDrivenSurface({ ...settled, page: 0 }));

    expect(rowIdOfTabStop()).toBe("ses-2");
  });

  it("falls back to the entry cell when the opened row is not on this page", () => {
    rememberOpenedSessionRow("ses-2");

    renderPaged(OPEN);

    expect(screen.queryByText(SECOND_ROW_NAME)).toBeNull();
    expect(rowIdOfTabStop()).toBe("ses-1");
  });
});
