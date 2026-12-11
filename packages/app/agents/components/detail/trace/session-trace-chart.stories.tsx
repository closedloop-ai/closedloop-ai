import { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import { expect, fn, within } from "storybook/test";
import {
  buildSessionTrace,
  flattenSpans,
} from "../../../lib/session-trace/build-session-trace";
import {
  SESSION_TRACE_EXTENT_LABEL,
  SessionTraceExtentSource,
  type SessionTraceInvocation,
  type SessionTraceSpan,
} from "../../../lib/session-trace/session-trace-node";
import { traceInvocation } from "./__tests__/session-trace-span-fixtures";
import {
  SessionTraceChartRows,
  SessionTraceChartRuler,
} from "./session-trace-chart";

const FOOTPRINT_HEADER = "Footprint";
const TURN_TOKENS_HEADER = "Tokens in";
const CELL_NOT_RECORDED = "not recorded";

const ALL_COLUMNS = { footprintSourced: true, turnTokensSourced: true };
const NO_COLUMNS = { footprintSourced: false, turnTokensSourced: false };

const PHONE_VIEWPORT = "390-844";

const WHOLE_SESSION_TO_MS = 100_001;

function measuredAndInferredRows(): readonly SessionTraceInvocation[] {
  return [
    traceInvocation("root", 0, {
      componentKey: "Task",
      kind: AgentComponentInvocationKind.Subagent,
      durationMs: 100_000,
      succeeded: true,
      footprintTokens: 9600,
      inputTokens: 18_400,
    }),
    traceInvocation("long", 100, {
      componentKey: "Bash",
      parentExternalInvocationId: "root",
      durationMs: 99_000,
      succeeded: true,
      footprintTokens: 4200,
      inputTokens: 1500,
    }),
    traceInvocation("hook", 99_200, {
      componentKey: "PreToolUse",
      kind: AgentComponentInvocationKind.Hook,
      parentExternalInvocationId: "root",
      succeeded: true,
    }),
  ];
}

function failedRows(): readonly SessionTraceInvocation[] {
  return [
    ...measuredAndInferredRows(),
    traceInvocation("failed-hook", 50_000, {
      componentKey: "PostToolUse",
      kind: AgentComponentInvocationKind.Hook,
      parentExternalInvocationId: "root",
      durationMs: 64,
      succeeded: false,
    }),
  ];
}

function spansOf(rows: readonly SessionTraceInvocation[]): SessionTraceSpan[] {
  return flattenSpans(buildSessionTrace(rows).roots);
}

const MEASURED_AND_INFERRED_SPANS = spansOf(measuredAndInferredRows());
const FAILED_SPANS = spansOf(failedRows());

const meta = {
  title: "Composites/Artifacts/Sessions/Session Detail/Session Trace Chart",
  component: SessionTraceChartRows,
  tags: ["stable", "autodocs"],
  parameters: { layout: "padded" },
  argTypes: {
    spans: { control: false },
    onSelect: { control: false },
    selectedId: { control: { type: "text" } },
    windowFromMs: { control: { type: "number" } },
    windowToMs: { control: { type: "number" } },
  },
  args: {
    onSelect: fn(),
    selectedId: null,
    windowFromMs: 0,
    windowToMs: WHOLE_SESSION_TO_MS,
  },
  render: (args) => (
    <div className="overflow-hidden rounded-md border border-border">
      <SessionTraceChartRuler
        columns={args.columns}
        totalMs={args.spans.reduce((max, span) => Math.max(max, span.endMs), 0)}
        windowFromMs={args.windowFromMs}
        windowToMs={args.windowToMs}
      />
      <SessionTraceChartRows {...args} />
    </div>
  ),
} satisfies Meta<typeof SessionTraceChartRows>;

export default meta;
type Story = StoryObj<typeof meta>;

export const MeasuredAndInferredExtents: Story = {
  args: { spans: MEASURED_AND_INFERRED_SPANS, columns: ALL_COLUMNS },
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const bars = canvasElement.querySelectorAll<HTMLElement>(
      'span[aria-hidden="true"][style*="width"]'
    );
    const hatched = [...bars].filter((bar) =>
      bar.getAttribute("style")?.includes("repeating-linear-gradient")
    );
    expect(hatched).toHaveLength(1);
    expect(
      canvas.getByText(
        SESSION_TRACE_EXTENT_LABEL[SessionTraceExtentSource.Inferred]
      )
    ).toBeVisible();
    expect(canvas.getByText(FOOTPRINT_HEADER)).toBeVisible();
    expect(canvas.getByText(TURN_TOKENS_HEADER)).toBeVisible();
    expect(canvas.getAllByText(CELL_NOT_RECORDED)).toHaveLength(2);
  },
};

export const EmptyWindow: Story = {
  args: {
    spans: [],
    columns: ALL_COLUMNS,
    windowFromMs: 500_000,
    windowToMs: 600_000,
  },
};

export const FailedSpan: Story = {
  args: { spans: FAILED_SPANS, columns: ALL_COLUMNS },
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const failedRow = canvas.getByText("PostToolUse").closest("button");
    const bar = failedRow?.querySelector<HTMLElement>(
      'span[aria-hidden="true"][style*="width"]'
    );
    expect(bar?.getAttribute("style")).toContain("var(--destructive)");
    expect(Number.parseFloat(bar?.style.width ?? "0")).toBeCloseTo(1.2, 5);
    expect(failedRow?.textContent).toContain("failed");
  },
};

export const CriticalPathChain: Story = {
  args: { spans: MEASURED_AND_INFERRED_SPANS, columns: NO_COLUMNS },
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const key of ["Task", "Bash"]) {
      expect(canvas.getByText(key).closest("button")?.textContent).toContain(
        "on the critical path"
      );
    }
    expect(
      canvas.getByText("PreToolUse").closest("button")?.textContent
    ).not.toContain("on the critical path");
  },
};

export const UnsourcedColumns: Story = {
  args: { spans: MEASURED_AND_INFERRED_SPANS, columns: NO_COLUMNS },
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(canvas.queryByText(FOOTPRINT_HEADER)).not.toBeInTheDocument();
    expect(canvas.queryByText(TURN_TOKENS_HEADER)).not.toBeInTheDocument();
    expect(canvas.queryByText(CELL_NOT_RECORDED)).not.toBeInTheDocument();
  },
};

export const NarrowWidth: Story = {
  args: { spans: FAILED_SPANS, columns: ALL_COLUMNS },
  globals: { viewport: { value: PHONE_VIEWPORT } },
  decorators: [phoneColumn()],
};

function phoneColumn(): Decorator {
  return (Story) => (
    <div className="mx-auto w-[358px]">
      <Story />
    </div>
  );
}
