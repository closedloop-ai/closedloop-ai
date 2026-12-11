import { INLINE_EDIT_SAVE_ERROR_MESSAGE } from "@repo/app/shared/lib/inline-edit-save-error";
import { INLINE_SCALAR_NUMBER_INVALID_MESSAGE } from "@repo/app/shared/lib/inline-scalar-invalid-message";
import { InlineScalarCell } from "@repo/design-system/components/ui/inline-scalar-cell";
import type { Meta, StoryObj } from "@storybook/react";
import { useEffect, useState } from "react";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";

const FIELD_LABEL = "Estimate";
const DATE_LABEL = "Due date";
const COMMITTED_DATE_NAME = "Due date: Aug 17, 2026";
const RETRIED_DATE_NAME = "Due date: Aug 15, 2026";

const meta = {
  title: "Composites/Shared/Artifact List/Inline Scalar Cell",
  component: InlineScalarCell,
  tags: ["stable", "autodocs"],
  parameters: {
    layout: "centered",
  },
  argTypes: {
    label: { control: "text" },
    value: { control: "text" },
    type: { control: false },
    readOnly: { control: "boolean" },
    alignEnd: { control: "boolean" },
    onCommit: { control: false },
    onFailureCleared: { control: false },
    className: { control: false },
    selectOnMount: { control: false },
    invalidMessage: { control: false },
    retainRejectedDraft: { control: false },
    saveErrorMessage: { control: false },
    restingValue: { control: "text" },
    restingValueMatches: { control: false },
  },
  args: {
    label: FIELD_LABEL,
    value: "7",
    onCommit: fn(),
  },
} satisfies Meta<typeof InlineScalarCell>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: (args) => (
    <div className="w-48">
      <ControlledCell {...args} />
    </div>
  ),
  play: async ({ args, canvasElement }) => {
    const field = within(canvasElement).getByRole("textbox", {
      name: FIELD_LABEL,
    });
    await userEvent.clear(field);
    await userEvent.type(field, "9{Escape}");
    await expect(field).toHaveValue("7");
    await expect(args.onCommit).not.toHaveBeenCalled();
    await userEvent.clear(field);
    await userEvent.type(field, "9{Enter}");
    await expect(args.onCommit).toHaveBeenCalledOnce();
    await expect(args.onCommit).toHaveBeenCalledWith("9");
    await expect(field).toHaveValue("9");
    await expect(field).toHaveFocus();
  },
};

export const Empty: Story = {
  args: { value: "" },
  render: (args) => (
    <div className="w-48">
      <ControlledCell {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: `Set ${FIELD_LABEL}` })
    );
    const field = canvas.getByRole("textbox", { name: FIELD_LABEL });
    await expect(field).toHaveFocus();
    await expect(field).toHaveValue("");
  },
};

export const FormattedAtRest: Story = {
  args: {
    label: "Budget",
    restingValue: "$1,234.50",
    type: "number",
    value: "1234.5",
  },
  render: (args) => (
    <div className="w-48">
      <ControlledCell {...args} alignEnd />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const field = canvas.getByRole("spinbutton", { name: "Budget" });
    await expect(canvas.getByText("$1,234.50")).toBeVisible();
    await expect(field).toHaveAccessibleDescription("$1,234.50");
    await userEvent.click(field);
    await expect(field).toHaveValue(1234.5);
    await expect(canvas.queryByText("$1,234.50")).toBeNull();
  },
};

export const WriteRejects: Story = {
  render: (args) => (
    <div className="w-48">
      <InlineScalarCell
        label={args.label}
        onCommit={() => Promise.reject(new Error("the server refused it"))}
        value={args.value}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const field = canvas.getByRole("textbox", { name: FIELD_LABEL });
    await userEvent.clear(field);
    await userEvent.type(field, "9{Enter}");
    await waitFor(() => expect(field).toHaveValue("7"));
    await expect(field).not.toHaveAttribute("aria-invalid");
    await expect(canvas.queryByRole("alert")).toBeNull();
  },
};

export const RetainedSaveFailure: Story = {
  args: {
    retainRejectedDraft: true,
    saveErrorMessage: INLINE_EDIT_SAVE_ERROR_MESSAGE,
  },
  render: (args) => (
    <div className="w-48">
      <InlineScalarCell
        {...args}
        onCommit={() => Promise.reject(new Error("the server refused it"))}
      />
    </div>
  ),
  play: playRetainedTextFailure,
};

