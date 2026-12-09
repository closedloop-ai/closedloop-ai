import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FeatureFlagAdapterProvider } from "../../feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../feature-flags/static-feature-flag-adapter";
import { useRetainedListPagination } from "../../hooks/use-retained-list-pagination";
import { TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY } from "../../lib/feature-flags";
import { ListSurfacePaginationFooter } from "../list-surface-pagination-footer";

const NEXT_PAGE = "Go to next page";

const RANGE_READOUT = (
  { from, to }: { from: number; to: number },
  total: number
) => `${from}-${to} of ${total}`;

function renderFooter(
  overrides: Partial<Parameters<typeof ListSurfacePaginationFooter>[0]> = {}
) {
  return render(
    <ListSurfacePaginationFooter
      formatRange={RANGE_READOUT}
      isPlaceholderPage={false}
      onPageChange={() => undefined}
      onPageSizeChange={() => undefined}
      page={0}
      pageSize={25}
      rowsOnPage={25}
      total={47}
      totalPages={2}
      {...overrides}
    />
  );
}

function heldReadout(): Element | null {
  return screen.getByRole("status").firstElementChild;
}

function RetainedFooter({
  cohortKey,
  isKnownTotal,
  ...props
}: Parameters<typeof ListSurfacePaginationFooter>[0] & {
  cohortKey: string;
  isKnownTotal: boolean;
}) {
  const retained = useRetainedListPagination({
    cohortKey,
    isKnownTotal,
    isPending: props.isPlaceholderPage,
    isPlaceholderPage: props.isPlaceholderPage,
    isReadError: false,
    pageSize: props.pageSize,
    showPagination: true,
    total: props.total,
    totalPages: props.totalPages,
  });
  return (
    <ListSurfacePaginationFooter
      {...props}
      total={retained.total}
      totalPages={retained.totalPages}
    />
  );
}

