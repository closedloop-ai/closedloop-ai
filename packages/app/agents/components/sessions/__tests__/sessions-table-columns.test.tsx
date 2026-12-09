import { BranchProvenance } from "@repo/api/src/types/branch";
import { TOTAL_ESTIMATED_COST_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { TOTAL_ESTIMATED_COST_SESSIONS_COLUMN_LABELS } from "@repo/app/agents/lib/sessions-total-estimated-cost-columns";
import { provenanceChipLabel } from "@repo/app/shared/components/provenance-chip";
import {
  columnBoundariesPx as boundariesForTemplate,
  trackWidthsPx as widthsForTemplate,
} from "@repo/app/test/grid-track-geometry";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { CARD_FALLBACK_BREAKPOINT } from "@repo/design-system/lib/column-order";
import { render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SESSIONS_GLANCEABLE_COLUMNS,
  SESSIONS_TOGGLEABLE_COLUMNS,
  sessionsToggleableColumns,
} from "../../../hooks/use-sessions-view-state";
import {
  SESSIONS_LEGIBLE_COLUMN_BUDGET_PX,
  SESSIONS_OWNER_COLUMN_ID,
  SESSIONS_OWNER_COLUMN_WIDTH_PX,
  SESSIONS_UPDATED_COLUMN_ID,
} from "../../../lib/sessions-table-columns";
import { SessionsTable } from "../session-detail-table";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import { sessionsColumnLabel } from "./sessions-column-label.test-helpers";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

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

const EXPECTED_HEADERS_IN_ORDER = [
  "Session",
  "Status",
  "Owner",
  "Autonomy",
  "Repository",
  "Linked branches",
  "Harness",
  "Model",
  "Duration",
  TOTAL_ESTIMATED_COST_LABEL,
  "Started",
  "Updated",
  "Last active",
  "PR",
  "Merge",
  "Comments",
] as const;

function headerRowElement(): HTMLElement {
  const headerRow = screen.getByText("Session").closest(".grid");
  if (!(headerRow instanceof HTMLElement)) {
    throw new Error("Could not find the sessions table header row");
  }
  return headerRow;
}

function headerLabelsInOrder(): string[] {
  return [...headerRowElement().children]
    .map((cell) => cell.textContent?.trim() ?? "")
    .filter((label) => label.length > 0);
}

function trackWidthsPx(): number[] {
  return widthsForTemplate(headerRowElement().style.gridTemplateColumns);
}

function columnBoundariesPx(): number[] {
  return boundariesForTemplate(headerRowElement().style.gridTemplateColumns);
}

function columnIndexOf(label: string): number {
  const index = headerLabelsInOrder().indexOf(label);
  if (index < 0) {
    throw new Error(`No "${label}" column is rendered`);
  }
  return index;
}

function columnRightEdgePx(label: string): number {
  return columnBoundariesPx()[columnIndexOf(label)];
}

function columnLeftEdgePx(label: string): number {
  const index = columnIndexOf(label);
  return columnBoundariesPx()[index] - trackWidthsPx()[index];
}

const NATURAL_LAYOUT_CONTAINER_PX = 4000;

const DESKTOP_CONTENT_WIDTH_PX = 1108;

let restoreContainerWidth: (() => void) | null = null;

afterEach(() => {
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

function renderAtContainerWidth(
  containerWidthPx: number,
  element: ReactElement
) {
  restoreContainerWidth?.();
  restoreContainerWidth = stubContainerWidthPx(containerWidthPx);
  return render(element);
}

describe("SessionsTable column set + order — prototype reconciliation (FEA-4006)", () => {
  beforeEach(() => {
    restoreContainerWidth = stubContainerWidthPx(NATURAL_LAYOUT_CONTAINER_PX);
  });

  it("renders exactly the expected columns, in order, with Owner shown by default", () => {
    render(
      <SessionsTable items={[ROW]} mode="expanded" renderName={renderName} />
    );
    expect(headerLabelsInOrder()).toEqual([...EXPECTED_HEADERS_IN_ORDER]);
  });

  it("keeps the prototype's leading order: Status, Owner, Autonomy, Repository", () => {
    render(
      <SessionsTable items={[ROW]} mode="expanded" renderName={renderName} />
    );
    const labels = headerLabelsInOrder();
    expect(labels.indexOf("Status")).toBeLessThan(labels.indexOf("Owner"));
    expect(labels.indexOf("Owner")).toBeLessThan(labels.indexOf("Autonomy"));
    expect(labels.indexOf("Autonomy")).toBeLessThan(
      labels.indexOf("Repository")
    );
    expect(labels.indexOf("Repository")).toBeLessThan(
      labels.indexOf("Linked branches")
    );
    expect(labels.indexOf("Started")).toBeLessThan(
      labels.indexOf("Last active")
    );
    expect(labels.indexOf("Last active")).toBeLessThan(labels.indexOf("PR"));
  });

  it("hides Owner when a visibleColumns set omits it, keeping Autonomy (the always-on exemption)", () => {
    render(
      <SessionsTable
        items={[ROW]}
        mode="expanded"
        renderName={renderName}
        visibleColumns={new Set(["status", "repo", "branch", "pr"])}
      />
    );
    const labels = headerLabelsInOrder();
    expect(labels).not.toContain(sessionsColumnLabel(SESSIONS_OWNER_COLUMN_ID));
    expect(labels).toContain("Status");
    expect(labels).toContain("Autonomy");
  });

  it("keeps Status fully on-screen at the narrowest width the grid renders", () => {
    render(
      <SessionsTable items={[ROW]} mode="expanded" renderName={renderName} />
    );
    expect(columnRightEdgePx("Status")).toBeLessThanOrEqual(
      SESSIONS_LEGIBLE_COLUMN_BUDGET_PX
    );
  });

  it("records that Cost now sits past the legible-width budget in the default order", () => {
    render(
      <SessionsTable items={[ROW]} mode="expanded" renderName={renderName} />
    );
    expect(columnRightEdgePx(TOTAL_ESTIMATED_COST_LABEL)).toBeGreaterThan(
      SESSIONS_LEGIBLE_COLUMN_BUDGET_PX
    );
  });

  it("renders the whole cost value in the Cost column, undivided", () => {
    render(
      <SessionsTable
        items={[{ ...ROW, costLabel: "$772.39" }]}
        mode="expanded"
        renderName={renderName}
      />
    );
    const costCell = screen
      .getByText("$772.39")
      .closest('[data-column-id="cost"]');
    expect(costCell).not.toBeNull();
  });

  it("right-aligns the cost figure within its track", () => {
    render(
      <SessionsTable
        items={[{ ...ROW, costLabel: "$772.39" }]}
        mode="expanded"
        renderName={renderName}
      />
    );
    const costCell = screen
      .getByText("$772.39")
      .closest('[data-column-id="cost"]');
    expect(costCell?.querySelector(".justify-end")).not.toBeNull();
  });

  it("lets a persisted column order win over the default, budget included", () => {
    const preFixOrder = [
      "owner",
      "status",
      "repo",
      "branch",
      "pr",
      "cost",
      "started",
    ];
    render(
      <SessionsTable
        columnOrder={preFixOrder}
        items={[ROW]}
        mode="expanded"
        renderName={renderName}
      />
    );
    const labels = headerLabelsInOrder();
    expect(labels.indexOf(TOTAL_ESTIMATED_COST_LABEL)).toBeGreaterThan(
      labels.indexOf("PR")
    );
    expect(columnRightEdgePx(TOTAL_ESTIMATED_COST_LABEL)).toBeGreaterThan(
      SESSIONS_LEGIBLE_COLUMN_BUDGET_PX
    );
  });

  it("keeps the columns-menu order in step with the default rendered order", () => {
    render(
      <SessionsTable items={[ROW]} mode="expanded" renderName={renderName} />
    );
    const renderedLabels = headerLabelsInOrder();
    const menuLabels: string[] = sessionsToggleableColumns().map(
      (column) =>
        TOTAL_ESTIMATED_COST_SESSIONS_COLUMN_LABELS[column.id] ?? column.label
    );
    const renderedToggleableLabels = renderedLabels.filter((label) =>
      menuLabels.includes(label)
    );
    expect(renderedToggleableLabels).toEqual(menuLabels);
    expect(
      SESSIONS_TOGGLEABLE_COLUMNS.map((column) => column.label)
    ).not.toContain("Signals");
  });

  it("renders the provenance chip only on a mount that opts in (ISS-5666 / ISS-5770)", () => {
    const agentLabel = provenanceChipLabel(BranchProvenance.Agent);
    if (agentLabel === null) {
      throw new Error("Agent provenance renders no chip label");
    }
    const { unmount } = render(
      <SessionsTable
        items={[{ ...ROW, provenance: BranchProvenance.Agent }]}
        mode="expanded"
        renderName={renderName}
        showProvenanceChip
      />
    );
    expect(screen.getByText(agentLabel)).toBeInTheDocument();
    unmount();

    render(
      <SessionsTable
        items={[{ ...ROW, provenance: BranchProvenance.Agent }]}
        mode="expanded"
        renderName={renderName}
      />
    );
    expect(screen.queryByText(agentLabel)).not.toBeInTheDocument();
  });

  it("SESSIONS_GLANCEABLE_COLUMNS drives an Owner-free glanceable table", () => {
    expect(SESSIONS_GLANCEABLE_COLUMNS.has("owner")).toBe(false);
    render(
      <SessionsTable
        items={[ROW]}
        mode="expanded"
        renderName={renderName}
        visibleColumns={SESSIONS_GLANCEABLE_COLUMNS}
      />
    );
    expect(headerLabelsInOrder()).not.toContain(
      sessionsColumnLabel(SESSIONS_OWNER_COLUMN_ID)
    );
  });

  it("SESSIONS_GLANCEABLE_COLUMNS omits the default-hidden Updated column", () => {
    expect(SESSIONS_GLANCEABLE_COLUMNS.has(SESSIONS_UPDATED_COLUMN_ID)).toBe(
      false
    );
    render(
      <SessionsTable
        items={[ROW]}
        mode="expanded"
        renderName={renderName}
        visibleColumns={SESSIONS_GLANCEABLE_COLUMNS}
      />
    );
    expect(headerLabelsInOrder()).not.toContain(
      sessionsColumnLabel(SESSIONS_UPDATED_COLUMN_ID)
    );
  });

  it("SESSIONS_GLANCEABLE_COLUMNS keeps the other default-hidden columns", () => {
    for (const id of ["pr", "merge", "started"]) {
      expect(SESSIONS_GLANCEABLE_COLUMNS.has(id)).toBe(true);
    }
    render(
      <SessionsTable
        items={[ROW]}
        mode="expanded"
        renderName={renderName}
        visibleColumns={SESSIONS_GLANCEABLE_COLUMNS}
      />
    );
    expect(headerLabelsInOrder()).toContain("PR");
  });
});

describe("SessionsTable whole-column fold (ISS-4889)", () => {
  it("renders no partially-visible column at the desktop content width", () => {
    renderAtContainerWidth(
      DESKTOP_CONTENT_WIDTH_PX,
      <SessionsTable items={[ROW]} mode="expanded" renderName={renderName} />
    );

    expect(columnBoundariesPx()).toContain(DESKTOP_CONTENT_WIDTH_PX);
  });

  it("renders no partial column at the narrowest width the grid renders", () => {
    renderAtContainerWidth(
      CARD_FALLBACK_BREAKPOINT,
      <SessionsTable items={[ROW]} mode="expanded" renderName={renderName} />
    );

    expect(columnBoundariesPx()).toContain(CARD_FALLBACK_BREAKPOINT);
    expect(columnLeftEdgePx(TOTAL_ESTIMATED_COST_LABEL)).toBeGreaterThanOrEqual(
      CARD_FALLBACK_BREAKPOINT
    );
  });

  it("widens only the leading track, leaving every data column at its declared width", () => {
    renderAtContainerWidth(
      DESKTOP_CONTENT_WIDTH_PX,
      <SessionsTable items={[ROW]} mode="expanded" renderName={renderName} />
    );

    const widths = trackWidthsPx();
    expect(widths[0]).toBe(476);
    expect(widths.slice(1, 4)).toEqual([
      132,
      SESSIONS_OWNER_COLUMN_WIDTH_PX,
      140,
    ]);
  });

  it("protects a user's persisted order too — without silently reordering it", () => {
    const preFixOrder = [
      "owner",
      "status",
      "repo",
      "branch",
      "pr",
      "cost",
      "started",
    ];
    renderAtContainerWidth(
      DESKTOP_CONTENT_WIDTH_PX,
      <SessionsTable
        columnOrder={preFixOrder}
        items={[ROW]}
        mode="expanded"
        renderName={renderName}
      />
    );

    const labels = headerLabelsInOrder();
    expect(labels.indexOf(TOTAL_ESTIMATED_COST_LABEL)).toBeGreaterThan(
      labels.indexOf("PR")
    );
    expect(columnBoundariesPx()).toContain(DESKTOP_CONTENT_WIDTH_PX);
    expect(columnLeftEdgePx(TOTAL_ESTIMATED_COST_LABEL)).toBeGreaterThanOrEqual(
      DESKTOP_CONTENT_WIDTH_PX
    );
  });

  it("leaves the declared template alone when the table already fits its container", () => {
    renderAtContainerWidth(
      NATURAL_LAYOUT_CONTAINER_PX,
      <SessionsTable items={[ROW]} mode="expanded" renderName={renderName} />
    );

    expect(trackWidthsPx()[0]).toBe(300);
  });
});
