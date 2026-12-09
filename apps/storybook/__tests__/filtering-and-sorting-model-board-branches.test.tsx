import {
  EMPTY_TABLE_GROUPING,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SessionsBoard } from "../stories/composites-v2/filtering-and-sorting-model/filtering-and-sorting-model-board";
import { SESSION_ROWS } from "../stories/composites-v2/filtering-and-sorting-model/fixtures";
import { buildDemoGroups } from "../stories/composites-v2/filtering-and-sorting-model/model";

const SELECTED_SUFFIX = ", selected";
const FIRST = SESSION_ROWS[0];
const SECOND = SESSION_ROWS[1];

function cardName(row: (typeof SESSION_ROWS)[number], selected: boolean) {
  return `${row.slug} ${row.name}${selected ? SELECTED_SUFFIX : ""}`;
}

function card(row: (typeof SESSION_ROWS)[number], selected: boolean) {
  return screen.getByRole("group", { name: cardName(row, selected) });
}

function renderBoard() {
  const groups = buildDemoGroups(SESSION_ROWS, {
    ...EMPTY_TABLE_GROUPING,
    primary: {
      ...EMPTY_TABLE_GROUPING.primary,
      fieldId: "status",
      order: TableGroupOrder.Ascending,
    },
  });
  render(<SessionsBoard groupFieldId="status" groups={groups} />);
}

describe("SessionsBoard selection", () => {
  it("replaces the selection on a plain click", () => {
    renderBoard();
    fireEvent.click(card(FIRST, false));
    expect(card(FIRST, true)).toBeTruthy();
    fireEvent.click(card(SECOND, false));
    expect(card(SECOND, true)).toBeTruthy();
    expect(card(FIRST, false)).toBeTruthy();
  });

  it("adds and then removes a card on a modifier toggle click", () => {
    renderBoard();
    fireEvent.click(card(FIRST, false));
    fireEvent.click(card(SECOND, false), { ctrlKey: true });
    expect(card(FIRST, true)).toBeTruthy();
    expect(card(SECOND, true)).toBeTruthy();
    fireEvent.click(card(SECOND, true), { ctrlKey: true });
    expect(card(SECOND, false)).toBeTruthy();
    expect(card(FIRST, true)).toBeTruthy();
  });
});
