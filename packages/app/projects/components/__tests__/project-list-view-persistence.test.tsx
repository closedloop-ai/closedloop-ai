import { Priority } from "@repo/api/src/types/common";
import { ProjectStatus } from "@repo/api/src/types/project";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ownRecordKey } from "../../../shared/remembered-view/remembered-view-record-key";
import { render } from "../../../shared/test-fixtures/render-with-nav";
import { ADA, GRACE } from "../../__tests__/project-summary-row-fixtures";
import { PROJECT_STATUS_LABELS } from "../../lib/project-constants";
import type { ProjectColumnPreferences } from "../../lib/project-saved-views";
import {
  PROJECT_SUMMARY_COLUMN_LABELS,
  PROJECT_SUMMARY_COLUMNS,
} from "../../lib/project-summary-columns";
import type { ProjectSummaryRow } from "../../lib/project-summary-row";
import {
  projectsRememberedViewHost,
  projectsViewStateKey,
} from "../../lib/projects-remembered-view";
import { ProjectList } from "../project-list";

const HOST = projectsRememberedViewHost("team-1", false);
const VIEWS_TRIGGER = /^Views$/;
const SAVE_ITEM = /Save current view/;
const SAVE_CONFIRM = /^Save view$/;
const VIEW_NAME = "Mine, grouped";
const SEEDED_VIEW_NAME = "Projects by owner";
const PERSONAL_SECTION = "Personal views";
const PRIORITY_COLUMN_LABEL = "Priority";
const OPTIONS_TRIGGER = /^Options$/;
const PRIORITY_COLUMN_ITEM = /^Priority$/;
const STATUS_COLUMN_LABEL = PROJECT_SUMMARY_COLUMN_LABELS.status;
const STATUS_COLUMN_ITEM = new RegExp(`^${STATUS_COLUMN_LABEL}$`);
const OWNER_COLUMN_LABEL = PROJECT_SUMMARY_COLUMN_LABELS.owner;
const CANONICAL_HEADERS = PROJECT_SUMMARY_COLUMNS.map((column) => column.label);

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));

function row(
  overrides: Partial<ProjectSummaryRow> & Pick<ProjectSummaryRow, "id" | "name">
): ProjectSummaryRow {
  return {
    childTaskCount: null,
    code: null,
    completionPercentage: null,
    dueDateLabel: null,
    dueDateMs: null,
    owner: null,
    priority: null,
    status: ProjectStatus.InProgress,
    updatedAtMs: 0,
    updatedLabel: "just now",
    ...overrides,
  };
}

const ROWS: ProjectSummaryRow[] = [
  row({ id: "1", name: "Apollo", priority: Priority.High }),
  row({ id: "2", name: "Borealis", priority: Priority.Low }),
];

function columnHeader(label: string) {
  return screen
    .queryAllByRole("columnheader")
    .find((header) => header.textContent?.includes(label));
}

function headerOrder(): string[] {
  return screen
    .getAllByRole("columnheader")
    .map((header) => header.textContent ?? "")
    .filter((text) => text.length > 0)
    .slice(1);
}

function priorityHeader() {
  return columnHeader(PRIORITY_COLUMN_LABEL);
}

function statusHeader() {
  return columnHeader(STATUS_COLUMN_LABEL);
}

async function toggleStatusColumn() {
  await userEvent.click(
    screen.getAllByRole("button", { name: OPTIONS_TRIGGER })[0]
  );
  await userEvent.click(
    await screen.findByRole("menuitem", { name: STATUS_COLUMN_ITEM })
  );
  await userEvent.keyboard("{Escape}");
}

async function openViewsMenu() {
  await userEvent.click(
    screen.getAllByRole("button", { name: VIEWS_TRIGGER })[0]
  );
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
});

describe("ProjectList saved views", () => {
  it("lists no view until this reader saves one", async () => {
    render(<ProjectList rememberedView={HOST} rows={ROWS} />);
    await openViewsMenu();
    expect(
      await screen.findByRole("menuitem", { name: SAVE_ITEM })
    ).toBeInTheDocument();
    expect(screen.queryByText(SEEDED_VIEW_NAME)).toBeNull();
    expect(screen.queryByText(PERSONAL_SECTION)).toBeNull();
  });

  it("keeps a saved view across a remount", async () => {
    const first = render(<ProjectList rememberedView={HOST} rows={ROWS} />);
    await openViewsMenu();
    await userEvent.click(
      await screen.findByRole("menuitem", { name: SAVE_ITEM })
    );
    await userEvent.type(await screen.findByRole("textbox"), VIEW_NAME);
    await userEvent.click(
      await screen.findByRole("button", { name: SAVE_CONFIRM })
    );
    expect(
      screen.getAllByRole("button", { name: VIEW_NAME }).length
    ).toBeGreaterThan(0);

    first.unmount();
    render(<ProjectList rememberedView={HOST} rows={ROWS} />);
    expect(
      screen.getAllByRole("button", { name: VIEW_NAME }).length
    ).toBeGreaterThan(0);
  });

  it("persists nothing when the host supplies no key", async () => {
    const first = render(<ProjectList rows={ROWS} />);
    await openViewsMenu();
    await userEvent.click(
      await screen.findByRole("menuitem", { name: SAVE_ITEM })
    );
    await userEvent.type(await screen.findByRole("textbox"), VIEW_NAME);
    await userEvent.click(
      await screen.findByRole("button", { name: SAVE_CONFIRM })
    );
    expect(
      screen.getAllByRole("button", { name: VIEW_NAME }).length
    ).toBeGreaterThan(0);

    first.unmount();
    render(<ProjectList rows={ROWS} />);
    expect(screen.queryByRole("button", { name: VIEW_NAME })).toBeNull();
    expect(localStorage.length).toBe(0);
  });
});

