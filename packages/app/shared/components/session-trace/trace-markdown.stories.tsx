import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import { TraceMarkdown } from "./trace-markdown";

function TraceTextFrame({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div className="st">
      <div className="st-text">{children}</div>
    </div>
  );
}

const CONSTRUCT_SAMPLER = [
  "## Review pass 2",
  "",
  "Two findings, both in `session-trace.tsx`, and *neither* is new.",
  "",
  "1. The tools row opened by default on a 400-row trace",
  "2. The gutter cost printed a floored `$0.00` over sub-cent turns",
  "",
  "| check     | result | note              |",
  "| --------- | ------ | ----------------- |",
  "| typecheck | 39/39  | cached            |",
  "| lint      | clean  | after `lint:fix`  |",
  "",
  "> The ceiling is 1,000 **logical** lines, so a long template literal does",
  "> not count against it.",
  "",
  "```ts",
  'const REACH_CLASS = "reach";',
  "```",
  "",
  "Full contract in the [contributor guide](https://example.com/guide).",
].join("\n");

const TRACE_ROW_PROSE =
  "Reverted the change from #12 after the suite went red; the failure at #34 turned out to be unrelated.";

const TRACE_ROWS_AROUND_CODE = [
  "The regression lands at #12, so start there.",
  "",
  "The literal `#34` is a shell comment, not a row reference.",
  "",
  "```bash",
  "rg '#56' packages/app/agents",
  "```",
].join("\n");

const MARKDOWN_ROOT_SELECTOR = ".prose";

const MARKUP_SHAPED_TEXT =
  'Deploy note <script>alert("xss")</script> and <img src=x onerror="alert(1)"> and a <b>bold-looking</b> tag, all of it authored by the agent.';

const UNBREAKABLE_TOKENS = [
  "Digest `sha256:9f2c41ab7de0c6155b83a0d47e9f1c2b8a6d5e3f4c7b9a0d1e2f3a4b5c6d7e8f`",
  "",
  "Worktree packages/app/agents/components/detail/session-trace-transcript-panel-fixtures/windowed-trace-items.ts",
  "",
  "Artifact https://example.com/artifacts/2026/08/session-detail-trace-bundle-with-a-deliberately-unbreakable-query?signature=abcdef0123456789abcdef0123456789",
].join("\n");

const meta = {
  title: "Composites v1.0/Agents/Detail/Trace Markdown",
  component: TraceMarkdown,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <TraceTextFrame>
        <Story />
      </TraceTextFrame>
    ),
  ],
} satisfies Meta<typeof TraceMarkdown>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ConstructSampler: Story = {
  args: { text: CONSTRUCT_SAMPLER },
};

export const Roomy: Story = {
  args: { dense: false, text: CONSTRUCT_SAMPLER },
};

export const JumpLinks: Story = {
  args: { onJump: fn(), text: TRACE_ROW_PROSE },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "#12" }));
    await expect(args.onJump).toHaveBeenCalledWith(12);
  },
};

export const JumpLinksWithoutHandler: Story = {
  args: { text: TRACE_ROW_PROSE },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("button", { name: "#12" })).toBeNull();
    await expect(canvasElement).toHaveTextContent("#12");
  },
};

export const RowTokensInsideCodeStayLiteral: Story = {
  args: { onJump: fn(), text: TRACE_ROWS_AROUND_CODE },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "#12" })).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "#34" })).toBeNull();
    await expect(canvas.queryByRole("button", { name: "#56" })).toBeNull();
    await expect(canvasElement).toHaveTextContent("#34");
    await expect(canvasElement).toHaveTextContent("#56");
  },
};

export const MarkupShapedTextIsNotMarkup: Story = {
  args: { text: MARKUP_SHAPED_TEXT },
  play: async ({ canvasElement }) => {
    const root = canvasElement.querySelector<HTMLElement>(
      MARKDOWN_ROOT_SELECTOR
    );
    if (!root) {
      throw new Error("MarkdownContent did not render its container");
    }
    await expect(root.querySelector("script")).toBeNull();
    await expect(root.querySelector("img")).toBeNull();
    await expect(root).toHaveTextContent("Deploy note");
  },
};

export const UnbreakableTokens: Story = {
  args: { text: UNBREAKABLE_TOKENS },
};

export const EmptyText: Story = {
  args: { text: "" },
};
