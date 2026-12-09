import { composeStory } from "@storybook/react";
import { describe, expect, it } from "vitest";
import headerHandlesMeta, {
  PointerReorderDrop as pointerReorderDropStory,
} from "../stories/table-grid-header-handles.stories";

const MISSING_HEADER_CELL = /No header cell rendered for column/;

describe("Table Grid Header Handles PointerReorderDrop", () => {
  it("fails its play with a named error when the header cell is not rendered", async () => {
    const Story = composeStory(pointerReorderDropStory, headerHandlesMeta);
    const emptyCanvas = document.createElement("div");
    await expect(Story.play?.({ canvasElement: emptyCanvas })).rejects.toThrow(
      MISSING_HEADER_CELL
    );
  });
});
