import { DocumentColumn } from "@repo/app/shared/hooks/use-column-visibility";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DocumentTableSkeleton } from "../document-table-skeleton";

const DEFAULT_LOADING_LABEL = "Loading…";

describe("DocumentTableSkeleton (FEA-3938)", () => {
  it("renders a loading treatment (busy region + skeleton placeholders), not an empty state", () => {
    const { container } = render(
      <DocumentTableSkeleton
        rowCount={3}
        visibleColumns={[DocumentColumn.Type]}
      />
    );

    expect(screen.getByText(DEFAULT_LOADING_LABEL)).toBeTruthy();
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();

    const skeletons = container.querySelectorAll('[data-slot="skeleton"]');
    expect(skeletons.length).toBeGreaterThan(0);
  });

  it("renders the provided screen-reader label instead of the default", () => {
    render(
      <DocumentTableSkeleton
        label="Loading tasks…"
        rowCount={2}
        visibleColumns={[DocumentColumn.Type]}
      />
    );

    expect(screen.getByText("Loading tasks…")).toBeTruthy();
    expect(screen.queryByText(DEFAULT_LOADING_LABEL)).toBeNull();
  });

  it("scales the number of skeleton rows with rowCount", () => {
    const visibleColumns = [DocumentColumn.Type];
    const count = (root: HTMLElement) =>
      root.querySelectorAll('[data-slot="skeleton"]').length;

    const { container: threeRows } = render(
      <DocumentTableSkeleton rowCount={3} visibleColumns={visibleColumns} />
    );
    const { container: sixRows } = render(
      <DocumentTableSkeleton rowCount={6} visibleColumns={visibleColumns} />
    );

    expect(count(sixRows)).toBe(count(threeRows) * 2);
  });
});
