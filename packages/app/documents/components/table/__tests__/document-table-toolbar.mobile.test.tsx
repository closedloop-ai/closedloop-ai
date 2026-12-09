import { DocumentTableToolbar } from "@repo/app/documents/components/table/document-table-toolbar";
import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@repo/design-system/components/ui/toggle-group";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

function LeadingToggleGroup() {
  return (
    <ToggleGroup size="sm" type="single" value="all" variant="outline">
      <ToggleGroupItem value="all">All</ToggleGroupItem>
      <ToggleGroupItem value="documents">PRDs</ToggleGroupItem>
      <ToggleGroupItem value="features">Features</ToggleGroupItem>
      <ToggleGroupItem value="plans">Plans</ToggleGroupItem>
      <ToggleGroupItem value="branches">Branches</ToggleGroupItem>
    </ToggleGroup>
  );
}

afterEach(cleanup);

describe("DocumentTableToolbar — mobile layout (FEA-3927)", () => {
  it("renders the My Tasks leading filter-category control + search without throwing", () => {
    expect(() =>
      render(
        <DocumentTableToolbar
          leadingContent={<LeadingToggleGroup />}
          search={{ filterText: "", onFilterTextChange: vi.fn() }}
          tableViewMenuProps={{ view: "list", onChangeView: vi.fn() }}
        />
      )
    ).not.toThrow();

    for (const label of ["All", "PRDs", "Features", "Plans", "Branches"]) {
      expect(screen.getByRole("radio", { name: label })).toBeInTheDocument();
    }
    expect(screen.getByLabelText("Filter items")).toBeInTheDocument();
  });

  it("keeps the toolbar row wrappable so it never forces horizontal page overflow", () => {
    const { container } = render(
      <DocumentTableToolbar
        leadingContent={<LeadingToggleGroup />}
        search={{ filterText: "", onFilterTextChange: vi.fn() }}
        tableViewMenuProps={{ view: "list", onChangeView: vi.fn() }}
      />
    );
    expect(container.querySelector(".min-w-fit")).toBeNull();
  });

  it("wraps the filter-category track in a scroll container with decorative edge fades", () => {
    const { container } = render(
      <DocumentTableToolbar
        leadingContent={<LeadingToggleGroup />}
        search={{ filterText: "", onFilterTextChange: vi.fn() }}
        tableViewMenuProps={{ view: "list", onChangeView: vi.fn() }}
      />
    );
    expect(container.querySelector(".overflow-x-auto")).not.toBeNull();
    const fades = container.querySelectorAll('[aria-hidden="true"]');
    expect(fades.length).toBeGreaterThanOrEqual(2);
  });
});
