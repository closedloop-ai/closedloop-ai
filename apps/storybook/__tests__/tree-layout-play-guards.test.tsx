import { stripVTControlCharacters } from "node:util";
import { composeStory } from "@storybook/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import meta, {
  CompactTree390,
} from "../stories/composites-v2/grid-table-grouped-sections.stories";

const FRAME_WIDTH = 390;

afterEach(() => {
  vi.restoreAllMocks();
});

type Layout = {
  ariaLevel?: string;
  childLeft?: number;
  frame?: boolean;
  placeholder?: boolean;
  title?: boolean;
};

function canvas({
  ariaLevel = "3",
  childLeft = 20,
  frame = true,
  placeholder = false,
  title = true,
}: Layout): HTMLElement {
  const element = document.createElement("div");
  const grandchildTitle = title ? '<span data-tree-title="">G</span>' : "";
  const leafPlaceholder = placeholder
    ? "<span data-grid-tree-placeholder></span>"
    : "";
  const rows = `
    <div data-grid-row-id="tree-parent"><button aria-label="Collapse row"></button><span data-tree-title="" data-left="10">P</span></div>
    <div data-grid-row-id="tree-child"><span data-tree-title="" data-left="${childLeft}">C</span></div>
    <div data-grid-row-id="tree-grandchild" aria-level="${ariaLevel}">${grandchildTitle}</div>
    <div data-grid-row-id="tree-leaf">${leafPlaceholder}</div>`;
  element.innerHTML = frame
    ? `<div data-tree-layout-frame="">${rows}</div>`
    : rows;
  return element;
}

function rect(left: number, width: number): DOMRect {
  return {
    bottom: 10,
    height: 10,
    left,
    right: left + width,
    top: 0,
    width,
    x: left,
    y: 0,
    toJSON: () => ({}),
  };
}

type Measures = {
  disclosureWidth?: number;
  frameWidth?: number;
  titleWidth?: number;
};

function stubLayout(
  grandchildLeft: number,
  {
    disclosureWidth = 20,
    frameWidth = FRAME_WIDTH,
    titleWidth = 200,
  }: Measures = {}
): void {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      if (this.hasAttribute("data-tree-layout-frame")) {
        return rect(0, frameWidth);
      }
      if (this.tagName === "BUTTON") {
        return rect(0, disclosureWidth);
      }
      const left = this.dataset.left;
      return rect(
        left === undefined ? grandchildLeft : Number(left),
        titleWidth
      );
    }
  );
}

describe("tree layout play guards", () => {
  it("names the missing third-level title", async () => {
    const story = composeStory(CompactTree390, meta);
    await expect(
      story.play?.({ canvasElement: canvas({ title: false }) })
    ).rejects.toThrow("Expected the third-level title");
  });

  it("names the missing tree layout frame", async () => {
    const story = composeStory(CompactTree390, meta);
    await expect(
      story.play?.({ canvasElement: canvas({ frame: false }) })
    ).rejects.toThrow("Expected the tree layout frame");
  });

  it("passes a measured compact layout whose levels step right", async () => {
    stubLayout(30);
    const story = composeStory(CompactTree390, meta);
    await expect(
      story.play?.({ canvasElement: canvas({}) })
    ).resolves.toBeUndefined();
  });

  it("fails a measured compact layout whose grandchild starts left of its parent", async () => {
    stubLayout(5);
    const story = composeStory(CompactTree390, meta);
    await expect(story.play?.({ canvasElement: canvas({}) })).rejects.toThrow(
      "expected 5 to be greater than or equal to 20"
    );
  });

  it("fails a measured frame that is not the story's width", async () => {
    stubLayout(30, { frameWidth: FRAME_WIDTH + 1 });
    const story = composeStory(CompactTree390, meta);
    await expect(story.play?.({ canvasElement: canvas({}) })).rejects.toThrow(
      `expected ${FRAME_WIDTH + 1} to be ${FRAME_WIDTH}`
    );
  });

  it("fails a grandchild row whose aria-level is not 3", async () => {
    stubLayout(30);
    const story = composeStory(CompactTree390, meta);
    await expect(
      story
        .play?.({ canvasElement: canvas({ ariaLevel: "2" }) })
        .catch((error: unknown) => {
          throw new Error(stripVTControlCharacters(String(error)));
        })
    ).rejects.toThrow('toHaveAttribute("aria-level", "3")');
  });

  it("fails a compact leaf that renders a tree placeholder", async () => {
    stubLayout(30);
    const story = composeStory(CompactTree390, meta);
    await expect(
      story.play?.({ canvasElement: canvas({ placeholder: true }) })
    ).rejects.toThrow("expected false to be true");
  });

  it("fails a disclosure wider than 24px", async () => {
    stubLayout(30, { disclosureWidth: 25 });
    const story = composeStory(CompactTree390, meta);
    await expect(story.play?.({ canvasElement: canvas({}) })).rejects.toThrow(
      "expected 25 to be less than or equal to 24"
    );
  });

  it("fails a third-level title no wider than 100px", async () => {
    stubLayout(30, { titleWidth: 100 });
    const story = composeStory(CompactTree390, meta);
    await expect(story.play?.({ canvasElement: canvas({}) })).rejects.toThrow(
      "expected 100 to be greater than 100"
    );
  });

  it("fails a child title that starts left of its parent", async () => {
    stubLayout(30);
    const story = composeStory(CompactTree390, meta);
    await expect(
      story.play?.({ canvasElement: canvas({ childLeft: 5 }) })
    ).rejects.toThrow("expected 5 to be greater than or equal to 10");
  });
});
