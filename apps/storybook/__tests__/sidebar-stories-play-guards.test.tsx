import { composeStory } from "@storybook/react";
import { afterEach, describe, expect, it } from "vitest";
import meta, { GlobalNav } from "../stories/sidebar.stories";

afterEach(() => {
  document.body.replaceChildren();
});

describe("sidebar GlobalNav play guard", () => {
  it("fails when the sidebar root never rendered", async () => {
    const story = composeStory(GlobalNav, meta);
    const canvasElement = document.createElement("div");
    document.body.append(canvasElement);
    await expect(story.play?.({ canvasElement })).rejects.toThrow(
      "sidebar root did not render"
    );
  });
});
