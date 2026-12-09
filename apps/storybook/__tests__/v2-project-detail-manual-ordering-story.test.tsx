import { PROJECT_TREE_MAX_VISIBLE_LEVELS } from "@repo/api/src/types/project-tree";
import { ARTIFACT_IDENTITY_COLUMN_WIDTH_PX } from "@repo/app/shared/lib/column-width";
import { composeStory } from "@storybook/react";
import { screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "storybook/test";
import { describe, expect, it } from "vitest";
import projectDetailMeta, {
  ManualOrdering as manualOrderingStory,
} from "../stories/surfaces-v2/v2-project-detail.stories";

const ManualOrdering = composeStory(
  { ...manualOrderingStory, play: undefined },
  projectDetailMeta
);
const EXPANDED_ROW_LEVELS = ["1", "2", "3"];

describe("Project Detail hierarchy story", () => {
  it("proves the production hierarchy composition", async () => {
    await ManualOrdering.run();
    const tree = await screen.findByRole("treegrid", {}, { timeout: 10_000 });
    await expandToDepthFour(tree);
    const inlineIssueRow = tree.querySelector<HTMLElement>(
      "[data-inline-create-row]"
    );
    if (!inlineIssueRow) {
      throw new Error("Expected the inline Add issue row");
    }
    expect(
      within(inlineIssueRow).getByRole("button", { name: "Add issue" })
    ).toBeVisible();
    expect(screen.getByTestId("project-hierarchy-host")).toHaveClass(
      "max-w-[100dvw]"
    );
    const depthFourRow = within(tree)
      .getAllByRole("row")
      .find((row) => row.getAttribute("aria-level") === "4");
    expect(depthFourRow?.style.gridTemplateColumns).toContain(
      `calc(${ARTIFACT_IDENTITY_COLUMN_WIDTH_PX}px + (var(--icon-lg) + var(--density-cozy)) * ${PROJECT_TREE_MAX_VISIBLE_LEVELS - 1})`
    );
    const rowAt = (index: number) =>
      within(tree).getAllByRole("row")[index] as HTMLElement;
    expect(within(tree).queryAllByRole("checkbox")).toHaveLength(0);
    await userEvent.click(rowAt(1));
    expect(rowAt(1)).toHaveAttribute("aria-selected", "true");
    expect(rowAt(3)).toHaveAttribute("aria-selected", "false");
    await userEvent.click(rowAt(3));
    expect(rowAt(3)).toHaveAttribute("aria-selected", "true");
    expect(rowAt(1)).toHaveAttribute("aria-selected", "false");
  });
});

async function expandToDepthFour(tree: HTMLElement): Promise<void> {
  for (const level of EXPANDED_ROW_LEVELS) {
    const rowSelector = `[role=row][aria-level="${level}"]`;
    await waitFor(() => {
      expect(tree.querySelector(rowSelector)).not.toBeNull();
    });
    for (const row of tree.querySelectorAll<HTMLElement>(rowSelector)) {
      const disclosure = within(row).queryByRole("button", {
        name: "Expand row",
      });
      if (disclosure) {
        await userEvent.click(disclosure);
        break;
      }
    }
  }
}
