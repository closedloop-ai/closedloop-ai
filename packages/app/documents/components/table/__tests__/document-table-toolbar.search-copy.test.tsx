import { DocumentTableToolbar } from "@repo/app/documents/components/table/document-table-toolbar";
import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const DEFAULT_PLACEHOLDER = "Filter items...";
const DEFAULT_LABEL = "Filter items";
const PAGE_SCOPED_LABEL = "Filter tasks on this page";
const PAGE_SCOPED_PLACEHOLDER = `${PAGE_SCOPED_LABEL}...`;

function renderToolbar(
  overrides: Partial<React.ComponentProps<typeof DocumentTableToolbar>> = {}
) {
  return render(
    <DocumentTableToolbar
      search={{ filterText: "", onFilterTextChange: vi.fn() }}
      tableViewMenuProps={{ view: "list", onChangeView: vi.fn() }}
      {...overrides}
    />
  );
}

afterEach(cleanup);

describe("DocumentTableToolbar search copy (ISS-4682 item 2)", () => {
  it("keeps the existing copy when a surface does not opt in", () => {
    renderToolbar();

    expect(screen.getByLabelText(DEFAULT_LABEL)).toHaveAttribute(
      "placeholder",
      DEFAULT_PLACEHOLDER
    );
  });

  it("narrows both the placeholder and the accessible name together", () => {
    renderToolbar({
      searchLabel: PAGE_SCOPED_LABEL,
      searchPlaceholder: PAGE_SCOPED_PLACEHOLDER,
    });

    expect(screen.getByLabelText(PAGE_SCOPED_LABEL)).toHaveAttribute(
      "placeholder",
      PAGE_SCOPED_PLACEHOLDER
    );
    expect(screen.queryByLabelText(DEFAULT_LABEL)).toBeNull();
  });

  it("renders no search box when the surface passes no search", () => {
    render(
      <DocumentTableToolbar
        tableViewMenuProps={{ view: "list", onChangeView: vi.fn() }}
      />
    );

    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
