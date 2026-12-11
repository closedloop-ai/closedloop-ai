import { ArtifactBulkKind } from "@repo/api/src/types/artifact-bulk-action";
import { ARTIFACT_STATUS_UNKNOWN_LABEL } from "@repo/api/src/types/artifact-status-display";
import { Priority } from "@repo/api/src/types/common";
import { ProjectStatus } from "@repo/api/src/types/project";
import { BULK_STATUS_ACTION_LABEL } from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import { mixedBulkActionCopy } from "@repo/app/shared/bulk-actions/mixed-action-confirmation";
import { createStoryDataTransfer } from "@repo/app/shared/storybook/story-drag";
import { rowDragHandle } from "@repo/app/shared/test-fixtures/row-drag-handle";
import { GRID_ROW_DRAG_TYPE } from "@repo/design-system/lib/grid-table-v2-group-drop";
import { priorityLabel } from "@repo/design-system/lib/priority-order";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ownRecordKey } from "../../../shared/remembered-view/remembered-view-record-key";
import { render } from "../../../shared/test-fixtures/render-with-nav";
import {
  ADA,
  GRACE,
  makeProjectSummaryRow,
} from "../../__tests__/project-summary-row-fixtures";
import { PROJECT_STATUS_LABELS } from "../../lib/project-constants";
import { PROJECT_NOUN } from "../../lib/project-noun";
import type { ProjectViewState } from "../../lib/project-saved-views";
import {
  PROJECT_SUMMARY_COLUMN_IDS,
  PROJECT_SUMMARY_COLUMN_LABELS,
  PROJECT_SUMMARY_LEADING_COLUMN_WIDTH_PX,
  PROJECT_SUMMARY_STATUS_GROUP_FIELD,
} from "../../lib/project-summary-columns";
import {
  INITIAL_PROJECT_FILTERS,
  UNKNOWN_STATUS_GROUP_KEY,
  UNOWNED_GROUP_KEY,
} from "../../lib/project-summary-view";
import {
  projectsRememberedViewHost,
  projectsViewStateKey,
} from "../../lib/projects-remembered-view";
import { ProjectList } from "../project-list";

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));

const VIEW_NAME = "Restored";
const UI_TEST_TIMEOUT_MS = 30_000;
const VIEWS_TRIGGER = /^Views$/;
const OPTIONS_TRIGGER = /^Options$/;
const STATUS_COLUMN_ITEM = new RegExp(
  `^${PROJECT_SUMMARY_COLUMN_LABELS.status}$`
);

const APOLLO = makeProjectSummaryRow({
  id: "1",
  name: "Apollo",
  owner: ADA,
  priority: Priority.High,
});
const BOREALIS = makeProjectSummaryRow({
  id: "2",
  name: "Borealis",
  owner: GRACE,
  priority: Priority.Low,
});
const ROWS = [APOLLO, BOREALIS];

const BASE_VIEW: ProjectViewState = {
  columnOrder: [...PROJECT_SUMMARY_COLUMN_IDS],
  columnWidths: {},
  filters: INITIAL_PROJECT_FILTERS,
  groupBy: "none",
  groupOrder: "custom",
  layout: "list",
  leadingColumnWidth: PROJECT_SUMMARY_LEADING_COLUMN_WIDTH_PX,
  secondaryGroupBy: "none",
  secondaryGroupOrder: "asc",
  showEmptyGroups: false,
  showEmptySubgroups: false,
  sortActive: false,
  sortBy: "name",
  sortDir: "asc",
  visibleColumnIds: [...PROJECT_SUMMARY_COLUMN_IDS],
};

