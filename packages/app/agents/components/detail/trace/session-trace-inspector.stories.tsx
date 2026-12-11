import { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, within } from "storybook/test";
import {
  SESSION_TRACE_EXTENT_LABEL,
  SESSION_TRACE_EXTENT_NOTE,
  SessionTraceExtentSource,
} from "../../../lib/session-trace/session-trace-node";
import {
  spanFrom,
  traceInvocation,
} from "./__tests__/session-trace-span-fixtures";
import { SessionTraceInspector } from "./session-trace-inspector";

const NOT_RECORDED = "Not recorded for this session";

const PHONE_VIEWPORT = "390-844";

const RAIL_WIDTH_PX = 320;
const PHONE_RAIL_WIDTH_PX = 358;

const meta = {
  title: "Composites/Artifacts/Sessions/Session Detail/Session Trace Inspector",
  component: SessionTraceInspector,
  tags: ["stable", "autodocs"],
  parameters: { layout: "padded" },
  // No controls: `span` is a derived tree node from the shared invocation
  argTypes: { span: { control: false }, onFocusSubtree: { control: false } },
  args: { onFocusSubtree: fn() },
  decorators: [
    (Story, context) => (
      <div
        className="overflow-hidden rounded-md border border-border"
        style={{ width: context.parameters.railWidthPx ?? RAIL_WIDTH_PX }}
      >
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof SessionTraceInspector>;

export default meta;
type Story = StoryObj<typeof meta>;

export const UnsourcedTelemetry: Story = {
  args: { span: spanFrom([traceInvocation("root", 0)], "root") },
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(canvas.getAllByText(NOT_RECORDED)).toHaveLength(3);
    expect(
      canvas.getByText(
        "A root of this session — nothing above it was recorded."
      )
    ).toBeVisible();
  },
};

export const MeasuredFailure: Story = {
  args: {
    span: spanFrom(
      [
        traceInvocation("parent", 0, {
          componentKey: "Task",
          kind: AgentComponentInvocationKind.Subagent,
          durationMs: 10_000,
        }),
        traceInvocation("child", 1000, {
          componentKey: "code-review",
          kind: AgentComponentInvocationKind.Skill,
          parentExternalInvocationId: "parent",
          durationMs: 2000,
          succeeded: false,
          externalAgentId: "ag-7",
          estimatedCost: 1.5,
          inputTokens: 1200,
          outputTokens: 34,
          footprintTokens: 5000,
          definitionHash: "sha256:9f2c41ab",
        }),
      ],
      "child"
    ),
  },
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(
      canvas.getByText(
        "This call reported a failure. Its ancestry above is the hand-off chain that reached it."
      )
    ).toBeVisible();
    expect(canvas.queryByText(NOT_RECORDED)).not.toBeInTheDocument();
    expect(
      canvas.getByText(
        `Extent · ${SESSION_TRACE_EXTENT_LABEL[SessionTraceExtentSource.Measured]}`
      )
    ).toBeVisible();
  },
};

export const InferredExtent: Story = {
  args: {
    span: spanFrom(
      [
        traceInvocation("parent", 0, {
          componentKey: "Task",
          kind: AgentComponentInvocationKind.Subagent,
          durationMs: 8000,
        }),
        traceInvocation("hook", 500, {
          componentKey: "PreToolUse",
          kind: AgentComponentInvocationKind.Hook,
          parentExternalInvocationId: "parent",
          footprintTokens: 180,
        }),
      ],
      "hook"
    ),
  },
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const heading = canvas.getByText(
      `Extent · ${SESSION_TRACE_EXTENT_LABEL[SessionTraceExtentSource.Inferred]}`
    );
    expect(heading).toBeVisible();
    expect(heading.nextElementSibling?.textContent).toContain(
      SESSION_TRACE_EXTENT_NOTE[SessionTraceExtentSource.Inferred]
    );
    expect(canvas.getAllByText(NOT_RECORDED)).toHaveLength(2);
  },
};

export const NarrowRail: Story = {
  args: MeasuredFailure.args,
  globals: { viewport: { value: PHONE_VIEWPORT } },
  parameters: { railWidthPx: PHONE_RAIL_WIDTH_PX },
};
