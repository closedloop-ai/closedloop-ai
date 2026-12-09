// @vitest-environment jsdom

import {
  type TableBulkActionDescriptor,
  TableBulkActionUndo,
} from "@repo/design-system/components/ui/table-bulk-actions";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { StarIcon, TagIcon } from "lucide-react";
import { describe, expect, it, vi } from "vitest";
import { ArtifactBulkActionBar } from "../bulk-action-bar";

const LABELED_PICKER: TableBulkActionDescriptor = {
  emptyLabel: "None",
  icon: <TagIcon />,
  id: "labeled-picker",
  kind: "picker",
  label: "Change Status",
  onSelect: () => true,
  options: [{ id: "a", label: "A" }],
  render: () => (
    <button className="border" type="button">
      Change Status
    </button>
  ),
  undo: TableBulkActionUndo.NotImplemented,
};
const COMMAND: TableBulkActionDescriptor = {
  icon: <StarIcon />,
  id: "command",
  kind: "command",
  label: "Favorite",
  onSelect: vi.fn(),
  undo: TableBulkActionUndo.NotImplemented,
};
const RAIL_RENDERED: TableBulkActionDescriptor = {
  ...LABELED_PICKER,
  id: "rail-rendered",
  label: "Assign owner",
  railRender: () => (
    <button aria-label="Assign owner" type="button">
      <TagIcon />
    </button>
  ),
  render: undefined,
};

describe("the shared artifact bulk bar draws icon controls only (ISS-13043 E)", () => {
  it("never draws a host's labeled render, only icon buttons with an accessible name", () => {
    render(
      <ArtifactBulkActionBar
        actions={[COMMAND, LABELED_PICKER, RAIL_RENDERED]}
        onClear={vi.fn()}
        onRetainSelection={vi.fn()}
        rowIds={["one", "two"]}
      />
    );

    const buttons = within(screen.getByRole("toolbar")).getAllByRole("button");
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Favorite",
      "Change Status",
      "Assign owner",
      "Clear selection",
    ]);
    for (const button of buttons) {
      expect(button.textContent?.trim()).toBe("");
      expect(button).not.toHaveClass("border");
    }
  });

  it("names every icon in a tooltip with its existing label", async () => {
    render(
      <ArtifactBulkActionBar
        actions={[COMMAND, LABELED_PICKER]}
        onClear={vi.fn()}
        onRetainSelection={vi.fn()}
        rowIds={["one", "two"]}
      />
    );

    for (const button of within(screen.getByRole("toolbar")).getAllByRole(
      "button"
    )) {
      fireEvent.keyDown(button, { key: "Tab" });
      fireEvent.focus(button);
      expect(await screen.findByRole("tooltip")).toHaveTextContent(
        button.getAttribute("aria-label") ?? "never"
      );
      fireEvent.blur(button);
    }
  });
});
