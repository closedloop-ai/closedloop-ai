import { AgentMetricMode } from "@repo/api/src/types/agent-component";
import { ROW_ACTIONS_COLUMN_ID } from "@repo/design-system/components/ui/grid-table";
import {
  GRID_TABLE_METRIC_BAND_TEST_ID,
  GRID_TABLE_PAGINATION_BAND_TEST_ID,
} from "@repo/design-system/components/ui/grid-table-list-surface";
import { MIN_COLUMN_WIDTH_PX } from "@repo/design-system/lib/column-order";
import { GRID_TABLE_V2_NARROW_VIEWPORT_MAX_WIDTH } from "@repo/design-system/lib/grid-table-v2-responsive";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { LIST_TOOLBAR_SEARCH_LABEL } from "../../../../shared/components/list-toolbar-copy";
import { AGENTS_TYPE_TAB_OVERFLOW_FEATURE_FLAG_KEY } from "../../../../shared/lib/feature-flags";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { stubContainerWidthPx } from "../../../../test/mocks/container-width";
import { makeComponent } from "../agent-component-fixtures";
import {
  AGENTS_LIST_SURFACE_V2_SCROLL_TEST_ID,
  AgentsListSurfaceV2,
} from "../agents-list-surface-v2";
import { AgentsTable } from "../agents-table";
import {
  AGENTS_COLUMN_REGISTRY,
  AGENTS_MULTI_HARNESS_COLUMN_REGISTRY,
  resolveAgentsColumnLayout,
} from "../agents-table-columns";
import { testDataSource, Wrapper } from "./agents-list-test-harness";

