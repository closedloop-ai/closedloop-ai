import {
  GRID_TABLE_METRIC_BAND_TEST_ID,
  GRID_TABLE_PAGINATION_BAND_TEST_ID,
  GRID_TABLE_SCROLL_BAND_TEST_ID,
  GridTableListSurface,
  GridTableListSurfaceBandChrome,
  GridTableListSurfaceBulkFlow,
  GridTableListSurfaceBulkPlacement,
  GridTableListSurfaceMetricsPlacement,
  GridTableListSurfaceRootChrome,
  GridTableListSurfaceScrollChrome,
} from "@closedloop-ai/design-system/components/ui/grid-table-list-surface";
import { TableBulkActionBarInFlowContext } from "@closedloop-ai/design-system/lib/table-bulk-action-bar-layout";
import { render, screen } from "@testing-library/react";
import { useContext } from "react";
import { describe, expect, it } from "vitest";

function InFlowProbe() {
  return (
    <span data-in-flow={String(useContext(TableBulkActionBarInFlowContext))}>
      bulk
    </span>
  );
}

function bandOrder(root: HTMLElement): string[] {
  return [...root.children].map(
    (child) =>
      child.getAttribute("data-testid") ??
      child.getAttribute("data-band") ??
      child.textContent ??
      ""
  );
}

const slots = {
  metrics: <span>metrics</span>,
  pagination: <span>pager</span>,
  table: <span>rows</span>,
  toolbar: <span>toolbar</span>,
};

describe("GridTableListSurface layout defaults", () => {
  it("keeps the frame's own bands, classes and focusable root when no option is passed", () => {
    const { container } = render(
      <GridTableListSurface
        {...slots}
        bulkActions={<div data-band="bulk">bulk</div>}
        mode="expanded"
      />
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toBe("flex min-h-0 min-w-0 flex-col");
    expect(root.getAttribute("tabindex")).toBe("-1");
    expect((root.firstElementChild as HTMLElement).className).toBe(
      "min-w-0 border-b px-4 py-3"
    );
    expect(bandOrder(root)).toEqual([
      "toolbar",
      GRID_TABLE_METRIC_BAND_TEST_ID,
      GRID_TABLE_SCROLL_BAND_TEST_ID,
      "bulk",
      GRID_TABLE_PAGINATION_BAND_TEST_ID,
    ]);
    expect(screen.getByTestId(GRID_TABLE_SCROLL_BAND_TEST_ID).className).toBe(
      "scrollbar-overlay min-h-0 min-w-0 flex-1 overflow-auto [contain:paint]"
    );
  });

  it("puts the bulk rail in flow only in compact mode by default", () => {
    const { rerender } = render(
      <GridTableListSurface
        {...slots}
        bulkActions={<InFlowProbe />}
        mode="compact"
      />
    );
    expect(screen.getByText("bulk").dataset.inFlow).toBe("true");
    rerender(
      <GridTableListSurface
        {...slots}
        bulkActions={<InFlowProbe />}
        mode="expanded"
      />
    );
    expect(screen.getByText("bulk").dataset.inFlow).toBe("false");
  });
});

describe("GridTableListSurface bare bands with metrics in the scroller", () => {
  it("draws bare bands in order, metrics first in the scroller, and the host's root classes after the plain root's", () => {
    const { container } = render(
      <GridTableListSurface
        {...slots}
        beforeTable={<div data-band="announcer">announcer</div>}
        bulkActions={<InFlowProbe />}
        bulkFlow={GridTableListSurfaceBulkFlow.Floating}
        bulkPlacement={GridTableListSurfaceBulkPlacement.AfterPagination}
        className="overflow-hidden max-md:pb-14"
        metricsPlacement={GridTableListSurfaceMetricsPlacement.Scroller}
        mode="compact"
        paginationChrome={GridTableListSurfaceBandChrome.Bare}
        rootChrome={GridTableListSurfaceRootChrome.Plain}
        scrollChrome={GridTableListSurfaceScrollChrome.Contained}
        tableScrollMarker="data-layout-results"
        tableScrollTestId={null}
        toolbarChrome={GridTableListSurfaceBandChrome.Bare}
        trailing={<div data-band="dialogs">dialogs</div>}
      />
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toBe(
      "flex min-h-0 flex-1 flex-col overflow-hidden max-md:pb-14"
    );
    expect(root.hasAttribute("tabindex")).toBe(false);
    const scroller = root.querySelector("[data-layout-results]");
    expect(scroller?.className).toBe(
      "min-h-0 flex-1 overflow-auto [contain:paint]"
    );
    expect(scroller?.hasAttribute("data-testid")).toBe(false);
    expect(scroller?.firstElementChild?.textContent).toBe("metrics");
    expect(screen.queryByTestId(GRID_TABLE_METRIC_BAND_TEST_ID)).toBeNull();
    expect(screen.queryByTestId(GRID_TABLE_PAGINATION_BAND_TEST_ID)).toBeNull();
    expect(bandOrder(root)).toEqual([
      "toolbar",
      "announcer",
      "metricsrows",
      "pager",
      "bulk",
      "dialogs",
    ]);
    expect(screen.getByText("bulk").dataset.inFlow).toBe("false");
  });

  it("keeps a host's non-clipping root class and a visible scroller", () => {
    const { container } = render(
      <GridTableListSurface
        {...slots}
        className="overflow-visible"
        rootChrome={GridTableListSurfaceRootChrome.Plain}
        scrollChrome={GridTableListSurfaceScrollChrome.Visible}
        tableScrollTestId={null}
      />
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toBe(
      "flex min-h-0 flex-1 flex-col overflow-visible"
    );
    expect(root.children[2]?.className).toBe("min-h-0 flex-1 overflow-visible");
  });
});

describe("GridTableListSurface bulk band under the toolbar", () => {
  it("puts the bulk band under the toolbar with a plain scroller and no metrics or pagination", () => {
    const { container } = render(
      <GridTableListSurface
        bulkActions={<div data-band="bulk">bulk</div>}
        bulkPlacement={GridTableListSurfaceBulkPlacement.BeforeTable}
        rootChrome={GridTableListSurfaceRootChrome.Plain}
        scrollChrome={GridTableListSurfaceScrollChrome.Plain}
        table={<span>rows</span>}
        tableScrollTestId={null}
        toolbar={<span>toolbar</span>}
        toolbarChrome={GridTableListSurfaceBandChrome.Bare}
      />
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toBe("flex min-h-0 flex-1 flex-col");
    expect(bandOrder(root)).toEqual(["toolbar", "bulk", "rows"]);
    expect(root.children[2]?.className).toBe("min-h-0 flex-1 overflow-auto");
  });
});
