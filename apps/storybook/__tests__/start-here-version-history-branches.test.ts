import { composeStory } from "@storybook/react";
import { afterEach, describe, expect, it } from "vitest";
import packageJson from "../package.json";
import meta, {
  VersionHistory,
} from "../stories/start-here-version-history.stories";

const story = composeStory(VersionHistory, meta);
const EQUAL_VERSIONS = /expected \+0 to be 1/;

afterEach(() => {
  document.body.replaceChildren();
});

function canvasWith(headings: string[]): HTMLElement {
  const canvas = document.createElement("div");
  for (const text of headings) {
    const heading = document.createElement("h2");
    heading.textContent = text;
    canvas.append(heading);
  }
  document.body.append(canvas);
  return canvas;
}

describe("Version History play", () => {
  it("fails loudly on a heading that is not a release number", async () => {
    const canvasElement = canvasWith([`v${packageJson.version}`, "Unreleased"]);
    await expect(story.play?.({ canvasElement })).rejects.toThrow(
      "Version History heading is not a release: Unreleased"
    );
  });

  it("fails when two releases share a number", async () => {
    const version = `v${packageJson.version}`;
    const canvasElement = canvasWith([version, version]);
    await expect(story.play?.({ canvasElement })).rejects.toThrow(
      EQUAL_VERSIONS
    );
  });
});
