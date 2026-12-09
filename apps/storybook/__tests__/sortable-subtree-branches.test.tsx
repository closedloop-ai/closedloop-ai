import { composeStory } from "@storybook/react";
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import sortableSubtreeMeta, {
  Default as defaultStory,
  KeyboardReorder as keyboardReorderStory,
  RootOnly as rootOnlyStory,
} from "../stories/sortable-subtree.stories";

const SUBTREE_SELECTOR = "[data-sortable-subtree-id]";
const ROW_SELECTOR = "[class*='border-b']";
const REAL_ROW_HEIGHT_PX = 44;
const CASE_TIMEOUT_MS = 20_000;

function rowsPerSubtree(container: HTMLElement): number[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(SUBTREE_SELECTOR),
    (subtree) => subtree.querySelectorAll(ROW_SELECTOR).length
  );
}

function realSubtreeBox(element: HTMLElement): DOMRect {
  const subtrees = Array.from(
    document.body.querySelectorAll<HTMLElement>(SUBTREE_SELECTOR)
  );
  const index = subtrees.indexOf(element);
  if (index === -1) {
    return new DOMRect(0, 0, 0, 0);
  }
  let top = 0;
  for (const subtree of subtrees.slice(0, index)) {
    top += subtree.querySelectorAll(ROW_SELECTOR).length * REAL_ROW_HEIGHT_PX;
  }
  const height =
    element.querySelectorAll(ROW_SELECTOR).length * REAL_ROW_HEIGHT_PX;
  return new DOMRect(0, top, 600, height);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Sortable Subtree stories", () => {
  it("RootOnly renders each subtree with its root row and no descendants", () => {
    const RootOnly = composeStory(rootOnlyStory, sortableSubtreeMeta);
    const { container, unmount } = render(<RootOnly />);
    expect(rowsPerSubtree(container)).toEqual([1, 1]);
    unmount();

    const Default = composeStory(defaultStory, sortableSubtreeMeta);
    const { container: withChildren } = render(<Default />);
    expect(rowsPerSubtree(withChildren).every((count) => count > 1)).toBe(true);
  });

  it(
    "KeyboardReorder reorders against subtrees that report real geometry",
    async () => {
      const boxSpy = vi
        .spyOn(HTMLElement.prototype, "getBoundingClientRect")
        .mockImplementation(function (this: HTMLElement) {
          return realSubtreeBox(this);
        });
      const Story = composeStory(keyboardReorderStory, sortableSubtreeMeta);
      await Story.run();
      expect(boxSpy).toHaveBeenCalled();
    },
    CASE_TIMEOUT_MS
  );
});
