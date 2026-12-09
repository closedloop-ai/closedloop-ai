import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { expect, userEvent, within } from "storybook/test";
import { TraceMessageBody } from "./trace-message-body";

function TraceFrame({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="st">{children}</div>;
}

const PLAIN_BODY = [
  "Landed the fix in `session-trace-subagent.tsx` and re-ran the affected slice.",
  "",
  "- typecheck: 39/39",
  "- lint: clean",
  "",
  "The remaining red at #12 is the flaky desktop suite, not this diff.",
].join("\n");

const HARNESS_TAG_BODY =
  "Switched the model before the next turn.\n\n<local-command-stdout>Model set to Opus 4.1 for this session</local-command-stdout>";

const HARNESS_TAG_INNER = "Model set to Opus 4.1 for this session";

const NESTED_HARNESS_TAG_BODY =
  "<local-command-stdout>Wrote 3 files.\n\n<system-reminder>Context is at 71% of the window</system-reminder>\n\nDone.</local-command-stdout>";

const UNTERMINATED_TAG_BODY =
  "Picking up where the last turn stopped. <system-reminder>Do not re-read files already in context; the transcript was cut here by the byte";

const RAW_OPENER = "<system-reminder>";

const SLASH_COMMAND_BODY = [
  "<command-name>/review</command-name>",
  "<command-message>Run the review lane over the open diff</command-message>",
  "<command-args>--fix packages/app/agents</command-args>",
].join("\n");

const SLASH_COMMAND_ARGS = "--fix packages/app/agents";

const LONG_ARGS_COMMAND_BODY = [
  "<command-name>/review</command-name>",
  "<command-args>--fix packages/app/agents/components/detail --dry-run</command-args>",
].join("\n");

const LONG_COMMAND_ARGS =
  "--fix packages/app/agents/components/detail --dry-run";

const SLASH_COMMAND_CHIP_NAME = /^\/review/;

const HIGHLIGHT_BODY =
  "The reviewer flagged the **gutter cost** row twice in one pass.";

const HIGHLIGHT_START_OFFSET = 21;
const HIGHLIGHT_END_OFFSET = 40;
const HIGHLIGHT_SELECTED_TEXT = "the gutter cost row";

const HIGHLIGHT_MARKER_SELECTOR = "[data-trace-selected-passage]";

const SELECTION_ROW = 42;
const SELECTION_SESSION_ID = "session-detail-1";
const SELECTION_TRACE_ID = "trace-session-detail-1-42";
const SELECTION_TURN_ID = "turn-9";
const SELECTION_ACTOR = { name: "claude-opus-4", human: null };
const SELECTION_ROW_ATTRIBUTE = "[data-trace-text-row]";

const meta = {
  title: "Composites v1.0/Agents/Detail/Trace Message Body",
  component: TraceMessageBody,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <TraceFrame>
        <Story />
      </TraceFrame>
    ),
  ],
} satisfies Meta<typeof TraceMessageBody>;

export default meta;
type Story = StoryObj<typeof meta>;

export const PlainMarkdown: Story = {
  args: { text: PLAIN_BODY },
};

export const EmptyBody: Story = {
  args: { text: "" },
};

export const HarnessTagCollapsed: Story = {
  args: { text: HARNESS_TAG_BODY },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const chip = canvas.getByRole("button", { name: "Command output" });
    await expect(chip).toHaveAttribute("aria-expanded", "false");
    await expect(canvas.queryByText(HARNESS_TAG_INNER)).toBeNull();
  },
};

export const HarnessTagExpanded: Story = {
  args: { text: HARNESS_TAG_BODY },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const chip = canvas.getByRole("button", { name: "Command output" });
    await userEvent.click(chip);
    await expect(chip).toHaveAttribute("aria-expanded", "true");
    await expect(canvas.getByText(HARNESS_TAG_INNER)).toBeVisible();
  },
};

export const NestedHarnessTags: Story = {
  args: { text: NESTED_HARNESS_TAG_BODY },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const outer = canvas.getByRole("button", { name: "Command output" });
    await userEvent.click(outer);
    await expect(
      canvas.getByRole("button", { name: "System reminder" })
    ).toBeVisible();
    await expect(canvasElement).not.toHaveTextContent(RAW_OPENER);
  },
};

