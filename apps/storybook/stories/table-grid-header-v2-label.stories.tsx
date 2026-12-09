import {
  HeaderActionsMenu,
  HeaderLabel,
} from "@repo/design-system/components/ui/table-grid-header-v2-label";
import type { Meta, StoryObj } from "@storybook/react";
import { type ReactNode, useState } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";

const meta = {
  title: "Composites v1.0/Data Display/Tables/Table Grid Header V2 Label",
  component: HeaderActionsMenu,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    columnId: { control: "text" },
    controlName: { control: "text" },
    label: { control: "text" },
    tooltip: { control: "text" },
    sortBy: { control: "text" },
    sortDir: { control: "select", options: ["asc", "desc"] },
    alignEnd: { control: "boolean" },
    draggable: { control: "boolean" },
    filterable: { control: "boolean" },
    groupable: { control: "boolean" },
    movable: { control: "boolean" },
    sortable: { control: "boolean" },
    actions: { table: { disable: true } },
    onSort: { table: { disable: true } },
  },
  parameters: { layout: "padded" },
} satisfies Meta<typeof HeaderActionsMenu>;

export default meta;

type Story = StoryObj<typeof meta>;

const COLUMN_ID = "owner";
const COLUMN_LABEL = "Owner";
const TRIGGER_NAME = `${COLUMN_LABEL} column options`;
const TOOLTIP_TEXT = "Help text";
const FILTER_CONTENT_TEXT = "Custom filter body";

export const FullMenu: Story = {
  render: (args) => {
    const [lastAction, setLastAction] = useState("none");
    return (
      <div className="flex flex-col gap-3">
        <HeaderCellHost>
          <HeaderActionsMenu
            actions={{
              getFilterContent: () => <div>{FILTER_CONTENT_TEXT}</div>,
              onGroup: (id) => setLastAction(`group ${id}`),
              onMove: (id, direction) =>
                setLastAction(`move ${id} ${direction}`),
            }}
            alignEnd={args.alignEnd}
            columnId={args.columnId ?? COLUMN_ID}
            controlName={args.controlName ?? COLUMN_LABEL}
            draggable={args.draggable}
            filterable={args.filterable ?? true}
            groupable={args.groupable ?? true}
            label={args.label ?? COLUMN_LABEL}
            movable={args.movable ?? true}
            onSort={(id, direction) => setLastAction(`sort ${id} ${direction}`)}
            sortable={args.sortable}
            sortBy={args.sortBy ?? null}
            sortDir={args.sortDir ?? "asc"}
            tooltip={args.tooltip}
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

    await userEvent.click(trigger);
    const body = within(globalThis.document.body);

    await userEvent.click(
      await body.findByRole("menuitem", { name: "Sort ascending" })
    );
    await expect(canvas.getByText("sort owner asc")).toBeInTheDocument();

    await userEvent.click(trigger);
    await userEvent.click(
      await body.findByRole("menuitem", { name: "Filter" })
    );
    await expect(
      await body.findByText(FILTER_CONTENT_TEXT)
    ).toBeInTheDocument();
    await userEvent.keyboard("{Escape}{Escape}");

    await userEvent.click(trigger);
    await userEvent.click(await body.findByRole("menuitem", { name: "Group" }));
    await expect(canvas.getByText("group owner")).toBeInTheDocument();

    await userEvent.click(trigger);
    await userEvent.click(
      await body.findByRole("menuitem", { name: "Move column" })
    );
    await userEvent.click(
      await body.findByRole("menuitem", { name: "Move to start" })
    );
    await expect(canvas.getByText("move owner start")).toBeInTheDocument();
  },
};

export const PlainFilterItem: Story = {
  render: (args) => {
    const [lastAction, setLastAction] = useState("none");
    return (
      <HeaderCellHost>
        <HeaderActionsMenu
          actions={{ onFilter: (id) => setLastAction(`filter ${id}`) }}
          alignEnd={args.alignEnd}
          columnId={args.columnId ?? COLUMN_ID}
          controlName={args.controlName ?? COLUMN_LABEL}
          draggable={args.draggable}
          filterable={args.filterable ?? true}
          groupable={args.groupable}
          label={args.label ?? COLUMN_LABEL}
          movable={args.movable}
          onSort={() => setLastAction("sort")}
          sortable={args.sortable}
          sortBy={args.sortBy ?? null}
          sortDir={args.sortDir ?? "asc"}
          tooltip={args.tooltip}
        />
        <p className="text-muted-foreground text-xs">{lastAction}</p>
      </HeaderCellHost>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: TRIGGER_NAME }));
    const filterItem = await within(globalThis.document.body).findByRole(
      "menuitem",
      { name: "Filter" }
    );
    await userEvent.click(filterItem);
    await expect(canvas.getByText("filter owner")).toBeInTheDocument();
  },
};