async function renderWithView(
  overrides: Partial<ProjectViewState>,
  props: Partial<Parameters<typeof ProjectList>[0]> = {}
) {
  localStorage.setItem(
    ownRecordKey(projectsViewStateKey("team-1", false)),
    JSON.stringify({
      savedViews: {
        activeViewId: null,
        views: [
          {
            arrangement: { ...BASE_VIEW, ...overrides },
            id: "v1",
            name: VIEW_NAME,
          },
        ],
      },
    })
  );
  render(
    <ProjectList
      rememberedView={projectsRememberedViewHost("team-1", false)}
      rows={ROWS}
      {...props}
    />
  );
  const user = userEvent.setup();
  await user.click(screen.getAllByRole("button", { name: VIEWS_TRIGGER })[0]);
  await user.click(await screen.findByRole("menuitem", { name: VIEW_NAME }));
  return user;
}

function boardCells(): string[] {
  return [...document.querySelectorAll("[data-project-board-cell]")].map(
    (element) => element.getAttribute("data-project-board-cell") ?? ""
  );
}

function boardCell(key: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(
    `[data-project-board-cell="${key}"]`
  );
  if (!element) {
    throw new Error(`no board cell ${key}`);
  }
  return element;
}

function dropProject(projectId: string, cellKey: string) {
  fireEvent.drop(boardCell(cellKey), {
    dataTransfer: { getData: () => projectId },
  });
}

function dropGridProject(projectName: string, targetLabel: string) {
  const row = screen
    .getByText(projectName)
    .closest<HTMLElement>("[data-grid-row]");
  const source = row ? rowDragHandle(row) : null;
  const target = [
    ...document.querySelectorAll<HTMLElement>('[role="rowgroup"]'),
  ].find((group) => group.textContent?.includes(targetLabel));
  if (!(source && target)) {
    throw new Error("Project grid drag source or group target is missing");
  }
  const values = new Map<string, string>();
  const dataTransfer = {
    dropEffect: "",
    effectAllowed: "",
    getData: (type: string) => values.get(type) ?? "",
    setData: (type: string, value: string) => values.set(type, value),
    types: [GRID_ROW_DRAG_TYPE],
  };
  fireEvent.dragStart(source, { dataTransfer });
  fireEvent.dragOver(target, { dataTransfer });
  fireEvent.drop(target, { dataTransfer });
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
});

describe("ProjectList board from a restored view", {
  timeout: UI_TEST_TIMEOUT_MS,
}, () => {
  it("rewrites both grouped fields when a card is dropped into another cell", async () => {
    const onProjectGroupChange = vi.fn();
    await renderWithView(
      { groupBy: "owner", layout: "board", secondaryGroupBy: "priority" },
      { onProjectGroupChange }
    );
    expect(boardCells()).toEqual([
      `${ADA.id}/${Priority.High}`,
      `${GRACE.id}/${Priority.High}`,
      `${ADA.id}/${Priority.Low}`,
      `${GRACE.id}/${Priority.Low}`,
    ]);

    dropProject("1", `${GRACE.id}/${Priority.Low}`);
    expect(onProjectGroupChange).toHaveBeenCalledWith(
      { ...APOLLO, owner: GRACE, priority: Priority.Low },
      APOLLO
    );
  });

  it("restores a Status grouping and rewrites status on a drop (ISS-13950)", async () => {
    const onProjectGroupChange = vi.fn();
    const inProgress = { ...APOLLO, status: ProjectStatus.InProgress };
    const completed = { ...BOREALIS, status: ProjectStatus.Completed };
    await renderWithView(
      { groupBy: PROJECT_SUMMARY_STATUS_GROUP_FIELD.id, layout: "board" },
      { onProjectGroupChange, rows: [inProgress, completed] }
    );
    expect(boardCells()).toEqual([
      `${ProjectStatus.InProgress}/all`,
      `${ProjectStatus.Completed}/all`,
    ]);

    dropProject("1", `${ProjectStatus.Completed}/all`);
    expect(onProjectGroupChange).toHaveBeenCalledWith(
      { ...inProgress, status: ProjectStatus.Completed },
      inProgress
    );
  });

  it("refuses a drop onto the Unknown status band in another owner subgroup", async () => {
    const onProjectGroupChange = vi.fn();
    const known = { ...APOLLO, status: ProjectStatus.InProgress };
    const unknown = { ...BOREALIS, status: undefined };
    await renderWithView(
      {
        groupBy: PROJECT_SUMMARY_STATUS_GROUP_FIELD.id,
        layout: "board",
        secondaryGroupBy: "owner",
      },
      { onProjectGroupChange, rows: [known, unknown] }
    );

    dropProject("1", `${UNKNOWN_STATUS_GROUP_KEY}/${GRACE.id}`);
    expect(onProjectGroupChange).not.toHaveBeenCalled();

    dropProject("1", `${ProjectStatus.InProgress}/${GRACE.id}`);
    expect(onProjectGroupChange).toHaveBeenCalledExactlyOnceWith(
      { ...known, owner: GRACE },
      known
    );
  });

  it("disables drag when the host cannot persist a move", async () => {
    await renderWithView({ groupBy: "owner", layout: "board" });
    expect(screen.getByText("Apollo").closest("[draggable]")).toHaveAttribute(
      "draggable",
      "false"
    );
  });

  it("falls back to one undraggable All projects lane when the view has no grouping", async () => {
    const onProjectGroupChange = vi.fn();
    await renderWithView({ layout: "board" }, { onProjectGroupChange });
    expect(boardCells()).toEqual(["all/all"]);
    expect(screen.getByText("All projects")).toBeInTheDocument();
    expect(screen.getByText("Apollo").closest("[draggable]")).toHaveAttribute(
      "draggable",
      "false"
    );
  });

  it("drops a secondary grouping that repeats the primary one", async () => {
    await renderWithView({
      groupBy: "owner",
      layout: "board",
      secondaryGroupBy: "owner",
    });
    expect(boardCells()).toEqual([`${ADA.id}/all`, `${GRACE.id}/all`]);
  });
});