export const UnterminatedHarnessTag: Story = {
  args: { text: UNTERMINATED_TAG_BODY },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: "System reminder" })
    ).toBeVisible();
    await expect(canvasElement).not.toHaveTextContent(RAW_OPENER);
  },
};

export const SlashCommandInvocation: Story = {
  args: { text: SLASH_COMMAND_BODY },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const chip = canvas.getByRole("button", { name: SLASH_COMMAND_CHIP_NAME });
    await expect(canvas.getByTitle(SLASH_COMMAND_ARGS)).toHaveTextContent(
      SLASH_COMMAND_ARGS
    );
    await userEvent.click(chip);
    await expect(chip).toHaveAttribute("aria-expanded", "true");
    await expect(canvas.getByText("Message")).toBeVisible();
    await expect(canvas.queryByText("Arguments")).toBeNull();
  },
};

export const SlashCommandLongArguments: Story = {
  args: { text: LONG_ARGS_COMMAND_BODY },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const chip = canvas.getByRole("button", { name: SLASH_COMMAND_CHIP_NAME });
    await expect(canvas.getByTitle(LONG_COMMAND_ARGS)).toBeVisible();
    await userEvent.click(chip);
    await expect(canvas.getByText("Arguments")).toBeVisible();
  },
};

export const ExactHighlightAcrossEmphasis: Story = {
  args: {
    text: HIGHLIGHT_BODY,
    traceHighlight: {
      kind: "exact",
      startOffset: HIGHLIGHT_START_OFFSET,
      endOffset: HIGHLIGHT_END_OFFSET,
    },
  },
  play: async ({ canvasElement }) => {
    const markers = Array.from(
      canvasElement.querySelectorAll(HIGHLIGHT_MARKER_SELECTOR)
    );
    const highlighted = markers.map((marker) => marker.textContent).join("");
    await expect(highlighted).toBe(HIGHLIGHT_SELECTED_TEXT);
    await expect(canvasElement).not.toHaveTextContent("**");
  },
};

export const ExactHighlightStaleAnchor: Story = {
  args: {
    text: HIGHLIGHT_BODY,
    traceHighlight: {
      kind: "exact",
      startOffset: HIGHLIGHT_END_OFFSET,
      endOffset: HIGHLIGHT_START_OFFSET,
    },
  },
  play: async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelectorAll(HIGHLIGHT_MARKER_SELECTOR)
    ).toHaveLength(0);
    await expect(canvasElement).toHaveTextContent(HIGHLIGHT_SELECTED_TEXT);
  },
};

export const RowHighlight: Story = {
  args: { text: HIGHLIGHT_BODY, traceHighlight: { kind: "row" } },
};

export const SelectionAnchorsPublished: Story = {
  args: {
    text: HIGHLIGHT_BODY,
    traceActor: SELECTION_ACTOR,
    traceId: SELECTION_TRACE_ID,
    traceRow: SELECTION_ROW,
    traceSelectionEnabled: true,
    traceSessionId: SELECTION_SESSION_ID,
    traceTurnId: SELECTION_TURN_ID,
  },
  play: async ({ canvasElement }) => {
    const body = canvasElement.querySelector<HTMLElement>(
      SELECTION_ROW_ATTRIBUTE
    );
    await expect(body).toHaveAttribute(
      "data-trace-text-row",
      String(SELECTION_ROW)
    );
    await expect(body).toHaveAttribute("data-trace-id", SELECTION_TRACE_ID);
    await expect(body).toHaveAttribute("data-trace-turn-id", SELECTION_TURN_ID);
    await expect(body).toHaveAttribute(
      "data-trace-actor",
      SELECTION_ACTOR.name
    );
  },
};

export const SelectionSuppressedWithoutRow: Story = {
  args: {
    text: HIGHLIGHT_BODY,
    traceActor: SELECTION_ACTOR,
    traceSelectionEnabled: true,
    traceSessionId: SELECTION_SESSION_ID,
  },
  play: async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelector(SELECTION_ROW_ATTRIBUTE)
    ).toBeNull();
  },
};
