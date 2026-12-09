// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ArtifactTablePagination } from "../artifact-list-cells";

afterEach(cleanup);

describe("ArtifactTablePagination renders the shared footer and its stack (DT-40, VQA-R2)", () => {
  it("DT-40 states this list's range in the shared footer, with its rows-per-page control", () => {
    render(
      <ArtifactTablePagination
        isTotalPartial
        onPageChange={() => undefined}
        onPageSizeChange={() => undefined}
        page={0}
        pageSize={25}
        rangeEnd={25}
        rangeStart={1}
        total={263}
        totalPages={11}
      />
    );

    expect(screen.getByRole("status")).toHaveTextContent("1–25 of 263+");
    expect(
      screen.getByRole("combobox", { name: "Rows per page" })
    ).toBeInTheDocument();
  });

  it("DT-40 stacks centered below sm and wraps its row from sm up, with a pager that grows from its content width", () => {
    render(
      <ArtifactTablePagination
        onPageChange={() => undefined}
        onPageSizeChange={() => undefined}
        page={0}
        pageSize={25}
        rangeEnd={25}
        rangeStart={1}
        total={263}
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
    expect(strip).not.toHaveClass("flex-nowrap");
    expect(pager).toHaveClass("min-w-0", "sm:w-auto", "sm:grow");
    expect(pager).not.toHaveClass("sm:min-w-max");
  });
});
