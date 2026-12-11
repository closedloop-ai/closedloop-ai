import { composeStory } from "@storybook/react";
import { afterEach, describe, expect, it } from "vitest";
import meta, {
  CollapseReconcilesSelection,
  Selected,
} from "../stories/composites-v2/grid-table-grouped-sections.stories";
import { ROWS } from "../stories/grid-table-v2-story-model";

const FIRST_ROW_ID = ROWS[0]?.id ?? "";
const NARROW_FIRST_ROW_ID = "row-1";

afterEach(() => {
  document.body.replaceChildren();
});

function mount(html: string): HTMLElement {
  const canvas = document.createElement("div");
  canvas.innerHTML = html;
  document.body.append(canvas);
  return canvas;
}

describe("Grid Table Grouped Sections play guards", () => {
  it("names the grouped row that was never rendered", async () => {
    const story = composeStory(CollapseReconcilesSelection, meta);
    await expect(story.play?.({ canvasElement: mount("") })).rejects.toThrow(
      `Expected grid row ${FIRST_ROW_ID}`
    );
  });

  it("names the row that has no selectable status cell", async () => {
    const story = composeStory(CollapseReconcilesSelection, meta);
    const canvasElement = mount(
      `<div data-grid-row-id="${FIRST_ROW_ID}"></div>`
    );
    await expect(story.play?.({ canvasElement })).rejects.toThrow(
      `Expected selectable cell for ${FIRST_ROW_ID}`
    );
  });

  it("names the narrow selected row that was never rendered", async () => {
    const story = composeStory(Selected, meta);
    await expect(story.play?.({ canvasElement: mount("") })).rejects.toThrow(
      `Grid row ${NARROW_FIRST_ROW_ID} was not rendered`
    );
  });
});