export const CapabilityWithoutWiredAction: Story = {
  render: (args) => (
    <HeaderCellHost>
      <HeaderActionsMenu
        actions={{}}
        alignEnd={args.alignEnd}
        columnId={args.columnId ?? COLUMN_ID}
        controlName={args.controlName ?? COLUMN_LABEL}
        draggable={args.draggable}
        filterable={args.filterable}
        groupable={args.groupable ?? true}
        label={args.label ?? COLUMN_LABEL}
        movable={args.movable}
        onSort={() => undefined}
        sortable={args.sortable}
        sortBy={args.sortBy ?? null}
        sortDir={args.sortDir ?? "asc"}
        tooltip={args.tooltip}
      />
    </HeaderCellHost>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: TRIGGER_NAME }));
    const body = within(globalThis.document.body);
    await expect(await body.findByRole("menu")).toBeInTheDocument();
    await expect(body.queryByRole("menuitem", { name: "Group" })).toBeNull();
  },
};

export const AlignEnd: Story = {
  args: {
    alignEnd: true,
    columnId: "amount",
    controlName: "Amount",
    label: "Amount",
    sortBy: "amount",
    sortDir: "desc",
  },
  render: (args) => (
    <HeaderCellHost>
      <HeaderActionsMenu
        actions={{}}
        alignEnd={args.alignEnd}
        columnId={args.columnId}
        controlName={args.controlName}
        draggable={args.draggable}
        filterable={args.filterable}
        groupable={args.groupable}
        label={args.label}
        movable={args.movable}
        onSort={() => undefined}
        sortable={args.sortable}
        sortBy={args.sortBy}
        sortDir={args.sortDir}
        tooltip={args.tooltip}
      />
    </HeaderCellHost>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const label = canvas.getByText("Amount");
    const container = label.parentElement;
    if (!container) {
      throw new Error("expected the header-actions container to render");
    }
    await expect(container.classList.contains("justify-end")).toBe(true);
    await expect(container.classList.contains("flex-1")).toBe(false);

    const trigger = canvas.getByRole("button", {
      name: "Amount column options",
    });
    const children = Array.from(container.children);
    await expect(children.indexOf(trigger)).toBeLessThan(
      children.indexOf(label)
    );
  },
};

export const ActiveSortIndicator: Story = {
  args: {
    columnId: COLUMN_ID,
    controlName: COLUMN_LABEL,
    label: COLUMN_LABEL,
    sortBy: COLUMN_ID,
    sortDir: "desc",
  },
  render: (args) => (
    <HeaderCellHost>
      <HeaderActionsMenu
        actions={{}}
        alignEnd={args.alignEnd}
        columnId={args.columnId}
        controlName={args.controlName}
        draggable={args.draggable}
        filterable={args.filterable}
        groupable={args.groupable}
        label={args.label}
        movable={args.movable}
        onSort={() => undefined}
        sortable={args.sortable}
        sortBy={args.sortBy}
        sortDir={args.sortDir}
        tooltip={args.tooltip}
      />
    </HeaderCellHost>
  ),
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector("svg.shrink-0")).not.toBeNull();
  },
};

