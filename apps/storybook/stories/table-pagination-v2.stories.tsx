import {
  buildTableRangeReadout,
  TABLE_PAGE_SIZE_OPTIONS,
} from "@repo/design-system/components/ui/table-page-size-select";
import { TablePagination } from "@repo/design-system/components/ui/table-pagination-v2";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";

const meta = {
  title: "Composites v1.0/Data Display/Tables/Table Pagination V2",
  tags: ["deprecated"],
  component: TablePagination,
  parameters: {
    layout: "padded",
  },
} satisfies Meta<typeof TablePagination>;

export default meta;

type Story = StoryObj<typeof meta>;

const SESSIONS_NOUN = "sessions";

const DUMMY_PAGINATION_V2_ARGS = {
  page: 0,
  totalPages: 1,
  onPageChange: () => undefined,
};

export const ReadoutAndPageSize: Story = {
  args: DUMMY_PAGINATION_V2_ARGS,
  render: () => {
    const [page, setPage] = useState(0);
    const [pageSize, setPageSize] = useState<number>(
      TABLE_PAGE_SIZE_OPTIONS[0]
    );
    const total = 240;
    return (
      <TablePagination
        onPageChange={setPage}
        onPageSizeChange={(next) => {
          setPageSize(next);
          setPage(0);
        }}
        page={page}
        pageSize={pageSize}
        readout={buildTableRangeReadout({
          noun: SESSIONS_NOUN,
          page,
          pageSize,
          total,
        })}
        totalPages={Math.ceil(total / pageSize)}
      />
    );
  },
};

export const ReadoutAndPageSizeNarrow: Story = {
  args: DUMMY_PAGINATION_V2_ARGS,
  render: () => {
    const [page, setPage] = useState(3);
    const [pageSize, setPageSize] = useState<number>(
      TABLE_PAGE_SIZE_OPTIONS[0]
    );
    const total = 240;
    return (
      <div className="max-w-sm">
        <TablePagination
          onPageChange={setPage}
          onPageSizeChange={(next) => {
            setPageSize(next);
            setPage(0);
          }}
          page={page}
          pageSize={pageSize}
          readout={buildTableRangeReadout({
            noun: SESSIONS_NOUN,
            page,
            pageSize,
            total,
          })}
          totalPages={Math.ceil(total / pageSize)}
        />
      </div>
    );
  },
};

export const LongReadout: Story = {
  args: DUMMY_PAGINATION_V2_ARGS,
  render: () => {
    const [page, setPage] = useState(412);
    const [pageSize, setPageSize] = useState<number>(
      TABLE_PAGE_SIZE_OPTIONS[0]
    );
    const total = 128_450;
    return (
      <TablePagination
        onPageChange={setPage}
        onPageSizeChange={(next) => {
          setPageSize(next);
          setPage(0);
        }}
        page={page}
        pageSize={pageSize}
        readout={buildTableRangeReadout({
          noun: SESSIONS_NOUN,
          page,
          pageSize,
          total,
        })}
        totalPages={Math.ceil(total / pageSize)}
      />
    );
  },
};

export const ReadoutOnly: Story = {
  args: DUMMY_PAGINATION_V2_ARGS,
  render: () => {
    const [page, setPage] = useState(0);
    const pageSize = TABLE_PAGE_SIZE_OPTIONS[0];
    const total = 240;
    return (
      <TablePagination
        onPageChange={setPage}
        page={page}
        readout={buildTableRangeReadout({
          noun: SESSIONS_NOUN,
          page,
          pageSize,
          total,
        })}
        totalPages={Math.ceil(total / pageSize)}
      />
    );
  },
};

/**
 * `disabled` (ISS-11412): every control stays mounted but locked, the state a
 * list footer holds while a placeholder page is on screen. Shown in the
 * combined branch so the rows-per-page select's locked state is visible too.
 * No controls: a fixed-state story, like its siblings, whose whole point is the
 * one locked state.
 */
export const Disabled: Story = {
  args: DUMMY_PAGINATION_V2_ARGS,
  render: () => {
    const pageSize = TABLE_PAGE_SIZE_OPTIONS[0];
    const total = 240;
    const page = 3;
    return (
      <TablePagination
        disabled
        onPageChange={() => undefined}
        onPageSizeChange={() => undefined}
        page={page}
        pageSize={pageSize}
        readout={buildTableRangeReadout({
          noun: SESSIONS_NOUN,
          page,
          pageSize,
          total,
        })}
        totalPages={Math.ceil(total / pageSize)}
      />
    );
  },
};