export const DateWriteRejects: Story = {
  render: () => (
    <div className="w-48">
      <InlineScalarCell
        label={DATE_LABEL}
        onCommit={() => Promise.reject(new Error("the server refused it"))}
        type="date"
        value="2026-08-17"
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await pickDay(canvas.getByRole("button", { name: COMMITTED_DATE_NAME }));
    const trigger = await canvas.findByRole("button", {
      name: COMMITTED_DATE_NAME,
    });
    await expect(trigger).not.toHaveAttribute("aria-invalid");
    await expect(canvas.queryByRole("alert")).toBeNull();
  },
};

export const RetainedDateSaveFailure: Story = {
  args: {
    retainRejectedDraft: true,
    saveErrorMessage: INLINE_EDIT_SAVE_ERROR_MESSAGE,
  },
  render: () => (
    <div className="w-48">
      <InlineScalarCell
        label={DATE_LABEL}
        onCommit={() => Promise.reject(new Error("the server refused it"))}
        retainRejectedDraft
        saveErrorMessage={INLINE_EDIT_SAVE_ERROR_MESSAGE}
        type="date"
        value="2026-08-17"
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await pickDay(canvas.getByRole("button", { name: COMMITTED_DATE_NAME }));
    const trigger = await canvas.findByRole("button", {
      name: RETRIED_DATE_NAME,
    });
    await waitFor(() =>
      expect(trigger).toHaveAttribute("aria-invalid", "true")
    );
    await expect(trigger).toHaveAccessibleDescription(
      INLINE_EDIT_SAVE_ERROR_MESSAGE
    );
    await expect(
      canvas.getByRole("alert", { name: INLINE_EDIT_SAVE_ERROR_MESSAGE })
    ).toBeInTheDocument();
  },
};

export const ReadOnly: Story = {
  args: { readOnly: true },
  render: (args) => (
    <div className="grid w-96 grid-cols-[9rem_auto] items-center gap-x-6 gap-y-3 text-muted-foreground text-sm">
      <span>Value</span>
      <ControlledCell {...args} />
      <span>Empty</span>
      <ControlledCell {...args} value="" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("7")).toBeInTheDocument();
    await expect(canvas.getByTitle(`No ${FIELD_LABEL}`)).toBeInTheDocument();
    await expect(canvas.queryByRole("textbox")).toBeNull();
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};

export const States: Story = {
  tags: ["!manifest"],
  render: () => (
    <div className="grid w-96 grid-cols-[9rem_auto] items-center gap-x-6 gap-y-3 text-muted-foreground text-sm">
      <span>Text</span>
      <ControlledCell label="Owner note" value="Needs a second pass" />
      <span>Number</span>
      <ControlledCell alignEnd label="Estimate" type="number" value="7" />
      <span>Number, formatted at rest</span>
      <ControlledCell
        alignEnd
        label="Budget"
        restingValue="$1,234.50"
        type="number"
        value="1234.5"
      />
      <span>Empty, editable</span>
      <ControlledCell label="Estimate" value="" />
      <span>Read-only</span>
      <ControlledCell label="Estimate" readOnly value="7" />
      <span>Read-only, empty</span>
      <ControlledCell label="Estimate" readOnly value="" />
    </div>
  ),
};

export const Dates: Story = {
  tags: ["!manifest"],
  render: () => (
    <div className="grid w-96 grid-cols-[9rem_auto] items-center gap-x-6 gap-y-3 text-muted-foreground text-sm">
      <span>Date</span>
      <ControlledCell label="Due date" type="date" value="2026-08-17" />
      <span>Empty, editable</span>
      <ControlledCell label="Due date" type="date" value="" />
      <span>Read-only</span>
      <ControlledCell
        label="Due date"
        readOnly
        type="date"
        value="2026-08-17"
      />
      <span>Read-only, empty</span>
      <ControlledCell label="Due date" readOnly type="date" value="" />
      <span>Write rejects</span>
      <InlineScalarCell
        label="Due date"
        onCommit={() => Promise.reject(new Error("the server refused it"))}
        type="date"
        value="2026-08-17"
      />
    </div>
  ),
};

