import { composeStory } from "@storybook/react";
import { fireEvent, userEvent, within } from "storybook/test";
import { describe, expect, it } from "vitest";
import { GenericArtifactTableDemo } from "../../../packages/app/shared/components/generic-artifact-surface/generic-artifact-table";

const ROW_ONE = "artifact-1";
const ROW_TWO = "artifact-2";
const ROW_THREE = "artifact-3";
const ALL_ROWS = [ROW_ONE, ROW_TWO, ROW_THREE];
const ROW_ONE_TITLE = "Unified artifact experience";
const ROW_TWO_SLUG = "FEA-2477";
const STATUS_COLUMN_LABEL = "Status";
const APPROVED_OPTION = "Approved";
const COLUMN_OPTIONS_SUFFIX = " column options";
const FILTER_ITEM = "Filter";
const GROUP_ITEM = "Group";
const TAB_BUDGET = 20;
const FIRST_OWNER_NAME = "Ottilie Eastwick";
const SECOND_OWNER_NAME = "Pascoe Birchall";
const FAVORITE_LABEL_PREFIX = /^Remove /;
const FAVORITE_LABEL_SUFFIX = / from favorites$/;

async function renderTable() {
  const Story = composeStory(
    { render: () => <GenericArtifactTableDemo initialFields={[]} /> },
    {
      title: "Test/GenericArtifactKeyboardSelection",
      component: GenericArtifactTableDemo,
    }
  );
  await Story.run();
  return within(document.body);
}

describe("Grid Table V2 parity demo — Space toggles the focused row", () => {
  it("selects the focused row and deselects it on a second press", async () => {
    await renderTable();
    focusDataCell(ROW_TWO, "status");

    await userEvent.keyboard("[Space]");
    expect(selectionOf(ALL_ROWS)).toEqual([false, true, false]);

    await userEvent.keyboard("[Space]");
    expect(selectionOf(ALL_ROWS)).toEqual([false, false, false]);
  });

  it("toggles from the LEAD cell too, not only from a data cell", async () => {
    await renderTable();
    focusLeadCell(ROW_ONE);

    await userEvent.keyboard("[Space]");

    expect(selectionOf(ALL_ROWS)).toEqual([true, false, false]);
  });

  it("adds to an existing selection instead of replacing it", async () => {
    await renderTable();
    focusDataCell(ROW_ONE, "status");
    await userEvent.keyboard("[Space]");
    focusDataCell(ROW_THREE, "status");
    await userEvent.keyboard("[Space]");

    expect(selectionOf(ALL_ROWS)).toEqual([true, false, true]);
  });
});

describe("Grid Table V2 parity demo — Space inside an entered cell", () => {
  it("types a space into an open text editor and leaves selection alone", async () => {
    const screen = await renderTable();
    focusLeadCell(ROW_ONE);
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{Enter}");
    const editor = screen.getByRole("textbox", {
      name: "Edit artifact name for FEA-2481",
    });
    expect(editor).toHaveFocus();

    await userEvent.keyboard("{End}[Space]");

    expect((editor as HTMLInputElement).value).toBe(`${ROW_ONE_TITLE} `);
    expect(selectionOf(ALL_ROWS)).toEqual([false, false, false]);
  });

  it("presses the entered star instead of toggling the row", async () => {
    const screen = await renderTable();
    const star = screen.getByRole("button", {
      name: `Remove ${ROW_ONE_TITLE} from favorites`,
    });
    focusCellOf(star);

    await userEvent.keyboard("{Enter}");
    expect(star).toHaveFocus();
    await userEvent.keyboard("[Space]");

    expect(
      screen.getByRole("button", { name: `Add ${ROW_ONE_TITLE} to favorites` })
    ).toHaveAttribute("aria-pressed", "false");
    expect(selectionOf(ALL_ROWS)).toEqual([false, false, false]);
  });

  it("still toggles the row when the same cell is only FOCUSED, not entered", async () => {
    const screen = await renderTable();
    const star = screen.getByRole("button", {
      name: `Remove ${ROW_ONE_TITLE} from favorites`,
    });
    focusCellOf(star);

    await userEvent.keyboard("[Space]");

    expect(selectionOf(ALL_ROWS)).toEqual([true, false, false]);
    expect(star).toHaveAttribute("aria-pressed", "true");
  });
});

