import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import {
  buildGridTableV2CardFields,
  GridTableV2Card,
} from "@repo/design-system/components/ui/grid-table-v2-card";
import {
  TableChoiceCell,
  TableDateCell,
  TablePersonCell,
} from "@repo/design-system/components/ui/table-cell-primitives";
import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { expect, within } from "storybook/test";

const meta = {
  title: "Composites v1.0/Data Display/Tables/Grid Table V2 Card",
  tags: ["deprecated"],
  component: GridTableV2Card,
  argTypes: {
    fields: { control: false },
    header: { control: false },
    preserveEmptyFields: { control: "boolean" },
  },
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof GridTableV2Card>;

export default meta;

type Story = StoryObj<typeof meta>;

const HEADER_LABEL = "Canonical table controls";

const LEAD_COLUMN = { id: "name", label: "Name" } as const;

const COLUMNS = [
  LEAD_COLUMN,
  { id: "status", label: "Status" },
  { id: "owner", label: "Owner" },
  { id: "updated", label: "Updated" },
] as const;

const EXCLUDED_COLUMN_IDS = new Set([LEAD_COLUMN.id]);

const BODY_COLUMN_COUNT = COLUMNS.length - EXCLUDED_COLUMN_IDS.size;

export const Default: Story = {
  args: {
    fields: buildFields({
      owner: "Assigned",
      status: "Active",
      updated: "Today",
    }),
    header: <CardHeader />,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText(HEADER_LABEL)).toBeInTheDocument();

    for (const column of COLUMNS) {
      if (EXCLUDED_COLUMN_IDS.has(column.id)) {
        continue;
      }
      await expect(canvas.getByText(column.label)).toBeInTheDocument();
    }
    await expect(canvasElement.querySelectorAll("dt")).toHaveLength(
      BODY_COLUMN_COUNT
    );

    await expect(canvas.queryByText(LEAD_COLUMN.label)).toBeNull();
  },
};

export const PartialValues: Story = {
  args: {
    fields: buildFields({
      owner: null,
      status: "Active",
      updated: <GridEmptyValue />,
    }),
    header: <CardHeader />,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText("Status")).toBeInTheDocument();
    await expect(canvas.getByText("Active")).toBeInTheDocument();

    await expect(canvas.queryByText("Owner")).toBeNull();
    await expect(canvas.queryByText("Updated")).toBeNull();
    await expect(canvasElement.querySelectorAll("dt")).toHaveLength(1);
  },
};

export const PreserveEmptyFields: Story = {
  args: {
    fields: buildFields({
      owner: null,
      status: "Active",
      updated: <GridEmptyValue />,
    }),
    header: <CardHeader />,
    preserveEmptyFields: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    for (const label of ["Status", "Owner", "Updated"]) {
      await expect(canvas.getByText(label)).toBeInTheDocument();
    }
    await expect(
      canvasElement.querySelectorAll('[data-slot="grid-empty-value"]')
    ).toHaveLength(2);
    await expect(canvasElement.querySelectorAll("dt")).toHaveLength(
      BODY_COLUMN_COUNT
    );
  },
};

export const AllValuesAbsent: Story = {
  args: {
    fields: buildFields({ owner: null, status: null, updated: null }),
    header: <CardHeader />,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText(HEADER_LABEL)).toBeInTheDocument();
    await expect(canvasElement.querySelectorAll("dl")).toHaveLength(0);
  },
};

function buildFields(values: Record<string, ReactNode>) {
  return buildGridTableV2CardFields(
    COLUMNS,
    EXCLUDED_COLUMN_IDS,
    (columnId) => renderValue(columnId, values[columnId]),
    null
  );
}

function renderValue(columnId: string, value: ReactNode): ReactNode {
  if (typeof value !== "string") {
    return value;
  }
  if (columnId === "owner") {
    return <TablePersonCell person={{ name: String(value) }} />;
  }
  if (columnId === "updated") {
    return <TableDateCell value={String(value)} />;
  }
  if (columnId === "status") {
    return <TableChoiceCell label={String(value)} />;
  }
  return value;
}

function CardHeader() {
  return <span className="font-medium text-sm">{HEADER_LABEL}</span>;
}
