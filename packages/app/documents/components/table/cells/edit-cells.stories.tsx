import { Priority } from "@repo/api/src/types/common";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import {
  RowEditContext,
  type RowEditHandlers,
} from "@repo/app/documents/components/table/row-edit-context";
import { PRIORITY_OPTIONS_HIGHEST_FIRST } from "@repo/app/shared/lib/priority-constants";
import { LabelledStates } from "@repo/app/shared/storybook/story-states";
import {
  makeArtifact,
  TEST_USER,
} from "@repo/app/shared/test-fixtures/documents";
import type { Meta, StoryObj } from "@storybook/react";
import { type ReactNode, useRef, useState } from "react";
import { expect, screen, userEvent, within } from "storybook/test";
import { AssigneeCell, DueDateCell, PriorityCell } from "./edit-cells";

const meta = {
  title: "Composites v1.0/Documents/Edit Cells",
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "centered" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const ROW: DocumentRowItem = {
  kind: "document",
  data: makeArtifact({
    priority: Priority.High,
    dueDate: new Date("2024-01-02T00:00:00.000Z"),
  }),
};

const UNSET_ROW: DocumentRowItem = {
  kind: "document",
  data: makeArtifact({ id: "artifact-unset", priority: undefined }),
};

const ASSIGNED_ROW: DocumentRowItem = {
  kind: "document",
  data: makeArtifact({ id: "artifact-assigned", assignee: TEST_USER }),
};

const TEAM_MEMBERS = [
  { id: TEST_USER.id, name: "Ada Lovelace" },
  { id: "user-2", name: "Grace Hopper" },
];

const EDITABLE: RowEditHandlers = {
  onUpdateDueDate: () => undefined,
  onUpdateAssignee: () => undefined,
  onUpdatePriority: () => undefined,
  teamMembers: TEAM_MEMBERS,
};

export const DueDate: Story = {
  render: () => (
    <LabelledStates
      rows={[
        ["Editable", withContext(<DueDateCell item={ROW} />, EDITABLE)],
        ["Read-only", withContext(<DueDateCell item={ROW} />, {})],
      ]}
    />
  ),
};

export const Assignee: Story = {
  render: () => (
    <LabelledStates
      rows={[
        [
          "Editable",
          withContext(<AssigneeCell item={ASSIGNED_ROW} />, EDITABLE),
        ],
        ["Unassigned", withContext(<AssigneeCell item={ROW} />, EDITABLE)],
        [
          "No roster",
          withContext(<AssigneeCell item={ASSIGNED_ROW} />, {
            onUpdateAssignee: () => undefined,
          }),
        ],
        ["Read-only", withContext(<AssigneeCell item={ASSIGNED_ROW} />, {})],
      ]}
    />
  ),
};

export const PriorityStates: Story = {
  name: "Priority",
  render: () => (
    <LabelledStates
      rows={[
        ["Editable", withContext(<PriorityCell item={ROW} />, EDITABLE)],
        [
          "Default, My Issues",
          withContext(<PriorityCell item={mediumRow()} />, {
            ...EDITABLE,
            surfaceVariant: "my-tasks",
          }),
        ],
        [
          "Default, elsewhere",
          withContext(<PriorityCell item={mediumRow()} />, EDITABLE),
        ],
        ["Unset", withContext(<PriorityCell item={UNSET_ROW} />, EDITABLE)],
        ["Read-only", withContext(<PriorityCell item={ROW} />, {})],
      ]}
    />
  ),
};

export const PriorityKeyboardEditing: Story = {
  name: "Priority — keyboard",
  render: () => <PriorityEditHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", { name: "Priority: High" });

    trigger.focus();
    await expect(trigger).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(
      await screen.findByRole("menuitem", { name: "Urgent" })
    ).toBeInTheDocument();

    for (
      let step = 0;
      step < PRIORITY_OPTIONS_HIGHEST_FIRST.indexOf(Priority.Medium);
      step += 1
    ) {
      await userEvent.keyboard("{ArrowDown}");
    }
    await userEvent.keyboard("{Enter}");

    await expect(
      await canvas.findByRole("button", { name: "Priority: Medium" })
    ).toBeInTheDocument();
  },
};

export const PriorityEscapeCancels: Story = {
  name: "Priority — escape cancels, focus returns",
  render: () => <PriorityEditHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", { name: "Priority: High" });

    trigger.focus();
    await userEvent.keyboard("{Enter}");
    await expect(
      await screen.findByRole("menuitem", { name: "Urgent" })
    ).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");

    await expect(
      screen.queryByRole("menuitem", { name: "Urgent" })
    ).not.toBeInTheDocument();
    await expect(
      canvas.getByRole("button", { name: "Priority: High" })
    ).toBeInTheDocument();
    await expect(trigger).toHaveFocus();
  },
};

export const PriorityPointerEditing: Story = {
  name: "Priority — pointer",
  render: () => <PriorityEditHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(
      canvas.getByRole("button", { name: "Priority: High" })
    );
    await userEvent.click(await screen.findByRole("menuitem", { name: "Low" }));

    await expect(
      canvas.getByRole("button", { name: "Priority: Low" })
    ).toBeInTheDocument();
  },
};

export const PriorityOptimisticRollback: Story = {
  name: "Priority — optimistic rollback",
  render: () => <PriorityEditHarness commitFails />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(
      canvas.getByRole("button", { name: "Priority: High" })
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Urgent" })
    );

    await expect(
      await canvas.findByRole("button", { name: "Priority: High" })
    ).toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: "Priority: Urgent" })
    ).not.toBeInTheDocument();

    await expect(
      canvasElement.querySelector("[data-priority-renders]")
    ).toHaveAttribute("data-priority-renders", "HIGH,URGENT,HIGH");
  },
};

function PriorityEditHarness({
  commitFails = false,
}: {
  commitFails?: boolean;
}) {
  const [priority, setPriority] = useState<Priority | null>(Priority.High);
  const renders = useRef<(Priority | null)[]>([]);
  if (renders.current.at(-1) !== priority) {
    renders.current.push(priority);
  }
  const item: DocumentRowItem = {
    kind: "document",
    data: makeArtifact({ id: "artifact-interactive", priority }),
  };
  const handlers: RowEditHandlers = {
    ...EDITABLE,
    onUpdatePriority: (_itemId, next) => {
      const previous = priority;
      setPriority(next);
      if (commitFails) {
        queueMicrotask(() => setPriority(previous));
      }
    },
  };
  return (
    <div
      data-priority-renders={renders.current
        .map((value) => value ?? "NONE")
        .join(",")}
    >
      {withContext(<PriorityCell item={item} />, handlers)}
    </div>
  );
}

function mediumRow(): DocumentRowItem {
  return {
    kind: "document",
    data: makeArtifact({ id: "artifact-medium", priority: Priority.Medium }),
  };
}

function withContext(cell: ReactNode, handlers: RowEditHandlers): ReactNode {
  return (
    <RowEditContext.Provider value={handlers}>{cell}</RowEditContext.Provider>
  );
}
