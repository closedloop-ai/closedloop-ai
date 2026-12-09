import { composeStory } from "@storybook/react";
import { afterEach, describe, expect, it } from "vitest";
import meta, {
  ComposedGrid,
} from "../stories/composites-v2/v2-grid-table-list-surface.stories";

const DRAG_PATH_ERROR = "composed grid did not render its drag path";
const ROW = `<div data-grid-row-id="pointer-alpha"><span data-grid-row-drag-handle></span></div>`;
const ROW_WITHOUT_HANDLE = `<div data-grid-row-id="pointer-alpha"></div>`;
const DONE_BAND = `<div role="rowgroup">Done</div>`;
const OTHER_BAND = `<div role="rowgroup">In progress</div>`;

afterEach(() => {
  document.body.replaceChildren();
});

function playOn(html: string): Promise<void> | undefined {
  const canvasElement = document.createElement("div");
  canvasElement.innerHTML = html;
  document.body.append(canvasElement);
  return composeStory(ComposedGrid, meta).play?.({ canvasElement });
}

describe("Grid Table List Surface ComposedGrid play guard", () => {
  it("fails when only the drag row is missing", async () => {
    await expect(
      playOn(`<span data-grid-row-drag-handle></span>${DONE_BAND}`)
    ).rejects.toThrow(DRAG_PATH_ERROR);
  });

  it("fails when only the row's drag handle is missing", async () => {
    await expect(playOn(`${ROW_WITHOUT_HANDLE}${DONE_BAND}`)).rejects.toThrow(
      DRAG_PATH_ERROR
    );
  });

  it("fails when only the Done band is missing", async () => {
    await expect(playOn(`${ROW}${OTHER_BAND}`)).rejects.toThrow(
      DRAG_PATH_ERROR
    );
  });
});