describe("Grid Table V2 parity demo — Shift+Arrow extends from the anchor", () => {
  it("extends downward from a row set by Space", async () => {
    await renderTable();
    focusDataCell(ROW_ONE, "status");
    await userEvent.keyboard("[Space]");

    await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}");

    expect(selectionOf(ALL_ROWS)).toEqual([true, true, false]);
  });

  it("extends from the row a POINTER last clicked, not from the top", async () => {
    await renderTable();
    clickRow(ROW_TWO);
    await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}");

    expect(selectionOf(ALL_ROWS)).toEqual([false, true, true]);
  });

  it("extends upward across the same range", async () => {
    await renderTable();
    clickRow(ROW_THREE);
    await userEvent.keyboard("{Shift>}{ArrowUp}{/Shift}");

    expect(selectionOf(ALL_ROWS)).toEqual([false, true, true]);
  });

  it("skips a row inside a COLLAPSED group the range spans", async () => {
    const screen = await renderTable();
    await groupByStatus(screen);
    const middleGroup = screen
      .getAllByRole("button", { expanded: true })
      .find((header) => rowIdsUnder(header).includes(ROW_TWO));
    if (!middleGroup) {
      throw new Error("no group header holds the middle row");
    }

    await userEvent.click(middleGroup);
    expect(renderedRowIds()).toEqual([ROW_THREE, ROW_ONE]);

    clickRow(ROW_THREE);
    await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}");

    expect(announcedSelection()).toBe(selectionSentence(2));
    expect(selectionOf([ROW_ONE, ROW_THREE])).toEqual([true, true]);
    await userEvent.click(middleGroup);
    expect(renderedRowIds()).toEqual([ROW_THREE, ROW_ONE, ROW_TWO]);
    expect(selectionOf([ROW_TWO])).toEqual([false]);
  });
});

describe("Grid Table V2 parity demo — Ctrl/Cmd+A selects the visible rows", () => {
  it("selects every row under Ctrl+A", async () => {
    await renderTable();
    focusDataCell(ROW_TWO, "status");

    await userEvent.keyboard("{Control>}a{/Control}");

    expect(selectionOf(ALL_ROWS)).toEqual([true, true, true]);
  });

  it("selects every row under Cmd+A", async () => {
    await renderTable();
    focusDataCell(ROW_TWO, "status");

    await userEvent.keyboard("{Meta>}a{/Meta}");

    expect(selectionOf(ALL_ROWS)).toEqual([true, true, true]);
  });

  it("selects only the FILTERED rows, and leaves the hidden ones unselected", async () => {
    const screen = await renderTable();
    await filterStatusToApproved(screen);
    const visible = renderedRowIds();
    const hidden = ALL_ROWS.filter((id) => !visible.includes(id));
    expect(hidden.length).toBeGreaterThan(0);

    focusDataCell(visible[0] as string, "status");
    await userEvent.keyboard("{Control>}a{/Control}");
    expect(selectionOf(visible)).toEqual(visible.map(() => true));
    expect(announcedSelection()).toBe(selectionSentence(visible.length));

    await clearStatusFilter(screen);
    expect(renderedRowIds()).toEqual(ALL_ROWS);
    expect(selectionOf(hidden)).toEqual(hidden.map(() => false));
  });

  it("skips rows hidden inside a COLLAPSED group", async () => {
    const screen = await renderTable();
    await groupByStatus(screen);
    const firstGroup = screen.getAllByRole("button", { expanded: true })[0];
    const collapsedRowIds = rowIdsUnder(firstGroup as HTMLElement);
    expect(collapsedRowIds.length).toBeGreaterThan(0);

    await userEvent.click(firstGroup as HTMLElement);
    const stillVisible = renderedRowIds();
    expect(stillVisible).not.toContain(collapsedRowIds[0]);

    focusDataCell(stillVisible[0] as string, "status");
    await userEvent.keyboard("{Control>}a{/Control}");

    expect(announcedSelection()).toBe(selectionSentence(stillVisible.length));
    expect(selectionOf(stillVisible)).toEqual(stillVisible.map(() => true));
  });

  it("leaves the chord to an entered text editor", async () => {
    const screen = await renderTable();
    focusLeadCell(ROW_ONE);
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{Enter}");
    expect(
      screen.getByRole("textbox", { name: "Edit artifact name for FEA-2481" })
    ).toHaveFocus();

    await userEvent.keyboard("{Control>}a{/Control}");

    expect(selectionOf(ALL_ROWS)).toEqual([false, false, false]);
  });
});