describe("ListSurfacePaginationFooter", () => {
  it("AC-1 AC-2 AC-3 AC-8 retains known numbered destinations and focus during a same-cohort pending page", () => {
    const props = {
      cohortKey: "sessions:seven-days:500",
      formatRange: RANGE_READOUT,
      isKnownTotal: true,
      isPlaceholderPage: false,
      onPageChange: vi.fn(),
      page: 0,
      pageSize: 500,
      rowsOnPage: 500,
      total: 1191,
      totalPages: 3,
    };
    const { rerender } = render(<RetainedFooter {...props} />);
    const lastPage = screen.getByRole("link", { name: "3" });
    lastPage.focus();

    rerender(
      <RetainedFooter
        {...props}
        isKnownTotal={false}
        isPlaceholderPage
        isRangeUnsettled
        page={1}
        total={500}
        totalPages={2}
      />
    );

    expect(screen.getByRole("link", { name: "3" })).toBe(lastPage);
    expect(lastPage).toHaveFocus();
    expect(lastPage).toHaveAttribute("aria-disabled", "true");
    expect(heldReadout()).toHaveClass("invisible");

    rerender(<RetainedFooter {...props} page={1} rowsOnPage={500} />);
    expect(screen.getByRole("link", { name: "3" })).toBe(lastPage);
    expect(screen.getByRole("status")).toHaveTextContent("501-1000 of 1191");
  });

  it.each([
    { pageSize: 500, total: 1191, totalPages: 3 },
    { pageSize: 25, total: 245, totalPages: 10 },
  ])(
    "AC-4 keeps $totalPages-page destinations over forward and reverse placeholder transitions",
    ({ pageSize, total, totalPages }) => {
      const props = {
        cohortKey: `same:${pageSize}`,
        formatRange: RANGE_READOUT,
        isKnownTotal: true,
        isPlaceholderPage: false,
        onPageChange: vi.fn(),
        page: 0,
        pageSize,
        rowsOnPage: pageSize,
        total,
        totalPages,
      };
      const { rerender } = render(<RetainedFooter {...props} />);
      const lastPage = String(totalPages);

      for (const page of [1, 2, 1, 0]) {
        rerender(
          <RetainedFooter
            {...props}
            isKnownTotal={false}
            isPlaceholderPage
            isRangeUnsettled
            page={page}
            total={0}
            totalPages={1}
          />
        );
        expect(
          screen.getByRole("link", { name: lastPage })
        ).toBeInTheDocument();
        expect(screen.getByLabelText(NEXT_PAGE)).toHaveAttribute(
          "aria-disabled",
          "true"
        );
        expect(heldReadout()).toHaveClass("invisible");

        rerender(<RetainedFooter {...props} page={page} />);
        expect(
          screen.getByRole("link", { name: lastPage })
        ).toBeInTheDocument();
      }
    }
  );

  it("AC-5 discards a prior page count for a changed cohort or page size", () => {
    const props = {
      cohortKey: "first-cohort",
      formatRange: RANGE_READOUT,
      isKnownTotal: true,
      isPlaceholderPage: false,
      onPageChange: vi.fn(),
      page: 0,
      pageSize: 25,
      rowsOnPage: 25,
      total: 245,
      totalPages: 10,
    };
    const { rerender } = render(<RetainedFooter {...props} />);
    rerender(
      <RetainedFooter
        {...props}
        cohortKey="filtered-cohort"
        isKnownTotal={false}
        isPlaceholderPage
        isRangeUnsettled
        total={0}
        totalPages={1}
      />
    );
    expect(screen.queryByRole("link", { name: "10" })).not.toBeInTheDocument();
    expect(heldReadout()).toHaveClass("invisible");

    rerender(
      <RetainedFooter
        {...props}
        isKnownTotal={false}
        isPlaceholderPage
        isRangeUnsettled
        pageSize={100}
        total={0}
        totalPages={1}
      />
    );
    expect(screen.queryByRole("link", { name: "10" })).not.toBeInTheDocument();
  });

  it("AC-5 keeps an initially unknown total unknown during pending", () => {
    render(
      <RetainedFooter
        cohortKey="never-settled"
        formatRange={RANGE_READOUT}
        isKnownTotal={false}
        isPlaceholderPage
        isRangeUnsettled
        onPageChange={() => undefined}
        page={0}
        pageSize={25}
        rowsOnPage={0}
        total={0}
        totalPages={1}
      />
    );
    expect(screen.queryByRole("link", { name: "3" })).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("offers one rows-per-page ladder, stated here and not by the surface", async () => {
    renderFooter();

    await userEvent.click(
      screen.getByRole("combobox", { name: "Rows per page" })
    );

    expect(
      screen.getAllByRole("option").map((option) => option.textContent)
    ).toStrictEqual(["25 / page", "50 / page", "100 / page"]);
  });

  it("states the caller's sentence over the range it derived", () => {
    renderFooter({ page: 1, rowsOnPage: 22 });

    expect(screen.getByRole("status")).toHaveTextContent("26-47 of 47");
  });

  it("says nothing while the rendered rows are a placeholder page, and pins the pager", () => {
    renderFooter({ isPlaceholderPage: true });

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByLabelText(NEXT_PAGE)).toHaveAttribute(
      "aria-disabled",
      "true"
    );
  });

  it("holds the last readout hidden through a placeholder page, so the pager keeps its place (ISS-13467 DT-32)", () => {
    const view = renderFooter({ page: 0 });
    const region = screen.getByRole("status");
    expect(region).toHaveTextContent("1-25 of 47");

    view.rerender(
      <ListSurfacePaginationFooter
        formatRange={RANGE_READOUT}
        isPlaceholderPage
        onPageChange={() => undefined}
        onPageSizeChange={() => undefined}
        page={1}
        pageSize={25}
        rowsOnPage={25}
        total={47}
        totalPages={2}
      />
    );

    expect(screen.getByRole("status")).toBe(region);
    expect(screen.getByText("1-25 of 47")).toHaveClass("invisible");
    expect(screen.getByLabelText(NEXT_PAGE)).toHaveAttribute(
      "aria-disabled",
      "true"
    );
  });

  it("keeps the page-number strip through a placeholder page that names the requested page (ISS-13467 DT-33)", () => {
    const pageNumbers = () =>
      screen
        .getAllByRole("link")
        .filter((link) => !link.hasAttribute("aria-label"))
        .map((link) => link.textContent);
    const props = {
      formatRange: RANGE_READOUT,
      onPageChange: () => undefined,
      onPageSizeChange: () => undefined,
      pageSize: 25,
      rowsOnPage: 25,
      total: 1704,
      totalPages: 69,
    };
    const view = render(
      <ListSurfacePaginationFooter
        {...props}
        isPlaceholderPage={false}
        page={0}
      />
    );
    expect(pageNumbers()).toEqual(["1", "2", "69"]);

    view.rerender(
      <ListSurfacePaginationFooter {...props} isPlaceholderPage page={1} />
    );

    expect(pageNumbers()).toEqual(["1", "2", "69"]);
    expect(screen.getByRole("link", { current: "page" })).toHaveTextContent(
      "2"
    );
  });

  it("says nothing while the range is unsettled but leaves the reader able to page", () => {
    renderFooter({ isRangeUnsettled: true });

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByLabelText(NEXT_PAGE)).toHaveAttribute(
      "aria-disabled",
      "false"
    );
  });

  it("withholds the rows-per-page control when the surface offers no handler", () => {
    renderFooter({ onPageSizeChange: undefined });

    expect(
      screen.queryByRole("combobox", { name: "Rows per page" })
    ).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("1-25 of 47");
  });

  it("pages from the index the readout describes", async () => {
    const onPageChange = vi.fn();
    renderFooter({ onPageChange });

    expect(screen.getByRole("status")).toHaveTextContent("1-25 of 47");
    await userEvent.click(screen.getByLabelText(NEXT_PAGE));

    expect(onPageChange).toHaveBeenCalledWith(1);
  });

  it("lets the surface withhold its sentence on a page with no rows", () => {
    renderFooter({
      formatRange: (range, total) =>
        range.to === 0 ? null : RANGE_READOUT(range, total),
      rowsOnPage: 0,
      total: 0,
      totalPages: 1,
    });

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByLabelText(NEXT_PAGE)).toBeInTheDocument();
  });

  it("states a caller's own sentence on that same empty page", () => {
    renderFooter({ rowsOnPage: 0, total: 0, totalPages: 1 });

    expect(screen.getByRole("status")).toHaveTextContent("0-0 of 0");
  });
});

