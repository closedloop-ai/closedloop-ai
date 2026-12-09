import { INLINE_SCALAR_NUMBER_INVALID_MESSAGE } from "@repo/app/shared/lib/inline-scalar-invalid-message";
import { InlineScalarCell } from "@repo/design-system/components/ui/inline-scalar-cell";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";

const meta = {
  title: "Composites v1.0/Data Display/Inline Scalar Cell",
  component: InlineScalarCell,
  tags: ["deprecated", "autodocs"],
  parameters: {
    layout: "centered",
  },
  args: {
    label: "Estimate",
    value: "7",
    onCommit: () => undefined,
  },
} satisfies Meta<typeof InlineScalarCell>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: (args) => <ControlledCell {...args} />,
};

export const States: Story = {
  tags: ["!manifest"],
  render: () => (
    <div className="grid w-96 grid-cols-[9rem_auto] items-center gap-x-6 gap-y-3 text-muted-foreground text-sm">
      <span>Text</span>
      <ControlledCell label="Owner note" value="Needs a second pass" />
      <span>Number</span>
      <ControlledCell alignEnd label="Estimate" type="number" value="7" />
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

function ControlledCell({
  label,
  value: initial,
  alignEnd,
  readOnly,
  type,
  onCommit,
}: Readonly<{
  label: string;
  value: string;
  alignEnd?: boolean;
  readOnly?: boolean;
  type?: "date" | "number" | "text";
  onCommit?: (next: string) => void;
}>) {
  const [value, setValue] = useState(initial);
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
