import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TablePagination } from "../components/ui/table-pagination-v2";

describe("TablePagination (v2) parity with the v1 footer", () => {
  it("announces the range through a live region, not just as text", () => {
    render(
      <TablePagination
        onPageChange={vi.fn()}
        page={0}
        readout="Showing 1-25 of 240"
        totalPages={10}
      />
    );

    expect(screen.getByRole("status")).toHaveTextContent("Showing 1-25 of 240");
  });

  it("offers rows-per-page when the host can report the change", () => {
    const onPageSizeChange = vi.fn();
    render(
      <TablePagination
        onPageChange={vi.fn()}
        onPageSizeChange={onPageSizeChange}
        page={0}
        pageSize={25}
        totalPages={10}
      />
    );

    expect(screen.getByRole("combobox")).toBeInTheDocument();
  });

  it("renders no page-size select when the host cannot report the change", () => {
    render(
      <TablePagination
        onPageChange={vi.fn()}
        page={0}
        pageSize={25}
        totalPages={10}
      />
    );

    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("keeps the plain layout when neither is supplied", () => {
    render(<TablePagination onPageChange={vi.fn()} page={0} totalPages={10} />);

    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByRole("navigation")).toBeInTheDocument();
  });

  it("renders the same page controls in both layouts", () => {
    const plain = render(
      <TablePagination onPageChange={vi.fn()} page={2} totalPages={5} />
    );
    const plainItems = screen.getAllByRole("listitem").length;
    plain.unmount();

    render(
      <TablePagination
        onPageChange={vi.fn()}
        page={2}
        readout="Showing 51-75 of 125"
        totalPages={5}
      />
    );

    expect(screen.getAllByRole("listitem")).toHaveLength(plainItems);
  });
});
