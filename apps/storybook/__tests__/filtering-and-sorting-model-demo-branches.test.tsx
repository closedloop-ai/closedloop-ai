import { LIST_TOOLBAR_SEARCH_LABEL } from "@repo/app/shared/components/list-toolbar-copy";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { TABLE_FILTER_DEFAULT_LABELS } from "@repo/design-system/components/ui/table-filters";
import { render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { userEvent } from "storybook/test";
import { describe, expect, it } from "vitest";
import { ListSurfaceDemo } from "../stories/composites-v2/filtering-and-sorting-model/filtering-and-sorting-model-demo";
import {
  DEFAULT_VISIBLE_COLUMN_IDS,
  SESSION_COLUMN_DEFINITIONS,
  SESSION_DATE_RANGE_DEFINITIONS,
  SESSION_METRICS,
  SESSION_OWNER_OPTIONS,
  SESSION_ROWS,
  SessionDateRange,
} from "../stories/composites-v2/filtering-and-sorting-model/fixtures";

const FIRST = SESSION_ROWS[0];
const RANGE_30D_LABEL = SESSION_DATE_RANGE_DEFINITIONS.find(
  (definition) => definition.value === SessionDateRange.Last30Days
)?.label;
const SESSIONS_METRIC_LABEL = SESSION_METRICS[0].label;
const FILTER_BUTTON_PATTERN = /^Filter/;
const OWNER_ITEM_PATTERN = /^Owner/;
const OWNER = SESSION_OWNER_OPTIONS[1];
const HIDDEN_COLUMN = SESSION_COLUMN_DEFINITIONS[0];

function renderedRowIds(): (string | null)[] {
  return Array.from(document.querySelectorAll("[data-grid-row-id]")).map(
    (row) => row.getAttribute("data-grid-row-id")
  );
}

function withChampionControls(ui: ReactNode) {
  return (
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [],
      })}
    >
      {ui}
    </FeatureFlagAdapterProvider>
  );
}

function headerCount(label: string): number {
  return screen.queryAllByRole("columnheader", { name: label }).length;
}

describe("ListSurfaceDemo prop-driven branches", () => {
  it("renders board cards instead of grid rows when layout starts on board", () => {
    render(<ListSurfaceDemo layout="board" />);
    expect(
      screen.getByRole("group", { name: `${FIRST.slug} ${FIRST.name}` })
    ).toBeTruthy();
  });

  it("renders grid rows, not board cards, for the list layout", () => {
    render(<ListSurfaceDemo layout="list" />);
    expect(screen.getAllByText(FIRST.name).length).toBeGreaterThan(0);
    expect(
      screen.queryByRole("group", { name: `${FIRST.slug} ${FIRST.name}` })
    ).toBeNull();
  });

  it("drops the metric strip when no metric is visible", () => {
    render(<ListSurfaceDemo initialVisibleMetricKeys={[]} />);
    expect(screen.queryByText(SESSIONS_METRIC_LABEL)).toBeNull();
  });

  it("shows the metric strip with the default metrics", () => {
    render(<ListSurfaceDemo />);
    expect(screen.getAllByText(SESSIONS_METRIC_LABEL).length).toBeGreaterThan(
      0
    );
  });

  it("omits the range control only when withoutRange is set", () => {
    expect(RANGE_30D_LABEL).toBeDefined();
    const label = RANGE_30D_LABEL ?? "";
    const { unmount } = render(<ListSurfaceDemo />);
    expect(screen.queryAllByLabelText(label).length).toBeGreaterThan(0);
    unmount();
    render(<ListSurfaceDemo withoutRange />);
    expect(screen.queryAllByLabelText(label)).toHaveLength(0);
  });

  it("narrows rows to the typed search text when search is enabled", async () => {
    render(withChampionControls(<ListSurfaceDemo withSearch />));
    const target = SESSION_ROWS[1];
    await userEvent.type(
      screen.getByRole("textbox", { name: LIST_TOOLBAR_SEARCH_LABEL }),
      target.name
    );
    await waitFor(() => expect(renderedRowIds()).toEqual([target.id]));
  });

  it("narrows rows to the chosen owner facet", async () => {
    render(<ListSurfaceDemo />);
    await userEvent.click(
      screen.getByRole("button", { name: FILTER_BUTTON_PATTERN })
    );
    // ISS-14519: field filters sit under the Filter panel's Add filter menu.
    const panel = await screen.findByRole("dialog", {
      name: FILTER_BUTTON_PATTERN,
    });
    await userEvent.click(
      within(panel).getByRole("button", {
        name: TABLE_FILTER_DEFAULT_LABELS.addFilter,
      })
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: OWNER_ITEM_PATTERN })
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: OWNER.label })
    );
    const expected = SESSION_ROWS.filter((row) => row.owner === OWNER.id).map(
      (row) => row.id
    );
    await waitFor(() =>
      expect(new Set(renderedRowIds())).toEqual(new Set(expected))
    );
  });

  it("Add field reveals the first hidden column", async () => {
    render(
      withChampionControls(
        <ListSurfaceDemo
          initialVisibleColumnIds={DEFAULT_VISIBLE_COLUMN_IDS.filter(
            (id) => id !== HIDDEN_COLUMN.id
          )}
        />
      )
    );
    expect(headerCount(HIDDEN_COLUMN.label)).toBe(0);
    await userEvent.click(screen.getByRole("button", { name: "Add field" }));
    await waitFor(() =>
      expect(headerCount(HIDDEN_COLUMN.label)).toBeGreaterThan(0)
    );
  });

  it("Add field is a no-op when every column is already visible", async () => {
    render(withChampionControls(<ListSurfaceDemo />));
    const before = screen.queryAllByRole("columnheader").length;
    expect(before).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole("button", { name: "Add field" }));
    expect(screen.queryAllByRole("columnheader")).toHaveLength(before);
  });
});
