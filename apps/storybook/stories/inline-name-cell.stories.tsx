import { INLINE_EDIT_SAVE_ERROR_MESSAGE } from "@repo/app/shared/lib/inline-edit-save-error";
import {
  InlineNameCell,
  type InlineNameCellProps,
} from "@repo/design-system/components/ui/inline-name-cell";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";

const NAME = "session/nightly-collector-sweep";
const LABEL = "Edit name for this row";
const REFUSED_DRAFT = "refused in storybook";

const meta = {
  title: "Composites/Shared/Artifact List/Inline Name Cell",
  component: InlineNameCell,
  tags: ["stable", "autodocs"],
  parameters: { layout: "centered" },
  argTypes: {
    className: { control: false },
    label: { control: "text" },
    onCommit: { control: false },
    renderValue: { control: false },
    retainRejectedDraft: { control: "boolean" },
    saveErrorMessage: { control: false },
    value: { control: "text" },
  },
  args: {
    label: LABEL,
    value: NAME,
    onCommit: fn(),
    retainRejectedDraft: true,
    saveErrorMessage: INLINE_EDIT_SAVE_ERROR_MESSAGE,
  },
} satisfies Meta<typeof InlineNameCell>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: (args) => (
    <div className="w-96">
      <InlineNameCell {...args} renderValue={renderLeadLink} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("link", { name: NAME })).toBeInTheDocument();
    await expect(
      canvas.getByRole("button", { name: LABEL })
    ).toBeInTheDocument();
    await expect(canvas.queryByRole("textbox")).toBeNull();
  },
};

export const EditorOpen: Story = {
  render: (args) => (
    <div className="w-96">
      <InlineNameCell {...args} renderValue={renderLeadLink} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: LABEL })
    );
    const field = screen.getByRole<HTMLInputElement>("textbox", {
      name: LABEL,
    });
    await expect(field).toHaveValue(NAME);
    await expect(field).toHaveFocus();
    await expect(field.selectionStart).toBe(0);
    await expect(field.selectionEnd).toBe(NAME.length);
  },
};

export const KeyboardFocus: Story = {
  render: (args) => (
    <div className="w-96">
      <InlineNameCell {...args} renderValue={renderLeadLink} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.tab();
    await expect(canvas.getByRole("link", { name: NAME })).toHaveFocus();
    await userEvent.tab();
    await expect(canvas.getByRole("button", { name: LABEL })).toHaveFocus();
  },
};

export const RefusedRenameRetainsDraft: Story = {
  name: "Refused Rename Retains Draft",
  tags: ["!manifest"],
  render: (args) => (
    <div className="w-96">
      <InlineNameCell
        {...args}
        onCommit={() => Promise.reject(new Error("the server refused it"))}
        renderValue={renderLeadLink}
      />
    </div>
  ),
  play: playRetainedRefusal,
};

export const RefusedRenameRollsBack: Story = {
  parameters: {
    controls: { exclude: ["retainRejectedDraft", "saveErrorMessage"] },
  },
  tags: ["!manifest"],
  render: (args) => (
    <RefusingCompatibilityCell
      label={args.label}
      onCommit={args.onCommit}
      value={args.value}
    />
  ),
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: LABEL }));
    const field = screen.getByRole("textbox", { name: LABEL });
    await userEvent.clear(field);
    await userEvent.type(field, `${REFUSED_DRAFT}{Enter}`);
    await waitFor(() =>
      expect(canvasElement.querySelector('[data-refusals="1"]')).not.toBeNull()
    );
    await expect(args.onCommit).toHaveBeenCalledWith(REFUSED_DRAFT, NAME);
    await expect(canvas.getByRole("link", { name: NAME })).toBeInTheDocument();
    await expect(canvas.queryByRole("textbox")).toBeNull();
    await expect(canvas.queryByRole("alert")).toBeNull();
  },
};