describe("Grid Table V2 parity demo — bulk actions from the keyboard", () => {
  it("has no bulk action bar until a selection exists", async () => {
    const screen = await renderTable();
    expect(screen.queryByRole("toolbar")).toBeNull();

    focusDataCell(ROW_ONE, "status");
    await userEvent.keyboard("[Space]");

    expect(screen.getByRole("toolbar")).toBeTruthy();
  });

  it("is reachable by Tab from the grid once a selection exists", async () => {
    const screen = await renderTable();
    focusDataCell(ROW_THREE, "status");
    await userEvent.keyboard("[Space]");
    const toolbar = screen.getByRole("toolbar");

    let reached = false;
    for (let step = 0; step < TAB_BUDGET; step += 1) {
      await userEvent.tab();
      if (toolbar.contains(document.activeElement)) {
        reached = true;
        break;
      }
    }

    expect(reached).toBe(true);
  });

  it("favorites every selected row from the keyboard", async () => {
    const screen = await renderTable();
    selectRowsByClick(ROW_TWO, ROW_THREE);
    const favorite = screen.getByRole("button", {
      name: `Favorite ${selectionSentence(2)}`,
    });

    favorite.focus();
    await userEvent.keyboard("{Enter}");

    expect(favoritedTitles()).toContain("Artifact interaction principles");
    expect(favoritedTitles()).toContain("Prototype generic artifact shells");
  });

  it("assigns an owner to every selected row through the keyboard menu", async () => {
    const screen = await renderTable();
    selectRowsByClick(ROW_TWO, ROW_THREE);
    const assign = screen.getByRole("button", {
      name: `Assign owner of ${selectionSentence(2)}`,
    });

    assign.focus();
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{ArrowDown}{Enter}");

    const ownerCells = [ROW_TWO, ROW_THREE].map((rowId) =>
      dataCell(rowId, "owner").textContent?.trim()
    );
    expect(new Set(ownerCells).size).toBe(1);
    expect(ownerCells[0]).toContain(SECOND_OWNER_NAME);
    expect(ownerCells[0]).not.toContain(FIRST_OWNER_NAME);
  });

  it("clears the selection from the keyboard and retires the bar", async () => {
    const screen = await renderTable();
    selectRowsByClick(ROW_TWO, ROW_THREE);
    expect(selectionOf(ALL_ROWS)).toEqual([false, true, true]);

    screen.getByRole("button", { name: "Clear selection" }).focus();
    await userEvent.keyboard("{Enter}");

    expect(selectionOf(ALL_ROWS)).toEqual([false, false, false]);
    expect(screen.queryByRole("toolbar")).toBeNull();
  });

  it("returns focus to the grid cell the user came from on clear", async () => {
    const screen = await renderTable();
    focusDataCell(ROW_TWO, "status");
    await userEvent.keyboard("[Space]");

    screen.getByRole("button", { name: "Clear selection" }).focus();
    await userEvent.keyboard("{Enter}");

    expect(dataCell(ROW_TWO, "status")).toHaveFocus();
  });
});

describe("Grid Table V2 parity demo — selection reaches assistive tech", () => {
  it("reports aria-selected per row in both states", async () => {
    await renderTable();
    expect(rowElement(ROW_TWO).getAttribute("aria-selected")).toBe("false");

    focusDataCell(ROW_TWO, "status");
    await userEvent.keyboard("[Space]");

    expect(rowElement(ROW_TWO).getAttribute("aria-selected")).toBe("true");
    expect(rowElement(ROW_ONE).getAttribute("aria-selected")).toBe("false");
  });

  it("announces the selected count as a polite status region", async () => {
    const screen = await renderTable();
    const status = screen.getByRole("status", {
      name: "No artifacts selected",
    });
    expect(status).toHaveTextContent("No artifacts selected");

    focusDataCell(ROW_ONE, "status");
    await userEvent.keyboard("[Space]");
    expect(status).toHaveTextContent(selectionSentence(1));

    focusDataCell(ROW_TWO, "status");
    await userEvent.keyboard("[Space]");
    expect(status).toHaveTextContent(selectionSentence(2));
  });

  it("announces the count falling back to zero when the selection clears", async () => {
    const screen = await renderTable();
    selectRowsByClick(ROW_TWO);
    const status = screen.getByRole("status", {
      name: selectionSentence(1),
    });

    screen.getByRole("button", { name: "Clear selection" }).focus();
    await userEvent.keyboard("{Enter}");

    expect(status).toHaveTextContent("No artifacts selected");
  });
});

function selectionSentence(count: number): string {
  return `${count} ${count === 1 ? "artifact" : "artifacts"} selected`;
}