describe("ISS-13479 Project List grouped-list drag", {
  timeout: UI_TEST_TIMEOUT_MS,
}, () => {
  it("uses the existing priority group mutation from a saved list view", async () => {
    const onProjectGroupChange = vi.fn();
    await renderWithView(
      { groupBy: "priority", layout: "list", sortActive: true, sortBy: "name" },
      { onProjectGroupChange }
    );

    dropGridProject("Apollo", priorityLabel(Priority.Low));

    expect(onProjectGroupChange).toHaveBeenCalledExactlyOnceWith(
      { ...APOLLO, priority: Priority.Low },
      APOLLO
    );
  });

  it("refuses a drop onto the Unknown status band in another owner subgroup", async () => {
    const onProjectGroupChange = vi.fn();
    await renderWithView(
      {
        groupBy: PROJECT_SUMMARY_STATUS_GROUP_FIELD.id,
        layout: "list",
        secondaryGroupBy: "owner",
      },
      {
        onProjectGroupChange,
        rows: [
          { ...APOLLO, status: ProjectStatus.InProgress },
          { ...BOREALIS, status: undefined },
        ],
      }
    );

    dropGridProject("Apollo", ARTIFACT_STATUS_UNKNOWN_LABEL);

    expect(onProjectGroupChange).not.toHaveBeenCalled();
  });

  it("rejects a same-group drop without calling the mutation", async () => {
    const onProjectGroupChange = vi.fn();
    await renderWithView(
      { groupBy: "priority", layout: "list" },
      { onProjectGroupChange }
    );

    dropGridProject("Borealis", priorityLabel(Priority.Low));

    expect(onProjectGroupChange).not.toHaveBeenCalled();
  });

  describe("a selected row's handle carries the selection", () => {
    const CASSINI = makeProjectSummaryRow({
      id: "3",
      name: "Cassini",
      owner: ADA,
      priority: Priority.High,
    });
    const selectionOf = (...ids: string[]) => ({
      actions: [],
      enabled: true,
      onChange: vi.fn(),
      selectedIds: new Set(ids),
    });

    it("hands every selected project to the host in one call", async () => {
      const onProjectGroupChange = vi.fn();
      const onProjectGroupChanges = vi.fn();
      await renderWithView(
        { groupBy: "priority", layout: "list" },
        {
          bulkSelection: selectionOf(APOLLO.id, CASSINI.id),
          onProjectGroupChange,
          onProjectGroupChanges,
          rows: [APOLLO, BOREALIS, CASSINI],
        }
      );

      dropGridProject("Apollo", priorityLabel(Priority.Low));

      expect(onProjectGroupChanges).toHaveBeenCalledExactlyOnceWith([
        { nextRow: { ...APOLLO, priority: Priority.Low }, previousRow: APOLLO },
        {
          nextRow: { ...CASSINI, priority: Priority.Low },
          previousRow: CASSINI,
        },
      ]);
      expect(onProjectGroupChange).not.toHaveBeenCalled();
    });

    it("shows the drag chip with the number of selected projects the handle carries", async () => {
      await renderWithView(
        { groupBy: "priority", layout: "list" },
        {
          bulkSelection: selectionOf(APOLLO.id, CASSINI.id),
          onProjectGroupChange: vi.fn(),
          onProjectGroupChanges: vi.fn(),
          rows: [APOLLO, BOREALIS, CASSINI],
        }
      );
      const row = screen
        .getByText("Apollo")
        .closest<HTMLElement>("[data-grid-row]");
      const handle = row ? rowDragHandle(row) : null;
      if (!handle) {
        throw new Error("Apollo's drag handle is missing");
      }

      fireEvent.dragStart(handle, {
        dataTransfer: createStoryDataTransfer(),
      });

      const chip = screen.getByTestId("drag-preview-chip");
      expect(chip).toHaveTextContent("Apollo");
      expect(chip.querySelector("[data-drag-preview-count]")).toHaveTextContent(
        "2"
      );
    });

    it("moves only the dragged project when it is not selected", async () => {
      const onProjectGroupChange = vi.fn();
      const onProjectGroupChanges = vi.fn();
      await renderWithView(
        { groupBy: "priority", layout: "list" },
        {
          bulkSelection: selectionOf(CASSINI.id),
          onProjectGroupChange,
          onProjectGroupChanges,
          rows: [APOLLO, BOREALIS, CASSINI],
        }
      );

      dropGridProject("Apollo", priorityLabel(Priority.Low));

      expect(onProjectGroupChange).toHaveBeenCalledExactlyOnceWith(
        { ...APOLLO, priority: Priority.Low },
        APOLLO
      );
      expect(onProjectGroupChanges).not.toHaveBeenCalled();
    });

    describe("a mixed selection", () => {
      const STATUSLESS = makeProjectSummaryRow({
        id: "4",
        name: "Dawn",
        owner: GRACE,
        status: undefined,
      });
      const FINISHED = makeProjectSummaryRow({
        id: "5",
        name: "Europa",
        owner: GRACE,
        status: ProjectStatus.Completed,
      });
      const started = (row: ReturnType<typeof makeProjectSummaryRow>) => ({
        ...row,
        status: ProjectStatus.InProgress,
      });
      const rows = [started(APOLLO), STATUSLESS, started(CASSINI), FINISHED];
      const bulkRow = (row: ReturnType<typeof makeProjectSummaryRow>) => ({
        id: row.id,
        kind: ArtifactBulkKind.Project,
        label: row.name,
      });
      const copy = mixedBulkActionCopy(PROJECT_NOUN)({
        actionLabel: BULK_STATUS_ACTION_LABEL,
        applicableRows: [bulkRow(APOLLO), bulkRow(CASSINI)],
        execute: () => Promise.resolve(true),
        inapplicableRows: [bulkRow(STATUSLESS)],
        selectedRows: [APOLLO, STATUSLESS, CASSINI].map(bulkRow),
      });

      async function dropMixedSelection() {
        const onProjectGroupChanges = vi.fn();
        await renderWithView(
          { groupBy: PROJECT_SUMMARY_STATUS_GROUP_FIELD.id, layout: "list" },
          {
            bulkSelection: selectionOf(APOLLO.id, STATUSLESS.id, CASSINI.id),
            onProjectGroupChange: vi.fn(),
            onProjectGroupChanges,
            rows,
          }
        );
        dropGridProject(
          "Apollo",
          PROJECT_STATUS_LABELS[ProjectStatus.Completed]
        );
        return onProjectGroupChanges;
      }

      it("asks first, naming the project the band cannot take", async () => {
        const onProjectGroupChanges = await dropMixedSelection();
        expect(screen.getByRole("heading", { name: copy.title })).toBeVisible();
        expect(screen.getByRole("listitem")).toHaveTextContent(
          copy.formatInapplicableRow(bulkRow(STATUSLESS))
        );
        expect(onProjectGroupChanges).not.toHaveBeenCalled();
      });

      it("writes only the projects that can take the band on confirm", async () => {
        const onProjectGroupChanges = await dropMixedSelection();
        fireEvent.click(
          screen.getByRole("button", { name: copy.proceedLabel })
        );
        await waitFor(() =>
          expect(onProjectGroupChanges).toHaveBeenCalledExactlyOnceWith([
            {
              nextRow: { ...started(APOLLO), status: ProjectStatus.Completed },
              previousRow: started(APOLLO),
            },
            {
              nextRow: { ...started(CASSINI), status: ProjectStatus.Completed },
              previousRow: started(CASSINI),
            },
          ])
        );
      });

      it("writes nothing when the dialog is dismissed", async () => {
        const onProjectGroupChanges = await dropMixedSelection();
        fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(onProjectGroupChanges).not.toHaveBeenCalled();
      });
    });

    it("writes each selected project through the single-row handler for a host with no batch handler", async () => {
      const onProjectGroupChange = vi.fn();
      await renderWithView(
        { groupBy: "priority", layout: "list" },
        {
          bulkSelection: selectionOf(APOLLO.id, CASSINI.id),
          onProjectGroupChange,
          rows: [APOLLO, BOREALIS, CASSINI],
        }
      );

      dropGridProject("Apollo", priorityLabel(Priority.Low));

      expect(onProjectGroupChange).toHaveBeenCalledTimes(2);
    });
  });
});