export const CommitAndCancel: Story = {
  render: () => <CommitLog />,
};

export const FailureModes: Story = {
  tags: ["!manifest"],
  render: () => (
    <div className="grid w-96 grid-cols-[9rem_auto] items-center gap-x-6 gap-y-3 text-muted-foreground text-sm">
      <span>Write rejects</span>
      <InlineScalarCell
        label="Estimate"
        onCommit={() => Promise.reject(new Error("the server refused it"))}
        value="7"
      />
      <span>Try typing 12e</span>
      <ControlledCell alignEnd label="Estimate" type="number" value="7" />
    </div>
  ),
};

export const Narrow: Story = {
  args: {
    retainRejectedDraft: true,
    saveErrorMessage: INLINE_EDIT_SAVE_ERROR_MESSAGE,
  },
  render: (args) => (
    <div className="w-28">
      <InlineScalarCell
        {...args}
        onCommit={() => Promise.reject(new Error("the server refused it"))}
      />
    </div>
  ),
  play: async (context) => {
    await playRetainedTextFailure(context);
    await expect(
      within(context.canvasElement).getByRole("alert")
    ).toHaveAttribute("title", INLINE_EDIT_SAVE_ERROR_MESSAGE);
  },
};

export const Dark: Story = {
  ...RetainedSaveFailure,
  globals: { theme: "dark" },
};

async function playRetainedTextFailure({
  canvasElement,
}: Readonly<{ canvasElement: HTMLElement }>) {
  const canvas = within(canvasElement);
  const field = canvas.getByRole("textbox", { name: FIELD_LABEL });
  await userEvent.clear(field);
  await userEvent.type(field, "9{Enter}");
  await waitFor(() => expect(field).toHaveAttribute("aria-invalid", "true"));
  await expect(field).toHaveValue("9");
  await expect(field).toHaveAccessibleDescription(
    INLINE_EDIT_SAVE_ERROR_MESSAGE
  );
  await expect(
    canvas.getByRole("alert", { name: INLINE_EDIT_SAVE_ERROR_MESSAGE })
  ).toBeInTheDocument();
}

async function pickDay(trigger: HTMLElement) {
  await userEvent.click(trigger);
  const dialog = await screen.findByRole("dialog");
  await userEvent.click(within(dialog).getByText("15"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

function ControlledCell({
  label,
  value: initial,
  alignEnd,
  readOnly,
  restingValue,
  type,
  onCommit,
}: Readonly<{
  label: string;
  value: string;
  alignEnd?: boolean;
  readOnly?: boolean;
  restingValue?: string;
  type?: "date" | "number" | "text";
  onCommit?: (next: string) => void;
}>) {
  const [value, setValue] = useState(initial);
  useEffect(() => setValue(initial), [initial]);
  const commit = (next: string) => {
    setValue(next);
    onCommit?.(next);
  };
  if (type === "number") {
    return (
      <InlineScalarCell
        alignEnd={alignEnd}
        invalidMessage={INLINE_SCALAR_NUMBER_INVALID_MESSAGE}
        label={label}
        onCommit={commit}
        readOnly={readOnly}
        restingValue={value === initial ? restingValue : undefined}
        type="number"
        value={value}
      />
    );
  }
  return (
    <InlineScalarCell
      alignEnd={alignEnd}
      label={label}
      onCommit={commit}
      readOnly={readOnly}
      type={type}
      value={value}
    />
  );
}

function CommitLog() {
  const [commits, setCommits] = useState<{ id: number; value: string }[]>([]);
  return (
    <div className="flex w-96 flex-col gap-4">
      <ControlledCell
        label="Estimate"
        onCommit={(next) =>
          setCommits((log) => [...log, { id: log.length, value: next }])
        }
        value="7"
      />
      <div className="rounded-md border bg-muted/50 p-3 text-sm">
        <p className="font-medium">Commits</p>
        {commits.length > 0 ? (
          <ol className="mt-1 list-decimal pl-5 font-mono text-muted-foreground text-xs">
            {commits.map((commit) => (
              <li key={commit.id}>{commit.value}</li>
            ))}
          </ol>
        ) : (
          <p className="mt-1 text-muted-foreground text-xs">
            Nothing committed yet.
          </p>
        )}
      </div>
    </div>
  );
}