function rowElement(rowId: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(
    `[data-grid-row-id="${rowId}"]`
  );
  if (!row) {
    throw new Error(`no rendered row for ${rowId}`);
  }
  return row;
}

function renderedRowIds(): string[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>("[data-grid-row-id]")
  ).map((row) => row.dataset.gridRowId ?? "");
}

function selectionOf(rowIds: readonly string[]): boolean[] {
  return rowIds.map(
    (rowId) => rowElement(rowId).getAttribute("aria-selected") === "true"
  );
}

function dataCell(rowId: string, columnId: string): HTMLElement {
  const cell = rowElement(rowId).querySelector<HTMLElement>(
    `[data-column-id="${columnId}"]`
  );
  if (!cell) {
    throw new Error(`no ${columnId} cell in ${rowId}`);
  }
  return cell;
}

function focusDataCell(rowId: string, columnId: string): void {
  dataCell(rowId, columnId).focus();
}

function focusCellOf(control: HTMLElement): void {
  const cell = control.closest<HTMLElement>("[data-grid-cell]");
  if (!cell) {
    throw new Error("control is not inside a navigable grid cell");
  }
  cell.focus();
}

function focusLeadCell(rowId: string): void {
  const slug = rowId === ROW_TWO ? ROW_TWO_SLUG : "FEA-2481";
  const rename = within(rowElement(rowId)).getByRole("button", {
    name: `Edit artifact name for ${slug}`,
  });
  focusCellOf(rename);
}

function announcedSelection(): string {
  const status = document.querySelector<HTMLElement>('[aria-live="polite"]');
  return status?.textContent?.trim() ?? "";
}

function favoritedTitles(): string[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[aria-pressed="true"]')
  ).map((button) =>
    (button.getAttribute("aria-label") ?? "")
      .replace(FAVORITE_LABEL_PREFIX, "")
      .replace(FAVORITE_LABEL_SUFFIX, "")
  );
}

function clickRow(
  rowId: string,
  modifiers: { ctrlKey?: boolean; shiftKey?: boolean } = {}
): void {
  const surface = rowElement(rowId).querySelector<HTMLElement>(
    "[data-row-selection-surface]"
  );
  if (!surface) {
    throw new Error(`no row selection surface in ${rowId}`);
  }
  fireEvent.click(surface, modifiers);
}

function selectRowsByClick(...rowIds: readonly string[]): void {
  const [first, ...rest] = rowIds;
  clickRow(first as string);
  for (const rowId of rest) {
    clickRow(rowId, { ctrlKey: true });
  }
}

function rowIdsUnder(groupHeader: HTMLElement): string[] {
  const section = groupHeader.closest<HTMLElement>('[role="rowgroup"]');
  if (!section) {
    throw new Error("group header is not inside a rowgroup");
  }
  return Array.from(
    section.querySelectorAll<HTMLElement>("[data-grid-row-id]")
  ).map((row) => row.dataset.gridRowId ?? "");
}

async function groupByStatus(screen: ReturnType<typeof within>): Promise<void> {
  await userEvent.click(
    screen.getByRole("button", {
      name: `${STATUS_COLUMN_LABEL}${COLUMN_OPTIONS_SUFFIX}`,
    })
  );
  await userEvent.click(
    within(document.body).getByRole("menuitem", { name: GROUP_ITEM })
  );
}

async function openStatusFilterMenu(
  screen: ReturnType<typeof within>
): Promise<void> {
  await userEvent.click(
    screen.getByRole("button", {
      name: `${STATUS_COLUMN_LABEL}${COLUMN_OPTIONS_SUFFIX}`,
    })
  );
  await userEvent.click(
    within(document.body).getByRole("menuitem", { name: FILTER_ITEM })
  );
}

function approvedFilterOption(): HTMLElement {
  const option = within(document.body)
    .getAllByRole("menuitemcheckbox")
    .find((candidate) => candidate.textContent?.trim() === APPROVED_OPTION);
  if (!option) {
    throw new Error("no Approved status filter option");
  }
  return option;
}

async function filterStatusToApproved(
  screen: ReturnType<typeof within>
): Promise<void> {
  await openStatusFilterMenu(screen);
  await userEvent.click(approvedFilterOption());
  await userEvent.keyboard("{Escape}");
}

async function clearStatusFilter(
  screen: ReturnType<typeof within>
): Promise<void> {
  await openStatusFilterMenu(screen);
  await userEvent.click(approvedFilterOption());
  await userEvent.keyboard("{Escape}");
}
