import { BranchKpiState } from "@repo/api/src/types/branch";
import { InsightsSection, KpiFormat } from "@repo/api/src/types/insights";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { METRIC_CARD_NO_DATA_LABEL } from "@repo/design-system/components/ui/primitives/metric-card";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { GitHubConnectAction } from "../../../github/lib/github-connect-action";
import { GITHUB_CONNECT_COPY } from "../../../github/lib/github-connect-copy";
import type {
  DashboardPins,
  GridPosition,
} from "../../hooks/use-dashboard-pins";
import { gridLayoutSchema } from "../../lib/dashboard-schema";
import { DashboardGrid } from "../dashboard-grid";
import { getMetricValueRow } from "./metric-card-test-utils";

type GridItemLayout = { i: string; x: number; y: number; w: number; h: number };

const CONNECT_GITHUB_BUTTON_NAME = /connect (?:to )?github/i;
const medianPrSizeValuePattern = /^128\s*lines$/;
const locMergedValuePattern = /^4[,.]?200$/;

type MockGridProps = {
  children?: ReactNode;
  className?: string;
  dragConfig?: { handle?: string; cancel?: string; bounded?: boolean };
  layouts?: Record<string, GridItemLayout[]>;
  onLayoutChange?: (
    current: GridItemLayout[],
    allLayouts: Record<string, GridItemLayout[]>
  ) => void;
};

const captured = vi.hoisted(() => ({ props: null as MockGridProps | null }));

vi.mock("react-grid-layout", () => {
  function Responsive(props: MockGridProps) {
    captured.props = props;
    return (
      <div
        className={props.className}
        data-draggable-cancel={props.dragConfig?.cancel}
        data-draggable-handle={props.dragConfig?.handle}
        data-testid="responsive-grid"
      >
        {props.children}
      </div>
    );
  }

  return {
    Responsive,
    useContainerWidth: () => ({
      width: 1200,
      mounted: true,
      containerRef: { current: null },
      measureWidth: () => {},
    }),
    verticalCompactor: () => [],
  };
});

const utilizationSections = {
  [InsightsSection.Utilization]: {
    kpis: [
      {
        key: "sessions",
        label: "Sessions",
        value: 42,
        format: KpiFormat.Number,
        sub: "agent sessions run",
        deltaPct: null,
      },
    ],
    charts: {
      eventActivity: { series: [], points: [] },
      reviewQueue: [],
    },
  },
};

const emptyTimeSeries = { series: [], points: [] };
const deliverySectionsWithUnitKpis = {
  [InsightsSection.Delivery]: {
    kpis: [
      {
        key: "pr-size",
        label: "Median PR size",
        value: 128,
        format: KpiFormat.Number,
        sub: "Median changed lines per merged PR",
        deltaPct: null,
      },
      {
        key: "loc",
        label: "Merged LOC",
        value: 4200,
        format: KpiFormat.Number,
        sub: "Lines merged",
        deltaPct: null,
      },
    ],
    charts: {
      prTrend: emptyTimeSeries,
      prByRepo: [],
      meanTimeToMerge: [],
      prByState: [],
      branchLifespan: [],
      branchesWithoutPr: [],
    },
  },
};

function makePins(overrides: Partial<DashboardPins> = {}): DashboardPins {
  return {
    tiles: ["kpi:sessions"],
    layout: {},
    settings: {},
    isPinned: () => true,
    getTileSettings: () => ({}),
    pinTile: vi.fn(),
    replaceTile: vi.fn(),
    unpinTile: vi.fn(),
    togglePin: vi.fn(),
    setTileSettings: vi.fn(),
    setLayout: vi.fn(),
    resetToDefault: vi.fn(),
    ...overrides,
  };
}

