import { CostAvailability } from "@repo/app/agents/lib/cost-availability";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SESSION_COST_CELL_TEST_ID } from "../session-cost-cell";
import { SessionsTable } from "../session-detail-table";
import { createSessionTableRowFixture } from "../session-list-fixtures";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const SUBSCRIPTION_ROW: SessionTableRow = createSessionTableRowFixture({
  id: "session-subscription",
  costAvailability: CostAvailability.Subscription,
  costLabel: "$658.29",
  costTooltip: "Billed through your subscription",
});

const AVAILABLE_ROW: SessionTableRow = createSessionTableRowFixture({
  id: "session-available",
  costAvailability: CostAvailability.Available,
  costLabel: "$1.01",
  costTooltip: null,
});

const OVERSIZE_COST_LABEL = "$1,226,540.10";
const OVERSIZE_ROW: SessionTableRow = createSessionTableRowFixture({
  id: "session-oversize",
  costAvailability: CostAvailability.Available,
  costLabel: OVERSIZE_COST_LABEL,
  costTooltip: null,
});

function renderName(row: SessionTableRow, className: string) {
  return (
    <a className={className} href={`/sessions/${row.id}`}>
      {row.name}
    </a>
  );
}

function renderTable(items: SessionTableRow[]) {
  render(
    <SessionsTable items={items} mode="expanded" renderName={renderName} />
  );
  return screen.getAllByTestId(SESSION_COST_CELL_TEST_ID);
}

describe("Sessions Cost column renders plain numbers (ISS-5840)", () => {
  it("wraps a tooltip-carrying cost in no pill, border, or chip background", () => {
    const [cell] = renderTable([SUBSCRIPTION_ROW]);

    expect(cell).toHaveTextContent("$658.29");
    for (const chipClass of PILL_CLASSES) {
      expect(cell.className).not.toContain(chipClass);
      expect(cell.closest(`.${chipClass}`)).toBeNull();
    }
  });

  it("gives the explained and unexplained rows one identical text treatment", () => {
    const cells = renderTable([SUBSCRIPTION_ROW, AVAILABLE_ROW]);

    expect(cells).toHaveLength(2);
    expect(cells[0]).toHaveTextContent("$658.29");
    expect(cells[1]).toHaveTextContent("$1.01");
    for (const cell of cells) {
      expect(cell.className).toContain("text-sm");
      expect(cell.className).toContain("tabular-nums");
      for (const chipClass of PILL_CLASSES) {
        expect(cell.className).not.toContain(chipClass);
      }
    }
  });

  it("keeps the explanation reachable without a mouse after the chip is gone", () => {
    const cells = renderTable([SUBSCRIPTION_ROW, AVAILABLE_ROW]);

    expect(cells[0].tagName).toBe("BUTTON");
    expect(cells[1].tagName).toBe("SPAN");
  });

  it("aligns digits with tabular-nums so the column can be scanned", () => {
    const cells = renderTable([SUBSCRIPTION_ROW, AVAILABLE_ROW]);

    for (const cell of cells) {
      expect(cell.className).toContain("tabular-nums");
    }
  });

  it("never ellipsizes a figure too wide for the Cost track", () => {
    const [cell] = renderTable([OVERSIZE_ROW]);

    expect(cell).toHaveTextContent(OVERSIZE_COST_LABEL);
    for (const clippingClass of CLIPPING_CLASSES) {
      expect(cell.className).not.toContain(clippingClass);
      expect(cell.closest(`.${clippingClass}`)).toBeNull();
    }
  });

  it("still renders the shared empty glyph for a session that never ran", () => {
    render(
      <SessionsTable
        items={[
          createSessionTableRowFixture({
            id: "session-idle",
            costAvailability: CostAvailability.NoUsage,
            costLabel: "—",
            costTooltip: null,
          }),
        ]}
        mode="expanded"
        renderName={renderName}
      />
    );

    expect(screen.queryByTestId(SESSION_COST_CELL_TEST_ID)).toBeNull();
    expect(screen.queryByText("$0.00")).toBeNull();
  });
});

const PILL_CLASSES = ["rounded-full", "bg-input", "border-input-border"];

const CLIPPING_CLASSES = ["truncate", "text-ellipsis"];
