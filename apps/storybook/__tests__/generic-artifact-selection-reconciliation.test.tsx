import { composeStory } from "@storybook/react";
import { userEvent, within } from "storybook/test";
import { describe, expect, it } from "vitest";
import {
  artifactColumnDefinitions,
  initialArtifactRows,
} from "../../../packages/app/shared/components/generic-artifact-surface/fixtures";
import { GenericArtifactTableDemo } from "../../../packages/app/shared/components/generic-artifact-surface/generic-artifact-table";

const ROW_ONE = "artifact-1";
const ROW_TWO = "artifact-2";
const ROW_THREE = "artifact-3";
const ALL_ROWS = [ROW_ONE, ROW_TWO, ROW_THREE];
const STATUS_COLUMN_LABEL = "Status";
const FILTER_ITEM = "Filter";
const APPROVED_OPTION = "Approved";
const NOTHING_SELECTED = "No artifacts selected";
const ONE_SELECTED = "1 artifact selected";
const TWO_SELECTED = "2 artifacts selected";
const FIRST_OWNER = initialArtifactRows[0]?.owner.name ?? "";
const OWNER_COLUMN_LABEL = artifactColumnDefinitions.find(
  ({ id }) => id === "owner"
)?.label;
if (!OWNER_COLUMN_LABEL) {
  throw new Error("Expected the canonical artifact Owner column definition");
}
const RECONCILIATION_CASE_TIMEOUT_MS = 15_000;

async function renderTable() {
  const Story = composeStory(
    { render: () => <GenericArtifactTableDemo initialFields={[]} /> },
    {
      title: "Test/GenericArtifactSelectionReconciliation",
      component: GenericArtifactTableDemo,
    }
  );
  await Story.run();
  return within(document.body);
}

function rowElement(rowId: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(
    `[data-grid-row-id="${rowId}"]`
  );
  if (!row) {
    throw new Error(`no row ${rowId}`);
  }
  return row;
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

async function toggleRow(rowId: string): Promise<void> {
  dataCell(rowId, "status").focus();
  await userEvent.keyboard("[Space]");
}

function announcement(): string {
  const region = document.querySelector<HTMLElement>("output[aria-live]");
  if (!region) {
    throw new Error("no selection announcer in the document");
  }
  return region.textContent ?? "";
}

async function filterStatusToApproved(): Promise<void> {
  const trigger = within(document.body).getByLabelText(
    `${STATUS_COLUMN_LABEL} column options`
  );
  await userEvent.click(trigger);
  await userEvent.click(
    within(document.body).getByRole("menuitem", { name: FILTER_ITEM })
  );
  const option = within(document.body)
    .getAllByRole("menuitemcheckbox")
    .find((candidate) => candidate.textContent?.trim() === APPROVED_OPTION);
  if (!option) {
    throw new Error(`no ${APPROVED_OPTION} filter option`);
  }
  await userEvent.click(option);
}

async function groupByOwner(): Promise<void> {
  await userEvent.click(
    within(document.body).getByLabelText(`${OWNER_COLUMN_LABEL} column options`)
  );
  await userEvent.click(
    within(document.body).getByRole("menuitem", { name: "Group" })
  );
}

function ownerGroupToggle(): HTMLElement {
  const toggle = within(document.body)
    .getAllByRole("button")
    .find((candidate) => candidate.textContent?.includes(FIRST_OWNER));
  if (!toggle) {
    throw new Error(`no ${FIRST_OWNER} group toggle`);
  }
  return toggle;
}

describe("Grid Table V2 parity demo — selection reconciliation", () => {
  it(
    "drops rows a filter takes away, and announces the smaller count",
    async () => {
      await renderTable();
      await toggleRow(ROW_ONE);
      await toggleRow(ROW_THREE);
      expect(selectionOf(ALL_ROWS)).toEqual([true, false, true]);
      expect(announcement()).toBe(TWO_SELECTED);

      await filterStatusToApproved();

      expect(selectionOf([ROW_TWO])).toEqual([false]);
      expect(announcement()).toBe(NOTHING_SELECTED);
    },
    RECONCILIATION_CASE_TIMEOUT_MS
  );

  it(
    "keeps a selected row the filter does not take",
    async () => {
      await renderTable();
      await toggleRow(ROW_TWO);
      expect(announcement()).toBe(ONE_SELECTED);

      await filterStatusToApproved();

      expect(selectionOf([ROW_TWO])).toEqual([true]);
      expect(announcement()).toBe(ONE_SELECTED);
    },
    RECONCILIATION_CASE_TIMEOUT_MS
  );

  it(
    "drops a selected row when its internally owned group collapses",
    async () => {
      await renderTable();
      await groupByOwner();
      await toggleRow(ROW_ONE);
      await toggleRow(ROW_TWO);
      expect(announcement()).toBe(TWO_SELECTED);

      const toggle = ownerGroupToggle();
      await userEvent.click(toggle);
      expect(
        document.querySelector(`[data-grid-row-id="${ROW_ONE}"]`)
      ).toBeNull();
      await userEvent.click(toggle);

      expect(selectionOf([ROW_ONE, ROW_TWO])).toEqual([false, true]);
      expect(announcement()).toBe(ONE_SELECTED);
    },
    RECONCILIATION_CASE_TIMEOUT_MS
  );
});
