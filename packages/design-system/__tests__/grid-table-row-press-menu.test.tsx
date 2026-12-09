import { ContextMenuItem } from "@closedloop-ai/design-system/components/ui/context-menu";
import { GridTable } from "@closedloop-ai/design-system/components/ui/grid-table";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

type Row = { id: string; name: string; status: string };

const ROWS: Row[] = [
  { id: "1", name: "Alpha", status: "Active" },
  { id: "2", name: "Beta", status: "Draft" },
];

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {
      // jsdom has no layout; Radix focuses the first item.
    };
  }
});

afterEach(() => {
  vi.useRealTimers();
});

/** The agent-detail Branches tab's shape: the v1 grid, as rows or as cards. */
function renderTable(mode: "expanded" | "compact") {
  return render(
    <GridTable<Row>
      cardRender={(row) => <div data-testid={`card-${row.id}`}>{row.name}</div>}
      columns={[{ id: "status", label: "Status" }]}
      getRowId={(row) => row.id}
      gridTemplateColumns="minmax(200px, 1fr) 120px"
      items={ROWS}
      leadingLabel="Branch"
      mode={mode}
      renderCell={(_columnId, row) => row.status}
      renderLead={(row) => <span>{row.name}</span>}
      renderRowContextMenu={(row) => (
        <ContextMenuItem>{`Delete ${row.name}`}</ContextMenuItem>
      )}
    />
  );
}

function holdTouch(target: HTMLElement) {
  fireEvent.pointerDown(target, {
    clientX: 12,
    clientY: 12,
    pointerId: 9,
    pointerType: "touch",
  });
  act(() => {
    vi.advanceTimersByTime(500);
  });
}

describe("v1 GridTable row menu on a touch long-press (ISS-14491 Q-010, Q-012)", () => {
  it("opens the pressed row's menu in the row layout", () => {
    vi.useFakeTimers();
    renderTable("expanded");
    const row = screen.getByText("Beta").closest<HTMLElement>('[role="row"]');
    if (!row) {
      throw new Error("Missing the Beta row");
    }
    holdTouch(row);
    expect(
      screen.getByRole("menuitem", { name: "Delete Beta" })
    ).toBeInTheDocument();
  });

  it("opens the pressed card's menu in the card layout", () => {
    vi.useFakeTimers();
    renderTable("compact");
    holdTouch(screen.getByTestId("card-1"));
    expect(
      screen.getByRole("menuitem", { name: "Delete Alpha" })
    ).toBeInTheDocument();
  });

  it("opens nothing before the hold completes", () => {
    vi.useFakeTimers();
    renderTable("compact");
    fireEvent.pointerDown(screen.getByTestId("card-2"), {
      pointerId: 9,
      pointerType: "touch",
    });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
