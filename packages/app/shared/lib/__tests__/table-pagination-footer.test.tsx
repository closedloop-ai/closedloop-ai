import { buildTableRangeReadout } from "@repo/design-system/components/ui/table-page-size-select";
import { TablePaginationFooter } from "@repo/design-system/components/ui/table-pagination-footer";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const PREVIOUS_PAGE_LABEL = "Go to previous page";
const NEXT_PAGE_LABEL = "Go to next page";

describe("TablePaginationFooter", () => {
  it("announces the range readout as a live region", () => {
    render(
      <TablePaginationFooter
        onPageChange={vi.fn()}
        page={0}
        readout="Showing 1-25 of 240 tasks"
        totalPages={10}
      />
    );

    const readout = screen.getByRole("status");
    expect(readout).toHaveTextContent("Showing 1-25 of 240 tasks");
  });

  it("keeps the readout on a single page while dropping the controls", () => {
    render(
      <TablePaginationFooter
        onPageChange={vi.fn()}
        page={0}
        readout="Showing 1-12 of 12 tasks"
        totalPages={1}
      />
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "Showing 1-12 of 12 tasks"
    );
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("renders no live region at all when no readout is supplied", () => {
    render(
      <TablePaginationFooter onPageChange={vi.fn()} page={1} totalPages={8} />
    );

    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("navigation")).toBeInTheDocument();
  });

  it("renders the truncation note under the readout when supplied", () => {
    render(
      <TablePaginationFooter
        onPageChange={vi.fn()}
        page={0}
        readout="Showing 1-25 of 500 tasks"
        totalPages={20}
        truncationNote="Only the 500 most recently updated tasks are listed."
      />
    );

    expect(
      screen.getByText("Only the 500 most recently updated tasks are listed.")
    ).toBeInTheDocument();
  });

  it("keeps the shared border-t strip and merges a caller's padding override", () => {
    const { container } = render(
      <TablePaginationFooter
        className="shrink-0 px-2 py-2"
        onPageChange={vi.fn()}
        page={0}
        totalPages={4}
      />
    );

    const strip = container.firstElementChild;
    expect(strip).toHaveClass("overflow-x-auto");
    expect(strip).toHaveClass("shrink-0");
  });

  it("renders NO left group at all for a legacy caller", () => {
    const { container } = render(
      <TablePaginationFooter onPageChange={vi.fn()} page={1} totalPages={8} />
    );

    const strip = container.firstElementChild as HTMLElement;
    expect(strip.children).toHaveLength(1);
    expect(strip.firstElementChild).toContainElement(
      screen.getByRole("navigation")
    );
  });

  it("renders the rows-per-page control only when BOTH page-size props are wired", () => {
    const { rerender } = render(
      <TablePaginationFooter
        onPageChange={vi.fn()}
        page={0}
        pageSize={25}
        totalPages={10}
      />
    );
    expect(
      screen.queryByRole("combobox", { name: "Rows per page" })
    ).toBeNull();

    rerender(
      <TablePaginationFooter
        onPageChange={vi.fn()}
        onPageSizeChange={vi.fn()}
        page={0}
        pageSize={25}
        totalPages={10}
      />
    );
    expect(
      screen.getByRole("combobox", { name: "Rows per page" })
    ).toBeInTheDocument();
  });

  it("renders no pager for zero pages, even when asked to keep one", () => {
    render(
      <TablePaginationFooter
        onPageChange={vi.fn()}
        page={0}
        readout="No tasks"
        showPagerOnSinglePage
        totalPages={0}
      />
    );

    expect(screen.getByRole("status")).toHaveTextContent("No tasks");
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("keeps a one-page pager, both boundaries locked, when asked to", () => {
    const onPageChange = vi.fn();
    render(
      <TablePaginationFooter
        onPageChange={onPageChange}
        page={0}
        showPagerOnSinglePage
        totalPages={1}
      />
    );

    expect(screen.getByRole("navigation")).toBeInTheDocument();
    for (const label of [PREVIOUS_PAGE_LABEL, NEXT_PAGE_LABEL]) {
      const control = screen.getByLabelText(label);
      expect(control).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(control);
    }
    expect(onPageChange).not.toHaveBeenCalled();
  });

  it("locks every pager control and the page-size select when disabled", () => {
    const onPageChange = vi.fn();
    render(
      <TablePaginationFooter
        disabled
        onPageChange={onPageChange}
        onPageSizeChange={vi.fn()}
        page={1}
        pageSize={25}
        totalPages={3}
      />
    );

    const pageLinks = Array.from(
      screen
        .getByRole("navigation")
        .querySelectorAll<HTMLElement>('[data-slot="pagination-link"]')
    );
    expect(pageLinks).toHaveLength(5);
    for (const control of pageLinks) {
      expect(control).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(control);
    }
    expect(onPageChange).not.toHaveBeenCalled();
    expect(
      screen.getByRole("combobox", { name: "Rows per page" })
    ).toBeDisabled();
  });
});

describe("buildTableRangeReadout", () => {
  it("localizes every number in the range, not only the total", () => {
    expect(
      buildTableRangeReadout({
        noun: "sessions",
        page: 41,
        pageSize: 25,
        total: 12_550,
      })
    ).toBe("1,026–1,050 of 12,550 sessions");
  });

  it("returns null when there is nothing honest to say", () => {
    expect(
      buildTableRangeReadout({
        noun: "sessions",
        page: 0,
        pageSize: 25,
        total: 0,
      })
    ).toBeNull();
  });

  it("clamps a page index past the end instead of stating a range past the total", () => {
    expect(
      buildTableRangeReadout({
        noun: "sessions",
        page: 99,
        pageSize: 25,
        total: 30,
      })
    ).toBe("30–30 of 30 sessions");
  });
});

describe("buildTableRangeReadout — variable-height pages (ISS-4704)", () => {
  it("states the plan's own range instead of the page * pageSize stride", () => {
    expect(
      buildTableRangeReadout({
        noun: "issues",
        page: 1,
        pageSize: 50,
        range: { from: 39, to: 61 },
        total: 61,
      })
    ).toBe("39–61 of 61 issues");
  });

  it("still clamps the supplied end to the total", () => {
    expect(
      buildTableRangeReadout({
        noun: "issues",
        page: 0,
        pageSize: 50,
        range: { from: 1, to: 90 },
        total: 61,
      })
    ).toBe("1–61 of 61 issues");
  });

  it("derives the range from the stride when no plan range is supplied", () => {
    expect(
      buildTableRangeReadout({
        noun: "issues",
        page: 1,
        pageSize: 50,
        total: 61,
      })
    ).toBe("51–61 of 61 issues");
  });
});
