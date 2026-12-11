import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import { DeleteConfirmationDialog } from "./delete-confirmation-dialog";
import {
  DELETION_SCOPE_ITEM_KIND,
  type DeletionEffects,
  type DeletionScopeItem,
} from "./deletion-scope-review";

const PLACEHOLDER_ITEMS: DeletionScopeItem[] = [
  {
    id: "dir-1",
    kind: DELETION_SCOPE_ITEM_KIND.DIRECTORY,
    label: "Placeholder: directory 1 label",
    detail: "Placeholder: directory 1 detail",
  },
  {
    id: "dir-2",
    kind: DELETION_SCOPE_ITEM_KIND.DIRECTORY,
    label: "Placeholder: directory 2 label",
    detail: "Placeholder: directory 2 detail",
  },
  {
    id: "ses-1",
    kind: DELETION_SCOPE_ITEM_KIND.SESSION,
    label: "Placeholder: session 1 label",
    detail: "Placeholder: session 1 detail",
  },
  {
    id: "ses-2",
    kind: DELETION_SCOPE_ITEM_KIND.SESSION,
    label: "Placeholder: session 2 label",
    detail: "Placeholder: session 2 detail",
  },
];

const PLACEHOLDER_LONG_ITEMS: DeletionScopeItem[] = [
  ...PLACEHOLDER_ITEMS,
  ...Array.from({ length: 10 }, (_, index) => ({
    id: `ses-${index + 3}`,
    kind: DELETION_SCOPE_ITEM_KIND.SESSION,
    label: `Placeholder: session ${index + 3} label`,
    detail: `Placeholder: session ${index + 3} detail`,
  })),
];

const PLACEHOLDER_EFFECTS: DeletionEffects = {
  localCopies: {
    label: "Placeholder: local copies label",
    statement: "Placeholder: effect on local copies",
  },
  serverData: {
    label: "Placeholder: server data label",
    statement: "Placeholder: effect on server data",
  },
  sharedAccess: {
    label: "Placeholder: shared access label",
    statement: "Placeholder: effect on shared access",
  },
  futureReupload: {
    label: "Placeholder: future re-upload label",
    statement: "Placeholder: effect on future re-upload",
  },
};

const PLACEHOLDER_COPY = {
  title: "Placeholder: dialog title",
  itemName: "Placeholder: item name",
  description: "Placeholder: dialog description",
  scopeLabel: "Placeholder: scope heading",
  effectsLabel: "Placeholder: effects heading",
} as const;

type ScopeReviewStoryProps = {
  items: DeletionScopeItem[];
  initialSelectedIds: string[];
  isPending: boolean;
  onConfirm: () => Promise<boolean>;
  onOpenChange: (open: boolean) => void;
};

function ScopeReviewDialog({
  items,
  initialSelectedIds,
  isPending,
  onConfirm,
  onOpenChange,
}: ScopeReviewStoryProps) {
  const [selectedIds, setSelectedIds] = useState(initialSelectedIds);
  return (
    <DeleteConfirmationDialog
      description={PLACEHOLDER_COPY.description}
      isPending={isPending}
      itemName={PLACEHOLDER_COPY.itemName}
      onConfirm={onConfirm}
      onOpenChange={onOpenChange}
      open
      scopeReview={{
        effects: PLACEHOLDER_EFFECTS,
        effectsLabel: PLACEHOLDER_COPY.effectsLabel,
        items,
        onSelectedIdsChange: setSelectedIds,
        scopeLabel: PLACEHOLDER_COPY.scopeLabel,
        selectedIds,
      }}
      title={PLACEHOLDER_COPY.title}
    />
  );
}

const NARROWED_ITEM = PLACEHOLDER_ITEMS[3];

const ALL_IDS = PLACEHOLDER_ITEMS.map((item) => item.id);

const meta = {
  title: "Composites/Shared/Data Controls/Deletion Scope Review",
  tags: ["experimental"],
  component: ScopeReviewDialog,
  parameters: { layout: "fullscreen" },
  args: {
    items: PLACEHOLDER_ITEMS,
    initialSelectedIds: ALL_IDS,
    isPending: false,
    onConfirm: fn(async () => true),
    onOpenChange: fn(),
  },
  argTypes: {
    isPending: {
      control: "boolean",
      description: "A confirmed deletion request is in flight.",
    },
    items: {
      control: false,
      description: "Fixture: the sessions and directories in scope.",
    },
    initialSelectedIds: {
      control: false,
      description: "Fixture: what starts in scope. Narrow it in the canvas.",
    },
    onConfirm: { control: false },
    onOpenChange: { control: false },
  },
} satisfies Meta<typeof ScopeReviewDialog>;

export default meta;

type Story = StoryObj<typeof meta>;

const DARK = { globals: { theme: "dark" } } as const;

export const Default: Story = {};

export const Empty: Story = {
  args: { initialSelectedIds: [] },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await expect(body.getByRole("button", { name: "Delete" })).toBeDisabled();
  },
};

export const Narrowed: Story = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const session = body.getByRole("checkbox", {
      name: new RegExp(NARROWED_ITEM.label),
    });
    await userEvent.click(session);
    await expect(session).not.toBeChecked();
    await expect(body.getByRole("button", { name: "Delete" })).toBeEnabled();
  },
};

export const Deleting: Story = { args: { isPending: true } };

export const LongList: Story = {
  args: {
    items: PLACEHOLDER_LONG_ITEMS,
    initialSelectedIds: PLACEHOLDER_LONG_ITEMS.map((item) => item.id),
  },
};

export const Dark: Story = { ...DARK };

export const Narrow: Story = {
  globals: { viewport: { value: "390-844" } },
};
