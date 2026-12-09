import { composeStory } from "@storybook/react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import labelMeta, {
  DraggableLabelCursor as draggableLabelCursorStory,
  LabelWithTooltip as labelWithTooltipStory,
} from "../stories/table-grid-header-v2-label.stories";

describe("Table Grid Header V2 Label stories without a label arg", () => {
  it("DraggableLabelCursor renders the default column label with the grab cursor", async () => {
    const Story = composeStory(draggableLabelCursorStory, labelMeta);
    const { container } = render(<Story label={undefined} />);
    const expected = draggableLabelCursorStory.args?.label ?? "";
    expect(screen.getByText(expected)).toHaveClass("cursor-grab");
    await Story.play?.({ canvasElement: container });
  });

  it("LabelWithTooltip renders the default column label and still opens its tooltip", async () => {
    const Story = composeStory(labelWithTooltipStory, labelMeta);
    const { container } = render(<Story label={undefined} />);
    const expected = labelWithTooltipStory.args?.label ?? "";
    expect(screen.getByText(expected)).toHaveClass("cursor-pointer");
    await Story.play?.({ canvasElement: container });
  });
});
