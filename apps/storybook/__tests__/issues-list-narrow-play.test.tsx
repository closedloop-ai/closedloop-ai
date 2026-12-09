import { composeStory } from "@storybook/react";
import { describe, expect, it } from "vitest";
import { issuesListFixture } from "../stories/surfaces-v2/fixtures/issues-list-fixtures";
import meta, { Narrow } from "../stories/surfaces-v2/v2-issues-list.stories";

const FIRST_TITLE = issuesListFixture[0]?.title ?? "";

function canvas(html: string): HTMLElement {
  const element = document.createElement("div");
  element.innerHTML = html;
  return element;
}

async function playNarrow(canvasElement: HTMLElement) {
  const story = composeStory(Narrow, meta);
  document.body.append(canvasElement);
  try {
    await story.play?.({
      canvasElement,
      globals: story.globals,
      parameters: story.parameters,
    });
  } finally {
    canvasElement.remove();
  }
}

describe("Issues Narrow play", () => {
  it("accepts a treegrid that keeps its checked columns with the issue in a row", async () => {
    const canvasElement = canvas(
      `<div role="treegrid"><div role="row" style="grid-template-columns: 36px minmax(min(calc(280px + (var(--icon-lg) + var(--density-cozy)) * 3), 242px), 242px) 130px"><div role="columnheader">Issue</div><div role="columnheader">Status</div></div><span>${FIRST_TITLE}</span></div>`
    );
    await expect(playNarrow(canvasElement)).resolves.toBeUndefined();
  });

  it("fails a grid projected down to one column header", async () => {
    const canvasElement = canvas(
      `<div role="treegrid"><div role="columnheader">Issue</div><span>${FIRST_TITLE}</span></div>`
    );
    await expect(playNarrow(canvasElement)).rejects.toThrow(
      "expected 1 to be greater than 1"
    );
  });

  it("fails an issue rendered outside the grid", async () => {
    const canvasElement = canvas(
      `<div role="treegrid"><div role="columnheader">Issue</div></div><span>${FIRST_TITLE}</span>`
    );
    await expect(playNarrow(canvasElement)).rejects.toThrow(
      "expected false to be true"
    );
  });
});
