// @vitest-environment jsdom

import { PagedListLoading } from "@repo/app/shared/components/paged-list-loading";
import { ProductGridTableListSurface } from "@repo/app/shared/components/product-grid-table-v2";
import {
  usePagedListPages,
  usePagedListWalk,
} from "@repo/app/shared/hooks/use-paged-list-source";
import type { PagedListPage } from "@repo/app/shared/lib/paged-list-source";
import { createWrapper } from "@repo/app/shared/test-utils";
import { resolveGridColumnTracks } from "@repo/design-system/lib/grid-table-aria";
import { GridTableAfterRowProvider } from "@repo/design-system/lib/grid-table-v2-after-row";
import { LEAD_CELL_COLUMN_KEY } from "@repo/design-system/lib/grid-table-v2-rows";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock(
  import("@repo/app/shared/lib/list-near-end"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    nearEndOfList: () => false,
  })
);

type Row = { id: string };
type Page = PagedListPage<Row>;

const LOADING_LABEL = "Loading documents…";

function page(ids: readonly string[], nextCursor?: string): Page {
  return {
    items: ids.map((id) => ({ id })),
    hasMore: nextCursor !== undefined,
    ...(nextCursor === undefined ? {} : { nextCursor }),
  };
}

function MountedPagedList({
  readPage,
}: {
  readPage: (cursor: string | null) => Promise<Page>;
}) {
  const query = usePagedListPages({
    queryScope: ["paged-list-render-regression"],
    request: { list: "documents" },
    readPage,
    enabled: true,
  });
  const walk = usePagedListWalk(query, (row) => row.id);
  return (
    <>
      <button onClick={() => walk.refetch()} type="button">
        Refetch
      </button>
      <button onClick={() => walk.loadMore()} type="button">
        Load next page
      </button>
      <ProductGridTableListSurface
        pagedSource={{
          ...walk,
          queryIdentity: ["documents"],
          restoreKey: null,
          loadingLabel: LOADING_LABEL,
          gridTemplateColumns: "100px minmax(0, 1fr) 80px",
          columnIds: ["lead", "detail", "actions"],
          batchColumns: [],
        }}
        table={<div>{walk.rows.map((row) => row.id).join(", ")}</div>}
        toolbar={<div>Documents</div>}
      />
    </>
  );
}

describe("ISS-13699 AC-3 shared paged-list loading rows", () => {
  it("publishes the provided row index and roving cell inside a grid", () => {
    const getCellProps = vi.fn((columnKey: string) => ({
      "data-grid-cell": "" as const,
      onFocus: vi.fn(),
      onKeyDown: vi.fn(),
      tabIndex: columnKey === LEAD_CELL_COLUMN_KEY ? -1 : 0,
    }));
    render(
      <GridTableAfterRowProvider
        value={{
          ariaRowIndex: 7,
          columnTracks: resolveGridColumnTracks({
            dataColumnCount: 2,
            hasLeadingUtility: true,
          }),
          getCellProps,
          gridTemplateColumns: "36px 100px minmax(0, 1fr)",
          isNarrowList: false,
          rowId: "after-rows",
        }}
      >
        <PagedListLoading
          columnIds={["lead", "detail"]}
          label={LOADING_LABEL}
        />
      </GridTableAfterRowProvider>
    );

    const row = screen.getByText(LOADING_LABEL).closest('[role="row"]');
    expect(row).toHaveAttribute("aria-rowindex", "7");
    expect(row).toHaveAttribute("data-grid-row");
    expect(row).toHaveAttribute("data-grid-row-id", "after-rows");
    const cell = row?.querySelector('[role="gridcell"]');
    expect(cell).toHaveAttribute("aria-colindex", "2");
    expect(cell).toHaveAttribute("data-grid-cell");
    expect(getCellProps).toHaveBeenCalledOnce();
    expect(getCellProps).toHaveBeenCalledWith(LEAD_CELL_COLUMN_KEY);
    expect(cell).toHaveAttribute("tabindex", "-1");
  });

  it("hides append rows while a loaded walk is refetching", async () => {
    let resolveRefetch: ((value: Page) => void) | undefined;
    let delayRefetch = false;
    const readPage = vi.fn((cursor: string | null) => {
      if (delayRefetch && cursor === null) {
        return new Promise<Page>((resolve) => {
          resolveRefetch = resolve;
        });
      }
      return Promise.resolve(
        cursor === null ? page(["first"], "second") : page(["second"])
      );
    });
    render(<MountedPagedList readPage={readPage} />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => expect(screen.getByText("first")).toBeVisible());
    fireEvent.click(screen.getByRole("button", { name: "Load next page" }));
    await waitFor(() =>
      expect(screen.getByText("first, second")).toBeVisible()
    );

    delayRefetch = true;
    fireEvent.click(screen.getByRole("button", { name: "Refetch" }));
    await waitFor(() => expect(resolveRefetch).toBeTypeOf("function"));
    expect(screen.getByText("first, second")).toBeVisible();
    expect(screen.queryByText(LOADING_LABEL)).toBeNull();

    delayRefetch = false;
    await act(async () => resolveRefetch?.(page(["first"], "second")));
  });

  it("shows append rows while the next page is being fetched", async () => {
    let resolveNextPage: ((value: Page) => void) | undefined;
    const readPage = vi.fn((cursor: string | null) => {
      if (cursor !== null) {
        return new Promise<Page>((resolve) => {
          resolveNextPage = resolve;
        });
      }
      return Promise.resolve(page(["first"], "second"));
    });
    render(<MountedPagedList readPage={readPage} />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => expect(screen.getByText("first")).toBeVisible());
    fireEvent.click(screen.getByRole("button", { name: "Load next page" }));
    await waitFor(() => expect(resolveNextPage).toBeTypeOf("function"));
    expect(screen.getByText(LOADING_LABEL)).toBeVisible();
    const loading = screen
      .getByText(LOADING_LABEL)
      .closest('[aria-busy="true"]');
    expect(loading).not.toBeNull();
    expect(loading).toHaveAttribute("aria-busy", "true");
    expect(
      loading?.querySelector("[data-paged-list-loading-rows]")
    ).toHaveAttribute("aria-hidden", "true");
    expect(loading?.querySelectorAll('[role="gridcell"]')).toHaveLength(0);
    const placeholderRows = loading?.querySelectorAll<HTMLElement>(
      "[data-paged-list-loading-row]"
    );
    expect(placeholderRows).toHaveLength(6);
    for (const row of placeholderRows ?? []) {
      expect(row).toHaveClass("h-11");
      expect(row.firstElementChild).toHaveClass("pl-4");
      expect(row.style.gridTemplateColumns).toBe("100px minmax(0, 1fr) 80px");
      expect(row.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(3);
      expect(row.querySelectorAll(".paged-list-shimmer")).toHaveLength(3);
    }

    await act(async () => resolveNextPage?.(page(["second"])));
    await waitFor(() =>
      expect(screen.getByText("first, second")).toBeVisible()
    );
    expect(screen.queryByText(LOADING_LABEL)).toBeNull();
  });
});
