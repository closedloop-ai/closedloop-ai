import type {
  AgentComponent,
  AgentComponentQueryFilters,
} from "@repo/api/src/types/agent-component";
import { TABLE_DATE_RANGE_TOGGLE_DEFAULT_LABEL } from "@repo/design-system/components/ui/table-toolbar-toggles-v2";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DATE_RANGE_LABELS,
  DateRange,
  getStartDateForRange,
} from "../../../../shared/lib/format-utils";
import { TABLE_DATE_RANGE_OPTIONS } from "../../../../shared/lib/table-date-range-options";
import { makeComponent } from "../agent-component-fixtures";
import { AgentsListSurfaceV2 } from "../agents-list-surface-v2";
import { testDataSource, Wrapper } from "./agents-list-test-harness";

const NOW = new Date("2026-07-14T12:00:00.000Z");
const ROWS = [makeComponent({ id: "row-1", name: "Windowed Agent" })];

function componentHref(item: AgentComponent): string {
  return `/agents/${item.slug}`;
}

function rangeGroup(): HTMLElement {
  return screen.getByRole("radiogroup", {
    name: TABLE_DATE_RANGE_TOGGLE_DEFAULT_LABEL,
  });
}

describe("AgentsListSurfaceV2 date-range toolbar control", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders the shared list toolbar's date-range presets in order", async () => {
    render(
      <Wrapper dataSource={testDataSource(ROWS)}>
        <AgentsListSurfaceV2
          getComponentHref={componentHref}
          persistKey="agents:test-date-range-presets"
        />
      </Wrapper>
    );

    await screen.findByText("Windowed Agent");
    const options = within(rangeGroup()).getAllByRole("radio");
    expect(options.map((option) => option.getAttribute("aria-label"))).toEqual(
      TABLE_DATE_RANGE_OPTIONS.map((option) => option.label)
    );
    expect(options.map((option) => option.textContent)).toEqual(
      TABLE_DATE_RANGE_OPTIONS.map((option) => option.shortLabel)
    );
    expect(
      within(rangeGroup()).getByRole("radio", {
        name: DATE_RANGE_LABELS[DateRange.AllTime],
      })
    ).toHaveAttribute("aria-checked", "true");
  });

  it("sends the selected preset's window to the inventory read", async () => {
    const user = userEvent.setup();
    const reads: AgentComponentQueryFilters[] = [];
    render(
      <Wrapper
        dataSource={testDataSource(ROWS, (filters) => reads.push(filters))}
      >
        <AgentsListSurfaceV2
          getComponentHref={componentHref}
          persistKey="agents:test-date-range-read"
        />
      </Wrapper>
    );

    await screen.findByText("Windowed Agent");
    expect(reads.every((filters) => filters.startDate === undefined)).toBe(
      true
    );

    await user.click(
      within(rangeGroup()).getByRole("radio", {
        name: DATE_RANGE_LABELS[DateRange.Last7Days],
      })
    );

    const expected = getStartDateForRange(DateRange.Last7Days, NOW);
    await waitFor(() =>
      expect(reads.map((filters) => filters.startDate)).toContain(expected)
    );
  });
});
