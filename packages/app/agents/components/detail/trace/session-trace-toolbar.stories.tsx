import { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, within } from "storybook/test";
import {
  buildSessionTrace,
  flattenSpans,
} from "../../../lib/session-trace/build-session-trace";
import {
  SESSION_TRACE_KIND_LABEL,
  SESSION_TRACE_KIND_ORDER,
  type SessionTraceSpan,
} from "../../../lib/session-trace/session-trace-node";
import { traceInvocation } from "./__tests__/session-trace-span-fixtures";
import {
  SessionTraceFocusTrail,
  SessionTraceToolbar,
} from "./session-trace-toolbar";

const ALL_KINDS = SESSION_TRACE_KIND_ORDER;

const PHONE_VIEWPORT = "390-844";

const ERROR_COUNT = 3;
const ERRORS_CHIP_NAME = new RegExp(`Errors ${ERROR_COUNT}`);
const ANY_ERRORS_CHIP_NAME = /Errors/;

function trailSpans(): readonly SessionTraceSpan[] {
  return flattenSpans(
    buildSessionTrace([
      traceInvocation("root", 0, {
        componentKey: "Task",
        kind: AgentComponentInvocationKind.Subagent,
        durationMs: 40_000,
      }),
      traceInvocation("review", 1000, {
        componentKey: "code-review",
        kind: AgentComponentInvocationKind.Skill,
        parentExternalInvocationId: "root",
        durationMs: 30_000,
      }),
      traceInvocation("bash", 2000, {
        componentKey: "Bash",
        parentExternalInvocationId: "review",
        durationMs: 20_000,
      }),
    ]).roots
  );
}

const TRAIL_SPANS = trailSpans();

const meta = {
  title: "Composites/Artifacts/Sessions/Session Detail/Session Trace Toolbar",
  component: SessionTraceToolbar,
  tags: ["stable", "autodocs"],
  parameters: { layout: "padded" },
  argTypes: {
    activeKinds: {
      control: { type: "multi-select" },
      options: ALL_KINDS,
      labels: SESSION_TRACE_KIND_LABEL,
    },
    errorCount: { control: { type: "number", min: 0 } },
    criticalPathOnly: { control: { type: "boolean" } },
    errorsOnly: { control: { type: "boolean" } },
    failureStateSourced: { control: { type: "boolean" } },
    canZoomToSpan: { control: { type: "boolean" } },
    isZoomed: { control: { type: "boolean" } },
    onToggleKind: { control: false },
    onToggleErrorsOnly: { control: false },
    onToggleCriticalPath: { control: false },
    onZoomToSpan: { control: false },
    onZoomOut: { control: false },
    onFit: { control: false },
  },
  args: {
    activeKinds: ALL_KINDS,
    criticalPathOnly: false,
    errorsOnly: false,
    errorCount: ERROR_COUNT,
    failureStateSourced: true,
    canZoomToSpan: true,
    isZoomed: true,
    onToggleKind: fn(),
    onToggleErrorsOnly: fn(),
    onToggleCriticalPath: fn(),
    onZoomToSpan: fn(),
    onZoomOut: fn(),
    onFit: fn(),
  },
} satisfies Meta<typeof SessionTraceToolbar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const EveryLensOff: Story = {
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const kind of ALL_KINDS) {
      expect(
        canvas.getByRole("button", { name: SESSION_TRACE_KIND_LABEL[kind] })
      ).toHaveAttribute("aria-pressed", "true");
    }
    expect(canvas.getByText(`Errors ${ERROR_COUNT}`)).toBeVisible();
  },
};

export const KindsFiltered: Story = {
  args: {
    activeKinds: [
      AgentComponentInvocationKind.Command,
      AgentComponentInvocationKind.Subagent,
    ],
  },
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(
      canvas.getByRole("button", {
        name: SESSION_TRACE_KIND_LABEL[AgentComponentInvocationKind.Subagent],
      })
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      canvas.getByRole("button", {
        name: SESSION_TRACE_KIND_LABEL[AgentComponentInvocationKind.Hook],
      })
    ).toHaveAttribute("aria-pressed", "false");
  },
};

export const ErrorsOnlyOn: Story = {
  args: { errorsOnly: true },
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const chip = canvas.getByRole("button", { name: ERRORS_CHIP_NAME });
    expect(chip).toHaveAttribute("aria-pressed", "true");
    expect(chip).toHaveAttribute("aria-expanded", "true");
  },
};

export const FailuresNotRecorded: Story = {
  args: { failureStateSourced: false, errorCount: 0 },
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(canvas.getByText("Failures not recorded")).toBeVisible();
    expect(
      canvas.queryByRole("button", { name: ANY_ERRORS_CHIP_NAME })
    ).toBeNull();
  },
};

export const CriticalPathOnlyOn: Story = {
  args: { criticalPathOnly: true },
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(
      canvas.getByRole("button", { name: "Critical path only" })
    ).toHaveAttribute("aria-pressed", "true");
  },
};

export const ZoomControlsDisabled: Story = {
  args: { canZoomToSpan: false, isZoomed: false },
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(canvas.getByRole("button", { name: "Zoom to span" })).toBeDisabled();
    expect(
      canvas.getByRole("button", { name: "Fit the whole session" })
    ).toBeDisabled();
    expect(canvas.getByRole("button", { name: "Zoom out" })).toBeEnabled();
  },
};

export const NarrowWidth: Story = {
  globals: { viewport: { value: PHONE_VIEWPORT } },
};

export const FocusTrail: Story = {
  render: () => (
    <SessionTraceFocusTrail
      focused={TRAIL_SPANS[2]}
      onClearFocus={fn()}
      onFocusSpan={fn()}
      trail={TRAIL_SPANS.slice(0, 2)}
    />
  ),
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(canvas.getByRole("navigation", { name: "Focused subtree" }));
    expect(canvas.getByRole("button", { name: "Task" })).toBeEnabled();
    expect(canvas.getByRole("button", { name: "code-review" })).toBeEnabled();
    expect(canvas.queryByRole("button", { name: "Bash" })).toBeNull();
  },
};
