import { AnalyticsRangeToggle } from "@closedloop-ai/design-system/components/ui/analytics-range-toggle";
import { TableViewMenu } from "@closedloop-ai/design-system/components/ui/table-view-menu";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const GROUP_BY_LABEL = "Group by";
const VIEW_LABEL = "View";
const RANGE_OPTIONS = [
  { label: "7d", value: "7d" },
  { label: "30d", value: "30d" },
];

describe("AnalyticsRangeToggle accessible name", () => {
  it("names its radiogroup with the label it renders on screen", () => {
    render(
      <AnalyticsRangeToggle
        onValueChange={vi.fn()}
        options={RANGE_OPTIONS}
        value="7d"
      />
    );

    const group = screen.getByRole("radiogroup", { name: "Range" });
    expect(group).toBeInTheDocument();
    expect(screen.getByText("Range")).toBeInTheDocument();
  });

  it("follows a caller-supplied label rather than a hardcoded name", () => {
    render(
      <AnalyticsRangeToggle
        label="Window"
        onValueChange={vi.fn()}
        options={RANGE_OPTIONS}
        value="7d"
      />
    );

    expect(screen.getByRole("radiogroup", { name: "Window" })).toBeVisible();
    expect(screen.queryByRole("radiogroup", { name: "Range" })).toBeNull();
  });
});

describe("TableViewMenu accessible names", () => {
  it("names both segmented controls with their visible section labels", () => {
    render(
      <TableViewMenu
        groupByOptions={[
          { label: "None", value: "none" },
          { label: "Status", value: "status" },
        ]}
        groupByValue="none"
        onChangeGroupBy={vi.fn()}
        onChangeView={vi.fn()}
        view="list"
      />
    );
    fireEvent.click(screen.getByRole("button", { name: VIEW_LABEL }));

    expect(
      screen.getByRole("radiogroup", { name: GROUP_BY_LABEL })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("radiogroup", { name: VIEW_LABEL })
    ).toBeInTheDocument();
  });

  it("leaves no unnamed radiogroup behind the popover", () => {
    render(
      <TableViewMenu
        groupByOptions={[
          { label: "None", value: "none" },
          { label: "Status", value: "status" },
        ]}
        groupByValue="none"
        onChangeGroupBy={vi.fn()}
        onChangeView={vi.fn()}
        view="list"
      />
    );
    fireEvent.click(screen.getByRole("button", { name: VIEW_LABEL }));

    const named = screen
      .getAllByRole("radiogroup")
      .map((group) => group.getAttribute("aria-labelledby"))
      .map((id) => (id ? document.getElementById(id)?.textContent : null));
    expect(named).toEqual([VIEW_LABEL, GROUP_BY_LABEL]);
  });
});
