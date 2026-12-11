import { composeStory } from "@storybook/react";
import { describe, expect, it } from "vitest";
import buttonMeta, { Focus as focusStory } from "../stories/button.stories";

const Focus = composeStory(focusStory, buttonMeta);

function mountEarlierTabbableSibling() {
  const sibling = document.createElement("button");
  sibling.textContent = "Default";
  document.body.insertBefore(sibling, document.body.firstChild);
  return sibling;
}

describe("Button Focus story", () => {
  it("lands focus on its own button with a sibling tab stop above it", async () => {
    const sibling = mountEarlierTabbableSibling();

    await Focus.run();

    expect(document.activeElement).not.toBe(sibling);
    expect(document.activeElement?.textContent).toBe("Focused Button");
  });
});