describe("ProjectList columns from a view saved before Status (ISS-13814)", {
  timeout: UI_TEST_TIMEOUT_MS,
}, () => {
  const PRE_STATUS_VIEW: Partial<ProjectViewState> = {
    columnOrder: ["priority", "owner", "dueDate", "updated"],
    visibleColumnIds: ["priority", "dueDate", "updated"],
  };

  function columnHeader(label: string) {
    return screen
      .queryAllByRole("columnheader")
      .find((header) => header.textContent?.includes(label));
  }

  it("restores the columns the view saved, and Status is one toggle away", async () => {
    const user = await renderWithView(PRE_STATUS_VIEW);
    expect(columnHeader(PROJECT_SUMMARY_COLUMN_LABELS.priority)).toBeDefined();
    expect(columnHeader(PROJECT_SUMMARY_COLUMN_LABELS.owner)).toBeUndefined();
    expect(columnHeader(PROJECT_SUMMARY_COLUMN_LABELS.status)).toBeUndefined();

    await user.click(
      screen.getAllByRole("button", { name: OPTIONS_TRIGGER })[0]
    );
    await user.click(
      await screen.findByRole("menuitem", { name: STATUS_COLUMN_ITEM })
    );
    await user.keyboard("{Escape}");
    expect(columnHeader(PROJECT_SUMMARY_COLUMN_LABELS.status)).toBeDefined();
  });
});