describe("ListSurfacePaginationFooter rows-per-page ladder gate", () => {
  function renderGated(extendedLadderEnabled: boolean, pageSize: number) {
    return render(
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({
          enabledFlags: extendedLadderEnabled
            ? [TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY]
            : [],
        })}
      >
        <ListSurfacePaginationFooter
          formatRange={RANGE_READOUT}
          isPlaceholderPage={false}
          onPageChange={() => undefined}
          onPageSizeChange={() => undefined}
          page={0}
          pageSize={pageSize}
          rowsOnPage={pageSize}
          total={4000}
          totalPages={8}
        />
      </FeatureFlagAdapterProvider>
    );
  }

  async function openLadder() {
    await userEvent.click(
      screen.getByRole("combobox", { name: "Rows per page" })
    );
    return screen.getAllByRole("option").map((option) => option.textContent);
  }

  it("offers 250 and 500 once the gate is open", async () => {
    renderGated(true, 25);

    expect(await openLadder()).toStrictEqual([
      "25 / page",
      "50 / page",
      "100 / page",
      "250 / page",
      "500 / page",
    ]);
  });

  it("offers neither while the gate is closed", async () => {
    renderGated(false, 25);

    expect(await openLadder()).toStrictEqual([
      "25 / page",
      "50 / page",
      "100 / page",
    ]);
  });

  it("selects a large rung the surface is already paging at", () => {
    renderGated(true, 500);

    expect(
      screen.getByRole("combobox", { name: "Rows per page" })
    ).toHaveTextContent("500 / page");
  });
});
