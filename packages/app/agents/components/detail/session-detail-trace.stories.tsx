import { TraceCommentKind } from "@repo/api/src/types/comment";
import { ParsingBugFlagProvider } from "@repo/app/shared/components/session-trace/parsing-bug-flag-provider";
import type { SessionTraceHandle } from "@repo/app/shared/components/session-trace/trace-contract";
import type { SessionTraceItem } from "@repo/app/shared/components/session-trace/trace-groups";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import { useRef } from "react";
import { expect, fireEvent, fn, userEvent, within } from "storybook/test";
import {
  createSessionTraceItemsOfLength,
  flaggedSessionTraceItems,
  longTraceTextItems,
  populatedSessionTraceItems,
  traceCostReadoutItems,
  traceToolCardItems,
} from "./agent-session-detail-fixtures";
import { SessionDetailTrace } from "./session-detail-trace";

const REASONING_BUTTON_NAME = "Reasoning";
const FAILED_TOOL_CARD_NAME = /Ran 2 tools/;
const CLEAN_TOOL_CARD_NAME = /^Ran 2 tools$/;
const DEGRADED_TOOL_CARD_NAME = /Ran 6 tools/;
const BASH_TOOL_ROW_NAME = /pnpm turbo typecheck/;
const COMMENT_CONTROL_NAME = "Comment";
const PARSING_BUG_CHECKBOX_NAME = "Flag as parsing/data bug";

const THINKING_TEXT =
  "The dashboard mixes metrics and transcript; a dedicated trace view reads better.";
const SELECTED_PASSAGE = "Session Trace workspace";

const WINDOWED_TRACE_ITEMS = createSessionTraceItemsOfLength(120);

const VIRTUALIZED_TARGET_ROW = 100;

const staffDecorator: Decorator = (Story) => (
  <ParsingBugFlagProvider canFlagParsingBug>
    <Story />
  </ParsingBugFlagProvider>
);

const meta = {
  title: "Composites v1.0/Agents/Detail/Session Trace",
  component: SessionDetailTrace,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  args: {
    items: populatedSessionTraceItems,
  },
} satisfies Meta<typeof SessionDetailTrace>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Populated: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const reasoning = canvas.getByRole("button", {
      name: REASONING_BUTTON_NAME,
    });
    await expect(reasoning).toHaveAttribute("aria-expanded", "true");
    expect(canvasElement.textContent).toContain(THINKING_TEXT);

    await userEvent.click(reasoning);
    await expect(reasoning).toHaveAttribute("aria-expanded", "false");
    expect(canvasElement.textContent).not.toContain(THINKING_TEXT);

    await userEvent.click(reasoning);
    expect(canvasElement.textContent).toContain(THINKING_TEXT);

    await expect(
      canvas.getByRole("button", { name: FAILED_TOOL_CARD_NAME })
    ).toHaveAttribute("aria-expanded", "true");
  },
};

export const Empty: Story = {
  args: { items: [] },
  play: ({ canvasElement }) => {
    const trace = canvasElement.querySelector(".st");
    expect(trace).not.toBeNull();
    expect(trace?.childElementCount).toBe(0);
    expect(trace?.textContent).toBe("");
  },
};

export const CostReadout: Story = {
  args: { items: traceCostReadoutItems },
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(canvas.getAllByText("$0.0034").length).toBeGreaterThan(0);
    expect(canvas.getAllByText("< $0.0001").length).toBeGreaterThan(0);
    expect(canvas.getAllByText("$2.50").length).toBeGreaterThan(0);
    expect(canvas.queryAllByText("$0.00")).toHaveLength(0);
  },
};

export const CollapsedToolCards: Story = {
  args: { items: traceToolCardItems },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const card = canvas.getByRole("button", { name: CLEAN_TOOL_CARD_NAME });
    await expect(card).toHaveAttribute("aria-expanded", "false");

    expect(canvasElement.textContent).toContain("Ran 6 tools");
    expect(
      canvas.queryByRole("button", { name: DEGRADED_TOOL_CARD_NAME })
    ).toBeNull();

    await userEvent.click(card);
    await expect(card).toHaveAttribute("aria-expanded", "true");

    const toolRow = canvas.getByRole("button", { name: BASH_TOOL_ROW_NAME });
    await expect(toolRow).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toolRow);
    await expect(toolRow).toHaveAttribute("aria-expanded", "true");
    expect(canvasElement.textContent).toContain("44 successful");
  },
};

export const FlaggedTurn: Story = {
  args: { items: flaggedSessionTraceItems },
  play: ({ canvasElement }) => {
    expect(canvasElement.textContent).toContain(
      "Disputed: watchdog attribution"
    );
    expect(canvasElement.querySelector(".st-flagged")).not.toBeNull();
  },
};

export const LongContent: Story = {
  args: { items: longTraceTextItems },
  render: (args) => (
    <div className="max-w-md">
      <SessionDetailTrace {...args} />
    </div>
  ),
  play: ({ canvasElement }) => {
    expect(canvasElement.textContent).toContain("X-Amz-Signature=");
  },
};