describe("ProjectList filters from a restored view", {
  timeout: UI_TEST_TIMEOUT_MS,
}, () => {
  it("shows the active filter chip and only the matching rows", async () => {
    await renderWithView({
      filters: { ...INITIAL_PROJECT_FILTERS, priorities: [Priority.High] },
    });
    expect(
      screen.getByText(`Priority: ${priorityLabel(Priority.High)}`)
    ).toBeInTheDocument();
    expect(screen.getByText("Apollo")).toBeInTheDocument();
    expect(screen.queryByText(BOREALIS.name)).toBeNull();
  });

  it("says the filters matched nothing rather than that the team has no projects", async () => {
    await renderWithView({
      filters: { ...INITIAL_PROJECT_FILTERS, priorities: [Priority.Urgent] },
    });
    expect(
      screen.getByText("No projects match these filters")
    ).toBeInTheDocument();
  });
});

describe("ProjectList column header menu", {
  timeout: UI_TEST_TIMEOUT_MS,
}, () => {
  function headerOrder(): string[] {
    return screen
      .getAllByRole("columnheader")
      .map((header) => header.textContent ?? "")
      .filter((text) => text.length > 0);
  }

  async function moveOwner(
    user: ReturnType<typeof userEvent.setup>,
    item: string
  ) {
    await user.click(
      screen.getByRole("button", { name: "Owner column options" })
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Move column" })
    );
    await user.click(await screen.findByRole("menuitem", { name: item }));
  }

  it("starts from the declared column order", () => {
    render(<ProjectList rows={ROWS} />);
    expect(headerOrder().slice(1)).toEqual([
      "Status",
      "Priority",
      "Owner",
      "Due Date",
      "Updated",
    ]);
  });

  it.each([
    ["Move left", ["Status", "Owner", "Priority", "Due Date", "Updated"]],
    ["Move right", ["Status", "Priority", "Due Date", "Owner", "Updated"]],
    ["Move to start", ["Owner", "Status", "Priority", "Due Date", "Updated"]],
    ["Move to end", ["Status", "Priority", "Due Date", "Updated", "Owner"]],
  ])("reorders the Owner column with %s", async (item, expected) => {
    render(<ProjectList rows={ROWS} />);
    await moveOwner(userEvent.setup(), item);
    expect(headerOrder().slice(1)).toEqual(expected);
  });

  it("opens the toolbar filter popover from a filterable column's Filter item", async () => {
    render(<ProjectList rows={ROWS} />);
    const user = userEvent.setup();
    const filtersButton = screen.getByRole("button", { name: "Filters" });
    expect(filtersButton).toHaveAttribute("aria-expanded", "false");
    await user.click(
      screen.getByRole("button", { name: "Owner column options" })
    );
    await user.click(await screen.findByRole("menuitem", { name: "Filter" }));
    expect(filtersButton).toHaveAttribute("aria-expanded", "true");
    const panel = await screen.findByRole("dialog", { name: "Filters" });
    await waitFor(() =>
      expect(panel).toContainElement(document.activeElement as HTMLElement)
    );
  });

  it("closes a toolbar-opened Filter panel when focus moves out of it, as Group does", async () => {
    render(<ProjectList rows={ROWS} />);
    const user = userEvent.setup();
    const filtersButton = screen.getByRole("button", { name: "Filters" });
    await user.click(filtersButton);
    const panel = await screen.findByRole("dialog", { name: "Filters" });
    await waitFor(() =>
      expect(panel).toContainElement(document.activeElement as HTMLElement)
    );

    act(() => screen.getByRole("button", { name: "Group" }).focus());

    await waitFor(() =>
      expect(filtersButton).toHaveAttribute("aria-expanded", "false")
    );
  });

  it("groups the list by the column the header menu names", async () => {
    render(
      <ProjectList
        rows={[...ROWS, makeProjectSummaryRow({ id: "3", name: "Cassini" })]}
      />
    );
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: "Owner column options" })
    );
    await user.click(await screen.findByRole("menuitem", { name: "Group" }));
    const bandLabels = screen
      .getAllByRole("button")
      .map((button) => button.textContent ?? "");
    expect(bandLabels).toEqual(
      expect.arrayContaining([
        `${ADA.name}1`,
        `${GRACE.name}1`,
        `${UNOWNED_GROUP_KEY}1`,
      ])
    );
  });
});
