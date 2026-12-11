import type { Decorator, Meta, StoryObj } from "@storybook/react";
import type { ListPageRange } from "../lib/list-pagination-readout";
import { ListSurfacePaginationFooter } from "./list-surface-pagination-footer";

type FormatRange = (range: ListPageRange, total: number) => string | null;

const ANNOUNCED_SENTENCE: FormatRange = ({ from, to }, total) =>
  `Showing ${from}-${to} of ${total} sessions`;

const TERSE_RANGE: FormatRange = ({ from, to }, total) =>
  `${from}–${to} of ${total}`;

const NO_SENTENCE: FormatRange = () => null;

const inListSurfaceBand: Decorator = (Story) => (
  <div className="flex min-w-0 justify-end border-t px-4 py-3">
    <Story />
  </div>
);

const meta = {
  title: "Composites v1.0/App Shell/List Surface Pagination Footer",
  component: ListSurfacePaginationFooter,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "fullscreen" },
  decorators: [inListSurfaceBand],
  args: {
    formatRange: ANNOUNCED_SENTENCE,
    isPlaceholderPage: false,
    onPageChange: () => undefined,
    onPageSizeChange: () => undefined,
    page: 0,
    pageSize: 25,
    rowsOnPage: 25,
    total: 240,
    totalPages: 10,
  },
} satisfies Meta<typeof ListSurfacePaginationFooter>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const TerseRange: Story = {
  args: { formatRange: TERSE_RANGE },
};

export const PlaceholderPage: Story = {
  args: { isPlaceholderPage: true },
};

export const RangeUnsettled: Story = {
  args: { isRangeUnsettled: true },
};

export const WithoutRowsPerPage: Story = {
  args: { onPageSizeChange: undefined },
};

export const SinglePage: Story = {
  args: { rowsOnPage: 8, total: 8, totalPages: 1 },
};

export const BarePager: Story = {
  args: {
    formatRange: NO_SENTENCE,
    onPageSizeChange: undefined,
    rowsOnPage: 0,
    total: 0,
    totalPages: 1,
  },
};

export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
};
