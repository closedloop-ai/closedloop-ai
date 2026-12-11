import {
  CategoryBarChart,
  type CategoryDatum,
} from "@repo/design-system/components/ui/category-bar-chart";
import type { ComponentProps, ReactNode } from "react";
import { useState } from "react";

type BarChartProps = {
  children?: ReactNode;
  data?: CategoryDatum[];
  onClick?: (event: unknown) => void;
};

type RechartsMockOptions = {
  onData?: (data: CategoryDatum[]) => void;
};

export function createCategoryBarChartRechartsMock(
  options: RechartsMockOptions = {}
) {
  const { onData } = options;

  return {
    Bar: () => null,
    CartesianGrid: () => null,
    ChartTooltip: () => null,
    Legend: () => null,
    ResponsiveContainer: ({ children }: { children: ReactNode }) => children,
    Tooltip: () => null,
    XAxis: () => null,
    YAxis: () => null,
    LabelList: () => null,
    ReferenceLine: (props: { x?: string; y?: string }) => (
      <div data-testid="tracker-line" data-x={props.x} data-y={props.y} />
    ),
    BarChart: ({ children, data = [], onClick }: BarChartProps) => {
      onData?.(data);
      return (
        <div data-testid="category-bar-chart">
          {data.map((datum, index) => (
            <button
              key={datum.key}
              onClick={() => onClick?.({ activeTooltipIndex: index })}
              type="button"
            >
              {`Click ${datum.label} ${datum.key}`}
            </button>
          ))}
          <button
            onClick={() =>
              onClick?.({
                activePayload: [{ payload: data[2] }],
                activeTooltipIndex: 0,
              })
            }
            type="button"
          >
            Payload wins over index
          </button>
          <button onClick={() => onClick?.({})} type="button">
            Missing payload
          </button>
          <button
            onClick={() =>
              onClick?.({
                activePayload: data
                  .slice(0, 2)
                  .map((datum) => ({ payload: datum })),
                activeTooltipIndex: 2,
              })
            }
            type="button"
          >
            Ambiguous payload
          </button>
          {children}
        </div>
      );
    },
  };
}

export function ControlledCategoryBarChart({
  data: chartData,
}: Pick<ComponentProps<typeof CategoryBarChart>, "data">) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  return (
    <CategoryBarChart
      data={chartData}
      onDatumClick={(datum) => setSelectedKey(datum.key)}
      selectedKey={selectedKey}
    />
  );
}
