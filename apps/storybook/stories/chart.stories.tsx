import {
  type ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from "@repo/design-system/components/ui/chart";
import {
  DonutSliceTexture,
  donutSliceTextureBackground,
  LEGEND_SWATCH_TILE_PX,
} from "@repo/design-system/components/ui/donut-slice-textures";
import {
  mockBrowserVisitors,
  mockTrafficByMonth,
} from "@repo/design-system/storybook/mock-data";
import type { Meta, StoryObj } from "@storybook/react";
import { useMemo } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Label,
  Line,
  LineChart,
  Pie,
  PieChart,
  XAxis,
} from "recharts";
import { expect, userEvent, within } from "storybook/test";

const SHOW_ALL_LABEL = "Show all";

const multiSeriesConfig = {
  desktop: {
    label: "Desktop",
    color: "hsl(var(--chart-1))",
  },
  mobile: {
    label: "Mobile",
    color: "hsl(var(--chart-2))",
  },
} satisfies ChartConfig;

const singleSeriesConfig = {
  visitors: {
    label: "Visitors",
  },
  chrome: {
    label: "Chrome",
    color: "hsl(var(--chart-1))",
  },
  safari: {
    label: "Safari",
    color: "hsl(var(--chart-2))",
  },
  other: {
    label: "Other",
    color: "hsl(var(--chart-5))",
  },
} satisfies ChartConfig;

const texturedSeriesConfig = {
  desktop: {
    label: "Desktop",
    color: "var(--chart-1)",
    swatchTexture: donutSliceTextureBackground(
      DonutSliceTexture.Crosshatch,
      "var(--chart-1)",
      { tilePx: LEGEND_SWATCH_TILE_PX }
    ),
  },
  mobile: {
    label: "Mobile",
    color: "var(--chart-2)",
    swatchTexture: donutSliceTextureBackground(
      DonutSliceTexture.Diagonal,
      "var(--chart-2)",
      { tilePx: LEGEND_SWATCH_TILE_PX }
    ),
  },
} satisfies ChartConfig;

const meta = {
  title: "Primitives v1.0/Charts/Chart",
  component: ChartContainer,
  tags: ["deprecated", "autodocs"],
  argTypes: {},
  args: {
    children: <div />,
  },
} satisfies Meta<typeof ChartContainer>;

export default meta;

type Story = StoryObj<typeof meta>;

export const StackedAreaChart: Story = {
  args: {
    config: multiSeriesConfig,
  },
  render: (args) => (
    <ChartContainer {...args}>
      <AreaChart
        accessibilityLayer
        data={mockTrafficByMonth}
        margin={{
          left: 12,
          right: 12,
        }}
      >
        <CartesianGrid vertical={false} />
        <XAxis
          axisLine={false}
          dataKey="month"
          tickFormatter={(value) => value.slice(0, 3)}
          tickLine={false}
          tickMargin={8}
        />
        <ChartTooltip
          content={<ChartTooltipContent indicator="dot" />}
          cursor={false}
        />
        <Area
          dataKey="mobile"
          fill="var(--color-mobile)"
          fillOpacity={0.4}
          stackId="a"
          stroke="var(--color-mobile)"
          type="natural"
        />
        <Area
          dataKey="desktop"
          fill="var(--color-desktop)"
          fillOpacity={0.4}
          stackId="a"
          stroke="var(--color-desktop)"
          type="natural"
        />
      </AreaChart>
    </ChartContainer>
  ),
};

export const StackedBarChart: Story = {
  args: {
    config: multiSeriesConfig,
  },
  render: (args) => (
    <ChartContainer {...args}>
      <BarChart accessibilityLayer data={mockTrafficByMonth}>
        <CartesianGrid vertical={false} />
        <XAxis
          axisLine={false}
          dataKey="month"
          tickFormatter={(value) => value.slice(0, 3)}
          tickLine={false}
          tickMargin={10}
        />
        <ChartTooltip
          content={<ChartTooltipContent indicator="dashed" />}
          cursor={false}
        />
        <Bar dataKey="desktop" fill="var(--color-desktop)" radius={4} />
        <Bar dataKey="mobile" fill="var(--color-mobile)" radius={4} />
      </BarChart>
    </ChartContainer>
  ),
};

