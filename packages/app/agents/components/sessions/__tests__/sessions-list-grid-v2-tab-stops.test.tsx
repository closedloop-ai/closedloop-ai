import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import type { GridTableV2Column } from "@repo/design-system/components/ui/grid-table-v2";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import { SessionsListGridV2 } from "../sessions-list-grid-v2";
import { emptySessionsGridSelection } from "./sessions-selection.test-helpers";
import { renderWithFlags } from "./synced-sessions-table.test-helpers";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const ROWS: readonly SessionTableRow[] = [
  createSessionTableRowFixture({ id: "ses-1", name: "agent/first-row" }),
];

const COLUMNS: readonly GridTableV2Column[] = [
  { id: "actions", label: "Actions" },
];

const OPEN_LABEL = "Open first-row";
const RERUN_LABEL = "Rerun first-row";
const BEFORE_LABEL = "Before the grid";
const AFTER_LABEL = "After the grid";

function renderGrid() {
  stubContainerWidthPx(1400);
  return renderWithFlags(
    <>
      <button type="button">{BEFORE_LABEL}</button>
      <SessionsListGridV2
        columnOrder={COLUMNS.map((column) => column.id)}
        columns={COLUMNS}
        columnWidths={{ actions: 160 }}
        gridTemplateColumns="240px 160px"
        headerActions={{
          getFilterContent: () => null,
          onGroup: () => undefined,
        }}
        items={ROWS}
        leadingColumnWidth={240}
        mode="expanded"
        onColumnWidthChange={() => undefined}
        onLeadingColumnWidthChange={() => undefined}
        onSort={() => undefined}
        renderCell={() => (
          <>
            <button type="button">{OPEN_LABEL}</button>
            <button type="button">{RERUN_LABEL}</button>
          </>
        )}
        renderLead={(row) => <a href={`/sessions/${row.id}`}>{row.name}</a>}
        selection={emptySessionsGridSelection()}
        showGroupCounts={false}
        sortBy={null}
        sortDir="asc"
      />
      <button type="button">{AFTER_LABEL}</button>
    </>,
    []
  );
}

function describeTabStop(element: Element | null): string {
  if (!(element instanceof HTMLElement)) {
    return "none";
  }
  const cell = element.closest<HTMLElement>("[data-grid-cell]");
  if (cell === element) {
    return `gridcell:${cell.closest<HTMLElement>("[data-grid-row]")?.dataset.gridRowId}`;
  }
  const label =
    element.textContent?.trim() || element.getAttribute("aria-label");
  if (cell) {
    return `incell:${label}`;
  }
  const header = element.closest<HTMLElement>("[role='columnheader']");
  return header ? `header:${header.textContent?.trim()}` : `outside:${label}`;
}

async function tabSequenceThroughGrid(): Promise<string[]> {
  const user = userEvent.setup();
  screen.getByRole("button", { name: BEFORE_LABEL }).focus();
  const sequence: string[] = [];
  for (let step = 0; step < 20; step += 1) {
    await user.tab();
    const stop = describeTabStop(document.activeElement);
    sequence.push(stop);
    if (stop === `outside:${AFTER_LABEL}`) {
      return sequence;
    }
  }
  return sequence;
}

describe("SessionsListGridV2 tab order", () => {
  it("enters the grid once", async () => {
    renderGrid();

    expect(await tabSequenceThroughGrid()).toEqual([
      "gridcell:ses-1",
      `outside:${AFTER_LABEL}`,
    ]);
  });

  it("keeps a cell's second control reachable once the cell is entered", async () => {
    renderGrid();
    const user = userEvent.setup();
    const cell = screen
      .getByRole("button", { name: OPEN_LABEL })
      .closest<HTMLElement>("[data-grid-cell]");
    if (!cell) {
      throw new Error("the data cell did not render");
    }

    cell.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: OPEN_LABEL })).toHaveFocus();

    await user.tab();
    expect(screen.getByRole("button", { name: RERUN_LABEL })).toHaveFocus();
  });
});
