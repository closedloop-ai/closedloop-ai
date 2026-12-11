import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ReportFilters } from "../report-model";
import { ReportWindowControls } from "../report-window-controls";

const machineTimestampPattern = /T08:00:00/;

const filters: ReportFilters = {
  range: "custom",
  startAt: "2026-10-23T08:00:00",
  endAt: "2026-10-23T18:00:00",
  team: "all",
  projectId: "all",
  phase: "all",
  treatment: "all",
};
const window = {
  start: Date.parse("2026-10-23T08:00:00Z"),
  end: Date.parse("2026-10-23T18:00:00Z"),
  valid: true,
};

describe("reporting-period disclosure", () => {
  it("keeps machine timestamps out of the closed toolbar and preserves precise editable UTC bounds", () => {
    const onChange = vi.fn();
    render(
      <ReportWindowControls
        filters={filters}
        onChange={onChange}
        window={window}
      />
    );
    const trigger = screen.getByRole("button", { name: "Reporting window" });
    expect(trigger).toHaveTextContent("Oct 23, 2026");
    expect(trigger).toHaveTextContent("UTC");
    expect(trigger).toHaveTextContent("08:00");
    expect(trigger).toHaveTextContent("18:00");
    expect(screen.queryByText(machineTimestampPattern)).not.toBeInTheDocument();
    fireEvent.click(trigger);
    const start = screen.getByLabelText("From (UTC, inclusive)");
    expect(start).toHaveAttribute("step", "1");
    expect(start).toHaveValue("2026-10-23T08:00");
    expect(screen.getByText("Oct 23, 2026, 08:00:00 UTC")).toBeVisible();
    fireEvent.change(start, { target: { value: "2026-10-23T08:00:01" } });
    expect(onChange).toHaveBeenCalledWith({ startAt: "2026-10-23T08:00:01" });
  });

  it("keeps the custom inputs reachable when a range is temporarily invalid", () => {
    render(
      <ReportWindowControls
        filters={filters}
        onChange={vi.fn()}
        window={{ ...window, valid: false }}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Reporting window" }));
    expect(screen.getByLabelText("From (UTC, inclusive)")).toBeVisible();
    expect(screen.getByLabelText("To (UTC, exclusive)")).toBeVisible();
  });
});
