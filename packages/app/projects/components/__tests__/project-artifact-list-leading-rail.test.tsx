import { manualReorderHandleLabel } from "@repo/app/shared/lib/manual-reorder-handle-label";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  currentProjectArtifactListView as currentView,
  firstId,
  mountProjectArtifactList as mount,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
  secondId,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();

beforeEach(() => {
  resetProjectArtifactListMocks();
  mocks.realView = true;
});

function rowOf(id: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-grid-row-id="${id}"]`);
  if (!row) {
    throw new Error(`Expected row ${id}`);
  }
  return row;
}

describe.each([
  ["the manual-ordering tree grid", "group=none"],
  ["the shell grid grouped by owner", "group=owner"],
  ["the shell grid grouped by status", "group=status"],
])(
  "Project Detail leading rail on %s (ISS-13043 B, ISS-14409)",
  (_name, query) => {
    it("draws no row checkbox and no header select-all", async () => {
      mount(query);
      await waitFor(() => expect(rowOf(firstId)).toBeInTheDocument());

      expect(screen.queryByRole("checkbox", { name: "Select all" })).toBeNull();
      for (const id of [firstId, secondId]) {
        expect(within(rowOf(id)).queryByRole("checkbox")).toBeNull();
      }
    });

    it("selects a row by Cmd-click", async () => {
      mount(query);
      await waitFor(() => expect(rowOf(secondId)).toBeInTheDocument());

      const lead = rowOf(secondId).querySelector<HTMLElement>(
        "[data-grid-lead-cell]"
      );
      if (!lead) {
        throw new Error("Expected the second row's lead cell");
      }
      fireEvent.click(lead, { metaKey: true });

      await waitFor(() =>
        expect([...currentView().controller.selectedArtifactIds]).toEqual([
          secondId,
        ])
      );
    });

    it("draws the drag handle in the leading rail, before the star, not in the lead cell", async () => {
      mount(query);
      await waitFor(() => expect(rowOf(firstId)).toBeInTheDocument());

      const row = rowOf(firstId);
      const handle = within(row).getByRole("button", {
        name: manualReorderHandleLabel("First"),
      });
      const star = within(row).getByRole("button", {
        name: "Add First to favorites",
      });
      const lead = row.querySelector("[data-grid-lead-cell]");
      expect(lead).not.toBeNull();
      expect(lead).not.toContainElement(handle);
      expect(
        Array.from(
          row.querySelectorAll(
            '[data-grid-row-drag-handle], [aria-label="Add First to favorites"], [data-grid-lead-cell]'
          )
        )
      ).toEqual([handle, star, lead]);
    });
  }
);
