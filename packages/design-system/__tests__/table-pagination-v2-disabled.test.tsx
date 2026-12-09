import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TablePagination } from "../components/ui/table-pagination-v2";

const PREVIOUS = "Go to previous page";
const NEXT = "Go to next page";
const PAGE_NUMBER = /^\d+$/;

function renderMiddlePage(props: { disabled?: boolean } = {}) {
  const onPageChange = vi.fn();
  render(
    <TablePagination
      onPageChange={onPageChange}
      page={2}
      totalPages={5}
      {...props}
    />
  );
  return onPageChange;
}

function numberedPageLinks(): HTMLElement[] {
  return Array.from(
    screen
      .getByRole("navigation", { name: "pagination" })
      .querySelectorAll<HTMLElement>('[data-slot="pagination-link"]')
  ).filter((link) => PAGE_NUMBER.test(link.textContent ?? ""));
}

describe("TablePagination (v2) disabled", () => {
  it("marks every control aria-disabled and reports no page", () => {
    const onPageChange = renderMiddlePage({ disabled: true });

    const controls = [
      screen.getByLabelText(PREVIOUS),
      screen.getByLabelText(NEXT),
      ...numberedPageLinks(),
    ];
    expect(numberedPageLinks().map((link) => link.textContent)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
    ]);
    for (const control of controls) {
      expect(control).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(control);
    }
    expect(onPageChange).not.toHaveBeenCalled();
  });

  it("disables the rows-per-page select in the readout layout", () => {
    render(
      <TablePagination
        disabled
        onPageChange={vi.fn()}
        onPageSizeChange={vi.fn()}
        page={0}
        pageSize={25}
        readout="Showing 1-25 of 240"
        totalPages={10}
      />
    );

    expect(
      screen.getByRole("combobox", { name: "Rows per page" })
    ).toBeDisabled();
  });

  it("DT-34 dims each ellipsis of a locked strip as it dims the page numbers, and only while locked", () => {
    const pager = (disabled: boolean) => (
      <TablePagination
        disabled={disabled}
        onPageChange={vi.fn()}
        page={3}
        totalPages={10}
      />
    );
    const view = render(pager(true));
    const ellipses = () =>
      Array.from(
        screen
          .getByRole("navigation", { name: "pagination" })
          .querySelectorAll('[data-slot="pagination-ellipsis"]')
      );
    expect(ellipses()).toHaveLength(2);
    for (const ellipsis of ellipses()) {
      expect(ellipsis).toHaveClass("opacity-50");
    }
    for (const link of numberedPageLinks()) {
      expect(link).toHaveClass("opacity-50");
    }

    view.rerender(pager(false));

    expect(ellipses()).toHaveLength(2);
    for (const ellipsis of ellipses()) {
      expect(ellipsis).not.toHaveClass("opacity-50");
    }
  });

  it("keeps every control live when not disabled", () => {
    const onPageChange = renderMiddlePage();

    expect(screen.getByLabelText(PREVIOUS)).toHaveAttribute(
      "aria-disabled",
      "false"
    );
    for (const link of numberedPageLinks()) {
      expect(link).not.toHaveAttribute("aria-disabled");
    }

    fireEvent.click(screen.getByLabelText(NEXT));
    fireEvent.click(screen.getByText("5"));
    expect(onPageChange.mock.calls).toEqual([[3], [4]]);
  });

  it("renders the same markup for disabled={false} as for no prop", () => {
    const { container: omitted } = render(
      <TablePagination onPageChange={vi.fn()} page={2} totalPages={5} />
    );
    const { container: explicit } = render(
      <TablePagination
        disabled={false}
        onPageChange={vi.fn()}
        page={2}
        totalPages={5}
      />
    );

    expect(explicit.innerHTML).toBe(omitted.innerHTML);
  });
});
