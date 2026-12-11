import { composeStory } from "@storybook/react";
import { afterEach, describe, expect, it } from "vitest";
import meta, { GlobalNav } from "../stories/composites-v2/v2-sidebar.stories";

afterEach(() => {
  document.body.replaceChildren();
});

describe("v2-sidebar GlobalNav play guard", () => {
  it("fails when the sidebar root never rendered", async () => {
    const story = composeStory(GlobalNav, meta);
    const canvasElement = document.createElement("div");
    document.body.append(canvasElement);
    await expect(story.play?.({ canvasElement })).rejects.toThrow(
      "sidebar root did not render"
    );
  });
});
