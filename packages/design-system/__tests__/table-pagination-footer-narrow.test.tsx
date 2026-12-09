import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TablePaginationFooter } from "../components/ui/table-pagination-footer";
import { TablePagination } from "../components/ui/table-pagination-v2";

describe("TablePaginationFooter at narrow widths (ISS-14215)", () => {
  it("gives the pager shrink-below-sm and wrapping classes, with Previous and Next inside the wrapping list", () => {
    render(
      <TablePaginationFooter
        onPageChange={() => undefined}
        page={0}
        readout="Showing 1-25 of 13,664 issues"
        totalPages={547}
      />
    );

    const pager = screen.getByRole("navigation", { name: "pagination" });
    expect(pager.classList.contains("min-w-max")).toBe(false);
    expect(pager.classList.contains("min-w-0")).toBe(true);
    expect(pager.classList.contains("sm:min-w-max")).toBe(false);
    expect(pager.classList.contains("sm:w-auto")).toBe(true);
    expect(pager.classList.contains("sm:grow")).toBe(true);
    const controls = pager.querySelector('[data-slot="pagination-content"]');
    expect(controls?.className).toContain("flex-wrap");
    expect(
      controls?.contains(screen.getByRole("link", { name: "Go to next page" }))
    ).toBe(true);
    expect(
      controls?.contains(
        screen.getByRole("link", { name: "Go to previous page" })
      )
    ).toBe(true);
  });

  it("DT-37 gives Previous and Next the narrow-arrow padding below sm", () => {
    render(
      <TablePagination
        onPageChange={() => undefined}
        page={5}
        totalPages={11}
      />
    );

    for (const name of ["Go to previous page", "Go to next page"]) {
      expect(screen.getByRole("link", { name })).toHaveClass(
        "max-sm:has-[>svg]:px-2.5"
      );
    }
  });

  it("puts a wrapped line on the nav's edge, including one the caller's className moved", () => {
    render(
      <TablePagination
        className="justify-start sm:justify-end"
        onPageChange={() => undefined}
        page={0}
        totalPages={547}
      />
    );

    const pager = screen.getByRole("navigation", { name: "pagination" });
    const controls = pager.querySelector('[data-slot="pagination-content"]');
    expect(controls?.classList.contains("justify-[inherit]")).toBe(true);
    expect(controls?.classList.contains("justify-center")).toBe(false);
    expect(controls?.classList.contains("justify-end")).toBe(false);
  });
});
