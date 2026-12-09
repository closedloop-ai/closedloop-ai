import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TablePagination } from "../components/ui/table-pagination-v2";

function pager(props: {
  disabled?: boolean;
  page: number;
  totalPages?: number;
}) {
  return <TablePagination onPageChange={vi.fn()} totalPages={69} {...props} />;
}

function stripItems(): string[] {
  return Array.from(
    screen.getByRole("navigation").querySelectorAll("li"),
    (item) => {
      const link = item.querySelector('[data-slot="pagination-link"]');
      if (!link) {
        return "…";
      }
      return link.getAttribute("aria-label") ?? link.textContent ?? "";
    }
  );
}

function currentPage(): string | null {
  return (
    screen.getByRole("navigation").querySelector('[aria-current="page"]')
      ?.textContent ?? null
  );
}

const PREVIOUS = "Go to previous page";
const NEXT = "Go to next page";

describe("TablePagination (v2) locked strip (DT-33)", () => {
  it("keeps the settled strip's items when the page changes while locked, with the requested page current", () => {
    const view = render(pager({ page: 0 }));
    expect(stripItems()).toEqual([PREVIOUS, "1", "2", "…", "69", NEXT]);

    view.rerender(pager({ disabled: true, page: 1 }));

    expect(stripItems()).toEqual([PREVIOUS, "1", "2", "…", "69", NEXT]);
    expect(currentPage()).toBe("2");
  });

  it("shows the new page's strip once the lock lifts", () => {
    const view = render(pager({ page: 0 }));
    view.rerender(pager({ disabled: true, page: 1 }));

    view.rerender(pager({ page: 1 }));

    expect(stripItems()).toEqual([PREVIOUS, "1", "2", "3", "…", "69", NEXT]);
    expect(currentPage()).toBe("2");
  });

  it("keeps the latest settled strip, not an earlier one, on the next lock", () => {
    const view = render(pager({ page: 0 }));
    view.rerender(pager({ page: 5 }));
    expect(stripItems()).toEqual([
      PREVIOUS,
      "1",
      "…",
      "5",
      "6",
      "7",
      "…",
      "69",
      NEXT,
    ]);

    view.rerender(pager({ disabled: true, page: 6 }));

    expect(stripItems()).toEqual([
      PREVIOUS,
      "1",
      "…",
      "5",
      "6",
      "7",
      "…",
      "69",
      NEXT,
    ]);
    expect(currentPage()).toBe("7");
  });

  it("re-numbers while locked when the settled strip does not show the requested page, so the current page is never missing", () => {
    const view = render(pager({ page: 0 }));

    view.rerender(pager({ disabled: true, page: 10 }));

    expect(stripItems()).toEqual([
      PREVIOUS,
      "1",
      "…",
      "10",
      "11",
      "12",
      "…",
      "69",
      NEXT,
    ]);
    expect(currentPage()).toBe("11");
  });

  it("re-numbers while locked when the page count changed, so another result set's pages are never offered", () => {
    const view = render(pager({ page: 0 }));

    view.rerender(pager({ disabled: true, page: 0, totalPages: 1 }));

    expect(stripItems()).toEqual([PREVIOUS, "1", NEXT]);
  });

  it("renders the requested page's own strip when it mounts locked, with nothing settled to keep", () => {
    render(pager({ disabled: true, page: 1 }));

    expect(stripItems()).toEqual([PREVIOUS, "1", "2", "3", "…", "69", NEXT]);
    expect(currentPage()).toBe("2");
  });

  it("re-numbers at once when the page changes while not locked", () => {
    const view = render(pager({ page: 0 }));

    view.rerender(pager({ page: 1 }));

    expect(stripItems()).toEqual([PREVIOUS, "1", "2", "3", "…", "69", NEXT]);
  });
});
