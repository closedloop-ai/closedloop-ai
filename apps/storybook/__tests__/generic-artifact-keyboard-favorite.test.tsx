import { composeStory } from "@storybook/react";
import { userEvent, within } from "storybook/test";
import { describe, expect, it } from "vitest";
import { initialArtifactRows } from "../../../packages/app/shared/components/generic-artifact-surface/fixtures";
import { GenericArtifactTableDemo } from "../../../packages/app/shared/components/generic-artifact-surface/generic-artifact-table";

const [favoritedArtifact] = initialArtifactRows;
const REMOVE_LABEL = `Remove ${favoritedArtifact.title} from favorites`;
const ADD_LABEL = `Add ${favoritedArtifact.title} to favorites`;

function renderDemo() {
  return composeStory(
    { render: () => <GenericArtifactTableDemo initialFields={[]} /> },
    {
      title: "Test/GenericArtifactTableDemo",
      component: GenericArtifactTableDemo,
    }
  );
}

describe("Grid Table V2 parity demo — favoriting from the keyboard", () => {
  it("reaches the star through the cell-entry model and toggles it", async () => {
    const Story = renderDemo();
    await Story.run();
    const screen = within(document.body);

    const star = screen.getByRole("button", { name: REMOVE_LABEL });
    const utilityCell = star.closest<HTMLElement>("[data-grid-cell]");
    expect(utilityCell).not.toBeNull();

    (utilityCell as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    expect(star).toHaveFocus();

    await userEvent.keyboard("{Enter}");

    expect(screen.getByRole("button", { name: ADD_LABEL })).toHaveAttribute(
      "aria-pressed",
      "false"
    );
  });

  it("walks the row's cells with Home and End", async () => {
    const Story = renderDemo();
    await Story.run();
    const screen = within(document.body);

    const star = screen.getByRole("button", { name: REMOVE_LABEL });
    const row = star.closest<HTMLElement>("[data-grid-row]");
    const cells = Array.from(
      (row as HTMLElement).querySelectorAll<HTMLElement>("[data-grid-cell]")
    );
    const middle = cells[2];
    (middle as HTMLElement).focus();

    await userEvent.keyboard("{End}");
    expect(cells.at(-1)).toHaveFocus();

    await userEvent.keyboard("{Home}");
    expect(cells[0]).toHaveFocus();
    expect(cells[0]?.contains(star)).toBe(true);
  });
});
