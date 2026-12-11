import {
  ColumnOptionsMenu,
  hasColumnMenuItems,
} from "@repo/design-system/components/ui/table-grid-column-menu";
import type { Meta, StoryObj } from "@storybook/react";
import { type ReactNode, useState } from "react";
import { expect, userEvent, within } from "storybook/test";

const meta = {
  title: "Composites v1.0/Data Display/Tables/Table Grid Column Menu",
  component: ColumnOptionsMenu,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    columnId: { control: "text" },
    label: { control: "text" },
    sortDir: { control: "select", options: ["asc", "desc"] },
    filterable: { control: "boolean" },
    groupable: { control: "boolean" },
    movable: { control: "boolean" },
    sortable: { control: "boolean" },
    actions: { table: { disable: true } },
    onSort: { table: { disable: true } },
  },
  parameters: {
    layout: "padded",
  },
} satisfies Meta<typeof ColumnOptionsMenu>;

export default meta;

type Story = StoryObj<typeof meta>;

const TRIGGER_NAME = "Owner column options";

export const FullMenu: Story = {
  render: (args) => {
    const [lastAction, setLastAction] = useState("none");
    return (
      <div className="flex flex-col gap-3">
        <HeaderCellHost>
          <ColumnOptionsMenu
            actions={{
              onFilter: (id) => setLastAction(`filter ${id}`),
              onGroup: (id) => setLastAction(`group ${id}`),
              onMove: (id, direction) =>
                setLastAction(`move ${id} ${direction}`),
            }}
            columnId={args.columnId ?? "owner"}
            filterable={args.filterable ?? true}
            groupable={args.groupable ?? true}
            label={args.label ?? "Owner"}
            movable={args.movable ?? true}
            onSort={(id, direction) => setLastAction(`sort ${id} ${direction}`)}
            sortable={args.sortable ?? true}
            sortDir={args.sortDir ?? "desc"}
          />
        </HeaderCellHost>
        <p className="text-muted-foreground text-xs">
          Last action: <span className="font-medium">{lastAction}</span>
        </p>
      </div>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", { name: TRIGGER_NAME });
    const body = within(globalThis.document.body);

    await userEvent.click(trigger);
    await userEvent.click(
      await body.findByRole("menuitem", { name: "Sort ascending" })
    );
    await expect(canvas.getByText("sort owner asc")).toBeInTheDocument();

    await userEvent.click(trigger);
    await userEvent.click(
      await body.findByRole("menuitem", { name: "Filter" })
    );
    await expect(canvas.getByText("filter owner")).toBeInTheDocument();

    await userEvent.click(trigger);
    await userEvent.click(
      await body.findByRole("menuitem", { name: "Group by this column" })
    );
    await expect(canvas.getByText("group owner")).toBeInTheDocument();

    await userEvent.click(trigger);
    await userEvent.click(await body.findByRole("menuitem", { name: "Move" }));
    await userEvent.click(await body.findByRole("menuitem", { name: "Left" }));
    await expect(canvas.getByText("move owner left")).toBeInTheDocument();
  },
};

export const FilterOnly: Story = {
  args: { filterable: true },
  render: (args) => (
    <HeaderCellHost>
      <ColumnOptionsMenu
        actions={{
          onFilter: () => {},
        }}
        columnId={args.columnId ?? "owner"}
        filterable={args.filterable}
        groupable={args.groupable}
        label={args.label ?? "Owner"}
        movable={args.movable}
        onSort={() => {}}
        sortable={args.sortable}
        sortDir={args.sortDir ?? "desc"}
      />
    </HeaderCellHost>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: TRIGGER_NAME }));
    const body = within(globalThis.document.body);

    await expect(
      await body.findByRole("menuitem", { name: "Filter" })
    ).toBeInTheDocument();
    await expect(
      body.queryByRole("menuitem", { name: "Sort ascending" })
    ).toBeNull();
    await expect(body.queryByRole("menuitem", { name: "Move" })).toBeNull();
    await expect(body.queryAllByRole("menuitem")).toHaveLength(1);
  },
};