export const Virtualized: Story = {
  args: { items: WINDOWED_TRACE_ITEMS },
  parameters: {
    controls: { include: ["items"] },
  },
  render: (args) => <VirtualizedTraceStage items={args.items} />,
  play: ({ canvasElement }) => {
    const trace = canvasElement.querySelector<HTMLElement>(".st");
    expect(trace?.style.position).toBe("relative");
    const rows = Array.from(
      trace?.querySelectorAll<HTMLElement>("[data-index]") ?? []
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.style.position === "absolute")).toBe(true);
    expect(rows.length).toBeLessThan(WINDOWED_TRACE_ITEMS.length);

    const { handle, scroller } = virtualizedStage;
    if (!(handle && scroller)) {
      throw new Error("VirtualizedTraceStage published no handle or scroller");
    }
    const scrollCalls: ScrollToOptions[] = [];
    scroller.scrollTo = ((options?: ScrollToOptions | number) => {
      scrollCalls.push(
        typeof options === "number" ? { top: options } : (options ?? {})
      );
    }) as HTMLDivElement["scrollTo"];

    handle.scrollToRow(VIRTUALIZED_TARGET_ROW);

    expect(scrollCalls).toHaveLength(1);
    expect(typeof scrollCalls[0]?.top).toBe("number");
  },
};

export const TraceComment: Story = {
  args: { onSubmitTraceComment: fn() },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await openTraceCommentComposer(canvasElement);

    expect(canvasElement.querySelector(".st-comment-quote")?.textContent).toBe(
      SELECTED_PASSAGE
    );
    expect(
      canvas.queryByRole("checkbox", { name: PARSING_BUG_CHECKBOX_NAME })
    ).toBeNull();

    await userEvent.type(
      canvas.getByPlaceholderText("Comment on this passage..."),
      "Pin this turn for the handoff."
    );
    await userEvent.click(
      canvas.getByRole("button", { name: COMMENT_CONTROL_NAME })
    );

    await expect(args.onSubmitTraceComment).toHaveBeenCalledWith({
      anchor: expect.objectContaining({
        row: 2,
        selectedText: SELECTED_PASSAGE,
      }),
      body: "Pin this turn for the handoff.",
    });
  },
};

export const TraceCommentParsingBugFlag: Story = {
  args: { onSubmitTraceComment: fn() },
  decorators: [staffDecorator],
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await openTraceCommentComposer(canvasElement);

    await userEvent.click(
      canvas.getByRole("checkbox", { name: PARSING_BUG_CHECKBOX_NAME })
    );
    await userEvent.type(
      canvas.getByPlaceholderText("Comment on this passage..."),
      "The tool output was folded into the wrong turn."
    );
    await userEvent.click(
      canvas.getByRole("button", { name: COMMENT_CONTROL_NAME })
    );

    await expect(args.onSubmitTraceComment).toHaveBeenCalledWith(
      expect.objectContaining({ kind: TraceCommentKind.ParsingBug })
    );
  },
};

const virtualizedStage: {
  handle: SessionTraceHandle | null;
  scroller: HTMLDivElement | null;
} = { handle: null, scroller: null };

function VirtualizedTraceStage({
  items,
}: Readonly<{ items: readonly SessionTraceItem[] }>) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  return (
    <div
      className="h-96 overflow-y-auto"
      ref={(node) => {
        scrollRef.current = node;
        virtualizedStage.scroller = node;
      }}
    >
      <SessionDetailTrace
        items={items}
        ref={(handle) => {
          virtualizedStage.handle = handle;
        }}
        scrollElementRef={scrollRef}
        virtualize
      />
    </div>
  );
}

async function openTraceCommentComposer(
  canvasElement: HTMLElement
): Promise<void> {
  const canvas = within(canvasElement);
  const trace = canvasElement.querySelector(".st");
  if (!trace) {
    throw new Error("The trace root did not render.");
  }
  selectRenderedTraceText(canvasElement, SELECTED_PASSAGE);
  await fireEvent.mouseUp(trace);
  await userEvent.click(
    await canvas.findByRole("button", { name: COMMENT_CONTROL_NAME })
  );
}

function selectRenderedTraceText(root: HTMLElement, text: string): void {
  const node = findTraceTextNode(root, text);
  if (!node) {
    throw new Error(`Unable to find rendered trace text: ${text}`);
  }
  const start = (node.textContent ?? "").indexOf(text);
  const range = root.ownerDocument.createRange();
  range.setStart(node, start);
  range.setEnd(node, start + text.length);
  const selection = root.ownerDocument.defaultView?.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function findTraceTextNode(node: Node, text: string): Text | null {
  if (node.nodeType === Node.TEXT_NODE && node.textContent?.includes(text)) {
    return node as Text;
  }
  for (const child of Array.from(node.childNodes)) {
    const found = findTraceTextNode(child, text);
    if (found) {
      return found;
    }
  }
  return null;
}
