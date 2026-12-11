import {
  createStoryDataTransfer,
  fireStoryDrag,
} from "@repo/app/shared/storybook/story-drag";
import { composeStory } from "@storybook/react";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import contractMeta, {
  Default as defaultStory,
  Loading as loadingStory,
  Selected as selectedStory,
} from "../stories/grid-interaction-contract.stories";

const ROW_SELECTOR = "[data-grid-row-id]";
const MISSING_CONTRACT = /pointer contract wrapper did not render/;
const MISSING_ROW = /the contract row did not render/;
const ABOVE_MIDLINE_Y = -1;
const BELOW_MIDLINE_Y = 1;

function rowIds(container: HTMLElement): string[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(ROW_SELECTOR),
    (row) => row.dataset.gridRowId ?? ""
  );
}

function rowById(container: HTMLElement, id: string): HTMLElement {
  const row = container.querySelector<HTMLElement>(
    `[data-grid-row-id="${id}"]`
  );
  if (!row) {
    throw new Error(`row ${id} not rendered`);
  }
  return row;
}

function dropRow(
  container: HTMLElement,
  sourceId: string,
  targetId: string,
  clientY: number
): void {
  const dataTransfer = createStoryDataTransfer();
  fireStoryDrag(rowById(container, sourceId), "dragstart", 0, 0, dataTransfer);
  const target = rowById(container, targetId);
  fireStoryDrag(target, "dragover", 0, clientY, dataTransfer);
  fireStoryDrag(target, "drop", 0, clientY, dataTransfer);
}

describe("Grid Interaction Contract row reorder", () => {
  it("moves the dragged row after a target dropped on its lower half", () => {
    const Story = composeStory(defaultStory, contractMeta);
    const { container } = render(<Story />);
    const [first, second] = rowIds(container);
    dropRow(container, first, second, BELOW_MIDLINE_Y);
    expect(rowIds(container)).toEqual([second, first]);
  });

  it("moves the dragged row before a target dropped on its upper half", () => {
    const Story = composeStory(defaultStory, contractMeta);
    const { container } = render(<Story />);
    const [first, second] = rowIds(container);
    dropRow(container, second, first, ABOVE_MIDLINE_Y);
    expect(rowIds(container)).toEqual([second, first]);
  });
});

describe("Grid Interaction Contract play guards", () => {
  it("names the missing contract wrapper", async () => {
    const Story = composeStory(loadingStory, contractMeta);
    await expect(
      Story.play?.({ canvasElement: document.createElement("div") })
    ).rejects.toThrow(MISSING_CONTRACT);
  });

  it("names the missing contract row", async () => {
    const Story = composeStory(selectedStory, contractMeta);
    await expect(
      Story.play?.({ canvasElement: document.createElement("div") })
    ).rejects.toThrow(MISSING_ROW);
  });
});