export const MoveOnly: Story = {
  args: { movable: true },
  render: (args) => (
    <HeaderCellHost>
      <ColumnOptionsMenu
        actions={{
          onMove: () => {},
        }}
        columnId={args.columnId ?? "owner"}
        filterable={args.filterable}
        groupable={args.groupable}
        label={args.label ?? "Owner"}
        movable={args.movable}
        onSort={() => {}}
        sortable={args.sortable}
        sortDir={args.sortDir ?? "asc"}
      />
    </HeaderCellHost>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: TRIGGER_NAME }));
    const body = within(globalThis.document.body);

    await expect(
      await body.findByRole("menuitem", { name: "Move" })
    ).toBeInTheDocument();
    await expect(body.queryAllByRole("menuitem")).toHaveLength(1);
    await expect(body.queryByRole("separator")).toBeNull();
  },
};

export const RestingVersusRevealed: Story = {
  args: { filterable: true, sortable: true },
  render: (args) => (
    <div className="flex flex-col gap-2">
      {["Owner", "Status"].map((label) => (
        <HeaderCellHost key={label}>
          <ColumnOptionsMenu
            actions={{
              onFilter: () => {},
            }}
            columnId={label.toLowerCase()}
            filterable={args.filterable}
            groupable={args.groupable}
            label={label}
            movable={args.movable}
            onSort={() => {}}
            sortable={args.sortable}
            sortDir={args.sortDir ?? "desc"}
          />
        </HeaderCellHost>
      ))}
    </div>
  ),
};

export const TriggerRevealClasses: Story = {
  args: { filterable: true },
  render: (args) => (
    <HeaderCellHost>
      <ColumnOptionsMenu
        actions={{ onFilter: () => undefined }}
        columnId={args.columnId ?? "owner"}
        filterable={args.filterable}
        groupable={args.groupable}
        label={args.label ?? "Owner"}
        movable={args.movable}
        onSort={() => undefined}
        sortable={args.sortable}
        sortDir={args.sortDir ?? "asc"}
      />
    </HeaderCellHost>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", { name: TRIGGER_NAME });
    const classes = trigger.classList;

    await expect(classes.contains("opacity-0")).toBe(true);
    await expect(classes.contains("group-hover/header:opacity-100")).toBe(true);
    await expect(classes.contains("focus-visible:opacity-100")).toBe(true);
    await expect(classes.contains("data-[state=open]:opacity-100")).toBe(true);

    await userEvent.click(trigger);
    await expect(trigger).toHaveAttribute("data-state", "open");
  },
};

export const WithNoWiredCapabilities: Story = {
  args: { filterable: false, groupable: false, movable: false },
  render: (args) => {
    const capabilities = {
      actions: {},
      filterable: args.filterable ?? false,
      groupable: args.groupable ?? false,
      movable: args.movable ?? false,
    };
    return (
      <HeaderCellHost>
        {hasColumnMenuItems(capabilities) ? (
          <ColumnOptionsMenu
            actions={capabilities.actions}
            columnId={args.columnId ?? "owner"}
            filterable={capabilities.filterable}
            groupable={capabilities.groupable}
            label={args.label ?? "Owner"}
            movable={capabilities.movable}
            onSort={() => undefined}
            sortable={args.sortable}
            sortDir={args.sortDir ?? "asc"}
          />
        ) : null}
      </HeaderCellHost>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.queryByRole("button", { name: TRIGGER_NAME })
    ).toBeNull();
  },
};

function HeaderCellHost({ children }: { children: ReactNode }) {
  return (
    <div className="group/header flex h-10 w-64 items-center rounded-sm border px-3 transition-colors duration-100 hover:bg-muted/40">
      <span className="truncate font-medium text-muted-foreground text-xs">
        Owner
      </span>
      {children}
    </div>
  );
}
