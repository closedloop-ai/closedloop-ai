import {
  type ChartConfig,
  ChartContainer,
} from "@repo/design-system/components/ui/chart";
import { render } from "@testing-library/react";
import { Area, AreaChart } from "recharts";
import { describe, expect, it } from "vitest";

const CONFIG: ChartConfig = {
  spend: { label: "Spend", color: "var(--chart-1)" },
};

function renderChart() {
  return render(
    <ChartContainer config={CONFIG}>
      <AreaChart data={[{ date: "2026-01-01", spend: 3 }]}>
        <Area dataKey="spend" />
      </AreaChart>
    </ChartContainer>
  );
}

function parsePx(value: string | undefined): number {
  if (!value) {
    return 0;
  }
  return Number.parseFloat(value.replace("px", ""));
}

describe("ChartContainer ResponsiveContainer sizing (FEA-3961)", () => {
  it("floors the ChartContainer box min-height so a shrinkable host grows to fit the chart", () => {
    const { container } = renderChart();
    const box = container.querySelector<HTMLElement>('[data-slot="chart"]');
    expect(box).toBeTruthy();
    expect(box?.className).toContain("min-h-40");
  });

  it("floors the responsive container to a non-zero min-height so it never renders 0×0", () => {
    const { container } = renderChart();
    const responsive = container.querySelector<HTMLElement>(
      ".recharts-responsive-container"
    );
    expect(responsive).toBeTruthy();
    expect(parsePx(responsive!.style.minHeight)).toBeGreaterThan(0);
  });

  it("does not pin a fixed height, so a height-owning parent still stretches the chart", () => {
    const { container } = renderChart();
    const responsive = container.querySelector<HTMLElement>(
      ".recharts-responsive-container"
    );
    expect(responsive).toBeTruthy();
    expect(responsive!.style.height).toBe("100%");
  });
});
