import { DEFAULT_SESSION_FACET_FILTERS } from "@repo/app/agents/lib/session-filter-adapter";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import { resolveListSurfacePagination } from "@repo/app/shared/lib/list-surface-pagination";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { EMPTY_TABLE_GROUPING } from "@repo/design-system/components/ui/table-toolbar-model";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import { SessionsListSurfaceV2 } from "../sessions-list-surface-v2";
import type { SessionsListViewState } from "../sessions-list-view-state";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

vi.mock("@repo/app/shared/lib/list-surface-pagination", async (original) => {
  const actual =
    await original<
      typeof import("@repo/app/shared/lib/list-surface-pagination")
    >();
  return {
    ...actual,
    resolveListSurfacePagination: vi.fn(actual.resolveListSurfacePagination),
  };
});

const REPRESENTATIVE_ROWS = 50;
const TOKEN_ROWS = 5;
const REPRESENTATIVE_COLUMN_IDS = [
  "status",
  "harness",
  "cost",
  "duration",
  "started",
  "lastActivity",
];

const MOUNT_RENDER_BUDGET = 1;

const TICK_RENDER_BUDGET = 1;

const PAGE_TURN_RENDER_BUDGET = 1;

const ONE_HOUR_MS = 60 * 60 * 1000;

const NOW = new Date("2026-05-20T18:00:00.000Z");

const VIEW: SessionsListViewState = {
  dateRange: DEFAULT_DATE_RANGE,
  facets: DEFAULT_SESSION_FACET_FILTERS,
  grouping: EMPTY_TABLE_GROUPING,
  page: 0,
  scopeUserId: null,
  search: "",
  sortBy: null,
  sortDir: "desc",
  visibleColumnIds: new Set(REPRESENTATIVE_COLUMN_IDS),
};

const renderPasses = vi.mocked(resolveListSurfacePagination);

let restoreContainerWidth: (() => void) | null = null;

beforeEach(() => {
  renderPasses.mockClear();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  cleanup();
  restoreContainerWidth?.();
  restoreContainerWidth = null;
  vi.useRealTimers();
});

function buildRows(count: number) {
  return Array.from({ length: count }, (_unused, index) =>
    createSessionTableRowFixture({
      id: `ses-${String(index).padStart(4, "0")}`,
      name: `agent/session-${index}`,
    })
  );
}

function surfaceAt(rowCount: number, view: SessionsListViewState = VIEW) {
  return (
    <SessionsListSurfaceV2
      controlledView={{
        onChange: () => {},
        value: view,
      }}
      rows={buildRows(rowCount)}
      selection={undefined}
      usage={undefined}
    />
  );
}

function mountSurface(rowCount: number) {
  restoreContainerWidth = stubContainerWidthPx(1440);
  return render(surfaceAt(rowCount));
}

describe("ISS-9556 — Sessions list render budget", () => {
  it("mounts a full page in the same render passes as a token one", () => {
    mountSurface(TOKEN_ROWS);
    const tokenPasses = renderPasses.mock.calls.length;
    expect(tokenPasses).toBe(MOUNT_RENDER_BUDGET);

    cleanup();
    restoreContainerWidth?.();
    renderPasses.mockClear();

    mountSurface(REPRESENTATIVE_ROWS);

    expect(renderPasses.mock.calls.length).toBe(tokenPasses);
    expect(renderPasses.mock.calls.length).toBe(MOUNT_RENDER_BUDGET);
  });

  it("spends one render pass on a page turn", () => {
    const { rerender } = mountSurface(REPRESENTATIVE_ROWS);
    renderPasses.mockClear();

    act(() => {
      rerender(surfaceAt(REPRESENTATIVE_ROWS, { ...VIEW, page: 1 }));
    });

    expect(renderPasses.mock.calls.length).toBe(PAGE_TURN_RENDER_BUDGET);
  });

  it("spends a fixed number of render passes on a date-window tick, and none between ticks", () => {
    mountSurface(REPRESENTATIVE_ROWS);
    renderPasses.mockClear();

    act(() => {
      vi.advanceTimersByTime(ONE_HOUR_MS);
    });
    expect(renderPasses.mock.calls.length).toBe(TICK_RENDER_BUDGET);

    renderPasses.mockClear();
    act(() => {
      vi.advanceTimersByTime(ONE_HOUR_MS / 2);
    });
    expect(renderPasses.mock.calls.length).toBe(0);
  });
});
