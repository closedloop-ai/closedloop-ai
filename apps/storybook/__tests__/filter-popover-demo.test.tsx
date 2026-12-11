import { DISPLAYED_ARTIFACT_STATUS } from "@repo/api/src/types/artifact-status";
import { ARTIFACT_STATUS_DISPLAY_LABELS } from "@repo/api/src/types/artifact-status-display";
import {
  TableDateFilterField,
  TableDatePreset,
} from "@repo/design-system/components/ui/table-filters";
import { composeStory } from "@storybook/react";
import { userEvent, within } from "storybook/test";
import { describe, expect, it } from "vitest";
import filterPopoverMeta, {
  Empty as emptyStory,
} from "../stories/filter-popover.stories";
import { renderStoryWithoutPlay } from "./helpers/compose-story-without-play";

const Empty = composeStory(emptyStory, filterPopoverMeta);

const FILTER_TRIGGER_PATTERN = /^Filter/;
const NO_FILTERS_BADGE = "Filter";
const ONE_CATEGORY_BADGE = "Filter1";
const TWO_CATEGORY_BADGE = "Filter2";
const ASSIGN_TO_ME_ITEM = "Assigned to me";
const ADD_FILTER_LABEL = "Add filter";
const IN_REVIEW_LABEL =
  ARTIFACT_STATUS_DISPLAY_LABELS[DISPLAYED_ARTIFACT_STATUS.InReview];
const CASE_TIMEOUT_MS = 20_000;

const CATEGORY_VALUES = [
  ["Assignee", "Jordan Lee"],
  ["Status", "Draft"],
  ["Priority", "High"],
  ["Tags", "Quality"],
] as const;

function menuItemStartingWith(text: string) {
  const item = within(document.body)
    .queryAllByRole("menuitem")
    .find((candidate) => candidate.textContent?.trim().startsWith(text));
  if (!item) {
    throw new Error(`no menu item starting with "${text}"`);
  }
  return item;
}

function quickFilterChip(text: string) {
  const chip = within(document.body)
    .queryAllByRole("button")
    .find((candidate) => candidate.textContent?.includes(text));
  if (!chip) {
    throw new Error(`no quick filter chip containing "${text}"`);
  }
  return chip;
}

async function openEmptyPopover({ fields = true } = {}) {
  await Empty.run();
  const trigger = within(document.body).getAllByRole("button", {
    name: FILTER_TRIGGER_PATTERN,
  })[0];
  await userEvent.click(trigger);
  if (fields) {
    await userEvent.click(
      await within(document.body).findByRole("button", {
        name: ADD_FILTER_LABEL,
      })
    );
  }
  return trigger;
}

describe("FilterPopoverDemo", () => {
  it(
    "starts with no categories applied",
    async () => {
      const trigger = await openEmptyPopover({ fields: false });
      expect(trigger.textContent).toBe(NO_FILTERS_BADGE);
    },
    CASE_TIMEOUT_MS
  );

  it.each(CATEGORY_VALUES)(
    "adds and then removes a %s value",
    async (category, value) => {
      const trigger = await openEmptyPopover();
      await userEvent.click(menuItemStartingWith(category));

      await userEvent.click(menuItemStartingWith(value));
      expect(trigger.textContent).toBe(ONE_CATEGORY_BADGE);

      await userEvent.click(menuItemStartingWith(value));
      expect(trigger.textContent).toBe(NO_FILTERS_BADGE);
    },
    CASE_TIMEOUT_MS
  );

  it(
    "adds and then removes the current user via Assigned to me",
    async () => {
      const trigger = await openEmptyPopover({ fields: false });

      await userEvent.click(quickFilterChip(ASSIGN_TO_ME_ITEM));
      expect(trigger.textContent).toBe(ONE_CATEGORY_BADGE);

      await userEvent.click(quickFilterChip(ASSIGN_TO_ME_ITEM));
      expect(trigger.textContent).toBe(NO_FILTERS_BADGE);
    },
    CASE_TIMEOUT_MS
  );

  it(
    "counts two independent categories separately",
    async () => {
      const trigger = await openEmptyPopover();

      await userEvent.click(menuItemStartingWith("Status"));
      await userEvent.click(menuItemStartingWith("Draft"));
      expect(trigger.textContent).toBe(ONE_CATEGORY_BADGE);

      await userEvent.click(menuItemStartingWith("Priority"));
      await userEvent.click(menuItemStartingWith("High"));
      expect(trigger.textContent).toBe(TWO_CATEGORY_BADGE);
    },
    CASE_TIMEOUT_MS
  );

  it(
    "keeps a category applied while it still holds one value",
    async () => {
      const trigger = await openEmptyPopover();
      await userEvent.click(menuItemStartingWith("Status"));

      await userEvent.click(menuItemStartingWith("Draft"));
      await userEvent.click(menuItemStartingWith(IN_REVIEW_LABEL));
      expect(trigger.textContent).toBe(ONE_CATEGORY_BADGE);

      await userEvent.click(menuItemStartingWith("Draft"));
      expect(trigger.textContent).toBe(ONE_CATEGORY_BADGE);

      await userEvent.click(menuItemStartingWith(IN_REVIEW_LABEL));
      expect(trigger.textContent).toBe(NO_FILTERS_BADGE);
    },
    CASE_TIMEOUT_MS
  );

  it(
    "counts a created-at date filter as one applied category",
    async () => {
      const base = emptyStory.args?.initialState;
      if (!base) {
        throw new Error("Empty story carries no initialState arg");
      }
      const canvas = await renderStoryWithoutPlay(
        {
          ...emptyStory,
          args: {
            ...emptyStory.args,
            initialState: {
              ...base,
              date: {
                field: TableDateFilterField.CreatedAt,
                preset: TableDatePreset.Last7d,
              },
            },
          },
        },
        filterPopoverMeta
      );
      const trigger = canvas.getAllByRole("button", {
        name: FILTER_TRIGGER_PATTERN,
      })[0];
      expect(trigger?.textContent).toBe(ONE_CATEGORY_BADGE);
    },
    CASE_TIMEOUT_MS
  );
});
