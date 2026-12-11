import {
  buildTableRangeReadout,
  DEFAULT_TABLE_PAGE_SIZE,
  TABLE_PAGE_SIZE_OPTIONS,
  TablePageSizeSelect,
} from "@repo/design-system/components/ui/table-page-size-select";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";

const meta = {
  title: "Composites v1.0/Data Display/Tables/Table Page Size Select",
  tags: ["deprecated"],
  component: TablePageSizeSelect,
  parameters: {
    layout: "padded",
  },
} satisfies Meta<typeof TablePageSizeSelect>;

export default meta;

type Story = StoryObj<typeof meta>;

const DUMMY_PAGE_SIZE_ARGS = {
  pageSize: DEFAULT_TABLE_PAGE_SIZE,
  onPageSizeChange: () => undefined,
};

export const Default: Story = {
  args: DUMMY_PAGE_SIZE_ARGS,
  render: () => {
    const [pageSize, setPageSize] = useState<number>(DEFAULT_TABLE_PAGE_SIZE);
    return (
      <div className="flex items-center gap-3">
        <TablePageSizeSelect
          onPageSizeChange={setPageSize}
          pageSize={pageSize}
        />
        <p className="text-muted-foreground text-xs">
          {buildTableRangeReadout({
            noun: "sessions",
            page: 0,
            pageSize,
            total: 240,
          })}
        </p>
      </div>
    );
  },
};

export const CustomOptions: Story = {
  args: DUMMY_PAGE_SIZE_ARGS,
  render: () => {
    const [pageSize, setPageSize] = useState(10);
    return (
      <TablePageSizeSelect
        onPageSizeChange={setPageSize}
        options={[10, 20]}
        pageSize={pageSize}
      />
    );
  },
};

export const RangeReadoutCases: Story = {
  args: DUMMY_PAGE_SIZE_ARGS,
  render: () => (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b text-left text-muted-foreground text-xs">
          <th className="py-2 pr-4 font-medium">Case</th>
          <th className="py-2 pr-4 font-medium">Input</th>
          <th className="py-2 font-medium">Readout</th>
        </tr>
      </thead>
      <tbody>
        {READOUT_CASES.map((readoutCase) => (
          <tr className="border-b last:border-0" key={readoutCase.label}>
            <td className="py-2 pr-4">{readoutCase.label}</td>
            <td className="py-2 pr-4 font-mono text-muted-foreground text-xs">
              {`page ${readoutCase.page}, size ${readoutCase.pageSize}, total ${readoutCase.total}`}
            </td>
            <td className="py-2">
              {buildTableRangeReadout({ noun: "sessions", ...readoutCase }) ?? (
                <span className="text-muted-foreground italic">
                  null — no readout rendered
                </span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  ),
};

export const EveryLadderSize: Story = {
  args: DUMMY_PAGE_SIZE_ARGS,
  render: () => (
    <div className="flex flex-col gap-2">
      {TABLE_PAGE_SIZE_OPTIONS.map((option) => (
        <p className="text-muted-foreground text-xs" key={option}>
          {buildTableRangeReadout({
            noun: "sessions",
            page: 0,
            pageSize: option,
            total: 12_550,
          })}
        </p>
      ))}
    </div>
  ),
};

const READOUT_CASES = [
  { label: "First page", page: 0, pageSize: 25, total: 240 },
  { label: "Last partial page", page: 9, pageSize: 25, total: 240 },
  {
    label: "Thousands (all three numbers localized)",
    page: 41,
    pageSize: 25,
    total: 12_550,
  },
  { label: "Empty result set", page: 0, pageSize: 25, total: 0 },
  {
    label: "Page index past the end (clamped)",
    page: 99,
    pageSize: 25,
    total: 30,
  },
  { label: "Single row", page: 0, pageSize: 25, total: 1 },
];