export const BlankIsACancel: Story = {
  tags: ["!manifest"],
  render: (args) => (
    <div className="w-96">
      <InlineNameCell {...args} renderValue={renderLeadLink} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: LABEL }));
    const field = screen.getByRole("textbox", { name: LABEL });
    await userEvent.clear(field);
    await userEvent.type(field, "{Enter}");
    await expect(canvas.getByRole("link", { name: NAME })).toBeInTheDocument();
  },
};

export const EscapeCancels: Story = {
  tags: ["!manifest"],
  render: (args) => (
    <div className="w-96">
      <InlineNameCell {...args} renderValue={renderLeadLink} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: LABEL }));
    const field = screen.getByRole("textbox", { name: LABEL });
    await userEvent.clear(field);
    await userEvent.type(field, "discarded draft{Escape}");
    await expect(canvas.getByRole("link", { name: NAME })).toBeInTheDocument();
    await expect(canvas.queryByRole("textbox")).toBeNull();
  },
};

export const CommittedWithoutAHostEcho: Story = {
  tags: ["!manifest"],
  render: (args) => (
    <div className="w-96">
      <InlineNameCell
        {...args}
        onCommit={() => Promise.resolve()}
        renderValue={renderLeadLink}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: LABEL }));
    const field = screen.getByRole("textbox", { name: LABEL });
    await userEvent.clear(field);
    await userEvent.type(field, "renamed in storybook{Enter}");
    await expect(
      canvas.getByRole("link", { name: "renamed in storybook" })
    ).toBeInTheDocument();
  },
};

export const LongNameInANarrowColumn: Story = {
  args: {
    value:
      "session/nightly-collector-sweep-with-a-long-generated-branch-suffix",
  },
  tags: ["!manifest"],
  render: (args) => (
    <div className="w-40">
      <InlineNameCell {...args} renderValue={renderLeadLink} />
    </div>
  ),
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("link", { name: args.value })
    ).toBeInTheDocument();
    await expect(
      canvas.getByRole("button", { name: LABEL })
    ).toBeInTheDocument();
  },
};

export const Dark: Story = {
  globals: { theme: "dark" },
  tags: ["!manifest"],
  render: (args) => (
    <div className="w-96">
      <InlineNameCell
        {...args}
        onCommit={() => Promise.reject(new Error("the server refused it"))}
        renderValue={renderLeadLink}
      />
    </div>
  ),
  play: playRetainedRefusal,
};

function renderLeadLink(shown: string) {
  return (
    <a className="block truncate text-foreground hover:underline" href="#lead">
      {shown}
    </a>
  );
}

async function playRetainedRefusal({
  canvasElement,
}: Readonly<{ canvasElement: HTMLElement }>) {
  const canvas = within(canvasElement);
  await userEvent.click(canvas.getByRole("button", { name: LABEL }));
  const field = screen.getByRole("textbox", { name: LABEL });
  await userEvent.clear(field);
  await userEvent.type(field, `${REFUSED_DRAFT}{Enter}`);
  await expect(field).toHaveValue(REFUSED_DRAFT);
  await waitFor(() => expect(field).toHaveAttribute("aria-invalid", "true"));
  await expect(field).toHaveAccessibleDescription(
    INLINE_EDIT_SAVE_ERROR_MESSAGE
  );
  await expect(
    canvas.getByRole("alert", { name: INLINE_EDIT_SAVE_ERROR_MESSAGE })
  ).toBeInTheDocument();
}

function RefusingCompatibilityCell({
  label,
  onCommit,
  value,
}: Readonly<
  Pick<InlineNameCellProps, "label" | "value"> & {
    onCommit: InlineNameCellProps["onCommit"];
  }
>) {
  const [refusals, setRefusals] = useState(0);
  return (
    <div className="w-96" data-refusals={refusals}>
      <InlineNameCell
        label={label}
        onCommit={(next, expectedValue) => {
          onCommit(next, expectedValue);
          const refused = Promise.reject(new Error("the server refused it"));
          refused.catch(() => setRefusals((count) => count + 1));
          return refused;
        }}
        renderValue={renderLeadLink}
        value={value}
      />
    </div>
  );
}
