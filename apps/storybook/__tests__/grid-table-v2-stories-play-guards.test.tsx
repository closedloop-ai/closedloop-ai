import { composeStory } from "@storybook/react";
import { afterEach, describe, expect, it } from "vitest";
import meta, {
  GroupedNavigableHeaderCellsContract,
  KeyboardResizeContract,
  PinnedLeadRegionContract,
} from "../stories/grid-table-v2.stories";

const LEAD_RESIZE_HANDLE_LABEL = "Resize Artifact column, use arrow keys";
const PINNED_ROW_TITLE = "Unified artifact experience";

afterEach(() => {
  document.body.replaceChildren();
});

function mount(html: string): HTMLElement {
  const canvas = document.createElement("div");
  canvas.innerHTML = html;
  document.body.append(canvas);
  return canvas;
}

describe("Grid Table V2 play guards", () => {
  it("fails the grouped walk when the first band rendered no rows", async () => {
    const story = composeStory(GroupedNavigableHeaderCellsContract, meta);
    const canvasElement = mount(
      `<div role="rowgroup"></div><div role="rowgroup"></div>`
    );
    await expect(story.play?.({ canvasElement })).rejects.toThrow(
      "the first band rendered no rows"
    );
  });

  it("names the lead track index the resized grid did not paint", async () => {
    const story = composeStory(KeyboardResizeContract, meta);
    const canvasElement = mount(
      `<button type="button">${LEAD_RESIZE_HANDLE_LABEL}</button>
      <div data-grid-row-id="row-1" style="grid-template-columns: 36px"></div>`
    );
    await expect(story.play?.({ canvasElement })).rejects.toThrow(
      "grid rendered no track at index 1"
    );
  });

  it("fails the pinned region when the favorite control has no grid cell", async () => {
    const story = composeStory(PinnedLeadRegionContract, meta);
    const canvasElement = mount(
      `<button type="button">Add ${PINNED_ROW_TITLE} to favorites</button>`
    );
    await expect(story.play?.({ canvasElement })).rejects.toThrow(
      "element is not inside a grid cell"
    );
  });
});
