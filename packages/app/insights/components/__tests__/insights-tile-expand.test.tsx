import { InsightsSection } from "@repo/api/src/types/insights";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { type TileDescriptor, TileKind } from "../../lib/tile-catalog";
import { InsightsTile } from "../insights-tile";
import type { InsightsSectionData } from "../tile-content";

let chartMountCount = 0;
vi.mock("../tile-content", async () => {
  const actual =
    await vi.importActual<typeof import("../tile-content")>("../tile-content");
  return {
    ...actual,
    InsightsChartContent: () => {
      const [value, setValue] = useState("initial");
      const mounted = useRef(false);
      if (!mounted.current) {
        mounted.current = true;
        chartMountCount += 1;
      }
      useEffect(() => {}, []);
      return (
        <div data-testid="chart-body">
          <span data-testid="chart-state">{value}</span>
          <button onClick={() => setValue("changed")} type="button">
            Change chart state
          </button>
        </div>
      );
    },
  };
});

const CHART_TILE: TileDescriptor = {
  id: "chart:prTrend",
  section: InsightsSection.Delivery,
  title: "PR Trend",
  kind: TileKind.TimeSeries,
  dataKey: "prTrend",
  metricKey: "merged",
  metricLabel: "Merged",
  grid: { w: 6, h: 4 },
};

const EMPTY_SECTIONS = {} as InsightsSectionData;
const EXPAND_BUTTON_NAME = "Expand PR Trend";
const CLOSE_BUTTON_NAME_REGEX = /close/i;

function renderTile(node: ReactNode) {
  return render(node);
}

describe("InsightsTile chart-tile expand affordance (FEA-3751)", () => {
  it("renders a discoverable, aria-labeled expand control on each chart tile", () => {
    renderTile(
      <InsightsTile
        pinned={false}
        sections={EMPTY_SECTIONS}
        tile={CHART_TILE}
      />
    );

    const trigger = screen.getByRole("button", { name: EXPAND_BUTTON_NAME });
    expect(trigger).toBeInTheDocument();
    expect(trigger).not.toHaveAttribute("tabindex", "-1");
    expect(trigger).toHaveClass("insights-widget-control");
  });

  it("opens a full-screen modal dialog with the same chart content on activation", async () => {
    const user = userEvent.setup();
    renderTile(
      <InsightsTile
        pinned={false}
        sections={EMPTY_SECTIONS}
        tile={CHART_TILE}
      />
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: EXPAND_BUTTON_NAME }));

    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveAccessibleName("PR Trend");
    expect(within(dialog).getByTestId("chart-body")).toBeInTheDocument();
    expect(within(dialog).getByTestId("chart-body").closest(".group")).not.toBe(
      null
    );
  });

  it("dismisses the modal via the close button and via Escape", async () => {
    const user = userEvent.setup();
    renderTile(
      <InsightsTile
        pinned={false}
        sections={EMPTY_SECTIONS}
        tile={CHART_TILE}
      />
    );

    await user.click(screen.getByRole("button", { name: EXPAND_BUTTON_NAME }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: CLOSE_BUTTON_NAME_REGEX })
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: EXPAND_BUTTON_NAME }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("suppresses the grid-only drag handle and resize controls inside the expand modal", async () => {
    const user = userEvent.setup();
    renderTile(
      <InsightsTile
        onEditTile={vi.fn()}
        onResizeWidth={vi.fn()}
        onTogglePin={vi.fn()}
        pinned
        sections={EMPTY_SECTIONS}
        showDragHandle
        showResizeControls
        tile={CHART_TILE}
      />
    );

    expect(document.querySelector(".insights-drag-handle")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Full" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "1/2" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: EXPAND_BUTTON_NAME }));
    const dialog = screen.getByRole("dialog");

    expect(document.querySelector(".insights-drag-handle")).toBeNull();
    expect(
      within(dialog).queryByRole("button", { name: "Full" })
    ).not.toBeInTheDocument();
    expect(
      within(dialog).queryByRole("button", { name: "1/2" })
    ).not.toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Edit widget" })
    ).toBeInTheDocument();
  });

  it("closes the modal when the tile is removed (unpinned) while expanded", async () => {
    const user = userEvent.setup();
    const onTogglePin = vi.fn();
    renderTile(
      <InsightsTile
        onTogglePin={onTogglePin}
        pinned
        sections={EMPTY_SECTIONS}
        tile={CHART_TILE}
      />
    );

    await user.click(screen.getByRole("button", { name: EXPAND_BUTTON_NAME }));
    const dialog = screen.getByRole("dialog");

    await user.click(
      within(dialog).getByRole("button", { name: "Remove widget" })
    );
    expect(onTogglePin).toHaveBeenCalledWith(CHART_TILE.id);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps a single chart instance and preserves its state across expand → collapse", async () => {
    const user = userEvent.setup();
    chartMountCount = 0;
    renderTile(
      <InsightsTile
        pinned={false}
        sections={EMPTY_SECTIONS}
        tile={CHART_TILE}
      />
    );

    expect(chartMountCount).toBe(1);

    await user.click(
      screen.getByRole("button", { name: "Change chart state" })
    );
    expect(screen.getByTestId("chart-state")).toHaveTextContent("changed");

    await user.click(screen.getByRole("button", { name: EXPAND_BUTTON_NAME }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByTestId("chart-state")).toHaveTextContent(
      "changed"
    );
    expect(chartMountCount).toBe(1);
    expect(screen.getAllByTestId("chart-body")).toHaveLength(1);

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByTestId("chart-state")).toHaveTextContent("changed");
    expect(chartMountCount).toBe(1);
  });
});
