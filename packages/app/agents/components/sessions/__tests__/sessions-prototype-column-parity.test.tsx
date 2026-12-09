import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { LEADING_COLUMN_DATA_ID } from "@repo/design-system/lib/grid-table-v2-rows";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  SESSIONS_TOGGLEABLE_COLUMNS,
  sessionsToggleableColumns,
} from "../../../hooks/use-sessions-view-state";
import {
  resolveRenderedSessionColumnIds,
  SESSIONS_DEFAULT_VISIBLE_COLUMN_IDS,
  SESSIONS_SEAM_REQUIRED_COLUMN_IDS,
} from "../../../lib/sessions-column-visibility";
import {
  normalizeSessionColumnId,
  SESSIONS_AUTONOMY_COLUMN_ID,
  SESSIONS_BRANCHES_COLUMN_ID,
  SESSIONS_COLUMN_SPECS,
  SESSIONS_DATA_COLUMN_ORDER,
  SESSIONS_DEFAULT_HIDDEN_COLUMN_IDS,
  SESSIONS_ISSUES_COLUMN_ID,
  SESSIONS_LEGACY_BRANCHES_COLUMN_ID,
  SESSIONS_PROJECTS_COLUMN_ID,
} from "../../../lib/sessions-table-columns";
import { SessionsTable } from "../session-detail-table";
import { createSessionTableRowFixture } from "../session-list-fixtures";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const APPROVED_COLUMNS: readonly { id: string; defaultOn: boolean }[] = [
  { id: "status", defaultOn: true },
  { id: "tags", defaultOn: false },
  { id: "owner", defaultOn: true },
  { id: "collaborators", defaultOn: false },
  { id: "autonomy", defaultOn: true },
  { id: "projects", defaultOn: false },
  { id: "repo", defaultOn: true },
  { id: "branches", defaultOn: true },
  { id: "issues", defaultOn: false },
  { id: "agents", defaultOn: false },
  { id: "harness", defaultOn: true },
  { id: "model", defaultOn: true },
  { id: "duration", defaultOn: true },
  { id: "cost", defaultOn: true },
  { id: "started", defaultOn: false },
  { id: "updated", defaultOn: false },
  { id: "lastActivity", defaultOn: true },
];

const UNIMPLEMENTED_APPROVED_COLUMN_IDS: readonly string[] = [
  "collaborators",
  "agents",
];

const EXTRA_PRODUCTION_COLUMN_IDS: readonly string[] = [
  "pr",
  "merge",
  "comments",
];

const SHOWN_PRODUCTION_COLUMN_IDS: readonly string[] = ["priority"];

const ROW: SessionTableRow = createSessionTableRowFixture({
  autonomy: 88,
  branch: "feature/auth-guard",
  model: "opus-4.8",
  repo: "acme/app",
  status: "Working",
  user: { avatarUrl: null, name: "Pascoe Birchall" },
});

function renderName(row: SessionTableRow, className: string) {
  return (
    <a className={className} href={`/sessions/${row.id}`}>
      {row.name}
    </a>
  );
}

function renderedHeaderIds(): string[] {
  return screen
    .getAllByRole("columnheader")
    .map((cell) => cell.getAttribute("data-column-id"))
    .filter((id): id is string => Boolean(id) && id !== LEADING_COLUMN_DATA_ID);
}

describe("Sessions approved column contract (ISS-5770)", () => {
  it("declares the approved order for every implemented column", () => {
    const approvedOrder = APPROVED_COLUMNS.map((column) => column.id).filter(
      (id) => !UNIMPLEMENTED_APPROVED_COLUMN_IDS.includes(id)
    );
    const declaredOrder = SESSIONS_DATA_COLUMN_ORDER.filter(
      (id) =>
        !(
          EXTRA_PRODUCTION_COLUMN_IDS.includes(id) ||
          SHOWN_PRODUCTION_COLUMN_IDS.includes(id)
        )
    );
    expect(declaredOrder).toEqual(approvedOrder);
  });

  it("defaults exactly the approved ten ON columns, in order", () => {
    const expected = APPROVED_COLUMNS.filter(
      (column) =>
        column.defaultOn &&
        !UNIMPLEMENTED_APPROVED_COLUMN_IDS.includes(column.id)
    ).map((column) => column.id);
    expect(expected).toHaveLength(10);
    expect(SESSIONS_DEFAULT_VISIBLE_COLUMN_IDS).toEqual(expected);
  });

  it("renders that same default set, in that order, on a real screen", () => {
    render(
      <SessionsTable
        items={[ROW]}
        mode="expanded"
        renderName={renderName}
        visibleColumns={new Set(SESSIONS_DEFAULT_VISIBLE_COLUMN_IDS)}
      />
    );

    expect(renderedHeaderIds()).toEqual([
      ...SESSIONS_DEFAULT_VISIBLE_COLUMN_IDS,
    ]);
  });

  it("renders every column a bare mount can fill when no saved view narrows it", () => {
    render(
      <SessionsTable items={[ROW]} mode="expanded" renderName={renderName} />
    );

    expect(renderedHeaderIds()).toEqual(
      SESSIONS_DATA_COLUMN_ORDER.filter(
        (id) => !SESSIONS_SEAM_REQUIRED_COLUMN_IDS.has(id)
      )
    );
  });

  it("keeps pr and merge available but default-hidden", () => {
    for (const id of EXTRA_PRODUCTION_COLUMN_IDS) {
      expect(SESSIONS_DATA_COLUMN_ORDER).toContain(id);
      expect(SESSIONS_DEFAULT_HIDDEN_COLUMN_IDS).toContain(id);
      expect(SESSIONS_DEFAULT_VISIBLE_COLUMN_IDS).not.toContain(id);
    }
  });
});

