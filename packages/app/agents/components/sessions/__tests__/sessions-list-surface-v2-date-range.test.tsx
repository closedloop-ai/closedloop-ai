import { DEFAULT_SESSION_FACET_FILTERS } from "@repo/app/agents/lib/session-filter-adapter";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import type { DateRange } from "@repo/app/shared/lib/format-utils";
import {
  DATE_RANGE_LABELS,
  DEFAULT_DATE_RANGE,
} from "@repo/app/shared/lib/format-utils";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionTableRowFixture, DAY_MS } from "../session-list-fixtures";
import { SESSIONS_FILTERED_EMPTY_TITLE } from "../sessions-empty-state";
import {
  resolveSessionsFiltersActive,
  resolveSessionsRows,
} from "../sessions-list-surface-model";
import { SessionsListSurfaceV2 } from "../sessions-list-surface-v2";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const NOW_ISO = "2026-06-15T12:00:00.000Z";

const WINDOW_START_ISO: Record<"7d" | "30d" | "90d", string> = {
  "7d": "2026-06-09T00:00:00.000Z",
  "30d": "2026-05-17T00:00:00.000Z",
  "90d": "2026-03-18T00:00:00.000Z",
};

const MS = 1;

function rowStartedAt(id: string, startedAtIso: string): SessionTableRow {
  return createSessionTableRowFixture({
    id,
    name: id,
    startedAtMs: Date.parse(startedAtIso),
  });
}

function clientRows(
  rows: readonly SessionTableRow[],
  dateRange: DateRange
): string[] {
  return resolveSessionsRows({
    customFieldFilters: new Map(),
    dateRange,
    facets: DEFAULT_SESSION_FACET_FILTERS,
    isServerDriven: false,
    rows,
    scopeUserId: null,
    search: "",
    sorts: [],
  }).sorted.map((row) => row.id);
}

