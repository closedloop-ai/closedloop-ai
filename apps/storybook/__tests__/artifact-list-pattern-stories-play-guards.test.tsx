import { composeStory } from "@storybook/react";
import { afterEach, describe, expect, it } from "vitest";
import { artifactListNarrow } from "../stories/patterns-v2/artifact-list-pattern-stories";

const NOT_NULL = /expected .* to be null/i;

afterEach(() => {
  document.body.replaceChildren();
});

function mount(regions: string): HTMLElement {
  const canvas = document.createElement("div");
  canvas.innerHTML = regions;
  document.body.append(canvas);
  return canvas;
}

describe("Artifact list narrow pattern play", () => {
  const story = composeStory(artifactListNarrow, {});
  const compact = `<div data-testid="toolbar-region-compact"></div><div data-testid="rows-region-compact"></div>`;

  it("accepts the compact regions", async () => {
    await expect(
      story.play?.({ canvasElement: mount(compact) })
    ).resolves.toBeUndefined();
  });

  it("rejects an expanded rows region", async () => {
    await expect(
      story.play?.({
        canvasElement: mount(
          `${compact}<div data-testid="rows-region-expanded"></div>`
        ),
      })
    ).rejects.toThrow(NOT_NULL);
  });
});
