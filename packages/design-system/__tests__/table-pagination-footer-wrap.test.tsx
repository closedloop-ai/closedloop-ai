import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TablePaginationFooter } from "../components/ui/table-pagination-footer";
import { TablePagination } from "../components/ui/table-pagination-v2";

describe("TablePaginationFooter wraps instead of scrolling from sm up (DT-39, VQA-R1)", () => {
  it("DT-39 stacks below sm and wraps its row from sm up, with a pager that grows from its content width", () => {
    render(
      <TablePaginationFooter
        onPageChange={() => undefined}
        onPageSizeChange={() => undefined}
        page={5}
        pageSize={25}
        readout="126–150 of 260"
        totalPages={11}
      />
    );

    const pager = screen.getByRole("navigation", { name: "pagination" });
    const strip = pager.parentElement;
    expect(strip).not.toBeNull();
    expect(strip).toHaveClass(
      "flex-col",
      "items-center",
      "sm:flex-row",
      "sm:flex-wrap",
      "sm:justify-between"
    );
    expect(pager).toHaveClass("min-w-0", "sm:w-auto", "sm:grow");
    expect(pager).not.toHaveClass("sm:min-w-max");
  });

  it("ISS-14620 puts the pager's controls on the strip's right edge from sm up", () => {
    render(
      <TablePaginationFooter
        onPageChange={() => undefined}
        page={1}
        readout="26–50 of 260"
        totalPages={11}
      />
    );

    const pager = screen.getByRole("navigation", { name: "pagination" });
    expect(pager).toHaveClass("justify-center", "sm:justify-end");
  });

  it("ISS-14620 keeps a pager with no readout or page-size group centered", () => {
    render(
      <TablePaginationFooter
        onPageChange={() => undefined}
        page={1}
        totalPages={11}
      />
    );

    const pager = screen.getByRole("navigation", { name: "pagination" });
    expect(pager).toHaveClass("justify-center");
    expect(pager).not.toHaveClass("sm:justify-end");
  });
});

describe("PaginationEllipsis contains its screen-reader text (DT-41, VQA-R2)", () => {
  it("DT-41 makes each ellipsis the positioned parent of its sr-only text", () => {
    render(
      <TablePagination
        onPageChange={() => undefined}
        page={5}
        totalPages={11}
      />
    );

    const pager = screen.getByRole("navigation", { name: "pagination" });
    const ellipses = [
      ...pager.querySelectorAll('[data-slot="pagination-ellipsis"]'),
    ];
    expect(ellipses).toHaveLength(2);
    for (const ellipsis of ellipses) {
      expect(ellipsis).toHaveClass("relative");
      const srText = ellipsis.querySelector(".sr-only");
      expect(srText?.textContent).toBe("More pages");
      expect(srText?.parentElement).toBe(ellipsis);
    }
  });
});
