import { AgentComponentInvocationAnchorKind } from "@repo/api/src/types/agent-component-invocation";
import type {
  SubagentBodyLine,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { createAgentSessionDetailFixture } from "@repo/app/agents/components/detail/agent-session-detail-fixtures";
import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { expect, userEvent, within } from "storybook/test";
import { SessionTraceSubagent } from "./trace-subagent";

type SubagentItem = Extract<TurnItem, { type: "subagent" }>;

function subagentItem(overrides: Partial<SubagentItem> = {}): SubagentItem {
  const item = createAgentSessionDetailFixture().turnItems?.find(
    (turn): turn is SubagentItem => turn.type === "subagent"
  );
  if (!item) {
    throw new Error(
      "createAgentSessionDetailFixture no longer carries a subagent turn item"
    );
  }
  return { ...item, ...overrides };
}

const RUN_START_MS = Date.parse("2026-06-10T12:04:00.000Z");

function eventLine(text: string, index: number): SubagentBodyLine {
  return {
    kind: "tool",
    t: new Date(RUN_START_MS + index * 1000).toISOString(),
    text,
  };
}

const REVIEW_LANE_HEAD = /Review lane/;
const UI_CHECKER_HEAD = /Rendered UI checker/;
const UNNAMED_HEAD = /Sub-agent/;
const LOGICAL_QA_HEAD = /Logical QA sweep/;
const MIGRATION_HEAD = /Bulk migration lane/;

const RUNNING_BODY: SubagentBodyLine[] = [
  { kind: "task", text: "Capture Storybook screenshots for the detail pane." },
  { kind: "tool", text: "playwright" },
];

const COMPLETED_BODY: SubagentBodyLine[] = [
  {
    kind: "task",
    text: "Verify the Properties pane reconciles with the trace.",
  },
  eventLine("rg", 0),
  eventLine("read packages/app/agents/components/detail", 1),
  eventLine("vitest --run session-output-diff", 2),
  {
    kind: "status",
    t: "2026-06-10T12:17:00.000Z",
    text: "completed",
  },
];

const LONG_BODY: SubagentBodyLine[] = [
  {
    kind: "task",
    text: "Sweep every Sessions surface for values that disagree with the table beneath them, and report without editing anything.",
  },
  ...Array.from({ length: 14 }, (_entry, index) =>
    eventLine(
      `rg --json 'lastAgentSessionSyncAttemptAt' packages/app/agents/components/detail --glob '!*.test.*' (pass ${index + 1})`,
      index
    )
  ),
  {
    kind: "event",
    t: "2026-06-10T12:19:00.000Z",
    err: true,
    text: "Aggregate on the KPI card does not reconcile with the rows below it.",
  },
];

const HIGH_COUNT_BODY: SubagentBodyLine[] = Array.from(
  { length: 1204 },
  (_entry, index) => eventLine(`bash step ${index}`, index)
);

const ANCHORED_AGENT_ID = "agent-review";

const ANCHOR_TARGET_SELECTOR = "[data-invocation-anchor-target='true']";

function TraceFrame({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="st">{children}</div>;
}

const meta = {
  title: "Composites v1.0/Agents/Detail/Session Trace Subagent",
  component: SessionTraceSubagent,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <TraceFrame>
        <Story />
      </TraceFrame>
    ),
  ],
} satisfies Meta<typeof SessionTraceSubagent>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Collapsed: Story = {
  args: { item: subagentItem() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const head = canvas.getByRole("button", { name: REVIEW_LANE_HEAD });
    await expect(head).toHaveAttribute("aria-expanded", "false");
    await expect(head).toHaveTextContent("(1 event)");
    await expect(canvas.queryByText("gpt-5.5")).toBeNull();
  },
};

export const Expanded: Story = {
  args: { item: subagentItem() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const head = canvas.getByRole("button", { name: REVIEW_LANE_HEAD });
    await userEvent.click(head);
    await expect(head).toHaveAttribute("aria-expanded", "true");
    await expect(canvas.getByText("gpt-5.5")).toBeVisible();
    await expect(canvas.getByText("vitest")).toBeVisible();
    await expect(canvas.getByText("failed")).toBeVisible();
  },
};

export const CompletedRun: Story = {
  args: {
    item: subagentItem({
      body: COMPLETED_BODY,
      cost: "$0.42",
      duration: "9m",
      status: "completed",
      sub: "Rendered UI checker",
      subagentType: "visual",
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const head = canvas.getByRole("button", { name: UI_CHECKER_HEAD });
    await expect(head).toHaveTextContent("(3 events)");
    await userEvent.click(head);
    await expect(canvas.getByText("completed")).toBeVisible();
  },
};

export const SyntheticLinesAreNotEvents: Story = {
  args: {
    item: subagentItem({
      body: RUNNING_BODY,
      cost: null,
      duration: null,
      status: "running",
      sub: "Rendered UI checker",
      subagentType: "visual",
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const head = canvas.getByRole("button", { name: UI_CHECKER_HEAD });
    await expect(head).not.toHaveTextContent("event");
  },
};

export const NoTranscriptStaticHead: Story = {
  args: {
    item: subagentItem({
      body: [],
      cost: "$0.20",
      duration: "3m",
      status: "completed",
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryAllByRole("button")).toHaveLength(0);
    await expect(canvasElement).toHaveTextContent("Review lane (review)");
    await expect(canvasElement).not.toHaveTextContent("event");
  },
};

export const NoMetaRow: Story = {
  args: {
    item: subagentItem({ cost: null, duration: null, tokens: null }),
  },
  play: async ({ canvasElement }) => {
    await expect(canvasElement).not.toHaveTextContent("·");
  },
};

export const AttributedCost: Story = {
  args: { item: subagentItem({ cost: "$0.20", duration: "8m" }) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("$0.20")).toHaveAttribute(
      "title",
      "Cost attributed to this sub-agent"
    );
  },
};

export const UnnamedInvocation: Story = {
  args: { item: subagentItem({ sub: "", subagentType: null }) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: UNNAMED_HEAD })
    ).toBeVisible();
  },
};

export const AnchoredByInvocation: Story = {
  args: {
    invocationAnchor: {
      kind: AgentComponentInvocationAnchorKind.Agent,
      agentId: ANCHORED_AGENT_ID,
    },
    item: subagentItem({
      transcriptIdentity: {
        agentId: ANCHORED_AGENT_ID,
        externalAgentId: ANCHORED_AGENT_ID,
      },
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: REVIEW_LANE_HEAD })
    ).toHaveAttribute("aria-expanded", "true");
    await expect(
      canvasElement.querySelector(ANCHOR_TARGET_SELECTOR)
    ).not.toBeNull();
  },
};

export const LongTranscript: Story = {
  args: {
    item: subagentItem({
      body: LONG_BODY,
      cost: "$3.18",
      duration: "41m",
      sub: "Logical QA sweep",
      subagentType: "logical-qa",
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const head = canvas.getByRole("button", { name: LOGICAL_QA_HEAD });
    await expect(head).toHaveTextContent("(15 events)");
    await userEvent.click(head);
    await expect(head).toHaveAttribute("aria-expanded", "true");
  },
};

export const HighEventCount: Story = {
  args: {
    item: subagentItem({
      body: HIGH_COUNT_BODY,
      cost: "$18.40",
      duration: "2h 14m",
      sub: "Bulk migration lane",
      subagentType: "migrate",
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: MIGRATION_HEAD })
    ).toHaveTextContent("(1,204 events)");
  },
};