describe("SessionsListSurfaceV2 client-side date range", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW_ISO));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps a session that began inside the window and drops one that began before it", () => {
    const inside = rowStartedAt("inside", "2026-06-14T09:00:00.000Z");
    const outside = rowStartedAt("outside", "2026-06-01T09:00:00.000Z");

    expect(clientRows([inside, outside], "7d")).toEqual(["inside"]);
  });

  it("includes a session starting exactly on the boundary and excludes one 1ms before", () => {
    const boundaryMs = Date.parse(WINDOW_START_ISO["7d"]);
    const onBoundary = createSessionTableRowFixture({
      id: "on-boundary",
      startedAtMs: boundaryMs,
    });
    const justBefore = createSessionTableRowFixture({
      id: "just-before",
      startedAtMs: boundaryMs - MS,
    });

    expect(clientRows([onBoundary, justBefore], "7d")).toEqual(["on-boundary"]);
  });

  it.each([
    { range: "7d" as const },
    { range: "30d" as const },
    { range: "90d" as const },
  ])("applies the $range window rather than a fixed lookback", ({ range }) => {
    const boundaryMs = Date.parse(WINDOW_START_ISO[range]);
    const inside = createSessionTableRowFixture({
      id: "inside",
      startedAtMs: boundaryMs + MS,
    });
    const outside = createSessionTableRowFixture({
      id: "outside",
      startedAtMs: boundaryMs - MS,
    });

    expect(clientRows([inside, outside], range)).toEqual(["inside"]);
  });

  it("applies no date bound at all under the unbounded range", () => {
    const ancient = rowStartedAt("ancient", "1999-01-01T00:00:00.000Z");
    const recent = rowStartedAt("recent", "2026-06-14T09:00:00.000Z");

    expect(clientRows([ancient, recent], "all")).toEqual(["ancient", "recent"]);
    expect(clientRows([ancient, recent], DEFAULT_DATE_RANGE)).toEqual([
      "recent",
    ]);
  });

  it("keeps a row with no start instant rather than windowing it away", () => {
    const unknownStart = createSessionTableRowFixture({
      id: "unknown-start",
      startedAtMs: null,
      startedLabel: null,
    });
    const outside = rowStartedAt("outside", "2026-06-01T09:00:00.000Z");

    expect(clientRows([unknownStart, outside], "7d")).toEqual([
      "unknown-start",
    ]);
  });

  it("keeps a future-dated session inside a bounded window", () => {
    const future = rowStartedAt("future", "2027-01-01T00:00:00.000Z");

    expect(clientRows([future], "7d")).toEqual(["future"]);
  });

  it("leaves a server-driven page untouched however narrow the range", () => {
    const ancient = rowStartedAt("ancient", "1999-01-01T00:00:00.000Z");

    const result = resolveSessionsRows({
      customFieldFilters: new Map(),
      dateRange: "7d",
      facets: DEFAULT_SESSION_FACET_FILTERS,
      isServerDriven: true,
      rows: [ancient],
      scopeUserId: null,
      search: "",
      sorts: [],
    });

    expect(result.sorted.map((row) => row.id)).toEqual(["ancient"]);
  });

  it("reports a non-default window as an active filter on the client surface", () => {
    const activeArgs = {
      facets: DEFAULT_SESSION_FACET_FILTERS,
      isServerDriven: false,
      scopeUserId: null,
      search: "",
    };

    expect(
      resolveSessionsFiltersActive({
        customWindowActive: false,
        ...activeArgs,
        dateRange: "90d",
      })
    ).toBe(true);
    expect(
      resolveSessionsFiltersActive({
        customWindowActive: false,
        ...activeArgs,
        dateRange: DEFAULT_DATE_RANGE,
      })
    ).toBe(false);
  });

  it("renders rows for the range the surface has selected, not the default one", () => {
    const restoreContainerWidth = stubContainerWidthPx(1440);
    try {
      render(
        <SessionsListSurfaceV2
          initialDateRange="90d"
          rows={[
            rowStartedAt("agent/in-7d", "2026-06-14T09:00:00.000Z"),
            rowStartedAt("agent/only-in-90d", "2026-04-01T09:00:00.000Z"),
            rowStartedAt("agent/outside-90d", "2026-01-04T09:00:00.000Z"),
          ]}
          usage={undefined}
        />
      );

      expect(screen.getByText("agent/in-7d")).toBeInTheDocument();
      expect(screen.getByText("agent/only-in-90d")).toBeInTheDocument();
      expect(screen.queryByText("agent/outside-90d")).toBeNull();
    } finally {
      restoreContainerWidth();
    }
  });

  it("drops a row that ages out of the window without any input changing", () => {
    const restoreContainerWidth = stubContainerWidthPx(1440);
    try {
      const rows = [rowStartedAt("agent/ages-out", "2026-06-09T06:00:00.000Z")];

      render(
        <SessionsListSurfaceV2
          initialDateRange="7d"
          rows={rows}
          usage={undefined}
        />
      );

      expect(screen.getByText("agent/ages-out")).toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(3 * DAY_MS);
      });

      expect(screen.queryByText("agent/ages-out")).toBeNull();
    } finally {
      restoreContainerWidth();
    }
  });

  it("says the list is filtered, not empty, when the default window hides every row", () => {
    const restoreContainerWidth = stubContainerWidthPx(1440);
    try {
      const olderThanDefaultWindow = [
        rowStartedAt("agent/old-row", "2026-01-04T09:00:00.000Z"),
      ];

      const { unmount } = render(
        <SessionsListSurfaceV2
          initialDateRange={DEFAULT_DATE_RANGE}
          rows={olderThanDefaultWindow}
          usage={undefined}
        />
      );

      expect(screen.getByText(DATE_RANGE_EMPTY_COPY)).toBeInTheDocument();
      expect(screen.queryByText(GENUINELY_EMPTY_TITLE)).toBeNull();

      unmount();
      render(
        <SessionsListSurfaceV2
          initialDateRange="all"
          rows={olderThanDefaultWindow}
          usage={undefined}
        />
      );

      expect(screen.getByText("agent/old-row")).toBeInTheDocument();
      expect(screen.queryByText(SESSIONS_FILTERED_EMPTY_TITLE)).toBeNull();
    } finally {
      restoreContainerWidth();
    }
  });

  it("windows on the current instant when the range moves from all to bounded", () => {
    const restoreContainerWidth = stubContainerWidthPx(1440);
    try {
      render(
        <SessionsListSurfaceV2
          initialDateRange="all"
          rows={[
            rowStartedAt("agent/stale-window", "2026-06-10T09:00:00.000Z"),
          ]}
          usage={undefined}
        />
      );

      expect(screen.getByText("agent/stale-window")).toBeInTheDocument();

      vi.setSystemTime(new Date("2026-06-20T12:00:00.000Z"));
      fireEvent.click(screen.getByLabelText(DATE_RANGE_LABELS["7d"]));

      expect(screen.queryByText("agent/stale-window")).toBeNull();
      fireEvent.click(screen.getByLabelText(DATE_RANGE_LABELS["30d"]));
      expect(screen.getByText("agent/stale-window")).toBeInTheDocument();
    } finally {
      restoreContainerWidth();
    }
  });
});

const DATE_RANGE_EMPTY_COPY =
  "No sessions were active in the selected date range.";

const GENUINELY_EMPTY_TITLE = "No sessions yet";