export const TriggerRevealClasses: Story = {
  args: {
    columnId: COLUMN_ID,
    controlName: COLUMN_LABEL,
    label: COLUMN_LABEL,
    sortBy: null,
    sortDir: "asc",
  },
  render: (args) => (
    <HeaderCellHost>
      <HeaderActionsMenu
        actions={{}}
        alignEnd={args.alignEnd}
        columnId={args.columnId}
        controlName={args.controlName}
        draggable={args.draggable}
        filterable={args.filterable}
        groupable={args.groupable}
        label={args.label}
        movable={args.movable}
        onSort={() => undefined}
        sortable={args.sortable}
        sortBy={args.sortBy}
        sortDir={args.sortDir}
        tooltip={args.tooltip}
      />
    </HeaderCellHost>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", { name: TRIGGER_NAME });
    const classes = trigger.classList;

    await expect(canvasElement.querySelector("svg.shrink-0")).toBeNull();

    await expect(classes.contains("opacity-0")).toBe(true);
    await expect(classes.contains("group-hover/header:opacity-100")).toBe(true);
    await expect(classes.contains("focus-visible:opacity-100")).toBe(true);
    await expect(classes.contains("data-[state=open]:opacity-100")).toBe(true);

    await userEvent.click(trigger);
    await expect(trigger).toHaveAttribute("data-state", "open");
  },
};

const WRAPPING_LABEL = "Reconciliation disposition and column ownership";

export const WrappingLabel: Story = {
  render: (args) => (
    <div className="w-40">
      <HeaderLabel
        alignEnd={args.alignEnd}
        draggable={args.draggable}
        label={args.label ?? WRAPPING_LABEL}
        tooltip={args.tooltip}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const label = canvas.getByText(WRAPPING_LABEL);
    await expect(label.classList.contains("line-clamp-2")).toBe(true);
    await expect(label.classList.contains("whitespace-normal")).toBe(true);
  },
};

export const DraggableLabelCursor: Story = {
  args: { draggable: true, label: COLUMN_LABEL },
  render: (args) => (
    <HeaderLabel
      alignEnd={args.alignEnd}
      draggable={args.draggable}
      label={args.label ?? COLUMN_LABEL}
      tooltip={args.tooltip}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const label = canvas.getByText(COLUMN_LABEL);
    await expect(label.classList.contains("cursor-grab")).toBe(true);
    await expect(label.classList.contains("active:cursor-grabbing")).toBe(true);
  },
};

export const LabelWithTooltip: Story = {
  args: { label: COLUMN_LABEL, tooltip: TOOLTIP_TEXT },
  render: (args) => (
    <HeaderLabel
      alignEnd={args.alignEnd}
      draggable={args.draggable}
      label={args.label ?? COLUMN_LABEL}
      tooltip={args.tooltip}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const label = canvas.getByText(COLUMN_LABEL);
    await expect(label.classList.contains("cursor-pointer")).toBe(true);

    await expect(openTooltip(canvasElement)).toBeNull();

    await userEvent.hover(label);
    await waitFor(() => {
      expect(openTooltip(canvasElement)).toHaveTextContent(TOOLTIP_TEXT);
    });

    await userEvent.keyboard("{Escape}");
    await waitFor(() => {
      expect(openTooltip(canvasElement)).toBeNull();
    });
  },
};

function HeaderCellHost({ children }: { children: ReactNode }) {
  return (
    <div className="group/header flex h-10 w-64 items-center rounded-sm border px-3 transition-colors duration-100 hover:bg-muted/40">
      {children}
    </div>
  );
}

function openTooltip(canvasElement: HTMLElement): HTMLElement | null {
  return canvasElement.ownerDocument.querySelector<HTMLElement>(
    '[data-slot="tooltip-content"]'
  );
}
