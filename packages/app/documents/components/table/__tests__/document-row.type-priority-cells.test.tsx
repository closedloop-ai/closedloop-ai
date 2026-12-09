import { Priority } from "@repo/api/src/types/common";
import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "@repo/app/documents/hooks/use-artifact-favorites",
  async () => await import("./__mocks__/use-artifact-favorites")
);

import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { DocumentRow } from "@repo/app/documents/components/table/document-row";
import type { RowEditHandlers } from "@repo/app/documents/components/table/row-edit-context";
import { DocumentColumn as Col } from "@repo/app/shared/hooks/use-column-visibility";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";

const EDIT_HANDLERS: RowEditHandlers = {
  onUpdatePriority: vi.fn(),
};

const MY_TASKS_HANDLERS: RowEditHandlers = {
  onUpdatePriority: vi.fn(),
  surfaceVariant: "my-tasks",
};

afterEach(() => {
  cleanup();
});

describe("TypeCell — plain colored label (FEA-3947)", () => {
  it("renders the type label as plain text, not a filled badge", () => {
    const item: DocumentRowItem = { kind: "document", data: makeArtifact() };
    const { container } = render(
      <DocumentRow item={item} visibleColumns={[Col.Type]} />
    );

    expect(screen.getByText("PRD")).toBeInTheDocument();
    expect(container.querySelector('[data-slot="badge"]')).toBeNull();
  });

  it("carries the canonical type text color on the label", () => {
    const item: DocumentRowItem = { kind: "document", data: makeArtifact() };
    render(<DocumentRow item={item} visibleColumns={[Col.Type]} />);

    const label = screen.getByText("PRD");
    expect(label.className).toContain("text-blue-700");
  });
});

describe("PriorityCell — compact / omitted-when-default (FEA-3946)", () => {
  it("omits the VISIBLE 'Medium' text for the default priority on My Issues", () => {
    const item: DocumentRowItem = {
      kind: "document",
      data: makeArtifact({ priority: Priority.Medium }),
    };
    const { container } = render(
      <DocumentRow
        editHandlers={MY_TASKS_HANDLERS}
        item={item}
        visibleColumns={[Col.Priority]}
      />
    );

    const mark = container.querySelector('[data-slot="artifact-priority"]');
    expect(
      mark?.querySelector("span:not(.sr-only):not([data-priority-glyph])")
    ).toBeNull();
    expect(mark?.querySelector(".sr-only")?.textContent).toBe("Medium");
  });

  it("keeps the 'Medium' label on the general table (not My Issues)", () => {
    const item: DocumentRowItem = {
      kind: "document",
      data: makeArtifact({ priority: Priority.Medium }),
    };
    render(
      <DocumentRow
        editHandlers={EDIT_HANDLERS}
        item={item}
        visibleColumns={[Col.Priority]}
      />
    );

    expect(screen.getByText("Medium")).toBeInTheDocument();
  });

  it("still renders the compact priority icon for the default priority", () => {
    const item: DocumentRowItem = {
      kind: "document",
      data: makeArtifact({ priority: Priority.Medium }),
    };
    const { container } = render(
      <DocumentRow
        editHandlers={MY_TASKS_HANDLERS}
        item={item}
        visibleColumns={[Col.Priority]}
      />
    );

    expect(
      container.querySelector('svg[viewBox="-2 -2 20 20"]')
    ).not.toBeNull();
  });

  it("shows the label for a non-default priority", () => {
    const item: DocumentRowItem = {
      kind: "document",
      data: makeArtifact({ priority: Priority.Urgent }),
    };
    render(
      <DocumentRow
        editHandlers={MY_TASKS_HANDLERS}
        item={item}
        visibleColumns={[Col.Priority]}
      />
    );

    expect(screen.getByText("Urgent")).toBeInTheDocument();
  });

  it("gives the priority trigger an accessible name even when the label is suppressed", () => {
    const item: DocumentRowItem = {
      kind: "document",
      data: makeArtifact({ priority: Priority.Medium }),
    };
    render(
      <DocumentRow
        editHandlers={MY_TASKS_HANDLERS}
        item={item}
        visibleColumns={[Col.Priority]}
      />
    );

    expect(
      screen.getByRole("button", { name: "Priority: Medium" })
    ).toBeInTheDocument();
  });
});
