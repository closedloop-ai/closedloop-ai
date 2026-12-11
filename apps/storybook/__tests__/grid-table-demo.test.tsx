import { composeStory } from "@storybook/react";
import { userEvent, within } from "storybook/test";
import { describe, expect, it } from "vitest";
import gridTableMeta, {
  LeadingUtilityColumn as leadingUtilityStory,
  ReorderableAndHideable as reorderableStory,
  Sortable as sortableStory,
} from "../stories/grid-table.stories";
import { bodyRows, headerColumnIds } from "../stories/grid-table-play-helpers";

const Sortable = composeStory(sortableStory, gridTableMeta);
const ReorderableAndHideable = composeStory(reorderableStory, gridTableMeta);
const LeadingUtilityColumn = composeStory(leadingUtilityStory, gridTableMeta);

const VIEW_TRIGGER = "View";
const SELECT_ALL_LABEL = "Select all rows";
const MODEL_SWITCH_ID = "col-model";
const CHECKED = "true";
const UNCHECKED = "false";
const CASE_TIMEOUT_MS = 20_000;

const ROW_NAMES = {
  refactor: "agent/refactor-auth-guard",
  seed: "agent/seed-generator",
  tokenRounding: "fix/token-rounding",
} as const;

function renderedRowNames(): string[] {
  return bodyRows(document.body).map((row) => {
    const name = Object.values(ROW_NAMES).find((candidate) =>
      row.textContent?.includes(candidate)
    );
    if (name === undefined) {
      throw new Error(`row matched no fixture name: ${row.textContent}`);
    }
    return name;
  });
}

function columnHeader(label: string) {
  return within(document.body).getByRole("button", { name: label });
}

function columnSwitchStates(): Record<string, string | null> {
  return Object.fromEntries(
    within(document.body)
      .queryAllByRole("switch")
      .map((toggle) => [toggle.id, toggle.getAttribute("aria-checked")])
  );
}

describe("grid table Sortable demo", () => {
  it("starts sorted by owner, ascending", async () => {
    await Sortable.run();

    expect(renderedRowNames()).toEqual([
      ROW_NAMES.seed,
      ROW_NAMES.refactor,
      ROW_NAMES.tokenRounding,
    ]);
  });

  it(
    "sorts a fresh column descending first, then ascending on the second press",
    async () => {
      await Sortable.run();

      await userEvent.click(columnHeader("Model"));
      expect(renderedRowNames()).toEqual([
        ROW_NAMES.seed,
        ROW_NAMES.refactor,
        ROW_NAMES.tokenRounding,
      ]);

      await userEvent.click(columnHeader("Model"));
      expect(renderedRowNames()).toEqual([
        ROW_NAMES.tokenRounding,
        ROW_NAMES.refactor,
        ROW_NAMES.seed,
      ]);
    },
    CASE_TIMEOUT_MS
  );
});

describe("grid table ReorderableAndHideable demo", () => {
  it(
    "drops a hidden column's track and restores it on the second toggle",
    async () => {
      await ReorderableAndHideable.run();
      const initialColumnIds = headerColumnIds(document.body);
      expect(initialColumnIds).toContain("model");

      await userEvent.click(columnHeader(VIEW_TRIGGER));
      const before = columnSwitchStates();
      await userEvent.click(
        within(document.body).getByRole("switch", { name: "Model" })
      );

      expect(columnSwitchStates()).toEqual({
        ...before,
        [MODEL_SWITCH_ID]: UNCHECKED,
      });
      expect(headerColumnIds(document.body)).toEqual(
        initialColumnIds.filter((id) => id !== "model")
      );

      await userEvent.click(
        within(document.body).getByRole("switch", { name: "Model" })
      );
      expect(columnSwitchStates()).toEqual(before);
      expect(headerColumnIds(document.body)).toEqual(initialColumnIds);
    },
    CASE_TIMEOUT_MS
  );
});

describe("grid table LeadingUtilityColumn demo", () => {
  function rowCheckboxStates(): Record<string, string | null> {
    return Object.fromEntries(
      within(document.body)
        .queryAllByRole("checkbox")
        .map((box) => [
          box.getAttribute("aria-label"),
          box.getAttribute("aria-checked"),
        ])
    );
  }

  it(
    "adds an unchecked row to the selection and removes a checked one",
    async () => {
      await LeadingUtilityColumn.run();
      const initial = rowCheckboxStates();
      expect(initial[`Select ${ROW_NAMES.seed}`]).toBe(CHECKED);
      expect(initial[`Select ${ROW_NAMES.refactor}`]).toBe(UNCHECKED);

      await userEvent.click(
        within(document.body).getByRole("checkbox", {
          name: `Select ${ROW_NAMES.refactor}`,
        })
      );
      expect(rowCheckboxStates()).toEqual({
        ...initial,
        [`Select ${ROW_NAMES.refactor}`]: CHECKED,
      });

      await userEvent.click(
        within(document.body).getByRole("checkbox", {
          name: `Select ${ROW_NAMES.seed}`,
        })
      );
      expect(rowCheckboxStates()).toEqual({
        ...initial,
        [`Select ${ROW_NAMES.refactor}`]: CHECKED,
        [`Select ${ROW_NAMES.seed}`]: UNCHECKED,
      });
    },
    CASE_TIMEOUT_MS
  );

  it(
    "select-all checks every row, and clearing it empties the selection",
    async () => {
      await LeadingUtilityColumn.run();

      await userEvent.click(
        within(document.body).getByRole("checkbox", {
          name: SELECT_ALL_LABEL,
        })
      );
      expect(rowCheckboxStates()).toEqual({
        [SELECT_ALL_LABEL]: CHECKED,
        [`Select ${ROW_NAMES.refactor}`]: CHECKED,
        [`Select ${ROW_NAMES.seed}`]: CHECKED,
        [`Select ${ROW_NAMES.tokenRounding}`]: CHECKED,
      });

      await userEvent.click(
        within(document.body).getByRole("checkbox", {
          name: SELECT_ALL_LABEL,
        })
      );
      expect(rowCheckboxStates()).toEqual({
        [SELECT_ALL_LABEL]: UNCHECKED,
        [`Select ${ROW_NAMES.refactor}`]: UNCHECKED,
        [`Select ${ROW_NAMES.seed}`]: UNCHECKED,
        [`Select ${ROW_NAMES.tokenRounding}`]: UNCHECKED,
      });
    },
    CASE_TIMEOUT_MS
  );
});
