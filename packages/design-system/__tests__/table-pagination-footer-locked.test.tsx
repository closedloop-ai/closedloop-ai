import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TablePaginationFooter } from "../components/ui/table-pagination-footer";

const INVISIBLE = "invisible";
const READOUT = "26–50 of 137 tasks";
const TRUNCATION_NOTE = "Some tasks are left out";

function renderFooter(props: {
  disabled?: boolean;
  readout?: string;
  truncationNote?: string;
}) {
  return render(
    <TablePaginationFooter
      onPageChange={vi.fn()}
      page={1}
      totalPages={6}
      {...props}
    />
  );
}

describe("TablePaginationFooter cold turn (DT-32)", () => {
  const NEXT_READOUT = "51–75 of 137 tasks";
  const footer = (props: {
    disabled?: boolean;
    readout?: string;
    truncationNote?: string;
  }) => (
    <TablePaginationFooter
      onPageChange={vi.fn()}
      page={1}
      totalPages={6}
      {...props}
    />
  );

  it("keeps the last settled readout and note laid out and hidden in the same status region while locked with none passed", () => {
    const view = render(
      footer({ readout: READOUT, truncationNote: TRUNCATION_NOTE })
    );
    const region = screen.getByRole("status");

    view.rerender(footer({ disabled: true }));

    expect(screen.getByRole("status")).toBe(region);
    const kept = screen.getByText(READOUT);
    expect(region).toContainElement(kept);
    expect(kept).toHaveClass(INVISIBLE);
    expect(region).not.toHaveClass(INVISIBLE);
    expect(screen.getByText(TRUNCATION_NOTE)).toHaveClass(INVISIBLE);
    expect(screen.getByLabelText("Go to next page")).toHaveAttribute(
      "aria-disabled",
      "true"
    );
  });

  it("states only the new readout, in the settled markup, once the page lands", () => {
    const view = render(footer({ readout: READOUT }));
    view.rerender(footer({ disabled: true }));

    view.rerender(footer({ readout: NEXT_READOUT }));

    expect(screen.queryByText(READOUT)).not.toBeInTheDocument();
    expect(screen.getByRole("status").outerHTML).toBe(
      `<p class="text-muted-foreground text-sm" role="status">${NEXT_READOUT}</p>`
    );
  });

  it("keeps the latest settled readout, not an earlier one, on the next cold turn", () => {
    const view = render(footer({ readout: READOUT }));
    view.rerender(footer({ readout: NEXT_READOUT }));

    view.rerender(footer({ disabled: true }));

    expect(screen.getByText(NEXT_READOUT)).toHaveClass(INVISIBLE);
    expect(screen.queryByText(READOUT)).not.toBeInTheDocument();
  });

  it("renders no readout region when the turn settles without a readout", () => {
    const view = render(
      footer({ readout: READOUT, truncationNote: TRUNCATION_NOTE })
    );
    view.rerender(footer({ disabled: true }));
    expect(screen.getByText(READOUT)).toBeInTheDocument();

    view.rerender(footer({}));
    expect(screen.getByLabelText("Go to next page")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByText(READOUT)).not.toBeInTheDocument();

    view.rerender(footer({ disabled: true }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByText(TRUNCATION_NOTE)).not.toBeInTheDocument();
  });

  it("renders no readout region on a first load, which has no settled readout to keep", () => {
    render(footer({ disabled: true }));

    expect(screen.getByLabelText("Go to next page")).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("uses the readout it is passed while locked, never the kept one", () => {
    const view = render(footer({ readout: READOUT }));

    view.rerender(footer({ disabled: true, readout: NEXT_READOUT }));

    expect(screen.getByText(NEXT_READOUT)).toHaveClass(INVISIBLE);
    expect(screen.queryByText(READOUT)).not.toBeInTheDocument();
  });
});

describe("TablePaginationFooter locked state", () => {
  it("states the readout and the truncation note when settled", () => {
    renderFooter({ readout: READOUT, truncationNote: TRUNCATION_NOTE });

    expect(screen.getByRole("status")).toHaveTextContent(READOUT);
    expect(screen.getByText(READOUT)).not.toHaveClass(INVISIBLE);
    expect(screen.getByText(TRUNCATION_NOTE)).not.toHaveClass(INVISIBLE);
  });

  it("renders the settled status element and truncation note with main's markup", () => {
    const view = renderFooter({
      readout: READOUT,
      truncationNote: TRUNCATION_NOTE,
    });

    expect(screen.getByRole("status").outerHTML).toBe(
      `<p class="text-muted-foreground text-sm" role="status">${READOUT}</p>`
    );
    expect(screen.getByText(TRUNCATION_NOTE).outerHTML).toBe(
      `<p class="text-muted-foreground text-xs">${TRUNCATION_NOTE}</p>`
    );

    view.rerender(
      <TablePaginationFooter
        onPageChange={vi.fn()}
        onPageSizeChange={vi.fn()}
        page={1}
        pageSize={25}
        readout={READOUT}
        totalPages={6}
      />
    );
    expect(screen.getByRole("status").outerHTML).toBe(
      `<p class="text-muted-foreground text-xs" role="status">${READOUT}</p>`
    );
  });

  it("keeps the status region in the accessibility tree while locked, with the readout and the note invisible inside it", () => {
    renderFooter({
      disabled: true,
      readout: READOUT,
      truncationNote: TRUNCATION_NOTE,
    });

    expect(screen.getByLabelText("Go to next page")).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    const region = screen.getByRole("status");
    const readout = screen.getByText(READOUT);
    expect(region).toContainElement(readout);
    expect(region.closest(`.${INVISIBLE}`)).toBeNull();
    expect(readout).toHaveClass(INVISIBLE);
    expect(screen.getByText(TRUNCATION_NOTE)).toHaveClass(INVISIBLE);
  });

  it("shows the readout in the same region when the lock lifts", () => {
    const view = renderFooter({ disabled: true, readout: READOUT });
    const region = screen.getByRole("status");

    view.rerender(
      <TablePaginationFooter
        onPageChange={vi.fn()}
        page={1}
        readout={READOUT}
        totalPages={6}
      />
    );

    expect(screen.getByRole("status")).toBe(region);
    expect(region).toHaveTextContent(READOUT);
    expect(screen.getByText(READOUT)).not.toHaveClass(INVISIBLE);
  });

  it("renders no readout region for a locked footer that never had a settled readout", () => {
    renderFooter({ disabled: true });

    expect(screen.getByLabelText("Go to next page")).toBeInTheDocument();
    expect(
      screen.queryByRole("status", { hidden: true })
    ).not.toBeInTheDocument();
  });
});
