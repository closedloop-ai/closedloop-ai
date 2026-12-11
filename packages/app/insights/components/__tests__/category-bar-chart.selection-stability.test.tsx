import {
  CategoryBarChart,
  type CategoryDatum,
} from "@repo/design-system/components/ui/category-bar-chart";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ControlledCategoryBarChart } from "./category-bar-chart-test-utils";

const { receivedData } = vi.hoisted(() => ({
  receivedData: [] as CategoryDatum[][],
}));

vi.mock("recharts", async () => {
  const { createCategoryBarChartRechartsMock } = await vi.importActual<
    typeof import("./category-bar-chart-test-utils")
  >("./category-bar-chart-test-utils");
  return createCategoryBarChartRechartsMock({
    onData: (data) => {
      receivedData.push(data);
    },
  });
});

const data: CategoryDatum[] = [
  { key: "2026-01-01", label: "01/01", value: 5 },
  { key: "2026-02-01", label: "02/01", value: 9 },
  { key: "2026-03-01", label: "03/01", value: 7 },
];

describe("CategoryBarChart selection stability (FEA-2499)", () => {
  it("keeps the bar data reference stable when only selection changes", () => {
    receivedData.length = 0;
    render(<ControlledCategoryBarChart data={data} />);

    const firstRenderData = receivedData.at(-1);

    fireEvent.click(
      screen.getByRole("button", { name: "Click 02/01 2026-02-01" })
    );

    expect(screen.getByTestId("tracker-line")).toHaveAttribute(
      "data-x",
      "2026-02-01"
    );
    expect(receivedData.length).toBeGreaterThan(1);
    expect(receivedData.at(-1)).toBe(firstRenderData);
  });

  it("recomputes the bar data only when the data prop changes", () => {
    receivedData.length = 0;
    const { rerender } = render(<CategoryBarChart data={data} />);
    const firstRenderData = receivedData.at(-1);

    rerender(<CategoryBarChart data={data} />);
    expect(receivedData.at(-1)).toBe(firstRenderData);

    const nextData = data.map((datum) => ({ ...datum }));
    rerender(<CategoryBarChart data={nextData} />);
    expect(receivedData.at(-1)).not.toBe(firstRenderData);
  });
});