describe("DashboardGrid", () => {
  it("ISS-14567 shows a pending section's KPI tile as a skeleton, never No data", () => {
    const { container } = render(
      <DashboardGrid
        availableSections={[InsightsSection.Utilization]}
        loadingSections={new Set([InsightsSection.Utilization])}
        onAddTiles={vi.fn()}
        onEditTile={vi.fn()}
        pins={makePins()}
        sections={{}}
      />
    );

    expect(container.querySelector('[data-slot="skeleton"]')).not.toBeNull();
    expect(
      screen.queryByText(METRIC_CARD_NO_DATA_LABEL)
    ).not.toBeInTheDocument();
  });

  it("marks controls as drag-cancel targets", () => {
    const pins = makePins();

    render(
      <DashboardGrid
        availableSections={[InsightsSection.Utilization]}
        onAddTiles={vi.fn()}
        onEditTile={vi.fn()}
        pins={pins}
        sections={utilizationSections}
      />
    );

    const grid = screen.getByTestId("responsive-grid");
    expect(grid).toHaveClass("insights-dashboard-grid");
    expect(grid).toHaveAttribute(
      "data-draggable-cancel",
      ".insights-widget-control"
    );
    expect(grid).toHaveAttribute(
      "data-draggable-handle",
      ".insights-drag-handle"
    );
    expect(screen.getByLabelText("Edit widget")).toHaveClass(
      "insights-widget-control"
    );
    expect(screen.getByLabelText("Metric details")).toHaveClass(
      "insights-widget-control"
    );
    expect(screen.getByLabelText("Remove widget")).toHaveClass(
      "insights-widget-control"
    );
    expect(
      screen.getByRole("button", { name: "1/2" }).parentElement
    ).toHaveClass("insights-widget-control");
  });

  it("keeps width controls clickable", () => {
    const setLayout = vi.fn();
    const pins = makePins({ setLayout });

    render(
      <DashboardGrid
        availableSections={[InsightsSection.Utilization]}
        onAddTiles={vi.fn()}
        onEditTile={vi.fn()}
        pins={pins}
        sections={utilizationSections}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "1/2" }));

    expect(setLayout).toHaveBeenCalledWith({
      "kpi:sessions": { x: 0, y: 0, w: 6, h: 2 },
    });
  });

  it("renders a connect affordance for gated GitHub tiles instead of zero data", () => {
    const onConnectGitHub = vi.fn();
    const pins = makePins({ tiles: ["kpi:merged"] });

    render(
      <DashboardGrid
        availableSections={[InsightsSection.Delivery]}
        getTileAvailability={() => ({ state: BranchKpiState.Gated })}
        githubConnect={{
          action: GitHubConnectAction.Connect,
          onConnect: onConnectGitHub,
        }}
        onAddTiles={vi.fn()}
        onEditTile={vi.fn()}
        pins={pins}
        sections={{
          [InsightsSection.Delivery]: {
            kpis: [
              {
                key: "merged",
                label: "Merged PRs",
                value: 0,
                format: KpiFormat.Number,
                sub: "pull requests",
                deltaPct: null,
              },
            ],
            charts: {
              prTrend: emptyTimeSeries,
              prByRepo: [],
              meanTimeToMerge: [],
              prByState: [],
              branchLifespan: [],
              branchesWithoutPr: [],
            },
          },
        }}
      />
    );

    expect(
      screen.queryByText(
        GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].gatedMetricExplanation
      )
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: CONNECT_GITHUB_BUTTON_NAME })
    );
    expect(onConnectGitHub).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });

  it("renders unavailable GitHub tiles without falling back to zero data", () => {
    const pins = makePins({ tiles: ["kpi:merged"] });

    render(
      <DashboardGrid
        availableSections={[InsightsSection.Delivery]}
        getTileAvailability={() => ({ state: BranchKpiState.Unavailable })}
        onAddTiles={vi.fn()}
        onEditTile={vi.fn()}
        pins={pins}
        sections={{
          [InsightsSection.Delivery]: {
            kpis: [
              {
                key: "merged",
                label: "Merged PRs",
                value: 0,
                format: KpiFormat.Number,
                sub: "pull requests",
                deltaPct: null,
              },
            ],
            charts: {
              prTrend: emptyTimeSeries,
              prByRepo: [],
              meanTimeToMerge: [],
              prByState: [],
              branchLifespan: [],
              branchesWithoutPr: [],
            },
          },
        }}
      />
    );

    expect(
      screen.getByText(
        "This GitHub metric is unavailable for the selected scope."
      )
    ).toBeInTheDocument();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });

  it("renders unit labels for pinned delivery KPI tiles", () => {
    const pins = makePins({ tiles: ["kpi:pr-size", "kpi:kloc"] });

    render(
      <DashboardGrid
        availableSections={[InsightsSection.Delivery]}
        onAddTiles={vi.fn()}
        onEditTile={vi.fn()}
        pins={pins}
        sections={deliverySectionsWithUnitKpis}
      />
    );

    expect(getMetricValueRow("Median PR size")).toHaveTextContent(
      medianPrSizeValuePattern
    );
    expect(
      within(getMetricValueRow("Median PR size")).getByText("lines")
    ).toBeInTheDocument();
    expect(getMetricValueRow("Merged LOC")).toHaveTextContent(
      locMergedValuePattern
    );
    expect(
      within(getMetricValueRow("Merged LOC")).queryByText("KLOC")
    ).not.toBeInTheDocument();
  });

  it("persists the lg layout when it changes", () => {
    const setLayout = vi.fn();
    const pins = makePins({ setLayout });

    render(
      <DashboardGrid
        availableSections={[InsightsSection.Utilization]}
        onAddTiles={vi.fn()}
        onEditTile={vi.fn()}
        pins={pins}
        sections={utilizationSections}
      />
    );

    act(() =>
      captured.props?.onLayoutChange?.(
        [{ i: "kpi:sessions", x: 0, y: 0, w: 6, h: 2 }],
        { lg: [{ i: "kpi:sessions", x: 0, y: 0, w: 6, h: 2 }] }
      )
    );

    expect(setLayout).toHaveBeenCalledWith({
      "kpi:sessions": { x: 0, y: 0, w: 6, h: 2 },
    });
  });

  it("renders a tile whose stored position was corrupt at its authored height on lg and md", () => {
    const pins = makePins({
      layout: gridLayoutSchema.parse({
        "kpi:sessions": { x: 0, y: 0, w: 12, h: 0 },
      }),
    });
    expect(pins.layout).toEqual({});

    render(
      <DashboardGrid
        availableSections={[InsightsSection.Utilization]}
        onAddTiles={vi.fn()}
        onEditTile={vi.fn()}
        pins={pins}
        sections={utilizationSections}
      />
    );

    for (const breakpoint of ["lg", "md"] as const) {
      const items = captured.props?.layouts?.[breakpoint] ?? [];
      expect(items.map((item) => item.i)).toEqual(["kpi:sessions"]);
      for (const item of items) {
        expect(item.h).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it("never folds back a position the stored-layout guard would drop", () => {
    let persisted: Record<string, GridPosition> | undefined;
    const pins = makePins({
      layout: gridLayoutSchema.parse({
        "kpi:sessions": { x: 0, y: 0, w: 12, h: 0 },
      }),
      setLayout: (next) => {
        persisted = next;
      },
    });

    render(
      <DashboardGrid
        availableSections={[InsightsSection.Utilization]}
        onAddTiles={vi.fn()}
        onEditTile={vi.fn()}
        pins={pins}
        sections={utilizationSections}
      />
    );

    const lgItems = captured.props?.layouts?.lg ?? [];
    expect(lgItems.length).toBeGreaterThan(0);

    act(() => captured.props?.onLayoutChange?.(lgItems, { lg: lgItems }));

    expect(persisted).toBeDefined();
    expect(gridLayoutSchema.parse(persisted)).toEqual(persisted);
    for (const position of Object.values(persisted ?? {})) {
      expect(position.h).toBeGreaterThanOrEqual(1);
    }
  });

  it("keeps the saved position of a still-pinned tile the grid did not render", () => {
    const setLayout = vi.fn();
    const pins = makePins({
      tiles: ["kpi:sessions", "chart:prTrend"],
      layout: {
        "kpi:sessions": { x: 0, y: 0, w: 6, h: 2 },
        "chart:prTrend": { x: 6, y: 0, w: 6, h: 4 },
      },
      setLayout,
    });

    render(
      <DashboardGrid
        availableSections={[InsightsSection.Utilization]}
        onAddTiles={vi.fn()}
        onEditTile={vi.fn()}
        pins={pins}
        sections={utilizationSections}
      />
    );

    act(() =>
      captured.props?.onLayoutChange?.(
        [{ i: "kpi:sessions", x: 3, y: 1, w: 6, h: 2 }],
        { lg: [{ i: "kpi:sessions", x: 3, y: 1, w: 6, h: 2 }] }
      )
    );

    expect(setLayout).toHaveBeenCalledWith({
      "kpi:sessions": { x: 3, y: 1, w: 6, h: 2 },
      "chart:prTrend": { x: 6, y: 0, w: 6, h: 4 },
    });
  });

  it("drops the saved position of a tile that is no longer pinned", () => {
    const setLayout = vi.fn();
    const pins = makePins({
      tiles: ["kpi:sessions"],
      layout: {
        "kpi:sessions": { x: 0, y: 0, w: 6, h: 2 },
        "chart:prTrend": { x: 6, y: 0, w: 6, h: 4 },
      },
      setLayout,
    });

    render(
      <DashboardGrid
        availableSections={[InsightsSection.Utilization]}
        onAddTiles={vi.fn()}
        onEditTile={vi.fn()}
        pins={pins}
        sections={utilizationSections}
      />
    );

    act(() =>
      captured.props?.onLayoutChange?.(
        [{ i: "kpi:sessions", x: 3, y: 1, w: 6, h: 2 }],
        { lg: [{ i: "kpi:sessions", x: 3, y: 1, w: 6, h: 2 }] }
      )
    );

    expect(setLayout).toHaveBeenCalledWith({
      "kpi:sessions": { x: 3, y: 1, w: 6, h: 2 },
    });
  });

  it("ignores collapsed-view edits that leave the lg layout unchanged", () => {
    const setLayout = vi.fn();
    const pins = makePins({
      layout: { "kpi:sessions": { x: 0, y: 0, w: 6, h: 2 } },
      setLayout,
    });

    render(
      <DashboardGrid
        availableSections={[InsightsSection.Utilization]}
        onAddTiles={vi.fn()}
        onEditTile={vi.fn()}
        pins={pins}
        sections={utilizationSections}
      />
    );

    act(() =>
      captured.props?.onLayoutChange?.(
        [{ i: "kpi:sessions", x: 0, y: 0, w: 1, h: 2 }],
        {
          lg: [{ i: "kpi:sessions", x: 0, y: 0, w: 6, h: 2 }],
          sm: [{ i: "kpi:sessions", x: 0, y: 0, w: 1, h: 2 }],
        }
      )
    );

    expect(setLayout).not.toHaveBeenCalled();
  });
});

describe("DashboardGrid retiring unavailable tiles", () => {
  it("builds no grid cell and no layout track for a retired tile", () => {
    const { container } = renderTileGrid({ klocValue: null });

    expect(container.querySelector('[data-tile-id="kpi:kloc"]')).toBeNull();
    expect(
      container.querySelector('[data-tile-id="kpi:pr-size"]')
    ).not.toBeNull();
    expect(captured.props?.layouts?.lg?.map((item) => item.i)).toEqual([
      "kpi:pr-size",
    ]);
  });

  it("keeps every cell when every pinned tile would be retired", () => {
    const { container } = renderTileGrid({
      klocValue: null,
      prSizeValue: null,
    });

    expect(container.querySelector('[data-tile-id="kpi:kloc"]')).not.toBeNull();
    expect(
      container.querySelector('[data-tile-id="kpi:pr-size"]')
    ).not.toBeNull();
  });

  it("keeps a tile whose section has not loaded while retiring a loaded absent one", () => {
    const { container } = render(
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
      >
        <DashboardGrid
          availableSections={[
            InsightsSection.Delivery,
            InsightsSection.Utilization,
          ]}
          onAddTiles={vi.fn()}
          onEditTile={vi.fn()}
          pins={makePins({
            tiles: ["kpi:pr-size", "kpi:kloc", "kpi:sessions"],
          })}
          sections={{
            [InsightsSection.Delivery]: {
              ...deliverySectionsWithUnitKpis[InsightsSection.Delivery],
              kpis: [
                {
                  ...deliverySectionsWithUnitKpis[InsightsSection.Delivery]
                    .kpis[0],
                  value: 128,
                },
                {
                  ...deliverySectionsWithUnitKpis[InsightsSection.Delivery]
                    .kpis[1],
                  value: null,
                },
              ],
            },
          }}
        />
      </FeatureFlagAdapterProvider>
    );

    expect(container.querySelector('[data-tile-id="kpi:kloc"]')).toBeNull();
    expect(
      container.querySelector('[data-tile-id="kpi:sessions"]')
    ).not.toBeNull();
    expect(
      container.querySelector('[data-tile-id="kpi:pr-size"]')
    ).not.toBeNull();
  });
});

function renderTileGrid({
  klocValue,
  prSizeValue = 128,
}: {
  klocValue: number | null;
  prSizeValue?: number | null;
}) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
    >
      <DashboardGrid
        availableSections={[InsightsSection.Delivery]}
        onAddTiles={vi.fn()}
        onEditTile={vi.fn()}
        pins={makePins({ tiles: ["kpi:pr-size", "kpi:kloc"] })}
        sections={{
          [InsightsSection.Delivery]: {
            ...deliverySectionsWithUnitKpis[InsightsSection.Delivery],
            kpis: [
              {
                ...deliverySectionsWithUnitKpis[InsightsSection.Delivery]
                  .kpis[0],
                value: prSizeValue,
              },
              {
                ...deliverySectionsWithUnitKpis[InsightsSection.Delivery]
                  .kpis[1],
                value: klocValue,
              },
            ],
          },
        }}
      />
    </FeatureFlagAdapterProvider>
  );
}