describe("ProjectList remembered arrangement (PLN-2273 Step 9)", {
  timeout: 30_000,
}, () => {
  const OWNED_ROWS: ProjectSummaryRow[] = [
    row({ id: "1", name: "Apollo", owner: ADA }),
    row({ id: "2", name: "Borealis", owner: GRACE }),
  ];

  function band(label: string) {
    return screen
      .getAllByRole("button")
      .find((button) => button.textContent === `${label}1`);
  }

  it("shows a status band no project holds by default", async () => {
    const user = userEvent.setup();
    render(<ProjectList rememberedView={HOST} rows={OWNED_ROWS} />);
    await user.click(
      screen.getByRole("button", {
        name: `${STATUS_COLUMN_LABEL} column options`,
      })
    );
    await user.click(await screen.findByRole("menuitem", { name: "Group" }));
    const notStarted = PROJECT_STATUS_LABELS[ProjectStatus.NotStarted];
    expect(
      screen
        .getAllByRole("button")
        .some((button) => button.textContent === `${notStarted}0`)
    ).toBe(true);
  });

  it("keeps the grouping and a collapsed band across a remount", async () => {
    const user = userEvent.setup();
    const first = render(
      <ProjectList rememberedView={HOST} rows={OWNED_ROWS} />
    );
    await user.click(
      screen.getByRole("button", {
        name: `${OWNER_COLUMN_LABEL} column options`,
      })
    );
    await user.click(await screen.findByRole("menuitem", { name: "Group" }));
    const adaBand = band(ADA.name);
    if (!adaBand) {
      throw new Error("no owner band");
    }
    await user.click(adaBand);
    expect(screen.queryByText("Apollo")).toBeNull();
    expect(screen.getByText("Borealis")).toBeInTheDocument();

    first.unmount();
    render(<ProjectList rememberedView={HOST} rows={OWNED_ROWS} />);
    expect(band(GRACE.name)).toBeDefined();
    expect(screen.queryByText("Apollo")).toBeNull();
    expect(screen.getByText("Borealis")).toBeInTheDocument();
  });
});

describe("ProjectList column visibility", () => {
  async function hidePriorityColumn() {
    await userEvent.click(
      screen.getAllByRole("button", { name: OPTIONS_TRIGGER })[0]
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: PRIORITY_COLUMN_ITEM })
    );
  }

  it("keeps a hidden column hidden across a remount", async () => {
    const first = render(<ProjectList rememberedView={HOST} rows={ROWS} />);
    expect(priorityHeader()).toBeDefined();
    await hidePriorityColumn();
    expect(priorityHeader()).toBeUndefined();

    first.unmount();
    render(<ProjectList rememberedView={HOST} rows={ROWS} />);
    expect(priorityHeader()).toBeUndefined();
  });

  it("hides and re-shows Status from Options, and keeps the choice across a remount (ISS-13814)", async () => {
    const first = render(<ProjectList rememberedView={HOST} rows={ROWS} />);
    expect(statusHeader()).toBeDefined();
    await toggleStatusColumn();
    expect(statusHeader()).toBeUndefined();

    first.unmount();
    const second = render(<ProjectList rememberedView={HOST} rows={ROWS} />);
    expect(statusHeader()).toBeUndefined();
    await toggleStatusColumn();
    expect(statusHeader()).toBeDefined();

    second.unmount();
    render(<ProjectList rememberedView={HOST} rows={ROWS} />);
    expect(statusHeader()).toBeDefined();
  });

  it("shows Status to a reader whose stored columns predate it (ISS-13814)", () => {
    seedColumns({
      columnOrder: ["priority", "owner", "dueDate", "updated"],
      columnWidths: { dueDate: 124, owner: 164, priority: 124, updated: 124 },
      hiddenColumnIds: ["owner"],
      leadingColumnWidth: 420,
    });
    render(<ProjectList rememberedView={HOST} rows={ROWS} />);

    expect(statusHeader()).toBeDefined();
    expect(columnHeader(OWNER_COLUMN_LABEL)).toBeUndefined();
  });

  it("places Status in its canonical slot for a stored order that predates it, and moves it (ISS-13814)", async () => {
    seedColumns({
      columnOrder: ["priority", "owner", "dueDate", "updated"],
      columnWidths: { dueDate: 124, owner: 164, priority: 124, updated: 124 },
      hiddenColumnIds: [],
      leadingColumnWidth: 420,
    });
    render(<ProjectList rememberedView={HOST} rows={ROWS} />);
    expect(headerOrder()).toEqual(CANONICAL_HEADERS);

    await userEvent.click(
      screen.getByRole("button", {
        name: `${STATUS_COLUMN_LABEL} column options`,
      })
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Move column" })
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Move right" })
    );
    expect(headerOrder()).toEqual([
      CANONICAL_HEADERS[1],
      CANONICAL_HEADERS[0],
      ...CANONICAL_HEADERS.slice(2),
    ]);
  });

  it("resets to every column when the host supplies no key", async () => {
    const first = render(<ProjectList rows={ROWS} />);
    await hidePriorityColumn();
    expect(priorityHeader()).toBeUndefined();

    first.unmount();
    render(<ProjectList rows={ROWS} />);
    expect(priorityHeader()).toBeDefined();
  });
});

function seedColumns(columns: ProjectColumnPreferences) {
  localStorage.setItem(
    ownRecordKey(projectsViewStateKey("team-1", false)),
    JSON.stringify({ columns })
  );
}
