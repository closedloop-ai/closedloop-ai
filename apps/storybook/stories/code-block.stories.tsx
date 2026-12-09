import { CodeBlock } from "@repo/design-system/components/ui/primitives/code-block";
import type { Meta, StoryObj } from "@storybook/react";

const meta = {
  title: "Composites v1.0/Content/Code Block",
  component: CodeBlock,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  argTypes: {
    tone: {
      options: ["default", "danger", "success"],
      control: { type: "radio" },
    },
    compact: {
      control: "boolean",
    },
    showLineNumbers: {
      control: "boolean",
    },
  },
  args: {
    filename: "session-table.tsx",
    code: "export function SessionTable() {\n  return <div>Sessions</div>;\n}",
  },
} satisfies Meta<typeof CodeBlock>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Tones: Story = {
  tags: ["!manifest"],
  render: () => (
    <div className="flex flex-col gap-3">
      <CodeBlock
        code="export function SessionTable() {\n  return <div>Sessions</div>;\n}"
        label="default"
        tone="default"
      />
      <CodeBlock
        code="- const stale = getStaleSessions();\n- await purge(stale);"
        label="removed"
        tone="danger"
      />
      <CodeBlock
        code="+ const fresh = getActiveSessions();\n+ await sync(fresh);"
        label="added"
        tone="success"
      />
    </div>
  ),
  parameters: { controls: { disable: true } },
};

export const Danger: Story = {
  args: {
    tone: "danger",
    filename: undefined,
    label: "error",
    code: 'Error: command failed with exit code 1\n  at run (session-table.tsx:42)\n  throw new Error("boom");',
  },
};

export const Success: Story = {
  args: {
    tone: "success",
    filename: undefined,
    label: "result",
    code: '{\n  "status": "ok",\n  "sessions": 3\n}',
  },
};

export const Compact: Story = {
  args: {
    compact: true,
    code: "pnpm turbo test --filter=app",
  },
};

export const WithLabel: Story = {
  args: {
    filename: undefined,
    label: "stdout",
    code: "Listening on http://localhost:3000\nReady in 1.2s",
  },
};

export const WithLineNumbers: Story = {
  args: {
    showLineNumbers: true,
    code: "const a = 1;\nconst b = 2;",
  },
};
