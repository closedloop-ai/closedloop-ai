import { composeStory } from "@storybook/react";
import { userEvent, within } from "storybook/test";
import { describe, expect, it } from "vitest";
import tableCellPrimitivesMeta, {
  TypeMatrix as typeMatrixStory,
} from "../stories/table-cell-primitives.stories";

const TypeMatrix = composeStory(typeMatrixStory, tableCellPrimitivesMeta);

const FAVORITE_ITEM_LABEL = "Generic artifact UX";
const ADD_FAVORITE_LABEL = `Add ${FAVORITE_ITEM_LABEL} to favorites`;
const REMOVE_FAVORITE_LABEL = `Remove ${FAVORITE_ITEM_LABEL} from favorites`;

function announcedAction(): string {
  const region = document.body.querySelector('[aria-live="polite"]');
  if (!region) {
    throw new Error("the story rendered no live region");
  }
  return region.textContent ?? "";
}

function favoriteControl(label: string): HTMLElement {
  return within(document.body).getByRole("button", { name: label });
}

describe("table cell primitives favorite cell", () => {
  it("announces favoriting and unfavoriting as different actions", async () => {
    await TypeMatrix.run();
    const before = announcedAction();

    await userEvent.click(favoriteControl(ADD_FAVORITE_LABEL));
    expect(announcedAction()).toBe("Favorited row");
    expect(announcedAction()).not.toBe(before);
    expect(
      favoriteControl(REMOVE_FAVORITE_LABEL).getAttribute("aria-pressed")
    ).toBe("true");

    await userEvent.click(favoriteControl(REMOVE_FAVORITE_LABEL));
    expect(announcedAction()).toBe("Unfavorited row");
    expect(
      favoriteControl(ADD_FAVORITE_LABEL).getAttribute("aria-pressed")
    ).toBe("false");
  });
});
