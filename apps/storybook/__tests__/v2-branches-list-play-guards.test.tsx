import {
  GRID_TABLE_PAGINATION_BAND_TEST_ID,
  GRID_TABLE_SCROLL_BAND_TEST_ID,
} from "@repo/design-system/components/ui/grid-table-list-surface";
import { composeStory } from "@storybook/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { branchesListRowsFixture } from "../stories/surfaces-v2/fixtures/branches-list-fixtures";
import { bulkTagFixtureTag } from "../stories/surfaces-v2/fixtures/bulk-tag-fixtures";
import meta, {
  HoverAndKeyboardFocus,
  Narrow,
  PreviewAdapterNarrow,
  ReadOnlyTags,
} from "../stories/surfaces-v2/v2-branches-list.stories";

const BRANCH_NAME = branchesListRowsFixture[0]?.branchName ?? "";
const OFF_LEFT_EDGE = /expected -5 to be greater than or equal to 0/;
const BELOW_VIEWPORT = /expected 850 to be less than or equal to 768/;
const CASE_TIMEOUT_MS = 20_000;

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function mount(html: string): HTMLElement {
  const canvas = document.createElement("div");
  canvas.innerHTML = html;
  document.body.append(canvas);
  return canvas;
}

function stubRect(rect: DOMRect): void {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    rect
  );
}

const footerCanvas = `
  <div role="grid"><div role="row" style="grid-template-columns: 36px 242px 180px"><div role="columnheader"></div></div></div>
  <div>
    <div data-testid="${GRID_TABLE_SCROLL_BAND_TEST_ID}" class="flex-1 overflow-auto"></div>
    <div data-testid="${GRID_TABLE_PAGINATION_BAND_TEST_ID}"></div>
  </div>`;

describe("Branches list play guards", () => {
  it("fails hover/focus when the branch link sits outside a data row", async () => {
    const story = composeStory(HoverAndKeyboardFocus, meta);
    const canvasElement = mount(`<a href="#branch">${BRANCH_NAME}</a>`);
    await expect(story.play?.({ canvasElement })).rejects.toThrow(
      "The branch link must render inside its data row"
    );
  });

  it("fails the narrow story when the branch name has no owning row", async () => {
    const story = composeStory(Narrow, meta);
    const canvasElement = mount(`<span>${BRANCH_NAME}</span>`);
    await expect(story.play?.({ canvasElement })).rejects.toThrow(
      "The narrow Branches row must own its branch name"
    );
  });
});

describe("Branches list real-browser geometry", () => {
  const story = composeStory(ReadOnlyTags, meta);
  const tagCanvas = `<span>${bulkTagFixtureTag.name}</span>`;

  it("accepts a laid-out tag that sits inside the viewport", async () => {
    stubRect(new DOMRect(0, 0, 100, 20));
    await expect(
      story.play?.({ canvasElement: mount(tagCanvas) })
    ).resolves.toBeUndefined();
  });

  it("rejects a laid-out tag that starts left of the viewport", async () => {
    stubRect(new DOMRect(-5, 0, 100, 20));
    await expect(
      story.play?.({ canvasElement: mount(tagCanvas) })
    ).rejects.toThrow(OFF_LEFT_EDGE);
  });

  it(
    "checks the pagination footer bottom once the band parent has a height",
    async () => {
      const narrow = composeStory(PreviewAdapterNarrow, meta);
      stubRect(new DOMRect(0, 0, 100, 50));
      await expect(
        narrow.play?.({ canvasElement: mount(footerCanvas) })
      ).resolves.toBeUndefined();

      document.body.replaceChildren();
      stubRect(new DOMRect(0, 800, 100, 50));
      await expect(
        narrow.play?.({ canvasElement: mount(footerCanvas) })
      ).rejects.toThrow(BELOW_VIEWPORT);
    },
    CASE_TIMEOUT_MS
  );
});