describe("Agents listing normalization, operator PRD-706 scope", () => {
  it.each([false, true])(
    "keeps card fields and actions in compact mode with grid adoption %s",
    async (gridAdoption) => {
      const user = userEvent.setup();
      render(
        <AppCoreStoryProviders enabledFlags={gridAdoption ? [] : []}>
          <AgentsTable
            getComponentHref={(item) => `/agents/${item.slug}`}
            items={[makeComponent({ invocations: 987, sessions: 43 })]}
            metricMode={AgentMetricMode.LocPerDollar}
            mode="compact"
            onSort={vi.fn()}
            sortBy="name"
            sortDir="asc"
            visibleColumns={
              new Set(["name", "invocations", "sessions", "source"])
            }
          />
        </AppCoreStoryProviders>
      );
      expect(screen.queryByRole("grid")).toBeNull();
      expect(screen.getByText("987")).toBeVisible();
      expect(screen.getByText("43")).toBeVisible();
      expect(screen.getByText("repo-a")).toBeVisible();
      const actions = screen.getByRole("button", { name: "Component actions" });
      expect(actions.parentElement).not.toHaveClass("justify-end");
      await user.click(actions);
      expect(
        screen.getByRole("menuitem", { name: "Open detail" })
      ).toHaveAttribute("href", "/agents/subagent::uuid-default");
      expect(
        screen.getByRole("menuitem", { name: "Copy component name" })
      ).toBeVisible();
    }
  );

  it("keeps the component actions below the narrow viewport with grid adoption on", async () => {
    const user = userEvent.setup();
    const originalWidth = Object.getOwnPropertyDescriptor(
      globalThis.window,
      "innerWidth"
    );
    Object.defineProperty(globalThis.window, "innerWidth", {
      configurable: true,
      value: GRID_TABLE_V2_NARROW_VIEWPORT_MAX_WIDTH,
    });
    const restoreContainerWidth = stubContainerWidthPx(
      GRID_TABLE_V2_NARROW_VIEWPORT_MAX_WIDTH
    );
    try {
      render(
        <AppCoreStoryProviders enabledFlags={[]}>
          <AgentsTable
            getComponentHref={(item) => `/agents/${item.slug}`}
            items={[makeComponent({ name: "Narrow agent" })]}
            metricMode={AgentMetricMode.LocPerDollar}
            onSort={vi.fn()}
            sortBy="name"
            sortDir="asc"
          />
        </AppCoreStoryProviders>
      );
      await user.click(
        screen.getByRole("button", { name: "Component actions" })
      );
      expect(
        screen.getByRole("menuitem", { name: "Copy component name" })
      ).toBeVisible();
    } finally {
      restoreContainerWidth();
      if (originalWidth) {
        Object.defineProperty(globalThis.window, "innerWidth", originalWidth);
      } else {
        Reflect.deleteProperty(globalThis.window, "innerWidth");
      }
    }
  });

  it("uses the shared navigable grid and keeps identity links and sortable columns", async () => {
    const user = userEvent.setup();
    const onSort = vi.fn();
    const { rerender } = render(
      <AgentsTable
        getComponentHref={(item) => `/agents/${item.slug}`}
        items={[makeComponent({ name: "Normalized agent" })]}
        metricMode={AgentMetricMode.LocPerDollar}
        mode="expanded"
        onSort={onSort}
        sortBy="name"
        sortDir="asc"
      />,
      { wrapper: AppCoreStoryProviders }
    );
    const grid = screen.getByRole("grid");
    expect(
      within(grid).getByRole("link", { name: "Normalized agent" })
    ).toHaveAttribute("href", "/agents/subagent::uuid-default");
    expect(
      within(grid).getByRole("columnheader", { name: "Invocations" })
    ).toBeInTheDocument();
    expect(within(grid).getAllByRole("gridcell").length).toBeGreaterThan(1);
    await user.click(within(grid).getByRole("button", { name: "Invocations" }));
    expect(onSort).toHaveBeenCalledExactlyOnceWith("invocations", "desc");
    rerender(
      <AgentsTable
        getComponentHref={(item) => `/agents/${item.slug}`}
        items={[makeComponent({ name: "Normalized agent" })]}
        metricMode={AgentMetricMode.LocPerDollar}
        mode="expanded"
        onSort={onSort}
        sortBy="invocations"
        sortDir="desc"
      />
    );
    await user.click(within(grid).getByRole("button", { name: "Invocations" }));
    expect(onSort).toHaveBeenCalledTimes(2);
    expect(onSort).toHaveBeenNthCalledWith(2, "invocations", "asc");
  });

  it("uses the common metrics and footer bands outside the row scroller", async () => {
    const items = Array.from({ length: 101 }, (_, index) =>
      makeComponent({
        id: `normalization-${index}`,
        slug: `subagent::normalization-${index}`,
        name: `Normalized agent ${index}`,
      })
    );
    render(
      <Wrapper dataSource={testDataSource(items)}>
        <AgentsListSurfaceV2
          getComponentHref={(item) => `/agents/${item.slug}`}
          persistKey="agents:test-normalization"
        />
      </Wrapper>
    );
    const footer = await screen.findByTestId(
      GRID_TABLE_PAGINATION_BAND_TEST_ID
    );
    const metrics = screen.getByTestId(GRID_TABLE_METRIC_BAND_TEST_ID);
    const scroller = screen.getByTestId(AGENTS_LIST_SURFACE_V2_SCROLL_TEST_ID);
    expect(scroller).not.toContainElement(footer);
    expect(scroller).not.toContainElement(metrics);
    expect(
      within(footer).getByRole("navigation", { name: "pagination" })
    ).toBeInTheDocument();
    expect(within(metrics).getByText("Components")).toBeInTheDocument();
  });

  it.each([
    { branch: "overflow menu off", enabledFlags: [] },
    {
      branch: "overflow menu on",
      enabledFlags: [AGENTS_TYPE_TAB_OVERFLOW_FEATURE_FLAG_KEY],
    },
  ])(
    "insets the type tabs once, on the search box's edge ($branch)",
    async ({ enabledFlags }) => {
      render(
        <Wrapper
          dataSource={testDataSource([makeComponent({ name: "Banded agent" })])}
          enabledFlags={enabledFlags}
        >
          <AgentsListSurfaceV2
            getComponentHref={(item) => `/agents/${item.slug}`}
            persistKey="agents:test-normalization-band"
          />
        </Wrapper>
      );
      const tabs = await screen.findByRole("radiogroup", {
        name: "Component type",
      });
      const search = screen.getByRole("textbox", {
        name: LIST_TOOLBAR_SEARCH_LABEL,
      });
      for (const token of BAND_CHROME_TOKENS) {
        expect(ancestorsWithClass(tabs, token)).toEqual(
          ancestorsWithClass(search, token)
        );
      }
    }
  );

  it("gives Invocations the metric column's track, keeping the actions floor", () => {
    for (const registry of [
      AGENTS_COLUMN_REGISTRY,
      AGENTS_MULTI_HARNESS_COLUMN_REGISTRY,
    ]) {
      const metricWidth = registry.get("metric")?.width?.default;
      expect(registry.get("invocations")?.width?.default).toBe(metricWidth);
      expect(metricWidth).toBe(132);
      expect(registry.get(ROW_ACTIONS_COLUMN_ID)?.width?.default).toBe(
        MIN_COLUMN_WIDTH_PX
      );
    }
  });

  it("lets the shared resolver restore partial column orders with hidden slots", () => {
    const layout = resolveAgentsColumnLayout({
      columnOrder: [
        "sessions",
        ROW_ACTIONS_COLUMN_ID,
        "future-column",
        "metric",
        "sessions",
        "invocations",
      ],
      items: [makeComponent({ versionCount: 2 })],
      registry: AGENTS_COLUMN_REGISTRY,
      visibleColumns: new Set([
        "sessions",
        "metric",
        "invocations",
        "versions",
      ]),
    });
    expect(layout.columnOrder).toEqual([
      "sessions",
      "metric",
      "invocations",
      "versions",
      ROW_ACTIONS_COLUMN_ID,
    ]);
    expect(
      layout.toPersistedColumnOrder([
        "invocations",
        "sessions",
        "metric",
        "versions",
        ROW_ACTIONS_COLUMN_ID,
      ])
    ).toEqual([
      "invocations",
      "sessions",
      "metric",
      "type",
      "collaborators",
      "source",
      "harness",
      "versions",
      ROW_ACTIONS_COLUMN_ID,
    ]);
  });
});

const BAND_CHROME_TOKENS = ["px-4", "border-b"] as const;

function ancestorsWithClass(element: HTMLElement, token: string) {
  const matches: HTMLElement[] = [];
  for (
    let node = element.parentElement;
    node !== null;
    node = node.parentElement
  ) {
    if (node.classList.contains(token)) {
      matches.push(node);
    }
  }
  return matches;
}
