import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@repo/design-system/components/ui/context-menu";
import { GridTableV2 } from "@repo/design-system/components/ui/grid-table-v2";
import type { Meta, StoryObj } from "@storybook/react";
import { EyeIcon, Layers2Icon, LinkIcon, TrashIcon } from "lucide-react";
import { useState } from "react";
import { expect, fireEvent, screen, userEvent, within } from "storybook/test";

type ContextMenuStoryArgs = {
  inset?: boolean;
  longPress?: boolean;
  variant?: "default" | "destructive";
};

/**
 * A floating menu opened by a right-click on its trigger area (ISS-14491):
 * the artifact lists' row menu. Same panel, items and separators as the
 * dropdown menu.
 */
const meta = {
  title: "Primitives/Overlays/Context Menu",
  component: ContextMenu,
  tags: ["stable", "autodocs"],
  parameters: { layout: "centered" },
} satisfies Meta<typeof ContextMenu>;

export default meta;

type Story = StoryObj<ContextMenuStoryArgs>;

const STORY_ARGS: ContextMenuStoryArgs = {
  inset: false,
  variant: "destructive",
};

const STORY_ARG_TYPES = {
  inset: { control: "boolean" },
  variant: { control: "inline-radio", options: ["default", "destructive"] },
} as const;

/** Right-click the area to open the menu; the last item takes the `variant`. */
export const Default: Story = {
  args: STORY_ARGS,
  argTypes: STORY_ARG_TYPES,
  render: (args) => <ContextMenuDemo {...args} />,
  play: async ({ args, canvasElement }) => {
    const area = within(canvasElement).getByTestId("context-menu-area");
    await userEvent.pointer({ keys: "[MouseRight]", target: area });
    const items = await screen.findAllByRole("menuitem");
    await expect(items.map((item) => item.textContent)).toEqual([
      "Open detail",
      "Copy link",
      "Move to Project",
      "Delete",
    ]);
    await expect(items.at(-1)).toHaveAttribute("data-variant", args.variant);
  },
};

/** A labelled group above the items. */
export const WithLabel: Story = {
  args: STORY_ARGS,
  argTypes: STORY_ARG_TYPES,
  render: (args) => <ContextMenuDemo {...args} label="Artifact" />,
  play: async ({ canvasElement }) => {
    const area = within(canvasElement).getByTestId("context-menu-area");
    await userEvent.pointer({ keys: "[MouseRight]", target: area });
    await expect(await screen.findByText("Artifact")).toBeInTheDocument();
  },
};

function ContextMenuDemo({
  inset,
  label,
  variant,
}: ContextMenuStoryArgs & { label?: string }) {
  const [last, setLast] = useState("None yet");
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          className="flex h-40 w-80 items-center justify-center rounded-md border border-dashed text-muted-foreground text-sm"
          data-testid="context-menu-area"
        >
          {last}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {label ? (
          <ContextMenuLabel inset={inset}>{label}</ContextMenuLabel>
        ) : null}
        <ContextMenuGroup>
          <ContextMenuItem
            inset={inset}
            onSelect={() => setLast("Open detail")}
          >
            <EyeIcon />
            Open detail
          </ContextMenuItem>
          <ContextMenuItem inset={inset} onSelect={() => setLast("Copy link")}>
            <LinkIcon />
            Copy link
          </ContextMenuItem>
        </ContextMenuGroup>
        <ContextMenuSeparator />
        <ContextMenuItem
          inset={inset}
          onSelect={() => setLast("Move to Project")}
        >
          <Layers2Icon />
          Move to Project
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          inset={inset}
          onSelect={() => setLast("Delete")}
          variant={variant}
        >
          <TrashIcon />
          Delete
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** Open at the pointer, with a destructive last item. */
export const Open: Story = {
  args: { longPress: true },
  argTypes: { longPress: { control: "boolean" } },
  render: (args) => <ContextMenuKeyboardDemo {...args} />,
  play: async ({ canvasElement }) => {
    const target = within(canvasElement).getByTestId("context-menu-target");
    const rect = target.getBoundingClientRect();
    fireEvent.contextMenu(target, {
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    });
    const menu = await screen.findByRole("menu");
    await expect(within(menu).getAllByRole("menuitem")).toHaveLength(2);
  },
};

/** Opened from the keyboard: Shift+F10 on the focused target. */
export const OpenFromKeyboard: Story = {
  args: { longPress: false },
  argTypes: { longPress: { control: "boolean" } },
  render: (args) => <ContextMenuKeyboardDemo {...args} />,
  play: async ({ canvasElement }) => {
    const target = within(canvasElement).getByTestId("context-menu-target");
    target.focus();
    fireEvent.keyDown(target, { key: "F10", shiftKey: true });
    await expect(await screen.findByRole("menu")).toBeVisible();
  },
};

const GRID_ROWS = [
  { id: "a", name: "Alpha" },
  { id: "b", name: "Beta" },
];

/** A GridTableV2 row with its menu open: the right-clicked row keeps its tint. */
export const OnAGridRow: Story = {
  args: { longPress: true },
  argTypes: { longPress: { control: "boolean" } },
  parameters: { layout: "padded" },
  render: () => (
    <div className="w-96">
      <GridTableV2
        columns={[]}
        getRowId={(row) => row.id}
        gridTemplateColumns="minmax(200px, 1fr)"
        items={GRID_ROWS}
        leadingLabel="Name"
        mode="expanded"
        renderCell={() => null}
        renderLead={(row) => <span>{row.name}</span>}
        renderRowContextMenu={() => (
          <>
            <ContextMenuItem>
              <Layers2Icon />
              Move to Project
            </ContextMenuItem>
            <ContextMenuItem variant="destructive">
              <TrashIcon />
              Delete
            </ContextMenuItem>
          </>
        )}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const row = canvasElement.querySelector<HTMLElement>(
      '[data-grid-row-id="a"]'
    );
    if (!row) {
      throw new Error("Expected grid row a");
    }
    fireEvent.contextMenu(row, { clientX: 40, clientY: 20 });
    await screen.findByRole("menu");
    await expect(row).toHaveAttribute("data-context-menu", "open");
  },
};

function ContextMenuKeyboardDemo({
  longPress,
}: Pick<ContextMenuStoryArgs, "longPress">) {
  return (
    <ContextMenu>
      <ContextMenuTrigger longPress={longPress}>
        <div
          className="flex h-24 w-72 items-center justify-center rounded-md border border-dashed text-muted-foreground text-sm"
          data-testid="context-menu-target"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: the demo target stands in for a focusable list row, so Shift+F10 has a focus to open from.
          tabIndex={0}
        >
          Right-click here
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem>
          <Layers2Icon />
          Move to Project
        </ContextMenuItem>
        <ContextMenuItem variant="destructive">
          <TrashIcon />
          Delete
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
