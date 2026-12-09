import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TablePaginationFooter } from "../components/ui/table-pagination-footer";

const ROWS_PER_PAGE_LABEL = "Rows per page";

function renderFooter(
  props: Partial<React.ComponentProps<typeof TablePaginationFooter>>
) {
  return render(
    <TablePaginationFooter
      onPageChange={() => undefined}
      page={0}
      readout="1–25 of 240 sessions"
      totalPages={10}
      {...props}
    />
  );
}

describe("TablePaginationFooter rows-per-page control", () => {
  it("renders the control when both halves are wired", () => {
    renderFooter({ onPageSizeChange: () => undefined, pageSize: 25 });

    expect(screen.getByLabelText(ROWS_PER_PAGE_LABEL)).toBeDefined();
  });

  it("renders no control when the handler is withheld", () => {
    renderFooter({ pageSize: 25 });

    expect(screen.queryByLabelText(ROWS_PER_PAGE_LABEL)).toBeNull();
    expect(screen.getByRole("status")).toBeDefined();
  });

  it("renders no control when the size is withheld", () => {
    renderFooter({ onPageSizeChange: () => undefined });

    expect(screen.queryByLabelText(ROWS_PER_PAGE_LABEL)).toBeNull();
    expect(screen.getByRole("status")).toBeDefined();
  });
});
