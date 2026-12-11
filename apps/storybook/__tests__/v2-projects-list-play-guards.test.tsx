import { composeStory } from "@storybook/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import meta, { Narrow } from "../stories/surfaces-v2/v2-projects-list.stories";

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("Projects list play guards", () => {
  it("fails the narrow story when the grid has no first project row", async () => {
    vi.useFakeTimers();
    const story = composeStory(Narrow, meta);
    const canvasElement = document.createElement("div");
    canvasElement.innerHTML = `<div role="grid" class="min-w-fit"><div role="columnheader">Name</div><div role="columnheader">Status</div></div>`;
    document.body.append(canvasElement);
    const rejection = expect(story.play?.({ canvasElement })).rejects.toThrow(
      "The narrow Projects row must own its project name"
    );
    await vi.runAllTimersAsync();
    await rejection;
  });
});
