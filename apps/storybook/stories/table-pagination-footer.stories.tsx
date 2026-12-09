import { TablePaginationFooter } from "@repo/design-system/components/ui/table-pagination-footer";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";

const meta = {
  title: "Composites v1.0/Data Display/Tables/Table Pagination Footer",
  tags: ["deprecated"],
  component: TablePaginationFooter,
  parameters: {
    layout: "padded",
  },
} satisfies Meta<typeof TablePaginationFooter>;

export default meta;

type Story = StoryObj<typeof meta>;

const DUMMY_PAGINATION_FOOTER_ARGS = {
  page: 0,
  totalPages: 1,
  onPageChange: () => undefined,
};

export const SinglePage: Story = {
  args: DUMMY_PAGINATION_FOOTER_ARGS,
  render: () => (
    <TablePaginationFooter
      onPageChange={() => {}}
      page={0}
      readout="Showing 1-12 of 12 tasks"
      totalPages={1}
    />
  ),
};

export const MultiPage: Story = {
  args: DUMMY_PAGINATION_FOOTER_ARGS,
  render: () => {
    const [page, setPage] = useState(0);
    return (
      <TablePaginationFooter
        onPageChange={setPage}
        page={page}
        readout={`Showing ${page * 25 + 1}-${page * 25 + 25} of 240 tasks`}
        totalPages={10}
      />
    );
  },
};

export const WithTruncationNote: Story = {
  args: DUMMY_PAGINATION_FOOTER_ARGS,
  render: () => {
    const [page, setPage] = useState(2);
    return (
      <TablePaginationFooter
        onPageChange={setPage}
        page={page}
        readout={`Showing ${page * 25 + 1}-${page * 25 + 25} of 500 tasks`}
        totalPages={20}
        truncationNote="Only the 500 most recently updated tasks are listed."
      />
    );
  },
};

export const ControlsOnly: Story = {
  args: DUMMY_PAGINATION_FOOTER_ARGS,
  render: () => {
    const [page, setPage] = useState(3);
    return (
      <TablePaginationFooter
        onPageChange={setPage}
        page={page}
        totalPages={8}
      />
    );
  },
};

export const LongReadout: Story = {
  args: DUMMY_PAGINATION_FOOTER_ARGS,
  render: () => {
    const [page, setPage] = useState(1);
    return (
      <div className="max-w-md">
        <TablePaginationFooter
          onPageChange={setPage}
          page={page}
          readout="Showing 26-50 of 1,284 branches across every connected repository in this organization"
          totalPages={52}
        />
      </div>
    );
  },
};