describe("the Signals column is gone (ISS-5770)", () => {
  it("declares no qualifiers column", () => {
    expect(resolveRenderedSessionColumnIds()).not.toContain("qualifiers");
    expect(SESSIONS_DATA_COLUMN_ORDER).not.toContain("qualifiers");
  });

  it("renders no Signals header and no Signals menu entry", () => {
    render(
      <SessionsTable items={[ROW]} mode="expanded" renderName={renderName} />
    );
    expect(screen.queryByText("Signals")).not.toBeInTheDocument();
    expect(
      SESSIONS_TOGGLEABLE_COLUMNS.map((column) => column.label)
    ).not.toContain("Signals");
  });
});

describe("a re-shown default-hidden column lands in its declared slot (ISS-5770)", () => {
  it("renders Started immediately before Last active, not at the end", () => {
    const shown = [...SESSIONS_DEFAULT_VISIBLE_COLUMN_IDS, "started"];
    render(
      <SessionsTable
        items={[ROW]}
        mode="expanded"
        renderName={renderName}
        visibleColumns={new Set(shown)}
      />
    );
    const headers = [...screen.getAllByRole("columnheader")].map(
      (cell) => cell.textContent?.trim() ?? ""
    );
    const started = headers.findIndex((label) => label.includes("Started"));
    const lastActive = headers.findIndex((label) =>
      label.includes("Last active")
    );
    expect(started).toBeGreaterThan(-1);
    expect(lastActive).toBeGreaterThan(-1);
    expect(started).toBe(lastActive - 1);

    expect(started).toBeLessThan(headers.length - 1);
  });
});

describe("the View menu derives from the column declaration (ISS-5713)", () => {
  it("offers the declared columns, in declared order, minus Autonomy", () => {
    const expected = SESSIONS_DATA_COLUMN_ORDER.filter(
      (id) => id !== SESSIONS_AUTONOMY_COLUMN_ID
    );
    expect(SESSIONS_TOGGLEABLE_COLUMNS.map((column) => column.id)).toEqual(
      expected
    );
  });

  it("labels each entry with the declared label, so the menu cannot rename a column", () => {
    const labelById = new Map(
      SESSIONS_COLUMN_SPECS.map((spec) => [spec.id, String(spec.label)])
    );
    for (const column of SESSIONS_TOGGLEABLE_COLUMNS) {
      expect(column.label).toBe(labelById.get(column.id));
    }
  });

  it("hides the linked-entity entries until the surface supplies their seams", () => {
    const offIds = sessionsToggleableColumns().map((column) => column.id);
    expect(offIds).not.toContain(SESSIONS_PROJECTS_COLUMN_ID);
    expect(offIds).not.toContain(SESSIONS_ISSUES_COLUMN_ID);
    const onIds = sessionsToggleableColumns({
      hostSuppliedColumnIds: [...SESSIONS_SEAM_REQUIRED_COLUMN_IDS],
    }).map((column) => column.id);
    expect(onIds).toContain(SESSIONS_PROJECTS_COLUMN_ID);
    expect(onIds).toContain(SESSIONS_ISSUES_COLUMN_ID);
  });
});

describe("the branch -> branches rename keeps persisted views working (ISS-5770)", () => {
  it("declares the prototype's plural id and keeps the visible label", () => {
    const spec = SESSIONS_COLUMN_SPECS.find(
      (candidate) => candidate.id === SESSIONS_BRANCHES_COLUMN_ID
    );
    expect(spec?.label).toBe("Linked branches");
    expect(SESSIONS_DATA_COLUMN_ORDER).not.toContain(
      SESSIONS_LEGACY_BRANCHES_COLUMN_ID
    );
  });

  it("resolves a persisted legacy id to the renamed column", () => {
    expect(normalizeSessionColumnId(SESSIONS_LEGACY_BRANCHES_COLUMN_ID)).toBe(
      SESSIONS_BRANCHES_COLUMN_ID
    );

    expect(normalizeSessionColumnId("someFutureColumn")).toBe(
      "someFutureColumn"
    );

    expect(normalizeSessionColumnId(SESSIONS_BRANCHES_COLUMN_ID)).toBe(
      SESSIONS_BRANCHES_COLUMN_ID
    );
  });

  it("keeps a legacy hidden-column entry hiding the renamed column", () => {
    const rendered = resolveRenderedSessionColumnIds({
      hiddenColumnIds: [SESSIONS_LEGACY_BRANCHES_COLUMN_ID],
    });
    expect(rendered).not.toContain(SESSIONS_BRANCHES_COLUMN_ID);
  });
});