export const MultiLineChart: Story = {
  args: {
    config: multiSeriesConfig,
  },
  render: (args) => (
    <ChartContainer {...args}>
      <LineChart
        accessibilityLayer
        data={mockTrafficByMonth}
        margin={{
          left: 12,
          right: 12,
        }}
      >
        <CartesianGrid vertical={false} />
        <XAxis
          axisLine={false}
          dataKey="month"
          tickFormatter={(value) => value.slice(0, 3)}
          tickLine={false}
          tickMargin={8}
        />
        <ChartTooltip
          content={<ChartTooltipContent hideLabel />}
          cursor={false}
        />
        <Line
          dataKey="desktop"
          dot={false}
          stroke="var(--color-desktop)"
          strokeWidth={2}
          type="natural"
        />
        <Line
          dataKey="mobile"
          dot={false}
          stroke="var(--color-mobile)"
          strokeWidth={2}
          type="natural"
        />
      </LineChart>
    </ChartContainer>
  ),
};

export const InteractiveLegendTexturedSwatches: Story = {
  args: {
    config: texturedSeriesConfig,
  },
  render: (args) => (
    <ChartContainer {...args}>
      <BarChart accessibilityLayer data={mockTrafficByMonth}>
        <CartesianGrid vertical={false} />
        <XAxis
          axisLine={false}
          dataKey="month"
          tickFormatter={(value) => value.slice(0, 3)}
          tickLine={false}
          tickMargin={10}
        />
        <ChartTooltip
          content={<ChartTooltipContent indicator="dot" />}
          cursor={false}
        />
        <ChartLegend content={<ChartLegendContent />} />
        <Bar dataKey="desktop" fill="var(--color-desktop)" radius={4} />
        <Bar dataKey="mobile" fill="var(--color-mobile)" radius={4} />
      </BarChart>
    </ChartContainer>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const entry = (name: string) => canvas.getByRole("button", { name });

    await expect(entry("Desktop")).toHaveAttribute("aria-pressed", "true");
    await expect(entry("Mobile")).toHaveAttribute("aria-pressed", "true");
    await expect(
      canvas.queryByRole("button", { name: SHOW_ALL_LABEL })
    ).not.toBeInTheDocument();

    await userEvent.click(entry("Desktop"));
    await expect(entry("Desktop")).toHaveAttribute("aria-pressed", "false");
    await expect(entry("Mobile")).toHaveAttribute("aria-pressed", "true");
    await expect(entry(SHOW_ALL_LABEL)).toBeVisible();

    await userEvent.click(entry("Mobile"));
    await expect(entry("Mobile")).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(entry(SHOW_ALL_LABEL));
    await expect(entry("Desktop")).toHaveAttribute("aria-pressed", "true");
    await expect(
      canvas.queryByRole("button", { name: SHOW_ALL_LABEL })
    ).not.toBeInTheDocument();
  },
};

export const DonutExample: Story = {
  args: {
    config: singleSeriesConfig,
  },
  render: (args) => {
    const totalVisitors = useMemo(
      () => mockBrowserVisitors.reduce((acc, curr) => acc + curr.visitors, 0),
      []
    );
    return (
      <ChartContainer {...args}>
        <PieChart>
          <ChartTooltip
            content={<ChartTooltipContent hideLabel />}
            cursor={false}
          />
          <Pie
            data={mockBrowserVisitors}
            dataKey="visitors"
            innerRadius={48}
            nameKey="browser"
            strokeWidth={5}
          >
            <Label
              content={({ viewBox }) => {
                if (viewBox && "cx" in viewBox && "cy" in viewBox) {
                  return (
                    <text
                      dominantBaseline="middle"
                      textAnchor="middle"
                      x={viewBox.cx}
                      y={viewBox.cy}
                    >
                      <tspan
                        className="fill-foreground font-bold text-3xl"
                        x={viewBox.cx}
                        y={viewBox.cy}
                      >
                        {totalVisitors.toLocaleString()}
                      </tspan>
                      <tspan
                        className="fill-muted-foreground"
                        x={viewBox.cx}
                        y={(viewBox.cy || 0) + 24}
                      >
                        Visitors
                      </tspan>
                    </text>
                  );
                }
              }}
            />
          </Pie>
        </PieChart>
      </ChartContainer>
    );
  },
};
